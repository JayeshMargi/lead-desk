# Lead Desk

Lead Desk collects enquiries from the contact forms on client websites, lists them for the sales and accounts teams, and emails the sales head a summary of the previous day's leads every morning.

## Requirements

- Node.js 22.13 or later (the app uses the built-in `node:sqlite` module)
- npm

No accounts, API keys or paid services are needed.

## Setup

```bash
npm install
npm run seed      # creates data/lead-desk.db with sample users and leads
```

Run the API and the web app in two terminals:

```bash
npm run server    # API on http://localhost:4000
npm run web       # web app on http://localhost:5173
```

Run the tests:

```bash
npm test
```

This runs every file matching `test/*.test.js` (30 tests). Each of the six incidents has its own regression test file
(`test/incident1-...` to `test/incident6-...`).

## Using the app

There is no login screen. Pick a user from the "Signed in as" menu at the top; the web app sends that user's id in the `x-user-id` header.

| User | Role | Team |
|---|---|---|
| Asha Rao | admin | sales |
| Ravi Menon | manager | sales |
| Meera Shah | manager | accounts |
| Kabir Singh | member | sales |
| Neha Iyer | member | accounts |

The "Enquiry form" page is the same form that is embedded on client websites.

Emails are not really sent. They are written to the `outbox` table, so you can see them with any SQLite viewer or with:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');console.table(new DatabaseSync('data/lead-desk.db').prepare('select * from outbox order by id desc limit 10').all())"
```

## Project layout

```
server/
  app.js              routes
  db.js               database connection and migration runner
  migrate.js          applies pending migrations (npm run migrate)
  seed.js             sample data
  lib/access.js       who can see which leads
  lib/digest.js       daily lead summary
  lib/mailer.js       email sending
  lib/time.js         IST day helper (independent of the server's time zone)
  migrations/         SQL migrations, applied in name order
web/src/              React app
test/                 tests (node:test), including one regression test file per incident
INCIDENTS.md          investigation and fix write-up for the six reported problems
TRANSCRIPT.md         AI chat transcript
```

## Database changes

Add a new numbered file to `server/migrations/`. The runner records each applied file in `schema_migrations` and never runs it again, so a migration that has already run in production must not be edited.

Current migrations:

| File | Purpose |
|---|---|
| `001_init.sql` | users, leads, outbox |
| `002_notes.sql` | notes table |
| `003_notes_content.sql` | adds `notes.content` (its data copy was faulty, see Incident 5; left unchanged because it already ran in production) |
| `004_notes_lead_index.sql` | index on `notes(lead_id)` for the leads list |
| `005_backfill_note_content.sql` | copies `body` into `content` for notes that have none |
| `006_unique_submission_id.sql` | one lead per `submission_id`; existing duplicates are kept |

## Fixed in this version

Six reported problems were fixed. Full details, root causes and test results are in [INCIDENTS.md](INCIDENTS.md).

| # | Problem | Fix in short |
|---|---|---|
| 1 | Late-night leads missing from the summary | The summary window now has an explicit IST offset, so it no longer depends on the server's time zone |
| 2 | "Leads today" resets to zero | Counted from the database (IST day) instead of one process's memory |
| 3 | Slow leads list | One query instead of two per lead, plus an index on `notes.lead_id` |
| 4 | Manager sees Accounts leads | Managers are limited to their team; lead detail and notes use the same access rule |
| 5 | Notes empty after migration | New migration 005 copies `body` into `content` |
| 6 | Duplicate leads and thank-you emails | Unique `submission_id`, lead saved before the email, Send button disabled while sending |

## Production

- The API runs on AWS Lambda in the Mumbai region (ap-south-1). Do not rely on the server clock being IST (Lambda normally runs in UTC); the code uses explicit IST offsets.
- Lambda runs several copies of the API at the same time and routes each request to any of them. Copies that sit idle are frozen and later shut down.
- The database is a hosted SQLite service. Every query is a network round trip of about 10 ms.
- A scheduler calls `POST /api/internal/digest` every day at 9:00 AM IST.
- The enquiry form is embedded on several client websites. Mobile users on slow connections often tap Send more than once.
- Migrations `001` to `003` have all been applied in production.
