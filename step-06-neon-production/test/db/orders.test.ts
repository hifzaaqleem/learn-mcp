// list_orders and get_sales_summary through the whole Worker, on a real Neon branch.
import { exports } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, expect, inject, it } from "vitest";
import type { Identity } from "../../src/identity.ts";
import type { OrderPage } from "../../src/orders.ts";
import type { Summary, SummaryBy } from "../../src/sales.ts";
import { addMember, applyMigrations, makeToken, mcpRequest } from "../helpers.ts";

// 45 orders on only three dates, so that pages end in the middle of a date. Order n is for n Rice
// at 100. Every third one is for 100% Mart, the others for Ali Store. Order 45 also has six other
// products at 1 each. All together: 1 + 2 + ... + 45 = 1035 Rice, so 103,500 + 6 = 103,506.
const SHOP = `
	INSERT INTO customers VALUES ($1, 1, 'Ali Store', 'ali@x.example', 'Karachi'), ($1, 2, '100% Mart', 'mart@x.example', 'Lahore');
	INSERT INTO categories VALUES ($1, 1, 'Food');
	INSERT INTO products VALUES ($1, 1, 1, 'Rice', 100);
	INSERT INTO products SELECT $1, n, 1, 'Spice ' || n, 1 FROM generate_series(2, 7) AS n;
	INSERT INTO orders SELECT $1, n, CASE WHEN n % 3 = 0 THEN 2 ELSE 1 END, date '2026-01-31' + (n - 1) / 15 FROM generate_series(1, 45) AS n;
	INSERT INTO order_items SELECT $1, n, 1, n, 100 FROM generate_series(1, 45) AS n;
	INSERT INTO order_items SELECT $1, 45, n, 1, 1 FROM generate_series(2, 7) AS n;`;
const OTHER_SHOP = `
	INSERT INTO customers VALUES ($1, 1, 'Secret Ali Store', 'ali@x.example', 'Secret City');
	INSERT INTO categories VALUES ($1, 1, 'Food');
	INSERT INTO products VALUES ($1, 1, 1, 'Secret Rice', 7777);
	INSERT INTO orders VALUES ($1, 1, 1, '2026-01-31');
	INSERT INTO order_items VALUES ($1, 1, 1, 1, 7777);`;

let ali: Identity;
let omar: Identity;
let newcomer: Identity;

// As the owner, because the server's role can't add customers or products.
async function asOwner(sql: string) {
	const client = new Client({ connectionString: inject("databaseUrl") });
	// In the Workers runtime, closing a connection can fail its last read.
	client.on("error", () => {});
	await client.connect();
	await client.query(sql);
	await client.end();
}

beforeAll(async () => {
	await applyMigrations();
	ali = await addMember("member");
	omar = await addMember("admin");
	newcomer = await addMember("admin");
	// The IDs are UUIDs that this test made up, so it is safe to put them in the text.
	await asOwner(SHOP.replaceAll("$1", `'${ali.companyId}'`) + OTHER_SHOP.replaceAll("$1", `'${omar.companyId}'`));
}, 30_000);

async function call<T>(who: Identity, name: string, args: object = {}) {
	const response = await exports.default.fetch(
		mcpRequest("tools/call", { name, arguments: args }, { token: await makeToken(who) }),
	);
	const { result } = (await response.json()) as {
		result: { isError?: boolean; content: { text: string }[]; structuredContent: T };
	};
	return { ...result.structuredContent, isError: result.isError, text: result.content[0]?.text ?? "" };
}
const list = (who: Identity, args: object = {}) => call<OrderPage>(who, "list_orders", args);
const summary = (who: Identity, by: SummaryBy, args: object = {}) =>
	call<Summary>(who, "get_sales_summary", { by, ...args });
const ids = ({ orders }: OrderPage) => orders.map(({ orderId }) => orderId);
const down = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

it("pages through every order once, newest first, with the total of all pages on each", async () => {
	const first = await list(ali);
	expect(ids(first)).toEqual(down(45, 26));
	const second = await list(ali, { cursor: first.nextCursor });
	expect(ids(second)).toEqual(down(25, 6));
	const third = await list(ali, { cursor: second.nextCursor });
	expect(ids(third)).toEqual(down(5, 1));
	expect(third.nextCursor).toBeNull();
	expect(third.text).toContain("last page");
	for (const page of [first, second, third]) {
		expect(page.total).toEqual({ orders: 45, revenue: 103506 });
	}
});

it("shows what an order is, without all its lines", async () => {
	const { orders, text } = await list(ali, { limit: 1 });
	expect(orders).toEqual([
		{
			orderId: 45,
			orderDate: "2026-02-02",
			customer: "100% Mart",
			items: ["Rice x 45", "Spice 2 x 1", "Spice 3 x 1", "Spice 4 x 1", "Spice 5 x 1"],
			itemCount: 7,
			total: 4506,
		},
	]);
	expect(text).toContain("and 2 more");
});

