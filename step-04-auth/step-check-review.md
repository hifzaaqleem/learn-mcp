# Check of step-04-auth before commit

Checked again on 2026-12-31 with the work-checker skill (first check: 2026-12-26). Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** a Claude Code thread, with `--run` and `--live`, before the new `NOTES.md` was committed. It ran from a temporary copy of the checker with only its Windows problems fixed (finding `npm`, and UTF-8 text). That copy passed its self-test, 38 of 38.

## 1. What the code found

7 exceptions. The eighth from the first check, the missing defence video link, is gone.

- [ ] **"Secrets: looks like a secret assigned in code or config"** (4 times). Likely not a leak; check each:
  - `.dev.vars`, line 1: the real local file. Git ignores it, and it was never committed.
  - `.dev.vars.example`, line 2: a placeholder, "generate-at-least-32-random-characters".
  - `vitest.config.ts`, line 16: "made-up-for-tests-0123456789-abcdefgh".
  - `scripts/auth-schema.ts`, line 9: "only-for-generating-the-schema-not-a-secret".
- [ ] **"a module-level collection is written to: `step-04-auth\src\index.ts` line 12 (`handlers`) (check it is a constant, not data)"**. It isn't a constant, but it looks deliberate: "Handlers hold no notes and no identity." (`src/index.ts`, line 11). Check that you can explain why it is there.
- [ ] **"The live server (--live): it answered HTTP 403, not 401: clients only start sign-in on a 401"** and **"no `resource_metadata="…"` in the WWW-Authenticate header"**. Likely a false alarm: on the first check, Cloudflare refused the checker's Python client ("error code: 1010") before it reached the server. The same call made with curl on 2026-12-31 got "401 Unauthorized" with `resource_metadata`, and a made-up token also got a 401.

## 2. Claude's review: leads to check yourself

- [ ] **Defence recorded, with its link in NOTES.md.** Evidence found: "Defence video: https://www.youtube.com/watch?v=ubDTZ1BBrA0" (`NOTES.md`, line 6). It opens without signing in, is unlisted and lasts 4 min 5 s. Claude joined the clips and could not check what is said in it.
- [ ] **This version committed, tagged and pushed.** Evidence missing: `NOTES.md` has uncommitted changes, and `step-04-done` on GitHub is still commit `3936e58`, without the video link. `SUBMITTING.md` section 6 says to add a new tag with a version suffix, such as `step-04-done-v2`.
- [ ] **Fork synced.** It was synced on 2026-12-29. The bootcamp repo has had newer commits since (`345316e`).
- [ ] **No secrets committed.** Evidence found: "`.dev.vars` (local secrets) is not committed | yes" (`step-check.md`).
- [ ] **Deployed, and `/mcp` works.** Evidence found: "Worked, and `list_company_members` showed only me, as admin" (`NOTES.md`, line 66).
- [ ] **Works in Claude and ChatGPT.** Evidence found: "Showed the two notes made in Claude, plus the one made there" (`NOTES.md`, line 68).
- [ ] **Screenshots.** Evidence found: `claude.png` and `chatgpt.png` are committed. Whether they show what the item asks is for you to check.
- [ ] **NOTES.md starts with the live URL.** Evidence found: `NOTES.md`, line 3.
- [ ] **Reflection in your own words.** All three lines are there, reworded from Claude's draft (`NOTES.md`, lines 157 to 161). Check that they say what you would say.
- [ ] **Form submitted.** Can't tell from the files.

Other leads:

- [ ] **One word in the reflection.** Quote: "Apps can prove who they are in two main ways" (`NOTES.md`, line 157). The next sentence says a DCR app "can call itself almost anything". Does that prove who it is?
- [ ] **The three reflection lines aren't a list.** The first starts "-What", with no space, and the other two have no dash.
- [ ] **Where the company comes from.** It is read from the verified token: "const companyId = claims[COMPANY_CLAIM];" (`src/identity.ts`, line 47), and the role is looked up on each request: "const role = await findRole(env.AUTH_DB, userId, companyId);" (line 52). Check that you can explain both lines.
- [ ] **The isolation tests act as other people.** Quote: "keeps a note from %s" (`test/isolation.test.ts`, line 56). Check that you know who the other people in that test are.

## 3. Not checked

- What is said in the video, what the screenshots show, the submission form, and the secrets stored on Cloudflare.
- The tools behind sign-in on the live server: the checker never signs in.

## 4. Your decisions

- [ ] Whether the reflection and the video sound like you.
- [ ] Whether to commit the two checker reports.
