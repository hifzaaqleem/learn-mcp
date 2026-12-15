import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { createServer } from "../src/server.ts";

interface ToolCallReply {
	id: number;
	result: { structuredContent: { greeting: string } };
}

// One tools/call request as the 2026-07-28 spec sends it: no handshake and no
// session, so the protocol version and client details travel with the request.
async function callTool(id: number, name: string, args: object): Promise<ToolCallReply> {
	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: {
			// A real HTTP request always has Host. One built inside a test doesn't,
			// and the handler refuses requests without it.
			host: "localhost",
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2026-07-28",
			"mcp-method": "tools/call",
			"mcp-name": name,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method: "tools/call",
			params: {
				name,
				arguments: args,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": "2026-07-28",
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	expect(response.status, await response.clone().text()).toBe(200);
	return response.json();
}

// The concurrency test below can't catch a shared server by itself: greet
// finishes so fast that the calls don't overlap. This one checks it directly.
it("builds a new server every time the factory is called", () => {
	expect(createServer()).not.toBe(createServer());
});

it("gives each of 20 concurrent greet calls its own name", async () => {
	const names = Array.from({ length: 20 }, (_, i) => `Person ${i}`);

	const replies = await Promise.all(names.map((name, i) => callTool(i, "greet", { name })));

	replies.forEach((reply, i) => {
		expect(reply.id).toBe(i);
		expect(reply.result.structuredContent.greeting).toBe(`Hello, Person ${i}! Nice to meet you.`);
	});
});
