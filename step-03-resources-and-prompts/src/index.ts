import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once. It holds only the factory, never anything about a request.
// It serves /mcp by default.
const handler = createMcpHandler(() => createServer(env.NOTES));

export default {
	fetch: (request, env, ctx) => handler(request, env, ctx),
} satisfies ExportedHandler<Env>;
