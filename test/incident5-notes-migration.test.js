import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { startTestServer, addUser } from './helpers.js';

// Incident 5: migration 003 added notes.content but its UPDATE copied nothing, so old notes read as empty.
// Migration 003 has already run in production and must not be edited, so a NEW migration repairs the data.
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../server/migrations');

// A database in the state production is in today: migrations 001-003 applied, old notes stored in `body`.
function productionDb() {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  for (const f of ['001_init.sql', '002_notes.sql', '003_notes_content.sql']) copyFileSync(join(MIGRATIONS, f), join(dir, f));
  const db = openDb(':memory:');
  migrate(db, dir);
  addUser(db, { id: 2, role: 'manager', team: 'sales' });
  db.prepare("INSERT INTO leads (id, name, email, message, team) VALUES (1, 'Old lead', 'o@mail.example', 'x', 'sales')").run();
  db.prepare("INSERT INTO notes (lead_id, author_id, body) VALUES (1, 2, 'Called, waiting on a reply')").run();
  // A note saved after 003 went live (the app writes both columns); it must not be overwritten.
  db.prepare("INSERT INTO notes (lead_id, author_id, body, content) VALUES (1, 2, 'old text', 'edited text')").run();
  return db;
}

test('notes written before migration 003 show their text after the upgrade', async () => {
  const db = productionDb();
  migrate(db); // deploy: applies the migrations that are new
  const t = await startTestServer({ db });
  try {
    const res = await t.request('/api/leads/1', { userId: 2 });
    assert.deepEqual(res.body.notes.map((n) => n.text), ['Called, waiting on a reply', 'edited text']);
  } finally {
    await t.close();
  }
});

test('the repair does not touch notes that already have content, and keeps `body`', () => {
  const db = productionDb();
  migrate(db);
  const rows = db.prepare('SELECT body, content FROM notes ORDER BY id').all();
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { body: 'Called, waiting on a reply', content: 'Called, waiting on a reply' },
    { body: 'old text', content: 'edited text' },
  ]);
});

test('running the migrations again changes nothing', () => {
  const db = productionDb();
  migrate(db);
  assert.deepEqual(migrate(db), []);
});
