import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations("./migrations");

export default defineConfig({
	// Runs the tests inside the Workers runtime, configured from cloudflare.config.ts.
	plugins: [
		cloudflareTest({
			config: true,
			// Made-up values, so the tests never depend on .dev.vars or a real Google client.
			miniflare: {
				bindings: {
					BETTER_AUTH_URL: "http://localhost",
					BETTER_AUTH_SECRET: "made-up-for-tests-0123456789-abcdefgh",
					GOOGLE_CLIENT_ID: "test-google-client",
					GOOGLE_CLIENT_SECRET: "test-google-secret",
				},
			},
		}),
	],
	test: { provide: { migrations } },
});
