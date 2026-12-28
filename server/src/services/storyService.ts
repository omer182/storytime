import { randomUUID } from 'crypto';
import db from '../data/db';
import config from '../config';
import logger from '../logger';
import * as figureService from './figureService';
import { getProvider } from '../llm';
import { pickTale } from '../data/tales';
import { buildPrompt } from '../llm/promptBuilder';
import { ParsedStory, parseFirstPage, parseStory } from '../llm/storyParser';
import * as imageProvider from '../llm/imageProvider';
import * as mockImageProvider from '../llm/mockImageProvider';
import {
  imageUrl,
  parseStoryImages,
  removeStoryImages,
  saveCover,
  saveScene,
  sceneUrl,
  sceneUrls,
  setStoryImages,
} from './illustrationStore';
import {
  Category,
  Figure,
  LLMPrompt,
  Story,
  StoryBook,
  StoryFigureEntry,
  StoryLength,
  StoryStatus,
  StorySummary,
} from '../types';

const REQUIRED_CATEGORIES: Category[] = ['character', 'location', 'mood'];
const RECENT_HISTORY_LIMIT = 3;
// a fable comes back only after this many other stories
const TALE_REST = 15;
// the share of stories a narrator tells, with hardly any talking
const TOLD_SHARE = 0.65;

// Illustrations take 10-50s while the story text itself is ready in about 10, so generate no
// longer waits for them: it returns the text and leaves the pictures running here, to be picked
// up by GET /api/stories/:id/images. Each finished scene is saved to disk right away (see
// illustrationStore) and the job only holds its URL; the story row records them once every scene
// is in place. The job itself is memory-only - a restart mid-render leaves the story text-only.
export interface ImageJob {
  status: 'pending' | 'done';
  images: (string | null)[];
  updatedAt: number;
}

const imageJobs = new Map<string, ImageJob>();
const IMAGE_JOB_TTL_MS = 15 * 60 * 1000;

function pruneImageJobs(): void {
  const cutoff = Date.now() - IMAGE_JOB_TTL_MS;
  for (const [id, job] of imageJobs) {
    if (job.status === 'done' && job.updatedAt < cutoff) imageJobs.delete(id);
  }
}

export function getImageJob(storyId: string): ImageJob | null {
  pruneImageJobs();
  return imageJobs.get(storyId) || null;
}

interface StoryRow {
  id: string;
  status: StoryStatus;
  title: string | null;
  story_text: string | null;
  created_at: string;
  generated_at: string | null;
  favorite: number;
  images: string | null;
  book: string | null;
}

interface StoryFigureRow {
  id: number;
  story_id: string;
  uid: string;
  name: string;
  category: Category;
  added_at: string;
}

const insertStoryStmt = db.prepare('INSERT INTO stories (id, status, created_at) VALUES (?, ?, ?)');
const getStoryStmt = db.prepare('SELECT * FROM stories WHERE id = ?');
const listStoriesStmt = db.prepare(
  "SELECT * FROM stories WHERE status = 'generated' ORDER BY favorite DESC, generated_at DESC"
);
const setFavoriteStmt = db.prepare('UPDATE stories SET favorite = ? WHERE id = ?');
const insertFigureStmt = db.prepare(
  'INSERT INTO story_figures (story_id, uid, name, category, added_at) VALUES (?, ?, ?, ?, ?)'
);
const listFiguresForStoryStmt = db.prepare(
  'SELECT * FROM story_figures WHERE story_id = ? ORDER BY added_at ASC'
);
const deleteFigureStmt = db.prepare('DELETE FROM story_figures WHERE id = ? AND story_id = ?');
const setGeneratedStmt = db.prepare(
  // new text means the old pictures no longer belong to it
  "UPDATE stories SET status = 'generated', story_text = ?, title = ?, generated_at = ?, book = ?, images = NULL WHERE id = ?"
);
const recentGeneratedStmt = db.prepare(
  "SELECT title, story_text FROM stories WHERE id != ? AND status = 'generated' ORDER BY generated_at DESC LIMIT ?"
);

