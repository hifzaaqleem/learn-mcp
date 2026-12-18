import { env, exports } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { createExecutionContext } from "cloudflare:test";
import { beforeEach, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import type { Note, NoteSummary } from "../src/notes.ts";
import { createServer } from "../src/server.ts";

interface ToolCallReply<T> {
	id: number;
	result: { isError?: boolean; content: { text: string }[]; structuredContent: T };
}

// One request as the 2026-07-28 spec sends it: no handshake and no
// session, so the protocol version and client details travel with the request.
async function sendRequest(
	method: string,
	params: { name?: string; uri?: string; arguments?: object; notifications?: object },
	id = 1,
	fetcher: (request: Request) => Response | Promise<Response> = (request) =>
		exports.default.fetch(request),
): Promise<Response> {
	const request = new Request("http://localhost/mcp", {
		method: "POST",
		headers: {
			// A real HTTP request always has Host. One built inside a test doesn't,
			// and the handler refuses requests without it.
			host: "localhost",
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2026-07-28",
			"mcp-method": method,
			...((params.name ?? params.uri) ? { "mcp-name": params.name ?? params.uri } : {}),
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": "2026-07-28",
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	return fetcher(request);
}

function send(name: string, args: object, id = 1): Promise<Response> {
	return sendRequest("tools/call", { name, arguments: args }, id);
}

async function callTool<T>(name: string, args: object, id = 1): Promise<ToolCallReply<T>> {
	const response = await send(name, args, id);
	expect(response.status, await response.clone().text()).toBe(200);
	return response.json();
}

interface NotePage {
	notes: NoteSummary[];
	nextCursor?: string;
}

const UNKNOWN_ID = "1234567890123-abcdef01";

// The simulated namespace, never the real one.
beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
});

it("builds a new server every time the factory is called", () => {
	const create = () => createServer(env.NOTES, () => {});
	expect(create()).not.toBe(create());
});

it("tells clients which tools only read and which one deletes", async () => {
	const response = await sendRequest("tools/list", {});
	const { result } = (await response.json()) as {
		result: {
			tools: {
				name: string;
				outputSchema?: object;
				annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
			}[];
		};
	};

	const hints = result.tools.map(({ name, annotations }) => [
		name,
		annotations?.readOnlyHint,
		annotations?.destructiveHint,
	]);
	expect(hints.sort()).toEqual([
		["create_note", false, false],
		["delete_note", false, true],
		["get_note", true, false],
		["list_notes", true, false],
	]);
	expect(result.tools.every((tool) => tool.outputSchema)).toBe(true);
});

it("creates, reads, lists and deletes a note", async () => {
	const input = { title: "Karachi Foods: price list", body: "Ali wants it on Friday", tag: "call" };
	const created = await callTool<NoteSummary>("create_note", input);
	const { id } = created.result.structuredContent;

	const read = await callTool<Note>("get_note", { id });
	expect(read.result.structuredContent).toMatchObject({ id, ...input });

	const listed = await callTool<NotePage>("list_notes", {});
	expect(listed.result.structuredContent.notes).toEqual([created.result.structuredContent]);

	const deleted = await callTool("delete_note", { id });
	for (const reply of [created, read, listed, deleted]) {
		expect(reply.result.content[0]?.text).toContain(input.title);
	}
	expect(deleted.result.structuredContent).toEqual({ id, title: input.title });
	expect((await callTool("get_note", { id })).result.isError).toBe(true);
});

it("lists the newest note first, one page at a time", async () => {
	for (const title of ["first", "second", "third"]) {
		await callTool("create_note", { title, body: "text" });
		// IDs order notes by millisecond, so make sure the next one is later.
		await new Promise((resolve) => setTimeout(resolve, 5));
	}

	const page1 = (await callTool<NotePage>("list_notes", { limit: 2 })).result.structuredContent;
	expect(page1.notes.map((note) => note.title)).toEqual(["third", "second"]);

	const page2 = (await callTool<NotePage>("list_notes", { limit: 2, cursor: page1.nextCursor }))
		.result.structuredContent;
	expect(page2.notes.map((note) => note.title)).toEqual(["first"]);
	expect(page2.nextCursor).toBeUndefined();
});

it("keeps 20 concurrent create_note calls apart", async () => {
	const titles = Array.from({ length: 20 }, (_, i) => `Customer ${i}`);
	const replies = await Promise.all(
		titles.map((title, i) => callTool<NoteSummary>("create_note", { title, body: "text" }, i)),
	);

	replies.forEach((reply, i) => {
		expect(reply.id).toBe(i);
		expect(reply.result.structuredContent.title).toBe(`Customer ${i}`);
	});
	expect(new Set(replies.map((reply) => reply.result.structuredContent.id)).size).toBe(20);
});

it.each(["get_note", "delete_note"])("%s points to list_notes for an unknown ID", async (tool) => {
	const { result } = await callTool(tool, { id: UNKNOWN_ID });
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("list_notes");
});

it.each([
	["create_note", { title: "No body" }, "body"],
	["create_note", { title: "   ", body: "text" }, "title: Must not be blank"],
	["create_note", { title: "t", body: " " }, "body: Must not be blank"],
	["create_note", { title: "x".repeat(101), body: "text" }, "<=100 characters"],
	["create_note", { title: "t", body: "x".repeat(5001) }, "<=5000 characters"],
	["create_note", { title: "t", body: "text", tag: "urgent" }, "follow-up"],
	["list_notes", { limit: 51 }, "<=50"],
	["get_note", { id: "the Karachi one" }, "Use list_notes"],
	["delete_note", { id: "the Karachi one" }, "Use list_notes"],
])("%s explains invalid input %#", async (tool, args, hint) => {
	const { result } = await callTool(tool, args);
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain(hint);
	expect((await env.NOTES.list()).keys).toEqual([]);
});

it("doesn't report a wrong cursor as having no notes", async () => {
	await callTool("create_note", { title: "t", body: "text" });
	const { result } = await callTool("list_notes", { cursor: "not-a-cursor" });
	expect(result.content[0]?.text).toContain("without a cursor");
	expect(result.content[0]?.text).not.toContain("No notes found");
});

it("hides the details of a damaged note", async () => {
	await env.NOTES.put(`note:${UNKNOWN_ID}`, "{broken");
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const { result } = await callTool("get_note", { id: UNKNOWN_ID });
	log.mockRestore();
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("Could not read note");
	expect(result.content[0]?.text).not.toContain("JSON");
});

const failKv = () => Promise.reject(new Error("KV internal detail"));
const brokenKv = {
	list: failKv,
	get: failKv,
	put: failKv,
	delete: failKv,
} as unknown as KVNamespace;

it.each([
	["list_notes", {}, "Try once more"],
	["list_notes", { cursor: "abc" }, "without a cursor"],
	["get_note", { id: UNKNOWN_ID }, "Try once more"],
	["create_note", { title: "t", body: "text" }, "Check with list_notes"],
	["delete_note", { id: UNKNOWN_ID }, "safe to try once more"],
])("%s says what to do when storage fails %#", async (tool, args, hint) => {
	const onNotesChanged = vi.fn();
	const handler = createMcpHandler(() => createServer(brokenKv, onNotesChanged));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});

	const response = await sendRequest("tools/call", { name: tool, arguments: args }, 1, (request) =>
		handler(request, env, createExecutionContext()),
	);
	const { result } = (await response.json()) as ToolCallReply<unknown>;

	expect(log).toHaveBeenCalledOnce();
	log.mockRestore();
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain(hint);
	expect(result.content[0]?.text).not.toContain("KV internal detail");
	expect(onNotesChanged).not.toHaveBeenCalled();
});

