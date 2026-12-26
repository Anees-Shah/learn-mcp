import { beforeAll, describe, expect, it } from "vitest";
import { type Queryable, companyQuery } from "../src/db.ts";
import { COMPARISONS, QUESTIONS } from "../src/sales.ts";
import { callTool as callToolAs, connect, freshStart, giveDemoData, rpc as rpcAs, send } from "./helpers.ts";

// What the tools answer once someone is signed in. auth.test.ts covers who may see what.
// The demo year has 308 orders and 591 order lines worth 6,556,380.00 rupees in total.
// Those figures were counted from the generated data, not from the tools.
const TOTAL = 6_556_380;
let token: string;
beforeAll(async () => {
	await freshStart();
	const ali = await connect("Ali");
	await giveDemoData(ali.orgId);
	token = ali.token;
});
const rpc = (method: string, params?: Record<string, unknown>) => rpcAs(token, method, params);
const callTool = (name: string, args: Record<string, unknown> = {}) => callToolAs(token, name, args);
const ask = async (question: string, limit?: number) =>
	(await callTool("answer_business_question", { question, ...(limit ? { limit } : {}) })).result;

describe("tool design", () => {
	it("marks which tools read and write, and takes no SQL", async () => {
		const { tools } = (await rpc("tools/list")).result;
		expect(tools.map((tool: any) => tool.name).sort()).toEqual([
			"add_policy_document",
			"answer_business_question",
			"compare_designs",
			"create_order",
			"describe_schema",
			"find_products",
			"get_company_settings",
			"get_order",
			"get_sales_summary",
			"invite_member",
			"list_company_members",
			"list_my_companies",
			"list_orders",
			"remove_member",
			"search_sales_policy",
			"update_company_settings",
		]);
		for (const tool of tools) {
			expect(tool.annotations.readOnlyHint).toBe(!["add_policy_document", "create_order", "invite_member", "remove_member", "update_company_settings"].includes(tool.name));
			expect(tool.annotations.destructiveHint).toBe(["add_policy_document", "remove_member", "update_company_settings"].includes(tool.name));
			expect(tool.outputSchema).toBeDefined();
			expect(JSON.stringify(tool.inputSchema)).not.toMatch(/"sql"|query/i);
		}
		const create = tools.find((tool: any) => tool.name === "create_order").inputSchema.properties;
		expect(Object.keys(create).sort()).toEqual(["customer", "items", "orderDate"]);
		expect(Object.keys(create.items.items.properties).sort()).toEqual(["product", "quantity"]); // No price.
		const answer = tools.find((tool: any) => tool.name === "answer_business_question");
		expect(answer.inputSchema.properties.question.enum).toHaveLength(10);
	});

	it("scopes every query to the company, and refuses one that isn't", async () => {
		const all = [
			...Object.values(QUESTIONS).map((question) => question.sql),
			...Object.values(COMPARISONS).flatMap((comparison) => [comparison.flat, comparison.normalized]),
		];
		for (const text of all) expect(text).toMatch(/org_id = \$1/);
		const never: Queryable = { query: () => Promise.reject(new Error("must not run")) };
		await expect(companyQuery(never, "x", "SELECT * FROM customers")).rejects.toThrow("org_id = $1");
	});

	it("refuses a question that isn't on the list", async () => {
		const reply = await callTool("answer_business_question", { question: "drop_tables" });
		expect(reply.error ?? reply.result?.isError).toBeTruthy();
	});
});

