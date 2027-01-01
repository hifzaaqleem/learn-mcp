import { McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { companyMemberSchema, listMembers } from "./companies.ts";
import { CommitError, type Database, withDatabase } from "./db.ts";
import { getIdentity } from "./identity.ts";
import {
	createOrder,
	listOrders,
	newOrderSchema,
	type OrderPage,
	orderPageSchema,
	type Problems,
	readCursor,
	type SavedOrder,
	savedOrderSchema,
} from "./orders.ts";
import {
	type Answer,
	answerQuestion,
	answerSchema,
	type Company,
	type Comparison,
	compareDesigns,
	comparisonSchema,
	describeSchema,
	QUESTION_GUIDE,
	QUESTION_NAMES,
	type Schema,
	schemaSchema,
	SUMMARY_BY,
	type Summary,
	summarizeSales,
	summarySchema,
} from "./sales.ts";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

// It adds an order and changes nothing that exists, so it isn't destructive. But calling it twice
// saves two orders, so it isn't idempotent, and an app should ask its user first.
const ADDS_DATA = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const NO_SALES =
	"The user's company has no sales data yet. This isn't an error, and trying again won't help.";

// The period, for every tool that takes one.
const PERIOD = {
	from: z.iso
		.date("Must be a real date, written YYYY-MM-DD.")
		.optional()
		.describe("Count only orders on or after this date, YYYY-MM-DD. Omit to start at the first sale."),
	to: z.iso
		.date("Must be a real date, written YYYY-MM-DD.")
		.optional()
		.describe("Count only orders on or before this date, YYYY-MM-DD. Omit to end at the latest sale."),
};
const inOrder = ({ from, to }: { from?: string; to?: string }) => !from || !to || from <= to;
const NOT_IN_ORDER = { path: ["from"], message: "Must not be after to." };

// A tool error, not a thrown one, so the model can read it and try again.
// Input that breaks a schema never gets this far: the SDK returns it as a tool
// error too, naming the field and using any message set in the schema.
function toolError(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

// For when Neon or D1 itself fails. The cause goes to the Worker's logs, and the model
// gets a message that says what to do next.
function storageError(tool: string, error: unknown, text: string) {
	console.error(`${tool}: storage failed`, error instanceof Error ? error.message : error);
	return toolError(text);
}

const rupees = (amount: number) => `Rs ${amount.toLocaleString("en-US")}`;

function schemaText({ tables }: Schema): string {
	return tables
		.map((table) =>
			[
				`${table.name} (${table.rows} rows): ${table.purpose}`,
				...table.columns.map(({ name, type, required }) => `  ${name} ${type}${required ? "" : ", optional"}`),
				...[table.primaryKey, ...table.foreignKeys, ...table.rules].map((rule) => `  ${rule}`),
			].join("\n"),
		)
		.join("\n\n");
}

function answerText({ question, rows, hasMore, total, firstSale, lastSale }: Answer): string {
	if (!lastSale) return NO_SALES;
	const [first] = rows;
	return [
		`${question}. Money is in Pakistani rupees. The company's sales run from ${firstSale} to ${lastSale}.`,
		...(first
			? [Object.keys(first).join(" | "), ...rows.map((row) => Object.values(row).map((value) => value ?? "none").join(" | "))]
			: ["Nothing matches these dates."]),
		`All sales in this period: ${total.orders} orders, ${rupees(total.revenue)}.`,
		...(hasMore ? ["There are more rows. Ask again with a higher limit to see them."] : []),
	].join("\n");
}

function ordersText({ orders, total, nextCursor }: OrderPage): string {
	if (total.orders === 0) {
		return "No orders match. If you used filters, check the spelling of the name or try a wider period. Without filters, it means that the company has no orders yet.";
	}
	return [
		`${total.orders} orders match, worth ${rupees(total.revenue)} in total. Newest first, ${orders.length} on this page:`,
		...orders.map(
			({ orderId, orderDate, customer, items, itemCount, total }) =>
				`- ${orderId} | ${orderDate} | ${customer} | ${rupees(total)} | ${items.join(", ")}${itemCount > items.length ? ` and ${itemCount - items.length} more` : ""}`,
		),
		nextCursor
			? `There are more orders. For the next page, call list_orders with the same filters and cursor "${nextCursor}".`
			: "This is the last page.",
	].join("\n");
}

function savedText({ orderId, orderDate, customer, city, items, total }: SavedOrder): string {
	return [
		`Saved order ${orderId} for ${customer} in ${city}, dated ${orderDate}:`,
		...items.map(
			({ product, quantity, unitPrice, amount }) =>
				`- ${quantity} x ${product} at ${rupees(unitPrice)} = ${rupees(amount)}`,
		),
		`Total: ${rupees(total)}. The prices are today's list prices.`,
	].join("\n");
}

function summaryText({ by, rows, total, othersRevenue, firstSale, lastSale }: Summary): string {
	if (!lastSale) return NO_SALES;
	const [first] = rows;
	return [
		`Sales by ${by}. Money is in Pakistani rupees, and share is a percentage of the total. The company's sales run from ${firstSale} to ${lastSale}.`,
		...(first
			? [Object.keys(first).join(" | "), ...rows.map((row) => Object.values(row).join(" | "))]
			: ["Nothing matches these dates."]),
		...(othersRevenue ? [`All others together: ${rupees(othersRevenue)}.`] : []),
		`Total: ${total.orders} orders, ${rupees(total.revenue)}.`,
	].join("\n");
}

function comparisonText(result: Comparison): string {
	if (result.cities.length === 0) return NO_SALES;
	const { spreadsheet, tables } = result.copiesOfCustomerDetails;
	return [
		"Revenue by city, asked of the old spreadsheet and of the normalized tables:",
		...result.cities.map(
			({ city, spreadsheet, tables, difference }) =>
				`- ${city}: spreadsheet ${rupees(spreadsheet)}, tables ${rupees(tables)}${difference ? " (different)" : ""}`,
		),
		"",
		"Problems in the spreadsheet:",
		...result.customersWithSeveralCities.map(
			({ customer, spreadsheetCities, tablesCity }) =>
				`- ${customer} has several cities: ${spreadsheetCities.map(({ city, orders, firstOrder, lastOrder }) => `${city} on ${orders} orders, first on ${firstOrder}, last on ${lastOrder}`).join("; ")}. The tables store one: ${tablesCity}, from the newest order.`,
		),
		`- Customer details are typed ${spreadsheet} times. The tables store them ${tables} times, once per customer.`,
		`- ${result.cellsWithSeveralValues} rows hold several products in one cell.`,
		`- Products in only one order, which would be lost if that order were deleted: ${result.productsInOneOrder.join(", ") || "none"}.`,
	].join("\n");
}

// The handler calls this for every request, so no server or tool state outlives a request.
// Which company it is always comes from getIdentity(ctx), never from a tool's input.
export function createServer(authDb: D1Database, databaseUrl: string): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-06", version: "0.6.0" });

	// Shared by all the sales tools: runs the queries for the signed-in user's company, and
	// turns a database failure into an answer that the model can act on.
	async function fromSales<T extends Record<string, unknown>>(
		tool: string,
		ctx: ServerContext,
		read: (db: Database, company: Company) => Promise<T>,
		text: (result: T) => string,
	) {
		const company = getIdentity(ctx);
		let result: T;
		try {
			result = await withDatabase(databaseUrl, (db) => read(db, company));
		} catch (error) {
			return storageError(
				tool,
				error,
				"Could not read the sales database just now. Try once more. If it fails again, tell the user the sales data is temporarily unavailable, not that there are no sales.",
			);
		}
		return {
			content: [{ type: "text" as const, text: text(result) }],
			structuredContent: result,
		};
	}

	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database",
			description:
				"Describe how the company's sales database is designed: its tables, what each is for, their columns, primary and foreign keys and rules, and how many rows the company has in each. Use when the user asks what data there is, how the tables are linked, or why the database is designed this way. It returns no sales figures or customer names: use answer_business_question for those.",
			inputSchema: z.object({}),
			outputSchema: schemaSchema,
			annotations: READ_ONLY,
		},
		(_, ctx) => fromSales("describe_schema", ctx, describeSchema, schemaText),
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description:
				"Answer a question about the company's own sales with exact figures from its database. Use when the user asks about revenue, orders, products, customers, cities or prices, such as who bought the most last month. Choose the closest of ten fixed questions, and add dates to limit the period. Amounts are in Pakistani rupees. The result also gives the total orders and revenue for the whole period, and the dates of the first and latest sale, which shows what \"last month\" can mean for this data. It can't run other queries or SQL. For plain totals by month, product or customer prefer get_sales_summary, and to see the orders themselves use list_orders. To explain the tables use describe_schema, and for problems in the old spreadsheet use compare_designs.",
			inputSchema: z
				.object({
					question: z.enum(QUESTION_NAMES).describe(`Which question to answer. ${QUESTION_GUIDE}.`),
					...PERIOD,
					limit: z
						.number()
						.int()
						.min(1)
						.max(50)
						.default(12)
						.describe("How many rows to return, 1 to 50. Defaults to 12, which is a year of months."),
				})
				.refine(inOrder, NOT_IN_ORDER),
			outputSchema: answerSchema,
			annotations: READ_ONLY,
		},
		({ question, ...options }, ctx) =>
			fromSales(
				"answer_business_question",
				ctx,
				(db, company) => answerQuestion(db, company, question, options),
				answerText,
			),
	);

	server.registerTool(
		"list_orders",
		{
			title: "List orders",
			description:
				"List the company's own orders, newest first, one page at a time. Each has its number, date, customer, products and value in Pakistani rupees. Use when the user wants to see or find particular orders, such as last week's orders, a customer's orders or the orders with a product in them. Filters can be combined. The result also gives the number and value of all matching orders, so don't fetch more pages only to add them up. Fetch the next page only if the user wants to see more. For totals by month, product or customer use get_sales_summary.",
			inputSchema: z
				.object({
					...PERIOD,
					customer: z
						.string()
						.trim()
						.min(1)
						.max(100)
						.optional()
						.describe("Only orders from customers whose name contains this text, such as Karachi. Capitals don't matter."),
					product: z
						.string()
						.trim()
						.min(1)
						.max(100)
						.optional()
						.describe("Only orders with a product whose name contains this text, such as rice. Capitals don't matter."),
					limit: z
						.number()
						.int()
						.min(1)
						.max(50)
						.default(20)
						.describe("How many orders on a page, 1 to 50. Defaults to 20."),
					cursor: z
						.string()
						.max(300)
						.optional()
						.describe("nextCursor from the page before, unchanged and with the same filters. Omit for the first page."),
				})
				.refine(inOrder, NOT_IN_ORDER),
			outputSchema: orderPageSchema,
			annotations: READ_ONLY,
		},
		async ({ cursor, limit, ...filters }, ctx) => {
			const after = cursor === undefined ? undefined : readCursor(cursor, filters);
			if (cursor !== undefined && !after) {
				return toolError(
					"This cursor doesn't belong to these filters, or it was changed. Send nextCursor exactly as it was, with the same filters as before, or leave cursor out to start at the first page.",
				);
			}
			return fromSales(
				"list_orders",
				ctx,
				(db, company) => listOrders(db, company, filters, { after, limit }),
				ordersText,
			);
		},
	);

	server.registerTool(
		"create_order",
		{
			title: "Create an order",
			description:
				"Save one new order for a customer of the company, with its products and quantities. Use when the user clearly asks to record, place or add an order. Don't use it to estimate a price or to try something out: the order is real, and no tool can change or delete it. Customer and product names must match in full. If one doesn't, nothing is saved and the error suggests similar names: ask the user, don't guess. The price always comes from the product list and can't be sent. Call it once for each order, and afterwards tell the user the order number, the prices and the total.",
			inputSchema: newOrderSchema,
			outputSchema: savedOrderSchema,
			annotations: ADDS_DATA,
		},
		async (order, ctx) => {
			const company = getIdentity(ctx);
			let result: SavedOrder | Problems;
			try {
				result = await withDatabase(databaseUrl, (db) => createOrder(db, company, order), "write");
			} catch (error) {
				return storageError(
					"create_order",
					error,
					error instanceof CommitError
						? "The connection failed at the last moment, so the order may or may not have been saved. Don't send it again yet. First use list_orders for this customer and date. Only if the order isn't there, create it again."
						: "Could not save the order just now. Nothing was saved, not even a part of it. Try once more. If it fails again, tell the user that the order was not recorded.",
				);
			}
			if ("problems" in result) {
				return toolError(
					["Nothing was saved. Fix this and call create_order again:", ...result.problems.map((problem) => `- ${problem}`)].join("\n"),
				);
			}
			return {
				content: [{ type: "text", text: savedText(result) }],
				structuredContent: result,
			};
		},
	);

	server.registerTool(
		"get_sales_summary",
		{
			title: "Summarize sales",
			description:
				"Total the company's own sales by month, product or customer, with each one's share of the revenue. Use when the user asks for an overview or a report, such as sales per month, best products or biggest customers. Amounts are in Pakistani rupees. Whatever is beyond the limit is added up as others, so the result is complete and its sums and percentages are ready to quote. For other questions, such as prices, cities or quiet customers, use answer_business_question. To see the orders themselves use list_orders.",
			inputSchema: z
				.object({
					by: z.enum(SUMMARY_BY).describe("What each row is: a month, a product or a customer."),
					...PERIOD,
					limit: z
						.number()
						.int()
						.min(1)
						.max(50)
						.default(12)
						.describe("How many rows to return, 1 to 50. Defaults to 12, which is a year of months."),
				})
				.refine(inOrder, NOT_IN_ORDER),
			outputSchema: summarySchema,
			annotations: READ_ONLY,
		},
		({ by, ...options }, ctx) =>
			fromSales("get_sales_summary", ctx, (db, company) => summarizeSales(db, company, by, options), summaryText),
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the spreadsheet with the tables",
			description:
				"Compare the company's old flat sales spreadsheet with the normalized tables that replaced it. It asks both for revenue by city, and lists where they differ and why: customers with several cities, cells with several values, repeated customer details, and products that one deletion would lose. Use when the user asks why the old spreadsheet was wrong or contradicted itself, why a customer had two cities, or why normalization matters. For ordinary sales figures use answer_business_question.",
			inputSchema: z.object({}),
			outputSchema: comparisonSchema,
			annotations: READ_ONLY,
		},
		(_, ctx) => fromSales("compare_designs", ctx, compareDesigns, comparisonText),
	);

	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List the people in the user's company, with each one's name, email address and role (admin or member). Use when the user asks who is in their company, team or account, or who its admins are. These are the people who can sign in, not the shops that buy: for those use answer_business_question. Only company admins may use it: anyone else gets a 403 error.",
			inputSchema: z.object({}),
			outputSchema: z.object({ members: z.array(companyMemberSchema) }),
			annotations: READ_ONLY,
		},
		async (_, ctx) => {
			const { companyId, role } = getIdentity(ctx);
			// Checked here, on every call: hiding the tool from members wouldn't stop a call to it.
			if (role !== "admin") {
				return toolError(
					"403 Forbidden: only company admins can list the company's members, and this user's role is member. Trying again won't help. Tell the user to ask an admin of their company.",
				);
			}
			let members: Awaited<ReturnType<typeof listMembers>>;
			try {
				members = await listMembers(authDb, companyId);
			} catch (error) {
				return storageError(
					"list_company_members",
					error,
					"Could not read the company's members just now. Try once more. If it fails again, tell the user the list is temporarily unavailable.",
				);
			}
			const lines = members.map(({ name, email, role }) => `- ${name} <${email}> (${role})`);
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: { members },
			};
		},
	);

	return server;
}
