import { requireMcpAuth } from "@better-auth/mcp";
import type { AuthInfo, ServerContext } from "@modelcontextprotocol/server";
import { type Auth, type AuthEnv, COMPANY_CLAIM, mcpResource } from "./auth.ts";
import { findRole, type Role } from "./companies.ts";

// Who is calling. It never comes from a tool's input, which the model writes.
export interface Identity {
	userId: string;
	companyId: string;
	role: Role;
}

// Tools and resources call this with their ctx. It throws if a request somehow got here
// without the check below, so a mistake in the wiring can't look like a signed-in user.
export function getIdentity(ctx: Pick<ServerContext, "http">): Identity {
	const identity = ctx.http?.authInfo?.extra?.identity;
	if (!identity) throw new Error("This request has no verified identity.");
	// Only protectMcp below sets it.
	return identity as Identity;
}

// A valid token, but no longer (or never) a member of its company. This is a 403, not a 401:
// renewing the token would keep the same company, so it wouldn't help.
function notAMember(): Response {
	const message =
		"You are not a member of the company this app is connected to. Disconnect the app, connect it again and choose a company you belong to.";
	return Response.json(
		{ jsonrpc: "2.0", error: { code: -32000, message }, id: null },
		{ status: 403 },
	);
}

// Runs serve only for a valid token from a current member of a company.
//
// requireMcpAuth checks the signature, the expiry, who issued the token and that it was made
// for this server. Without a valid one it answers 401, with a WWW-Authenticate header that
// links the discovery document, which is how Claude and ChatGPT find where to sign in.
export function protectMcp(
	auth: Auth,
	env: AuthEnv,
	serve: (request: Request, authInfo: AuthInfo) => Promise<Response>,
): (request: Request) => Promise<Response> {
	return requireMcpAuth(
		auth,
		async (request, claims) => {
			const userId = claims.sub;
			const companyId = claims[COMPANY_CLAIM];
			if (!userId || typeof companyId !== "string") return notAMember();

			// Looked up every time, never kept in the token, so removing or demoting someone
			// works on their next call instead of when their token runs out.
			const role = await findRole(env.AUTH_DB, userId, companyId);
			if (!role) return notAMember();

			const identity: Identity = { userId, companyId, role };
			return serve(request, {
				// Tools have no use for the token itself, so it stops here.
				token: "",
				clientId: String(claims.azp),
				scopes: String(claims.scope ?? "").split(" "),
				expiresAt: claims.exp,
				extra: { identity },
			});
		},
		{ resource: mcpResource(env), requiredScopes: ["sales"] },
	);
}
