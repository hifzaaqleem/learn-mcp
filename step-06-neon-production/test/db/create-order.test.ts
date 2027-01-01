// create_order on a real Neon branch, as the server's own role: what it saves, what it refuses,
// and that a failure halfway leaves nothing behind.
import { env, exports } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, expect, inject, it, vi } from "vitest";
import { CommitError, type Database, tenantDatabase } from "../../src/db.ts";
import type { Identity } from "../../src/identity.ts";
import { createOrder, type OrderPage, type SavedOrder } from "../../src/orders.ts";
import { addMember, applyMigrations, ctxFor, makeToken, mcpRequest } from "../helpers.ts";

const SHOP = `
	INSERT INTO customers VALUES
		($1, 1, 'Ali Store', 'ali@x.example', 'Karachi'),
		($1, 2, 'City Mart', 'lahore@x.example', 'Lahore'), ($1, 3, 'City Mart', 'multan@x.example', 'Multan');
	INSERT INTO categories VALUES ($1, 1, 'Food');
	INSERT INTO products VALUES ($1, 1, 1, 'Basmati Rice 5kg', 2000), ($1, 2, 1, 'Green Tea 200g', 450.50), ($1, 3, 1, 'Black Tea 200g', 400);`;
const OTHER_SHOP = `
	INSERT INTO customers VALUES ($1, 1, 'Secret Store', 'secret@x.example', 'Secret City');
	INSERT INTO categories VALUES ($1, 1, 'Food');
	INSERT INTO products VALUES ($1, 1, 1, 'Secret Rice', 7777);`;

let ali: Identity;
let omar: Identity;

async function asOwner(sql: string, who: Identity) {
	const client = new Client({ connectionString: inject("databaseUrl") });
	// In the Workers runtime, closing a connection can fail its last read.
	client.on("error", () => {});
	await client.connect();
	// The ID is a UUID that this test made up, so it is safe to put it in the text.
	const result = await client.query(sql.replaceAll("$1", `'${who.companyId}'`));
	await client.end();
	return result;
}

beforeAll(async () => {
	await applyMigrations();
	// A member, not an admin: Stockroom's staff record the orders.
	ali = await addMember("member");
	omar = await addMember("admin");
	await asOwner(SHOP, ali);
	await asOwner(OTHER_SHOP, omar);
}, 30_000);

async function call<T>(who: Identity, name: string, args: object) {
	const response = await exports.default.fetch(
		mcpRequest("tools/call", { name, arguments: args }, { token: await makeToken(who) }),
	);
	const { result } = (await response.json()) as {
		result: { isError?: boolean; content: { text: string }[]; structuredContent: T };
	};
	return { ...result.structuredContent, isError: result.isError, text: result.content[0]?.text ?? "" };
}
const create = (who: Identity, order: object) => call<SavedOrder>(who, "create_order", order);
const countOrders = async (who: Identity) => (await call<OrderPage>(who, "list_orders", {})).total.orders;
const RICE = [{ product: "Basmati Rice 5kg", quantity: 2 }];

it("saves the order with its lines, at the list price, and list_orders finds it", async () => {
	const saved = await create(ali, {
		customer: "ali store",
		orderDate: "2026-12-01",
		items: [...RICE, { product: "GREEN TEA 200G", quantity: 3 }],
	});
	expect(saved).toMatchObject({
		orderDate: "2026-12-01",
		customer: "Ali Store",
		city: "Karachi",
		items: [
			{ product: "Basmati Rice 5kg", quantity: 2, unitPrice: 2000, amount: 4000 },
			{ product: "Green Tea 200g", quantity: 3, unitPrice: 450.5, amount: 1351.5 },
		],
		total: 5351.5,
	});
	expect(saved.orderId).toBeGreaterThan(10000);
	expect(saved.text).toContain(`Saved order ${saved.orderId}`);
	const { orders } = await call<OrderPage>(ali, "list_orders", { from: "2026-12-01", to: "2026-12-01" });
	expect(orders).toMatchObject([{ orderId: saved.orderId, itemCount: 2, total: 5351.5 }]);
});

it("keeps the price of the day when the list price changes later", async () => {
	const { orderId } = await create(ali, { customer: "ali@x.example", orderDate: "2026-12-02", items: RICE });
	await asOwner("UPDATE products SET list_price = 2500 WHERE org_id = $1 AND product_id = 1", ali);
	try {
		const { orders } = await call<OrderPage>(ali, "list_orders", { from: "2026-12-02", to: "2026-12-02" });
		expect(orders).toMatchObject([{ orderId, total: 4000 }]);
		expect((await create(ali, { customer: "Ali Store", items: RICE })).total).toBe(5000);
	} finally {
		await asOwner("UPDATE products SET list_price = 2000 WHERE org_id = $1 AND product_id = 1", ali);
	}
});

