import { McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { companyMemberSchema, listMembers } from "./companies.ts";
import { type Database, withDatabase } from "./db.ts";
import { getIdentity } from "./identity.ts";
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
} from "./sales.ts";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

const NO_SALES =
	"The user's company has no sales data yet. This isn't an error, and trying again won't help.";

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
	const server = new McpServer({ name: "learn-mcp-step-05", version: "0.5.0" });

	// Shared by the three sales tools: runs the queries for the signed-in user's company, and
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
				"Answer a question about the company's own sales with exact figures from its database. Use when the user asks about revenue, orders, products, customers, cities or prices, such as who bought the most last month. Choose the closest of ten fixed questions, and add dates to limit the period. Amounts are in Pakistani rupees. The result also gives the total orders and revenue for the whole period, and the dates of the first and latest sale, which shows what \"last month\" can mean for this data. It can't run other queries or SQL. To explain the tables use describe_schema, and for problems in the old spreadsheet use compare_designs.",
			inputSchema: z
				.object({
					question: z.enum(QUESTION_NAMES).describe(`Which question to answer. ${QUESTION_GUIDE}.`),
					from: z.iso
						.date("Must be a real date, written YYYY-MM-DD.")
						.optional()
						.describe("Count only orders on or after this date, YYYY-MM-DD. Omit to start at the first sale."),
					to: z.iso
						.date("Must be a real date, written YYYY-MM-DD.")
						.optional()
						.describe("Count only orders on or before this date, YYYY-MM-DD. Omit to end at the latest sale."),
					limit: z
						.number()
						.int()
						.min(1)
						.max(50)
						.default(12)
						.describe("How many rows to return, 1 to 50. Defaults to 12, which is a year of months."),
				})
				.refine(({ from, to }) => !from || !to || from <= to, {
					path: ["from"],
					message: "Must not be after to.",
				}),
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
