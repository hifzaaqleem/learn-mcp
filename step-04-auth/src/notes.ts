import { z } from "zod";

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

const PREFIX = "note:";

// KV lists keys in ascending order, so counting down from a fixed maximum puts
// the newest note first. The random part keeps two notes from sharing an ID.
function newNoteId(now: number): string {
	const countdown = String(9_999_999_999_999 - now).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function listNotes(kv: KVNamespace, limit: number, cursor?: string) {
	// The summary is stored as key metadata, so a list never reads the note bodies.
	const page = await kv.list<NoteSummary>({ prefix: PREFIX, limit, cursor });
	return {
		notes: page.keys.flatMap((key) => (key.metadata ? [key.metadata] : [])),
		nextCursor: page.list_complete ? undefined : page.cursor,
	};
}

export async function getNote(kv: KVNamespace, id: string): Promise<Note | null> {
	const stored = await kv.get(PREFIX + id, "json");
	return stored === null ? null : noteSchema.parse(stored);
}

export async function createNote(
	kv: KVNamespace,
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
	await kv.put(PREFIX + summary.id, JSON.stringify(note), { metadata: summary });
	return summary;
}

export async function deleteNote(kv: KVNamespace, id: string): Promise<Note | null> {
	const note = await getNote(kv, id);
	if (note) await kv.delete(PREFIX + id);
	return note;
}
