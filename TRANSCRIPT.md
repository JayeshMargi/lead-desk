# AI Chat Transcript

## 1. AI Tool Used

- **Tool:** Claude (Anthropic), accessed through claude.ai.
- **Session:** Single conversation.
- **Inputs provided:**
  - The assignment PDF from Marketing Mojito.
  - The Lead Desk project (provided as a `.rar` archive).
  - A detailed instruction prompt asking the AI to investigate, test, fix, and document all six bugs.

**My role:** I provided the task, reviewed the AI's results, independently ran `npm test`, and read `INCIDENTS.md` to understand and explain each fix.

---

## 2. Session Log

*This section is a summary written by me after the session. It is not the verbatim transcript.*

### 2.1 Setting Up the Project

The archive was in RAR5 format. The AI's sandbox did not have a RAR extractor or internet access.

To recover the project, the AI:
- Recovered the source code from the Git data stored inside the archive.
- Rebuilt the complete source code and recovered the original commit, **Lead Desk 1.4.0**.
- Needed Express to run the actual tests, but it was stored inside the compressed `node_modules` directory.
- Wrote a small RAR5 decompressor and extracted only the Express dependency tree.
- Verified that every extracted file passed its CRC32 checksum.

**Baseline testing:**

The original `npm test` command crashed on Node 22 because `node --test test/` treated the directory as a file.

Running the tests with:

```bash
node --test "test/*.test.js"
```

resulted in all four existing tests passing. The test script was subsequently updated to use the glob pattern.

### 2.2 Method Used for Every Bug

The same systematic debugging process was followed for all six bugs:

1. Read the relevant source files.
2. Wrote a regression test before making any changes.
3. Ran the test against the original code and confirmed that it failed.
4. Implemented the smallest appropriate fix.
5. Ran the full test suite to verify the fix.
6. Committed the changes.

### 2.3 Results for Each Bug

| Bug | Root Cause Identified | Tests Failing Before Fix | Tests Passing After Fix |
|---|---|---:|---:|
| 1 | `new Date("...T00:00:00")` had no timezone specified, so it used the server timezone (UTC on Lambda). | 3 of 4 | 4 of 4 |
| 2 | The "Leads today" counter was stored in a single process's memory. | 3 of 3 | 3 of 3 |
| 3 | N+1 database queries (two extra queries per lead) and no index on `notes.lead_id`. | 2 of 3 | 3 of 3 |
| 4 | Managers received the `1 = 1` rule, which returned all leads. Lead detail and add-note routes also lacked team-level access checks. | 5 of 6 | 6 of 6 |
| 5 | Migration 003 used `WHERE content IS NOT NULL`, which matched no rows. | 2 of 3 | 3 of 3 |
| 6 | `submission_id` was never checked, there was no unique constraint, email was sent before inserting the lead, and the submit button remained active. | 5 of 7 | 7 of 7 |

**Total final regression tests:** All 30 tests passed.

### 2.4 Problems Encountered During the Session

A few issues occurred during the debugging process and were resolved:

- **Test run hanging:** The first Bug 2 test left servers running when an assertion failed. This prevented the test process from exiting. The tests were rewritten to close servers inside a `try/finally` block.
- **Shell command terminating itself:** A `pkill` pattern accidentally matched its own command line. The remaining checks were subsequently rerun.
- **Incorrect tool path:** The first attempt to locate `esbuild` for syntax-checking the React file used an incorrect path. The AI searched the machine, located `esbuild`, and successfully completed the syntax check.

### 2.5 Final Verification Checks

The AI performed the following final checks:

**Automated tests:**
- Ran `npm test`.
- 30 tests passed.
- 0 tests failed.

**Server and database checks:**
- Started the actual server using a freshly seeded database.
- Verified that the health check returned successfully.
- Confirmed that a sales manager could see 266 out of 400 leads, all belonging to the sales team.
- Confirmed that an admin could see all 400 leads.
- Verified that seeded notes displayed their text correctly.
- Tested two simultaneous submissions using the same `submission_id`.
- Confirmed that the result was one lead created and one email sent.

**Frontend verification:**

`web/src/EnquiryForm.jsx` was syntax-checked successfully.

### 2.6 What Could Not Be Verified

The following limitations remained:

- The React web application was not launched or tested in a browser.
- A Vite production build was not performed because only the Express dependencies could be recovered.
- No tests were performed against the actual production environment, including AWS Lambda and the hosted SQLite service.
- Existing duplicate leads in production were preserved and not deleted.
- Git commits were made only a few minutes apart rather than at the 30-minute intervals requested in the assignment brief.

### 2.7 Important Implementation Decisions

A few implementation decisions are worth noting:

1. **Thank-you email handling:** The thank-you email is now sent after the lead has been successfully saved. If email delivery fails, the error is logged instead of causing the entire request to fail.

2. **Existing duplicate submissions:** Migration 006 preserves existing duplicate leads. It only clears the `submission_id` of later duplicate records.

3. **Pagination:** Pagination was not introduced because it would have changed the existing API.

4. **Authentication:** The `x-user-id` header remains spoofable. Implementing real authentication was considered outside the scope of this assignment.

---

## 3. Declaration

I used Claude (Anthropic) as an AI assistance tool during this assignment. The assignment brief explicitly allowed the use of AI tools.

I personally ran the test suite using `npm test`, reviewed the `INCIDENTS.md` documentation, and understand the root causes and fixes implemented for all six bugs.

The AI assisted with investigation, debugging, regression testing, implementation, and documentation. I reviewed the results and verified the available tests myself.

