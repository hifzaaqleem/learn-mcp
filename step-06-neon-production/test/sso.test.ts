import { env } from "cloudflare:workers";
import { decodeJwt, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { approvedOrigins } from "../src/sso.ts";
import { addMember, applyMigrations, type Browser, browser, makeToken, mcpRequest } from "./helpers.ts";

const ORIGIN = "http://localhost";
const IDP = "https://login.acme.example";
const APP = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const APP_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a-verifier-that-is-at-least-forty-three-characters-long";

const base64url = (text: string) =>
	btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let keys: CryptoKeyPair;
let strangerKeys: CryptoKeyPair;
// Who signs in next, at Google or at the company, and how the company's proof is made.
let person = { sub: "", email: "", name: "" };
let proof: { aud?: string; iss?: string; expires?: string; key?: CryptoKey } = {};

// Stands in for the internet: Claude's document, Google, and Acme's identity provider.
async function fakeInternet(input: RequestInfo | URL): Promise<Response> {
	const url = input instanceof Request ? input.url : String(input);
	if (url === APP) {
		return Response.json({
			client_id: APP,
			client_name: "Claude",
			redirect_uris: [APP_CALLBACK],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		});
	}
	if (url === "https://oauth2.googleapis.com/token") {
		const now = Math.floor(Date.now() / 1000);
		const claims = { iss: "https://accounts.google.com", aud: "test-google-client", iat: now, exp: now + 3600, email_verified: true, ...person };
		const id_token = `${base64url('{"alg":"RS256"}')}.${base64url(JSON.stringify(claims))}.x`;
		return Response.json({ access_token: "google", token_type: "Bearer", expires_in: 3600, id_token });
	}
	if (url === `${IDP}/.well-known/openid-configuration`) {
		return Response.json({
			issuer: IDP,
			authorization_endpoint: `${IDP}/authorize`,
			token_endpoint: `${IDP}/token`,
			jwks_uri: `${IDP}/keys`,
		});
	}
	if (url === `${IDP}/keys`) {
		return Response.json({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: "acme", alg: "RS256" }] });
	}
	if (url === `${IDP}/token`) {
		const id_token = await new SignJWT({ email: person.email, name: person.name })
			.setProtectedHeader({ alg: "RS256", kid: "acme" })
			.setSubject(person.sub)
			.setIssuer(proof.iss ?? IDP)
			.setAudience(proof.aud ?? "acme-client")
			.setIssuedAt()
			.setExpirationTime(proof.expires ?? "5m")
			.sign(proof.key ?? keys.privateKey);
		return Response.json({ access_token: "acme", token_type: "Bearer", expires_in: 300, id_token });
	}
	throw new Error(`Unexpected request to ${url}`);
}

beforeAll(async () => {
	await applyMigrations();
	keys = (await generateKeyPair("RS256", { extractable: true })) as CryptoKeyPair;
	strangerKeys = (await generateKeyPair("RS256")) as CryptoKeyPair;
});
beforeEach(async () => {
	vi.spyOn(globalThis, "fetch").mockImplementation(fakeInternet);
	proof = {};
	await env.AUTH_DB.batch([
		env.AUTH_DB.prepare("DELETE FROM rateLimit"),
		env.AUTH_DB.prepare("DELETE FROM ssoProvider"),
	]);
});
afterEach(() => vi.restoreAllMocks());

async function authorizeUrl(): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
	return `/api/auth/oauth2/authorize?${new URLSearchParams({
		client_id: APP,
		redirect_uri: APP_CALLBACK,
		response_type: "code",
		scope: "openid email offline_access sales",
		state: "app-state",
		code_challenge: base64url(String.fromCharCode(...new Uint8Array(digest))),
		code_challenge_method: "S256",
		resource: `${ORIGIN}/mcp`,
	})}`;
}

const stateOf = (location: string) => new URL(location).searchParams.get("state") ?? "";

