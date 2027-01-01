# Step 06 notes: Production data tools on Neon

Live server: https://learn-mcp-step-06.aqleemhifza.workers.dev/mcp

## What it is and how to run it

An MCP server that reads and records a company's sales. The sales are in Neon Postgres, and the Worker reaches them through Cloudflare Hyperdrive. Cloudflare D1 keeps only the sign-in data.

| Tool | What it does |
|---|---|
| `list_orders` | Lists orders, newest first, one page at a time, with filters for dates, customer and product |
| `get_sales_summary` | Totals by month, product or customer, with each one's share |
| `create_order` | Saves one order and its lines in one transaction, at the current list price |
| `answer_business_question` | Answers one of ten named questions |
| `describe_schema` | Lists the tables, columns, keys and rules |
| `compare_designs` | Compares the old spreadsheet with the new tables |
| `list_company_members` | Lists the people in the company, for admins only |

To run it:

1. Run `npm install`. Copy `.dev.vars.example` to `.dev.vars`, and make the three files that `.env.example` describes, with your own values.
2. Create the sign-in tables on this computer: `npx cf d1 migrations apply <database-id> --local`
3. Create the sales tables, the server's role and the policies on the development branch: `npm run db:migrate`. Then reset the password of `stockroom_app` in the Neon console, and put it in the address in `.env`.
4. Start the server with `npm run dev`, and connect the MCP Inspector to `http://localhost:5173/mcp`.
5. Sign in, then copy the demo sales to your company: `npm run db:seed -- <company id>`

For the live server: `npm run db:migrate:live`, then `npx cf deploy --secrets-file .dev.vars.production`.

`npm test` needs a Neon API key in `.env`. It makes its own Neon branches and deletes them afterwards. `npm run test:worker` needs no database.

## Decisions

**`create_order` needs the full name, but `list_orders` accepts a part of it.** If `list_orders` guesses wrong, it only shows extra or unintended orders, which is harmless and easy to spot right away. If `create_order` guesses wrong, it actually writes an order to the wrong customer in the database, creating bad data that is much harder to notice and undo.

**Orders come in pages, not all at once.** Sending all 5,000 orders at once can overflow Claude's context window, causing truncated answers, high token cost, and lost track of the user's question. Sending the overall totals with every page stops Claude from adding up only the 20 visible orders and giving a wrong sales total when asked, "How much did we sell?"

**The server has its own database role.** If the server still connected as `neondb_owner`, Postgres would bypass all RLS policies, even with `FORCE ROW LEVEL SECURITY` enabled, because `neondb_owner` has the `BYPASSRLS` privilege. The rights are limited too: if a bug or malicious command tries to alter or wipe data, the database itself blocks any `UPDATE` or `DELETE`, because `stockroom_app` only has permission to read tables and insert new rows into `orders` and `order_items`.

## Which check catches which bug

There are two checks. Both call every tool as one company, and look for another company's data.

- **Data matrix:** connects as the server's own role, so row-level security is on. A second part tries to read, change, delete and add another company's rows in each of the six tables (`test/node/data-matrix.test.ts`).
- **Query check:** runs the same tool calls as the owner, who skips row-level security. Only the `org_id` filters in the queries are left to protect the data (`test/db/tool-matrix.test.ts`).

I planted three bugs, one at a time, ran both checks, and removed each bug again. Results from 2 January 2027:

| Planted bug | Data matrix | Query check | What the failing test showed |
|---|---|---|---|
| The policy on `orders` has `WITH CHECK (true)` | **Caught it** | Passed | Row-level security no longer refused an order written for another company |
| `list_orders` runs its query outside `forTenant` | **Caught it** | Passed | "No orders match", although the company has two orders |
| `list_orders` has no `org_id` in its `WHERE` | Passed | **Caught it** | The other company's orders were in the answer |

### Why, in my own words

**Bug 1, `WITH CHECK (true)`:** It tells Postgres to pass any new or updated row without checking which company it belongs to. The query check passed, while the data matrix actually tried to write another company's order and caught the missing rule.

**Bug 2, outside `forTenant`:** Postgres never received the current company's `org_id` setting for that request. With RLS enabled, Postgres treated the request as having no company and safely hid all rows, which returned "No orders match".

**Bug 3, no `org_id`:** The data matrix passed only because Postgres RLS was still active as a safety net. The query check caught it because the other company's orders actually showed up in the answer. The missing `WHERE org_id` caused a leak, because the database-level protection wasn't blocking that read either.

## Results in Claude and ChatGPT

| Prompt | Claude | ChatGPT |
|---|---|---|
| List our orders, newest first | 20 of 94 orders, Rs 4,077,640 in total | 20 of 95, Rs 4,084,980, with the order made in Claude at the top |
| Show me the next page | 20 different orders | 20 different orders |
| Sales by customer for November 2026 | 9 orders, Rs 396,880, Karachi Foods 45.4% | The same |
| An order for "Karachi" | Asked which customer, saved nothing | Asked which customer, saved nothing |
| An order for Karachi Foods | Order 10001, Rs 7,340 | Order 10002, Rs 7,340 |

The requests go through Hyperdrive: on the live branch, `pg_stat_activity` shows the role `stockroom_app` connected from the program "Cloudflare Hyperdrive".

## Practice

Practice: 1 C, 2 C, 3 D, 4 A, 5 D, 6 C, 7 D, 8 C, 9 B, 10 B, 11 A, 12 D, 13 A, 14 B, 15 C

Score: 15 of 15

## Reflection

**What I learned:** I learned how to protect a multi-tenant Postgres database in production by pairing Row-Level Security (RLS) (using a restricted app role with `NOBYPASSRLS` instead of `neondb_owner`) with database transactions for multi-row writes like `create_order`, plus using Cloudflare Hyperdrive to share a single connection pool across Worker copies.

**What was hard, and how I got past it:** Running the Cloudflare Hyperdrive CLI command on Windows threw errors because I accidentally ran PowerShell syntax (`Get-Content`) inside cmd.exe, and it was tricky at first to understand why `FORCE ROW LEVEL SECURITY` still wouldn't block `neondb_owner`. Switching to PowerShell fixed the CLI issue, and working through the planted-bug tests showed me that only a restricted `NOBYPASSRLS` role makes Postgres actually enforce RLS policies.

**What I will learn next on my own:** I want to learn how to set up monitoring and alert logs for query timeouts and connection pool limits in production, so I can spot slow queries or traffic spikes before users run into errors.
