// Brings a database up to date by running the files in db/migrations/ that it hasn't run yet,
// in number order. The database remembers them in its schema_migrations table.
//
//   npm run db:migrate         the branch in .dev.vars (step-05-dev)
//   npm run db:migrate:live    the branch in .dev.vars.production (step-05)
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { join, resolve } from "node:path";
import { Client, DatabaseError } from "pg";

// Neon has several addresses, and Node gives each only 250 ms to answer before trying the next.
// From far away that is sometimes too short, and then every address fails.
setDefaultAutoSelectFamilyAttemptTimeout(3_000);

const MIGRATIONS = join(import.meta.dirname, "../db/migrations");

// Any fixed number works, as long as every run asks for the same one.
const LOCK = 5_2026;

// Migrations need one steady session, which Neon's pooler doesn't give.
export function directUrl(pooled: string): string {
	const url = new URL(pooled);
	url.hostname = url.hostname.replace("-pooler.", ".");
	return url.href;
}

// For everything that runs in Node. A connection from home can drop while it is being opened, so
// it tries three times. That is safe, because no SQL has run yet: a query is never repeated.
export async function connect(databaseUrl: string): Promise<Client> {
	for (let attempt = 1; ; attempt++) {
		const client = new Client({
			connectionString: directUrl(databaseUrl),
			connectionTimeoutMillis: 8_000,
		});
		// A lost connection also fails the query that was running, which the caller sees.
		client.on("error", () => {});
		try {
			await client.connect();
			return client;
		} catch (error) {
			// Postgres itself said no, for example to a wrong password. Asking again won't help.
			if (error instanceof DatabaseError || attempt === 3) throw error;
		}
	}
}

async function readMigrations(folder: string) {
	const names = (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort();
	const numbers = new Set<string>();
	return Promise.all(
		names.map(async (name) => {
			const number = name.match(/^(\d{3})_[a-z0-9_]+\.sql$/)?.[1];
			if (!number) throw new Error(`${name}: name it like 001_create_customers.sql`);
			if (numbers.has(number)) throw new Error(`${name}: another file has the number ${number}`);
			numbers.add(number);
			// Git may change line endings on Windows. That isn't a change to the SQL.
			const sql = (await readFile(join(folder, name), "utf8")).replaceAll("\r\n", "\n");
			return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
		}),
	);
}

// Returns the names of the files it ran.
export async function migrate(databaseUrl: string, folder = MIGRATIONS): Promise<string[]> {
	const files = await readMigrations(folder);
	const client = await connect(databaseUrl);
	try {
		// A second run waits here until the first one has finished and disconnected.
		await client.query("SELECT pg_advisory_lock($1)", [LOCK]);
		await client.query(`
			CREATE TABLE IF NOT EXISTS schema_migrations (
				name text PRIMARY KEY,
				checksum text NOT NULL,
				applied_at timestamptz NOT NULL DEFAULT now()
			)`);
		const { rows: applied } = await client.query<{ name: string; checksum: string }>(
			`SELECT name, checksum FROM schema_migrations ORDER BY name COLLATE "C"`,
		);

		// What already ran must be exactly the first files here, or databases would drift apart.
		applied.forEach(({ name, checksum }, i) => {
			if (files[i]?.name !== name) {
				throw new Error(`${name} already ran here, but it was removed, or a file was added before it.`);
			}
			if (files[i].checksum !== checksum) {
				throw new Error(`${name} already ran here and was edited since. Undo that, and add a new file.`);
			}
		});

		const pending = files.slice(applied.length);
		for (const { name, sql, checksum } of pending) {
			// Together in one transaction: the change and its record both happen, or neither does.
			await client.query("BEGIN");
			try {
				await client.query(sql);
				await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
					name,
					checksum,
				]);
				await client.query("COMMIT");
			} catch (error) {
				await client.query("ROLLBACK").catch(() => {});
				throw new Error(`${name} failed and was undone: ${(error as Error).message}`, {
					cause: error,
				});
			}
		}
		return pending.map(({ name }) => name);
	} finally {
		await client.end().catch(() => {});
	}
}

// Only when run as a command, not when a test imports it.
if (resolve(process.argv[1] ?? "") === import.meta.filename) {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error("DATABASE_URL is missing. See .dev.vars.example.");
		process.exit(1);
	}
	// The host says which branch this is. The rest of the address holds the password.
	console.log(`Database: ${new URL(directUrl(url)).hostname}`);
	try {
		const ran = await migrate(url);
		console.log(ran.length ? `Applied:\n${ran.map((name) => `  ${name}`).join("\n")}` : "Already up to date.");
	} catch (error) {
		// A refused connection has no message, only a code.
		const { message, code } = error as Error & { code?: string };
		console.error(message || `Could not connect (${code}).`);
		process.exit(1);
	}
}
