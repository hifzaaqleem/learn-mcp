import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once. It holds only the factory, never anything about a request.
// It serves /mcp by default.
// Open subscriptions/listen streams belong to this handler, not to the server made for
// each request, so a change must be announced through handler.notify.
const handler = createMcpHandler(() =>
	createServer(env.NOTES, () => handler.notify.resourcesChanged()),
);

export default {
	fetch: (request, env, ctx) => handler(request, env, ctx),
} satisfies ExportedHandler<Env>;
