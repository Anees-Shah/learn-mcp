import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { type Caller, listMembers } from "./companies.ts";
import { type Queryable, forTenant, logDatabaseError } from "./db.ts";
import { GROUPS, Refused, createOrder, listOrders, salesSummary } from "./orders.ts";
import {
	COMPARISONS,
	COMPARISON_NAMES,
	QUESTIONS,
	QUESTION_NAMES,
	type Row,
	answerQuestion,
	compareDesigns,
	describeSchema,
	table,
} from "./sales.ts";

/** An error the model can act on: it says what went wrong and what to do next. */
function problem(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

/** Runs a tool's queries for the caller's company, and turns any failure into words the model can use. */
async function run<T>(caller: Caller, tool: string, writes: boolean, work: (db: Queryable) => Promise<T>) {
	try {
		return { result: await forTenant(caller, work) };
	} catch (error) {
		if (error instanceof Refused) return { failed: problem(error.message) };
		logDatabaseError(tool, error);
		return {
			failed: problem(
				writes
					? `The sales database had a problem, and ${tool} may or may not have saved. Call list_orders to check before trying again, so nothing is saved twice.`
					: `The sales database could not be reached just now. Try ${tool} again in a moment. If it keeps failing, tell the user.`,
			),
		};
	}
}

const day = z.iso.date();
const from = day.optional().describe("First day to include, as YYYY-MM-DD");
const to = day.optional().describe("Last day to include, as YYYY-MM-DD");

const cell = z.union([z.string(), z.number(), z.null()]);
const rowSchema = z.record(z.string(), cell);
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const MEMBERS_SHOWN = 100;

/**
 * Builds a new MCP server for one caller. Called once per request.
 * No tool takes a company or user ID: they come only from the verified token.
 * No tool accepts SQL: each runs a fixed query, with the company always as $1.
 */
export function createServer(caller: Caller): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-06", version: "1.0.0" });

	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database",
			description:
				"Describe the tables in the user's sales database: columns, primary keys, foreign keys, unique and check rules, and how many rows their company has in each. Use it when the user asks how the data is organised, what is stored, or why the design is normalized. It returns no sales figures; use answer_business_question for those.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				tables: z.array(
					z.object({
						table: z.string(),
						rows: z.number().describe("Rows belonging to the user's company"),
						columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
						primaryKey: z.string(),
						foreignKeys: z.array(z.string()),
						unique: z.array(z.string()),
						checks: z.array(z.string()),
					}),
				),
			}),
			annotations: READ_ONLY,
		},
		async () => {
			const done = await run(caller, "describe_schema", false, (db) => describeSchema(db, caller.orgId));
			if (done.failed) return done.failed;
			const tables = done.result;
			const text = tables
				.map(
					(one) =>
						`${one.table} (${one.rows} rows): ${one.columns.map((c) => c.name).join(", ")}\n  ${one.primaryKey}${one.foreignKeys.map((fk) => `\n  ${fk}`).join("")}`,
				)
				.join("\n");
			return { content: [{ type: "text", text }], structuredContent: { tables } };
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description: `Answer one of ten fixed questions about the user's company's sales, from its own data only. Use it whenever the user asks about revenue, products, customers, cities, orders or prices. Pick the closest question: ${QUESTION_NAMES.map((name) => `${name} (${QUESTIONS[name].title.toLowerCase()})`).join("; ")}. If none fits, say so rather than guessing. Amounts are in Pakistani rupees.`,
			inputSchema: z.object({
				question: z.enum(QUESTION_NAMES).describe("Which question to answer"),
				limit: z
					.number()
					.int()
					.min(1)
					.max(20)
					.default(5)
					.describe("For lists such as top products: how many rows to return. Ignored by monthly_revenue, revenue_by_category, average_order_value and price_changes"),
			}),
			outputSchema: z.object({ question: z.enum(QUESTION_NAMES), title: z.string(), rows: z.array(rowSchema) }),
			annotations: READ_ONLY,
		},
		async ({ question, limit }) => {
			const done = await run(caller, "answer_business_question", false, (db) => answerQuestion(db, caller.orgId, question, limit));
			if (done.failed) return done.failed;
			const answer = done.result;
			const text =
				answer.rows.length === 0
					? `${answer.title}: this company has no sales data for this question yet.`
					: `${answer.title} (amounts in PKR):\n\n${table(answer.rows)}`;
			return { content: [{ type: "text", text }], structuredContent: answer };
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the old spreadsheet with the database",
			description: `Ask the same question of the company's old flat sales spreadsheet and of the normalized database, and show where the spreadsheet gives a wrong answer and why (duplicated customers, cells holding two products, products it can't hold). Use it when the user asks why the data was moved out of the spreadsheet, or about a mismatch such as a customer with two cities. Comparisons: ${COMPARISON_NAMES.map((name) => `${name} (${COMPARISONS[name].title})`).join("; ")}.`,
			inputSchema: z.object({ comparison: z.enum(COMPARISON_NAMES).describe("Which question to ask of both designs") }),
			outputSchema: z.object({
				comparison: z.enum(COMPARISON_NAMES),
				title: z.string(),
				flat: z.array(rowSchema).describe("The answer from the flat spreadsheet"),
				normalized: z.array(rowSchema).describe("The answer from the normalized tables"),
				differences: z.array(z.string()),
				anomalies: z.object({
					multiValuedRows: z.number().describe("Spreadsheet rows with more than one product in a cell"),
					update: z.array(z.string()).describe("Update anomalies: the same fact stored differently"),
					insert: z.array(z.string()).describe("Insert anomalies: facts the spreadsheet can't hold"),
					delete: z.array(z.string()).describe("Delete anomalies: facts lost when a row is deleted"),
				}),
			}),
			annotations: READ_ONLY,
		},
		async ({ comparison }) => {
			const done = await run(caller, "compare_designs", false, (db) => compareDesigns(db, caller.orgId, comparison));
			if (done.failed) return done.failed;
			const result = done.result;
			const { anomalies } = result;
			const text = [
				result.title,
				`Spreadsheet:\n${table(result.flat)}`,
				`Database:\n${table(result.normalized)}`,
				...result.differences,
				...anomalies.update,
				...anomalies.insert,
				...(anomalies.delete.length ? [`${anomalies.delete.length} customers are on a single row, so deleting that sale would delete them too.`] : []),
			].join("\n\n");
			return { content: [{ type: "text", text }], structuredContent: result };
		},
	);

	server.registerTool(
		"list_orders",
		{
			title: "List orders",
			description:
				"List the company's individual orders, newest first, one page at a time, with each order's number, date, customer and value. Use it to find or browse orders, filtered by dates, customer or product. For totals, use get_sales_summary instead of adding up pages.",
			inputSchema: z.object({
				from,
				to,
				customer: z.string().trim().min(1).max(100).optional().describe("Only customers whose name contains this text"),
				product: z.string().trim().min(1).max(100).optional().describe("Only orders with a product whose name contains this text"),
				limit: z.number().int().min(1).max(50).default(20).describe("How many orders to return"),
				cursor: z
					.string()
					.max(200)
					.optional()
					.describe("For the next page only: the nextCursor from the previous result. Keep the filters the same"),
			}),
			outputSchema: z.object({
				orders: z.array(
					z.object({
						order_no: z.string(),
						order_date: z.string(),
						customer: z.string(),
						city: z.string(),
						lines: z.number().describe("How many different products are on the order"),
						value: z.number().describe("Total in Pakistani rupees"),
					}),
				),
				nextCursor: z.string().optional().describe("Present only when there are more orders"),
			}),
			annotations: READ_ONLY,
		},
		async (filters) => {
			const done = await run(caller, "list_orders", false, (db) => listOrders(db, caller.orgId, filters));
			if (done.failed) return done.failed;
			const page = done.result;
			const text =
				page.orders.length === 0
					? "No orders match."
					: `${table(page.orders)}${page.nextCursor ? "\n\nThere are more orders: call list_orders again with nextCursor as cursor." : ""}`;
			return { content: [{ type: "text", text }], structuredContent: page };
		},
	);

	server.registerTool(
		"get_sales_summary",
		{
			title: "Summarize sales",
			description:
				"Total the company's sales by month, product or customer, for any dates. Use it when the user asks for totals over a period, or needs a customer's exact name. Months come newest first; products and customers come highest revenue first. The total covers every matching sale, even when only some groups are shown. Amounts are in Pakistani rupees.",
			inputSchema: z.object({
				groupBy: z.enum(GROUPS).describe("What each row of the summary is"),
				from,
				to,
				limit: z.number().int().min(1).max(50).default(12).describe("How many groups to return"),
			}),
			outputSchema: z.object({
				groupBy: z.enum(GROUPS),
				total: z.object({ orders: z.number(), units: z.number(), revenue: z.number() }),
				groups: z.array(rowSchema),
				more: z.boolean().describe("True when there are more groups than were returned"),
			}),
			annotations: READ_ONLY,
		},
		async (input) => {
			const done = await run(caller, "get_sales_summary", false, (db) => salesSummary(db, caller.orgId, input));
			if (done.failed) return done.failed;
			const { result } = done;
			const text = `Total: ${result.total.revenue.toLocaleString("en-US")} PKR from ${result.total.orders} orders.\n\n${table(result.groups as Row[])}`;
			return { content: [{ type: "text", text }], structuredContent: result };
		},
	);

	server.registerTool(
		"create_order",
		{
			title: "Create an order",
			description:
				"Save a new sales order for one of the company's existing customers. Use it only when the user clearly asks to add or place an order, and has given the customer, the products and the quantities. Prices come from the product list, so never ask for or guess one. Each call saves another order, so don't repeat a call that worked. It can't add customers or products, or change an existing order.",
			inputSchema: z.object({
				customer: z.string().trim().min(1).max(200).describe("The customer's exact name, or their email"),
				orderDate: day.optional().describe("The order's date as YYYY-MM-DD, not in the future. Leave out for today"),
				items: z
					.array(
						z.object({
							product: z.string().trim().min(1).max(200).describe("The product's exact name"),
							quantity: z.number().int().min(1).max(10_000),
						}),
					)
					.min(1)
					.max(20)
					.describe("What was ordered, each product once"),
			}),
			outputSchema: z.object({
				orderNo: z.string(),
				orderDate: z.string(),
				customer: z.string(),
				items: z.array(
					z.object({ product: z.string(), quantity: z.number(), unitPrice: z.number(), value: z.number() }),
				),
				total: z.number().describe("In Pakistani rupees"),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			const done = await run(caller, "create_order", true, (db) => createOrder(db, caller.orgId, input));
			if (done.failed) return done.failed;
			const order = done.result;
			const text = `Saved order ${order.orderNo} for ${order.customer}, dated ${order.orderDate}. Total: ${order.total.toLocaleString("en-US")} PKR.\n\n${table(order.items)}`;
			return { content: [{ type: "text", text }], structuredContent: order };
		},
	);

	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List the people in the user's company, with their names, emails and roles. Use it when the user asks who is in their company, team or account. Only company admins may use it.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				members: z.array(
					z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) }),
				),
				more: z.boolean().describe(`True when the company has more than ${MEMBERS_SHOWN} people`),
			}),
			annotations: READ_ONLY,
		},
		async () => {
			if (caller.role !== "admin") {
				return problem(
					"403 Forbidden: only a company admin can list its members, and this user is a member. Don't try again. Suggest asking a company admin.",
				);
			}
			const found = await listMembers(env.DB, caller.orgId, MEMBERS_SHOWN + 1);
			const members = found.slice(0, MEMBERS_SHOWN).map(({ name, email, role }) => ({ name, email, role }));
			return {
				content: [
					{ type: "text", text: members.map((one) => `- ${one.name} (${one.email}, ${one.role})`).join("\n") },
				],
				structuredContent: { members, more: found.length > MEMBERS_SHOWN },
			};
		},
	);

	return server;
}
