# Step 02: Designing Good Tools, my notes

Live MCP URL: https://learn-mcp-step-02.aqleemhifza.workers.dev/mcp

A remote MCP server for customer account notes. It has four tools and stores the notes in Cloudflare Workers KV. There is no sign-in until step 4, so it holds made-up customers only.

## What I built

| Tool | What it does | Hint for the app |
|---|---|---|
| `list_notes` | Lists titles, tags and IDs, newest first, a page at a time | read-only |
| `get_note` | Reads one note in full | read-only |
| `create_note` | Saves a new note and returns its ID | writes, not destructive |
| `delete_note` | Deletes one note for good | destructive |

- `src/server.ts` defines the tools. `src/notes.ts` reads and writes KV. `src/index.ts` serves `/mcp`.
- `src/bad-tool.ts` is a badly designed tool, kept only for [the comparison](TOOL-DESIGN-COMPARISON.md). It is never deployed.

## Choices

- **KV, not memory.** Cloudflare runs many copies of the Worker, and each has its own memory, so a note kept in one copy is missing in another. KV is shared by all of them. The cost is a short delay: a deleted note was still listed for up to 30 seconds in a live test.
- **`list_notes` leaves out the text.** Results stay small, and `get_note` fetches one note when it is needed.
- **`tag` is an enum** (`call`, `meeting`, `follow-up`, `general`), so a wrong value is refused and the allowed ones are listed.
- **Errors say what to do next.** For example, an unknown ID points to `list_notes`.

## Run, test and deploy

Run these from this folder.

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run deploy
```

- The tests use a simulated KV namespace, never the real one.
- The real namespace was created with `npx cf kv namespaces create --title learn-mcp-step-02-notes`, and its ID is in `cloudflare.config.ts`.
- If `cf` fails with `spawn cmd.exe ENOENT`, run `$env:Path = "C:\Windows\System32;$env:Path"` first.

## Results in Claude and ChatGPT

| Prompt | App | Result |
|---|---|---|
| "Write this down: Example Foods called, they want a price list by Friday." | Claude | Picked `create_note`, tag `call` (`claude.png`) |
| "Example Foods called, they want a price list by Friday" | ChatGPT, with the app selected in the message | Saved the note, tag `follow-up` |
| "What customer notes do I have?" | ChatGPT, app not selected | Listed both notes and read their text (`chatgpt.png`) |
| "What exactly did Example Foods ask for?" | Claude | Used the notes server and answered from the saved note: a price list by Friday |

- Before I added the step 02 connector, Claude only wrote the notes in the chat and saved nothing.
- Claude and ChatGPT chose different tags for the same call. Both fit: it was a call, and there is something to follow up.
- Both apps see the same notes, because the notes live in KV.
- `delete_note` is tested in Claude: I had it delete the `follow-up` Example Foods note, which ChatGPT had saved, and the live server no longer lists it. The `call` note is still there.

## Practice answers

Practice: 1 B, 2 A, 3 C, 4 D, 5 A, 6 B, 7 D, 8 A, 9 C, 10 D, 11 A, 12 C, 13 D, 14 C, 15 B

## Reflection

<!-- DRAFT: rewrite these three lines in your own words, then delete this comment. -->

- **What I learned:** The model never sees my code. It picks a tool from its name, description and inputs, so clear wording matters. ChatGPT found my notes from "What customer notes do I have?" without me choosing the app.
- **What was hard and how I got past it:** At first Claude said it had my notes, but it had only written them in the chat. The step 02 connector wasn't added yet. After I added it with the `/mcp` URL and started a new chat, Claude used `create_note` and I could see the saved note's ID.
- **What I will learn next on my own:** How MCP resources and prompts differ from tools, and when to use each one, before I start step 03.
