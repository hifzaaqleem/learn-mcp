import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// The handler calls this for every request, so no server or tool state outlives a request.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet a person",
			description:
				"Return a friendly greeting for a person. Use when the user asks to greet or welcome someone by name.",
			inputSchema: z.object({
				name: z.string().trim().min(1).max(100).describe("Name of the person to greet"),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Nice to meet you.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Return the current date and time. Use when the user asks what time or date it is, here or in a particular place.",
			inputSchema: z.object({
				timezone: z
					.string()
					.max(64)
					.optional()
					.describe(
						"IANA time zone name, for example Asia/Karachi or Europe/London. Defaults to UTC.",
					),
			}),
			outputSchema: z.object({
				timezone: z.string(),
				localTime: z.string(),
				utcTime: z.string(),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone = "UTC" }) => {
			let formatter: Intl.DateTimeFormat;
			try {
				formatter = new Intl.DateTimeFormat("en-GB", {
					timeZone: timezone,
					dateStyle: "full",
					// "medium" leaves the zone name out, because we print it ourselves.
					timeStyle: "medium",
				});
			} catch {
				// A tool error, not a thrown one, so the model can read it and try again.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unknown time zone "${timezone}". Use an IANA name such as Asia/Karachi or Europe/London.`,
						},
					],
				};
			}

			const now = new Date();
			const result = {
				timezone,
				localTime: formatter.format(now),
				utcTime: now.toISOString(),
			};
			return {
				content: [{ type: "text", text: `It is ${result.localTime} (${timezone}).` }],
				structuredContent: result,
			};
		},
	);

	return server;
}
