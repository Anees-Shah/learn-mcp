import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import type { Auth } from "./auth.ts";
import { listCompanies, listMembers } from "./companies.ts";
import { type Queryable, forTenant, logDatabaseError } from "./db.ts";
import { adminOnly, inviteMember, removeMember } from "./members.ts";
import { GROUPS, Refused, createOrder, getOrder, listOrders, orderSchema, salesSummary } from "./orders.ts";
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
import { getSettings, settingsSchema, updateSettings } from "./settings.ts";
import type { Tenant } from "./tenant.ts";

/** An error the model can act on: it says what went wrong and what to do next. */
function problem(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

/**
 * Runs a tool's work and turns any failure into words the model can use. Each call is logged with
 * its company and database, but never with what was asked or answered.
 */
async function attempt<T>(tenant: Tenant, tool: string, writes: boolean, work: () => Promise<T>) {
	console.log({ org: `org:${tenant.orgId}`, tool, database: tenant.database, requestId: tenant.requestId });
	try {
		return { result: await work() };
	} catch (error) {
		if (error instanceof Refused) return { failed: problem(error.message) };
		logDatabaseError(tool, tenant, error);
		return {
			failed: problem(
				writes
					? `The sales database had a problem, and ${tool} may or may not have saved. Check before trying again, so nothing is saved twice.`
					: `The sales database could not be reached just now. Try ${tool} again in a moment. If it keeps failing, tell the user.`,
			),
		};
	}
}

/** The same, for work on the company's sales database. */
const run = <T>(tenant: Tenant, tool: string, writes: boolean, work: (db: Queryable) => Promise<T>) =>
	attempt(tenant, tool, writes, () => forTenant(tenant, work));

const day = z.iso.date();
const from = day.optional().describe("First day to include, as YYYY-MM-DD");
const to = day.optional().describe("Last day to include, as YYYY-MM-DD");

const cell = z.union([z.string(), z.number(), z.null()]);
const rowSchema = z.record(z.string(), cell);
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const settingsText = (settings: z.infer<typeof settingsSchema>) =>
	`Currency: ${settings.currency}. Financial year starts in month ${settings.fiscalYearStart}. Large orders: ${settings.salesThreshold.toLocaleString("en-US")} or more.`;

const MEMBERS_SHOWN = 100;

/**
 * Builds a new MCP server for one tenant (a person in a company). Called once per request.
 * No tool takes a company or user ID: they come only from the verified token.
 * No tool accepts SQL: each runs a fixed query, with the company always as $1.
 */
export function createServer(tenant: Tenant, auth: Auth): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-07", version: "1.0.0" });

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
			const done = await run(tenant, "describe_schema", false, (db) => describeSchema(db, tenant.orgId));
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
			description: `Answer one of ten fixed questions about the user's company's sales, from its own data only. Use it whenever the user asks about revenue, products, customers, cities, orders or prices. Pick the closest question: ${QUESTION_NAMES.map((name) => `${name} (${QUESTIONS[name].title.toLowerCase()})`).join("; ")}. If none fits, say so rather than guessing. Amounts are in the company's currency, which get_company_settings returns.`,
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
			const done = await run(tenant, "answer_business_question", false, (db) => answerQuestion(db, tenant.orgId, question, limit));
			if (done.failed) return done.failed;
			const answer = done.result;
			const text =
				answer.rows.length === 0
					? `${answer.title}: this company has no sales data for this question yet.`
					: `${answer.title}:\n\n${table(answer.rows)}`;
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
			const done = await run(tenant, "compare_designs", false, (db) => compareDesigns(db, tenant.orgId, comparison));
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
						value: z.number().describe("Total in the company's currency"),
					}),
				),
				nextCursor: z.string().optional().describe("Present only when there are more orders"),
			}),
			annotations: READ_ONLY,
		},
		async (filters) => {
			const done = await run(tenant, "list_orders", false, (db) => listOrders(db, tenant.orgId, filters));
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
				"Total the company's sales by month, product or customer, for any dates. Use it when the user asks for totals over a period, or needs a customer's exact name. Months come newest first; products and customers come highest revenue first. The total covers every matching sale, even when only some groups are shown. Amounts are in the company's currency, which get_company_settings returns.",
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
			const done = await run(tenant, "get_sales_summary", false, (db) => salesSummary(db, tenant.orgId, input));
			if (done.failed) return done.failed;
			const { result } = done;
			const text = `Total: ${result.total.revenue.toLocaleString("en-US")} from ${result.total.orders} orders.\n\n${table(result.groups as Row[])}`;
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
				total: z.number().describe("In the company's currency"),
			}),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			const done = await run(tenant, "create_order", true, (db) => createOrder(db, tenant.orgId, input));
			if (done.failed) return done.failed;
			const order = done.result;
			const text = `Saved order ${order.orderNo} for ${order.customer}, dated ${order.orderDate}. Total: ${order.total.toLocaleString("en-US")}.\n\n${table(order.items)}`;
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
			const done = await attempt(tenant, "list_company_members", false, async () => {
				adminOnly(tenant, "list its members");
				return listMembers(env.DB, tenant.orgId, MEMBERS_SHOWN + 1);
			});
			if (done.failed) return done.failed;
			const found = done.result;
			const members = found.slice(0, MEMBERS_SHOWN).map(({ name, email, role }) => ({ name, email, role }));
			return {
				content: [
					{ type: "text", text: members.map((one) => `- ${one.name} (${one.email}, ${one.role})`).join("\n") },
				],
				structuredContent: { members, more: found.length > MEMBERS_SHOWN },
			};
		},
	);

	server.registerTool(
		"get_order",
		{
			title: "Read one order",
			description:
				"Read one of the company's orders by its number, with every product, quantity and price. Use it when the user names an order such as SO-1042, or wants the details of one from list_orders.",
			inputSchema: z.object({
				orderNo: z.string().trim().regex(/^SO-[0-9A-Z]{1,20}$/i, "Use an order number such as SO-1042").describe("The order's number, such as SO-1042"),
			}),
			outputSchema: orderSchema,
			annotations: READ_ONLY,
		},
		async ({ orderNo }) => {
			const done = await run(tenant, "get_order", false, (db) => getOrder(db, tenant.orgId, orderNo));
			if (done.failed) return done.failed;
			const order = done.result;
			const text = `Order ${order.orderNo} for ${order.customer}, dated ${order.orderDate}. Total: ${order.total.toLocaleString("en-US")}.\n\n${table(order.items)}`;
			return { content: [{ type: "text", text }], structuredContent: order };
		},
	);

	server.registerTool(
		"list_my_companies",
		{
			title: "List my companies",
			description:
				"List the companies the user belongs to, with their role in each, and show which one this connection works in. Use it when the user asks which company they are in or wants to change company. No tool can change company: the user disconnects this connector, connects it again, and picks the other company on the sign-in pages.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				companies: z.array(z.object({ name: z.string(), role: z.enum(["admin", "member"]), current: z.boolean() })),
			}),
			annotations: READ_ONLY,
		},
		async () => {
			const done = await attempt(tenant, "list_my_companies", false, () => listCompanies(env.DB, tenant.userId));
			if (done.failed) return done.failed;
			const companies = done.result.map(({ id, name, role }) => ({ name, role, current: id === tenant.orgId }));
			const lines = companies.map((one) => `- ${one.name} (${one.role})${one.current ? ", in use now" : ""}`);
			const text = [...lines, ...(companies.length > 1 ? ["To work in another company, disconnect this connector and connect it again."] : [])].join("\n");
			return { content: [{ type: "text", text }], structuredContent: { companies } };
		},
	);

	server.registerTool(
		"get_company_settings",
		{
			title: "Read company settings",
			description:
				"Read the company's settings: its currency, the month its financial year starts, and the value from which an order counts as large. Use it before talking about currencies, financial years or large orders. A change can take about a minute to show here.",
			inputSchema: z.object({}),
			outputSchema: settingsSchema,
			annotations: READ_ONLY,
		},
		async () => {
			const done = await attempt(tenant, "get_company_settings", false, () => getSettings(env.SETTINGS, tenant));
			if (done.failed) return done.failed;
			return { content: [{ type: "text", text: settingsText(done.result) }], structuredContent: done.result };
		},
	);

	server.registerTool(
		"update_company_settings",
		{
			title: "Change company settings",
			description:
				"Change the settings for everyone in the company. Only company admins may use it. Use it only when the user clearly asks for a change, and send only the settings to change. Changing the currency relabels amounts and does not convert them, so say so first.",
			inputSchema: settingsSchema.partial().refine((input) => Object.values(input).some((value) => value !== undefined), "Send at least one setting to change"),
			outputSchema: settingsSchema,
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async (changes) => {
			const done = await attempt(tenant, "update_company_settings", true, async () => {
				adminOnly(tenant, "change its settings");
				return updateSettings(env.SETTINGS, tenant, changes);
			});
			if (done.failed) return done.failed;
			return { content: [{ type: "text", text: `Saved. ${settingsText(done.result)}` }], structuredContent: done.result };
		},
	);

	server.registerTool(
		"invite_member",
		{
			title: "Invite someone to the company",
			description:
				"Invite a person to the user's company by email. Only company admins may use it. Use it only when the user clearly asks, and has given the email. No email is sent, so tell the user to pass on the link in the result. An admin can change settings and manage people, so choose that role only if the user asks for it.",
			inputSchema: z.object({
				email: z.email().max(200).describe("The person's email address"),
				role: z.enum(["admin", "member"]).default("member"),
			}),
			outputSchema: z.object({ email: z.string(), role: z.enum(["admin", "member"]), expiresOn: z.string(), acceptAt: z.string() }),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async (input) => {
			const done = await attempt(tenant, "invite_member", true, () => inviteMember(auth, tenant, input));
			if (done.failed) return done.failed;
			const result = { ...done.result, acceptAt: `${env.BETTER_AUTH_URL}/invitations` };
			const text = `Invited ${result.email} as ${result.role}, until ${result.expiresOn}. No email is sent. Ask them to sign in with that address at ${result.acceptAt} and accept.`;
			return { content: [{ type: "text", text }], structuredContent: result };
		},
	);

	server.registerTool(
		"remove_member",
		{
			title: "Remove someone from the company",
			description:
				"Remove a person from the user's company. They lose access to it at once. Only company admins may use it. Use it only when the user clearly asks to remove a specific person, and confirm the email with them first. It doesn't delete the person's account or any sales data.",
			inputSchema: z.object({ email: z.email().max(200).describe("The email of the person to remove, from list_company_members") }),
			outputSchema: z.object({ email: z.string(), name: z.string() }),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async (input) => {
			const done = await attempt(tenant, "remove_member", true, () => removeMember(auth, tenant, input));
			if (done.failed) return done.failed;
			return { content: [{ type: "text", text: `Removed ${done.result.name} (${done.result.email}).` }], structuredContent: done.result };
		},
	);

	return server;
}
