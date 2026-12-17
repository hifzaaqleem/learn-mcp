import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	NOTE_TAGS,
	noteIdSchema,
	noteSchema,
	noteSummarySchema,
} from "./notes.ts";

const idInput = noteIdSchema.describe("Note ID exactly as returned by list_notes or create_note");

// A tool error, not a thrown one, so the model can read it and try again.
// Input that breaks a schema never gets this far: the SDK returns it as a tool
// error too, naming the field and using any message set in the schema.
function toolError(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

function noteNotFound(id: string) {
	return toolError(
		`No note has the ID "${id}". It may have been deleted. Use list_notes to find valid IDs.`,
	);
}

// For when KV itself fails. The cause goes to the Worker's logs, and the model
// gets a message that says what to do next.
function storageError(tool: string, error: unknown, text: string) {
	console.error(`${tool}: notes storage failed`, error);
	return toolError(text);
}

// The handler calls this for every request, so no server or tool state outlives a request.
// The notes themselves live in KV, which every copy of the Worker can read.
export function createServer(kv: KVNamespace): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "0.2.0" });

	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List saved customer account notes, newest first. Use when the user asks what notes they have, or to find the ID of a note they describe. Returns each note's ID, title, tag and creation time, not its text: use get_note for that. Changes can take a minute to show: a note just created may be missing, and one just deleted may still be listed.",
			inputSchema: z.object({
				limit: z
					.number()
					.int()
					.min(1)
					.max(50)
					.default(20)
					.describe("How many notes to return, 1 to 50. Defaults to 20."),
				cursor: z
					.string()
					.min(1)
					.max(1024)
					.optional()
					.describe("nextCursor from the previous list_notes result. Omit for the first page."),
			}),
			outputSchema: z.object({
				notes: z.array(noteSummarySchema),
				nextCursor: z.string().optional().describe("Present only when there are more notes"),
			}),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			let result: Awaited<ReturnType<typeof listNotes>>;
			try {
				result = await listNotes(kv, limit, cursor);
			} catch (error) {
				return storageError(
					"list_notes",
					error,
					cursor
						? "Could not read that page of notes. The cursor may be wrong or expired: call list_notes again without a cursor to start from the first page."
						: "Could not read the notes just now. Try once more. If it fails again, tell the user the notes are temporarily unavailable, not that they have none.",
				);
			}
			const lines = result.notes.map((note) => `- ${note.title} [${note.tag}] (ID ${note.id})`);
			if (result.notes.length === 0) {
				// KV can answer a wrong cursor with an empty page, so don't claim there are no notes.
				lines.push(
					cursor
						? "No notes on this page. If you expected more, the cursor may be wrong: call list_notes again without a cursor."
						: "No notes found.",
				);
			}
			if (result.nextCursor) lines.push(`More notes: call again with cursor "${result.nextCursor}".`);
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: result,
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Read one saved note in full, including its text. Use when the user asks what a particular note says. Needs the note's ID: if you only know its title or customer, find the ID with list_notes.",
			inputSchema: z.object({ id: idInput }),
			outputSchema: noteSchema,
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ id }) => {
			let note: Awaited<ReturnType<typeof getNote>>;
			try {
				note = await getNote(kv, id);
			} catch (error) {
				return storageError(
					"get_note",
					error,
					`Could not read note "${id}" just now. Try once more. If it fails again, tell the user this note can't be read at the moment.`,
				);
			}
			if (!note) return noteNotFound(id);
			return {
				content: [
					{ type: "text", text: `${note.title} [${note.tag}], ${note.createdAt}\n\n${note.body}` },
				],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Create a note",
			description:
				"Create and save a new customer account note. Use when the user asks to note, save, write down or remember something about a customer, such as a call or a follow-up. Returns the new note's ID. Always adds a note: it does not change an existing one.",
			inputSchema: z.object({
				title: z
					.string()
					.trim()
					.min(1, "Must not be blank. Give a short title that names the customer.")
					.max(100)
					.describe("Short title that names the customer, for example: Karachi Foods: price list"),
				body: z
					.string()
					.trim()
					.min(1, "Must not be blank. Ask the user what the note should say.")
					.max(5000)
					.describe("The note's text, with the facts the user gave. Up to 5000 characters."),
				tag: z
					.enum(NOTE_TAGS)
					.default("general")
					.describe(
						"Kind of note: call (a phone call), meeting, follow-up (something still to do) or general. Defaults to general.",
					),
			}),
			outputSchema: noteSummarySchema,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			let note: Awaited<ReturnType<typeof createNote>>;
			try {
				note = await createNote(kv, input);
			} catch (error) {
				// Trying again blindly could save the note twice.
				return storageError(
					"create_note",
					error,
					"Could not confirm that the note was saved. Check with list_notes before trying again, so it isn't saved twice. If it keeps failing, tell the user the note was not saved.",
				);
			}
			return {
				content: [{ type: "text", text: `Created note "${note.title}" (ID ${note.id}).` }],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently delete one saved note. Use only when the user asks to delete or remove a particular note. It cannot be undone. Needs the note's ID: if you only know its title or customer, find the ID with list_notes.",
			inputSchema: z.object({ id: idInput }),
			outputSchema: z.object({ id: noteIdSchema, title: z.string() }),
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			let note: Awaited<ReturnType<typeof deleteNote>>;
			try {
				note = await deleteNote(kv, id);
			} catch (error) {
				return storageError(
					"delete_note",
					error,
					`Could not confirm that note "${id}" was deleted. It is safe to try once more. If it fails again, tell the user the note may still exist.`,
				);
			}
			if (!note) return noteNotFound(id);
			return {
				content: [{ type: "text", text: `Deleted note "${note.title}" (ID ${id}).` }],
				structuredContent: { id, title: note.title },
			};
		},
	);

	return server;
}
