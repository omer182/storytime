import assert from 'node:assert/strict';
import test from 'node:test';
import deck from '../../src/data/figures.json';
import { pickTale, TALES } from '../../src/data/tales';
import { buildPrompt } from '../../src/llm/promptBuilder';

const moods = Object.keys(deck).flatMap((k) => k.match(/MOOD-(\d+)$/)?.[1] ?? []).map(Number);

test('every plot has its own id and suits moods that exist, and every mood has a choice of plots', () => {
  assert.equal(new Set(TALES.map((t) => t.id)).size, TALES.length);
  for (const t of TALES) assert.ok(t.moods.length > 0 && t.moods.every((m) => moods.includes(m)), t.id);
  for (const m of moods) assert.ok(TALES.filter((t) => t.moods.includes(m)).length >= 3, `mood ${m}`);
});

test('a plot suits the chosen mood and was not told lately', () => {
  const fitting = TALES.filter((t) => t.moods.includes(9));
  const told = fitting.slice(1).map((t) => t.id);
  assert.equal(pickTale(['PLACEHOLDERMOOD09'], told).id, fitting[0].id);
  // all told already: still a story, just not one that fits the mood
  assert.ok(!fitting.includes(pickTale(['PLACEHOLDERMOOD09'], fitting.map((t) => t.id))));
  assert.ok(pickTale([], TALES.map((t) => t.id)));
});

test('the storyteller gets the plot and what to take from it', () => {
  const { user } = buildPrompt([], TALES[0]);
  assert.ok(user.includes(TALES[0].plot) && user.includes(TALES[0].moral));
});
