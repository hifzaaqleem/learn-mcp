# Step 05 notes: Relational databases and normal forms

Live server: https://learn-mcp-step-05.aqleemhifza.workers.dev/mcp

Route: Semester edition

Hours: in class 4 · at home 4 · total 8

## What it is and how to run it

An MCP server that answers questions about a company's sales. The sales are in Neon Postgres. Cloudflare D1 keeps only the sign-in data. The notes tools from step 04 are gone.

| Tool | What it does |
|---|---|
| `describe_schema` | Lists the tables, columns, keys and rules, read from Postgres itself |
| `answer_business_question` | Answers one of ten named questions, with optional dates and a row limit |
| `compare_designs` | Asks the old spreadsheet and the new tables for revenue by city, and lists the differences and anomalies |
| `list_company_members` | Lists the people in the company, for admins only |

To run it:

1. Run `npm install`, and copy `.dev.vars.example` to `.dev.vars` with your own values.
2. Create the sign-in tables on this computer: `npx cf d1 migrations apply <database-id> --local`
3. Create the sales tables on the Neon branch in `.dev.vars`: `npm run db:migrate`
4. Start the server with `npm run dev`, and connect the MCP Inspector to `http://localhost:5173/mcp`.
5. Sign in, then copy the demo sales to your company: `npm run db:seed -- <company id>`

`npm test` needs a Neon API key in `.env`. It makes its own Neon branch and deletes it afterwards. `npm run test:worker` needs no database.

## From one spreadsheet to five tables

Stockroom's sales history arrived as one spreadsheet, `staging.flat_sales`: 178 rows for 94 orders, December 2025 to November 2026. Each migration in `db/migrations/` fixes one kind of problem.

### The problems in the flat table

I tried each one with the queries in `db/anomalies.sql`.

| Problem | Example |
|---|---|
| Update anomaly | I corrected Clifton Mart's email on one row. The other 26 rows kept the old one |
| Insert anomaly | A new product could not be added, because a row needs an order |
| Delete anomaly | Deleting order 1066 also deleted the only record of the product Saffron 1g |
| Already in the data | Bismillah Traders had two cities: Lahore on 6 orders and Faisalabad on 3 |

### First normal form (1NF)

- **Rule:** every cell holds one value.
- **Columns that break it:** `product_name`, `category`, `quantity` and `unit_price`. Six rows held several products, such as `Green Tea 200g; Dish Soap 500ml` with the quantities `14; 36`.
- **Fix** (`002_first_normal_form.sql`): one row for each product in an order. 178 rows became 184, and quantity and price became real numbers.

### Second normal form (2NF)

- **Rule:** every column depends on the whole key, not on a part of it. The key here is the company, the order and the product together.
- **Columns that break it:** `order_date`, `customer_name`, `customer_email` and `customer_city` depend only on the order. `category` depends only on the product.
- **Fix** (`003_second_normal_form.sql`): separate tables for orders, products and order lines. `quantity` and `unit_price` need both the order and the product, so they stay on the order line.
- **Still wrong:** Bismillah Traders still had two cities, because the city was still stored on every order.

### Third normal form (3NF)

- **Rule:** no column depends on another column that isn't the key.
- **Columns that break it:** in the orders table, `customer_name` and `customer_city` depend on which customer it is, not on the order.
- **Fix** (`004_third_normal_form.sql`): a `customers` table with one row for each customer. An order only points to its customer.
- **Which city is right?** The one on the newest order, so Faisalabad.
- **Categories** also got their own table. 3NF doesn't demand this, because a category is only a name here. It means that a product can't use a misspelled category.

### Nothing was lost

After the last migration there are 8 customers, 5 categories, 12 products, 94 orders and 184 order lines. The total is Rs 4,077,640 before and after, and every order's own total matches the spreadsheet.

## The copy we keep on purpose

`unit_price` is on `order_items`, although each product also has a `list_price`. They are two different facts: what the product costs today, and what it was sold for that day. Basmati Rice went from Rs 1,850 to Rs 2,000 in July. If old orders read the price from `products`, their totals would change.

## The design

```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--o{ order_items : contains
    products ||--o{ order_items : "is sold in"
    categories ||--o{ products : groups

    customers {
        text org_id PK
        integer customer_id PK
        text name
        text email "unique in a company"
        text city
    }
    categories {
        text org_id PK
        integer category_id PK
        text name "unique in a company"
    }
    products {
        text org_id PK, FK
        integer product_id PK
        integer category_id FK
        text name "unique in a company"
        numeric list_price "price today"
    }
    orders {
        text org_id PK, FK
        integer order_id PK
        integer customer_id FK
        date order_date
    }
    order_items {
        text org_id PK, FK
        integer order_id PK, FK
        integer product_id PK, FK
        integer quantity "above zero"
        numeric unit_price "price when sold"
    }
```

- **`org_id` is the company, and it is in every key.** An order can only point to a customer of the same company. Postgres refuses anything else, even if our code has a mistake.
- **Postgres also refuses** a quantity of zero or less, a negative price, a missing value, two customers with the same email in one company, and deleting a customer who has orders. `test/node/schema.test.ts` tries each of these.

## Decisions

