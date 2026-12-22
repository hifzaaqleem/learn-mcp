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
		},
	},
});
