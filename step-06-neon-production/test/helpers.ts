import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import type { ServerContext } from "@modelcontextprotocol/server";
import { inject } from "vitest";
import { COMPANY_CLAIM, getAuth, mcpResource } from "../src/auth.ts";
import type { Identity } from "../src/identity.ts";
import worker from "../src/index.ts";

declare module "vitest" {
	interface ProvidedContext {
		migrations: D1Migration[];
	}
}

export const applyMigrations = () => applyD1Migrations(env.AUTH_DB, inject("migrations"));

// A new user, without going through Google. They join the company given, or a new one.
export async function addMember(role: string, company?: string): Promise<Identity> {
	const userId = crypto.randomUUID();
	const companyId = company ?? crypto.randomUUID();
	const now = new Date().toISOString();
	await env.AUTH_DB.batch([
		env.AUTH_DB.prepare(
			`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, 'Test', ?, 1, ?, ?)`,
		).bind(userId, `${userId}@example.com`, now, now),
		env.AUTH_DB.prepare(
			`INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?, 'Test', ?, ?)`,
		).bind(companyId, companyId, now),
		env.AUTH_DB.prepare(
			`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`,
		).bind(crypto.randomUUID(), companyId, userId, role, now),
	]);
	return { userId, companyId, role: role as Identity["role"] };
}

// What protectMcp passes on, for tests that call an MCP handler directly.
export const authInfoFor = (identity: Identity) => ({
	token: "",
	clientId: "test-app",
	scopes: ["sales"],
	extra: { identity },
});

// The same identity, as a tool gets it. For tests that use forTenant directly.
export const ctxFor = (identity: Identity) =>
	({ http: { authInfo: authInfoFor(identity) } }) as unknown as Pick<ServerContext, "http">;
export const DEMO: Identity = { userId: "test", companyId: "demo", role: "member" };

// Signed with the server's real key. Change one claim to test that exactly that one is checked.
export async function makeToken(
	{ userId, companyId }: Pick<Identity, "userId" | "companyId">,
	changes: Record<string, unknown> = {},
): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const payload = {
		iss: `${env.BETTER_AUTH_URL}/api/auth`,
		aud: mcpResource(env),
		sub: userId,
		azp: "test-app",
		scope: "openid sales",
		iat: now,
		exp: now + 3600,
		[COMPANY_CLAIM]: companyId,
		...changes,
	};
	const { token } = await (await getAuth(env)).api.signJWT({ body: { payload } });
	return token;
}

// One request as the 2026-07-28 spec sends it: no handshake and no session, so the protocol
// version and client details travel with the request.
export function mcpRequest(
	method: string,
	params: { name?: string; uri?: string; arguments?: object; notifications?: object },
	{ id = 1, token }: { id?: number; token?: string } = {},
): Request {
	const target = params.name ?? params.uri;
	return new Request("http://localhost/mcp", {
		method: "POST",
		headers: {
			// A real HTTP request always has Host. One built inside a test doesn't,
			// and the handler refuses requests without it.
			host: "localhost",
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2026-07-28",
			"mcp-method": method,
			...(target && { "mcp-name": target }),
			...(token && { authorization: `Bearer ${token}` }),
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
}

let visitors = 0;

// A tiny browser: it keeps cookies and never follows a redirect by itself. Each one has its
// own address, because sign-ins are limited per address.
export function browser() {
	const cookies = new Map<string, string>();
	const address = `203.0.113.${++visitors}`;
	return async (
		location: string,
		form?: object,
		{ origin = "http://localhost", json = false }: { origin?: string; json?: boolean } = {},
	) => {
		const headers = new Headers({ accept: "text/html", "cf-connecting-ip": address });
		if (cookies.size) headers.set("cookie", [...cookies].map((pair) => pair.join("=")).join("; "));
		if (form) headers.set("origin", origin);
		if (json) headers.set("content-type", "application/json");
		const request = new Request(new URL(location, "http://localhost"), {
			method: form ? "POST" : "GET",
			headers,
			body: form && (json ? JSON.stringify(form) : new URLSearchParams(form as Record<string, string>)),
			redirect: "manual",
		});
		const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], env);
		for (const cookie of response.headers.getSetCookie()) {
			const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/) ?? [];
			if (!name) continue;
			if (!value || /max-age=0/i.test(cookie)) cookies.delete(name);
			else cookies.set(name, value);
		}
		return { response, location: response.headers.get("location") ?? "" };
	};
}
export type Browser = ReturnType<typeof browser>;
