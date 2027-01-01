// Gives each test run its own Neon branch: created before the tests, deleted after them.
// It starts from the project's default branch, which stays empty, so every run also proves
// that the migrations work on a fresh branch.
import type { TestProject } from "vitest/node";
import { connect, migrate } from "../scripts/migrate.ts";

declare module "vitest" {
	interface ProvidedContext {
		// As the owner, for migrations and test data.
		databaseUrl: string;
		// As stockroom_app, the role that the server uses.
		appDatabaseUrl: string;
	}
}

// Not a secret: it's no use without the key.
const PROJECT = "https://console.neon.tech/api/v2/projects/flat-violet-74204051";

interface CreatedBranch {
	branch: { id: string };
	connection_uris: { connection_uri: string }[];
	operations: { id: string }[];
}

export default async function setup(project: TestProject) {
	// "npm run test:worker" needs no database.
	if (project.vitest.projects.every(({ name }) => name === "worker")) return;

	try {
		process.loadEnvFile(".env");
	} catch {
		// No file. The key may still be set in the environment.
	}
	const key = process.env.NEON_API_KEY;
	if (!key) {
		throw new Error(
			"The database tests need NEON_API_KEY in .env (see .env.example). To run only the tests that need no database: npm run test:worker",
		);
	}

	async function neon<T>(method: string, path: string, body?: object): Promise<T> {
		const response = await fetch(PROJECT + path, {
			method,
			headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
			body: body && JSON.stringify(body),
		});
		// Only the status: an answer can hold a password.
		if (!response.ok) throw new Error(`Neon: ${method} ${path} answered ${response.status}`);
		return (await response.json()) as T;
	}

	// If this run crashes before it can clean up, Neon deletes the branch after an hour.
	const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
	const created = await neon<CreatedBranch>("POST", "/branches", {
		branch: { name: `test-${crypto.randomUUID().slice(0, 8)}`, expires_at: expires },
		endpoints: [{ type: "read_write" }],
	});
	// Only ever the branch made above.
	const remove = () => neon("DELETE", `/branches/${created.branch.id}`);

	try {
		for (const { id } of created.operations) {
			const deadline = Date.now() + 60_000;
			for (;;) {
				const { operation } = await neon<{ operation: { status: string } }>("GET", `/operations/${id}`);
				if (operation.status === "finished") break;
				if (["failed", "error", "cancelled"].includes(operation.status) || Date.now() > deadline) {
					throw new Error(`Neon could not start the test branch (${operation.status}).`);
				}
				await new Promise((resolve) => setTimeout(resolve, 500));
			}
		}
		const address = created.connection_uris[0]?.connection_uri;
		if (!address) throw new Error("Neon gave no address for the test branch.");
		const url = new URL(address);
		// Without Neon's pooler, because Hyperdrive does that job for the live server.
		url.hostname = url.hostname.replace("-pooler.", ".");
		url.searchParams.set("sslmode", "verify-full");
		await migrate(url.href);
		project.provide("databaseUrl", url.href);

		// The migration gave the role a password that nobody knows. This one is for this branch only.
		const app = new URL(url);
		app.username = "stockroom_app";
		app.password = `Aa1-${crypto.randomUUID()}`;
		const owner = await connect(url.href);
		try {
			await owner.query(`ALTER ROLE stockroom_app PASSWORD '${app.password}'`);
		} finally {
			await owner.end();
		}
		project.provide("appDatabaseUrl", app.href);
	} catch (error) {
		await remove();
		throw error;
	}
	return async () => {
		await remove();
	};
}
