import type { ServerContext } from "@modelcontextprotocol/server";
import { Client } from "pg";
import { getIdentity, type Identity } from "./identity.ts";

// All that a query function gets: it can run SQL, but not open, end or commit anything.
export type Database = Pick<Client, "query">;

export type ForTenant = ReturnType<typeof tenantDatabase>;

// Before COMMIT, any failure means that nothing was saved. If COMMIT itself fails, Postgres may have
// saved everything and only the answer got lost. So a caller that writes must not simply try again.
export class CommitError extends Error {}

// What may go into the logs about a failure. Postgres puts values into its messages, such as a
// customer's name or a whole row, so for its errors only the code is safe. Look it up at
// https://www.postgresql.org/docs/current/errcodes-appendix.html
export function safeError(error: unknown): string {
	if (error instanceof CommitError) return `${error.message} Cause: ${safeError(error.cause)}`;
	const { code, message } = error as { code?: unknown; message?: unknown };
	return typeof code === "string" ? `error code ${code}` : String(message ?? "unknown error");
}

// Makes forTenant, the only way the server reaches Neon. Each call opens its own connection and
// closes it, because a Worker can't share one between requests. That is cheap: it only goes to
// Hyperdrive, which keeps the real connections open and lends one out for each transaction.
export function tenantDatabase(url: string) {
	// Runs a tool's queries for the signed-in user's company, in one transaction: all of it is
	// saved, or none of it. Unless the caller asks for "write", Postgres itself refuses a write.
	//
	// The company comes from the verified token in ctx, and row-level security then shows only its
	// rows. This setting and the time limit last for one transaction (true, and LOCAL), so they
	// can't reach the next user of the same connection, who may be from another company.
	return async function forTenant<T>(
		ctx: Pick<ServerContext, "http">,
		run: (db: Database, identity: Identity) => Promise<T>,
		mode: "read" | "write" = "read",
	): Promise<T> {
		const identity = getIdentity(ctx);
		const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
		// Without a listener, a dropped connection is an unhandled error that ends the request.
		client.on("error", (error) => console.error("database: connection lost,", safeError(error)));
		await client.connect();
		try {
			await client.query(
				`BEGIN ${mode === "write" ? "READ WRITE" : "READ ONLY"}; SET LOCAL statement_timeout = '10s'`,
			);
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [identity.companyId]);
			const result = await run(client, identity);
			await client.query("COMMIT").catch((cause) => {
				throw new CommitError("The connection failed during COMMIT.", { cause });
			});
			return result;
		} catch (error) {
			// If the connection is gone this fails too, and the first error is the useful one.
			await client.query("ROLLBACK").catch(() => {});
			throw error;
		} finally {
			await client.end().catch(() => {});
		}
	};
}
