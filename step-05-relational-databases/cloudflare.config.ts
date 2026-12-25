import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// The ID printed by: npx cf kv namespaces create --title learn-mcp-step-05-notes
			// It isn't a secret. Local dev and tests use a simulated namespace instead.
			NOTES: bindings.kv({ id: "b71b56499fe94b6aae580303398127e7" }),
			// Sign-in data only: users, sessions, companies and connected apps. Never notes.
			// The uuid printed by: npx cf d1 create --name learn-mcp-step-05-auth
			AUTH_DB: bindings.d1({ id: "b27e2cf8-219e-4193-9548-6073340af8dc" }),
			// The public address of this Worker. Tokens are issued for it, so it must be exact.
			// "npm run dev" runs in development mode and uses localhost.
			BETTER_AUTH_URL: bindings.text<string>(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-05.aqleemhifza.workers.dev",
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
			// Neon Postgres, for business data. Locally the step-05-dev branch, live the step-05 branch.
			DATABASE_URL: bindings.secret(),
		},
	},
}));
