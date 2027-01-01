// The sales tools through the whole Worker, with a real token and a real Neon branch.
import { env, exports } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, expect, inject, it } from "vitest";
import type { Identity } from "../../src/identity.ts";
import type { Answer, Comparison, Question, Schema } from "../../src/sales.ts";
import { addMember, applyMigrations, makeToken, mcpRequest } from "../helpers.ts";

// Small enough to work out by hand:
//
//   order 1, 10 January,  Ali Store:  2 Rice at 100 = 200, 4 Tea at 50 = 200     total 400
//   order 2, 20 January,  Babar Mart: 1 Rice at 100                              total 100
//   order 3, 5 February,  Ali Store:  5 Rice at 120 = 600, 10 Soap at 30 = 300   total 900
//   order 4, 15 March,    Babar Mart: 3 Tea at 50                                total 150
//
// Chand Shop never ordered, and Candle never sold. In the spreadsheet, order 1 still has Ali
// Store's old city, Hyderabad, and both its products in one row.
const SMALL_SHOP = `
	INSERT INTO customers VALUES
		($1, 1, 'Ali Store', 'ali@shop.example', 'Karachi'),
		($1, 2, 'Babar Mart', 'babar@shop.example', 'Lahore'),
		($1, 3, 'Chand Shop', 'chand@shop.example', 'Karachi');
	INSERT INTO categories VALUES ($1, 1, 'Food'), ($1, 2, 'Home');
	INSERT INTO products VALUES
		($1, 1, 1, 'Rice', 120), ($1, 2, 1, 'Tea', 50), ($1, 3, 2, 'Soap', 30), ($1, 4, 2, 'Candle', 10);
	INSERT INTO orders VALUES
		($1, 1, 1, '2026-01-10'), ($1, 2, 2, '2026-01-20'), ($1, 3, 1, '2026-02-05'), ($1, 4, 2, '2026-03-15');
	INSERT INTO order_items VALUES
		($1, 1, 1, 2, 100), ($1, 1, 2, 4, 50), ($1, 2, 1, 1, 100),
		($1, 3, 1, 5, 120), ($1, 3, 3, 10, 30), ($1, 4, 2, 3, 50);
	INSERT INTO staging.flat_sales VALUES
		($1, 1, 1, '2026-01-10', 'Ali Store', 'ali@shop.example', 'Hyderabad', 'Rice; Tea', 'Food; Food', '2; 4', '100; 50'),
		($1, 2, 2, '2026-01-20', 'Babar Mart', 'babar@shop.example', 'Lahore', 'Rice', 'Food', '1', '100'),
		($1, 3, 3, '2026-02-05', 'Ali Store', 'ali@shop.example', 'Karachi', 'Rice', 'Food', '5', '120'),
		($1, 4, 3, '2026-02-05', 'Ali Store', 'ali@shop.example', 'Karachi', 'Soap', 'Home', '10', '30'),
		($1, 5, 4, '2026-03-15', 'Babar Mart', 'babar@shop.example', 'Lahore', 'Tea', 'Food', '3', '50');`;

// Another company with the same ID numbers and emails, so a query that forgets the company
// anywhere gives a wrong total above.
const OTHER_SHOP = `
	INSERT INTO customers VALUES ($1, 1, 'Secret Customer', 'ali@shop.example', 'Secret City');
	INSERT INTO categories VALUES ($1, 1, 'Secret Category');
	INSERT INTO products VALUES ($1, 1, 1, 'Secret Product', 7777);
	INSERT INTO orders VALUES ($1, 1, 1, '2026-01-10');
	INSERT INTO order_items VALUES ($1, 1, 1, 1000, 7777);
	INSERT INTO staging.flat_sales VALUES
		($1, 1, 1, '2026-01-10', 'Secret Customer', 'ali@shop.example', 'Secret City', 'Secret Product', 'Secret Category', '1000', '7777');`;

let ali: Identity;
let sara: Identity;
let omar: Identity;
let newcomer: Identity;

