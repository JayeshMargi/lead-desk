import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { startTestServer } from './helpers.js';

// Incident 6: the same form submission (same submission_id) must create one lead and one thank-you email,
// even when it arrives twice at once (double tap) or again later (retry on a slow connection).
const form = (extra = {}) => ({ name: 'Asha', email: 'asha@mail.example', message: 'Quote please', ...extra });
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('two simultaneous requests with the same submission_id create one lead and one email', async () => {
  const t = await startTestServer();
  try {
    const body = form({ submission_id: 'sub-1' });
    const [a, b] = await Promise.all([
      t.request('/api/leads', { method: 'POST', body }),
      t.request('/api/leads', { method: 'POST', body }),
    ]);
    assert.ok(a.status < 300 && b.status < 300, `statuses ${a.status}, ${b.status}`);
    assert.equal(a.body.id, b.body.id);
    assert.equal(count(t.db, 'leads'), 1);
    assert.equal(count(t.db, 'outbox'), 1);
  } finally {
    await t.close();
  }
});

test('a later retry with the same submission_id does not add a lead or an email', async () => {
  const t = await startTestServer();
  try {
    const body = form({ submission_id: 'sub-2' });
    const first = await t.request('/api/leads', { method: 'POST', body });
    const retry = await t.request('/api/leads', { method: 'POST', body });
    assert.equal(first.status, 201);
    assert.ok(retry.status < 300);
    assert.equal(retry.body.id, first.body.id);
    assert.equal(count(t.db, 'leads'), 1);
    assert.equal(count(t.db, 'outbox'), 1);
  } finally {
    await t.close();
  }
});

test('different submission_ids from the same person are separate, legitimate leads', async () => {
  const t = await startTestServer();
  try {
    await t.request('/api/leads', { method: 'POST', body: form({ submission_id: 'sub-a' }) });
    await t.request('/api/leads', { method: 'POST', body: form({ submission_id: 'sub-b' }) });
    assert.equal(count(t.db, 'leads'), 2);
    assert.equal(count(t.db, 'outbox'), 2);
  } finally {
    await t.close();
  }
});

test('a form without a submission_id still creates a lead', async () => {
  const t = await startTestServer();
  try {
    assert.equal((await t.request('/api/leads', { method: 'POST', body: form() })).status, 201);
    assert.equal((await t.request('/api/leads', { method: 'POST', body: form() })).status, 201);
    assert.equal(count(t.db, 'leads'), 2);
  } finally {
    await t.close();
  }
});

test('a failing email provider does not lose the lead, and a retry does not duplicate it', async () => {
  const t = await startTestServer({ mailer: { send: async () => { throw new Error('provider down'); } } });
  try {
    const body = form({ submission_id: 'sub-3' });
    const first = await t.request('/api/leads', { method: 'POST', body });
    const retry = await t.request('/api/leads', { method: 'POST', body });
    assert.equal(first.status, 201);
    assert.ok(retry.status < 300);
    assert.equal(count(t.db, 'leads'), 1);
  } finally {
    await t.close();
  }
});

test('the database itself refuses a second lead with the same submission_id', async () => {
  const db = openDb(':memory:');
  migrate(db);
  const insert = db.prepare('INSERT INTO leads (name, email, message, submission_id) VALUES (?, ?, ?, ?)');
  insert.run('A', 'a@mail.example', 'x', 'same');
  assert.throws(() => insert.run('A', 'a@mail.example', 'x', 'same'), /UNIQUE/);
  insert.run('B', 'b@mail.example', 'x', null); // leads without an id are not constrained
  insert.run('C', 'c@mail.example', 'x', null);
});

test('upgrading a database that already contains duplicate leads succeeds and deletes nothing', () => {
  const migrations = join(dirname(fileURLToPath(import.meta.url)), '../server/migrations');
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  for (const f of readdirSync(migrations).filter((f) => !f.startsWith('006'))) copyFileSync(join(migrations, f), join(dir, f));
  const db = openDb(':memory:');
  migrate(db, dir);
  const insert = db.prepare('INSERT INTO leads (name, email, message, submission_id) VALUES (?, ?, ?, ?)');
  insert.run('Dup', 'd@mail.example', 'x', 'dup-id');
  insert.run('Dup', 'd@mail.example', 'x', 'dup-id');
  insert.run('Other', 'o@mail.example', 'x', 'other-id');
  assert.doesNotThrow(() => migrate(db)); // applies 006
  assert.equal(count(db, 'leads'), 3);
  assert.throws(() => insert.run('Dup', 'd@mail.example', 'x', 'dup-id'), /UNIQUE/);
});
