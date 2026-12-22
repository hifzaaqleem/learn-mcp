import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { getAuth } from "./auth.ts";
import { handlePage, isPagePath } from "./pages.ts";
import { createServer } from "./server.ts";

// Created once. It holds only the factory, never anything about a request.
// It serves /mcp by default.
// Open subscriptions/listen streams belong to this handler, not to the server made for
// each request, so a change must be announced through handler.notify.
const handler = createMcpHandler(() =>
	createServer(env.NOTES, () => handler.notify.resourcesChanged()),
);

export default {
	fetch: async (request, env, ctx): Promise<Response> => {
		const { pathname } = new URL(request.url);
		// /.well-known/ holds the discovery documents that tell an app where to sign in.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
			return (await getAuth(env)).handler(request);
		}
		if (isPagePath(pathname)) return handlePage(request, await getAuth(env), env.AUTH_DB);
		// TODO (next prompt): require a valid token here. Until then /mcp is open to anyone.
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;