beforeAll(async () => {
	await applyMigrations();
	ali = await addMember("admin");
	sara = await addMember("member", ali.companyId);
	omar = await addMember("admin");
	newcomer = await addMember("admin");

	const client = new Client({ connectionString: inject("databaseUrl") });
	// In the Workers runtime, closing a connection can fail its last read. A failed query still
	// throws below.
	client.on("error", () => {});
	await client.connect();
	for (const [sql, { companyId }] of [
		[SMALL_SHOP, ali],
		[OTHER_SHOP, omar],
	] as const) {
		// Postgres takes several statements at once only without parameters. The ID is a UUID that
		// this test made up.
		await client.query(sql.replaceAll("$1", `'${companyId}'`));
	}
	await client.end();
}, 30_000);

async function call<T>(who: Identity, name: string, args: object = {}) {
	const response = await exports.default.fetch(
		mcpRequest("tools/call", { name, arguments: args }, { token: await makeToken(who) }),
	);
	const reply = (await response.json()) as {
		result: { isError?: boolean; content: { text: string }[]; structuredContent: T };
	};
	expect(reply.result?.isError, JSON.stringify(reply)).toBeFalsy();
	return { ...reply.result.structuredContent, text: reply.result.content[0]?.text ?? "" };
}

const ask = (who: Identity, question: Question, options: object = {}) =>
	call<Answer>(who, "answer_business_question", { question, ...options });

const ANSWERS: Record<Question, object[]> = {
	monthly_revenue: [
		{ month: "2026-03", orders: 1, revenue: 150 },
		{ month: "2026-02", orders: 1, revenue: 900 },
		{ month: "2026-01", orders: 2, revenue: 500 },
	],
	average_order_value: [
		{ month: "2026-03", orders: 1, average_order: 150 },
		{ month: "2026-02", orders: 1, average_order: 900 },
		{ month: "2026-01", orders: 2, average_order: 250 },
	],
	top_products: [
		{ product: "Rice", category: "Food", units: 8, revenue: 900 },
		{ product: "Tea", category: "Food", units: 7, revenue: 350 },
		{ product: "Soap", category: "Home", units: 10, revenue: 300 },
	],
	slow_products: [
		{ product: "Candle", units: 0, last_sold: null },
		{ product: "Tea", units: 7, last_sold: "2026-03-15" },
		{ product: "Rice", units: 8, last_sold: "2026-02-05" },
		{ product: "Soap", units: 10, last_sold: "2026-02-05" },
	],
	best_customers: [
		{ customer: "Ali Store", city: "Karachi", orders: 2, revenue: 1300 },
		{ customer: "Babar Mart", city: "Lahore", orders: 2, revenue: 250 },
	],
	quiet_customers: [
		{ customer: "Chand Shop", city: "Karachi", last_order: null, orders: 0 },
		{ customer: "Ali Store", city: "Karachi", last_order: "2026-02-05", orders: 2 },
		{ customer: "Babar Mart", city: "Lahore", last_order: "2026-03-15", orders: 2 },
	],
	revenue_by_category: [
		{ category: "Food", units: 15, revenue: 1250 },
		{ category: "Home", units: 10, revenue: 300 },
	],
	revenue_by_city: [
		{ city: "Karachi", customers: 1, orders: 2, revenue: 1300 },
		{ city: "Lahore", customers: 1, orders: 2, revenue: 250 },
	],
	biggest_orders: [
		{ order_id: 3, order_date: "2026-02-05", customer: "Ali Store", revenue: 900 },
		{ order_id: 1, order_date: "2026-01-10", customer: "Ali Store", revenue: 400 },
		{ order_id: 4, order_date: "2026-03-15", customer: "Babar Mart", revenue: 150 },
		{ order_id: 2, order_date: "2026-01-20", customer: "Babar Mart", revenue: 100 },
	],
	price_changes: [{ product: "Rice", first_price: 100, latest_price: 120 }],
};

it.each(Object.entries(ANSWERS) as [Question, object[]][])(
	"%s matches the answer worked out by hand",
	async (question, rows) => {
		expect(await ask(ali, question)).toMatchObject({
			question,
			rows,
			hasMore: false,
			total: { orders: 4, revenue: 1550 },
			firstSale: "2026-01-10",
			lastSale: "2026-03-15",
		});
	},
);