const recentBooksStmt = db.prepare(
  "SELECT book FROM stories WHERE id != ? AND status = 'generated' ORDER BY generated_at DESC LIMIT ?"
);

function parseBook(raw: string | null): StoryBook | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoryBook;
  } catch {
    return null;
  }
}

const pagesToText = (pages: string[]) => pages.join('\n\n');

function rowToStory(row: StoryRow, figures: StoryFigureRow[]): Story {
  const recorded = parseStoryImages(row.images);
  const book = parseBook(row.book);
  return {
    id: row.id,
    status: row.status,
    title: row.title,
    storyText: row.story_text,
    createdAt: row.created_at,
    generatedAt: row.generated_at,
    favorite: !!row.favorite,
    figures: figures.map((f) => ({
      uid: f.uid,
      name: f.name,
      category: f.category,
      addedAt: f.added_at,
      entryId: f.id,
    })),
    ...(book && { pages: book.pages }),
    ...(recorded && { images: sceneUrls(row.id, recorded) }),
  };
}

export function createStory(): Story {
  const id = randomUUID();
  insertStoryStmt.run(id, 'collecting', new Date().toISOString());
  logger.info({ storyId: id }, 'story created');
  return getStory(id) as Story;
}

export function getStory(storyId: string): Story | null {
  const row = getStoryStmt.get(storyId) as StoryRow | undefined;
  if (!row) return null;
  const figures = listFiguresForStoryStmt.all(storyId) as StoryFigureRow[];
  return rowToStory(row, figures);
}

export function listStories(): StorySummary[] {
  const rows = listStoriesStmt.all() as StoryRow[];
  return rows.map((row) => {
    const figures = listFiguresForStoryStmt.all(row.id) as StoryFigureRow[];
    const story = rowToStory(row, figures);
    return {
      id: story.id,
      status: story.status,
      title: story.title,
      createdAt: story.createdAt,
      generatedAt: story.generatedAt,
      favorite: story.favorite,
      figureCount: story.figures.length,
      figures: story.figures.map((f) => ({ name: f.name, category: f.category })),
      snippet: story.storyText ? story.storyText.slice(0, 120) : null,
      coverUrl: parseStoryImages(row.images)?.cover ? imageUrl(row.id, 'cover.webp') : null,
    };
  });
}

export function setFavorite(storyId: string, favorite: boolean): Story | null {
  const result = setFavoriteStmt.run(favorite ? 1 : 0, storyId);
  if (result.changes === 0) return null;
  logger.info({ storyId, favorite }, 'story favorite toggled');
  return getStory(storyId);
}

export interface AddFigureResult {
  notFound?: boolean;
  recognized?: boolean;
  duplicate?: boolean;
  figure?: Figure;
  figures?: StoryFigureEntry[];
}

export function addFigure(storyId: string, rawUid: string): AddFigureResult {
  const story = getStoryStmt.get(storyId) as StoryRow | undefined;
  if (!story) {
    logger.warn({ storyId }, 'add figure against unknown story');
    return { notFound: true };
  }

  const resolved = figureService.resolveFigure(rawUid);
  if (!resolved) {
    logger.info({ storyId, uid: rawUid }, 'add figure: not in the deck');
    return { recognized: false };
  }

  const existing = listFiguresForStoryStmt.all(storyId) as StoryFigureRow[];
  const duplicate = existing.some((f) => f.uid === resolved.uid);
  if (duplicate) {
    logger.info({ storyId, uid: resolved.uid, figureName: resolved.name }, 'add figure: already in story');
    return {
      recognized: true,
      duplicate: true,
      figure: resolved,
      figures: (getStory(storyId) as Story).figures,
    };
  }

  insertFigureStmt.run(storyId, resolved.uid, resolved.name, resolved.category, new Date().toISOString());
  logger.info(
    { storyId, uid: resolved.uid, figureName: resolved.name, category: resolved.category },
    'add figure: added to story'
  );

  return {
    recognized: true,
    duplicate: false,
    figure: resolved,
    figures: (getStory(storyId) as Story).figures,
  };
}

