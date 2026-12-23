import { env } from "cloudflare:workers";
import { decodeJwt } from "jose";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { fetchClientMetadata, isTrustedClientUrl } from "../src/client-metadata.ts";
import worker from "../src/index.ts";
import { applyMigrations, mcpRequest } from "./helpers.ts";

const ORIGIN = "http://localhost";
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const CLAUDE_DOCUMENT = {
	client_id: CLAUDE,
	client_name: "Claude",
	client_uri: "https://claude.ai",
	redirect_uris: [CLAUDE_CALLBACK],
	grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
	response_types: ["code"],
	token_endpoint_auth_method: "none",
};
const CHATGPT = "https://chatgpt.com/oauth/client.json";
const CHATGPT_CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
const CHATGPT_DOCUMENT = {
	client_id: CHATGPT,
	client_name: "ChatGPT",
	client_uri: "https://chatgpt.com/",
	redirect_uris: [CHATGPT_CALLBACK],
	grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
	response_types: ["code"],
	token_endpoint_auth_method: "private_key_jwt",
	token_endpoint_auth_signing_alg: "RS256",
	jwks_uri: "https://chatgpt.com/oauth/jwks.json",
};

// Whoever "signs in with Google" next.
let person = { sub: "", email: "", name: "" };

const base64url = (value: string | ArrayBuffer) =>
	btoa(typeof value === "string" ? value : String.fromCharCode(...new Uint8Array(value)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

// Stands in for the internet. Anything we didn't expect fails the test.
async function fakeInternet(input: RequestInfo | URL): Promise<Response> {
	const url = input instanceof Request ? input.url : String(input);
	if (url === CLAUDE) return Response.json(CLAUDE_DOCUMENT);
	if (url === CHATGPT) return Response.json(CHATGPT_DOCUMENT);
	if (url === "https://oauth2.googleapis.com/token") {
		const now = Math.floor(Date.now() / 1000);
		const claims = {
			iss: "https://accounts.google.com",
			aud: "test-google-client",
			iat: now,
			exp: now + 3600,
			email_verified: true,
			...person,
		};
		const id_token = `${base64url('{"alg":"RS256"}')}.${base64url(JSON.stringify(claims))}.x`;
		return Response.json({ access_token: "google", token_type: "Bearer", expires_in: 3600, id_token });
	}
	throw new Error(`Unexpected request to ${url}`);
}

beforeAll(applyMigrations);
beforeEach(async () => {
	vi.spyOn(globalThis, "fetch").mockImplementation(fakeInternet);
	await env.AUTH_DB.prepare("DELETE FROM rateLimit").run();
});
afterEach(() => vi.restoreAllMocks());

let visitors = 0;

// A tiny browser: it keeps cookies and never follows a redirect by itself. Each one has its
// own address, because sign-ins are limited per address.
function browser() {
	const cookies = new Map<string, string>();
	const address = `203.0.113.${++visitors}`;
	return async (location: string, form?: Record<string, string>, origin = ORIGIN) => {
		const headers = new Headers({ accept: "text/html", "cf-connecting-ip": address });
		if (cookies.size) headers.set("cookie", [...cookies].map((pair) => pair.join("=")).join("; "));
		if (form) headers.set("origin", origin);
		const request = new Request(new URL(location, ORIGIN), {
			method: form ? "POST" : "GET",
			headers,
			body: form && new URLSearchParams(form),
			redirect: "manual",
		});
		const response = await worker.fetch(
			request as Parameters<typeof worker.fetch>[0],
			env,
		);
		for (const cookie of response.headers.getSetCookie()) {
			const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/) ?? [];
			if (!name) continue;
			if (!value || /max-age=0/i.test(cookie)) cookies.delete(name);
			else cookies.set(name, value);
		}
		return { response, location: response.headers.get("location") ?? "" };
	};
}
type Browser = ReturnType<typeof browser>;

const VERIFIER = "a-verifier-that-is-at-least-forty-three-characters-long";

async function authorizeUrl(extra: Record<string, string> = {}): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
	return `/api/auth/oauth2/authorize?${new URLSearchParams({
		client_id: CLAUDE,
		redirect_uri: CLAUDE_CALLBACK,
		response_type: "code",
		scope: "openid email offline_access notes",
		state: "app-state",
		code_challenge: base64url(digest),
		code_challenge_method: "S256",
		resource: `${ORIGIN}/mcp`,
		...extra,
	})}`;
}

