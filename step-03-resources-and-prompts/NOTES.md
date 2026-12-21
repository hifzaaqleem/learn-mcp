# Step 03 notes: Resources and Prompts

Live server: https://learn-mcp-step-03.aqleemhifza.workers.dev/mcp
Route: Semester edition
Hours: in class 4 · at home 5 · total 9

## What I built and how to run it

The step 02 notes server, with the same four tools, plus:

- **Resources.** Each note can be read at `note://{id}`. `resources/list` shows the 100 newest notes, and `resources/read` returns a note's text.
- **A list-changed notification**, sent to listening clients when a note is created or deleted.
- **One prompt**, `summarize_notes`, with an optional `tag`. It asks the model to summarize the last 7 days of notes.

Run these from this folder:

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run deploy
```

## Why MCP prompts are rarely used today

Prompts are still in the MCP spec and are not deprecated, but few servers offer them. The step's README says MCP's maintainers report that they have mostly fallen out of use. The main reasons:

- **Someone has to remember them.** A prompt runs only when a person picks it. If a manager types "what happened with our customers this week?", `summarize_notes` does nothing, even though it is the right procedure.
- **They depend on the app's menus.** The spec lets each app decide how to show prompts. A server can offer one that an app hides or doesn't show at all.
- **People can just ask.** The model can already find and use `list_notes` and `get_note` from a plain request, so a saved message often adds little.
- **They are only a message.** A prompt is fetched in one go and put into the chat. It has no supporting files that the model can open later if it needs them.

A prompt still fits when a person should start the task on purpose and the instructions are short. That is why this server has only one.

## How a skill served over MCP differs (step 10)

A skill is a `SKILL.md` file of instructions, with optional supporting files, that the server publishes as resources.

| | MCP prompt | Skill over MCP |
|---|---|---|
| **Who picks it** | The user | Usually the model, by matching the task to the skill's name and description. The user can pick it too |
| **When it loads** | When the user runs it, all at once | In stages: first only the name and description, then the instructions when the task needs them, then any supporting file when it is used |
| **What it holds** | One or more chat messages | Instructions plus files, such as a checklist |
| **Approval** | Picking it is the choice | The app may ask the user to approve it first, and again if its content changes |

**Example.** With `summarize_notes`, the manager must open the menu and choose it. With a "weekly notes summary" skill, the manager just asks about the week, and the model sees that the skill fits and loads it.

**Why a skill works better across clients**

- It doesn't need a slash menu. The model can choose it from an ordinary request, so it can work the same way in apps with different screens.
- It uses a shared format, [Agent Skills](https://agentskills.io/specification), and is read through MCP resources.
- The instructions stay on the server beside the tools they describe. When I update them, every client that supports skills gets the new version, and users install nothing.

**The limit today.** Skills over MCP is a Beta extension, and an app must support it. Step 10's README says Claude has it in public beta and ChatGPT supports it in part. So skills are the better design, but they don't work in every app yet. The tools work without either one.

Sources: [MCP: Prompts](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts), [MCP: Skills](https://modelcontextprotocol.io/extensions/skills/overview), this step's [README](README.md) and [step 10's README](../step-10-skills-over-mcp/README.md).

## Tool, resource or prompt?

The test for each feature: **who should start it?** The model (a tool), the app or user attaching data (a resource), or a person choosing a task (a prompt). Anything that changes data must be a tool.

| Feature | It is a | Why |
|---|---|---|
| `create_note` | Tool | It changes data, and the model fills in the title, text and tag from what the user said |
| `delete_note` | Tool | It changes data and can't be undone. Only a tool can carry the `destructiveHint` that helps an app decide to ask first |
| `list_notes` | Tool | The model needs it in the middle of a task, to find a note's ID, and chooses the page and size |
| `get_note` | Tool | The model decides which note to read to answer a question |
| `note://{id}` | Resource | It is read-only data with a fixed address. A rep can attach one account's note on purpose, without hoping the model picks the right one |
| `summarize_notes` | Prompt | A manager starts it on purpose, it is the same request every week, and it only builds a message |

The list-changed notification is none of the three. It is a message from the server saying that the list of resources has changed.

**Why notes can be read two ways.** `get_note` and `note://{id}` return the same text, but different people start them: the model calls the tool, and the app or user attaches the resource. Both use the same code (`getNote` and `noteText`), so they can't drift apart.

### What should move

**Nothing should move now.** I checked the three likeliest candidates:

- **`get_note` and `list_notes` to resources only: no.** They only read, so they look like resources. But the model can't count on an app letting it read resources, and the resource list stops at 100 notes. Without these tools, "what did Example Foods ask for?" could fail.
- **`summarize_notes` to a tool: no.** It does no work on the server. The model does the summarizing, so a tool would only hand back instructions.
- **`summarize_notes` to a skill: yes, in step 10.** Then the model can use it when a manager simply asks about the week. Until then the prompt is the right place.

