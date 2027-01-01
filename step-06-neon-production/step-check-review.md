# Check of step-06-neon-production

Checked on 2 January 2027 with the work-checker skill, after the step was submitted. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** the Code tab, on Windows, with `--run --live`.

**Two warnings.** The checker's self-test passed only 35 of 38 tests here, so its report can't be trusted blindly. And the Claude that wrote this review also helped build the step, so it is not an independent opinion.

## 1. What the code found

14 exceptions.

- [ ] **"no `Route:` line, or more than one route left in it"** and **"no `Hours:` line with numbers"**. Real: both lines are missing from `NOTES.md`. The layout is in `docs/notes-template.md`, lines 9 and 10.
- [ ] **"looks like a secret assigned in code or config"** and **"looks like a Postgres connection string with a password"** (8 times). Likely false alarms. Five are in `.dev.vars`, `.dev.vars.production`, `.env`, `.env.owner` and `.env.owner.production`, which hold real secrets but are ignored by Git, and `git log --all` shows no commit with them. The other three are made-up values: "generate-at-least-32-random-characters" (`.dev.vars.example`, line 2), "made-up-for-tests-0123456789-abcdefgh" (`vitest.config.ts`, line 10) and "only-for-generating-the-schema-not-a-secret" (`scripts/auth-schema.ts`, line 9).
- [ ] **"`npm typecheck` exited with code 127"** and **"`npm test` exited with code 127"** ("The system cannot find the file specified"). The checker couldn't start npm, likely because npm is a `.cmd` file on Windows. So it ran no test at all. Run directly: the typecheck passes, and all 257 tests pass (105 worker, 94 db, 58 node).
- [ ] **"it answered HTTP 403, not 401"** and **"no `resource_metadata=\"…\"` in the WWW-Authenticate header"**. Cloudflare blocked the checker's own program name, "Python-urllib", with error 1010, before the request reached the server. The same request under two other names got 401 with `resource_metadata`.

## 2. Claude's review: leads to check yourself

- [ ] **Code in the folder and pushed, no secrets.** Evidence found: see part 1, and "Everything is committed: yes" in the code's report.
- [ ] **Deployed, `/mcp` works.** Evidence found: 401 without a token, and the screenshots show signed-in answers.
- [ ] **Row-level security forced on every business table.** Evidence found: "FORCE ROW LEVEL SECURITY" in a loop over six tables (`db/migrations/007_row_level_security.sql`, line 25).
- [ ] **The connector role has no BYPASSRLS.** Evidence found: "CREATE ROLE stockroom_app LOGIN NOBYPASSRLS" (`db/migrations/005_server_role.sql`, line 11).
- [ ] **Data matrix and query check pass.** Evidence found: "can't %s another company" (`test/node/data-matrix.test.ts`, line 91) and "query check, as a role that skips row-level security" (`test/db/tool-matrix.test.ts`, line 95).
- [ ] **They caught each planted bug.** Evidence found in the table in `NOTES.md`. The bugs were removed again, so the files alone can't prove it.
- [ ] **Works in Claude and ChatGPT, with screenshots.** Evidence found: three pictures for each app, showing paging and a created order.
- [ ] **The company comes only from the token.** Evidence found: "SELECT set_config('app.tenant_id', $1, true)" with `identity.companyId` (`src/db.ts`, line 47). All sales tools go through `forTenant`.

Other leads:

- [ ] **Some of `NOTES.md` was written by Claude.** The rubric asks for your own words. The reflection, the decisions and the three bug explanations are yours. The introduction, the tool table, the run instructions and the results table were written by Claude. Quote: "An MCP server that reads and records a company's sales." (`NOTES.md`, line 7). Check: can you explain each of these parts yourself?
- [ ] **The halfway test looks only at `orders`.** Quote: "expect(total.orders).toBe(0)" (`test/db/create-order.test.ts`, line 156). The foreign key makes this enough, as you explained. Check: would you like to add `order_items` anyway, as you suggested?

## 3. Not checked

- The Hyperdrive chart in Cloudflare, which showed 0 queries when you last looked.
- The live secrets, which nobody can read back.
- The form you submitted.

## 4. Your decisions

- [ ] Your route and your hours, for `NOTES.md`. Only you know them.
- [ ] Whether to commit these two reports, as you did in step 05.