it("counts both the first and the last day of a period", async () => {
	const { rows, total } = await ask(ali, "monthly_revenue", { from: "2026-01-20", to: "2026-02-05" });
	expect(total).toEqual({ orders: 2, revenue: 1000 });
	expect(rows).toEqual([
		{ month: "2026-02", orders: 1, revenue: 900 },
		{ month: "2026-01", orders: 1, revenue: 100 },
	]);
});

it("says when there is more, when nothing matches, and when there are no sales at all", async () => {
	const short = await ask(ali, "top_products", { limit: 1 });
	expect(short.rows).toEqual([ANSWERS.top_products[0]]);
	expect(short.hasMore).toBe(true);
	expect(short.text).toContain("higher limit");
	// The total still counts the rows that the limit left out.
	expect(short.total).toEqual({ orders: 4, revenue: 1550 });
	expect(short.text).toContain("4 orders, Rs 1,550");

	const quiet = await ask(ali, "top_products", { from: "2027-01-01" });
	expect(quiet.rows).toEqual([]);
	expect(quiet.total).toEqual({ orders: 0, revenue: 0 });
	expect(quiet.text).toContain("Nothing matches these dates");

	expect((await ask(newcomer, "top_products")).text).toContain("no sales data yet");
	expect((await call(newcomer, "compare_designs")).text).toContain("no sales data yet");
});

it("compares the spreadsheet with the tables, and finds the anomalies", async () => {
	expect(await call<Comparison>(ali, "compare_designs")).toMatchObject({
		cities: [
			{ city: "Hyderabad", spreadsheet: 400, tables: 0, difference: 400 },
			{ city: "Karachi", spreadsheet: 900, tables: 1300, difference: -400 },
			{ city: "Lahore", spreadsheet: 250, tables: 250, difference: 0 },
		],
		customersWithSeveralCities: [
			{
				customer: "Ali Store",
				spreadsheetCities: [
					{ city: "Hyderabad", orders: 1, firstOrder: "2026-01-10", lastOrder: "2026-01-10" },
					{ city: "Karachi", orders: 1, firstOrder: "2026-02-05", lastOrder: "2026-02-05" },
				],
				tablesCity: "Karachi",
			},
		],
		cellsWithSeveralValues: 1,
		copiesOfCustomerDetails: { spreadsheet: 5, tables: 3 },
		productsInOneOrder: ["Soap"],
	});
});

it("describes the real tables, columns and keys, with the company's own row counts", async () => {
	const { tables } = await call<Schema>(ali, "describe_schema");
	expect(tables.map(({ name, rows }) => [name, rows])).toEqual([
		["customers", 3],
		["categories", 2],
		["products", 4],
		["orders", 4],
		["order_items", 6],
		["staging.flat_sales", 5],
	]);
	const items = tables.find(({ name }) => name === "order_items");
	expect(items?.columns).toContainEqual({ name: "unit_price", type: "numeric(12,2)", required: true });
	expect(items?.primaryKey).toBe("PRIMARY KEY (org_id, order_id, product_id)");
	expect(items?.foreignKeys).toHaveLength(2);
	expect(items?.rules.join()).toContain("quantity > 0");
});

it("shows colleagues the same sales, and other companies none of them", async () => {
	expect((await ask(sara, "best_customers")).rows).toEqual(ANSWERS.best_customers);

	const requests: [string, object][] = [
		["describe_schema", {}],
		["compare_designs", {}],
		...Object.keys(ANSWERS).map((question): [string, object] => [
			"answer_business_question",
			// Extra inputs, as an attacker might send, must change nothing.
			{ question, companyId: omar.companyId, org_id: omar.companyId },
		]),
	];
	const all = async (who: Identity) =>
		JSON.stringify(await Promise.all(requests.map(([name, args]) => call(who, name, args))));
	const [alis, omars] = await Promise.all([all(ali), all(omar)]);
	expect(alis).not.toMatch(/Secret|7777/);
	expect(omars).toContain("Secret Customer");
	expect(omars).not.toMatch(/Ali Store|Babar|Chand|Rice|Candle/);
});
