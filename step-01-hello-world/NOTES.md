# Step 01: Hello World, my notes

Live MCP URL: https://learn-mcp-step-01.aqleemhifza.workers.dev/mcp

A minimal remote MCP server on Cloudflare Workers. It has two read-only tools, `greet` and `get_time`, and no sign-in.

## How it works

- `src/index.ts` creates Cloudflare's stateless `createMcpHandler` once and serves `/mcp`.
- `src/server.ts` is the factory the handler calls on every request. It builds a new `McpServer` and registers both tools, so nothing about a request outlives it.
- Settings: `cloudflare.config.ts` (Worker name `learn-mcp-step-01`, compatibility date), `vite.config.ts` (Cloudflare's Vite plugin builds the Worker), `tsconfig.json` (type-checking only).

## Run locally

Run these from this folder.

```powershell
npm install
npm run dev
```

The server is at `http://localhost:5173/mcp`. To inspect it, run `npx @modelcontextprotocol/inspector@2.19.0` in a second terminal. Choose **Streamable HTTP**, enter the URL, click **Connect**, then open **Tools**.

If `cf` fails with `spawn cmd.exe ENOENT`, add System32 to that terminal's PATH with `$env:PATH += ";C:\Windows\System32"`.

## Test

```powershell
npm test
npm run typecheck
```

- `npm test` runs Vitest inside the Workers runtime. It checks that the factory returns a new server each time, and that 20 concurrent `greet` calls each get their own name.
- A shared module-level `McpServer` makes overlapping requests fail with HTTP 500, because the SDK allows one connection per server. The concurrency test alone didn't catch this, because `greet` finishes too fast for requests to overlap. That's why the factory test exists.

## Deploy

```powershell
npx cf auth login
npm run deploy
```

- `cf auth login` opens a browser page where you approve the sign-in.
- The first deploy needs a `workers.dev` subdomain, which you register once in the Cloudflare dashboard.
- `npm run deploy` publishes a public URL, so only run it on purpose.

## Connect

Add the live URL, including `/mcp`, as a custom connector:
- **Claude:** Customize → Connectors → Add custom connector, with sign-in set to "No sign-in".
- **ChatGPT:** chatgpt.com/plugins → Add custom MCP server, with authentication set to "No authentication", then install the plugin.

## Practice answers

Practice: 1 B, 2 D, 3 A, 4 C, 5 A, 6 C, 7 B, 8 D, 9 B, 10 C, 11 D, 12 C, 13 A, 14 A, 15 D

## Reflection

- **What I learned:** How a stateless remote MCP server works on Cloudflare Workers using `createMcpHandler` and a per-request `McpServer` factory (so concurrent requests don't collide with HTTP 500 errors), as well as how to test `/mcp` endpoints with MCP Inspector over Streamable HTTP and connect a live Worker to Claude as a custom connector.
- **What was hard and how I got past it:** Getting MCP Inspector connected properly—at first I looked at the pre-installed sample servers and accidentally added my URL under STDIO instead of Streamable HTTP, and later I had to switch from Claude Desktop's Code tab to `claude.ai` (`Customize → Connectors`) to find the custom connector option. Fixing the transport type to Streamable HTTP, verifying my `aqleemhifza.workers.dev` subdomain, and adding the full `/mcp` URL resolved everything.
- **What I will learn next on my own:** Designing richer MCP tools with structured Zod input validation, error handling, and external API calls in Step 02.
