import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadata, isTrustedClientUrl } from "./client-metadata.ts";
import { createPersonalCompany, listCompanies } from "./companies.ts";
import {
	approvedOrigins,
	checkRegistration,
	joinCompany,
	requireOwnDomain,
	returningProvider,
	ssoOptions,
} from "./sso.ts";

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
	SSO_PROVIDER_ORIGINS: string;
}

// What an app may ask for. "notes" is ours: using the notes tools. "offline_access" lets the
// app stay connected without asking the user to sign in again every hour.
export const SCOPES = ["openid", "email", "offline_access", "notes"];

// The claim in the access token that says which company the user chose when they connected.
export const COMPANY_CLAIM = "org_id";

// The exact address tokens are issued for. A token for any other server is refused.
export const mcpResource = (env: Pick<AuthEnv, "BETTER_AUTH_URL">) => `${env.BETTER_AUTH_URL}/mcp`;

// The plugin also has an "owner" role. We use only two, so nobody can be given a third.
function requireKnownRole(role: string) {
	if (role !== "admin" && role !== "member") {
		throw new APIError("BAD_REQUEST", { message: "The role must be admin or member." });
	}
}

// Better Auth remembers a yes and would skip the approval page next time. Always show it:
// an app that registered itself can be copied by another program, and the page is also where
// a user can switch accounts. "none" asks for no page at all, so it is dropped.
function alwaysAskForApproval(params: Record<string, unknown>) {
	const asked = String(params.prompt ?? "").split(" ");
	const prompts = new Set(asked.filter((prompt) => prompt && prompt !== "none"));
	return { ...params, prompt: [...prompts.add("consent")].join(" ") };
}

export function createAuth(env: AuthEnv) {
	const db = env.AUTH_DB;

	return betterAuth({
		appName: "Stockroom Notes",
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,
		database: db,
		trustedOrigins: (request) => approvedOrigins(env.SSO_PROVIDER_ORIGINS, request),

		socialProviders: {
			google: {
				clientId: env.GOOGLE_CLIENT_ID,
				clientSecret: env.GOOGLE_CLIENT_SECRET,
				// Always ask which Google account, so two people can share a browser.
				prompt: "select_account",
			},
		},
		// Google's own tokens are encrypted in D1. We don't use them after sign-in.
		account: { encryptOAuthTokens: true },

		databaseHooks: {
			user: {
				create: {
					before: async (user, ctx) => {
						const provider = await returningProvider(db, ctx);
						if (provider) requireOwnDomain(provider, user.email);
					},
				},
			},
			account: {
				create: {
					// Before the session below, so new staff land in their company, not a personal one.
					before: async (account, ctx) => {
						const provider = await returningProvider(db, ctx);
						if (provider) await joinCompany(db, provider.organizationId, account.userId);
					},
				},
			},
			session: {
				create: {
					// Runs at every sign-in. A user with no company gets a personal one.
					before: async (session, ctx) => {
						const provider = await returningProvider(db, ctx);
						const companies = await listCompanies(db, session.userId);
						const company =
							companies.find(({ id }) => id === provider?.organizationId) ??
							companies[0] ??
							(await createPersonalCompany(db, session.userId));
						return { data: { ...session, activeOrganizationId: company.id } };
					},
				},
			},
		},

		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (ctx.path === "/sso/register") return { context: { body: checkRegistration(ctx.body) } };
				if (ctx.path !== "/oauth2/authorize") return;
				// An app may send its request in the address or as a form.
				const { query, body } = ctx;
				return ctx.method === "POST"
					? { context: { body: alwaysAskForApproval(body) } }
					: { context: { query: alwaysAskForApproval(query ?? {}) } };
			}),
		},

		// Counted in D1 because each copy of the Worker has its own memory.
		rateLimit: { enabled: true, storage: "database" },
		// Cloudflare puts the visitor's real address in this header.
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

		// The jwt plugin can also hand out tokens to a signed-in browser. They are signed with
		// the same key as access tokens but skip consent, so both ways to get one are off.
		// A company provider is replaced by removing it and adding it again, so every setting
		// goes through the same checks.
		disabledPaths: ["/token", "/sso/update-provider"],
		plugins: [
			jwt({ disableSettingJwtHeader: true }),

			organization({
				creatorRole: "admin",
				// Companies come from first sign-in for now, and can't be deleted by a stray call.
				allowUserToCreateOrganization: false,
				disableOrganizationDeletion: true,
				requireEmailVerificationOnInvitation: true,
				organizationHooks: {
					beforeCreateInvitation: async ({ invitation }) => requireKnownRole(invitation.role),
					beforeUpdateMemberRole: async ({ newRole }) => requireKnownRole(newRole),
				},
			}),

			sso(ssoOptions),

			// This is the OAuth server, and it publishes the discovery documents.
			mcp({
				resource: mcpResource(env),
				loginPage: "/sign-in",
				consentPage: "/consent",
				scopes: SCOPES,
				// Only sign-in by a person. Without this, apps could also get tokens with no user.
				grantTypes: ["authorization_code", "refresh_token"],

				postLogin: {
					page: "/select-company",
					// Ask when there is a real choice, or when the current company is no longer theirs.
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listCompanies(db, user.id);
						if (!companies.some(({ id }) => id === session.activeOrganizationId)) return true;
						return !isContinuation && companies.length > 1;
					},
					// Consent is saved per company, and the company goes into the token below.
					consentReferenceId: ({ session }) => {
						if (typeof session.activeOrganizationId !== "string") {
							throw new APIError("BAD_REQUEST", { message: "Choose a company first." });
						}
						return session.activeOrganizationId;
					},
				},
				customAccessTokenClaims: ({ referenceId }) => ({ [COMPANY_CLAIM]: referenceId }),

				// Dynamic Client Registration: only for older apps that can't use CIMD. Anyone can
				// register, so the consent page shows where the user will be sent.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				// Desktop apps often forget to say they are one. Work it out from their address.
				clientRegistrationDefaultApplicationType: "infer",

				// Signed-in users can't manage apps or protected resources through the API.
				clientPrivileges: () => false,
				resourcePrivileges: () => false,
			}),

			// The preferred way for an app to identify itself, used by Claude and ChatGPT.
			cimd({
				metadataProfile: "mcp-2026-07-28",
				fetchClientMetadataResource: fetchClientMetadata,
				isMetadataDocumentUrlAllowed: isTrustedClientUrl,
			}),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;

let ready: Auth | undefined;

// Better Auth reads the database as it starts, which a Worker allows only during a request.
// So the first request creates it. It is shared only once it has finished starting, because
// one request must not wait on another request's database call.
export async function getAuth(env: AuthEnv): Promise<Auth> {
	if (ready) return ready;
	const auth = createAuth(env);
	await auth.$context;
	ready = auth;
	return auth;
}
