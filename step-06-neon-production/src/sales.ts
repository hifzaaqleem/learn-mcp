import { z } from "zod";
import type { Database } from "./db.ts";
import type { Identity } from "./identity.ts";

// Every SQL statement the tools can run is in this file and in orders.ts. The model picks a
// question by name and sends values, which travel separately as $1, $2 and so on. It never sends SQL.

// Whose sales. It must come from getIdentity, never from a tool's input.
export type Company = Pick<Identity, "companyId">;

// ---------------------------------------------------------------------------------------------
// answer_business_question

// One row per order line, with its order, customer, product and category. This is the only place
// that limits the company and the dates, so no question can forget to.
const SALES = `
	WITH sales AS (
		SELECT
			orders.order_id, orders.order_date,
			customers.customer_id, customers.name AS customer, customers.city,
			products.product_id, products.name AS product, categories.name AS category,
			order_items.quantity, order_items.unit_price,
			order_items.quantity * order_items.unit_price AS amount
		FROM order_items
		JOIN orders USING (org_id, order_id)
		JOIN customers USING (org_id, customer_id)
		JOIN products USING (org_id, product_id)
		JOIN categories USING (org_id, category_id)
		WHERE org_id = $1
			AND ($2::date IS NULL OR orders.order_date >= $2::date)
			AND ($3::date IS NULL OR orders.order_date <= $3::date)
	)`;

// pg returns exact decimals as text. float8 makes them numbers, and money here is far too small
// to lose a paisa that way.
const QUESTIONS = {
	monthly_revenue: {
		about: "orders and revenue for each month, newest first",
		sql: `
			SELECT to_char(order_date, 'YYYY-MM') AS month,
				count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue
			FROM sales GROUP BY month ORDER BY month DESC LIMIT $4`,
	},
	average_order_value: {
		about: "the average value of an order in each month, newest first",
		sql: `
			SELECT to_char(order_date, 'YYYY-MM') AS month, count(DISTINCT order_id)::int AS orders,
				round(sum(amount) / count(DISTINCT order_id), 2)::float8 AS average_order
			FROM sales GROUP BY month ORDER BY month DESC LIMIT $4`,
	},
	top_products: {
		about: "the products that brought in the most money",
		sql: `
			SELECT product, category, sum(quantity)::int AS units, sum(amount)::float8 AS revenue
			FROM sales GROUP BY product_id, product, category
			ORDER BY revenue DESC, product LIMIT $4`,
	},
	slow_products: {
		about: "the products that sold the fewest units in the period, including those that sold none",
		sql: `
			SELECT products.name AS product, coalesce(sum(sales.quantity), 0)::int AS units,
				to_char(max(sales.order_date), 'YYYY-MM-DD') AS last_sold
			FROM products LEFT JOIN sales USING (product_id)
			WHERE products.org_id = $1
			GROUP BY product_id, products.name ORDER BY units, product LIMIT $4`,
	},
	best_customers: {
		about: "the customers who spent the most",
		sql: `
			SELECT customer, city, count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue
			FROM sales GROUP BY customer_id, customer, city
			ORDER BY revenue DESC, customer LIMIT $4`,
	},
	quiet_customers: {
		about: "the customers whose last order in the period is the longest ago, starting with those who ordered nothing in it",
		sql: `
			SELECT customers.name AS customer, customers.city,
				to_char(max(sales.order_date), 'YYYY-MM-DD') AS last_order,
				count(DISTINCT sales.order_id)::int AS orders
			FROM customers LEFT JOIN sales USING (customer_id)
			WHERE customers.org_id = $1
			GROUP BY customer_id, customers.name, customers.city
			ORDER BY last_order NULLS FIRST, customer LIMIT $4`,
	},
	revenue_by_category: {
		about: "units and revenue for each product category",
		sql: `
			SELECT category, sum(quantity)::int AS units, sum(amount)::float8 AS revenue
			FROM sales GROUP BY category ORDER BY revenue DESC, category LIMIT $4`,
	},
	revenue_by_city: {
		about: "customers, orders and revenue for each customer city",
		sql: `
			SELECT city, count(DISTINCT customer_id)::int AS customers,
				count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue
			FROM sales GROUP BY city ORDER BY revenue DESC, city LIMIT $4`,
	},
	biggest_orders: {
		about: "the single orders with the highest value",
		sql: `
			SELECT order_id, to_char(order_date, 'YYYY-MM-DD') AS order_date, customer,
				sum(amount)::float8 AS revenue
			FROM sales GROUP BY order_id, sales.order_date, customer
			ORDER BY revenue DESC, order_id LIMIT $4`,
	},
	price_changes: {
		about: "the products whose selling price changed, with the first and the latest price",
		sql: `
			SELECT * FROM (
				SELECT product,
					(array_agg(unit_price ORDER BY order_date, order_id))[1]::float8 AS first_price,
					(array_agg(unit_price ORDER BY order_date DESC, order_id DESC))[1]::float8 AS latest_price
				FROM sales GROUP BY product_id, product
			) AS prices
			WHERE first_price <> latest_price ORDER BY product LIMIT $4`,
	},
} satisfies Record<string, { about: string; sql: string }>;

