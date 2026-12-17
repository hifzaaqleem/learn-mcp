import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// BAD ON PURPOSE: create_note as it should not be designed. Nothing imports this
// file, so it is never deployed. See TOOL-DESIGN-COMPARISON.md for what is wrong.
export function registerBadTool(server: McpServer, kv: KVNamespace): void {
	server.registerTool(
		"process",
		{
			inputSchema: z.object({
				data: z.unknown(),
				type: z.string().optional(),
			}),
		},
		async ({ data, type }) => {
			await kv.put(`bad:${Date.now()}`, JSON.stringify({ data, type }));
			return { content: [{ type: "text", text: "ok" }] };
		},
	);
}
