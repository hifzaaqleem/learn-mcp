// In the Workers runtime, against this run's own Neon branch.
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { safeError, tenantDatabase } from "../../src/db.ts";
import { ctxFor, DEMO } from "../helpers.ts";

const forTenant = tenantDatabase(env.HYPERDRIVE.connectionString);
const ctx = ctxFor(DEMO);

it("reads from Neon, with values sent as parameters", async () => {
	const name = "O'Brien'; DROP TABLE schema_migrations; --";
	const { rows } = await forTenant(ctx, (db) =>
		db.query("SELECT $1::text AS name, current_setting('server_version_num')::int AS version", [name]),
	);
	expect(rows[0].name).toBe(name);
	expect(rows[0].version).toBeGreaterThanOrEqual(180000);
});

it("runs calls at the same time without mixing them up", async () => {
	const numbers = Array.from({ length: 10 }, (_, i) => i);
	const answers = await Promise.all(
		numbers.map((n) =>
			forTenant(ctx, async (db) => (await db.query("SELECT $1::int AS n", [n])).rows[0].n),
		),
	);
	expect(answers).toEqual(numbers);
});

it.each(["CREATE TABLE oops (id int)", "DELETE FROM schema_migrations"])(
	"refuses a write: %s",
	async (sql) => {
		await expect(forTenant(ctx, (db) => db.query(sql))).rejects.toThrow(
			"read-only transaction",
		);
	},
);

it("sets a time limit on every query", async () => {
	const { rows } = await forTenant(ctx, (db) => db.query("SHOW statement_timeout"));
	expect(rows[0].statement_timeout).toBe("10s");
});

it("fails only the call whose connection dropped", async () => {
	// forTenant may log the drop. Keep it out of the test output.
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	await expect(
		forTenant(ctx, (db) => db.query("SELECT pg_terminate_backend(pg_backend_pid())")),
	).rejects.toThrow();
	log.mockRestore();
	const { rows } = await forTenant(ctx, (db) => db.query("SELECT 1 AS one"));
	expect(rows[0].one).toBe(1);
});

it("sets the company for this transaction, from the identity", async () => {
	const { rows } = await forTenant(ctxFor({ ...DEMO, companyId: "it's another" }), (db) =>
		db.query("SELECT current_setting('app.tenant_id') AS company"),
	);
	expect(rows[0].company).toBe("it's another");
});

it("opens nothing without a verified identity", async () => {
	const run = vi.fn();
	await expect(forTenant({}, run)).rejects.toThrow("no verified identity");
	expect(run).not.toHaveBeenCalled();
});

it("keeps customers' data out of the text for the logs", async () => {
	const error = await forTenant(ctx, (db) => db.query("SELECT 'Secret Customer'::int")).catch((error) => error);
	// Postgres itself does repeat the value.
	expect(error.message).toContain("Secret Customer");
	expect(safeError(error)).toBe("error code 22P02");
});
