# Incidents

Six problems were reported against Lead Desk 1.4.0. Each was investigated from the source code, reproduced with a
regression test that **failed before the fix and passes after it**, and fixed with the smallest change that removes the cause.

**How to read this:** *Confirmed* means shown by code and by a test that I ran. *Not verified* means it depends on
production infrastructure I do not have access to (AWS Lambda, the hosted SQLite service). Production was never accessed.

Test command (from the README): `npm test`. Baseline before any change: 4 tests, all passing. Final: **30 tests, 30 passing.**

| # | Problem | Root cause (one line) | Fix | Regression test |
|---|---|---|---|---|
| 1 | Late-night leads missing from digest | Window start parsed in the server's time zone (UTC on Lambda), not IST | Add `+05:30` | `test/incident1-digest-window.test.js` |
| 2 | "Leads today" resets to zero | Counter kept in one process's memory; Lambda has many/cold-started copies | Count from the database | `test/incident2-leads-today.test.js` |
| 3 | Slow leads list | N+1 queries (2 extra per lead) x ~10 ms round trip; no index on `notes.lead_id` | One query + index | `test/incident3-leads-list-queries.test.js` |
| 4 | Manager sees Accounts leads | `leadScope` gave managers `1 = 1`; by-id endpoints had no scope check | Team scope for managers; scope on detail and notes | `test/incident4-team-access.test.js` |
| 5 | Notes empty after migration | Migration 003 `UPDATE ... WHERE content IS NOT NULL` matched nothing | New migration 005 backfills | `test/incident5-notes-migration.test.js` |
| 6 | Duplicate leads and emails | No idempotency: `submission_id` stored but never checked; email sent before insert; button not disabled | Unique index, insert-then-email, disable button | `test/incident6-duplicate-submissions.test.js` |

Also found, not one of the six: `npm test` crashed on Node 22 (see "Additional finding" at the end).

---

## Incident 1: Missing late-night leads

**Reported:** "Leads that come in late at night are missing from the next morning's summary."

**Files investigated:** `server/lib/digest.js`, `server/app.js` (digest route), `server/migrations/001_init.sql` (how `created_at` is stored), README "Production".

**Investigation:** The digest asks for "yesterday in IST". `created_at` is stored as a UTC ISO string, so the window is
turned into UTC strings and compared. In `digestWindow` the two ends of the window were built differently:

```js
const start = new Date(`${ymd}T00:00:00`);          // no offset
const end   = new Date(`${ymd}T23:59:59.999+05:30`); // explicit IST
```

A date-time string with no offset is read in the **server's local time zone**. The README says the server clock is IST,
but AWS Lambda always runs in UTC, so on the live site `start` was midnight UTC (05:30 IST). Every lead from 00:00 to
05:30 IST was before the window and never appeared. On the developer's laptop (IST) both ends agree, so it looked fine.

**Confirmed root cause:** the missing `+05:30` on `start`. (The README's claim that the server runs in IST was not
verified against Lambda; the behaviour of a no-offset date string in a UTC process is what the test demonstrates.)

**Regression test:** `test/incident1-digest-window.test.js` sets `process.env.TZ` to UTC, Los Angeles and Kolkata and checks
the window is exactly 00:00-23:59:59.999 IST for 11 March, and that a 01:30 IST lead is in the digest while leads at
23:59 IST the day before and 00:00 IST the day after are not.

**Result before fix:** 3 failed, 1 passed (`Asia/Kolkata` passed, which is why the bug was invisible on a laptop).
**After fix:** 4/4 pass.

**Change:** `server/lib/digest.js`, one line: `new Date(\`${ymd}T00:00:00+05:30\`)`.

**Why it works:** both ends now carry an explicit offset, so the window no longer depends on the server's time zone.

---

## Incident 2: "Leads today" counter resets to zero

**Reported:** counter "sometimes drops back to zero on the live site. It works fine on the developer's laptop."

**Files investigated:** `server/app.js` (`leadsToday`, `counterDay`, `/api/stats`), `server/index.js`, `web/src/Dashboard.jsx`, README "Production".

**Investigation:** the counter was a plain variable inside `createApp`, incremented in the POST handler and read by `/api/stats`.
The README says Lambda runs several copies at once, routes requests to any of them, and freezes/shuts down idle ones.
So each copy had its own number, and a new copy started at 0. The dashboard polls every 10 s and each poll can hit a different copy.
On a laptop there is one long-lived process, so it works. A second weakness: the "day" used `toDateString()` in server local time (UTC), so the day changed at 05:30 IST.

**Confirmed root cause:** state held in process memory instead of the database.

