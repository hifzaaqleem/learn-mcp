// The data matrix, part 1: one company against every table. Part 2, every tool, is in
// test/db/tool-matrix.test.ts.
//
// The server's role may do very little, which would hide a wrong policy. So this uses a role that
// may read and write everything, and then only row-level security keeps the companies apart.
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { connect } from "../../scripts/migrate.ts";
import { seedCompany } from "../../scripts/seed-company.ts";
import { withClient } from "./query.ts";

const TABLES = ["customers", "categories", "products", "orders", "order_items", "staging.flat_sales"];
const MINE = crypto.randomUUID();
const THEIRS = crypto.randomUUID();

const rowsFor = (company: string) => `
	INSERT INTO customers VALUES ('${company}', 1, 'A', 'a@a.example', 'Karachi');
	INSERT INTO categories VALUES ('${company}', 1, 'Food');
	INSERT INTO products VALUES ('${company}', 1, 1, 'Rice', 10);
	INSERT INTO orders VALUES ('${company}', 1, 1, '2026-01-01');
	INSERT INTO order_items VALUES ('${company}', 1, 1, 5, 10);
	INSERT INTO staging.flat_sales VALUES ('${company}', 1, 1, '2026-01-01', 'A', 'a@a.example', 'Karachi', 'Rice', 'Food', '5', '10');`;

let probeUrl: string;
let client: Client;
const actAs = (company: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [company]);
const companiesIn = async (table: string) =>
	(await client.query(`SELECT DISTINCT org_id FROM ${table}`)).rows.map(({ org_id }) => org_id);

beforeAll(async () => {
	const url = new URL(inject("databaseUrl"));
	const password = `Aa1-${crypto.randomUUID()}`;
	await withClient(url.href, async (owner) => {
		await owner.query(rowsFor(MINE) + rowsFor(THEIRS));
		await owner.query(`
			CREATE ROLE matrix_probe LOGIN NOBYPASSRLS PASSWORD '${password}';
			GRANT USAGE ON SCHEMA public, staging TO matrix_probe;
			GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(", ")} TO matrix_probe;`);
	});
	url.username = "matrix_probe";
	url.password = password;
	probeUrl = url.href;
	client = await connect(probeUrl);
});
afterAll(() => client?.end());
beforeEach(async () => {
	await client.query("BEGIN");
});
afterEach(async () => {
	await client.query("ROLLBACK");
});

it("covers every table that has a company, and each has the same forced policy", async () => {
	const { rows } = await client.query(`
		SELECT format('%s%s', CASE WHEN n.nspname = 'public' THEN '' ELSE n.nspname || '.' END, c.relname) AS name,
			c.relrowsecurity AND c.relforcerowsecurity AS forced,
			(SELECT json_agg(json_build_array(p.polcmd, p.polroles, pg_get_expr(p.polqual, c.oid), pg_get_expr(p.polwithcheck, c.oid)))
				FROM pg_policy AS p WHERE p.polrelid = c.oid) AS policies
		FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
		WHERE c.relkind IN ('r', 'p') AND EXISTS (
			SELECT 1 FROM pg_attribute WHERE attrelid = c.oid AND attname = 'org_id' AND NOT attisdropped
		)`);
	expect(rows.map(({ name }) => name).sort()).toEqual([...TABLES].sort());
	const own = "(org_id = current_setting('app.tenant_id'::text, true))";
	// * is every command, and role 0 is everybody.
	for (const { name, forced, policies } of rows) {
		expect({ name, forced, policies }).toEqual({ name, forced: true, policies: [["*", ["0"], own, own]] });
	}
});

