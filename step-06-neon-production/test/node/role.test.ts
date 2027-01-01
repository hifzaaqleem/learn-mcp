// What the server's role can't do, whatever SQL it is given. It connects as that role.
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { connect } from "../../scripts/migrate.ts";

let client: Client;
beforeAll(async () => {
	client = await connect(inject("appDatabaseUrl"));
});
afterAll(() => client.end());
beforeEach(async () => {
	await client.query("BEGIN");
});
afterEach(async () => {
	await client.query("ROLLBACK");
});

it("can't skip row-level security, and has no other special right", async () => {
	const { rows } = await client.query(`
		SELECT rolname, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb, rolreplication
		FROM pg_roles WHERE rolname = current_user`);
	expect(rows).toEqual([
		{
			rolname: "stockroom_app",
			rolbypassrls: false,
			rolsuper: false,
			rolcreaterole: false,
			rolcreatedb: false,
			rolreplication: false,
		},
	]);
	// A member of a stronger role could switch to it.
	const { rows: memberOf } = await client.query(
		"SELECT rolname FROM pg_roles WHERE rolname <> current_user AND pg_has_role(current_user, oid, 'MEMBER')",
	);
	expect(memberOf).toEqual([]);
});

// Reads every table there is, so a new one fails this test until its rights are decided here.
it("has exactly the rights that the tools need, on every table", async () => {
	const { rows } = await client.query<{ name: string; rights: string[] }>(`
		SELECT relnamespace::regnamespace || '.' || relname AS name,
			array(
				SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p
				WHERE has_table_privilege(pg_class.oid, p)
			) AS rights
		FROM pg_class
		WHERE relkind IN ('r', 'p', 'v', 'm', 'f') AND relnamespace::regnamespace::text IN ('public', 'staging')`);
	expect(Object.fromEntries(rows.map(({ name, rights }) => [name, rights]))).toEqual({
		"public.customers": ["SELECT"],
		"public.categories": ["SELECT"],
		"public.products": ["SELECT"],
		"public.orders": ["SELECT", "INSERT"],
		"public.order_items": ["SELECT", "INSERT"],
		"staging.flat_sales": ["SELECT"],
		"public.schema_migrations": [],
	});
});

it.each([
	"CREATE TABLE oops (id int)",
	"CREATE TABLE staging.oops (id int)",
	"CREATE SCHEMA oops",
	"ALTER TABLE orders ADD oops int",
	"DROP TABLE orders",
	"TRUNCATE order_items",
	"UPDATE products SET list_price = 1",
	"DELETE FROM order_items",
	"ALTER ROLE stockroom_app BYPASSRLS",
])("is refused: %s", async (sql) => {
	// 42501 is Postgres's "insufficient privilege", so no other failure can pass for a refusal.
	await expect(client.query(sql)).rejects.toMatchObject({ code: "42501" });
});
