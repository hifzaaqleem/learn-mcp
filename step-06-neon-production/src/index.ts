import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { getAuth } from "./auth.ts";
import { protectMcp } from "./identity.ts";
import { handlePage, isPagePath } from "./pages.ts";
import { createServer } from "./server.ts";
import { handleSsoPage, SSO_PAGE } from "./sso-page.ts";

// One handler for everybody. It serves /mcp by default, and calls createServer for every
// request, so nothing about a user or company stays in memory.
const handler = createMcpHandler(() => createServer(env.AUTH_DB, env.HYPERDRIVE.connectionString), {
	// Claude and ChatGPT call from their own servers, so no website needs to read this.
	corsOptions: false,
});

export default {
	fetch: async (request, env): Promise<Response> => {
		const { origin, pathname } = new URL(request.url);
		// Cloudflare also answers on plain http and can add preview addresses. Tokens and
		// sign-ins belong to one https address, so nothing works anywhere else.
		if (origin !== new URL(env.BETTER_AUTH_URL).origin) {
			return new Response(`Use ${env.BETTER_AUTH_URL}`, { status: 421 });
		}
		// /.well-known/ holds the discovery documents that tell an app where to sign in.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
			return (await getAuth(env)).handler(request);
		}
		if (isPagePath(pathname)) return handlePage(request, await getAuth(env), env.AUTH_DB);
		if (pathname === SSO_PAGE) return handleSsoPage(request, await getAuth(env), env.AUTH_DB);
		if (pathname !== "/mcp") return new Response("Not Found", { status: 404 });

		// The only way to reach the tools. authInfo carries the verified identity to them.
		const serve = protectMcp(await getAuth(env), env, (request, authInfo) =>
			handler.fetch(request, { authInfo }),
		);
		return serve(request);
	},
} satisfies ExportedHandler<Env>;
