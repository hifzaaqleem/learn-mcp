# Checker report: step check of step-04-auth

Made by the work-checker skill (scripts/check.py). No AI: the same files always give the same report. Saved unedited; to change it, run the check again.

**Read:** `step-04-auth\README.md` (its Submission checklist); the files in `step-04-auth`; git (tracked files, tags, changes); `npm run typecheck`, `npm test` and the architecture check; the live /mcp URL, called without signing in

## Exceptions to look into (7)

- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] The bootcamp's stack and tenancy rules (AGENTS.md): a module-level collection is written to: `step-04-auth\src\index.ts` line 12 (`handlers`) (check it is a constant, not data)
- [ ] The live server (--live): it answered HTTP 403, not 401: clients only start sign-in on a 401
- [ ] The live server (--live): no `resource_metadata="…"` in the WWW-Authenticate header, so Claude and ChatGPT can't find where to sign in

## What the code checked

**Files the step asks for**

| Check | Result |
| --- | --- |
| `package.json` | yes |
| `cloudflare.config.ts` | yes |
| `tsconfig.json` | yes |
| `NOTES.md` | yes |
| `claude.png` | yes |
| `chatgpt.png` | yes |

**NOTES.md**

| Check | Result |
| --- | --- |
| NOTES.md starts with the live /mcp URL | yes |
| The URL is this step's Worker | yes |
| A Route line (one route kept) | yes |
| An Hours line with your hours | yes |
| Practice answers line (`Practice: 1 B, 2 D, …`) | yes |
| A defence video link | yes |
| Reflection: what you learned | yes |
| Reflection: what was hard and how you got past it | yes |
| Reflection: what you will learn next on your own | yes |

**Git**

| Check | Result |
| --- | --- |
| `.dev.vars` (local secrets) is not committed | yes |
| `.env` is not committed | yes |
| `node_modules/` is not committed | yes |
| `.wrangler/` is not committed | yes |
| `.cloudflare/` is not committed | yes |
| `dist/` (build output) is not committed | yes |
| A lockfile is committed | yes |
| Tag step-04-done | yes |
| Everything is committed | not checked: 3 changed or new file(s) not committed yet (review them in GitHub Desktop) |

**Secrets**

| Check | Result |
| --- | --- |
| `step-04-auth\.dev.vars` line 1 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-04-auth\.dev.vars.example` line 2 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-04-auth\vitest.config.ts` line 16 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-04-auth\scripts\auth-schema.ts` line 9 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |

**The bootcamp's stack and tenancy rules (AGENTS.md)**

| Check | Result |
| --- | --- |
| No wrangler config: the step is configured in cloudflare.config.ts | yes |
| No wrangler dependency | yes |
| compatibilityDate is set in cloudflare.config.ts | yes |
| No nodejs_compat flag (on by default from 2026-08-04) | yes |
| The Worker is named learn-mcp-step-04 | yes |
| No earlier step's name left in the config | yes |
| MCP SDK v2 (@modelcontextprotocol/server), not v1 | yes |
| No deprecated McpAgent class | yes |
| The server uses createMcpHandler | yes |
| Zod 4 is a dependency | yes |
| Input schemas are wrapped in z.object(...) | yes |
| package.json has a `dev` script | yes |
| package.json has a `deploy` script | yes |
| package.json has a `typecheck` script | yes |
| The deploy script uses cf, not wrangler | yes |
| No data kept in the Worker's memory between requests | **no**: a module-level collection is written to: `step-04-auth\src\index.ts` line 12 (`handlers`) (check it is a constant, not data) |
| No tool input takes a company or user ID | yes |

**Typecheck, tests and architecture (--run)**

| Check | Result |
| --- | --- |
| `npm run typecheck` passes | yes |
| `npm test` passes | yes |
| `test` summary | yes: Test Files  5 passed (5) / Tests  113 passed (113) / Duration  19.89s (transform 67%, tests 22%, import 10%, worker 2%) |

**The live server (--live)**

| Check | Result |
| --- | --- |
| The live server refuses a call without sign-in | yes |
| It answers 401 without a token | **no**: it answered HTTP 403, not 401: clients only start sign-in on a 401 |
| The 401 names its resource metadata (WWW-Authenticate) | **no**: no `resource_metadata="…"` in the WWW-Authenticate header, so Claude and ChatGPT can't find where to sign in |
| It refuses a made-up token | yes |
| Tools behind sign-in | not checked: the checker never signs in, so test them yourself in Claude and ChatGPT (your screenshots) |

**Saved checker reports**

| Check | Result |
| --- | --- |
| `step-04-auth\step-check.md` is unedited | yes |


Seal (lets `stepcheck` confirm this report is unedited): 406d68c85a4362e2
