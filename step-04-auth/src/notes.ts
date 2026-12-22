import { z } from "zod";
import type { Identity } from "./identity.ts";

export const NOTE_TAGS = ["call", "meeting", "follow-up", "general"] as const;

export const noteIdSchema = z
	.string()
	.regex(
		/^\d{13}-[0-9a-f]{8}$/,
		"Not a note ID. IDs look like 8234567890123-1a2b3c4d, not like a title. Use list_notes to find the ID.",
	);

export const noteSummarySchema = z.object({
	id: noteIdSchema,
	title: z.string(),
	tag: z.enum(NOTE_TAGS),
	createdAt: z.string().describe("ISO 8601 time in UTC"),
});

export const noteSchema = noteSummarySchema.extend({ body: z.string() });

export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type Note = z.infer<typeof noteSchema>;

// Whose notes. Every function below needs one, so none can touch a note without saying whose.
// It must come from getIdentity, never from a tool's input.
export type Owner = Pick<Identity, "userId" | "companyId">;

// The owner is part of every key, so another user's note ID simply isn't found.
const notePrefix = ({ companyId, userId }: Owner) => `org:${companyId}:user:${userId}:note:`;

// KV lists keys in ascending order, so counting down from a fixed maximum puts
// the newest note first. The random part keeps two notes from sharing an ID.
function newNoteId(now: number): string {
	const countdown = String(9_999_999_999_999 - now).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function listNotes(kv: KVNamespace, owner: Owner, limit: number, cursor?: string) {
	const prefix = notePrefix(owner);
	// The summary is stored as key metadata, so a list never reads the note bodies.
	const page = await kv.list<NoteSummary>({ prefix, limit, cursor });
	return {
		// The cursor comes from the client, so check the owner again rather than trust that KV
		// ignores one made for another user's list.
		notes: page.keys.flatMap((key) =>
			key.metadata && key.name.startsWith(prefix) ? [key.metadata] : [],
		),
		nextCursor: page.list_complete ? undefined : page.cursor,
	};
}

export async function getNote(kv: KVNamespace, owner: Owner, id: string): Promise<Note | null> {
	const stored = await kv.get(notePrefix(owner) + id, "json");
	return stored === null ? null : noteSchema.parse(stored);
}

export async function createNote(
	kv: KVNamespace,
	owner: Owner,
	input: Pick<Note, "title" | "body" | "tag">,
): Promise<NoteSummary> {
	const now = Date.now();
	const summary: NoteSummary = {
		id: newNoteId(now),
		title: input.title,
		tag: input.tag,
		createdAt: new Date(now).toISOString(),
	};
	const note: Note = { ...summary, body: input.body };
	await kv.put(notePrefix(owner) + summary.id, JSON.stringify(note), { metadata: summary });
	return summary;
}

export async function deleteNote(kv: KVNamespace, owner: Owner, id: string): Promise<Note | null> {
	const note = await getNote(kv, owner, id);
	if (note) await kv.delete(notePrefix(owner) + id);
	return note;
}
