import { AddFigureResult, Category, Figure, Story, StoryLength, StorySummary } from './types';

const API = '/api';
const REQUIRED_CATEGORIES: Category[] = ['character', 'location', 'mood'];

const CATEGORY_LABELS: Record<Category, string> = {
  character: 'דמות',
  location: 'מקום',
  mood: 'מצב רוח',
  object: 'חפץ',
};

const CATEGORY_EMOJI: Record<Category, string> = {
  character: '🧑',
  location: '📍',
  mood: '💭',
  object: '🎒',
};

const MOOD_EMOJI: Record<string, string> = {
  PLACEHOLDERMOOD01: '😄',
  PLACEHOLDERMOOD02: '🧭',
  PLACEHOLDERMOOD03: '😴',
  PLACEHOLDERMOOD04: '🤝',
  PLACEHOLDERMOOD05: '🌱',
  PLACEHOLDERMOOD06: '🦸',
  PLACEHOLDERMOOD07: '🍪',
  PLACEHOLDERMOOD08: '🐌',
  PLACEHOLDERMOOD09: '🧗',
};

// "?v=..." of this very script, so redrawn pictures aren't taken from the browser's old copies
const RELEASE = new URL((document.currentScript as HTMLScriptElement).src).search;

// .jpg first - the generated catalog art is stored as compressed jpg, so the common case
// costs no wasted 404. .png stays as a fallback for hand-dropped files.
function figureImageCandidates(uid: string): string[] {
  return [`figure-images/${uid}.jpg${RELEASE}`, `figure-images/${uid}.png${RELEASE}`];
}

const STATUS_LABELS: Record<string, string> = {
  collecting: 'אוסף דמויות',
  generated: 'הסיפור מוכן',
};

class ApiError extends Error {
  status: number;
  body: { error?: string; missing?: Category[] };