describe("describe_schema", () => {
	it("shows the five tables, with the company in every key", async () => {
		const { tables } = (await callTool("describe_schema")).result.structuredContent;
		expect(tables.map((one: any) => one.table)).toEqual(["customers", "categories", "products", "orders", "order_items"]);
		expect(Object.fromEntries(tables.map((one: any) => [one.table, one.rows]))).toEqual({
			customers: 20,
			categories: 5,
			products: 16,
			orders: 308,
			order_items: 591,
		});
		for (const one of tables) {
			expect(one.primaryKey).toMatch(/^PRIMARY KEY \(org_id, /);
			for (const fk of one.foreignKeys) expect(fk).toMatch(/^FOREIGN KEY \(org_id, .*REFERENCES \w+\(org_id, /);
		}
		const items = tables.find((one: any) => one.table === "order_items");
		expect(items.checks.join(" ")).toContain("quantity > 0");
	});
});

describe("answer_business_question", () => {
	it("adds up to the same total every way", async () => {
		const summary = (await ask("average_order_value")).structuredContent.rows[0];
		expect(summary).toMatchObject({ orders: 308, revenue: TOTAL });
		expect(summary.average_order_value).toBeCloseTo(TOTAL / 308, 2);

		const months = (await ask("monthly_revenue")).structuredContent.rows;
		expect(months).toHaveLength(12);
		expect(months.reduce((sum: number, row: any) => sum + row.revenue, 0)).toBeCloseTo(TOTAL, 2);

		const categories = (await ask("revenue_by_category")).structuredContent.rows;
		expect(categories.reduce((sum: number, row: any) => sum + row.revenue, 0)).toBeCloseTo(TOTAL, 2);
		expect(categories.reduce((sum: number, row: any) => sum + row.share_percent, 0)).toBeCloseTo(100, 0);
	});

	it("finds the never-sold products, the quiet customer and the price rise", async () => {
		const never = (await ask("products_never_sold")).structuredContent.rows.map((row: any) => row.product);
		expect(never).toEqual(["Green Tea 30 bags", "White Chickpeas 1kg"]);

		const quiet = (await ask("quiet_customers", 20)).structuredContent.rows;
		expect(quiet[0]).toMatchObject({ customer: "Valley Fresh Mart", city: "Abbottabad" });
		expect(quiet[0].days_quiet).toBeGreaterThan(60);

		expect((await ask("price_changes")).structuredContent.rows).toEqual([
			{ product: "Cooking Oil 5L", lowest_price: 2950, highest_price: 3150, list_price_now: 3150, prices: 2 },
		]);
	});

	it("returns only as many rows as asked, largest first", async () => {
		for (const question of ["top_products", "best_customers", "largest_orders", "revenue_by_city"]) {
			const rows = (await ask(question, 3)).structuredContent.rows;
			expect(rows).toHaveLength(3);
			const values = rows.map((row: any) => row.revenue ?? row.value);
			expect([...values].sort((a, b) => b - a)).toEqual(values);
		}
		const text = (await ask("top_products", 3)).content[0].text;
		expect(text).toContain("| product | category | units | revenue |");
	});

	it("gives the current city, after the customer moved", async () => {
		const customers = (await ask("best_customers", 20)).structuredContent.rows;
		expect(customers.find((row: any) => row.customer === "Karim Traders").city).toBe("Lahore");
	});
});

describe("compare_designs", () => {
	it("shows the spreadsheet counting one customer twice", async () => {
		const result = (await callTool("compare_designs", { comparison: "customer_count" })).result.structuredContent;
		expect(result.flat).toEqual([{ customers: 21 }]);
		expect(result.normalized).toEqual([{ customers: 20 }]);
		expect(result.anomalies.update).toEqual(["Karim Traders is listed in Lahore, Multan"]);
	});

	it("shows the spreadsheet total missing the rows with two products in a cell", async () => {
		const result = (await callTool("compare_designs", { comparison: "total_revenue" })).result.structuredContent;
		expect(result.normalized[0].revenue).toBe(TOTAL);
		expect(result.flat[0].revenue).toBeLessThan(TOTAL);
		expect(result.anomalies.multiValuedRows).toBe(18);
		expect(result.differences[0]).toContain("18 rows hold two products");
		expect(result.anomalies.insert).toHaveLength(2);
	});

	it("shows made-up categories in the spreadsheet", async () => {
		const result = (await callTool("compare_designs", { comparison: "revenue_by_category" })).result.structuredContent;
		expect(result.normalized).toHaveLength(5);
		expect(result.flat.some((row: any) => row.category.includes(";"))).toBe(true);
	});
});

it("answers only on its own addresses", async () => {
	expect((await send("/")).status).toBe(404);
});
