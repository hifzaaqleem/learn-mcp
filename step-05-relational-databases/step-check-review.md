# Check of step-05-relational-databases before commit

Checked on 2026-12-26 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** a Claude Code thread, with `--run` and `--live`. This is the final check, after commit `b7c0721` and its deploy, and before the last commit and the tag. The checker's own self-test failed 3 of 38 on this Windows computer, because it couldn't start `npm` and read a UTF-8 file with the wrong encoding. It then ran through a small launcher that fixes only those two things, with `check.py` itself unchanged, and passed 38 of 38.

## 1. What the code found

9 exceptions, all likely false alarms. An earlier run the same day had 13: `claude.png` and the `Route:`, `Hours:` and `Practice:` lines were missing, and have been added since.

- [ ] **"Secrets: looks like a Postgres connection string with a password"** (twice) and **"Secrets: looks like a secret assigned in code or config"** (5 times). Likely not leaks; check each:
  - `.dev.vars`, lines 2 and 5, and `.dev.vars.production`, lines 1 and 4: the real local files. Git ignores both, and neither was ever committed.
  - `.dev.vars.example`, line 2: a placeholder, "generate-at-least-32-random-characters".
  - `vitest.config.ts`, line 10: "made-up-for-tests-0123456789-abcdefgh".
  - `scripts/auth-schema.ts`, line 9: "only-for-generating-the-schema-not-a-secret".
- [ ] **"The live server (--live): it answered HTTP 403, not 401: clients only start sign-in on a 401"** and **"no `resource_metadata="…"` in the WWW-Authenticate header"**. Likely a false alarm: Cloudflare refused the checker itself ("error code: 1010") because it calls with Python's default name. The same request sent by `curl` got "HTTP/1.1 401 Unauthorized" with the `resource_metadata` link.

## 2. Claude's review: leads to check yourself

- [ ] **Fork synced.** Evidence missing: the bootcamp repo has 1 commit that isn't in this fork.
- [ ] **Code pushed.** Evidence found: commit `b7c0721` is on GitHub. The last changes to `NOTES.md` and these two reports still have to be committed.
- [ ] **No secrets committed.** Evidence found: "`.dev.vars` (local secrets) is not committed | yes" (`step-check.md`).
- [ ] **Deployed, and `/mcp` works.** Evidence found: "It refuses a made-up token | yes" (`step-check.md`), and both apps answered through it. After the deploy, the signed-in connector returned the period's total (9 orders, Rs 396,880) and the first order date (14 July 2026), so the live server matches the code.
- [ ] **Migrations run on a fresh Neon branch.** Evidence found: every test run makes a new branch and calls "await migrate(url.href);" on it (`test/neon-branch.ts`, line 76).
- [ ] **1NF, 2NF and 3NF walkthrough, and the ER diagram.** Evidence found: "### First normal form (1NF)" (`NOTES.md`, line 45) and "erDiagram" (line 77).
- [ ] **Works in Claude.** Evidence found: "All five customers correct, using `answer_business_question`" (`NOTES.md`, line 134).
- [ ] **Works in ChatGPT.** Evidence found: "All correct: five customers, 9 orders, Rs 396,880 and 45.44%" (`NOTES.md`, line 134).
- [ ] **Screenshots.** Evidence found: `claude.png` and `chatgpt.png` show the schema answers, and `claude-last-month-corrected.png` and `chatgpt-last-month.png` show a business answer.
- [ ] **NOTES.md starts with the live URL.** Evidence found: `NOTES.md`, line 3.
- [ ] **Reflection in your own words.** All three lines are there. The learner wrote them, and Claude corrected two facts. Check that they still say what you would say.
- [ ] **Tagged and submitted.** Evidence missing: there is no `step-05-done` tag yet. The form can't be checked from the files.

Other leads:

- [ ] **A list that can be cut short without saying so.** `compare_designs` ends one query with "LIMIT 20" (`src/sales.ts`, line 355), and the text says "Products in only one order, which would be lost if that order were deleted" (`src/server.ts`, line 84). A company with more than 20 such products would get a partial list that looks complete. The demo company has few products, so it doesn't show there. Check: should it say when there are more?
- [ ] **Most of `NOTES.md` was written by Claude.** For example: "Every query is fixed in `src/sales.ts`, and values travel separately as parameters" (`NOTES.md`, line 122). Check that you can explain each decision without the notes, and reword what doesn't sound like you.

What looked in order, with the quote to check:

- **The company comes from the token.** "const companyId = claims[COMPANY_CLAIM];" (`src/identity.ts`, line 47), then "const company = getIdentity(ctx);" (`src/server.ts`, line 101).
- **Membership is looked up on every request.** "const role = await findRole(env.AUTH_DB, userId, companyId);" (`src/identity.ts`, line 52).
- **The isolation test tries another company.** It sends "companyId: omar.companyId, org_id: omar.companyId" as Ali, then expects "expect(alis).not.toMatch(/Secret|7777/);" (`test/db/sales.test.ts`, from line 220).

## 3. Not checked

- The tools behind the sign-in, by the checker. The pictures and `NOTES.md` cover them.
- Whether the pictures would satisfy the grader.
- The secrets saved on the deployed Worker.
- The submission form.

## 4. Your decisions

- [ ] Whether to fix the "LIMIT 20" list now or leave it.
- [ ] When to sync the fork. It's safest after this step is committed.
