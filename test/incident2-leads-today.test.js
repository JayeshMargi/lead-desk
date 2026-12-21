import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { startTestServer } from './helpers.js';

// Incident 2: "Leads today" must come from the database, not from memory inside one API process.
// Lambda runs several copies of the API and starts new ones at any time.
const enquiry = (n) => ({ name: `Person ${n}`, email: `p${n}@mail.example`, message: 'Hello', submission_id: `id-${n}` });

function freshDb() {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

test('a second API copy sharing the database reports the same Leads today count', async () => {
  const db = freshDb();
  const copyA = await startTestServer({ db });
  const copyB = await startTestServer({ db });
  try {
    await copyA.request('/api/leads', { method: 'POST', body: enquiry(1) });
    await copyA.request('/api/leads', { method: 'POST', body: enquiry(2) });
    assert.equal((await copyA.request('/api/stats')).body.leadsToday, 2);
    assert.equal((await copyB.request('/api/stats')).body.leadsToday, 2);
  } finally {
    await copyA.close();
    await copyB.close();
  }
});

test('a freshly started API copy (cold start) does not reset Leads today to zero', async () => {
  const db = freshDb();
  const first = await startTestServer({ db });
  try {
    await first.request('/api/leads', { method: 'POST', body: enquiry(1) });
  } finally {
    await first.close(); // the idle copy is frozen and shut down
  }
  const fresh = await startTestServer({ db });
  try {
    assert.equal((await fresh.request('/api/stats')).body.leadsToday, 1);
  } finally {
    await fresh.close();
  }
});

test('"today" means the current day in IST, even when the server clock is UTC', async () => {
  const oldTz = process.env.TZ;
  process.env.TZ = 'UTC';
  const db = freshDb();
  const insert = db.prepare('INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)');
  insert.run('Yesterday 22:30 IST', 'a@mail.example', 'x', '2026-03-11T17:00:00.000Z');
  insert.run('Today 00:30 IST', 'b@mail.example', 'x', '2026-03-11T19:00:00.000Z');
  insert.run('Today 10:00 IST', 'c@mail.example', 'x', '2026-03-12T04:30:00.000Z');
  const t = await startTestServer({ db, clock: () => new Date('2026-03-12T06:00:00Z') }); // 11:30 IST on 12 March
  try {
    assert.equal((await t.request('/api/stats')).body.leadsToday, 2);
  } finally {
    await t.close();
    if (oldTz === undefined) delete process.env.TZ;
    else process.env.TZ = oldTz;
  }
});
