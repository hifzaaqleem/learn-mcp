// The data matrix, part 2: one company against every tool. It runs every tool twice.
//
//   1. As the server's own role. This is what a customer gets: row-level security and the org_id
//      filters work together, so if either one is there, nothing leaks.
//   2. The query check, as the owner, who skips row-level security. Now only the org_id filters
//      are left, so this finds a query that forgot one. The matrix can't: the policies hide it.
import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { Client } from "pg";
import { beforeAll, describe, expect, inject, it } from "vitest";
import type { Identity } from "../../src/identity.ts";
import { QUESTION_NAMES } from "../../src/sales.ts";
import { createServer } from "../../src/server.ts";
import { addMember, applyMigrations, authInfoFor, mcpRequest } from "../helpers.ts";

// Both companies use the same ID numbers, so a join that forgets the company mixes them up.
const shop = (company: string, name: string, price: number) => `
	INSERT INTO customers VALUES ('${company}', 1, '${name} Store', 'same@x.example', '${name} City');
	INSERT INTO categories VALUES ('${company}', 1, '${name} Food');
	INSERT INTO products VALUES ('${company}', 1, 1, '${name} Rice', ${price});
	INSERT INTO orders VALUES ('${company}', 1, 1, '2026-01-10'), ('${company}', 2, 1, '2026-02-10');
	INSERT INTO order_items VALUES ('${company}', 1, 1, 3, ${price - 10}), ('${company}', 2, 1, 1, ${price});
	INSERT INTO staging.flat_sales VALUES
		('${company}', 1, 1, '2026-01-10', '${name} Store', 'same@x.example', '${name} City', '${name} Rice', '${name} Food', '3', '${price - 10}'),
		('${company}', 2, 2, '2026-02-10', '${name} Store', 'same@x.example', 'Old ${name} City', '${name} Rice', '${name} Food', '1', '${price}');`;

let me: Identity;
// New companies for each run, because create_order changes the answers of the other tools.
async function newCompanies() {
	await applyMigrations();
	me = await addMember("admin");
	const other = await addMember("admin");
	const client = new Client({ connectionString: inject("databaseUrl") });
	// In the Workers runtime, closing a connection can fail its last read.
	client.on("error", () => {});
	await client.connect();
	// Mine: 3 x 90 + 1 x 100 = 370. Theirs: 3 x 7767 + 1 x 7777 = 31,078.
	await client.query(
		shop(me.companyId, "Mine", 100) +
			shop(other.companyId, "Secret", 7777) +
			`INSERT INTO orders VALUES ('${other.companyId}', 3, 1, '2026-02-10');`,
	);
	await client.end();
}

async function call(databaseUrl: string, name: string, args: object = {}) {
	const handler = createMcpHandler(() => createServer(env.AUTH_DB, databaseUrl));
	const response = await handler.fetch(mcpRequest("tools/call", { name, arguments: args }), {
		authInfo: authInfoFor(me),
	});
	const { result } = (await response.json()) as { result: { content: { text: string }[] } };
	return JSON.stringify(result);
}

const ORDER = { items: [{ product: "Mine Rice", quantity: 2 }], orderDate: "2026-03-01" };

// Every tool, and what its answer must have in it. An empty answer leaks nothing, but it is wrong
// too: a query that runs without a company set gets exactly that.
const CALLS: [tool: string, args: object, mine: string][] = [
	...QUESTION_NAMES.map((question): [string, object, string] => [
		"answer_business_question",
		{ question },
		["monthly_revenue", "average_order_value"].includes(question) ? "2026-01 | 1 | 270" : "Mine",
	]),
	["get_sales_summary", { by: "month" }, "2026-01 | 1 | 270"],
	["get_sales_summary", { by: "product" }, "Mine Rice"],
	["get_sales_summary", { by: "customer" }, "Mine Store"],
	["list_orders", {}, "2 orders match, worth Rs 370"],
	["list_orders", { product: "rice", customer: "store", from: "2026-02-01" }, "1 orders match, worth Rs 100"],
	["list_orders", { customer: "Secret" }, "No orders match"],
	["describe_schema", {}, "orders (2 rows)"],
	["compare_designs", {}, "Mine City"],
	["list_company_members", {}, "@example.com"],
	["create_order", { ...ORDER, customer: "Secret Store" }, "There is no customer"],
	["create_order", { customer: "Mine Store", items: [{ product: "Secret Rice", quantity: 1 }] }, "There is no product"],
	// Last, because it changes the answers above.
	["create_order", { ...ORDER, customer: "Mine Store" }, "2 x Mine Rice at Rs 100 = Rs 200"],
];
// "Secret" may come back only where the model itself sent it.
const leaks = (answer: string, args: object) =>
	(JSON.stringify(args).includes("Secret") ? answer.replace(/There is no (customer|product) \\"Secret \w+\\"/, "") : answer).match(
		/Secret|7,?7[67]7|31,?078|23,?301/g,
	) ?? [];

it("covers every tool", async () => {
	await newCompanies();
	const handler = createMcpHandler(() => createServer(env.AUTH_DB, env.HYPERDRIVE.connectionString));
	const response = await handler.fetch(mcpRequest("tools/list", {}), { authInfo: authInfoFor(me) });
	const { result } = (await response.json()) as { result: { tools: { name: string }[] } };
	expect([...new Set(CALLS.map(([tool]) => tool))].sort()).toEqual(result.tools.map(({ name }) => name).sort());
});

describe.each([
	["data matrix, as the server's role", () => env.HYPERDRIVE.connectionString],
	["query check, as a role that skips row-level security", () => inject("databaseUrl")],
])("%s", (_, databaseUrl) => {
	beforeAll(newCompanies, 30_000);

	it.each(CALLS)("%s %j", async (tool, args, mine) => {
		const answer = await call(databaseUrl(), tool, args);
		expect(leaks(answer, args)).toEqual([]);
		expect(answer).toContain(mine);
	});
});
