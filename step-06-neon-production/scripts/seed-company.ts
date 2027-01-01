// Copies the demo company's sales to another company, so that a signed-in user sees them.
//
//   npm run db:seed -- <company id>         on the branch in .env.owner (step-06-dev)
//   npm run db:seed:live -- <company id>    on the branch in .env.owner.production (step-06)
import { resolve } from "node:path";
import { connect, directUrl } from "./migrate.ts";

const DEMO = "demo";

// A table comes after the tables it points to, or its foreign keys would refuse the rows.
const TABLES = {
	"staging.flat_sales":
		"row_no, order_id, order_date, customer_name, customer_email, customer_city, product_name, category, quantity, unit_price",
	customers: "customer_id, name, email, city",
	categories: "category_id, name",
	products: "product_id, category_id, name, list_price",
	orders: "order_id, customer_id, order_date",
	order_items: "order_id, product_id, quantity, unit_price",
};

// Returns false, and changes nothing, if the company already has sales data.
export async function seedCompany(databaseUrl: string, companyId: string): Promise<boolean> {
	const client = await connect(databaseUrl);
	try {
		await client.query("BEGIN");
		// Row-level security shows one company at a time, also to this script. So it reads the demo
		// rows as the demo company and adds them as the other one, all in the same transaction.
		const actAs = (id: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
		await actAs(companyId);
		const { rowCount } = await client.query("SELECT 1 FROM customers WHERE org_id = $1 LIMIT 1", [
			companyId,
		]);
		if (rowCount) return false;
		for (const [table, columns] of Object.entries(TABLES)) {
			await actAs(DEMO);
			// As text, because JavaScript would turn dates and exact decimals into something else.
			const { rows } = await client.query<{ copy: string }>(
				`SELECT coalesce(json_agg(source), '[]')::text AS copy FROM ${table} AS source WHERE org_id = $1`,
				[DEMO],
			);
			await actAs(companyId);
			await client.query(
				`INSERT INTO ${table} (org_id, ${columns})
				 SELECT $1, ${columns} FROM json_populate_recordset(NULL::${table}, $2::json)`,
				[companyId, rows[0]?.copy],
			);
		}
		await client.query("COMMIT");
		return true;
	} finally {
		// Without a COMMIT, closing the connection undoes everything.
		await client.end().catch(() => {});
	}
}

// Only when run as a command, not when a test imports it.
if (resolve(process.argv[1] ?? "") === import.meta.filename) {
	const url = process.env.DATABASE_URL;
	const companyId = process.argv[2]?.trim();
	if (!url || !companyId) {
		console.error("Needs DATABASE_URL and a company ID: npm run db:seed -- <company id>");
		process.exit(1);
	}
	console.log(`Database: ${new URL(directUrl(url)).hostname}`);
	try {
		const copied = await seedCompany(url, companyId);
		console.log(copied ? `Copied the demo sales to ${companyId}.` : `${companyId} already has sales data. Nothing changed.`);
	} catch (error) {
		// A refused connection has no message, only a code.
		const { message, code } = error as Error & { code?: string };
		console.error(message || `Could not connect (${code}).`);
		process.exit(1);
	}
}
