import type { SSOOptions } from "@better-auth/sso";
import { APIError } from "better-auth/api";
import { z } from "zod";

// Single sign-on: a company's staff sign in with the account their company gives them. The
// company's identity provider (such as Okta or Microsoft Entra ID) proves who they are. What
// they may do here is still decided by our own member table.

export const ssoOptions = {
	providersLimit: 3,
	// A provider can't sign anyone in until its company proves, with a DNS record, that it owns
	// the email domain. Otherwise anyone could claim another company's staff.
	domainVerification: { enabled: true },
	// We add people ourselves, in joinCompany. The plugin would add them again at every sign-in,
	// so an admin could never really remove someone.
	organizationProvisioning: { disabled: true },
} satisfies SSOOptions;

// The only way a provider can be set up. Anything else the plugin accepts (SAML, addresses
// typed in by hand, copying a changed email over an account) is refused, not ignored.
const registrationSchema = z.strictObject({
	providerId: z.string().regex(/^[a-z0-9-]{3,40}$/, "Use 3 to 40 lowercase letters, digits or dashes."),
	issuer: z.url({ protocol: /^https$/, error: "The issuer must be an https address." }),
	domain: z
		.string()
		.max(253)
		.regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, "Enter one email domain, such as example.com."),
	organizationId: z.string().min(1),
	oidcConfig: z.strictObject({
		clientId: z.string().min(1).max(500),
		clientSecret: z.string().min(1).max(2000),
	}),
});

export function checkRegistration(body: unknown) {
	const { data, error } = registrationSchema.safeParse(body);
	if (!data) throw new APIError("BAD_REQUEST", { message: error.issues[0]?.message });
	// The plugin also asks for offline_access by default. We never call the provider later.
	return { ...data, oidcConfig: { ...data.oidcConfig, scopes: ["openid", "email", "profile"] } };
}

const SSO_ROUTES = ["/api/auth/sso/register", "/api/auth/sign-in/sso"];
const SSO_CALLBACK = "/api/auth/sso/callback/";

// The identity providers we have approved, and so the only ones this server will contact. They
// are trusted on the SSO addresses only, because Better Auth also lets a trusted origin send
// requests here.
export function approvedOrigins(list: string, request?: Request): string[] {
	if (!request) return [];
	const { pathname } = new URL(request.url);
	if (!SSO_ROUTES.includes(pathname) && !pathname.startsWith(SSO_CALLBACK)) return [];
	return list
		.split(",")
		.map((origin) => origin.trim())
		.filter(Boolean);
}

export interface SsoProvider {
	providerId: string;
	organizationId: string;
	issuer: string;
	domain: string;
	domainVerified: number;
}

const COLUMNS = "providerId, organizationId, issuer, domain, domainVerified";

export const findCompanyProvider = (db: D1Database, companyId: string) =>
	db
		.prepare(`SELECT ${COLUMNS} FROM ssoProvider WHERE organizationId = ?`)
		.bind(companyId)
		.first<SsoProvider>();

const emailDomain = (email: string) => email.trim().toLowerCase().split("@").pop() ?? "";

// Only looks at proven domains. The plugin's own search by email could find a stranger's
// unproven claim first, and stop the real company's staff from signing in.
export const findProviderForEmail = (db: D1Database, email: string) =>
	db
		.prepare(`SELECT ${COLUMNS} FROM ssoProvider WHERE domain = ? AND domainVerified = 1 LIMIT 1`)
		.bind(emailDomain(email))
		.first<SsoProvider>();

type CallContext = { path?: string; params?: Record<string, string | undefined> } | null;

// The provider a person is coming back from, or null for any other kind of sign-in.
export async function returningProvider(db: D1Database, ctx: CallContext) {
	if (ctx?.path !== "/sso/callback/:providerId") return null;
	return db
		.prepare(`SELECT ${COLUMNS} FROM ssoProvider WHERE providerId = ? AND domainVerified = 1`)
		.bind(ctx.params?.providerId ?? "")
		.first<SsoProvider>();
}

// A provider speaks only for its own domain. Without this, one company's provider could make
// an account here in the name of someone else's email address.
export function requireOwnDomain(provider: SsoProvider, email: string) {
	if (emailDomain(email) !== provider.domain) {
		throw new APIError("FORBIDDEN", {
			code: "WRONG_EMAIL_DOMAIN",
			message: "Your company can't sign in people with this email address.",
		});
	}
}

// Runs once per person, when their company account is first linked. Always a member: only an
// admin here can make someone an admin, never a group at the identity provider.
export async function joinCompany(db: D1Database, companyId: string, userId: string) {
	await db
		.prepare(
			`INSERT INTO member (id, organizationId, userId, role, createdAt)
			 SELECT ?1, ?2, ?3, 'member', ?4
			 WHERE NOT EXISTS (SELECT 1 FROM member WHERE organizationId = ?2 AND userId = ?3)`,
		)
		.bind(crypto.randomUUID(), companyId, userId, new Date().toISOString())
		.run();
}