export type Question = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [Question, ...Question[]];

// For the tool's input description, so the list the model reads can't differ from the code.
export const QUESTION_GUIDE = Object.entries(QUESTIONS)
	.map(([name, { about }]) => `${name}: ${about}`)
	.join("; ");

const date = z.string().describe("YYYY-MM-DD");

export const answerSchema = z.object({
	question: z.enum(QUESTION_NAMES),
	rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
	hasMore: z.boolean().describe("True if there are more rows than the limit"),
	// Without it the model adds the rows up itself, and it once got that wrong.
	total: z
		.object({ orders: z.number().int(), revenue: z.number() })
		.describe("All the company's sales in the period, including any rows beyond the limit"),
	firstSale: date.nullable().describe("The company's first order date. Null if it has no sales"),
	lastSale: date.nullable().describe("The company's latest order date. Null if it has no sales"),
});
export type Answer = z.infer<typeof answerSchema>;

export async function answerQuestion(
	db: Database,
	{ companyId }: Company,
	question: Question,
	{ from, to, limit }: { from?: string; to?: string; limit: number },
): Promise<Answer> {
	// One row more than asked for shows whether there are others.
	const { rows } = await db.query(SALES + QUESTIONS[question].sql, [
		companyId,
		from ?? null,
		to ?? null,
		limit + 1,
	]);
	const total = await db.query(
		`${SALES} SELECT count(DISTINCT order_id)::int AS orders, coalesce(sum(amount), 0)::float8 AS revenue FROM sales`,
		[companyId, from ?? null, to ?? null],
	);
	const period = await db.query(
		`SELECT to_char(min(order_date), 'YYYY-MM-DD') AS first, to_char(max(order_date), 'YYYY-MM-DD') AS last
		 FROM orders WHERE org_id = $1`,
		[companyId],
	);
	return {
		question,
		rows: rows.slice(0, limit),
		hasMore: rows.length > limit,
		total: total.rows[0],
		firstSale: period.rows[0].first,
		lastSale: period.rows[0].last,
	};
}

// ---------------------------------------------------------------------------------------------
// get_sales_summary

// The same queries as above, so the two tools can't give different totals.
const SUMMARIES = {
	month: "monthly_revenue",
	product: "top_products",
	customer: "best_customers",
} as const satisfies Record<string, Question>;

export type SummaryBy = keyof typeof SUMMARIES;
export const SUMMARY_BY = Object.keys(SUMMARIES) as [SummaryBy, ...SummaryBy[]];

export const summarySchema = answerSchema.omit({ question: true, hasMore: true }).extend({
	by: z.enum(SUMMARY_BY),
	rows: answerSchema.shape.rows.describe(
		"One row per month (newest first), product or customer (highest revenue first). share is its percentage of the total revenue",
	),
	// So that the rows always add up to the total, and the model needn't ask for all of them.
	othersRevenue: z.number().describe("Revenue of everything beyond the limit, as one sum. 0 if nothing was left out"),
});
export type Summary = z.infer<typeof summarySchema>;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

export async function summarizeSales(
	db: Database,
	company: Company,
	by: SummaryBy,
	options: { from?: string; to?: string; limit: number },
): Promise<Summary> {
	const { question, hasMore, rows, ...answer } = await answerQuestion(db, company, SUMMARIES[by], options);
	const all = answer.total.revenue;
	const shown = rows.reduce((sum, { revenue }) => sum + Number(revenue), 0);
	return {
		...answer,
		by,
		// Worked out here, because the model once got a share wrong.
		rows: rows.map((row) => ({ ...row, share: all ? round((Number(row.revenue) / all) * 100, 1) : 0 })),
		othersRevenue: hasMore ? round(all - shown, 2) : 0,
	};
}

