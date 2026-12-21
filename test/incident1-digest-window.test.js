import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import { digestWindow, runDigest } from '../server/lib/digest.js';

// Incident 1: the digest window must be "yesterday in IST" no matter which time zone the server runs in.
// AWS Lambda runs in UTC, a developer laptop in India runs in IST, so we check several zones.
const SCHEDULER_RUN = new Date('2026-03-12T03:30:00Z'); // 9:00 AM IST on 12 March

function withTimeZone(tz, fn) {
  const old = process.env.TZ;
  process.env.TZ = tz;
  return Promise.resolve(fn()).finally(() => {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  });
}

for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Kolkata']) {
  test(`digest window is 11 March 00:00-23:59 IST when the server runs in ${tz}`, () =>
    withTimeZone(tz, () => {
      const { ymd, start, end } = digestWindow(SCHEDULER_RUN);
      assert.equal(ymd, '2026-03-11');
      assert.equal(start.toISOString(), '2026-03-10T18:30:00.000Z'); // 00:00 IST
      assert.equal(end.toISOString(), '2026-03-11T18:29:59.999Z'); // 23:59:59.999 IST
    }));
}

test('digest includes a 1:30 AM IST lead when the server runs in UTC', () =>
  withTimeZone('UTC', async () => {
    const db = openDb(':memory:');
    migrate(db);
    const insert = db.prepare('INSERT INTO leads (name, email, message, created_at) VALUES (?, ?, ?, ?)');
    insert.run('Before window', 'a@mail.example', 'x', '2026-03-10T18:29:00.000Z'); // 23:59 IST on 10 March
    insert.run('Late night', 'b@mail.example', 'x', '2026-03-10T20:00:00.000Z'); // 01:30 IST on 11 March
    insert.run('Evening', 'c@mail.example', 'x', '2026-03-11T17:30:00.000Z'); // 23:00 IST on 11 March
    insert.run('After window', 'd@mail.example', 'x', '2026-03-11T18:30:00.000Z'); // 00:00 IST on 12 March
    const mailer = { send: async () => {} };
    const result = await runDigest(db, mailer, SCHEDULER_RUN);
    assert.deepEqual(result.leads.map((l) => l.name), ['Late night', 'Evening']);
  }));
