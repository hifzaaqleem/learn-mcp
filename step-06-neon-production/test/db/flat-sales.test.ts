// The spreadsheet must really have the problems that the later migrations fix.
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { tenantDatabase } from "../../src/db.ts";
import { ctxFor, DEMO } from "../helpers.ts";

// Only the demo company: another test copies its rows to a second one.
const query = async (sql: string) =>
	(await tenantDatabase(env.HYPERDRIVE.connectionString)(ctxFor(DEMO), (db) => db.query(sql))).rows;

it("covers twelve full months", async () => {
	const months = await query(
		"SELECT DISTINCT to_char(order_date, 'YYYY-MM') AS month FROM staging.flat_sales WHERE org_id = 'demo' ORDER BY month",
	);
	expect(months).toHaveLength(12);
	expect(months[0].month).toBe("2025-12");
	expect(months[11].month).toBe("2026-11");
});

it("gives one customer two cities", async () => {
	expect(
		await query(`
			SELECT customer_name, array_agg(DISTINCT customer_city) AS cities FROM staging.flat_sales
			WHERE org_id = 'demo'
			GROUP BY customer_name HAVING count(DISTINCT customer_city) > 1`),
	).toEqual([{ customer_name: "Bismillah Traders", cities: ["Faisalabad", "Lahore"] }]);
});

it("puts several products in one cell, with as many categories, quantities and prices", async () => {
	const rows = await query("SELECT * FROM staging.flat_sales WHERE org_id = 'demo' AND product_name LIKE '%;%'");
	expect(rows).toHaveLength(6);
	for (const row of rows) {
		const products = row.product_name.split("; ").length;
		for (const column of ["category", "quantity", "unit_price"]) {
			expect(row[column].split("; ")).toHaveLength(products);
		}
	}
});
