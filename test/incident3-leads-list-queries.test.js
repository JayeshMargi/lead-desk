import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { addUser } from './helpers.js';

// Incident 3: in production every query is a ~10 ms network round trip, so the NUMBER of queries
// decides how fast the list loads. It must not grow with the number of leads.
function seed(db, leadCount) {
  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  addUser(db, { id: 2, role: 'manager', team: 'sales' });
  const insertLead = db.prepare('INSERT INTO leads (name, email, message, team, owner_id) VALUES (?, ?, ?, ?, ?)');
  const insertNote = db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < leadCount; i++) {
    const { lastInsertRowid } = insertLead.run(`Lead ${i}`, `l${i}@mail.example`, 'Hello', 'sales', i % 2 ? 2 : null);
    for (let n = 0; n < i % 3; n++) insertNote.run(lastInsertRowid, 2, 'note', 'note');
  }
}

async function listAndCountQueries(leadCount) {
  const db = openDb(':memory:');
  migrate(db);
  seed(db, leadCount);
  let queries = 0;
  const countingDb = new Proxy(db, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args) => {
        if (prop === 'prepare') queries += 1;
        return value.apply(target, args);
      };
    },
  });
  const app = createApp({ db: countingDb, mailer: createMailer(db, { delayMs: 1 }) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/leads`, { headers: { 'x-user-id': '1' } });
    return { queries, rows: await res.json() };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('listing leads uses the same small number of queries for 5 leads and for 200 leads', async () => {
  const small = await listAndCountQueries(5);
  const large = await listAndCountQueries(200);
  assert.equal(small.rows.length, 5);
  assert.equal(large.rows.length, 200);
  assert.equal(large.queries, small.queries, `query count grew with lead count (${small.queries} -> ${large.queries})`);
  assert.ok(large.queries <= 3, `expected at most 3 queries, got ${large.queries}`);
});

test('listing still returns owner name and notes count for every lead', async () => {
  const { rows } = await listAndCountQueries(6);
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(byName['Lead 0'].owner_name, null);
  assert.equal(byName['Lead 0'].notes_count, 0);
  assert.equal(byName['Lead 1'].owner_name, 'User 2');
  assert.equal(byName['Lead 1'].notes_count, 1);
  assert.equal(byName['Lead 5'].notes_count, 2);
});

test('notes are looked up through an index on notes.lead_id', () => {
  const db = openDb(':memory:');
  migrate(db);
  const plan = db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) FROM notes WHERE lead_id = ?').all(1);
  assert.ok(plan.some((row) => /USING (COVERING )?INDEX/.test(row.detail)), JSON.stringify(plan));
});