  constructor(message: string, status: number, body: { error?: string; missing?: Category[] }) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

let deck: Figure[] = [];

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id} in the page`);
  return found as T;
}

const el = {
  noStory: byId<HTMLElement>('no-story'),
  wizard: byId<HTMLElement>('wizard'),
  wizardDots: byId<HTMLElement>('wizard-dots'),
  wizardTitle: byId<HTMLElement>('wizard-title'),
  wizardHint: byId<HTMLElement>('wizard-hint'),
  wizardGrid: byId<HTMLElement>('wizard-grid'),
  wizardFinish: byId<HTMLElement>('wizard-finish'),
  wizardCast: byId<HTMLElement>('wizard-cast'),
  wizardBar: byId<HTMLElement>('wizard-bar'),
  btnWizardBack: byId<HTMLButtonElement>('btn-wizard-back'),
  btnWizardNext: byId<HTMLButtonElement>('btn-wizard-next'),
  btnNewStory: byId<HTMLButtonElement>('btn-new-story'),
  btnSurprise: byId<HTMLButtonElement>('btn-surprise'),
  book: byId<HTMLElement>('book'),
  bookTrack: byId<HTMLElement>('book-track'),
  bookCounter: byId<HTMLElement>('book-counter'),
  btnBookClose: byId<HTMLButtonElement>('btn-book-close'),
  btnBookFavorite: byId<HTMLButtonElement>('btn-book-favorite'),
  btnBookPrev: byId<HTMLButtonElement>('btn-book-prev'),
  btnBookNext: byId<HTMLButtonElement>('btn-book-next'),
  tabHistory: byId<HTMLElement>('tab-history'),
  historyList: byId<HTMLElement>('history-list'),
  toast: byId<HTMLElement>('toast'),
  manageList: byId<HTMLElement>('manage-list'),
  newFigureModal: byId<HTMLElement>('new-figure-modal'),
  newFigureModalDialog: byId<HTMLElement>('new-figure-modal').querySelector('.modal') as HTMLElement,
  newFigureForm: byId<HTMLFormElement>('new-figure-form'),
  btnAddFigure: byId<HTMLButtonElement>('btn-add-figure'),
  newFigureCategory: byId<HTMLSelectElement>('new-figure-category'),
  newFigureName: byId<HTMLInputElement>('new-figure-name'),
  newFigureDescription: byId<HTMLTextAreaElement>('new-figure-description'),
  btnCancelNewFigure: byId<HTMLButtonElement>('btn-cancel-new-figure'),
  lengthSegmented: byId<HTMLElement>('length-segmented'),
  imagesChoice: byId<HTMLElement>('images-choice'),
  appShell: document.querySelector('.app-shell') as HTMLElement,
  loadingOverlay: byId<HTMLElement>('loading-overlay'),
  loadingMessage: byId<HTMLElement>('loading-message'),
  appVersion: byId<HTMLElement>('app-version'),
};

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(message: string): void {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 2200);
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(API + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(body.error || `request failed (${res.status})`, res.status, body);
  }
  return body as T;
}

// a figure's picture, or its emoji when it has none
function figureThumb(figure: { uid: string; name: string; category: Category }, className: string): HTMLElement {
  const thumb = document.createElement('div');
  thumb.className = className;
  const emoji = MOOD_EMOJI[figure.uid] || CATEGORY_EMOJI[figure.category];
  if (figure.category === 'mood') {
    thumb.textContent = emoji;
    return thumb;
  }
  const candidates = figureImageCandidates(figure.uid);
  const img = document.createElement('img');
  img.alt = '';
  img.src = candidates.shift()!;
  img.addEventListener('error', () => {
    const nextSrc = candidates.shift();
    if (nextSrc) img.src = nextSrc;
    else thumb.replaceChildren(emoji);
  });
  thumb.appendChild(img);
  return thumb;
}

// ---------------------------------------------------------------- picking a cast, step by step

interface WizardStep {
  category: Category;
  title: string;
  hint: string;
  max: number;
}

const STEPS: WizardStep[] = [
  { category: 'character', title: 'מי בסיפור?', hint: 'אפשר לבחור עד שלושה חברים', max: 3 },
  { category: 'location', title: 'איפה זה קורה?', hint: 'בוחרים מקום אחד', max: 1 },
  { category: 'mood', title: 'איזה סיפור בא לכם?', hint: 'בוחרים אחד', max: 1 },
  { category: 'object', title: 'מה לוקחים איתנו?', hint: 'לא חייבים', max: 2 },
];

// the picks live here until the story is created - nothing is saved for a story nobody finished
let step = 0;
let picked: Figure[] = [];

const picksOf = (category: Category) => picked.filter((f) => f.category === category);

function togglePick(figure: Figure): void {
  const { max } = STEPS[step];
  if (picked.some((f) => f.uid === figure.uid)) {
    picked = picked.filter((f) => f.uid !== figure.uid);
  } else {
    const same = picksOf(figure.category);
    if (same.length >= max) {
      if (max > 1) return showToast(`אפשר לבחור עד ${max}`);
      picked = picked.filter((f) => f.uid !== same[0].uid);
    }
    picked.push(figure);
  }
  syncWizard();
}

function openWizard(startStep: number): void {
  el.noStory.classList.add('hidden');
  el.wizard.classList.remove('hidden');
  el.wizardBar.classList.remove('hidden');
  showStep(startStep);
}

function closeWizard(): void {
  picked = [];
  el.noStory.classList.remove('hidden');
  el.wizard.classList.add('hidden');
  el.wizardBar.classList.add('hidden');
}

function showStep(index: number): void {
  step = index;
  const finish = step === STEPS.length;
  el.wizardGrid.classList.toggle('hidden', finish);
  el.wizardFinish.classList.toggle('hidden', !finish);
  el.wizardTitle.textContent = finish ? 'הכל מוכן!' : STEPS[step].title;
  el.wizardHint.textContent = finish ? 'רוצים להחליף? לחצו על התמונה' : STEPS[step].hint;
  el.wizardGrid.replaceChildren();

  if (!finish) {
    deck
      .filter((f) => f.category === STEPS[step].category)
      .forEach((figure) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'pick-card';
        card.dataset.uid = figure.uid;
        const name = document.createElement('span');
        name.className = 'pick-card-name';
        name.textContent = figure.name;
        const check = document.createElement('span');
        check.className = 'pick-card-check';
        check.textContent = '✓';
        check.setAttribute('aria-hidden', 'true');
        card.append(figureThumb(figure, 'pick-card-thumb'), name, check);
        card.addEventListener('click', () => togglePick(figure));
        el.wizardGrid.appendChild(card);
      });
  }
  syncWizard();
  byId('tab-create').scrollTop = 0;
  el.wizardTitle.focus({ preventScroll: true });
}

function syncWizard(): void {
  const finish = step === STEPS.length;
  el.wizardDots.replaceChildren(
    ...Array.from({ length: STEPS.length + 1 }, (_, i) => {
      const dot = document.createElement('li');
      dot.classList.toggle('done', i < step);
      dot.classList.toggle('current', i === step);
      return dot;
    })
  );

  el.wizardGrid.querySelectorAll<HTMLElement>('.pick-card').forEach((card) => {
    card.setAttribute('aria-pressed', String(picked.some((f) => f.uid === card.dataset.uid)));
  });

  if (finish) {
    el.wizardCast.replaceChildren(
      ...STEPS.flatMap(({ category }, i) =>
        picksOf(category).map((figure) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cast-item';
          btn.setAttribute('aria-label', `להחליף את ${figure.name}`);
          const name = document.createElement('span');
          name.textContent = figure.name;
          btn.append(figureThumb(figure, 'cast-thumb'), name);
          btn.addEventListener('click', () => showStep(i));
          return btn;
        })
      )
    );
    el.btnWizardNext.textContent = '✦ צרו לי סיפור ✦';
    el.btnWizardNext.disabled = false;
    return;
  }
  const { category } = STEPS[step];
  const count = picksOf(category).length;
  const optional = !REQUIRED_CATEGORIES.includes(category);
  el.btnWizardNext.textContent = count === 0 && optional ? 'ממשיכים בלי' : 'הלאה';
  el.btnWizardNext.disabled = count === 0 && !optional;
}

function sample<T>(items: T[], count: number): T[] {
  const pool = [...items];
  return Array.from({ length: Math.min(count, pool.length) }, () =>
    pool.splice(Math.floor(Math.random() * pool.length), 1)[0]
  );
}

function surprise(): void {
  const from = (category: Category, count: number) => sample(deck.filter((f) => f.category === category), count);
  picked = [
    ...from('character', 2),
    ...from('location', 1),
    ...from('mood', 1),
    ...from('object', Math.random() < 0.5 ? 1 : 0),
  ];
  // a deck emptied of a whole category sends the reader to that step instead
  const missing = STEPS.findIndex((s) => REQUIRED_CATEGORIES.includes(s.category) && picksOf(s.category).length === 0);
  openWizard(missing === -1 ? STEPS.length : missing);
}

// ---------------------------------------------------------------- the book

let bookStory: Story | null = null;
let bookSlide = 0;
let bookReturnFocus: HTMLElement | null = null;

const MAX_WORDS_PER_LEGACY_PAGE = 45;

// stories written before books had pages are one long text: group their paragraphs into pages
function legacyPages(text: string): string[] {
  const pages: string[] = [];
  let words = 0;
  for (const raw of text.split(/\n{2,}/)) {
    const paragraph = raw.split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
    if (!paragraph) continue;
    const count = paragraph.split(/\s+/).length;
    if (pages.length > 0 && words + count <= MAX_WORDS_PER_LEGACY_PAGE) {
      pages[pages.length - 1] += `\n${paragraph}`;
      words += count;
    } else {
      pages.push(paragraph);
      words = count;
    }
  }
  return pages;
}

function bookPages(story: Story): string[] {
  return story.pages || legacyPages(story.storyText || '');
}

function imageForPage(story: Story, page: number): string | null {
  const images = story.images || [];
  if (story.pages) return images[page] || null;
  // the three pictures of an old story: opening, middle, ending
  const last = bookPages(story).length - 1;
  const scene = [0, Math.floor(last / 2), last].indexOf(page);
  return scene === -1 ? null : images[scene] || null;
}

function slide(className: string): HTMLElement {
  const section = document.createElement('section');
  section.className = `slide ${className}`;
  return section;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function coverSlide(story: Story): HTMLElement {
  const section = slide('slide-cover');
  const title = document.createElement('h2');
  title.id = 'book-title';
  title.textContent = story.title || 'סיפור לפני השינה';
  const cast = document.createElement('div');
  cast.className = 'cover-cast';
  story.figures.filter((f) => f.category === 'character').slice(0, 3).forEach((f) => cast.appendChild(figureThumb(f, 'cover-thumb')));
  section.append(cast, title, button('✦ מתחילים ✦', 'primary large', () => goToSlide(1)));
  return section;
}

function pageSlide(text: string, page: number): HTMLElement {
  const section = slide('slide-page');
  section.dataset.page = String(page);
  const art = document.createElement('div');
  art.className = 'page-art';
  const words = document.createElement('p');
  words.className = 'page-text';
  words.textContent = text;
  section.append(art, words);
  return section;
}

function endSlide(): HTMLElement {
  const section = slide('slide-end');
  const title = document.createElement('h2');
  title.textContent = 'סוף';
  const moon = document.createElement('div');
  moon.className = 'end-moon';
  moon.textContent = '🌙';
  moon.setAttribute('aria-hidden', 'true');
  const sub = document.createElement('p');
  sub.textContent = 'לילה טוב';
  section.append(
    moon,
    title,
    sub,
    button('שוב מההתחלה', 'primary large', () => goToSlide(0)),
    button('סיפור חדש', 'secondary large', () => {
      closeBook();
      byId('nav-create').click();
    })
  );
  return section;
}

function renderBook(): void {
  const story = bookStory!;
  const slides = [coverSlide(story)];
  bookPages(story).forEach((text, i) => {
    slides.push(pageSlide(text, i));
  });
  slides.push(endSlide());
  el.bookTrack.replaceChildren(...slides);
  syncBookArt();
  syncFavorite();
}

// fills in the pictures that have arrived, leaving the text the reader is looking at alone
function syncBookArt(): void {
  const story = bookStory!;
  el.bookTrack.querySelectorAll<HTMLElement>('.slide-page').forEach((section) => {
    const page = Number(section.dataset.page);
    const src = imageForPage(story, page);
    const art = section.querySelector<HTMLElement>('.page-art')!;
    art.classList.toggle('pending', !src && Boolean(story.imagesPending));
    section.classList.toggle('no-art', !src && !story.imagesPending);
    if (src && art.querySelector('img')?.getAttribute('src') !== src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = `ציור לעמוד ${page + 1}`;
      img.draggable = false;
      art.replaceChildren(img);
    }
  });
}

function syncFavorite(): void {
  const on = Boolean(bookStory?.favorite);
  el.btnBookFavorite.textContent = on ? '★' : '☆';
  el.btnBookFavorite.classList.toggle('active', on);
  el.btnBookFavorite.setAttribute('aria-pressed', String(on));
}

// The slides are sheets stacked like a real Hebrew book, bound on the right. --turn says how far a
// sheet is folded over: 0 lies flat, 1 is turned away to the right.
function sheets(): HTMLElement[] {
  return Array.from(el.bookTrack.children) as HTMLElement[];
}

function setTurn(sheet: HTMLElement, turn: number): void {
  sheet.style.setProperty('--turn', turn.toFixed(4));
}

function goToSlide(index: number, animate = true): void {
  const all = sheets();
  if (all.length === 0) return;
  bookSlide = Math.min(Math.max(index, 0), all.length - 1);
  el.bookTrack.classList.toggle('still', !animate);
  all.forEach((sheet, i) => {
    sheet.style.zIndex = String(all.length - i);
    sheet.classList.toggle('turned', i < bookSlide);
    // the next sheet lies ready under the current one; the ones below it aren't needed yet
    sheet.classList.toggle('waiting', i > bookSlide + 1);
    sheet.inert = i !== bookSlide;
    setTurn(sheet, i < bookSlide ? 1 : 0);
  });
  if (!animate) {
    void el.bookTrack.offsetWidth; // apply the positions before transitions come back
    el.bookTrack.classList.remove('still');
  }
  const page = all[bookSlide].dataset.page;
  el.bookCounter.textContent = page === undefined ? '' : `${Number(page) + 1} / ${bookPages(bookStory!).length}`;
  el.btnBookPrev.disabled = bookSlide === 0;
  el.btnBookNext.disabled = bookSlide === all.length - 1;
}

// Dragging folds the page along with the finger: to the right turns forward, to the left turns back.
const DRAG_START_PX = 8;
const FLICK_PX_PER_MS = 0.4;
const TURN_THRESHOLD = 0.3;

interface PageDrag {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  velocity: number;
  // the sheet being folded, once the drag is clearly sideways
  sheet: HTMLElement | null;
  forward: boolean;
}

let pageDrag: PageDrag | null = null;
let endedDragAt = 0;

el.bookTrack.addEventListener('pointerdown', (event) => {
  if (pageDrag || !event.isPrimary || event.button !== 0) return;
  pageDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastTime: event.timeStamp,
    velocity: 0,
    sheet: null,
    forward: true,
  };
});

el.bookTrack.addEventListener('pointermove', (event) => {
  const drag = pageDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  if (!drag.sheet) {
    if (Math.abs(event.clientY - drag.startY) > Math.max(Math.abs(dx), DRAG_START_PX)) {
      pageDrag = null; // scrolling a long page
      return;
    }
    if (Math.abs(dx) < DRAG_START_PX) return;
    drag.forward = dx > 0;
    const all = sheets();
    const sheet = all[drag.forward ? bookSlide : bookSlide - 1];
    if (!sheet || (drag.forward && bookSlide === all.length - 1)) {
      pageDrag = null; // nothing to turn to
      return;
    }
    drag.sheet = sheet;
    sheet.classList.add('dragging');
    el.bookTrack.setPointerCapture(event.pointerId);
  }
  const elapsed = event.timeStamp - drag.lastTime;
  if (elapsed > 0) drag.velocity = (event.clientX - drag.lastX) / elapsed;
  drag.lastX = event.clientX;
  drag.lastTime = event.timeStamp;
  const folded = dx / (el.bookTrack.clientWidth * 0.8) + (drag.forward ? 0 : 1);
  setTurn(drag.sheet, Math.min(Math.max(folded, 0), 1));
});

function endPageDrag(event: PointerEvent): void {
  const drag = pageDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  pageDrag = null;
  if (!drag.sheet) return;
  drag.sheet.classList.remove('dragging');
  endedDragAt = event.timeStamp;
  const way = drag.forward ? 1 : -1;
  const travelled = ((drag.lastX - drag.startX) * way) / el.bookTrack.clientWidth;
  const flicked = drag.velocity * way > FLICK_PX_PER_MS;
  const turns = event.type === 'pointerup' && (flicked || travelled > TURN_THRESHOLD);
  goToSlide(turns ? bookSlide + way : bookSlide);
}

el.bookTrack.addEventListener('pointerup', endPageDrag);
el.bookTrack.addEventListener('pointercancel', endPageDrag);

// letting go of a page over a button must not press it
el.bookTrack.addEventListener(
  'click',
  (event) => {
    if (endedDragAt && event.timeStamp - endedDragAt < 50) event.stopPropagation();
  },
  true
);

function openBook(story: Story): void {
  bookReturnFocus = document.activeElement as HTMLElement;
  bookStory = story;
  renderBook();
  el.book.classList.remove('hidden');
  el.appShell.inert = true;
  goToSlide(0, false);
  el.bookTrack.focus({ preventScroll: true });
  document.addEventListener('keydown', onBookKeydown);
  history.pushState({ book: story.id }, ''); // the phone's back button closes the book
  if (story.imagesPending) pollIllustrations(story.id);
}

function closeBook(): void {
  if (bookStory) history.back();
  hideBook();
}

function hideBook(): void {
  if (!bookStory) return;
  pageDrag = null;
  stopIllustrationPolling();
  bookStory = null;
  el.book.classList.add('hidden');
  el.appShell.inert = false;
  el.bookTrack.replaceChildren();
  document.removeEventListener('keydown', onBookKeydown);
  if (el.tabHistory.classList.contains('active')) void loadHistory();
  bookReturnFocus?.focus({ preventScroll: true });
}

window.addEventListener('popstate', hideBook);

function onBookKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeBook();
  else if (event.key === 'ArrowLeft') goToSlide(bookSlide + 1);
  else if (event.key === 'ArrowRight') goToSlide(bookSlide - 1);
  else return;
  event.preventDefault();
}

async function loadDeck(): Promise<void> {
  deck = await api<Figure[]>('/figures');
  renderManageList();
}

function renderManageList(): void {
  el.manageList.innerHTML = '';
  if (deck.length === 0) {
    el.manageList.innerHTML = '<p class="empty-hint">אין עדיין דמויות</p>';
    return;
  }
  deck.forEach((figure) => {
    const item = document.createElement('div');
    item.className = 'manage-item';

    const info = document.createElement('div');
    info.className = 'manage-item-info';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = `${figure.name} (${CATEGORY_LABELS[figure.category]})`;
    info.append(figureThumb(figure, 'manage-thumb'), name);

    const removeBtn = document.createElement('button');
    removeBtn.textContent = '✕';
    removeBtn.title = 'הסר';
    removeBtn.setAttribute('aria-label', `הסר את ${figure.name}`);
    removeBtn.addEventListener('click', () => deleteFigureFromDeck(figure.uid));

    item.appendChild(info);
    item.appendChild(removeBtn);
    el.manageList.appendChild(item);
  });
}

let modalReturnFocus: HTMLElement | null = null;

function openNewFigureModal(): void {
  modalReturnFocus = document.activeElement as HTMLElement;
  el.newFigureModal.classList.remove('hidden');
  el.newFigureName.focus();
  document.addEventListener('keydown', onModalKeydown);
}

function closeNewFigureModal(): void {
  el.newFigureForm.reset();
  el.newFigureModal.classList.add('hidden');
  document.removeEventListener('keydown', onModalKeydown);
  modalReturnFocus?.focus();
  modalReturnFocus = null;
}

function onModalKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeNewFigureModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = el.newFigureModalDialog.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
  );
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function submitNewFigure(event: Event): Promise<void> {
  event.preventDefault();
  const name = el.newFigureName.value.trim();
  const category = el.newFigureCategory.value as Category;
  const description = el.newFigureDescription.value.trim();

  if (!name) return;

  try {
    // no uid: the server generates one
    await api<Figure>('/figures', {
      method: 'POST',
      body: JSON.stringify({ name, category, description }),
    });
    closeNewFigureModal();
    await loadDeck();
    showToast(`נוסף: ${name}`);
  } catch (err) {
    showToast((err as Error).message);
  }
}

async function deleteFigureFromDeck(uid: string): Promise<void> {
  try {
    await api(`/figures/${encodeURIComponent(uid)}`, { method: 'DELETE' });
    await loadDeck();
  } catch (err) {
    showToast((err as Error).message);
  }
}

function showLoadingOverlay(message: string): void {
  el.loadingMessage.textContent = message;
  el.loadingOverlay.classList.remove('hidden');
  el.appShell.classList.add('blurred');
}

function hideLoadingOverlay(): void {
  el.loadingOverlay.classList.add('hidden');
  el.appShell.classList.remove('blurred');
}

// how the family likes its stories is remembered on the device
const settings: { length: StoryLength; images: boolean } = {
  length: 'medium',
  images: true,
};
const SETTINGS_KEY = 'storytime-settings';
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
} catch {
  // unreadable or blocked storage - the defaults are fine
}

function changeSettings(change: Partial<typeof settings>): void {
  Object.assign(settings, change);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // not remembered, still used for this story
  }
  syncSettings();
}

function syncSettings(): void {
  el.lengthSegmented.querySelectorAll<HTMLButtonElement>('.segmented-btn').forEach((btn) => {
    const active = btn.dataset.length === settings.length;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
  el.imagesChoice.querySelectorAll<HTMLButtonElement>('.picture-btn').forEach((btn) => {
    const active = (btn.dataset.images === 'yes') === settings.images;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });
}

interface IllustrationsResponse {
  status: 'pending' | 'done' | 'none';
  images: (string | null)[];
}

const ILLUSTRATION_POLL_MS = 2000;
// generous: three scenes, and one that keeps getting refused walks a retry ladder before it gives
// up. Past this the placeholders come down and the story simply stays text-only.
const ILLUSTRATION_POLL_TIMEOUT_MS = 4 * 60 * 1000;

let illustrationPollTimer: number | null = null;

function stopIllustrationPolling(): void {
  if (illustrationPollTimer !== null) {
    clearTimeout(illustrationPollTimer);
    illustrationPollTimer = null;
  }
}

// The text arrives before its pictures: they are collected here and shown as they land.
function pollIllustrations(storyId: string): void {
  stopIllustrationPolling();
  const deadline = Date.now() + ILLUSTRATION_POLL_TIMEOUT_MS;

  const tick = async (): Promise<void> => {
    if (bookStory?.id !== storyId) return;
    let done = Date.now() >= deadline;
    try {
      const res = await api<IllustrationsResponse>(`/stories/${storyId}/images`);
      if (bookStory?.id !== storyId) return;
      // 'none': the server has no job for this story (it restarted) - keep what already arrived
      if (res.status !== 'none') bookStory.images = res.images;
      done = done || res.status !== 'pending';
    } catch {
      // a failed poll is not fatal - the next tick tries again
    }
    if (done) bookStory.imagesPending = false;
    syncBookArt();
    if (!done) illustrationPollTimer = window.setTimeout(tick, ILLUSTRATION_POLL_MS);
  };

  illustrationPollTimer = window.setTimeout(tick, ILLUSTRATION_POLL_MS);
}

const FIRST_PICTURE_POLL_MS = 1000;
const FIRST_PICTURE_TIMEOUT_MS = 45 * 1000;

// One wait before the story instead of an empty picture on its first page. The pages after it are
// drawn while this one is being read. Gives up quietly: the book opens without the picture.
async function waitForFirstPicture(story: Story): Promise<void> {
  showLoadingOverlay('מציירים את הציור הראשון…');
  const deadline = Date.now() + FIRST_PICTURE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await api<IllustrationsResponse>(`/stories/${story.id}/images`);
      if (res.status === 'none') return;
      story.images = res.images;
      story.imagesPending = res.status === 'pending';
      if (res.images[0] || !story.imagesPending) return;
    } catch {
      // the next round tries again
    }
    await new Promise((resolve) => setTimeout(resolve, FIRST_PICTURE_POLL_MS));
  }
}

async function createStory(): Promise<void> {
  el.btnWizardNext.disabled = true;
  showLoadingOverlay('הסיפור נכתב…');
  try {
    const { id } = await api<Story>('/stories', { method: 'POST' });
    for (const { uid, name } of picked) {
      const added = await api<AddFigureResult>(`/stories/${id}/figures`, {
        method: 'POST',
        body: JSON.stringify({ uid }),
      });
      if (!added.recognized) {
        // the deck changed under us (e.g. deleted from another device)
        picked = picked.filter((f) => f.uid !== uid);
        await loadDeck();
        showStep(0);
        return showToast(`${name} כבר לא כאן`);
      }
    }
    const story = await api<Story>(`/stories/${id}/generate`, {
      method: 'POST',
      body: JSON.stringify({
        length: settings.length,
        generateImages: settings.images,
      }),
    });
    if (story.imagesPending) await waitForFirstPicture(story);
    closeWizard();
    openBook(story);
  } catch {
    showToast('הסיפור לא נכתב, נסו שוב');
  } finally {
    hideLoadingOverlay();
    if (!el.wizard.classList.contains('hidden')) syncWizard();
  }
}

async function loadHistory(): Promise<void> {
  const stories = await api<StorySummary[]>('/stories');
  el.historyList.innerHTML = '';
  if (stories.length === 0) {
    el.historyList.innerHTML = '<p class="empty-hint">אין עדיין סיפורים</p>';
    return;
  }
  stories.forEach((s) => {
    const card = document.createElement('article');
    card.className = 'history-item';
    card.dataset.id = s.id;
    const date = new Date(s.createdAt).toLocaleString('he-IL');
    const statusLabel = STATUS_LABELS[s.status] || s.status;
    const heading = s.title || `${statusLabel} · ${s.figureCount} דמויות`;

    if (s.coverUrl) {
      const cover = document.createElement('img');
      cover.className = 'history-cover';
      cover.src = s.coverUrl;
      cover.alt = '';
      cover.loading = 'lazy';
      card.appendChild(cover);
    }

    const body = document.createElement('div');
    body.className = 'history-item-body';
    body.innerHTML = `
      <div class="history-item-head">
        <h3><button type="button" class="history-open"></button></h3>
        <button type="button" class="favorite-btn" aria-label="סמן כמועדף">${s.favorite ? '★' : '☆'}</button>
      </div>
      <div class="muted">${date}</div>
    `;
    // the title button is what opens the story - its ::after stretches over the whole card,
    // so the card is one big tap target while keyboard users get a real button
    body.querySelector('.history-open')!.textContent = heading;
    if (s.snippet) {
      const snippet = document.createElement('p');
      snippet.className = 'muted';
      snippet.textContent = `${s.snippet}…`;
      body.appendChild(snippet);
    }

    if (s.figures.length > 0) {
      const tagList = document.createElement('ul');
      tagList.className = 'figure-list readonly history-tags';
      s.figures.forEach((f) => {
        const li = document.createElement('li');
        li.dataset.cat = f.category;
        const nameSpan = document.createElement('span');
        nameSpan.textContent = f.name;
        li.appendChild(nameSpan);
        tagList.appendChild(li);
      });
      body.appendChild(tagList);
    }
    card.appendChild(body);

    const favoriteBtn = body.querySelector<HTMLButtonElement>('.favorite-btn')!;
    favoriteBtn.classList.toggle('active', s.favorite);
    favoriteBtn.addEventListener('click', () => toggleFavorite(s.id, !s.favorite));

    body.querySelector('.history-open')!.addEventListener('click', () => openHistoryStory(s.id));
    el.historyList.appendChild(card);
  });
}

async function toggleFavorite(storyId: string, favorite: boolean): Promise<void> {
  try {
    await api<Story>(`/stories/${storyId}/favorite`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite }),
    });
    loadHistory();
  } catch (err) {
    showToast((err as Error).message);
  }
}

async function openHistoryStory(id: string): Promise<void> {
  try {
    const [story, art] = await Promise.all([
      api<Story>(`/stories/${id}`),
      api<IllustrationsResponse>(`/stories/${id}/images`),
    ]);
    if (art.status === 'pending') Object.assign(story, { images: art.images, imagesPending: true });
    openBook(story);
  } catch (err) {
    showToast((err as Error).message);
  }
}

document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    byId(`tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'history') void loadHistory();
  });
});