describe.each(TABLES)("%s", (table) => {
	it("shows only the company's own rows, and nothing when no company is set", async () => {
		expect(await companiesIn(table)).toEqual([]);
		await actAs(MINE);
		expect(await companiesIn(table)).toEqual([MINE]);
		// Used before and then reset, the setting is '' and no longer missing. Still nothing.
		await client.query("COMMIT; BEGIN");
		expect(await companiesIn(table)).toEqual([]);
	});

	it("can't change or delete another company's rows", async () => {
		await actAs(MINE);
		expect((await client.query(`UPDATE ${table} SET org_id = org_id WHERE org_id = $1`, [THEIRS])).rowCount).toBe(0);
		await client.query("SET CONSTRAINTS ALL DEFERRED");
		expect((await client.query(`DELETE FROM ${table} WHERE org_id = $1`, [THEIRS])).rowCount).toBe(0);
	});

	it.each([
		["add a row to", `INSERT INTO ${table} SELECT (json_populate_record(t, json_build_object('org_id', $1::text))).* FROM ${table} AS t`],
		["move a row to", `UPDATE ${table} SET org_id = $1`],
	])("can't %s another company", async (_, sql) => {
		await actAs(MINE);
		await expect(client.query(sql, [THEIRS])).rejects.toMatchObject({
			code: "42501",
			message: expect.stringContaining("row-level security"),
		});
	});
});

it("lets the seed script work under the policies, without a role that skips them", async () => {
	const company = crypto.randomUUID();
	expect(await seedCompany(probeUrl, company)).toBe(true);
	expect(await seedCompany(probeUrl, company)).toBe(false);
	await actAs(company);
	const { rows } = await client.query("SELECT count(*)::int AS lines, sum(quantity * unit_price)::int AS total FROM order_items");
	expect(rows).toEqual([{ lines: 184, total: 4077640 }]);
});

// What row-level security doesn't cover. As the owner, so that the test can first make each
// problem itself, inside a transaction that is undone: a check that never finds anything proves
// nothing.
const WAYS_AROUND = `
	SELECT 'security definer function ' || p.oid::regprocedure AS problem FROM pg_proc AS p
	WHERE p.prosecdef AND has_function_privilege('stockroom_app', p.oid, 'EXECUTE')
		AND p.pronamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema')
	UNION ALL
	SELECT CASE relkind WHEN 'm' THEN 'materialized view ' ELSE 'view with its owner''s rights ' END || oid::regclass
	FROM pg_class
	WHERE relkind IN ('v', 'm') AND has_table_privilege('stockroom_app', oid, 'SELECT')
		AND relnamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema')
		AND NOT (relkind = 'v' AND coalesce(reloptions, '{}') && ARRAY['security_invoker=true', 'security_invoker=on'])
	UNION ALL
	SELECT role || ' may truncate ' || name FROM unnest(ARRAY['stockroom_app', 'neondb_owner']) AS role,
		unnest(ARRAY['${TABLES.join("','")}']) AS name
	WHERE has_table_privilege(role, name, 'TRUNCATE')
	ORDER BY problem`;

it("leaves no way around the policies, and would notice one", async () => {
	await withClient(inject("databaseUrl"), async (owner) => {
		const problems = async () => (await owner.query(WAYS_AROUND)).rows.map(({ problem }) => problem);
		expect(await problems()).toEqual([]);

		await owner.query(`BEGIN;
			CREATE FUNCTION leak() RETURNS SETOF orders LANGUAGE sql SECURITY DEFINER AS 'SELECT * FROM orders';
			CREATE VIEW leaky AS SELECT * FROM orders;
			CREATE VIEW fine WITH (security_invoker = true) AS SELECT * FROM orders;
			CREATE MATERIALIZED VIEW copied AS SELECT * FROM orders;
			GRANT SELECT ON leaky, fine, copied TO stockroom_app;
			GRANT TRUNCATE ON orders TO stockroom_app;`);
		expect(await problems()).toEqual([
			"materialized view copied",
			"security definer function leak()",
			"stockroom_app may truncate orders",
			"view with its owner's rights leaky",
		]);
		await owner.query("ROLLBACK");

		await expect(owner.query("TRUNCATE orders CASCADE")).rejects.toMatchObject({ code: "42501" });
	});
});