async function googleSignIn(visit: Browser, email: string, start: string) {
	person = { sub: `google-${email}`, email, name: email.split("@")[0] ?? "" };
	const { location } = await visit(start, {});
	return visit(`/api/auth/callback/google?${new URLSearchParams({ code: "x", state: stateOf(location) })}`);
}

// An admin signs in on the setup page and saves the provider. Returns the new provider's row.
async function setUp(email: string, domain = "acme.example") {
	const visit = browser();
	expect((await googleSignIn(visit, email, "/company-sso")).location).toContain("/company-sso");
	const saved = await visit("/company-sso", {
		action: "register",
		domain,
		issuer: IDP,
		clientId: "acme-client",
		clientSecret: "acme-secret",
	});
	expect(saved.response.status, await saved.response.clone().text()).toBe(303);
	const provider = await env.AUTH_DB.prepare(
		"SELECT providerId, organizationId, oidcConfig FROM ssoProvider WHERE domain = ? ORDER BY rowid DESC",
	)
		.bind(domain)
		.first<{ providerId: string; organizationId: string; oidcConfig: string }>();
	if (!provider) throw new Error("The provider wasn't saved.");
	return { visit, ...provider };
}

// What the DNS check does once it finds the record.
const proveDomain = (providerId: string) =>
	env.AUTH_DB.prepare("UPDATE ssoProvider SET domainVerified = 1 WHERE providerId = ?").bind(providerId).run();

// A member of staff connects Claude and signs in with their company account.
async function staffSignIn(visit: Browser, email: string, workEmail = email) {
	const start = await visit(await authorizeUrl());
	const toCompany = await visit(start.location, { action: "company", email: workEmail });
	if (!toCompany.location.startsWith(IDP)) return toCompany;
	person = { sub: `acme-${email}`, email, name: email.split("@")[0] ?? "" };
	const callback = new URL(toCompany.location).searchParams.get("redirect_uri") ?? "";
	return visit(`${callback}?${new URLSearchParams({ code: "x", state: stateOf(toCompany.location) })}`);
}

const membershipsOf = async (email: string) =>
	(
		await env.AUTH_DB.prepare(
			"SELECT m.organizationId AS company, m.role, m.userId FROM member m JOIN user u ON u.id = m.userId WHERE u.email = ?",
		)
			.bind(email)
			.all<{ company: string; role: string; userId: string }>()
	).results;

const userExists = async (email: string) =>
	(await env.AUTH_DB.prepare("SELECT id FROM user WHERE email = ?").bind(email).first()) !== null;

const callMcp = (token: string, name: string) =>
	worker.fetch(
		mcpRequest("tools/call", { name, arguments: {} }, { token }) as Parameters<typeof worker.fetch>[0],
		env,
	);

const post = (visit: Browser, path: string, body: object) => visit(`/api/auth${path}`, body, { json: true });

it("lets staff sign in with their company account, as members of that company only", async () => {
	const { providerId, organizationId } = await setUp("owner1@example.com");
	await proveDomain(providerId);

	const visit = browser();
	const consent = await staffSignIn(visit, "zara@acme.example");
	expect(consent.location).toContain("/consent?");
	expect(await membershipsOf("zara@acme.example")).toMatchObject([{ company: organizationId, role: "member" }]);

	// From here it is the same connector sign-in as with Google: approval, then our own token.
	const allowed = await visit(consent.location, { action: "allow" });
	const response = await worker.fetch(
		new Request(`${ORIGIN}/api/auth/oauth2/token`, {
			method: "POST",
			body: new URLSearchParams({
				client_id: APP,
				resource: `${ORIGIN}/mcp`,
				grant_type: "authorization_code",
				code: new URL(allowed.location).searchParams.get("code") ?? "",
				redirect_uri: APP_CALLBACK,
				code_verifier: VERIFIER,
			}),
		}) as Parameters<typeof worker.fetch>[0],
		env,
	);
	const { access_token } = (await response.json()) as { access_token: string };
	expect(decodeJwt(access_token)).toMatchObject({ iss: `${ORIGIN}/api/auth`, org_id: organizationId });

	// Our rules still decide: a member can use the sales tools, but not the admin tool. There is
	// no Neon in these tests, so getting as far as the database shows that they were let in.
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	expect(await (await callMcp(access_token, "describe_schema")).text()).toContain(
		"Could not read the sales database",
	);
	log.mockRestore();
	expect(await (await callMcp(access_token, "list_company_members")).text()).toContain("403");
});

