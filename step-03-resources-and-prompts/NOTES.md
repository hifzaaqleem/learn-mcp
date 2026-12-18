# Step 03 notes: Resources and Prompts

Live server: (add the `/mcp` URL after deploying)
Route: (Semester edition / On my own / FDE Hackathon)
Hours: in class ___ · at home ___ · total ___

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

## My decisions

- **The prompt covers the last 7 days**, not all notes, because Stockroom's managers asked for the week's notes. The server works out the start date, because the model may not know today's date.

## Practice

Practice: (add your answers)

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