// Goes as far as the page after Google, which is consent or the choice of company.
async function signIn(visit: Browser, who: string, extra?: Record<string, string>) {
	person = { sub: `google-${who}`, email: `${who}@example.com`, name: who };
	const start = await visit(await authorizeUrl(extra));
	expect(start.location).toContain("/sign-in?");
	const toGoogle = await visit(start.location, {});
	expect(toGoogle.location).toContain("https://accounts.google.com/");
	const state = new URL(toGoogle.location).searchParams.get("state") ?? "";
	return visit(`/api/auth/callback/google?${new URLSearchParams({ code: "google-code", state })}`);
}

function requestToken(fields: Record<string, string>): Promise<Response> {
	return Promise.resolve(
		worker.fetch(
			new Request(`${ORIGIN}/api/auth/oauth2/token`, {
				method: "POST",
				body: new URLSearchParams({ client_id: CLAUDE, resource: `${ORIGIN}/mcp`, ...fields }),
			}) as Parameters<typeof worker.fetch>[0],
			env,
		),
	);
}

const exchangeCode = (callback: string, extra: Record<string, string> = {}) =>
	requestToken({
		grant_type: "authorization_code",
		code: new URL(callback).searchParams.get("code") ?? "",
		redirect_uri: CLAUDE_CALLBACK,
		code_verifier: VERIFIER,
		...extra,
	});

const membersOf = async (email: string) =>
	(
		await env.AUTH_DB.prepare(
			`SELECT m.organizationId AS company, m.role, m.userId FROM member m
			 JOIN user u ON u.id = m.userId WHERE u.email = ?`,
		)
			.bind(email)
			.all<{ company: string; role: string; userId: string }>()
	).results;

it("publishes where to sign in and which apps it accepts", async () => {
	const visit = browser();
	const resource = await (await visit("/.well-known/oauth-protected-resource/mcp")).response.json();
	expect(resource).toMatchObject({
		resource: `${ORIGIN}/mcp`,
		authorization_servers: [`${ORIGIN}/api/auth`],
		scopes_supported: ["notes"],
	});

	const server = await (
		await visit("/.well-known/oauth-authorization-server/api/auth")
	).response.json();
	expect(server).toMatchObject({
		issuer: `${ORIGIN}/api/auth`,
		client_id_metadata_document_supported: true,
		registration_endpoint: `${ORIGIN}/api/auth/oauth2/register`,
		code_challenge_methods_supported: ["S256"],
		authorization_response_iss_parameter_supported: true,
		grant_types_supported: ["authorization_code", "refresh_token"],
	});
});

it("signs a new user in, gives them a company as admin, and puts it in the token", async () => {
	const visit = browser();
	const consent = await signIn(visit, "ali");
	expect(consent.location).toContain("/consent?");

	const html = await (await visit(consent.location)).response.text();
	for (const text of ["Claude", "claude.ai", "ali (personal)", "ali@example.com"]) {
		expect(html).toContain(text);
	}

	const allowed = await visit(consent.location, { action: "allow" });
	expect(allowed.location).toContain(`${CLAUDE_CALLBACK}?`);
	expect(new URL(allowed.location).searchParams.get("state")).toBe("app-state");

	const response = await exchangeCode(allowed.location);
	expect(response.status, await response.clone().text()).toBe(200);
	const tokens = (await response.json()) as {
		access_token: string;
		refresh_token: string;
		id_token: string;
	};
	const [member] = await membersOf("ali@example.com");
	expect(member?.role).toBe("admin");
	const claims = decodeJwt(tokens.access_token);
	expect(claims).toMatchObject({
		iss: `${ORIGIN}/api/auth`,
		sub: member?.userId,
		org_id: member?.company,
	});
	expect([claims.aud].flat()).toContain(`${ORIGIN}/mcp`);

	// The token opens /mcp.
	const tools = await worker.fetch(
		mcpRequest("tools/list", {}, { token: tokens.access_token }) as Parameters<
			typeof worker.fetch
		>[0],
		env,
	);
	expect(tools.status).toBe(200);

	// The ID token is signed with the same key, but it's for the app to read, not for /mcp.
	const withIdToken = await worker.fetch(
		mcpRequest("tools/list", {}, { token: tokens.id_token }) as Parameters<typeof worker.fetch>[0],
		env,
	);
	expect(withIdToken.status).toBe(401);

	// The company stays the same when the app renews its token.
	const renewed = await requestToken({
		grant_type: "refresh_token",
		refresh_token: tokens.refresh_token,
	});
	const { access_token } = (await renewed.json()) as { access_token: string };
	expect(decodeJwt(access_token).org_id).toBe(member?.company);

	// A code works once.
	expect((await exchangeCode(allowed.location)).ok).toBe(false);
});

