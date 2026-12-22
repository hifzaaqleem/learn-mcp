import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import type { CompanyMember } from "../src/companies.ts";
import type { Identity } from "../src/identity.ts";
import worker from "../src/index.ts";
import type { NoteSummary } from "../src/notes.ts";
import { addMember, applyMigrations, makeToken, mcpRequest } from "./helpers.ts";

interface Reply<T> {
	result?: { isError?: boolean; content: { text: string }[]; structuredContent: T };
	error?: { code: number };
}
type Params = Parameters<typeof mcpRequest>[1];

// ali and sara work together. omar is in another company.
let ali: Identity;
let sara: Identity;
let omar: Identity;

beforeAll(applyMigrations);
beforeEach(async () => {
	ali = await addMember("admin");
	sara = await addMember("member", ali.companyId);
	omar = await addMember("admin");
});

async function send(who: Identity, method: string, params: Params) {
	return exports.default.fetch(mcpRequest(method, params, { token: await makeToken(who) }));
}

async function call<T>(who: Identity, name: string, args: object = {}) {
	const reply: Reply<T> = await (
		await send(who, "tools/call", { name, arguments: args })
	).json();
	if (!reply.result) throw new Error(JSON.stringify(reply));
	return reply.result;
}

const createNote = async (who: Identity, title: string) =>
	(await call<NoteSummary>(who, "create_note", { title, body: "private text" })).structuredContent;

const titles = async (who: Identity, args: object = {}) =>
	(
		await call<{ notes: NoteSummary[] }>(who, "list_notes", args)
	).structuredContent.notes.map(({ title }) => title);

it("stores a note under its owner's company and user", async () => {
	const { id } = await createNote(ali, "Ali's note");
	const key = `org:${ali.companyId}:user:${ali.userId}:note:${id}`;
	expect(await env.NOTES.get(key)).toContain("private text");
});

it.each([
	["a colleague", () => sara],
	["someone in another company", () => omar],
])("keeps a note from %s", async (_, other) => {
	const { id } = await createNote(ali, "Ali's note");
	await createNote(other(), "Their note");

	expect(await titles(other())).toEqual(["Their note"]);
	for (const tool of ["get_note", "delete_note"]) {
		const result = await call(other(), tool, { id });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("No note has the ID");
	}

	const listed = await (await send(other(), "resources/list", {})).text();
	expect(listed).toContain("Their note");
	expect(listed).not.toContain("Ali's note");
	const read = await (await send(other(), "resources/read", { uri: `note://${id}` })).text();
	expect(read).toContain('"error"');
	expect(read).not.toContain("private text");

	// It is still there for ali, so the delete above did nothing.
	expect((await call(ali, "get_note", { id })).content[0]?.text).toContain("private text");
});

it("keeps one user's notes apart in each of their companies", async () => {
	await createNote(ali, "In the first company");
	expect(await titles({ ...ali, companyId: omar.companyId }).catch(() => "refused")).toBe("refused");

	await env.AUTH_DB.prepare("INSERT INTO member VALUES (?, ?, ?, 'member', ?)")
		.bind(crypto.randomUUID(), omar.companyId, ali.userId, new Date().toISOString())
		.run();
	expect(await titles({ ...ali, companyId: omar.companyId })).toEqual([]);
});

it("shows nothing of someone else's list when given their cursor", async () => {
	await createNote(ali, "Ali 1");
	await createNote(ali, "Ali 2");
	const first = await call<{ nextCursor?: string }>(ali, "list_notes", { limit: 1 });
	const cursor = first.structuredContent.nextCursor;
	expect(cursor).toBeTruthy();
	const seen = await titles(omar, { cursor });
	expect(seen.filter((title) => title.startsWith("Ali"))).toEqual([]);
});

it("tells only the owner when their notes change", async () => {
	// Straight to the Worker, because the test runtime won't let one request close a stream
	// that another one opened.
	const direct = async (who: Identity, method: string, params: Params) =>
		worker.fetch(
			mcpRequest(method, params, { token: await makeToken(who) }) as Parameters<
				typeof worker.fetch
			>[0],
			env,
		);
	const listen = async (who: Identity) => {
		const stream = await direct(who, "subscriptions/listen", {
			notifications: { resourcesListChanged: true },
		});
		const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
		expect((await reader.read()).value).toContain("acknowledged");
		return reader;
	};
	const alis = await listen(ali);
	const saras = await listen(sara);

	const note = { name: "create_note", arguments: { title: "t", body: "text" } };
	await (await direct(ali, "tools/call", note)).text();
	expect((await alis.read()).value).toContain("resources/list_changed");
	const next = await Promise.race([
		saras.read().then(() => "told"),
		new Promise((resolve) => setTimeout(() => resolve("quiet"), 100)),
	]);
	expect(next).toBe("quiet");
	await alis.cancel();
	await saras.cancel();
});

it("lists an admin's own company, and nobody else's", async () => {
	const { structuredContent } = await call<{ members: CompanyMember[] }>(
		ali,
		"list_company_members",
	);
	const found = structuredContent.members.map(({ email, role }) => [email, role]);
	expect(found.sort()).toEqual(
		[
			[`${ali.userId}@example.com`, "admin"],
			[`${sara.userId}@example.com`, "member"],
		].sort(),
	);
});

it("refuses the admin tool to a member, and to an admin who was just demoted", async () => {
	const refused = await call(sara, "list_company_members");
	expect(refused.isError).toBe(true);
	expect(refused.content[0]?.text).toContain("403 Forbidden");
	expect(refused.content[0]?.text).not.toContain("@example.com");

	await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?")
		.bind(ali.userId)
		.run();
	expect((await call(ali, "list_company_members")).content[0]?.text).toContain("403 Forbidden");
});
