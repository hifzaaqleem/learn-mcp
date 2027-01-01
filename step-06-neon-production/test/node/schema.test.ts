import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { connect } from "../../scripts/migrate.ts";
import { seedCompany } from "../../scripts/seed-company.ts";

// One connection for all these tests, each in a transaction that is undone. With a connection
// each, one that dropped halfway left its rows locked, and the next tests waited for them.
let client: Client;
beforeAll(async () => {
	client = await connect(inject("databaseUrl"));
});
afterAll(() => client.end());
beforeEach(async () => {
	await client.query("BEGIN");
});
afterEach(async () => {
	await client.query("ROLLBACK");
});

const one = async (sql: string, values: unknown[] = []) => (await client.query(sql, values)).rows[0];

const COUNTS = `
	SELECT
		(SELECT count(*)::int FROM customers WHERE org_id = $1) AS customers,
		(SELECT count(*)::int FROM categories WHERE org_id = $1) AS categories,
		(SELECT count(*)::int FROM products WHERE org_id = $1) AS products,
		(SELECT count(*)::int FROM orders WHERE org_id = $1) AS orders,
		(SELECT count(*)::int FROM order_items WHERE org_id = $1) AS items,
		(SELECT sum(quantity * unit_price)::int FROM order_items WHERE org_id = $1) AS total`;

// Counted when the spreadsheet was made up, not read back from these tables.
const EXPECTED = { customers: 8, categories: 5, products: 12, orders: 94, items: 184, total: 4077640 };

it("moves every order line, and no money is lost or doubled", async () => {
	expect(await one(COUNTS, ["demo"])).toEqual(EXPECTED);
});

it("keeps the newest city, and the price of each sale", async () => {
	const { city } = await one("SELECT city FROM customers WHERE name = 'Bismillah Traders' AND org_id = 'demo'");
	expect(city).toBe("Faisalabad");
	const rice = await one(`
		SELECT list_price::int, min(unit_price)::int AS before, max(unit_price)::int AS after
		FROM products JOIN order_items USING (org_id, product_id)
		WHERE org_id = 'demo' AND name = 'Basmati Rice 5kg' GROUP BY list_price`);
	expect(rice).toEqual({ list_price: 2000, before: 1850, after: 2000 });
});

it("no longer has the three anomalies", async () => {
	const update = await client.query(
		"UPDATE customers SET email = 'new@cliftonmart.example' WHERE org_id = 'demo' AND name = 'Clifton Mart'",
	);
	expect(update.rowCount).toBe(1);

	await client.query(
		"INSERT INTO products (org_id, category_id, name, list_price) SELECT org_id, category_id, 'Honey 500g', 950 FROM categories WHERE org_id = 'demo' AND name = 'Grains'",
	);

	await client.query("DELETE FROM order_items WHERE org_id = 'demo' AND order_id = 1066");
	await client.query("DELETE FROM orders WHERE org_id = 'demo' AND order_id = 1066");
	const saffron = await client.query("SELECT 1 FROM products WHERE org_id = 'demo' AND name = 'Saffron 1g'");
	expect(saffron.rowCount).toBe(1);
});

const CHECK = "23514";
const NOT_NULL = "23502";
const DUPLICATE = "23505";
const FOREIGN_KEY = "23503";

it.each([
	["a negative quantity", "INSERT INTO order_items VALUES ('a', 1, 2, -3, 10)", CHECK],
	["a quantity of zero", "INSERT INTO order_items VALUES ('a', 1, 2, 0, 10)", CHECK],
	["a negative price", "INSERT INTO order_items VALUES ('a', 1, 2, 1, -10)", CHECK],
	["a missing price", "INSERT INTO order_items VALUES ('a', 1, 2, 1, NULL)", NOT_NULL],
	["a missing company", "INSERT INTO customers (name, email, city) VALUES ('X', 'x@x.example', 'Lahore')", NOT_NULL],
	["a second customer with the same email", "INSERT INTO customers (org_id, name, email, city) VALUES ('a', 'X', 'a@a.example', 'Lahore')", DUPLICATE],
	["the same product twice in an order", "INSERT INTO order_items VALUES ('a', 1, 1, 5, 10)", DUPLICATE],
	["an order for a customer who doesn't exist", "INSERT INTO orders VALUES ('a', 2, 99, '2026-01-01')", FOREIGN_KEY],
	["an order for another company's customer", "INSERT INTO orders VALUES ('a', 2, 7, '2026-01-01')", FOREIGN_KEY],
	["another company's product in an order", "INSERT INTO order_items VALUES ('a', 1, 7, 5, 10)", FOREIGN_KEY],
	["deleting a customer who has orders", "DELETE FROM customers WHERE org_id = 'a'", FOREIGN_KEY],
])("refuses %s", async (_, sql, code) => {
	// Company b owns customer 7 and product 7. Company a has neither.
	await client.query(`
		INSERT INTO customers VALUES ('a', 1, 'A', 'a@a.example', 'Karachi'), ('b', 7, 'B', 'b@b.example', 'Karachi');
		INSERT INTO categories VALUES ('a', 1, 'Food'), ('b', 1, 'Food');
		INSERT INTO products VALUES ('a', 1, 1, 'Rice', 10), ('a', 2, 1, 'Flour', 10), ('b', 7, 1, 'Rice', 10);
		INSERT INTO orders VALUES ('a', 1, 1, '2026-01-01');
		INSERT INTO order_items VALUES ('a', 1, 1, 5, 10);`);
	await expect(client.query(sql)).rejects.toMatchObject({ code });
});

it("copies the demo sales to a company once, and leaves the demo alone", async () => {
	const company = crypto.randomUUID();
	expect(await seedCompany(inject("databaseUrl"), company)).toBe(true);
	expect(await seedCompany(inject("databaseUrl"), company)).toBe(false);
	expect(await one(COUNTS, [company])).toEqual(EXPECTED);
	expect(await one(COUNTS, ["demo"])).toEqual(EXPECTED);
	const flat = await one("SELECT count(*)::int AS rows FROM staging.flat_sales WHERE org_id = $1", [company]);
	expect(flat.rows).toBe(178);
});
