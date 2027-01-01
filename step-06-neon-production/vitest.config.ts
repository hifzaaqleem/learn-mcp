import { builtinModules } from "node:module";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations("./migrations");

// Made-up values, so the tests never depend on .dev.vars or a real Google client.
const testValues = {
	BETTER_AUTH_URL: "http://localhost",
	BETTER_AUTH_SECRET: "made-up-for-tests-0123456789-abcdefgh",
	GOOGLE_CLIENT_ID: "test-google-client",
	GOOGLE_CLIENT_SECRET: "test-google-secret",
	SSO_PROVIDER_ORIGINS: "https://login.acme.example",
};

// The test loader can't read pg, or an older XML library that the sso plugin loads, file by
// file. Bundling them first works. Node's own modules come from the Workers runtime.
const deps = {
	optimizer: {
		ssr: {
			enabled: true,
			// All together, so that they share one copy of Better Auth, as in the real build.
			include: [
				"better-auth",
				"better-auth/api",
				"better-auth/plugins",
				"@better-auth/cimd",
				"@better-auth/mcp",
				"@better-auth/oauth-provider",
				"@better-auth/sso",
				"pg",
			],
			rolldownOptions: {
				platform: "node" as const,
				external: [...builtinModules, /^node:/, /^cloudflare:/],
			},
		},
	},
};

export default defineConfig({
	test: {
		// Makes this run's own Neon branch, unless only the "worker" tests run.
		globalSetup: "./test/neon-branch.ts",
		projects: [
			{
				// Inside the Workers runtime, configured from cloudflare.config.ts. No Neon needed.
				plugins: [
					cloudflareTest({
						config: true,
						miniflare: {
							// No address can end in .invalid, so a test here can't reach a real database, and
							// fails at once. Windows takes two seconds to refuse an unused port.
							bindings: testValues,
							hyperdrives: { HYPERDRIVE: "postgresql://nobody:none@neon.invalid/none" },
						},
					}),
				],
				test: { name: "worker", include: ["test/*.test.ts"], provide: { migrations }, deps },
			},
			{
				// Also inside the Workers runtime, on this run's Neon branch and as the server's role.
				// This address replaces the one in .env, so a test never reaches the dev branch.
				plugins: [
					cloudflareTest(({ inject }) => ({
						config: true,
						miniflare: { bindings: testValues, hyperdrives: { HYPERDRIVE: inject("appDatabaseUrl") } },
					})),
				],
				test: {
					name: "db",
					include: ["test/db/*.test.ts"],
					provide: { migrations },
					testTimeout: 30_000,
					deps,
				},
			},
			{
				// In Node, where the scripts run. These tests may write to the database.
				test: {
					name: "node",
					include: ["test/node/*.test.ts"],
					testTimeout: 60_000,
					hookTimeout: 30_000,
				},
			},
		],
	},
});
