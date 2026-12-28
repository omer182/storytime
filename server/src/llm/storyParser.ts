const PAGE_BREAK = /^[ \t]*={3,}[ \t]*$/m;

function cleanPage(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function splitPages(raw: string): string[] {
  return raw.trim().split(PAGE_BREAK).map(cleanPage).filter(Boolean);
}

const MIN_PAGE_WORDS = 5;

// a model sometimes gives the story's repeating line a page of its own; it belongs to the page before
function joinFragments(pages: string[]): string[] {
  const joined: string[] = [];
  for (const page of pages) {
    if (joined.length > 0 && page.split(/\s+/).length < MIN_PAGE_WORDS) joined[joined.length - 1] += `\n${page}`;
    else joined.push(page);
  }
  return joined;
}

export interface ParsedStory {
  title: string | null;
  pages: string[];
}

// The LLM puts a title first, then the pages, separated by === lines. A model occasionally skips
// the first separator, so a short first line followed by more text also counts as the title.
export function parseStory(raw: string): ParsedStory {
  const pages = splitPages(raw);
  if (pages.length === 0) return { title: null, pages: [] };

  const [firstLine, ...restOfFirst] = pages[0].split('\n');
  if (firstLine.length > 60) return { title: null, pages: joinFragments(pages) };
  if (restOfFirst.length > 0) {
    return { title: firstLine, pages: joinFragments([restOfFirst.join('\n'), ...pages.slice(1)]) };
  }
  if (pages.length > 1) return { title: firstLine, pages: joinFragments(pages.slice(1)) };
  return { title: null, pages };
}

// The first page of a story that is still being written, once it is complete. Null until then.
export function parseFirstPage(soFar: string): string | null {
  const lastBreak = soFar.lastIndexOf('\n===');
  if (lastBreak === -1) return null;
  const { title, pages } = parseStory(soFar.slice(0, lastBreak));
  return title && pages.length > 0 ? pages[0] : null;
}
