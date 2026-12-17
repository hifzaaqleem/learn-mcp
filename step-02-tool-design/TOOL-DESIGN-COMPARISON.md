# Bad tool, good tool

The same job, saving a customer note, designed twice:

- **Bad:** `process` in [src/bad-tool.ts](src/bad-tool.ts). It is never registered on the server.
- **Good:** `create_note` in [src/server.ts](src/server.ts).

The model never sees the code. It chooses and calls a tool using only what the server lists about it.

## What the model sees

| | `process` | `create_note` |
|---|---|---|
| **Name** | Could mean anything | Says the action and the thing |
| **Description** | None | What it does, when to use it, what it returns, what it doesn't do |
| **Inputs** | `data` (any value), `type` (any text, unexplained) | `title`, `body` and `tag`, each described, with limits |
| **Choices** | None listed | `tag` is `call`, `meeting`, `follow-up` or `general` |
| **Annotations** | None | Not read-only, not destructive |
| **Result** | `ok` | The new note's ID, title, tag and time |

## The same request, sent to both

A user says: "Karachi Foods called, they want a price list."

| Call | `process` | `create_note` |
|---|---|---|
| The kind of note is sent as `phone` | `ok`: the wrong value is saved | Refused: `expected one of "call"\|"meeting"\|"follow-up"\|"general"` |
| The kind of note is sent as `call` | `ok` | `Created note "Karachi Foods: price list" (ID …).` |

## Why the good version gets called correctly more often

1. **It can be found.** Some clients search tool names and descriptions for the user's words. "Note", "save" and "call" match `create_note`. Nothing in `process` matches.
2. **It can be told apart.** The description says when to use it, and that it doesn't change an existing note. With `process`, the model has to guess.
3. **The inputs explain themselves.** The model fills in a title and a body instead of inventing a shape for `data`, which could differ on every call.
4. **Mistakes are caught and can be fixed.** A wrong tag is refused with the allowed values, so the model can correct it. `process` says `ok`, so nobody learns that the data is wrong.
5. **The next step is possible.** The returned ID lets the model read or delete the note. After `ok`, it can't refer to what it saved.
6. **The app knows the risk.** Annotations help Claude and ChatGPT decide when to ask the user. Without them, the app has to assume or guess.

The calls in the second table were run, except `process` with `call`: it has no check on that value, so it answers `ok` either way. How often a model picks each tool was not measured: the reasons above explain what to expect, and the prompts in Claude and ChatGPT test it for the good version.
