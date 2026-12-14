# Step 00: Readiness Check, my results

Date: 2026-12-14

## Tool versions

| Tool | Version |
| --- | --- |
| Node.js | v24.24.0 (meets 24.22.1 or later) |
| npm | 12.2.3 |
| Git | 2.56.1.windows.2 |
| Cloudflare CLI (`npx cf`) | 1.1.0 |

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Pending: finishes when my commit and the `step-00-done` tag are on GitHub | Nothing yet |
| 2. The terminal | Yes, after review: the variable was set only in one terminal session, and a new window starts a new session that doesn't have it | Claude's explanation in chat |
| 3. Reading TypeScript | Yes | Nothing extra |
| 4. HTTP, JSON and APIs | Yes | Nothing extra |
| 5. SQL basics | Yes | Nothing extra |
| 6. Keeping secrets safe | Yes, after one correction: the production command is `npx cf workers secrets update <NAME>` | Claude's correction in chat |
| 7. Working with Claude | Yes: project setup (my confirmation), skill, access question, plan and approval | Nothing extra |

## Reflection

- **What I learned:** Session environment variables created with `$env:` only exist inside that active terminal window's memory, and if a real API key or database URL is ever pushed to a public GitHub repository, rotating/revoking it immediately is the top priority.
- **What was hard and how I got past it:** Remembering the exact Windows PowerShell command differences (`curl.exe` instead of PowerShell's `curl` alias) and the `cf` CLI syntax for production secrets; reviewing the behavior step by step cleared both up.
- **What I will learn next on my own:** Managing local `.dev.vars` files alongside Cloudflare Worker secrets and building my first MCP server tool in Step 01.