export function removeFigure(storyId: string, entryId: string | number): boolean {
  const result = deleteFigureStmt.run(entryId, storyId);
  const removed = result.changes > 0;
  logger.info({ storyId, entryId, removed }, 'figure removed from story');
  return removed;
}

function missingRequiredCategories(figures: StoryFigureEntry[]): Category[] {
  const present = new Set(figures.map((f) => f.category));
  return REQUIRED_CATEGORIES.filter((cat) => !present.has(cat));
}

export interface GenerateResult {
  notFound?: boolean;
  validationError?: boolean;
  missing?: Category[];
}

export interface GenerateOptions {
  length?: StoryLength;
  generateImages?: boolean;
}

// descriptions live on the figures table rather than the story row, so look them up here and hand
// them to both the storyteller and the illustrator - that is what makes a figure like
// "חדר הילדים" come out as that actual room instead of an invented one
function describeFigures(figures: StoryFigureEntry[]): StoryFigureEntry[] {
  return figures.map((f) => {
    const description = figureService.resolveFigure(f.uid)?.description;
    return { ...f, ...(description && { description }), look: figureService.figureLook(f.uid) };
  });
}

const WRITE_ATTEMPTS = 2;

// asks the model again when its answer can't be read as a story, before giving up on it
async function writeStory(prompt: LLMPrompt, onText?: (soFar: string) => void): Promise<ParsedStory> {
  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt++) {
    const raw = await getProvider().generateStory(prompt, onText);
    const story = parseStory(raw);
    if (story.pages.length > 0) return story;
    logger.warn({ attempt, chars: raw.length }, 'story answer was not in the expected shape');
  }
  throw new Error('the storyteller did not return a readable story');
}

export async function generateStory(
  storyId: string,
  options: GenerateOptions = {}
): Promise<Story | GenerateResult> {
  const story = getStory(storyId);
  if (!story) {
    logger.warn({ storyId }, 'generate requested for unknown story');
    return { notFound: true };
  }

  const missing = missingRequiredCategories(story.figures);
  if (missing.length > 0) {
    logger.info({ storyId, missing }, 'generate blocked: missing required categories');
    return { validationError: true, missing };
  }

  const length = options.length || 'medium';
  const wantsImages = options.generateImages !== false; // opt-out, not opt-in - default true

  const log = logger.child({ storyId, llmProvider: config.llmProvider, llmModel: config.llmModel });
  const start = Date.now();
  log.info({ figureCount: story.figures.length, length, wantsImages }, 'generating story: starting');

  const recentRows = recentGeneratedStmt.all(storyId, RECENT_HISTORY_LIMIT) as {
    title: string | null;
    story_text: string | null;
  }[];
  const recent = recentRows.flatMap((r) => (r.story_text ? [{ title: r.title, text: r.story_text }] : []));

  const figures = describeFigures(story.figures);
  const illustrator = wantsImages ? getIllustrator() : null;
  // the first picture is started as soon as its page is written, while the story goes on
  let opening: imageProvider.OpeningScene | null = null;
  const onText = (soFar: string) => {
    if (!illustrator || opening) return;
    const page = parseFirstPage(soFar);
    if (page) opening = illustrator.drawOpening(page, figures);
  };
  const told = (recentBooksStmt.all(storyId, TALE_REST) as { book: string | null }[]).flatMap(
    ({ book }) => parseBook(book)?.tale ?? []
  );
  const tale = pickTale(figures.filter((f) => f.category === 'mood').map((f) => f.uid), told);
  const telling = Math.random() < TOLD_SHARE ? 'told' : 'mixed';
  const { title, pages } = await writeStory(buildPrompt(figures, tale, { recent, length, telling }), onText);
  const book: StoryBook = { pages, tale: tale.id };

  setGeneratedStmt.run(pagesToText(pages), title, new Date().toISOString(), JSON.stringify(book), storyId);
  imageJobs.delete(storyId); // a render of the previous text no longer belongs to this story
  log.info({ durationMs: Date.now() - start, pages: pages.length, title, tale: tale.id, telling }, 'story text generated');

  return illustrator ? withIllustrations(storyId, pages, figures, illustrator, opening) : (getStory(storyId) as Story);
}