**Regression test:** `test/incident2-leads-today.test.js` (a) starts two API copies on one database, posts on A, reads stats from B;
(b) starts a fresh copy after the first is closed (cold start); (c) with the server in UTC checks "today" is the IST day (a lead at 22:30 IST yesterday is excluded, one at 00:30 IST today is included).

**Result before fix:** 3/3 failed. **After fix:** 3/3 pass.

**Change:** `server/app.js` counts `leads` created since the start of today (IST) in `/api/stats`, and the in-memory variables are removed. New helper `server/lib/time.js` (`istDayStart`).

**Why it works:** the database is shared by every copy, so every copy gives the same answer and a restart loses nothing.

**Not verified:** behaviour on the real hosted database. A leads table with no index on `created_at` is fine for this count at current size; an index could be added if the table grows large.

---

## Incident 3: Slow leads list

**Reported:** "takes several seconds to load now that we have a few hundred leads."

**Files investigated:** `server/app.js` (`GET /api/leads`), `server/migrations/*.sql`, `web/src/LeadList.jsx`, `server/seed.js` (400 leads), README (each query is a ~10 ms network round trip).

**Investigation:** the handler ran one query for the leads, then **for every lead** two more: owner name and notes count. 400 leads = 801 queries; at ~10 ms each that is about 8 seconds, which matches "several seconds". It is invisible locally because local SQLite queries cost microseconds. Also, `notes.lead_id` had no index, so each count scanned the notes table.

**Confirmed root cause:** the N+1 query pattern. (The 10 ms figure is from the README; I did not measure production, so "about 8 s" is arithmetic, not a measurement.)

**Regression test:** `test/incident3-leads-list-queries.test.js` counts `db.prepare` calls during `GET /api/leads` for 5 leads and for 200 leads and requires the count to be equal and at most 3. It also checks owner name and notes count are still correct, and that `EXPLAIN QUERY PLAN` uses an index for notes by lead. I chose counting queries over timing because it is deterministic and is exactly the production cost driver.

**Result before fix:** query count grew from 9 to 302; 2 of 3 tests failed (count and index). **After fix:** 3/3 pass (constant query count).

**Changes:** `server/app.js` (single `SELECT` with two subqueries, same response fields), new migration `server/migrations/004_notes_lead_index.sql`.

**Why it works:** a constant number of round trips (user lookup + one list query) instead of one per lead; the index makes the notes count cheap.

**Not done:** pagination. It would change the API and the UI; the query fix alone removes the cause. Worth considering if the list grows to many thousands.

---

## Incident 4: Incorrect team access

**Reported:** "A sales manager says she can see leads that belong to the Accounts team."

**Files investigated:** `server/lib/access.js`, `server/app.js` (all lead routes), `server/seed.js` (roles), README (roles table).

**Investigation:** the comment in `access.js` says a manager sees "every lead in their team", but the code returned `1 = 1` for both `admin` and `manager`, so managers saw everything. While following where `leadScope` is used I found it is only applied to the **list**. `GET /api/leads/:id` and `POST /api/leads/:id/notes` looked leads up by id alone, so any signed-in user (including a member) could read or add notes to any lead by guessing ids.

**Confirmed root cause:** wrong rule for managers, plus missing scope on the two by-id routes.

**Regression test:** `test/incident4-team-access.test.js`: sales manager lists only sales; accounts manager only accounts; admin sees all; sales manager gets 404 on an Accounts lead by id and cannot add a note to it; a member cannot open another team's lead.

**Result before fix:** 5 of 6 failed (the admin test passed). **After fix:** 6/6 pass.

**Changes:** `server/lib/access.js` (manager scope = `leads.team = ?`), `server/app.js` (detail and notes use the same scope; an out-of-scope id returns 404 so existence is not revealed).

**Why it works:** one rule (`leadScope`) now decides visibility everywhere a lead is read or changed.

**Not verified / out of scope:** identity comes from the client-sent `x-user-id` header (the README says there is no login by design), so anyone can claim to be any user. Real authentication is outside this assignment, but it limits how much these checks protect in production.

---

## Incident 5: Missing lead notes after migration

**Reported:** "After the latest database migration, the notes on every lead show up empty."

**Files investigated:** `server/migrations/002_notes.sql`, `003_notes_content.sql`, `server/db.js` (migration runner), `server/app.js` (reads `content`, writes both columns), `server/seed.js`, README "Database changes".

**Investigation:** 003 adds a nullable `content` column and then runs `UPDATE notes SET content = body WHERE content IS NOT NULL;`. Right after `ADD COLUMN` every `content` is NULL, so the condition matches **zero rows** and nothing is copied. The app now reads `content`, so every old note looks empty. Notes written after 003 went live are fine because the app writes both columns. The README says a migration already run in production must not be edited, and 001-003 are applied in production, so editing 003 would not repair the live data anyway.

