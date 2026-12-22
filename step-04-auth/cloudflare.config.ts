import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// The ID printed by: npx cf kv namespaces create --title learn-mcp-step-04-notes
			// It isn't a secret. Local dev and tests use a simulated namespace instead.
			NOTES: bindings.kv({ id: "e66026578a57449da1c2baecc4c76e57" }),
			// Sign-in data only: users, sessions, companies and connected apps. Never notes.
			// The uuid printed by: npx cf d1 create --name learn-mcp-step-04-auth
			AUTH_DB: bindings.d1({ id: "b89c11ab-4371-4dba-aeaa-5373b7498d77" }),
		},
	},
});