**One improvement that isn't a move.** `list_notes` can't filter by tag or date, so the prompt makes the model read through the list and filter it itself. Optional `tag` and `since` inputs would be more reliable. KV can't search by tag, so this fits better once the data is in a database (step 5 on).

## Results in Claude and ChatGPT

The MCP Inspector (2.19.0) lists the `note://{id}` template and the `summarize_notes` prompt on the live server, reads the note's text through its `note://` address, and shows the message the prompt builds (`inspector-resource.png`, `inspector-prompt.png`). What each app shows today:

| App | Attach a note as a resource | Run `summarize_notes` |
|---|---|---|
| claude.ai | **Yes**: the note is in the + menu, and attaching it adds its text to the chat as a file | **Yes**: "Summarize this week's notes" is in the + menu, and picking it adds the prompt to the chat as a file |
| Claude Desktop | **Yes**: attaching the note adds its text to the chat as a file | **Yes**: "Summarize this week's notes" is offered under prompts, and picking it adds the prompt to the chat as a file |
| ChatGPT | Not offered: I could only turn the connector on or @-mention it, which gives the model the tools | Not offered: I pasted the prompt's text from the Inspector |

In Claude Desktop the tools still work: asked to read my Example Foods note, Claude called `list_notes` and then `get_note` and answered correctly (a price list by Friday). Asked to list my notes, it called `list_notes` and found the one note. At first I didn't find the prompt, so I pasted the message `summarize_notes` builds from the Inspector. Later I found "Summarize this week's notes" among the prompts and picked it: Claude Desktop added it to the chat as the file `summarize_notes_text`, used the tools, said no notes were attached and gave a correct summary with the follow-up, the price list by Friday (`claude-2.png`). Claude Desktop also attaches the note as a resource: it arrived as the 3-line file "Example Foods: price list". Because my message also said "using my learn-mcp-step-03 connector", Claude looked at the attached file and then called `list_notes` and `get_note` as well, and answered correctly (`claude.png`). To show the resource alone, the message should say to use only the attached note.

ChatGPT's tools behaved the same way. It read the Example Foods note and answered correctly (`chatgpt.png`); it chose the `learn-mcp-step-03` connector from my words alone, without an @-mention. It also followed the pasted `summarize_notes` text for December 13 to 21 and listed the follow-up (`chatgpt-2.png`), and listed my one note with its tag (`chatgpt-3.png`). Like Claude, it turned "Friday" into December 25, 2026 on its own, because the note has no date.

claude.ai's tools worked the same way as in Claude Desktop, and it offers the prompt the same way. "Summarize this week's notes", marked with my connector's icon, is in the + menu next to my skills (`claude-ai-prompt-menu.png`). Picking it added the prompt's message to the chat as a file, `summarize_notes_text`; Claude treated the file as the request, used the tools and gave the same correct summary of my follow-up notes, with the price list due Friday (`claude-ai-prompt.png`).

claude.ai also attaches the note as a resource. I picked "Example Foods: price list" from the same menu, and it was added to the chat as a 3-line file: the note's title line, a blank line and its text, as `resources/read` returns it. Claude read that file without calling any tool and said it matched the note in my connector word for word (`claude-ai-resource.png`).

So both Claude apps attach the note as a resource and run `summarize_notes` from a menu. ChatGPT offers neither and falls back to the tools; for it, `note://{id}` and `summarize_notes` are shown working in the MCP Inspector (`inspector-resource.png`, `inspector-prompt.png`).

## My decisions

- **The prompt covers the last 7 days**, not all notes, because Stockroom's managers asked for the week's notes. The server works out the start date, because the model may not know today's date.

## Practice

Practice: 1 D, 2 A, 3 B, 4 C, 5 D, 6 A, 7 B, 8 C, 9 D, 10 B, 11 C, 12 B, 13 A, 14 D, 15 A

## Reflection

- What I learned: Tools, resources, and prompts differ by who triggers them—the model calls tools, the user or app attaches read-only resources like `note://{id}`, and a user intentionally picks prompts like `summarize_notes`. I also learned how `subscriptions/listen` keeps a stream open so the server can send `notifications/resources/list_changed`, and why that notification only reaches listeners connected to the same Worker copy while KV keeps the actual notes safe across all copies.
- What was hard, and how I got past it: Testing the live notification stream failed at first with `spawn cmd.exe ENOENT` and PowerShell syntax errors because `C:\Windows\System32` wasn't on my terminal `PATH` and I accidentally ran PowerShell `curl.exe` commands in Command Prompt. Switching to `set PATH=C:\Windows\System32;%PATH%` in CMD to start `npm run dev`, adding `C:\Windows\System32` in PowerShell, and running the two `curl.exe` commands in separate PowerShell windows got the `notifications/resources/list_changed` event arriving cleanly.
- What I will learn next on my own: How to add sign-in/authentication in step 4 so the remote MCP server can safely hold real customer data instead of only made-up test entries, and later how skills over MCP (step 10) replace prompts so the model can pick them automatically from a plain question.
