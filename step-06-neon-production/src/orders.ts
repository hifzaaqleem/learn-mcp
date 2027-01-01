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
