import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// An existing database, as a server that ran an older release has it.
test('redone starter figures reach an existing database, but the owner\'s own names stay', async () => {
  process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'storytime-')), 'stories.db');
  const db = (await import('../../src/data/db')).default;
  const deck = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/data/figures.json'), 'utf8'));
  const redone = Object.entries(deck).filter(([, f]: any) => f.was) as [string, any][];
  assert.ok(redone.length > 1);
  const insert = db.prepare('INSERT INTO figures (uid, name, category, description, created_at) VALUES (?, ?, ?, ?, ?)');
  const uidOf = (key: string) => key.replace(/-/g, '');
  // the same description on purpose: a new name alone has to arrive too
  redone.forEach(([key, f], i) => insert.run(uidOf(key), i === 0 ? 'השם שלי' : f.was, f.category, f.description, new Date().toISOString()));

  await import('../../src/services/figureService');

  const nameOf = (key: string) => (db.prepare('SELECT name FROM figures WHERE uid = ?').get(uidOf(key)) as any).name;
  assert.equal(nameOf(redone[0][0]), 'השם שלי');
  for (const [key, f] of redone.slice(1)) assert.equal(nameOf(key), f.name);
});