it("makes only one company, however often the user signs in", async () => {
	await signIn(browser(), "sara");
	await signIn(browser(), "sara");
	expect(await membersOf("sara@example.com")).toHaveLength(1);
});

it("asks which company when there are two, and refuses one the user isn't in", async () => {
	await signIn(browser(), "boss");
	await signIn(browser(), "stranger");
	await signIn(browser(), "worker");
	const [boss] = await membersOf("boss@example.com");
	const [stranger] = await membersOf("stranger@example.com");
	const [me] = await membersOf("worker@example.com");
	await env.AUTH_DB.prepare("INSERT INTO member VALUES (?, ?, ?, 'member', ?)")
		.bind("extra", boss?.company, me?.userId, new Date().toISOString())
		.run();

	const visit = browser();
	const choose = await signIn(visit, "worker");
	expect(choose.location).toContain("/select-company?");
	const html = await (await visit(choose.location)).response.text();
	expect(html).toContain("boss (personal)");
	expect(html).not.toContain("stranger (personal)");

	const wrong = await visit(choose.location, { company: stranger?.company ?? "" });
	expect(wrong.response.status).toBe(403);

	const consent = await visit(choose.location, { company: boss?.company ?? "" });
	expect(consent.location).toContain("/consent?");
	const allowed = await visit(consent.location, { action: "allow" });
	const tokens = (await (await exchangeCode(allowed.location)).json()) as { access_token: string };
	expect(decodeJwt(tokens.access_token).org_id).toBe(boss?.company);
});

it("sends the user back with an error when they don't allow it", async () => {
	const visit = browser();
	const consent = await signIn(visit, "nadia");
	const denied = await visit(consent.location, { action: "deny" });
	const answer = new URL(denied.location).searchParams;
	expect(answer.get("error")).toBe("access_denied");
	expect(answer.get("code")).toBeNull();
});

it("lets the user switch to a different account", async () => {
	const visit = browser();
	const consent = await signIn(visit, "first");
	const switched = await visit(consent.location, { action: "switch" });
	expect(switched.location).toContain("/sign-in?");
	expect((await visit(consent.location)).response.status).toBe(401);
});

it("refuses a changed link and a form sent from another site", async () => {
	const visit = browser();
	const consent = await signIn(visit, "omar");
	const changed = consent.location.replace("app-state", "other-state");
	expect(changed).not.toBe(consent.location);
	expect((await visit(changed)).response.status).toBe(400);
	expect((await visit("/consent")).response.status).toBe(400);

	const forged = await visit(consent.location, { action: "allow" }, "https://evil.example");
	expect(forged.response.status).toBe(403);
	expect(forged.location).toBe("");
});

it("accepts ChatGPT's metadata document", async () => {
	const consent = await signIn(browser(), "chat", {
		client_id: CHATGPT,
		redirect_uri: CHATGPT_CALLBACK,
	});
	expect(consent.location).toContain("/consent?");
});

it.each([
	["an app on a host we don't trust", { client_id: "https://evil.example/client.json" }],
	["an address the app didn't list", { redirect_uri: "https://evil.example/callback" }],
])("refuses %s", async (_, extra) => {
	const { location } = await browser()(await authorizeUrl(extra));
	expect(location).not.toContain("/sign-in");
	expect(location).not.toMatch(/^https:\/\/evil\.example/);
	expect(vi.mocked(fetch).mock.calls.flat().join()).not.toContain("evil.example");
});

async function register(redirectUri: string): Promise<Response> {
	return worker.fetch(
		new Request(`${ORIGIN}/api/auth/oauth2/register`, {
			method: "POST",
			headers: { "content-type": "application/json", "cf-connecting-ip": `198.51.100.${++visitors}` },
			body: JSON.stringify({
				client_name: "<b>Old app</b>",
				redirect_uris: [redirectUri],
				token_endpoint_auth_method: "none",
			}),
		}) as Parameters<typeof worker.fetch>[0],
		env,
	);
}

it.each([
	"javascript:alert(1)",
	"data:text/html,hi",
	"http://evil.example/callback",
	"https://claude.ai@evil.example/callback",
	"https://evil.example/callback#part",
])("doesn't let an app register the address %s", async (redirectUri) => {
	expect((await register(redirectUri)).status).toBe(400);
});

