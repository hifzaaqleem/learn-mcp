import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		compatibilityDate: "2026-12-17",
		entrypoint,
		env: {
			// The ID printed by: npx cf kv namespaces create --title learn-mcp-step-02-notes
			// It isn't a secret. Local dev and tests use a simulated namespace instead.
			NOTES: bindings.kv({ id: "4fa06b17f74341bc8f1e73b5f65b6cf9" }),
		},
	},
});
