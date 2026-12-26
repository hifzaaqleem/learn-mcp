# Check of step-05-relational-databases before commit

Checked on 2026-12-26 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** a Claude Code thread, with `--run` and `--live`, before the commit. The checker's own self-test failed 3 of 38 on this Windows computer, because it couldn't start `npm` and read a UTF-8 file with the wrong encoding. It then ran through a small launcher that fixes only those two things, with `check.py` itself unchanged, and passed 38 of 38.

## 1. What the code found

13 exceptions:

- [ ] **"Files the step asks for: `claude.png` is missing"**. The Claude screenshots were pasted in the chat but never saved in this folder.
- [ ] **"NOTES.md: no `Route:` line, or more than one route left in it"** and **"NOTES.md: no `Hours:` line with numbers"**. Step 04 has both. They go near the top of `NOTES.md`.
- [ ] **"NOTES.md: no `Practice:` line: step 22's scorer reads it (not graded)"**. The section still says "TODO: answer the fifteen questions" (`NOTES.md`, line 139).
- [ ] **"Secrets: looks like a Postgres connection string with a password"** (twice) and **"Secrets: looks like a secret assigned in code or config"** (5 times). Likely not leaks; check each:
  - `.dev.vars`, lines 2 and 5, and `.dev.vars.production`, lines 1 and 4: the real local files. Git ignores both, and neither was ever committed.
  - `.dev.vars.example`, line 2: a placeholder, "generate-at-least-32-random-characters".
  - `vitest.config.ts`, line 10: "made-up-for-tests-0123456789-abcdefgh".
  - `scripts/auth-schema.ts`, line 9: "only-for-generating-the-schema-not-a-secret".
- [ ] **"The live server (--live): it answered HTTP 403, not 401: clients only start sign-in on a 401"** and **"no `resource_metadata="…"` in the WWW-Authenticate header"**. Likely a false alarm: Cloudflare refused the checker itself ("error code: 1010") because it calls with Python's default name. The same request sent by `curl` got "HTTP/1.1 401 Unauthorized" with the `resource_metadata` link.

## 2. Claude's review: leads to check yourself

- [ ] **Fork synced.** Evidence missing: the bootcamp repo has 1 commit that isn't in this fork.
- [ ] **Code pushed.** Evidence missing: the newest changes aren't committed yet.
- [ ] **No secrets committed.** Evidence found: "`.dev.vars` (local secrets) is not committed | yes" (`step-check.md`).
- [ ] **Deployed, and `/mcp` works.** Evidence found: "It refuses a made-up token | yes" (`step-check.md`), and both apps answered through it. See the first lead below: the live version is older than the code.
- [ ] **Migrations run on a fresh Neon branch.** Evidence found: every test run makes a new branch and calls "await migrate(url.href);" on it (`test/neon-branch.ts`, line 76).
- [ ] **1NF, 2NF and 3NF walkthrough, and the ER diagram.** Evidence found: "### First normal form (1NF)" (`NOTES.md`, line 41) and "erDiagram" (line 73).
- [ ] **Works in Claude.** Evidence found: "All five customers correct, using `answer_business_question`" (`NOTES.md`, line 130). No picture in the folder yet.
- [ ] **Works in ChatGPT.** Evidence found: "All correct: five customers, 9 orders, Rs 396,880 and 45.44%" (`NOTES.md`, line 130).
- [ ] **Screenshots.** ChatGPT: `chatgpt.png` shows the schema answer and `chatgpt-last-month.png` a business answer. Claude: evidence missing.
- [ ] **NOTES.md starts with the live URL.** Evidence found: `NOTES.md`, line 3.
- [ ] **Reflection in your own words.** All three lines are there. The learner wrote them, and Claude corrected two facts. Check that they still say what you would say.
- [ ] **Tagged and submitted.** Evidence missing: there is no `step-05-done` tag yet. The form can't be checked from the files.

Other leads:

- [ ] **The live server is older than this code.** The code now returns "All sales in this period" (`src/server.ts`, line 62) and "first on ${firstOrder}" (line 80), but ChatGPT said the tool "only provides the latest date for each city". Check: deploy before tagging, so that the tag and the live server match.
- [ ] **A list that can be cut short without saying so.** `compare_designs` ends one query with "LIMIT 20" (`src/sales.ts`, line 355), and the text says "Products in only one order, which would be lost if that order were deleted" (`src/server.ts`, line 84). A company with more than 20 such products would get a partial list that looks complete. The demo company has few products, so it doesn't show there. Check: should it say when there are more?
- [ ] **Most of `NOTES.md` was written by Claude.** For example: "Every query is fixed in `src/sales.ts`, and values travel separately as parameters" (`NOTES.md`, line 118). Check that you can explain each decision without the notes, and reword what doesn't sound like you.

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

- [ ] Your route and hours, in `NOTES.md`. Only you know the hours.
- [ ] The practice answers, given before you look at the key.
- [ ] Which Claude pictures to save as `claude.png` and `claude-2.png`.
- [ ] Whether to fix the "LIMIT 20" list now or leave it.
- [ ] When to sync the fork. It's safest after this step is committed.
