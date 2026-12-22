import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [cloudflare()],
	// Google only returns to an address we registered, so never move to another port.
	server: { port: 5173, strictPort: true },
});
