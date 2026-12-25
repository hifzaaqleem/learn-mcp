// In Node, where the runner runs. Each test has its own empty database on this run's branch.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { beforeEach, expect, inject, it, onTestFinished } from "vitest";
import { directUrl, migrate } from "../../scripts/migrate.ts";

let url: string;
let folder: string;

async function query(databaseUrl: string, sql: string) {
	const client = new Client({ connectionString: directUrl(databaseUrl) });
	await client.connect();
	try {
		return (await client.query(sql)).rows;
	} finally {
		await client.end();
	}
}

const write = (name: string, sql: string) => writeFile(join(folder, name), sql);
const recorded = async () =>
	(await query(url, "SELECT name FROM schema_migrations ORDER BY name")).map(({ name }) => name);

beforeEach(async () => {
	const name = `runner_${crypto.randomUUID().slice(0, 8)}`;
	await query(inject("databaseUrl"), `CREATE DATABASE ${name}`);
	const own = new URL(inject("databaseUrl"));
	own.pathname = `/${name}`;
	url = own.href;
	folder = await mkdtemp(join(tmpdir(), "migrations-"));
	onTestFinished(() => rm(folder, { recursive: true }));
});

it("runs new files once, in order", async () => {
	await write("002_add_city.sql", "ALTER TABLE shops ADD city text;");
	await write("001_shops.sql", "CREATE TABLE shops (id int);");
	expect(await migrate(url, folder)).toEqual(["001_shops.sql", "002_add_city.sql"]);
	expect(await migrate(url, folder)).toEqual([]);

	await write("003_add_phone.sql", "ALTER TABLE shops ADD phone text;");
	expect(await migrate(url, folder)).toEqual(["003_add_phone.sql"]);
	expect(await recorded()).toHaveLength(3);
});

it("undoes all of a file that fails, and stops there", async () => {
	await write("001_shops.sql", "CREATE TABLE shops (id int);");
	await write("002_broken.sql", "CREATE TABLE half (id int); INSERT INTO nowhere VALUES (1);");
	await write("003_later.sql", "CREATE TABLE later (id int);");
	await expect(migrate(url, folder)).rejects.toThrow("002_broken.sql failed and was undone");
	expect(await recorded()).toEqual(["001_shops.sql"]);
	const tables = await query(url, "SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
	expect(tables.map(({ tablename }) => tablename).sort()).toEqual(["schema_migrations", "shops"]);
});

it("refuses a file that was edited after it ran, but not new line endings", async () => {
	await write("001_shops.sql", "CREATE TABLE shops (\n id int\n);");
	await migrate(url, folder);
	await write("001_shops.sql", "CREATE TABLE shops (\r\n id int\r\n);");
	expect(await migrate(url, folder)).toEqual([]);
	await write("001_shops.sql", "CREATE TABLE shops (id bigint);");
	await expect(migrate(url, folder)).rejects.toThrow("was edited since");
});

it("refuses a file that was removed, or added before one that ran", async () => {
	await write("002_shops.sql", "CREATE TABLE shops (id int);");
	await migrate(url, folder);
	await write("001_late.sql", "CREATE TABLE late (id int);");
	await expect(migrate(url, folder)).rejects.toThrow("a file was added before it");
	await rm(join(folder, "001_late.sql"));
	await rm(join(folder, "002_shops.sql"));
	await expect(migrate(url, folder)).rejects.toThrow("it was removed");
});

it("lets only one of two runs at the same time do the work", async () => {
	await write("001_shops.sql", "CREATE TABLE shops (id int);");
	const ran = await Promise.all([migrate(url, folder), migrate(url, folder)]);
	expect(ran.flat()).toEqual(["001_shops.sql"]);
});
