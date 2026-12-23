# Step 04 notes: Auth

Live server: https://learn-mcp-step-04.aqleemhifza.workers.dev/mcp
Route: Semester edition
Hours: in class TODO · at home TODO · total TODO
Defence video: TODO

## What I built and how to run it

The step 03 notes server, now behind sign-in. Each user signs in with Google and sees only their own notes.

- **Sign-in.** Better Auth runs inside the Worker as the OAuth server and keeps users, sessions and companies in Cloudflare D1. Notes stay in Workers KV.
- **A protected `/mcp`.** Without a valid token the server answers 401, with a link that tells the app where to sign in.
- **Companies and roles.** A first sign-in creates a personal company with the user as its `admin`. The other role is `member`.
- **Private notes.** Each note's key is `org:<orgId>:user:<userId>:note:<noteId>`. Both IDs come from the verified token, never from a tool's input.
- **An admin-only tool**, `list_company_members`. A member who calls it gets a 403 error.

| File | Its job |
|---|---|
| `src/auth.ts` | Better Auth's settings |
| `src/identity.ts` | Checks the token, looks up the role and passes both to the tools |
| `src/notes.ts` | Reads and writes notes under their owner's key |
| `src/pages.ts` | The sign-in, choose-a-company and approval pages |

To run it, copy `.dev.vars.example` to `.dev.vars`, fill in the values, and run these from this folder:

```powershell
npm install
npx cf d1 migrations apply b89c11ab-4371-4dba-aeaa-5373b7498d77 --local
npm run dev
npm run typecheck
npm test
npm run deploy
```

The first deploy needed the three secrets in a git-ignored file (`npx cf deploy --secrets-file .dev.vars.production`), because `cf workers secrets update` works only once the Worker exists.

## My decisions

- **Google sign-in only, no passwords**, so the server never stores one.
- **Anyone with a Google account can sign up**, and gets their own company. Being an admin there gives no power over another company.
- **Client ID Metadata Documents (CIMD) first, Dynamic Client Registration (DCR) only as a fallback.** With CIMD the app's identity is tied to a web address it controls. With DCR an app can call itself anything, so the approval page warns that the name isn't verified. Claude and ChatGPT use CIMD.
- **CIMD is accepted only from `claude.ai` and `chatgpt.com`.**
- **The role is looked up on every request**, not stored in the token, so removing or demoting someone works on their next call.

TODO: add, change or cut anything here so that it says why *you* agreed, in your own words.

## Results in Claude and ChatGPT

| Check | Result |
|---|---|
| Sign in from Claude | The approval page says the identity comes from `claude.ai` (`claude-signin-first-account.png`, and `claude-signin.png` for the second account) |
| Create and list notes in Claude | Worked, and `list_company_members` showed only me, as admin (`claude.png`) |
| Sign in from ChatGPT | The approval page says the identity comes from `chatgpt.com` (`chatgpt-signin.png`) |
| The same account in ChatGPT | Showed the two notes made in Claude, plus the one made there (`chatgpt.png`) |
| A second Google account in Claude | Saw only its own note, and only itself in its company (`claude-second-account.png`) |
| Automated tests | 98 passed. They also check a colleague in the same company, and a member calling the admin tool |

- **ChatGPT first used the wrong server.** My step 02 connector was still on and its tools have the same names, so the note went there. After I turned it off, ChatGPT used step 04.
- **Reconnecting skipped the approval page.** The server remembered my first account, so I used a private window to sign in with the second one. After the security review, the page shows on every new connection, even for an app that was approved before.
- **The security review led to three fixes.** Besides the approval page, the server now answers only at its own `https://` address, and `/mcp` no longer lets other websites read its answers.
- Email addresses are covered in the screenshots because this fork is public.

## Practice

Practice: TODO

## Reflection

- What I learned: An app can identify itself in two ways. With CIMD its identity comes from a web address it controls, but with DCR it registers itself and can use any name. That is why my server prefers CIMD, and why the approval page warns about apps that use DCR.
- What was hard, and how I got past it: I couldn't switch to my second Google account, because the server remembered my first approval and skipped the page. A private window got me past it. After the security review the page was meant to show every time, but ChatGPT still skipped it, so I disconnected and connected again on the new version, and then it appeared.
- What I will learn next on my own: How single sign-on (SSO) lets a company's staff sign in with their work accounts, because larger clients often ask for it.
