import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

// Incident 4: a manager sees only their own team's leads (see server/lib/access.js).
async function setup() {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(t.db, { id: 4, role: 'member', team: 'sales' });
  const insert = t.db.prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)');
  const salesId = Number(insert.run('Sales lead', 's@mail.example', 'x', 'sales').lastInsertRowid);
  const accountsId = Number(insert.run('Accounts lead', 'a@mail.example', 'x', 'accounts').lastInsertRowid);
  return { t, salesId, accountsId };
}

test('a sales manager lists only sales leads', async () => {
  const { t, salesId } = await setup();
  try {
    const res = await t.request('/api/leads', { userId: 2 });
    assert.deepEqual(res.body.map((l) => l.id), [salesId]);
  } finally {
    await t.close();
  }
});

test('an accounts manager lists only accounts leads', async () => {
  const { t, accountsId } = await setup();
  try {
    const res = await t.request('/api/leads', { userId: 3 });
    assert.deepEqual(res.body.map((l) => l.id), [accountsId]);
  } finally {
    await t.close();
  }
});

test('an admin still sees every lead', async () => {
  const { t } = await setup();
  try {
    assert.equal((await t.request('/api/leads', { userId: 1 })).body.length, 2);
  } finally {
    await t.close();
  }
});

test('a sales manager cannot open an Accounts lead by id', async () => {
  const { t, salesId, accountsId } = await setup();
  try {
    assert.equal((await t.request(`/api/leads/${accountsId}`, { userId: 2 })).status, 404);
    assert.equal((await t.request(`/api/leads/${salesId}`, { userId: 2 })).status, 200);
  } finally {
    await t.close();
  }
});

test('a sales manager cannot add a note to an Accounts lead', async () => {
  const { t, accountsId } = await setup();
  try {
    const res = await t.request(`/api/leads/${accountsId}/notes`, { method: 'POST', userId: 2, body: { text: 'hi' } });
    assert.equal(res.status, 404);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 0);
  } finally {
    await t.close();
  }
});

test('a member cannot open another team lead by id', async () => {
  const { t, accountsId } = await setup();
  try {
    assert.equal((await t.request(`/api/leads/${accountsId}`, { userId: 4 })).status, 404);
  } finally {
    await t.close();
  }
});