el.btnNewStory.addEventListener('click', () => openWizard(0));
el.btnSurprise.addEventListener('click', surprise);
el.btnWizardBack.addEventListener('click', () => (step === 0 ? closeWizard() : showStep(step - 1)));
el.btnWizardNext.addEventListener('click', () => (step === STEPS.length ? createStory() : showStep(step + 1)));
el.imagesChoice.querySelectorAll<HTMLButtonElement>('.picture-btn').forEach((btn) => {
  btn.addEventListener('click', () => changeSettings({ images: btn.dataset.images === 'yes' }));
});
el.btnBookClose.addEventListener('click', closeBook);
el.btnBookPrev.addEventListener('click', () => goToSlide(bookSlide - 1));
el.btnBookNext.addEventListener('click', () => goToSlide(bookSlide + 1));
el.btnBookFavorite.addEventListener('click', async () => {
  if (!bookStory) return;
  const favorite = !bookStory.favorite;
  await toggleFavorite(bookStory.id, favorite);
  if (bookStory) bookStory.favorite = favorite;
  syncFavorite();
});
el.btnAddFigure.addEventListener('click', openNewFigureModal);
el.newFigureForm.addEventListener('submit', submitNewFigure);
el.btnCancelNewFigure.addEventListener('click', closeNewFigureModal);
el.newFigureModal.addEventListener('click', (event) => {
  if (event.target === el.newFigureModal) closeNewFigureModal();
});
el.lengthSegmented.querySelectorAll<HTMLButtonElement>('.segmented-btn').forEach((btn) => {
  btn.addEventListener('click', () => changeSettings({ length: btn.dataset.length as StoryLength }));
});

async function loadVersion(): Promise<void> {
  try {
    const health = await api<{ status: string; version?: string }>('/health');
    if (health.version) el.appVersion.textContent = `v${health.version}`;
  } catch {
    // purely cosmetic - fine to leave blank if this fails
  }
}

loadDeck();
loadVersion();
syncSettings();
