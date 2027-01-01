import type { Client } from "pg";
import { connect } from "../../scripts/migrate.ts";

// The server's own helper is read-only, so tests that write use this one.
export async function withClient<T>(databaseUrl: string, run: (client: Client) => Promise<T>) {
	const client = await connect(databaseUrl);
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}