- **The model never sends SQL.** It picks one of ten questions by name and can send dates and a limit. Every query is fixed in `src/sales.ts`, and values travel separately as parameters.
- **The company comes from the sign-in, never from a tool's input.** A test with two companies checks that neither sees the other's sales.
- **Every query runs in a read-only transaction,** so Postgres refuses a write even if the code has a mistake.
- **A small migration runner of our own** (`scripts/migrate.ts`). It runs plain SQL files in order, each in one transaction, and refuses a file that was changed after it ran.
- **Separate Neon branches.** `step-05` is for the live server, `step-05-dev` is for experiments, and each test run gets a new branch. So an experiment can't break the live server.
- **Tests use a real Postgres, not a mock,** because a mock can't catch a wrong SQL statement. The ten answers are compared with totals worked out by hand.

## Results in Claude and ChatGPT

| Prompt | Expected | Claude | ChatGPT |
|---|---|---|---|
| Explain how my company's sales database is designed | Five linked tables, and why the price is stored twice | Correct, with the right row counts. It used Basmati Rice (Rs 1,850, now Rs 2,000) to explain the two prices. It also noticed two limits by itself: a customer's old city isn't kept, and a product can have only one price in an order | Correct, with the right row counts, the links between the tables and why there are two prices. Its price example used made-up rice prices (Rs 100, 120 and 150), and it said so |
| Which customers bought the most from us last month? | Karachi Foods, 4 orders, Rs 180,360 | All five customers correct, using `answer_business_question`. But it added up the total itself and got it wrong: Rs 416,880 instead of Rs 396,880. So its 43% share for Karachi Foods should be 45%. When I asked for the total directly, it took it from the database, said its first sum was wrong, and gave Rs 396,880 and 45.4% | All correct: five customers, 9 orders, Rs 396,880 and 45.44%. My question already asked for the total and the share |
| How has our monthly revenue changed? Best and worst month? | March 2026, Rs 522,300, and January 2026, Rs 216,320 | Correct, using `answer_business_question`, with a chart. This time its own sums were right too, such as the year's total of Rs 4,077,640. It warned that 6 to 10 orders a month is too few to call the 8% rise a firm trend | Figures all correct, with a chart, the total of Rs 4,077,640 and the average of Rs 339,803. But it said revenue is growing by comparing only the first and last months (+26.3%), which is weak evidence when the months go up and down so much |
| Which customers haven't ordered for a while? | Madina Cash & Carry quiet the longest, last order 19 September 2026 | Facts correct: Madina has been quiet the longest, 69 days. But it said to call Shaheen Grocers first, because they are also overdue and buy about twice as much. It marked the usual gap between orders as its own estimate, and said to check for December orders first | Facts correct for all eight customers. It said to call Madina first, because they have been quiet the longest. It counted the days to today, 26 December, so Madina shows 98 days and not 69. It didn't mention that the database has no sales after 27 November |
| Why did the old spreadsheet show two cities for one customer? | Bismillah Traders: Lahore on 6 orders, Faisalabad on 3 | Correct, using `compare_designs`. It said Faisalabad is most likely right but the data can't prove it, so check with the customer. One guess was wrong: it said the city changed between September and November, but Faisalabad first appears on 14 July. The tool gave only the latest order for each city. When I asked when the second city first appeared, it worked out 14 July correctly by matching order amounts to each city's total, and said that it had worked this out and not read it | Customer, cities and order counts correct. It said the tool gives only the latest date for each city, so it couldn't tell when the second city first appeared, and it didn't guess. It said to use Faisalabad, but to confirm it with the customer. One small mistake: it called the 6 and 3 orders "rows" |

**What these tests changed.** The answers above came from the first version of the tools. Claude had to add up the month's total itself, and neither app could read when the second city first appeared. Now `answer_business_question` also returns the total orders and revenue for the period, and `compare_designs` returns the first order date for each city. After the deploy, the live server gave 9 orders and Rs 396,880 for November, and 14 July 2026 for Faisalabad.

**Before any sales were loaded,** the model answered that the company had no sales data yet. It worked out that "last month" was November 2026, and it didn't make up any customers. After the demo sales were copied, the same tool gave Karachi Foods.

## Practice

Practice: 1 C, 2 A, 3 D, 4 B, 5 A, 6 C, 7 B, 8 D, 9 A, 10 C, 11 D, 12 C, 13 B, 14 B, 15 A

## Reflection

- What I learned: In the old spreadsheet one customer had two cities, because the customer's city was typed repeatedly on every order row, making it easy for typos or old values to stick around. The new tables fix this by storing each customer's city only once in the customers table and linking orders to it by customer ID.
- What was hard, and how I got past it: I wasn't sure whether to run the migration or deploy first. I asked before allowing it, and learned that the migration comes first, because the live server's queries would fail if they tried to read tables that didn't exist yet. When I first asked who bought the most last month, the answer was that there was no sales data. The reason was that my sign-in only sees my own company, which was still empty, while the seeded sales belonged to the demo company.
- What I will learn next on my own: Writing and running a safe schema migration on a Neon branch, because I want to be comfortable evolving a live Postgres database without breaking existing data or tools.