it("keeps someone out after an admin removes them, even if they sign in again", async () => {
	const { providerId, organizationId } = await setUp("owner2@example.com");
	await proveDomain(providerId);
	await staffSignIn(browser(), "yusuf@acme.example");
	const [yusuf] = await membershipsOf("yusuf@acme.example");
	const token = await makeToken({ userId: yusuf?.userId ?? "", companyId: organizationId });
	expect((await callMcp(token, "list_company_members")).status).toBe(200);

	await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(yusuf?.userId).run();
	expect((await callMcp(token, "list_company_members")).status).toBe(403);
	await staffSignIn(browser(), "yusuf@acme.example");
	const companies = (await membershipsOf("yusuf@acme.example")).map(({ company }) => company);
	expect(companies).not.toContain(organizationId);
});

it("does nothing until the domain is proven, and never shows the client secret", async () => {
	const { visit, providerId } = await setUp("owner3@example.com");
	const html = await (await visit("/company-sso")).response.text();
	expect(html).toContain("Not on yet");
	expect(html).toContain(`_better-auth-token-${providerId}.acme.example`);
	expect(html).toContain(`${ORIGIN}/api/auth/sso/callback/${providerId}`);
	expect(html).not.toContain("acme-secret");

	expect((await staffSignIn(browser(), "early@acme.example")).response.status).toBe(400);
	// Not through the plugin's own address either.
	const direct = await post(browser(), "/sign-in/sso", { providerId, callbackURL: "/sign-in" });
	expect(direct.response.status).toBe(401);
});

it("isn't blocked by a stranger who claimed the same domain first", async () => {
	await setUp("squatter@example.com");
	const real = await setUp("owner4@example.com");
	await proveDomain(real.providerId);
	await staffSignIn(browser(), "wali@acme.example");
	expect(await membershipsOf("wali@acme.example")).toMatchObject([{ company: real.organizationId }]);
});

it("doesn't let a company's provider sign in people from outside its domain", async () => {
	const { providerId } = await setUp("owner5@example.com");
	await proveDomain(providerId);
	const outside = await staffSignIn(browser(), "victim@gmail.example", "anyone@acme.example");
	expect(outside.location).toContain("error=WRONG_EMAIL_DOMAIN");
	expect(await userExists("victim@gmail.example")).toBe(false);

	// Nor take over an account that already exists.
	const victim = await addMember("admin");
	const taken = await staffSignIn(browser(), `${victim.userId}@example.com`, "anyone@acme.example");
	expect(taken.location).toContain("error=account+not+linked");
	expect(await membershipsOf(`${victim.userId}@example.com`)).toHaveLength(1);
});

it.each([
	["made for another app", () => ({ aud: "someone-else" })],
	["from another issuer", () => ({ iss: "https://evil.example" })],
	["that has expired", () => ({ expires: "-10m" })],
	["signed with a stranger's key", () => ({ key: strangerKeys.privateKey })],
])("refuses a proof from the company %s", async (name, change) => {
	const { providerId } = await setUp(`owner-${name.length}@example.com`);
	await proveDomain(providerId);
	proof = change();
	const email = `proof-${name.length}@acme.example`;
	const refused = await staffSignIn(browser(), email);
	expect(refused.location).toContain("error=invalid_provider&error_description=token_not_verified");
	expect(await userExists(email)).toBe(false);
});