it("uses today in Pakistan when no date is given", async () => {
	const { orderDate } = await create(ali, { customer: "Ali Store", items: RICE });
	expect(orderDate).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format());
});

it.each([
	["part of a customer's name", { customer: "Ali", items: RICE }, ['no customer "Ali"', '"Ali Store"']],
	["two customers with one name", { customer: "City Mart", items: RICE }, ["Lahore, Multan", "email address"]],
	["part of a product's name", { customer: "Ali Store", items: [{ product: "Tea", quantity: 1 }] }, ['"Black Tea 200g", "Green Tea 200g"', "Ask the user"]],
	["a product twice", { customer: "Ali Store", items: [...RICE, ...RICE] }, ["listed twice"]],
	["a future date", { customer: "Ali Store", items: RICE, orderDate: "2999-01-01" }, ["in the future"]],
	[
		"everything wrong at once",
		{ customer: "Nobody", items: [{ product: "Nothing", quantity: 1 }], orderDate: "2999-01-01" },
		["in the future", 'no customer "Nobody"', 'no product "Nothing"', "slow_products"],
	],
])("refuses %s, saves nothing and says what to fix", async (_, order, hints) => {
	const before = await countOrders(ali);
	const refused = await create(ali, order);
	expect(refused.isError).toBe(true);
	expect(refused.text).toContain("Nothing was saved");
	for (const hint of hints) expect(refused.text).toContain(hint);
	expect(await countOrders(ali)).toBe(before);
});

it("treats another company's customer and product like ones that don't exist", async () => {
	const order = (name: string) => ({ customer: `${name} Store`, items: [{ product: `${name} Rice`, quantity: 1 }] });
	// "Secret" exists in Omar's company, "Madeup" in none. Only the name itself may differ.
	const [secret, madeUp] = [await create(ali, order("Secret")), await create(ali, order("Madeup"))];
	expect(secret.isError).toBe(true);
	expect(secret.text.replaceAll("Secret", "Madeup")).toBe(madeUp.text);
	expect(await countOrders(omar)).toBe(0);
});

// The real createOrder, except that something happens just before the lines are saved.
const halfway = (happens: (db: Database) => Promise<unknown>) =>
	tenantDatabase(env.HYPERDRIVE.connectionString)(
		ctxFor(ali),
		(db) => {
			const query = async (sql: string, values?: unknown[]) => {
				if (sql.includes("INSERT INTO order_items")) {
					// The order is there, inside this transaction. Otherwise this would test nothing.
					const { rows } = await db.query("SELECT 1 FROM orders WHERE org_id = $1 AND order_date = '2026-12-24'", [ali.companyId]);
					expect(rows).toHaveLength(1);
					await happens(db);
				}
				return db.query(sql, values);
			};
			return createOrder({ query } as unknown as Database, ali, { customer: "Ali Store", items: RICE, orderDate: "2026-12-24" });
		},
		"write",
	);

it.each([
	["Postgres refuses a line", (db: Database) => db.query("SELECT 1 / 0")],
	["the connection drops", (db: Database) => db.query("SELECT pg_terminate_backend(pg_backend_pid())")],
])("leaves no order behind when %s after the order was inserted", async (_, happens) => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const error = await halfway(happens).catch((error: unknown) => error);
	log.mockRestore();
	expect(error).toBeInstanceOf(Error);
	// Not at COMMIT, so the tool may say that nothing was saved.
	expect(error).not.toBeInstanceOf(CommitError);
	const { total } = await call<OrderPage>(ali, "list_orders", { from: "2026-12-24", to: "2026-12-24" });
	expect(total.orders).toBe(0);
});

it("tells a failure at COMMIT apart, because then nobody knows if it was saved", async () => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	const error = await tenantDatabase(env.HYPERDRIVE.connectionString)(
		ctxFor(ali),
		async (db) => {
			// Not awaited, so the connection is gone when COMMIT is sent.
			db.query("SELECT pg_terminate_backend(pg_backend_pid())").catch(() => {});
		},
		"write",
	).catch((error: unknown) => error);
	log.mockRestore();
	expect(error).toBeInstanceOf(CommitError);
});