interface ResourceReply {
	result?: {
		resources?: { uri: string; name: string; mimeType?: string }[];
		resourceTemplates?: { uriTemplate: string }[];
		contents?: { uri: string; mimeType?: string; text: string }[];
	};
	error?: { code: number; message: string };
}

async function sendResource(method: string, params: { uri?: string } = {}): Promise<ResourceReply> {
	return (await sendRequest(method, params)).json();
}

it("lists each note as a resource and reads its text", async () => {
	const input = { title: "Karachi Foods: price list", body: "Ali wants it on Friday", tag: "call" };
	const created = await callTool<NoteSummary>("create_note", input);
	const uri = `note://${created.result.structuredContent.id}`;

	const templates = await sendResource("resources/templates/list");
	expect(templates.result?.resourceTemplates).toMatchObject([{ uriTemplate: "note://{id}" }]);

	const listed = await sendResource("resources/list");
	expect(listed.result?.resources).toMatchObject([
		{ uri, name: input.title, mimeType: "text/plain" },
	]);
	// The list is for choosing a note, so it must not carry the text.
	expect(JSON.stringify(listed)).not.toContain(input.body);

	const read = await sendResource("resources/read", { uri });
	expect(read.result?.contents).toMatchObject([{ uri, mimeType: "text/plain" }]);
	expect(read.result?.contents?.[0]?.text).toContain(input.title);
	expect(read.result?.contents?.[0]?.text).toContain(input.body);
});

