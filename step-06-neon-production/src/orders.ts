import { createHash } from "node:crypto";
import { z } from "zod";
import type { Database } from "./db.ts";
import type { Company } from "./sales.ts";

// ---------------------------------------------------------------------------------------------
// list_orders

export interface OrderFilters {
	from?: string;
	to?: string;
	customer?: string;
	product?: string;
}

// An order can have hundreds of lines, and a page has up to 50 orders. The model needs to
// recognise an order, so a few lines and the real number of them are enough.
const ITEMS_SHOWN = 5;

export const orderPageSchema = z.object({
	orders: z.array(
		z.object({
			orderId: z.number().int(),
			orderDate: z.string().describe("YYYY-MM-DD"),
			customer: z.string(),
			items: z
				.array(z.string())
				.describe(`Up to ${ITEMS_SHOWN} order lines, as "product x quantity"`),
			itemCount: z.number().int().describe("How many lines the order really has"),
			total: z.number().describe("The value of the whole order"),
		}),
	),
	// As in answer_business_question: otherwise the model adds up one page and calls it the total.
	total: z
		.object({ orders: z.number().int(), revenue: z.number() })
		.describe("Everything that matches the filters, on all pages"),
	nextCursor: z
		.string()
		.nullable()
		.describe("Send it back with the same filters for the next page. Null on the last page"),
});
export type OrderPage = z.infer<typeof orderPageSchema>;

// The last order of a page. The next page starts after it, so an order that arrives meanwhile
// can't push others onto the next page a second time, as it would with page numbers.
export interface Position {
	date: string;
	id: number;
}

const cursorSchema = z.object({
	date: z.iso.date(),
	id: z.number().int().positive().max(2_147_483_647),
	filters: z.string(),
});

const fingerprint = ({ from, to, customer, product }: OrderFilters) =>
	createHash("sha256")
		.update(JSON.stringify([from ?? null, to ?? null, customer ?? null, product ?? null]))
		.digest("base64url")
		.slice(0, 12);

const makeCursor = (position: Position, filters: OrderFilters) =>
	Buffer.from(JSON.stringify({ ...position, filters: fingerprint(filters) })).toString("base64url");

// Returns undefined for a cursor that is damaged, made up, or from a list with other filters.
// It isn't signed, and needn't be: it only says where to start in the caller's own orders. The
// company is never in it.
export function readCursor(cursor: string, filters: OrderFilters): Position | undefined {
	try {
		const { filters: made, ...position } = cursorSchema.parse(
			JSON.parse(Buffer.from(cursor, "base64url").toString()),
		);
		return made === fingerprint(filters) ? position : undefined;
	} catch {
		return undefined;
	}
}

// strpos, not LIKE, so that % and _ in a name are ordinary characters.
const MATCHING = `
	WITH matching AS (
		SELECT orders.order_id, orders.order_date, customers.name AS customer
		FROM orders
		JOIN customers ON customers.org_id = orders.org_id AND customers.customer_id = orders.customer_id
		WHERE orders.org_id = $1
			AND ($2::date IS NULL OR orders.order_date >= $2::date)
			AND ($3::date IS NULL OR orders.order_date <= $3::date)
			AND ($4::text IS NULL OR strpos(lower(customers.name), lower($4::text)) > 0)
			AND ($5::text IS NULL OR EXISTS (
				SELECT 1 FROM order_items
				JOIN products ON products.org_id = order_items.org_id AND products.product_id = order_items.product_id
				WHERE order_items.org_id = $1 AND order_items.order_id = orders.order_id
					AND strpos(lower(products.name), lower($5::text)) > 0
			))
	)`;

