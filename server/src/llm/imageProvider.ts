import fs from 'fs';
import path from 'path';
import OpenAI, { toFile } from 'openai';
import sharp from 'sharp';
import config from '../config';
import logger from '../logger';
import { modelLimits } from './openaiProvider';
import { recordFailure, recordSpend } from './spend';
import { StoryFigureEntry } from '../types';

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    if (!config.openaiApiKey) {
      throw new Error('OPENAI_API_KEY is not set');
    }
    client = new OpenAI({ apiKey: config.openaiApiKey, maxRetries: 5 });
  }
  return client;
}

// repeated verbatim in every scene prompt so the images read as one consistent picture book,
// not 3 unrelated pieces of art
const ART_STYLE =
  'Disney/Pixar-style 2D animated children\'s book illustration. Warm, whimsical, soft rounded ' +
  'shapes, gentle vibrant colors, expressive friendly character faces. Not photorealistic.';

// only used if the scene writer leaves it out - see writeScenePrompts
const GENERIC_FALLBACK_PROMPT =
  'A wide, peaceful establishing view of a warm, magical storybook landscape. No people, no ' +
  `animals, no characters of any kind - only the empty landscape and its scenery. ${ART_STYLE}`;

const SCENE_SYSTEM_PROMPT = `You are the art director of a children's picture book. You get the story (in Hebrew) split into numbered pages and the cast it was built from, and you write one image-generation prompt per requested page.

Answer with a JSON object only:
{"cast": "...", "prompts": {"<page number>": "...", ...}, "visible": {"<page number>": [<cast numbers>], ...}, "fallback": "..."}

- "cast": one English sentence per character in the story, fixing exactly how it looks: species, size, colors, notable features, outfit.
- "prompts": exactly one prompt for each requested page number, showing the one moment on that page that is most fun to look at.
- "visible": for each requested page, the numbers of the cast entries that can be seen in its picture (characters, objects and the place).
- "fallback": used only if a page can't be drawn: a wide establishing view of the story's main setting with NO characters in it - no people, no animals, no creatures, only the empty scenery.

Rules, all mandatory:
- Every prompt must be written in English and stand on its own: the image model sees one prompt at a time and nothing else. Spell out each visible character's full look from the cast sheet in every prompt where it appears, in the same words, so it is recognizably the same character on every page.
- Make the pages look different from each other: vary the camera (close-up, wide, from above, from behind), the poses and the part of the setting. Show the action and the faces.
- Only depict characters, creatures, and settings that literally appear in the given story and cast list. Never invent a new character (especially never add a human child or narrator who isn't in the story) and never omit a character who should be on that page.
- Never name a real-world franchise character (superhero, comic-book, video-game or animation-studio characters) and never describe one recognizably. When the cast contains one, depict an ORIGINAL character in the same role instead: keep the archetype (a mighty green-skinned giant, a brave masked night-hero, a small woodland fawn) but change the signature look - different costume colors, different garments, no trademark emblem, mask shape, or silhouette. A reader must not be able to name the original character.
- A cast entry may come with a description after the colon. Where it does, it is authoritative for how that character or place actually looks: carry its concrete details into every prompt that shows it. A described place is a real, specific place - draw that room or that landscape with its own furniture, colors and light, never a generic stand-in.
- An entry with a LOOK is drawn exactly like that LOOK, in those words - it is already an original design, so change nothing.
- Absolutely no text, letters, words, numbers, signs, or writing of any kind anywhere in the image.
- This is a painted picture book, not a comic: no speech or thought bubbles, no motion lines, no symbols floating above heads. When someone talks, show it with an open mouth, a gesture and a look, and never mention what is said.
- Each prompt must end with exactly this style instruction, verbatim: "${ART_STYLE}"`;

// the first page, drawn while the rest of the story is still being written
export interface OpeningScene {
  page: string;
  // the prompt it is drawn from (null: none could be written), known well before the picture
  prompt: Promise<string | null>;
  image: Promise<string | null>;
}

export interface IllustrationRequest {
  pages: string[];
  figures: StoryFigureEntry[];
  opening?: OpeningScene | null;
  // called for every page as its picture is ready; null where it couldn't be drawn
  onScene: (index: number, image: string | null) => void;
}

interface Scene {
  prompt: string;
  // the figures seen in the picture, whose cards it is drawn from
  visible: StoryFigureEntry[];
}

interface ScenePrompts {
  // one per requested page; a page the writer skipped is null and gets the fallback view
  scenes: (Scene | null)[];
  // characters-free view of the setting, in English like the rest - the last rung of generateImage
  fallback: string;
}