it("keeps its place when a new order arrives between two pages", async () => {
	const first = await list(ali, { product: "rice", limit: 10 });
	const id = `'${ali.companyId}'`;
	await asOwner(`INSERT INTO orders VALUES (${id}, 46, 1, '2026-02-03'); INSERT INTO order_items VALUES (${id}, 46, 1, 1, 100);`);
	try {
		const second = await list(ali, { product: "rice", limit: 10, cursor: first.nextCursor });
		expect([...ids(first), ...ids(second)]).toEqual(down(45, 26));
	} finally {
		await asOwner(`DELETE FROM order_items WHERE org_id = ${id} AND order_id = 46; DELETE FROM orders WHERE org_id = ${id} AND order_id = 46;`);
	}
});

it("filters by dates, customer and product, alone and together", async () => {
	const day = await list(ali, { from: "2026-02-01", to: "2026-02-01", limit: 50 });
	expect(ids(day)).toEqual(down(30, 16));
	// 3 + 6 + ... + 45 = 360 Rice, and the six other products.
	expect((await list(ali, { customer: "100% MART" })).total).toEqual({ orders: 15, revenue: 36006 });
	// % is an ordinary character here. As a wildcard it would match everybody.
	expect((await list(ali, { customer: "%" })).total.orders).toBe(15);
	// The whole order counts, not only the line that matched.
	expect((await list(ali, { product: "spice 3" })).orders).toMatchObject([{ orderId: 45, total: 4506 }]);
	expect(ids(await list(ali, { customer: "mart", product: "rice", to: "2026-01-31" }))).toEqual([15, 12, 9, 6, 3]);
	const none = await list(ali, { customer: "Nobody" });
	expect(none).toMatchObject({ orders: [], total: { orders: 0, revenue: 0 }, nextCursor: null });
	expect(none.text).toContain("check the spelling");
});

it("refuses a cursor with other filters or a changed one, and says what to do", async () => {
	const { nextCursor } = await list(ali, { customer: "ali", limit: 5 });
	for (const args of [{ cursor: nextCursor }, { customer: "ali", cursor: `x${nextCursor}` }]) {
		const refused = await list(ali, args);
		expect(refused.isError).toBe(true);
		expect(refused.text).toContain("leave cursor out");
	}
});

it("summarizes by month, product and customer, and the parts add up to the total", async () => {
	expect(await summary(ali, "month")).toMatchObject({
		rows: [
			{ month: "2026-02", orders: 30, revenue: 91506, share: 88.4 },
			{ month: "2026-01", orders: 15, revenue: 12000, share: 11.6 },
		],
		othersRevenue: 0,
		total: { orders: 45, revenue: 103506 },
	});
	expect((await summary(ali, "customer", { from: "2026-02-01" })).total).toEqual({ orders: 30, revenue: 91506 });

	const one = await summary(ali, "customer", { limit: 1 });
	expect(one.rows).toMatchObject([{ customer: "Ali Store", orders: 30, revenue: 67500, share: 65.2 }]);
	expect(one.othersRevenue).toBe(36006);
	expect(one.text).toContain("All others together: Rs 36,006");

	const products = await summary(ali, "product", { limit: 2 });
	expect(products.rows[0]).toMatchObject({ product: "Rice", units: 1035, revenue: 103500, share: 100 });
	expect(products.othersRevenue).toBe(5);
});

it("says so when a company has no sales", async () => {
	expect((await list(newcomer)).text).toContain("no orders yet");
	expect((await summary(newcomer, "month")).text).toContain("no sales data yet");
});

it("never shows another company's orders, even with that company's cursor", async () => {
	const { nextCursor } = await list(ali, { limit: 5 });
	const omars = [
		await list(omar),
		await list(omar, { limit: 5, cursor: nextCursor }),
		await summary(omar, "customer"),
	];
	expect(JSON.stringify(omars)).not.toMatch(/"Ali Store"|100% Mart|Spice/);
	expect(ids(omars[0] as OrderPage)).toEqual([1]);
	const extra = { companyId: omar.companyId, org_id: omar.companyId };
	const alis = [await list(ali, { ...extra, limit: 50 }), await summary(ali, "product", extra), await summary(ali, "customer", extra)];
	expect(JSON.stringify(alis)).not.toMatch(/Secret|7777/);
});

it("keeps the largest page small enough for the model", async () => {
	const { orders, text, ...rest } = await list(ali, { limit: 50 });
	expect(orders).toHaveLength(45);
	// About 4 characters to a token, so under 4,000 tokens for text and data together.
	expect(JSON.stringify({ orders, text, rest }).length).toBeLessThan(16_000);
});