export async function listOrders(
	db: Database,
	{ companyId }: Company,
	filters: OrderFilters,
	{ after, limit }: { after?: Position; limit: number },
): Promise<OrderPage> {
	const values = [
		companyId,
		filters.from ?? null,
		filters.to ?? null,
		filters.customer ?? null,
		filters.product ?? null,
	];
	// One order more than asked for shows whether there is another page.
	const { rows } = await db.query<OrderPage["orders"][number]>(
		`${MATCHING},
		page AS (
			SELECT * FROM matching
			WHERE $6::date IS NULL OR (order_date, order_id) < ($6::date, $7::int)
			ORDER BY order_date DESC, order_id DESC LIMIT $8
		)
		SELECT page.order_id AS "orderId", to_char(page.order_date, 'YYYY-MM-DD') AS "orderDate",
			page.customer, lines.items, lines.count AS "itemCount", lines.total
		FROM page CROSS JOIN LATERAL (
			SELECT count(*)::int AS count,
				coalesce(sum(order_items.quantity * order_items.unit_price), 0)::float8 AS total,
				coalesce((array_agg(products.name || ' x ' || order_items.quantity ORDER BY products.name))[1:${ITEMS_SHOWN}], '{}') AS items
			FROM order_items
			JOIN products ON products.org_id = order_items.org_id AND products.product_id = order_items.product_id
			WHERE order_items.org_id = $1 AND order_items.order_id = page.order_id
		) AS lines
		ORDER BY page.order_date DESC, page.order_id DESC`,
		[...values, after?.date ?? null, after?.id ?? null, limit + 1],
	);
	const total = await db.query<OrderPage["total"]>(
		`${MATCHING}
		SELECT (SELECT count(*)::int FROM matching) AS orders,
			coalesce(sum(order_items.quantity * order_items.unit_price), 0)::float8 AS revenue
		FROM matching
		JOIN order_items ON order_items.org_id = $1 AND order_items.order_id = matching.order_id`,
		values,
	);

	const orders = rows.slice(0, limit);
	const last = orders.at(-1);
	return {
		orders,
		total: total.rows[0] ?? { orders: 0, revenue: 0 },
		nextCursor:
			last && rows.length > limit
				? makeCursor({ date: last.orderDate, id: last.orderId }, filters)
				: null,
	};
}

// ---------------------------------------------------------------------------------------------
// create_order

export const newOrderSchema = z.strictObject(
	{
		customer: z
			.string()
			.trim()
			.min(1)
			.max(200)
			.describe("The customer's full name as it is stored, or their email address. Capitals don't matter."),
		items: z
			.array(
				z.strictObject(
					{
						product: z
							.string()
							.trim()
							.min(1)
							.max(200)
							.describe("The product's full name as it is stored, such as Basmati Rice 5kg. Capitals don't matter."),
						quantity: z.number().int().min(1).max(100_000).describe("How many units, a whole number."),
					},
					{ error: unknownField },
				),
			)
			.min(1, "An order needs at least one product.")
			.max(50, "An order can have at most 50 products.")
			.describe("What was ordered. Each product once."),
		orderDate: z.iso
			.date("Must be a real date, written YYYY-MM-DD.")
			.optional()
			.describe("The day of the order, YYYY-MM-DD, not in the future. Omit for today in Pakistan."),
	},
	{ error: unknownField },
);
export type NewOrder = z.infer<typeof newOrderSchema>;

// A price in the input would be ignored otherwise, and the user would believe that it counted.
function unknownField(issue: { code?: string; keys?: unknown }): string | undefined {
	if (issue.code !== "unrecognized_keys") return undefined;
	return `Unknown field ${(issue.keys as string[]).join(", ")}. A price or discount can't be set here: the price always comes from the product list. Tell the user so if they named one.`;
}

export const savedOrderSchema = z.object({
	orderId: z.number().int(),
	orderDate: z.string().describe("YYYY-MM-DD"),
	customer: z.string(),
	city: z.string(),
	items: z.array(
		z.object({
			product: z.string(),
			quantity: z.number().int(),
			unitPrice: z.number().describe("Copied from the product's list price just now"),
			amount: z.number(),
		}),
	),
	total: z.number(),
});
export type SavedOrder = z.infer<typeof savedOrderSchema>;