// `earlier` holds the prompts of pages already being drawn (by page index), so the same characters
// keep the same look on the pages after them
async function writeScenePrompts(
  pages: string[],
  pageIndexes: number[],
  figures: StoryFigureEntry[],
  earlier: Map<number, string> = new Map()
): Promise<ScenePrompts> {
  const castLines = figures
    .map((f, i) => `${i + 1}. ${f.name} (${f.category})${f.description ? `: ${f.description}` : ''}${f.look ? ` LOOK: ${f.look}` : ''}`)
    .join('\n');
  const story = pages.map((text, i) => `[page ${i + 1}]\n${text}`).join('\n\n');
  const drawn = [...earlier].map(([i, prompt]) => `[page ${i + 1}] ${prompt}`).join('\n');
  const userContent =
    `Cast:\n${castLines}\n\n` +
    `Story:\n${story}\n\n` +
    (drawn && `Prompts of pages already drawn - describe the same characters in the same words, and vary the camera:\n${drawn}\n\n`) +
    `Write prompts for pages: ${pageIndexes.map((i) => i + 1).join(', ')}`;

  const start = Date.now();
  const res = await getClient().chat.completions.create({
    model: config.scenePromptModel,
    ...modelLimits(config.scenePromptModel, 5000),
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SCENE_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  });

  recordSpend(config.scenePromptModel, res.usage);

  const raw = res.choices[0]?.message?.content?.trim() || '';
  let parsed: { prompts?: Record<string, unknown>; visible?: Record<string, unknown>; fallback?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    logger.error({ raw, durationMs: Date.now() - start }, 'scene prompt writer returned invalid JSON');
    throw new Error('scene prompt writer returned invalid JSON');
  }
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const scenes = pageIndexes.map((i): Scene | null => {
    const prompt = text(parsed.prompts?.[String(i + 1)]);
    if (!prompt) return null;
    const numbers = parsed.visible?.[String(i + 1)];
    const visible = Array.isArray(numbers) ? figures.filter((_, n) => numbers.map(Number).includes(n + 1)) : figures;
    return { prompt, visible };
  });
  if (!scenes.some(Boolean)) throw new Error('scene prompt writer returned no prompts');
  logger.debug({ scenes, durationMs: Date.now() - start }, 'scene prompts written');
  return {
    scenes,
    fallback: text(parsed.fallback) || GENERIC_FALLBACK_PROMPT,
  };
}

// The image API moderates the *generated image* as well as the prompt (moderation_stage:
// "output"), and that check is non-deterministic - the same innocent picture-book prompt can
// pass on one call and trip on the next. So a block is retried as-is once, then once more with
// an explicit wholesomeness clause appended, before the scene is given up on.
const SAFETY_CLAUSE =
  ' Wholesome, innocent, age-appropriate for young children: fully clothed characters, ' +
  'friendly expressions, no violence, no scary imagery.';

function isModerationBlocked(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'moderation_blocked';
}

// The illustrations travel to the phone inline in the JSON response as base64, so encoding
// dominates the payload: the same 1024px picture is ~2.4MB as base64 PNG and ~165KB as base64
// WebP q75. At the size these are actually displayed (a ~355px-wide column, so ~1024px on a 3x
// screen) the two are indistinguishable, so PNG only ever cost bandwidth.
const IMAGE_FORMAT = 'webp' as const;
const IMAGE_COMPRESSION = 75;

// the API accepts only these three, and rejects an upload whose mimetype it can't read - a bare
// read stream arrives as application/octet-stream, so the type is always set explicitly below
const PHOTO_MIMETYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};
const PHOTO_EXTENSIONS = Object.keys(PHOTO_MIMETYPES);