// ---------------------------------------------------------------------------------------------
// describe_schema

// What each table is for, in the order a reader needs them.
const TABLES = {
	customers: "The shops that buy. One row per customer, so each has one email and one city.",
	categories: "Product groups, such as Grains.",
	products: "What is sold. list_price is today's price.",
	orders: "One row per order: which customer, and when.",
	order_items:
		"The products in each order. unit_price is the price on the day of the sale, copied on purpose so that a new list_price never changes an old order.",
	"staging.flat_sales":
		"The original spreadsheet, kept only for comparison. It repeats customer and product details on every row, and some cells hold several values.",
};

export const schemaSchema = z.object({
	tables: z.array(
		z.object({
			name: z.string(),
			purpose: z.string(),
			rows: z.number().int().describe("How many rows belong to the user's company"),
			columns: z.array(z.object({ name: z.string(), type: z.string(), required: z.boolean() })),
			primaryKey: z.string(),
			foreignKeys: z.array(z.string()),
			rules: z.array(z.string()).describe("UNIQUE and CHECK rules that Postgres enforces"),
		}),
	),
});
export type Schema = z.infer<typeof schemaSchema>;

// Read from Postgres itself, so it can't disagree with the real tables.
export async function describeSchema(db: Database, { companyId }: Company): Promise<Schema> {
	const names = Object.keys(TABLES);
	const columns = await db.query<{ table: string; name: string; type: string; required: boolean }>(
		`SELECT attrelid::regclass::text AS table, attname AS name,
			format_type(atttypid, atttypmod) AS type, attnotnull AS required
		 FROM pg_attribute
		 WHERE attrelid = ANY ($1::regclass[]) AND attnum > 0 AND NOT attisdropped
		 ORDER BY attnum`,
		[names],
	);
	const rules = await db.query<{ table: string; kind: string; rule: string }>(
		`SELECT conrelid::regclass::text AS table, contype AS kind, pg_get_constraintdef(oid) AS rule
		 FROM pg_constraint
		 WHERE conrelid = ANY ($1::regclass[]) AND contype IN ('p', 'f', 'u', 'c')
		 ORDER BY conname`,
		[names],
	);
	const counts = await db.query<{ table: string; rows: number }>(
		`SELECT 'customers' AS table, count(*)::int AS rows FROM customers WHERE org_id = $1
		 UNION ALL SELECT 'categories', count(*)::int FROM categories WHERE org_id = $1
		 UNION ALL SELECT 'products', count(*)::int FROM products WHERE org_id = $1
		 UNION ALL SELECT 'orders', count(*)::int FROM orders WHERE org_id = $1
		 UNION ALL SELECT 'order_items', count(*)::int FROM order_items WHERE org_id = $1
		 UNION ALL SELECT 'staging.flat_sales', count(*)::int FROM staging.flat_sales WHERE org_id = $1`,
		[companyId],
	);

	return {
		tables: Object.entries(TABLES).map(([name, purpose]) => {
			const rulesOf = (...kinds: string[]) =>
				rules.rows
					.filter(({ table, kind }) => table === name && kinds.includes(kind))
					.map(({ rule }) => rule);
			return {
				name,
				purpose,
				rows: counts.rows.find(({ table }) => table === name)?.rows ?? 0,
				columns: columns.rows
					.filter(({ table }) => table === name)
					.map(({ name, type, required }) => ({ name, type, required })),
				primaryKey: rulesOf("p")[0] ?? "",
				foreignKeys: rulesOf("f"),
				rules: rulesOf("u", "c"),
			};
		}),
	};
}

// ---------------------------------------------------------------------------------------------
// compare_designs

// The spreadsheet with its shared cells split, so that both designs count the same money. What
// still differs then comes from the design, not from the arithmetic.
const FLAT = `
	WITH flat AS (
		SELECT order_id, order_date, customer_name, customer_email, customer_city, line.product,
			line.quantity::integer * line.unit_price::numeric AS amount
		FROM staging.flat_sales
		CROSS JOIN LATERAL unnest(
			string_to_array(product_name, '; '),
			string_to_array(quantity, '; '),
			string_to_array(unit_price, '; ')
		) AS line (product, quantity, unit_price)
		WHERE org_id = $1
	)`;