// What the model must fix before the order can be saved. All of it at once, not one by one.
export interface Problems {
	problems: string[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Run it in one "write" transaction. Everything is checked before the first insert, and if an
// insert still fails, the transaction undoes the ones before it.
export async function createOrder(
	db: Database,
	{ companyId }: Company,
	{ customer: who, items, orderDate }: NewOrder,
): Promise<SavedOrder | Problems> {
	const problems: string[] = [];

	const { rows: today } = await db.query<{ day: string }>(
		"SELECT to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD') AS day",
	);
	const day = orderDate ?? today[0]?.day ?? "";
	if (day > (today[0]?.day ?? "")) {
		problems.push(`orderDate ${day} is in the future. Today is ${today[0]?.day}.`);
	}

	// A wrong guess would be saved, and no tool can undo it. So a name must match in full, and a
	// part of one only gets suggestions. Another company's customer gives the same message as one
	// who doesn't exist, because neither this query nor row-level security lets it see either.
	const { rows: customers } = await db.query<{ id: number; name: string; city: string }>(
		`SELECT customer_id AS id, name, city FROM customers
		 WHERE org_id = $1 AND (lower(name) = lower($2) OR lower(email) = lower($2))
		 ORDER BY city LIMIT 6`,
		[companyId, who],
	);
	const [customer] = customers;
	if (!customer) {
		problems.push(
			`There is no customer "${who}". ${await suggest(db, companyId, "customers", who)} This tool can't add a customer.`,
		);
	} else if (customers.length > 1) {
		problems.push(
			`Several customers are called "${who}", in ${customers.map(({ city }) => city).join(", ")}. Ask the user for the right one's email address and send that as customer.`,
		);
	}

	const { rows: products } = await db.query<{ id: number; name: string }>(
		`SELECT product_id AS id, name FROM products
		 WHERE org_id = $1 AND lower(name) = ANY (SELECT lower(wanted) FROM unnest($2::text[]) AS wanted)`,
		[companyId, items.map(({ product }) => product)],
	);
	const lines = new Map<number, number>();
	for (const { product, quantity } of items) {
		const matches = products.filter(({ name }) => same(name, product));
		// Two products may differ only in capitals. Then the exact spelling decides.
		const found = matches.length > 1 ? matches.find(({ name }) => name === product) : matches[0];
		if (found && lines.has(found.id)) {
			problems.push(`"${found.name}" is listed twice. Send it once, with the whole quantity.`);
		} else if (found) {
			lines.set(found.id, quantity);
		} else if (matches.length) {
			problems.push(`"${product}" could be ${matches.map(({ name }) => `"${name}"`).join(" or ")}. Send the exact spelling.`);
		} else {
			problems.push(`There is no product "${product}". ${await suggest(db, companyId, "products", product)}`);
		}
	}

	if (problems.length || !customer) return { problems };

	const { rows: orders } = await db.query<{ id: number }>(
		"INSERT INTO orders (org_id, customer_id, order_date) VALUES ($1, $2, $3) RETURNING order_id AS id",
		[companyId, customer.id, day],
	);
	const orderId = orders[0]?.id;
	// The price is read and copied in this one statement, so it can't change in between.
	const { rows: saved } = await db.query<SavedOrder["items"][number]>(
		`WITH saved AS (
			INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
			SELECT $1, $2, products.product_id, line.quantity, products.list_price
			FROM unnest($3::int[], $4::int[]) AS line (product_id, quantity)
			JOIN products ON products.org_id = $1 AND products.product_id = line.product_id
			RETURNING product_id, quantity, unit_price
		)
		SELECT products.name AS product, saved.quantity, saved.unit_price::float8 AS "unitPrice",
			(saved.quantity * saved.unit_price)::float8 AS amount
		FROM saved JOIN products ON products.org_id = $1 AND products.product_id = saved.product_id
		ORDER BY products.name`,
		[companyId, orderId, [...lines.keys()], [...lines.values()]],
	);
	// A product deleted a moment ago would leave its line out. Throwing undoes the order too.
	if (orderId === undefined || saved.length !== lines.size) throw new Error("Not every line was saved.");

	return {
		orderId,
		orderDate: day,
		customer: customer.name,
		city: customer.city,
		items: saved,
		total: Number(saved.reduce((sum, { amount }) => sum + amount, 0).toFixed(2)),
	};
}

// Names that share a word with the one that wasn't found.
async function suggest(
	db: Database,
	companyId: string,
	table: "customers" | "products",
	name: string,
): Promise<string> {
	const { rows } = await db.query<{ name: string }>(
		`SELECT name FROM ${table}
		 WHERE org_id = $1 AND EXISTS (
			SELECT 1 FROM regexp_split_to_table(lower($2), '\\s+') AS word
			WHERE length(word) >= 3 AND strpos(lower(name), word) > 0
		 )
		 ORDER BY name LIMIT 5`,
		[companyId, name],
	);
	if (rows.length) {
		return `Similar names: ${rows.map(({ name }) => `"${name}"`).join(", ")}. Ask the user which one they mean.`;
	}
	const question = table === "customers" ? "quiet_customers" : "slow_products";
	return `To see all ${table}, use answer_business_question with ${question}.`;
}