type Illustrator = Pick<typeof imageProvider, 'drawOpening' | 'illustratePages'>;

// null when pictures are off. Mock mode (llmProvider === 'mock') uses the offline placeholder
// illustrator, so tests stay offline even though a real OPENAI_API_KEY may be present.
function getIllustrator(): Illustrator | null {
  if (!config.generateImages) return null;
  if (config.llmProvider === 'mock') return mockImageProvider;
  return config.openaiApiKey ? imageProvider : null;
}

// Starts drawing the pages and returns the story as it stands now - the reader gets the text
// and the pictures land later.
function withIllustrations(
  storyId: string,
  pages: string[],
  figures: StoryFigureEntry[],
  illustrator: Illustrator,
  opening: imageProvider.OpeningScene | null
): Story {
  const story = getStory(storyId) as Story;
  pruneImageJobs();
  const job: ImageJob = { status: 'pending', images: pages.map(() => null), updatedAt: Date.now() };
  imageJobs.set(storyId, job);

  // deliberately not awaited
  // a rewritten story may open differently from the page that was drawn early
  const usable = opening && pages[0].startsWith(opening.page) ? opening : null;
  void renderPages(storyId, job, illustrator, pages, figures, usable);
  return { ...story, images: [...job.images], imagesPending: true };
}

async function renderPages(
  storyId: string,
  job: ImageJob,
  illustrator: Illustrator,
  pages: string[],
  figures: StoryFigureEntry[],
  opening: imageProvider.OpeningScene | null
): Promise<void> {
  const log = logger.child({ storyId });
  const start = Date.now();
  // false once the story was regenerated: these pictures belong to a text that is gone
  const isCurrent = () => imageJobs.get(storyId) === job;

  // saves a finished page to disk; while the job is pending a null slot only means "not back
  // yet"; once it is done, a null is a page that couldn't be drawn (or saved) at all
  const saves: Promise<void>[] = [];
  const onScene = (index: number, image: string | null) => {
    if (!image || !isCurrent()) return;
    saves.push(
      saveScene(storyId, index, image)
        .then(() => {
          job.images[index] = sceneUrl(storyId, index);
          job.updatedAt = Date.now();
        })
        .catch((err) => log.error({ err, index }, 'saving story illustration failed'))
    );
  };

  try {
    await illustrator.illustratePages({ pages, figures, opening, onScene });
    await Promise.all(saves);
    if (!isCurrent()) return;

    await recordImages(storyId, job);
    log.info(
      {
        durationMs: Date.now() - start,
        count: job.images.filter(Boolean).length,
        requested: pages.length,
      },
      'story illustrations generated'
    );
  } catch (err) {
    log.error({ err, durationMs: Date.now() - start }, 'story image generation failed');
  } finally {
    job.updatedAt = Date.now();
    job.status = 'done';
  }
}

// The row is updated only after every file is in place, so a listed image always exists.
async function recordImages(storyId: string, job: ImageJob): Promise<void> {
  // the history cover is the opening page, or the first one that made it
  const coverSource = job.images.findIndex(Boolean);
  let cover = false;
  if (coverSource !== -1) {
    try {
      await saveCover(storyId, coverSource);
      cover = true;
    } catch (err) {
      logger.error({ err, storyId }, 'saving story cover failed');
    }
  }
  try {
    setStoryImages(storyId, { scenes: job.images.map(Boolean), cover });
  } catch (err) {
    // nothing will ever point at these files, so don't leave them on disk
    logger.error({ err, storyId }, 'recording story illustrations failed - removing their files');
    job.images = job.images.map(() => null);
    await removeStoryImages(storyId).catch((rmErr) =>
      logger.error({ err: rmErr, storyId }, 'removing story illustrations failed')
    );
  }
}

export { REQUIRED_CATEGORIES };