it("links someone who used Google before, and asks which company they mean", async () => {
	await googleSignIn(browser(), "both@acme.example", "/company-sso");
	const { providerId, organizationId } = await setUp("owner6@example.com");
	await proveDomain(providerId);
	const next = await staffSignIn(browser(), "both@acme.example");
	expect(next.location).toContain("/select-company?");
	const companies = (await membershipsOf("both@acme.example")).map(({ company }) => company);
	expect(companies).toHaveLength(2);
	expect(companies).toContain(organizationId);
});

it("doesn't add someone to the company because of their email alone", async () => {
	const { providerId, organizationId } = await setUp("owner7@example.com");
	await proveDomain(providerId);
	await googleSignIn(browser(), "google-only@acme.example", "/company-sso");
	const companies = (await membershipsOf("google-only@acme.example")).map(({ company }) => company);
	expect(companies).not.toContain(organizationId);
});

it("lets only the company's own admin set it up or change it", async () => {
	const owner = await setUp("owner8@example.com");
	const other = browser();
	await googleSignIn(other, "other8@example.com", "/company-sso");
	const { providerId, organizationId } = owner;
	for (const path of ["/sso/delete-provider", "/sso/verify-domain", "/sso/request-domain-verification"]) {
		expect((await post(other, path, { providerId })).response.status).toBe(403);
	}
	const body = { providerId: "sso-other", issuer: IDP, domain: "acme.example", oidcConfig: { clientId: "a", clientSecret: "b" } };
	expect((await post(other, "/sso/register", { ...body, organizationId })).response.ok).toBe(false);

	// The owner is an admin no longer.
	await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ?").bind(organizationId).run();
	expect((await owner.visit("/company-sso")).response.status).toBe(403);
	expect((await post(owner.visit, "/sso/register", { ...body, organizationId })).response.status).toBe(403);
	expect((await post(browser(), "/sso/register", { ...body, organizationId })).response.status).toBe(401);
});

it("refuses settings that would skip our checks", async () => {
	const { visit, organizationId } = await setUp("owner9@example.com");
	const good = {
		providerId: "sso-second",
		organizationId,
		issuer: IDP,
		domain: "second.example",
		oidcConfig: { clientId: "a", clientSecret: "b" },
	};
	const bad: object[] = [
		{ ...good, organizationId: undefined },
		{ ...good, domain: "second.example,acme.example" },
		{ ...good, issuer: "https://evil.example" },
		{ ...good, issuer: "http://login.acme.example" },
		{ ...good, overrideUserInfo: true },
		{ ...good, samlConfig: {} },
		{ ...good, oidcConfig: { ...good.oidcConfig, skipDiscovery: true } },
		{ ...good, oidcConfig: { ...good.oidcConfig, pkce: false } },
	];
	for (const body of bad) {
		expect((await post(visit, "/sso/register", body)).response.status, JSON.stringify(body)).toBe(400);
	}
	expect(vi.mocked(fetch).mock.calls.flat().join()).not.toContain("evil.example");
	expect((await post(visit, "/sso/update-provider", { providerId: "x" })).response.status).toBe(404);
	expect((await post(visit, "/sso/register", good)).response.status).toBe(200);
});

it("refuses the setup form when another site sends it", async () => {
	const { visit } = await setUp("owner10@example.com");
	const sent = await visit("/company-sso", { action: "remove" }, { origin: "https://evil.example" });
	expect(sent.response.status).toBe(403);
	expect((await visit("/company-sso", { action: "remove" })).response.status).toBe(303);
	expect(await (await visit("/company-sso")).response.text()).toContain("Client secret");
});

it("trusts the approved providers on the SSO addresses only", () => {
	const at = (path: string) => approvedOrigins("https://a.example, https://b.example", new Request(ORIGIN + path));
	expect(at("/api/auth/sso/callback/x")).toEqual(["https://a.example", "https://b.example"]);
	expect(at("/api/auth/oauth2/consent")).toEqual([]);
	expect(approvedOrigins("", new Request(`${ORIGIN}/api/auth/sso/register`))).toEqual([]);
});
