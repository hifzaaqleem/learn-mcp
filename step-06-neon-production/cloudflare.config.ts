import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-06",
		// The newest date that the pinned Workers runtime (workerd) supports, so tests can run.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// Sign-in data only: users, sessions, companies and connected apps. Never sales.
			// The uuid printed by: npx cf d1 create --name learn-mcp-step-06-auth
			AUTH_DB: bindings.d1({ id: "dc72f828-adba-4c6a-992b-bcbc7bb14af0" }),
			// The public address of this Worker. Tokens are issued for it, so it must be exact.
			// "npm run dev" runs in development mode and uses localhost.
			BETTER_AUTH_URL: bindings.text<string>(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-06.aqleemhifza.workers.dev",
			),
			// The identity providers we have approved for single sign-on, separated by commas, such as
			// "https://acme.okta.com". Empty means that no company can set it up yet.
			// The Auth0 address is a test provider, approved for "npm run dev" only.
			SSO_PROVIDER_ORIGINS: bindings.text<string>(
				mode === "development" ? "https://dev-gnqm2rj04pm1f6an.eu.auth0.com" : "",
			),
			// Values are set with: npx cf workers secrets update <NAME>. Locally, in .dev.vars.
			BETTER_AUTH_SECRET: bindings.secret(),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			// Neon Postgres, for business data, as the role stockroom_app. Live, Hyperdrive keeps the
			// connections to the step-06 branch open and shares them. Locally there is no Hyperdrive:
			// "npm run dev" goes straight to the step-06-dev branch, with the address in .env.
			HYPERDRIVE: bindings.hyperdrive({ id: "1b01ed71b71a4147a4e6f2798f70d121" }),
		},
	},
}));