// A location can have a real photograph of itself on disk (see config.referencePhotosPath).
// Returns the first one found for this story's places - that photo becomes the base every scene
// is painted over, so the story happens in the real room rather than an imagined one.
export function findReferencePhoto(figures: StoryFigureEntry[]): string | null {
  for (const figure of figures) {
    if (figure.category !== 'location') continue;
    for (const ext of PHOTO_EXTENSIONS) {
      const candidate = path.join(config.referencePhotosPath, `${figure.uid}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Wrapped around each scene prompt when a reference photo is in play. The room has to survive the
// restyling - a picture of some other bedroom would defeat the point - while everything in it is
// repainted, so the instruction is explicit about which parts are fixed and which are not.
function buildEditPrompt(prompt: string): string {
  return (
    'Repaint the photograph (image 1) of a real room as a hand-illustrated scene from a children\'s ' +
    'picture book. Keep the room itself recognizable: the same layout, the same furniture in ' +
    'the same places, the same proportions, window and light direction. Do not photograph it - ' +
    'redraw every surface in the illustration style, warm and storybook-magical. Then set this ' +
    `scene inside that room: ${prompt}`
  );
}

// Said with every picture, whatever its scene prompt says
const NOT_A_COMIC =
  ' A wordless painted picture-book page, not a comic: no speech bubbles, no thought bubbles, no ' +
  'text, no motion lines, no symbols or marks floating above or around heads.';

// The card the children picked a figure by. Moods have none, and neither do the owner's own figures.
function findCard(figure: StoryFigureEntry): string | null {
  if (!figure.look) return null; // cards without a look are older art, not made to be drawn from
  const card = path.join(config.figureCardsPath, `${figure.uid}.jpg`);
  return fs.existsSync(card) ? card : null;
}

// Words alone let a character drift from its card, so the cards go along with the prompt
function buildCardPrompt(prompt: string, cards: StoryFigureEntry[], firstImage: number): string {
  if (cards.length === 0) return prompt;
  const list = cards.map((f, i) => `Image ${firstImage + i} is the ${f.category}: ${f.look}.`).join(' ');
  return (
    `Reference cards: ${list} Draw each of them exactly as on its card: the same face, body shape, ` +
    'proportions, colors, markings, clothes and accessories, so a child recognizes it at once. Only ' +
    'the pose, expression and camera change. Take nothing else from the cards: not their dark starry ' +
    'background and not their centered pose. Show each one once. ' +
    `Paint this new scene: ${prompt}`
  );
}

// Input pictures are billed by size, and a card this small still pins down the whole look
const CARD_SIZE = 320;

async function uploadCard(file: string) {
  const small = await sharp(file).resize(CARD_SIZE, CARD_SIZE).jpeg({ quality: 90 }).toBuffer();
  return toFile(small, path.basename(file), { type: 'image/jpeg' });
}

function uploadPhoto(file: string) {
  return toFile(fs.createReadStream(file), path.basename(file), {
    type: PHOTO_MIMETYPES[path.extname(file).toLowerCase()],
  });
}

async function requestImage(
  scenePrompt: string,
  visible: StoryFigureEntry[],
  referencePhoto: string | null
): Promise<string> {
  const shared = {
    model: config.imageModel,
    // 1024x1024 is the smallest the gpt-image models offer (256/512 are dall-e-2 only)
    size: '1024x1024' as const,
    quality: config.imageQuality,
    output_format: IMAGE_FORMAT,
    output_compression: IMAGE_COMPRESSION,
    n: 1,
  };

  const cards = visible.filter((f) => findCard(f));
  const withCards = buildCardPrompt(scenePrompt, cards, referencePhoto ? 2 : 1) + NOT_A_COMIC;
  const prompt = referencePhoto ? buildEditPrompt(withCards) : withCards;

  // a fresh upload per call: these are retried, and a consumed stream cannot be replayed
  const images = await Promise.all([
    ...(referencePhoto ? [uploadPhoto(referencePhoto)] : []),
    ...cards.map((f) => uploadCard(findCard(f)!)),
  ]);
  const res = images.length
    ? await getClient().images.edit({ ...shared, image: images, prompt })
    : await getClient().images.generate({ ...shared, prompt });
  recordSpend(config.imageModel, res.usage);
  logger.debug({ cards: cards.length, usage: res.usage }, 'picture tokens');

  const b64 = res.data?.[0]?.b64_json;
  if (!b64) {
    throw new Error('image generation returned no data');
  }
  return `data:image/${IMAGE_FORMAT};base64,${b64}`;
}

const DEBRAND_SYSTEM_PROMPT = `You rewrite children's-book image prompts that an image model refused to draw.

The refusal is almost always because the scene depicts a recognizable copyrighted or trademarked character.

Rewrite the prompt so that every character is unmistakably ORIGINAL: keep the scene, setting, action, mood and the same number of characters, but replace any franchise name with a plain descriptive one and change each borrowed costume - different colors, different garments, no trademark emblem, mask shape, or silhouette.

Output only the rewritten prompt, on one line, with no commentary.`;

async function debrandPrompt(prompt: string): Promise<string> {
  const res = await getClient().chat.completions.create({
    model: config.scenePromptModel,
    ...modelLimits(config.scenePromptModel, 500),
    messages: [
      { role: 'system', content: DEBRAND_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
  });
  recordSpend(config.scenePromptModel, res.usage);
  const rewritten = res.choices[0]?.message?.content?.trim();
  if (!rewritten) {
    throw new Error('de-branding rewrite returned nothing');
  }
  return rewritten;
}

// Returns null rather than throwing: one blocked page shouldn't cost the reader the others.
// `fallbackPrompt` is the last resort - an empty establishing shot of the setting with no
// characters in it at all, which leaves the safety system nothing to object to.
async function generateImage(
  scene: Scene,
  index: number,
  fallbackPrompt: string,
  referencePhoto: string | null
): Promise<string | null> {
  const start = Date.now();
  // Each rung is tried only if the one before it was blocked: the same prompt again (the output
  // check is non-deterministic), then a wholesomeness nudge, then an LLM rewrite that strips out
  // the borrowed characters, then the characters-free setting shot.
  const { prompt, visible } = scene;
  const attempts: (() => Promise<string>)[] = [
    async () => requestImage(prompt, visible, referencePhoto),
    async () => requestImage(prompt, visible, referencePhoto),
    async () => requestImage(prompt + SAFETY_CLAUSE, visible, referencePhoto),
    async () => requestImage(await debrandPrompt(prompt), [], referencePhoto),
    async () => requestImage(fallbackPrompt, [], referencePhoto),
  ];

  for (let attempt = 0; attempt < attempts.length; attempt++) {
    try {
      const image = await attempts[attempt]();
      logger.debug(
        {
          index,
          attempt,
          model: config.imageModel,
          fromPhoto: Boolean(referencePhoto),
          durationMs: Date.now() - start,
        },
        'illustration generated'
      );
      return image;
    } catch (err) {
      recordFailure(err);
      const blocked = isModerationBlocked(err);
      const lastAttempt = attempt === attempts.length - 1;
      if (blocked && !lastAttempt) {
        logger.warn(
          { index, attempt, model: config.imageModel },
          'illustration blocked by the safety system, retrying'
        );
        continue;
      }
      logger.error(
        { err, index, attempt, blocked, model: config.imageModel, durationMs: Date.now() - start },
        'illustration generation failed'
      );
      return null;
    }
  }
  return null;
}

// a book has up to 13 pages; drawing them all at once runs into the image API's rate limit
const MAX_PARALLEL_IMAGES = 5;

// Writing all the prompts at once would keep every picture waiting for the last one, so the pages
// the reader reaches first get theirs first.
const FIRST_BATCH_PAGES = 2;

export function drawOpening(page: string, figures: StoryFigureEntry[]): OpeningScene {
  const written = writeScenePrompts([page], [0], figures).catch((err) => {
    logger.error({ err }, 'writing the first scene prompt failed');
    return null;
  });
  return {
    page,
    prompt: written.then((result) => result?.scenes[0]?.prompt ?? null),
    image: written.then((result) =>
      result ? generateImage(result.scenes[0]!, 0, result.fallback, findReferencePhoto(figures)) : null
    ),
  };
}

export async function illustratePages(request: IllustrationRequest): Promise<void> {
  const { pages, figures, opening, onScene } = request;
  const referencePhoto = findReferencePhoto(figures);
  if (referencePhoto) {
    logger.info({ referencePhoto }, 'illustrating over a reference photo of the real place');
  }

  const prompts = new Map<number, string>();
  const drawing: Promise<void>[] = [];
  const openingPrompt = await opening?.prompt;
  if (opening && openingPrompt) {
    prompts.set(0, openingPrompt);
    drawing.push(opening.image.then((image) => onScene(0, image)));
  }

  // pages are taken in reading order, a few at a time
  const waiting: (() => Promise<void>)[] = [];
  let busy = 0;
  const draw = (task: () => Promise<void>): Promise<void> =>
    new Promise((resolve) => {
      waiting.push(() => task().finally(resolve));
      startNext();
    });
  const startNext = (): void => {
    while (busy < MAX_PARALLEL_IMAGES && waiting.length > 0) {
      busy += 1;
      void waiting.shift()!().finally(() => {
        busy -= 1;
        startNext();
      });
    }
  };

  const left = pages.map((_, i) => i).filter((i) => !prompts.has(i));
  for (const batch of [left.slice(0, FIRST_BATCH_PAGES), left.slice(FIRST_BATCH_PAGES)]) {
    if (batch.length === 0) continue;
    try {
      const { scenes, fallback } = await writeScenePrompts(pages, batch, figures, prompts);
      batch.forEach((index, i) => {
        const scene = scenes[i] || { prompt: fallback, visible: [] };
        if (scenes[i]) prompts.set(index, scene.prompt);
        drawing.push(
          draw(async () => onScene(index, await generateImage(scene, index, fallback, referencePhoto)))
        );
      });
    } catch (err) {
      logger.error({ err, batch }, 'writing scene prompts failed'); // the other pages still get theirs
    }
  }
  await Promise.all(drawing);
}