it("asks for approval on every connection, even after a yes, and even when told not to ask", async () => {
	const { client_id } = (await (await register("http://127.0.0.1:8123/callback")).json()) as {
		client_id: string;
	};
	const app = { client_id, redirect_uri: "http://127.0.0.1:8123/callback" };
	const visit = browser();
	const consent = await signIn(visit, "again", app);
	const allowed = await visit(consent.location, { action: "allow" });
	expect(allowed.location).toContain("code=");

	const variants: Record<string, string>[] = [{}, { prompt: "none" }, { prompt: "login consent" }];
	for (const extra of variants) {
		const next = await visit(await authorizeUrl({ ...app, ...extra }));
		expect(next.location).toMatch(/^\/(consent|sign-in)\?/);
		expect(next.location).not.toContain("code=");
	}
	const [path = "", fields] = (await authorizeUrl(app)).split("?");
	const asForm = await visit(path, Object.fromEntries(new URLSearchParams(fields)));
	expect(asForm.location).toContain("/consent?");
});

it("lets an older app register itself, and warns the user that its name isn't verified", async () => {
	const response = await register("http://127.0.0.1:8123/callback");
	expect(response.ok, await response.clone().text()).toBe(true);
	const { client_id } = (await response.json()) as { client_id: string };

	const visit = browser();
	const consent = await signIn(visit, "retro", {
		client_id,
		redirect_uri: "http://127.0.0.1:8123/callback",
	});
	const html = await (await visit(consent.location)).response.text();
	expect(html).toContain("not verified");
	expect(html).toContain("127.0.0.1:8123");
	expect(html).not.toContain("<b>Old app</b>");
});

it("limits how often one address can start signing in", async () => {
	const visit = browser();
	const { location } = await visit(await authorizeUrl());
	const statuses: number[] = [];
	for (let i = 0; i < 4; i++) statuses.push((await visit(location, {})).response.status);
	expect(statuses).toEqual([303, 303, 303, 400]);
});

it("doesn't hand out session tokens signed with the access-token key", async () => {
	const visit = browser();
	await signIn(visit, "tariq");
	expect((await visit("/api/auth/token")).response.status).toBe(404);
	const session = await visit("/api/auth/get-session");
	expect(session.response.headers.has("set-auth-jwt")).toBe(false);
});

it.each([
	["https://claude.ai/x", true],
	["https://chatgpt.com/oauth/jwks.json", true],
	["http://claude.ai/x", false],
	["https://claude.ai:8443/x", false],
	["https://claude.ai.evil.example/x", false],
	["https://claude.ai@evil.example/x", false],
	["https://127.0.0.1/x", false],
	["not a url", false],
])("trusts %s: %s", (url, trusted) => {
	expect(isTrustedClientUrl(url)).toBe(trusted);
});

it.each([301, 302, 303, 307, 308])("refuses a %i redirect from a metadata host", async (status) => {
	vi.mocked(fetch).mockResolvedValue(
		new Response(null, { status, headers: { location: "https://evil.example" } }),
	);
	await expect(fetchClientMetadata(CLAUDE)).rejects.toThrow("must not redirect");
});

it("lets 304 Not Modified through", async () => {
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 304 }));
	expect((await fetchClientMetadata(CLAUDE)).status).toBe(304);
});

// The same rules again, this time through the whole sign-in and Better Auth's own cache.
it.each([301, 302, 303, 307, 308])("stops a sign-in when a metadata page answers %i", async (status) => {
	const client_id = `https://claude.ai/moved-${status}`;
	vi.mocked(fetch).mockImplementation(
		async () => new Response(null, { status, headers: { location: "https://evil.example/x" } }),
	);
	const { response, location } = await browser()(await authorizeUrl({ client_id }));
	expect(response.status).toBe(400);
	expect(location).toBe("");
	// One call, to the page itself: the new address was never contacted.
	expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([client_id]);
});

it("keeps using its copy of a metadata page after 304 Not Modified", async () => {
	const client_id = "https://claude.ai/with-etag";
	const seen: (string | null)[] = [];
	vi.mocked(fetch).mockImplementation(async (_, init) => {
		const etag = new Headers(init?.headers).get("if-none-match");
		seen.push(etag);
		const headers = { etag: '"v1"', "cache-control": "no-cache" };
		return etag
			? new Response(null, { status: 304, headers })
			: Response.json({ ...CLAUDE_DOCUMENT, client_id }, { headers });
	});
	for (let i = 0; i < 2; i++) {
		expect((await browser()(await authorizeUrl({ client_id }))).location).toContain("/sign-in?");
	}
	expect(seen).toEqual([null, '"v1"']);
});
