import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFirstPage, parseStory } from '../../src/llm/storyParser';

const PAGE_1 = 'פופי רצה לנשוף אש אמיתית';
const PAGE_2 = 'במקום אש יצאה בועת סבון';

test('story answers are read whether or not the title has its own separator', () => {
  const expected = { title: 'כותרת', pages: [PAGE_1, PAGE_2] };
  assert.deepEqual(parseStory(`כותרת\n===\n${PAGE_1}\n===\n${PAGE_2}`), expected);
  assert.deepEqual(parseStory(`כותרת\n\n${PAGE_1}\n===\n${PAGE_2}`), expected);
});

test('a line left alone on a page joins the page before it', () => {
  assert.deepEqual(parseStory(`כותרת\n===\n${PAGE_1}\n===\nבועה, תעלי!\n===\n${PAGE_2}`).pages, [
    `${PAGE_1}\nבועה, תעלי!`,
    PAGE_2,
  ]);
});

test('the first page is known as soon as it is complete, and not before', () => {
  assert.equal(parseFirstPage('כותרת'), null);
  assert.equal(parseFirstPage(`כותרת\n===\n${PAGE_1}`), null);
  assert.equal(parseFirstPage(`כותרת\n===\n${PAGE_1}\n===`), PAGE_1);
  assert.equal(parseFirstPage(`כותרת\n===\n${PAGE_1}\n===\n${PAGE_2}\n===\n`), PAGE_1);
});
