# Step 04 notes: Auth

Live server: https://learn-mcp-step-04.aqleemhifza.workers.dev/mcp
Route: Semester edition
Hours: in class 4 · at home 5 · total 9
Defence video: not recorded. For reference, see the screenshots under "Results in Claude and ChatGPT" and my answers under "Defence practice".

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

Why I agreed with two of these:

- **Google sign-in only:** it avoids password storage, reset flows and credential-stuffing risks by letting Google handle authentication and MFA. The minor trade-off is that users need a Google account.
- **Checking the role on every request:** one quick D1 lookup means removed or demoted users lose access immediately, instead of keeping it until their token expires.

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

## Defence practice

Claude quizzed me on the code before my defence video. These are my answers after its corrections.

**1. How does the server know whose notes to show?**
Claude sends an access token with every request. The server checks it, then reads the user ID and company ID from it. Nothing typed in the chat decides whose notes are shown.

**2. What happens with a fake or expired token?**
The server answers 401 and no tool runs. It checks the signature, the expiry date, who issued the token, and that it was made for this server (`src/identity.ts`).

**3. Ali types Sara's user ID. Why doesn't he get her notes?**
The tools have no user ID input. Every note's key starts with the company and user from the token (`src/notes.ts`), so the server only looks under Ali's own keys. `test/isolation.test.ts` proves it with a colleague and with someone in another company.

**4. Sara is removed from the company, but her token is still valid. Can she still read her notes there?**
No. The server looks up her membership in D1 on every request, so she gets a 403. A 401 means "I don't know who you are", and a 403 means "I know who you are, but you're not allowed".

**5. What happens when I ask Claude to "list my notes"?**
Claude sends the request with the token to `/mcp`. The server checks the token, then looks up my role in D1. KV returns the notes whose keys start with my company and user, and Claude shows them. D1 knows who I am, and KV keeps my notes.

**6. What is one thing I questioned?**
Claude had changed the server to show the approval page on every new connection. I connected ChatGPT and told Claude the page still wasn't showing. The server's records showed that ChatGPT got a token seconds after the new version went live, with no new approval. I disconnected and connected again, and the page appeared. The tests had passed, but I only knew it worked once I saw it in the real app.

## Practice

Practice: 1 B, 2 C, 3 D, 4 A, 5 B, 6 C, 7 A, 8 D, 9 C, 10 A, 11 B, 12 D, 13 C, 14 B, 15 A

## Reflection

- What I learned: An app can identify itself in two ways. With CIMD its identity comes from a web address it controls, but with DCR it registers itself and can use any name. That is why my server prefers CIMD, and why the approval page warns about apps that use DCR.
- What was hard, and how I got past it: I couldn't switch to my second Google account, because the server remembered my first approval and skipped the page. A private window got me past it. After the security review the page was meant to show every time, but ChatGPT still skipped it, so I disconnected and connected again on the new version, and then it appeared.
- What I will learn next on my own: How single sign-on (SSO) lets a company's staff sign in with their work accounts, because larger clients often ask for it.