**Confirmed root cause:** inverted condition (`IS NOT NULL` instead of `IS NULL`) in migration 003.

**Regression test:** `test/incident5-notes-migration.test.js` builds a database in the production state (001-003 applied, one old note with only `body`, one newer note with different `content`), then runs the real migrations. It requires the old note to show its text through the API, the newer note to be left alone, `body` to be kept, and a second run to apply nothing.

**Result before fix:** 2 of 3 failed. **After fix:** 3/3 pass.

**Changes:** new `server/migrations/005_backfill_note_content.sql` (`UPDATE notes SET content = body WHERE content IS NULL`); `server/seed.js` also writes `content` (otherwise a freshly seeded demo database showed empty notes for the same reason). Migration 003 is left untouched.

**Why it works:** the new migration fills only notes still missing content, so it repairs old data without overwriting newer notes, and it is safe to run once on production.

**Not verified:** I did not run it against the production database. A backup before applying is sensible.

---

## Incident 6: Duplicate leads and thank-you messages

**Reported:** "Some people get our thank-you message twice, and their lead shows up twice in the list."

**Files investigated:** `server/app.js` (`POST /api/leads`), `web/src/EnquiryForm.jsx`, `server/migrations/001_init.sql` (`submission_id` column), `server/lib/mailer.js`, README (mobile users tap Send more than once).

**Investigation:** the form already creates a `submission_id` per attempt and sends it, so the design intent was idempotency, but nothing used it:

1. The backend never looked at `submission_id` and the database had no unique constraint on it.
2. The handler did `await mailer.send(...)` **before** the insert. During that `await` a second identical request passes the same checks, so both send an email and both insert.
3. The Send button stayed clickable while the request was in flight.

**Confirmed root cause:** no duplicate protection on the server (and none on the button).

**Regression test:** `test/incident6-duplicate-submissions.test.js`: two simultaneous requests with one id -> one lead, one email, same id returned; a later retry -> no new lead or email; different ids from the same person -> two leads (legitimate submissions still work); no id -> still works; email provider failing -> lead kept and a retry does not duplicate; the database itself rejects a second row with the same id; upgrading a database that already contains duplicates succeeds and deletes nothing.

**Result before fix:** 5 of 7 failed. **After fix:** 7/7 pass.

**Changes:**
- `server/migrations/006_unique_submission_id.sql`: unique index on `submission_id` where not null. Existing duplicate rows are **kept**; only the later copies have their `submission_id` cleared so the index can be created (an unconditional `CREATE UNIQUE INDEX` would fail on production data that already holds duplicates).
- `server/app.js`: insert first with `ON CONFLICT ... DO NOTHING`; if nothing was inserted, return the existing lead's id (HTTP 200) and send no email; otherwise send the email. The id is only accepted if it is a string up to 100 characters.
- `web/src/EnquiryForm.jsx`: ignore a second submit while one is in flight (a `useRef` flag, set instantly) and disable the button. The same `submission_id` is kept after a failure so a retry is recognised, and only renewed after success.

**Why it works:** the unique index lets the database decide, atomically, which request is first, even across several Lambda copies; only that request sends the email. The button change stops most duplicates before they leave the browser.

**Design decision to be aware of:** the email is now sent *after* the lead is saved and a failure is logged rather than failing the request. Before, a mail failure lost the lead (500). Now the lead is always kept, but the customer may not get a thank-you if the provider is down.

**Not verified / limits:** I could not run the React app or `vite build` here (only the Express dependencies could be recovered offline); the form change was syntax-checked but not exercised in a browser, and there is no frontend test framework in the project. Duplicates that already exist in production stay in the list (they are not deleted automatically; removing them is a business decision). Submissions from an old embed that sends no `submission_id` are not deduplicated. In-process the check is atomic; across real Lambda copies it relies on the unique index of the hosted SQLite service, which I could not test.

---

## Additional finding: `npm test` did not run on Node 22

`package.json` used `node --test test/`. On the Node 22 the project requires, a bare directory is treated as a file to run and crashes (`Cannot find module '.../test'`) with 0 tests run. Changed to `node --test "test/*.test.js"`. Test helper `startTestServer` also gained optional `db` and `mailer` arguments so tests can run several app copies on one database.

## Final verification

- `npm test` -> **30 tests, 30 pass, 0 fail** (4 existing + 26 new: 4 + 3 + 3 + 6 + 3 + 7).
- Started the real server (`node server/index.js`) on a freshly seeded database: health OK; sales manager received 266 of 400 leads, all `sales`; admin 400; seeded notes show text; two simultaneous POSTs with one `submission_id` produced 1 lead and 1 email.
- Not run: the web app in a browser, `vite build`, any production system.
