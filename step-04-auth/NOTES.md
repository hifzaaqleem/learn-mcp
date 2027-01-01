# Step 04 notes: Auth

Live server: https://learn-mcp-step-04.aqleemhifza.workers.dev/mcp
Route: Semester edition
Hours: in class 4 · at home 7 · total 11
Defence video: https://www.youtube.com/watch?v=ubDTZ1BBrA0 (4 minutes)

Screenshots, with my practice answers under "Defence practice":

- **It works in both apps:** [Claude](claude.png) and [ChatGPT](chatgpt.png)
- **Signing in and approving:** [Claude, first account](claude-signin-first-account.png), [Claude, second account](claude-signin.png) and [ChatGPT](chatgpt-signin.png)
- **Each user sees only their own notes:** [second account in Claude](claude-second-account.png)
- **A member is refused the admin tool:** [403 after company sign-in](sso-member-403.png)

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
| `src/sso.ts` | The rules for company sign-in (SSO) |
| `src/sso-page.ts` | The page where a company's admin connects their identity provider |

To run it, copy `.dev.vars.example` to `.dev.vars`, fill in the values, and run these from this folder:

```powershell
npm install
npx cf d1 migrations apply b89c11ab-4371-4dba-aeaa-5373b7498d77 --local
npm run dev
npm run typecheck
npm test
npm run deploy
```
**Warning:** don't run `npm run deploy` yet. The live database doesn't have the SSO table, so sign-in could break. Apply `migrations/0002_sso.sql` to the live database first.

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
| Automated tests | 113 passed. They also check a colleague in the same company, and a member calling the admin tool |

- **ChatGPT first used the wrong server.** My step 02 connector was still on and its tools have the same names, so the note went there. After I turned it off, ChatGPT used step 04.
- **Reconnecting skipped the approval page.** The server remembered my first account, so I used a private window to sign in with the second one. After the security review, the page shows on every new connection, even for an app that was approved before.
- **The security review led to three fixes.** Besides the approval page, the server now answers only at its own `https://` address, and `/mcp` no longer lets other websites read its answers.
- Email addresses are covered in the screenshots because this fork is public.

## Company sign-in (SSO)

The optional part of this step. A company's staff can sign in with their company account (OIDC, for example Okta or Microsoft Entra ID) when they connect Claude or ChatGPT. It is tested with a pretend identity provider in `test/sso.test.ts`, and on my computer with a real one (Auth0). A test employee signed in through Auth0, joined my company as a `member`, and was refused the admin-only member list (`sso-member-403.png`). She could create a note, which was stored under her own user ID, and list it. Her email domain was made up, so I marked it as proven by hand in the local database: the DNS check has not been tried with a real domain. SSO is not on the live server.

**How the two sign-ins fit together**

1. Claude calls `/mcp` without a token, gets a 401, and opens our sign-in page. This is the connector's OAuth sign-in.
2. The person types their work email. We send them to their company's identity provider, which proves who they are. This is SSO, and it only replaces the "Continue with Google" step.
3. They come back to our approval page, and our server makes its own token for `/mcp`. The company's token is never sent to `/mcp`.

**Our rules still decide what a person may do**

| Rule | Why |
|---|---|
| Only a company's admin can connect a provider, on `/company-sso` | The client secret goes into our own page, never into a chat |
| The email domain must be proven with a DNS record | Otherwise anyone could claim another company's staff |
| Only providers listed in `SSO_PROVIDER_ORIGINS` are contacted | A stranger can't make our server call an address they choose |
| A provider can only sign in people from its own domain | One company can't act as someone from another |
| Staff join once, always as `member` | Our admin can remove them for good, and the provider can't make anyone an admin |

**Limits**

- When a company disables someone, they can't sign in again, but an app that is already connected can keep renewing its token for up to 30 days at a time. An admin must also remove them here, which works on the next call.
- The provider's client secret is stored unencrypted in D1, because the plugin has no setting to encrypt it.
- SAML is refused, because I haven't tested it. OIDC covers Okta and Entra ID.
- A company lists at most 100 members, but SSO can add more.

## How Enterprise-Managed Authorization differs from SSO

| | SSO | Enterprise-Managed Authorization |
|---|---|---|
| Question it answers | Who is this person? | May this person use this app with this server? |
| Who approves | Each employee, on our approval page | The company's IT admin, once, in their identity provider |
| What the employee sees | Our sign-in and approval pages | Nothing from us |
| What reaches our server | A browser coming back from the provider | An ID-JAG: a short-lived signed note that the AI app got from the provider |

**What our auth server would need to accept an ID-JAG**

The app sends it to our token endpoint with the grant type `urn:ietf:params:oauth:grant-type:jwt-bearer`. We would have to:

1. Find the company whose provider matches the `iss` (issuer), from providers we already trust, never from the note itself.
2. Check the signature with that provider's published keys, and that the type is `oauth-id-jag+jwt`, so an ordinary ID token can't be used instead.
3. Check that `aud` is our auth server, that it hasn't expired, that `client_id` is the app sending it, that `resource` is our `/mcp` address, and that its `jti` hasn't been used before.
4. Find the user by `iss` and `sub` together. Use the email only to link an account that already exists, and only if the company has proven that domain.
5. Take the company from the provider's row, and check that the user is a member of it.
6. Issue our own token for `/mcp`, with no more than the scopes in the note. The role is still looked up on every request.
7. Publish `urn:ietf:params:oauth:grant-profile:id-jag` in our discovery document, so apps know we support it.

**Does Better Auth support it?** Not yet. On 24 December 2026 I found no ID-JAG code in the version used here (1.7.31) or in the newest beta (1.8.0-beta.13), and nothing about it in the docs. Its OAuth plugin can be extended with new grant types, but then all the checks above would be our own code, so I didn't build it.

Sources: [Better Auth SSO](https://better-auth.com/docs/plugins/sso), [Enterprise-Managed Authorization](https://modelcontextprotocol.io/extensions/auth/enterprise-managed-authorization).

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

- What I learned: Apps can identify themselves in two main ways. With CIMD, an app's identity is tied to a website address it actually owns, whereas with DCR, an app registers on the fly and can call itself almost anything. That is why my server favors CIMD—and why the consent screen warns you about DCR apps. I also learned that signing in with SSO only tells you who the user is; my server still has to figure out which company they belong to, their role, and what they are allowed to do.

- What was hard, and how I got past it: Switching to my second Google account was a pain because the flow remembered my first approval and bypassed the screen. Opening a private window solved that. Even after the security fix was supposed to force the prompt every time, ChatGPT still skipped it until I disconnected and reconnected to pick up the new version. Testing SSO hit the same snag in MCP Inspector, which cached my old login for that URL—clearing its saved session got the sign-in screen back.

- What I will learn next on my own: Database table design and SQL, since the next step connects the server to a real business database.
