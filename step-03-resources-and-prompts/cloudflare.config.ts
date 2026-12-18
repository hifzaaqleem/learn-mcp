import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		compatibilityDate: "2026-12-18",
		entrypoint,
		env: {
			// The ID printed by: npx cf kv namespaces create --title learn-mcp-step-03-notes
			// It isn't a secret. Local dev and tests use a simulated namespace instead.
			NOTES: bindings.kv({ id: "75a4e93b287d4f059fa1eba73557fdb8" }),
		},
	},
});