it.each([`note://${UNKNOWN_ID}`, "note://the-karachi-one", "other://1"])(
	"answers not found for %s",
	async (uri) => {
		const { error } = await sendResource("resources/read", { uri });
		expect(error?.code).toBe(-32602);
		expect(error?.message).toContain("not found");
	},
);

it.each([
	["resources/list", {}],
	["resources/read", { uri: `note://${UNKNOWN_ID}` }],
])("%s hides the details when storage fails", async (method, params) => {
	const handler = createMcpHandler(() => createServer(brokenKv, () => {}));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const response = await sendRequest(method, params, 1, (request) =>
		handler(request, env, createExecutionContext()),
	);
	const { error } = (await response.json()) as ResourceReply;

	expect(log).toHaveBeenCalledOnce();
	log.mockRestore();
	expect(error?.code).toBe(-32603);
	expect(error?.message).not.toContain("KV internal detail");
});

interface PromptReply {
	result?: {
		prompts?: { name: string; arguments?: { name: string; required?: boolean }[] }[];
		messages?: { role: string; content: { text: string } }[];
	};
	error?: { code: number; message: string };
}

async function getSummaryPrompt(args?: object): Promise<PromptReply> {
	const params = { name: "summarize_notes", ...(args && { arguments: args }) };
	return (await sendRequest("prompts/get", params)).json();
}

it("offers one prompt, with an optional tag", async () => {
	const { result } = (await (await sendRequest("prompts/list", {})).json()) as PromptReply;
	expect(result?.prompts).toMatchObject([
		{ name: "summarize_notes", arguments: [{ name: "tag", required: false }] },
	]);
});

it("asks for the last 7 days using the notes tools and resources", async () => {
	const before = Date.now();
	const { result } = await getSummaryPrompt();
	const after = Date.now();

	expect(result?.messages).toHaveLength(1);
	expect(result?.messages?.[0]?.role).toBe("user");
	const text = result?.messages?.[0]?.content.text ?? "";
	for (const name of ["list_notes", "get_note", "note://{id}"]) expect(text).toContain(name);
	expect(text).not.toContain("tagged");

	const since = Date.parse(text.match(/at or after (\S+)/)?.[1] ?? "");
	const week = 7 * 24 * 60 * 60 * 1000;
	expect(since).toBeGreaterThanOrEqual(before - week);
	expect(since).toBeLessThanOrEqual(after - week);
});

it("limits the summary to a tag, and treats an empty one as no tag", async () => {
	const tagged = await getSummaryPrompt({ tag: "follow-up" });
	expect(tagged.result?.messages?.[0]?.content.text).toContain('tagged "follow-up"');

	const empty = await getSummaryPrompt({ tag: "" });
	expect(empty.result?.messages?.[0]?.content.text).not.toContain("tagged");

	const wrong = await getSummaryPrompt({ tag: "urgent" });
	expect(wrong.error?.code).toBe(-32602);
	expect(wrong.error?.message).toContain("follow-up");
});

it("tells a listening client when a note is created or deleted, not when a delete finds nothing", async () => {
	// exports.default.fetch runs each call as its own request, and the test runtime won't let
	// one request close a stream another one opened. Calling the Worker directly keeps
	// everything in the test's own context, and still tests the wiring in index.ts.
	const direct = (request: Request) =>
		// A hand-made Request has no Cloudflare cf details. The handler doesn't read them.
		worker.fetch(request as Parameters<typeof worker.fetch>[0], env, createExecutionContext());
	const callDirect = async <T>(name: string, args: object) =>
		(await (
			await sendRequest("tools/call", { name, arguments: args }, 1, direct)
		).json()) as ToolCallReply<T>;

	const stream = await sendRequest(
		"subscriptions/listen",
		{ notifications: { resourcesListChanged: true } },
		99,
		direct,
	);
	const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
	expect((await reader.read()).value).toContain("notifications/subscriptions/acknowledged");

	const { result } = await callDirect<NoteSummary>("create_note", { title: "t", body: "text" });
	expect((await reader.read()).value).toContain("notifications/resources/list_changed");

	// A notification for the failed delete would show up as an extra event below.
	await callDirect("delete_note", { id: UNKNOWN_ID });
	await callDirect("delete_note", { id: result.structuredContent.id });
	expect((await reader.read()).value).toContain("notifications/resources/list_changed");
	const next = await Promise.race([
		reader.read().then(() => "another event"),
		new Promise((resolve) => setTimeout(() => resolve("quiet"), 100)),
	]);
	expect(next).toBe("quiet");
	await reader.cancel();
});
