// What the server offers and how it fails, without Neon: HYPERDRIVE points at nothing here.
// The answers themselves are tested in test/db/sales.test.ts.
import { env, exports } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { beforeAll, expect, it, vi } from "vitest";
import type { Identity } from "../src/identity.ts";
import { QUESTION_NAMES } from "../src/sales.ts";
import { createServer } from "../src/server.ts";
import { addMember, applyMigrations, authInfoFor, makeToken, mcpRequest } from "./helpers.ts";

interface ToolReply {
	result: { isError?: boolean; content: { text: string }[] };
}
interface Tool {
	name: string;
	description: string;
	inputSchema: { properties?: Record<string, { enum?: string[] }> };
	outputSchema?: object;
	annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

// A signed-in user's token: /mcp answers nobody else. See identity.test.ts for those checks.
let me: Identity;
let token: string;
beforeAll(async () => {
	await applyMigrations();
	me = await addMember("admin");
	token = await makeToken(me);
});

const send = (method: string, params: Parameters<typeof mcpRequest>[1] = {}) =>
	exports.default.fetch(mcpRequest(method, params, { token }));

async function callTool(name: string, args: object) {
	const response = await send("tools/call", { name, arguments: args });
	expect(response.status, await response.clone().text()).toBe(200);
	return ((await response.json()) as ToolReply).result;
}

async function listTools(): Promise<Tool[]> {
	const { result } = (await (await send("tools/list")).json()) as { result: { tools: Tool[] } };
	return result.tools;
}

it("builds a new server every time the factory is called", () => {
	const create = () => createServer(env.AUTH_DB, env.HYPERDRIVE.connectionString);
	expect(create()).not.toBe(create());
});

it("offers seven tools, and only create_order writes", async () => {
	const tools = await listTools();
	expect(tools.map(({ name }) => name).sort()).toEqual([
		"answer_business_question",
		"compare_designs",
		"create_order",
		"describe_schema",
		"get_sales_summary",
		"list_company_members",
		"list_orders",
	]);
	for (const { name, annotations, description, outputSchema } of tools) {
		expect(annotations, name).toMatchObject(
			name === "create_order"
				? { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
				: { readOnlyHint: true, destructiveHint: false },
		);
		expect(description, name).toContain("Use when");
		expect(outputSchema, name).toBeDefined();
	}
});

it("has no input for SQL, a company or a user", async () => {
	const inputs = (await listTools()).map(({ name, inputSchema }) => [
		name,
		Object.keys(inputSchema.properties ?? {}),
	]);
	expect(Object.fromEntries(inputs)).toEqual({
		answer_business_question: ["question", "from", "to", "limit"],
		compare_designs: [],
		create_order: ["customer", "items", "orderDate"],
		describe_schema: [],
		get_sales_summary: ["by", "from", "to", "limit"],
		list_company_members: [],
		list_orders: ["from", "to", "customer", "product", "limit", "cursor"],
	});
});

it("offers exactly ten questions, by name", async () => {
	const tool = (await listTools()).find(({ name }) => name === "answer_business_question");
	expect(tool?.inputSchema.properties?.question?.enum).toEqual(QUESTION_NAMES);
	expect(QUESTION_NAMES).toHaveLength(10);
});

it.each([
	[{}, "question"],
	[{ question: "SELECT * FROM customers" }, "monthly_revenue"],
	[{ question: "top_products", limit: 0 }, "limit"],
	[{ question: "top_products", limit: 51 }, "<=50"],
	[{ question: "top_products", from: "last month" }, "from: Must be a real date"],
	[{ question: "top_products", to: "2026-02-30" }, "to: Must be a real date"],
	[{ question: "top_products", from: "2026-03-01", to: "2026-02-01" }, "Must not be after to"],
])("explains invalid input %#", async (args, hint) => {
	const result = await callTool("answer_business_question", args);
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain(hint);
});

it.each([
	["get_sales_summary", {}, "by"],
	["get_sales_summary", { by: "city" }, "month"],
	["list_orders", { limit: 51 }, "<=50"],
	["list_orders", { customer: "  " }, "customer"],
	["list_orders", { from: "2026-03-01", to: "2026-02-01" }, "Must not be after to"],
	["list_orders", { cursor: "made-up" }, "leave cursor out"],
	["create_order", { customer: "Ali Store", items: [] }, "at least one product"],
	["create_order", { customer: " ", items: [{ product: "Rice", quantity: 1 }] }, "customer"],
	["create_order", { customer: "Ali Store", items: [{ product: "Rice", quantity: 0 }] }, "quantity"],
	["create_order", { customer: "Ali Store", items: [{ product: "Rice", quantity: 2.5 }] }, "quantity"],
	["create_order", { customer: "Ali Store", orderDate: "2026-02-30", items: [{ product: "Rice", quantity: 1 }] }, "Must be a real date"],
	["create_order", { customer: "Ali Store", items: [{ product: "Rice", quantity: 1, unitPrice: 900 }] }, "the price always comes from the product list"],
	["create_order", { customer: "Ali Store", discount: 10, items: [{ product: "Rice", quantity: 1 }] }, "Unknown field discount"],
])("%s explains invalid input %#", async (tool, args, hint) => {
	const result = await callTool(tool, args);
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain(hint);
});

it.each([
	["describe_schema", {}],
	["list_orders", {}],
	["get_sales_summary", { by: "month" }],
	["answer_business_question", { question: "monthly_revenue" }],
	["compare_designs", {}],
])("%s says what to do when Neon can't be reached", async (tool, args) => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const result = await callTool(tool, args);
	expect(log).toHaveBeenCalled();
	log.mockRestore();
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("Try once more");
	expect(result.content[0]?.text).toContain("not that there are no sales");
	expect(result.content[0]?.text).not.toMatch(/neon|nobody|connect/i);
});

it("create_order says that nothing was saved when Neon can't be reached", async () => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const result = await callTool("create_order", { customer: "Ali Store", items: [{ product: "Rice", quantity: 1 }] });
	log.mockRestore();
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("Nothing was saved");
	expect(result.content[0]?.text).not.toMatch(/neon|nobody/i);
});

it("list_company_members says what to do when D1 fails", async () => {
	const brokenD1 = {
		prepare: () => {
			throw new Error("D1 internal detail");
		},
	} as unknown as D1Database;
	const handler = createMcpHandler(() => createServer(brokenD1, env.HYPERDRIVE.connectionString));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const response = await handler.fetch(
		mcpRequest("tools/call", { name: "list_company_members", arguments: {} }),
		{ authInfo: authInfoFor(me) },
	);
	const { result } = (await response.json()) as ToolReply;
	expect(log).toHaveBeenCalledOnce();
	log.mockRestore();
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("Try once more");
	expect(result.content[0]?.text).not.toContain("D1 internal detail");
});