export const comparisonSchema = z.object({
	question: z.literal("revenue_by_city"),
	cities: z
		.array(
			z.object({
				city: z.string(),
				spreadsheet: z.number(),
				tables: z.number(),
				difference: z.number().describe("spreadsheet minus tables"),
			}),
		)
		.describe("The same question asked of both designs"),
	customersWithSeveralCities: z
		.array(
			z.object({
				customer: z.string(),
				spreadsheetCities: z.array(
					z.object({
						city: z.string(),
						orders: z.number().int(),
						firstOrder: date,
						lastOrder: date,
					}),
				),
				tablesCity: z.string().nullable().describe("The one city stored in the customers table"),
			}),
		)
		.describe("Update anomaly that already happened: some copies were changed and others not"),
	cellsWithSeveralValues: z.number().int().describe("Spreadsheet rows with several products in one cell"),
	copiesOfCustomerDetails: z
		.object({ spreadsheet: z.number().int(), tables: z.number().int() })
		.describe("How many times customer details are stored. Each extra copy can be missed in a change"),
	productsInOneOrder: z
		.array(z.string())
		.describe("Delete anomaly: deleting that one order from the spreadsheet loses the product too"),
});
export type Comparison = z.infer<typeof comparisonSchema>;

export async function compareDesigns(db: Database, { companyId }: Company): Promise<Comparison> {
	const cities = await db.query(
		`${FLAT},
		from_flat AS (SELECT customer_city AS city, sum(amount) AS revenue FROM flat GROUP BY city),
		from_tables AS (
			SELECT city, sum(quantity * unit_price) AS revenue
			FROM order_items
			JOIN orders USING (org_id, order_id)
			JOIN customers USING (org_id, customer_id)
			WHERE org_id = $1 GROUP BY city
		)
		SELECT city, coalesce(from_flat.revenue, 0)::float8 AS spreadsheet,
			coalesce(from_tables.revenue, 0)::float8 AS tables,
			(coalesce(from_flat.revenue, 0) - coalesce(from_tables.revenue, 0))::float8 AS difference
		FROM from_flat FULL JOIN from_tables USING (city)
		ORDER BY city`,
		[companyId],
	);
	const conflicts = await db.query(
		`${FLAT},
		seen AS (
			SELECT customer_email, customer_name, customer_city AS city,
				count(DISTINCT order_id)::int AS orders,
				min(order_date) AS first_order, max(order_date) AS last_order
			FROM flat GROUP BY customer_email, customer_name, customer_city
		)
		SELECT seen.customer_name AS customer,
			json_agg(json_build_object('city', seen.city, 'orders', seen.orders,
				'firstOrder', seen.first_order, 'lastOrder', seen.last_order)
				ORDER BY seen.last_order) AS "spreadsheetCities",
			customers.city AS "tablesCity"
		FROM seen
		LEFT JOIN customers ON customers.org_id = $1 AND customers.email = seen.customer_email
		GROUP BY seen.customer_email, seen.customer_name, customers.city
		HAVING count(*) > 1
		ORDER BY customer`,
		[companyId],
	);
	const counts = await db.query(
		`SELECT count(*)::int AS copies,
			count(*) FILTER (WHERE product_name LIKE '%; %')::int AS shared,
			(SELECT count(*)::int FROM customers WHERE org_id = $1) AS customers
		 FROM staging.flat_sales WHERE org_id = $1`,
		[companyId],
	);
	const fragile = await db.query<{ product: string }>(
		`${FLAT} SELECT product FROM flat GROUP BY product HAVING count(DISTINCT order_id) = 1 ORDER BY product LIMIT 20`,
		[companyId],
	);

	const { copies, shared, customers } = counts.rows[0];
	return {
		question: "revenue_by_city",
		cities: cities.rows,
		customersWithSeveralCities: conflicts.rows,
		cellsWithSeveralValues: shared,
		copiesOfCustomerDetails: { spreadsheet: copies, tables: customers },
		productsInOneOrder: fragile.rows.map(({ product }) => product),
	};
}
