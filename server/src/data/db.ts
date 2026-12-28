import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import config from '../config';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'collecting',
    story_text TEXT,
    created_at TEXT NOT NULL,
    generated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS story_figures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    story_id TEXT NOT NULL,
    uid TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    added_at TEXT NOT NULL,
    FOREIGN KEY (story_id) REFERENCES stories(id)
  );

  CREATE INDEX IF NOT EXISTS idx_story_figures_story_id ON story_figures(story_id);

  CREATE TABLE IF NOT EXISTS figures (
    uid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  -- every starter-deck uid this db has ever been seeded with. Lets new entries in the bundled
  -- deck reach an existing db on the next boot, while a figure the user deleted through the UI
  -- stays deleted instead of coming back on every restart.
  CREATE TABLE IF NOT EXISTS seeded_figures (
    uid TEXT PRIMARY KEY,
    seeded_at TEXT NOT NULL
  );
`);

// migration: `title` was added after the `stories` table already existed in deployed dbs -
// CREATE TABLE IF NOT EXISTS above doesn't alter a table that's already there
try {
  db.exec('ALTER TABLE stories ADD COLUMN title TEXT');
} catch {
  // column already exists
}

try {
  db.exec('ALTER TABLE stories ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
} catch {
  // column already exists
}

// JSON StoryImagesRecord - which illustration files were saved for the story (null: none)
try {
  db.exec('ALTER TABLE stories ADD COLUMN images TEXT');
} catch {
  // column already exists
}

// JSON StoryBook - the story's pages (null: written before pages existed)
try {
  db.exec('ALTER TABLE stories ADD COLUMN book TEXT');
} catch {
  // column already exists
}

export default db;
