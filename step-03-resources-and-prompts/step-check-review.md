# Step 03 check, done by hand (2026-12-21, updated)

The work-checker was not used: its self-test passed 35 of 38 on this Windows computer (it starts `npm` without a shell, and two seal tests read the report in the wrong encoding), and its rules say not to trust it then. Instead, Claude ran the commands below and went through the step's Submission checklist. This is not a grade; the grader and `SUBMITTING.md` decide.

## What was run, and what it showed

| Check | Result |
|---|---|
| `npm run typecheck` | Exit 0 |
| `npm test -- --run` | 33 of 33 tests passed |
| Live `tools/list` at the URL in NOTES.md | HTTP 200: `list_notes`, `get_note`, `create_note`, `delete_note` |
| Live `resources/templates/list` | HTTP 200: `note://{id}` |
| Live `resources/list` | HTTP 200: one note, `note://8202209160689-58be465b` |
| Live `prompts/list` | HTTP 200: `summarize_notes`, argument `tag` |
| Steps 01 and 02 live servers | Both HTTP 200 |
| Secret patterns in the step (keys, tokens, passwords, private keys) | None found |
| `node_modules`, `.dev.vars`, `.cloudflare` | All git-ignored |
| Fork vs bootcamp (`upstream/main`) | Synced: nothing behind |
| Local `main` vs fork (`origin/main`) | Same commit: pulled |
| Uncommitted in the step | `NOTES.md` changed; 10 screenshots and this file new |
| Tags | `step-00-done` to `step-02-done`; no `step-03-done` yet |

The code hasn't changed since the typecheck and tests ran; only `NOTES.md`, the screenshots and this file have.

## Submission checklist

| Item | Evidence | Status |
|---|---|---|
| Fork synced with the bootcamp repo | Nothing behind `upstream/main` | OK |
| All code in `step-03-resources-and-prompts/` and pushed | Code pushed; NOTES.md, screenshots and this file not yet committed | **To do** (commit and push) |
| No secrets committed | None found; the step has no secrets, so no `.dev.vars.example` is needed | OK |
| Deployed and `/mcp` URL works | Live checks above | OK |
| Works in claude.ai or Claude Desktop | Both: tools, resource and prompt. `claude.png` (note attached) and `claude-2.png` (prompt from the menu) in Desktop; `claude-ai-resource.png`, `claude-ai-prompt.png`, `claude-ai-prompt-menu.png` in claude.ai | OK |
| Works in ChatGPT, or NOTES.md records how it shows resources and prompts | Tools work (`chatgpt.png` to `chatgpt-3.png`); NOTES.md line 94 records that ChatGPT offers neither the resource nor the prompt | OK |
| Screenshots `claude.png` and `chatgpt.png`, a note attached and a prompt run in Claude and ChatGPT (or the Inspector) | Both present; resource and prompt shown in both Claude apps, and for ChatGPT in `inspector-resource.png` and `inspector-prompt.png`; nothing private seen | OK, once committed |
| NOTES.md starts with the live `/mcp` URL | Line 3 | OK |
| Reflection: three lines in your own words at the end | The last three lines of NOTES.md | OK |
| Tagged `step-03-done` and pushed | No tag yet | **To do** (last) |
| Submitted through the form, or response updated | Can't be checked from here | **To do** |

## NOTES.md

| Part | Status |
|---|---|
| Route | `Semester edition` |
| Hours | `in class 4 · at home 5 · total 9` |
| Results table | All three apps filled in |
| My decisions | One decision (the 7-day window) |
| Practice | 15 answers; 15 of 15 on the step's key (the practice script's self-test also failed on this computer, at a mock-exam file path) |
| Reflection | Three lines |

## Claude's review: leads to check yourself

1. **Commit, then tag.** Commit `NOTES.md`, the 11 screenshots and (if you keep it) this file, push, then tag `step-03-done` on that commit and push the tag.
2. **`claude.png` uses the tools as well as the resource.** The message said "using my learn-mcp-step-03 connector", so Claude also called `list_notes` and `get_note` (NOTES.md says so). `claude-ai-resource.png` is the clean resource-only example.
3. **The note has no date.** All three apps turned "Friday" into 25 December on their own. Not a fault in this step, but a lead for later: a `due` field would stop the model guessing.
4. **Both bootcamp scripts fail their self-tests on Windows** (work-checker 35 of 38; practice-questions at a mock file path). Worth reporting to the bootcamp.
