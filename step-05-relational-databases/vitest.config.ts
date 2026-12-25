import { builtinModules } from "node:module";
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
					SSO_PROVIDER_ORIGINS: "https://login.acme.example",
				},
			},
		}),
	],
	test: {
		provide: { migrations },
		// The sso plugin loads an older XML library that the test loader can't read file by file.
		// Bundling it first works. Node's own modules come from the Workers runtime.
		deps: {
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
					],
					rolldownOptions: { platform: "node", external: [...builtinModules, /^node:/] },
				},
			},
		},
	},
});
