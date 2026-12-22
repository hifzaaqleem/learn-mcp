import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// Runs the tests inside the Workers runtime, configured from cloudflare.config.ts.
	plugins: [cloudflareTest({ config: true })],
});
