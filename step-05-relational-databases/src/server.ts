import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { type Caller, listMembers } from "./companies.ts";
import { withDatabase } from "./db.ts";
import {
	COMPARISONS,
	COMPARISON_NAMES,
	QUESTIONS,
	QUESTION_NAMES,
	answerQuestion,
	compareDesigns,
	describeSchema,
	table,
} from "./sales.ts";

/** An error the model can act on: it says what went wrong and what to do next. */
function problem(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

const databaseDown = (tool: string) =>
	problem(`The sales database could not be reached just now. Try ${tool} again in a moment. If it keeps failing, tell the user.`);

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
	const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });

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
			let tables;
			try {
				tables = await withDatabase(env.DATABASE_URL, (db) => describeSchema(db, caller.orgId));
			} catch (error) {
				console.error("describe_schema failed", error);
				return databaseDown("describe_schema");
			}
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
			let answer;
			try {
				answer = await withDatabase(env.DATABASE_URL, (db) => answerQuestion(db, caller.orgId, question, limit));
			} catch (error) {
				console.error("answer_business_question failed", error);
				return databaseDown("answer_business_question");
			}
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
			let result;
			try {
				result = await withDatabase(env.DATABASE_URL, (db) => compareDesigns(db, caller.orgId, comparison));
			} catch (error) {
				console.error("compare_designs failed", error);
				return databaseDown("compare_designs");
			}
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
