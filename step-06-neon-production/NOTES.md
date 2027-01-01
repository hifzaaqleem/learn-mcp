# Step 06 notes: Production data tools on Neon

Live server: (add the `/mcp` URL after deploying)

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
