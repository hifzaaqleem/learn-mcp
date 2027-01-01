import { env, exports } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { getAuth } from "../src/auth.ts";
import { getIdentity, type Identity, protectMcp } from "../src/identity.ts";
import { addMember, applyMigrations, makeToken, mcpRequest } from "./helpers.ts";

const METADATA = "http://localhost/.well-known/oauth-protected-resource/mcp";

let ali: Identity;

beforeAll(applyMigrations);
beforeEach(async () => {
	ali = await addMember("admin");
});

const listTools = (token?: string) =>
	exports.default.fetch(mcpRequest("tools/list", {}, { token }));

// A server whose only tool says who it thinks is calling. Its input asks for a user and a
// company too, as an attacker might, to show that they are ignored.
const probe = createMcpHandler(() => {
	const server = new McpServer({ name: "probe", version: "1.0.0" });
	server.registerTool(
		"whoami",
		{ inputSchema: z.object({ userId: z.string(), companyId: z.string() }).partial() },
		(_, ctx) => ({ content: [{ type: "text", text: JSON.stringify(getIdentity(ctx)) }] }),
	);
	return server;
});

async function whoami(token: string, args: object = {}) {
	const serve = protectMcp(await getAuth(env), env, (request, authInfo) =>
		probe.fetch(request, { authInfo }),
	);
	const response = await serve(mcpRequest("tools/call", { name: "whoami", arguments: args }, { token }));
	if (!response.ok) return { status: response.status };
	const { result } = (await response.json()) as { result: { content: { text: string }[] } };
	return JSON.parse(result.content[0]?.text ?? "");
}

const setRole = (role: string) =>
	env.AUTH_DB.prepare("UPDATE member SET role = ? WHERE userId = ?").bind(role, ali.userId).run();

it("answers 401 without a token, and says where to find the sign-in details", async () => {
	const response = await listTools();
	expect(response.status).toBe(401);
	const challenge = response.headers.get("www-authenticate") ?? "";
	expect(challenge).toMatch(/^Bearer /);
	expect(challenge).toContain(`resource_metadata="${METADATA}"`);
	expect(challenge).toContain('scope="sales"');

	// The link really leads to the document.
	const metadata = await (await exports.default.fetch(METADATA)).json();
	expect(metadata).toMatchObject({ authorization_servers: ["http://localhost/api/auth"] });
});

it("lets a member with a valid token in", async () => {
	expect((await listTools(await makeToken(ali))).status).toBe(200);
});

it.each([
	["expired", { exp: Math.floor(Date.now() / 1000) - 3600 }],
	["made for another server", { aud: "https://other.example/mcp" }],
	["from another issuer", { iss: "https://other.example" }],
])("answers 401 to a token that is %s", async (_, changes) => {
	const response = await listTools(await makeToken(ali, changes));
	expect(response.status).toBe(401);
	expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
});

it("answers 401 to a token that was changed, or isn't one", async () => {
	const [head, , signature] = (await makeToken(ali)).split(".");
	const [, otherClaims] = (await makeToken(await addMember("admin"))).split(".");
	expect((await listTools(`${head}.${otherClaims}.${signature}`)).status).toBe(401);
	expect((await listTools("nonsense")).status).toBe(401);
});

it("answers 403 and names the missing scope when the token doesn't cover sales", async () => {
	const response = await listTools(await makeToken(ali, { scope: "openid" }));
	expect(response.status).toBe(403);
	const challenge = response.headers.get("www-authenticate");
	expect(challenge).toContain('error="insufficient_scope"');
	expect(challenge).toContain('scope="sales"');
});

it("gives tools the user, company and role, whatever the arguments say", async () => {
	const stranger = await addMember("admin");
	const token = await makeToken(ali);
	expect(await whoami(token)).toEqual(ali);
	expect(
		await whoami(token, { userId: stranger.userId, companyId: stranger.companyId }),
	).toEqual(ali);
});

it("uses a new role, and a removal, on the next call with the same token", async () => {
	const token = await makeToken(ali);
	expect((await whoami(token)).role).toBe("admin");
	await setRole("member");
	expect((await whoami(token)).role).toBe("member");

	await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(ali.userId).run();
	const response = await listTools(token);
	expect(response.status).toBe(403);
	expect(await response.text()).toContain("not a member");
});

it("refuses a company the user isn't in, no company, and a role we don't know", async () => {
	const stranger = await addMember("admin");
	const wrong = await makeToken({ userId: ali.userId, companyId: stranger.companyId });
	expect((await listTools(wrong)).status).toBe(403);
	expect((await listTools(await makeToken(ali, { org_id: undefined }))).status).toBe(403);
	await setRole("owner");
	expect((await listTools(await makeToken(ali))).status).toBe(403);
});

it("throws rather than guess when a request has no identity", () => {
	expect(() => getIdentity({})).toThrow("no verified identity");
});

const encode = (value: object) =>
	btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

it.each(["none", "HS256"])("answers 401 to a token that says it was signed with %s", async (alg) => {
	const [head = "", claims] = (await makeToken(ali)).split(".");
	const { kid } = JSON.parse(atob(head.replace(/-/g, "+").replace(/_/g, "/")));
	expect((await listTools(`${encode({ alg, kid })}.${claims}.`)).status).toBe(401);
	expect((await listTools(`${encode({ alg, kid })}.${claims}.AAAA`)).status).toBe(401);
});

it("answers 401 to a token signed with a key we don't have", async () => {
	const [, claims, signature] = (await makeToken(ali)).split(".");
	const head = encode({ alg: "EdDSA", kid: "unknown" });
	expect((await listTools(`${head}.${claims}.${signature}`)).status).toBe(401);
});

it("doesn't accept a token in the address, where it would end up in logs", async () => {
	const request = mcpRequest("tools/list", {});
	const url = `${request.url}?access_token=${await makeToken(ali)}`;
	expect((await exports.default.fetch(new Request(url, request))).status).toBe(401);
});

it("lets no other website read an answer from /mcp, even with a valid token", async () => {
	const token = await makeToken(ali);
	const request = mcpRequest("tools/list", {}, { token });
	request.headers.set("origin", "https://evil.example");
	const refused = await exports.default.fetch(request);
	expect(refused.status).toBe(403);
	expect(refused.headers.get("access-control-allow-origin")).toBeNull();

	const allowed = await listTools(token);
	expect(allowed.status).toBe(200);
	expect(allowed.headers.get("access-control-allow-origin")).toBeNull();
});

it.each(["https://localhost", "http://preview.example"])(
	"answers only at its own address, not at %s",
	async (origin) => {
		const token = await makeToken(ali);
		for (const path of ["/mcp", "/api/auth/get-session", "/sign-in"]) {
			const request = mcpRequest("tools/list", {}, { token });
			const response = await exports.default.fetch(new Request(origin + path, request));
			expect(response.status).toBe(421);
		}
	},
);
