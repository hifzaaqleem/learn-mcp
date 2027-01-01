import { Client } from "pg";

// All that a query function gets: it can run SQL, but not open, end or commit anything.
export type Database = Pick<Client, "query">;

// The only way the server reaches Neon. Each call opens its own connection and closes it,
// because a Worker can't share one between requests. That is cheap: it only goes to Hyperdrive,
// which keeps the real connections to Neon open and lends one out for each transaction.
//
// READ ONLY makes Postgres itself refuse a write, whatever the SQL says. The time limit is
// LOCAL, so it ends with the transaction and can't reach the connection's next user.
export async function withDatabase<T>(
	url: string,
	run: (db: Database) => Promise<T>,
): Promise<T> {
	const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
	// Without a listener, a dropped connection is an unhandled error that ends the request.
	client.on("error", (error) => console.error("database: connection lost", error.message));
	await client.connect();
	try {
		await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout = '10s'");
		const result = await run(client);
		await client.query("COMMIT");
		return result;
	} catch (error) {
		// If the connection is gone this fails too, and the first error is the useful one.
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		await client.end().catch(() => {});
	}
}
