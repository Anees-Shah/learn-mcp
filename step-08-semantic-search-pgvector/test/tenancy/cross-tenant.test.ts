import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { forTenant } from "../../src/db.ts";
import { tenantKey } from "../../src/tenant.ts";
import {
	type Connection,
	ENTERPRISE,
	callTool,
	connect,
	freshStart,
	markCompany,
	makeEnterprise,
	rpc,
	sql,
} from "../helpers.ts";

// Two real companies through the whole server: Ali's on the shared tier, and Sara's with its own
// database. Each tries to reach the other's data, in every way a tool call allows.
let ali: Connection;
let sara: Connection;
const pairs = () => [
	{ me: ali, other: sara, mine: "SO-ALIONLY", theirs: "SO-SARAONLY", database: "HYPERDRIVE" },
	{ me: sara, other: ali, mine: "SO-SARAONLY", theirs: "SO-ALIONLY", database: ENTERPRISE },
];

async function start(): Promise<void> {
	await freshStart();
	ali = await connect("Ali");
	sara = await connect("Sara");
	await makeEnterprise(sara.orgId);
}

describe("one company against another", () => {
	beforeAll(async () => {
		await start();
		await Promise.all([
			markCompany(ali.orgId, "HYPERDRIVE", "SO-ALIONLY", "Ali Only Traders"),
			markCompany(sara.orgId, ENTERPRISE, "SO-SARAONLY", "Sara Only Traders"),
		]);
	});

	it("reads its own order, and gets 'not found' for the other company's number", async () => {
		for (const { me, mine, theirs } of pairs()) {
			expect((await callTool(me.token, "get_order", { orderNo: mine })).result.structuredContent.orderNo).toBe(mine);
			const guessed = (await callTool(me.token, "get_order", { orderNo: theirs })).result;
			const invented = (await callTool(me.token, "get_order", { orderNo: "SO-NEVER" })).result;
			expect(guessed.isError).toBe(true);
			// Exactly the same words, so a guess can't even confirm that the order exists.
			expect(guessed.content[0].text.replace(theirs, "X")).toBe(invented.content[0].text.replace("SO-NEVER", "X"));
		}
	});

	it("never sees the other company through any reading tool", async () => {
		const calls: [string, Record<string, unknown>][] = [
			["list_orders", { limit: 50 }],
			["get_sales_summary", { groupBy: "customer", limit: 50 }],
			["answer_business_question", { question: "best_customers", limit: 20 }],
			["compare_designs", { comparison: "customer_count" }],
			["describe_schema", {}],
			["list_company_members", {}],
			["list_my_companies", {}],
			["get_company_settings", {}],
			["search_sales_policy", { question: "what discount can I give" }],
			["find_products", { need: "rice for a wedding" }],
		];
		const replies = pairs().flatMap(({ me, other, theirs }) =>
			calls.map(async ([tool, args]) => {
				const { result } = await callTool(me.token, tool, args);
				const text = JSON.stringify(result);
				expect(result.isError, `${tool}: ${text}`).toBeFalsy();
				for (const secret of [theirs, other.orgId, other.person.email, other === sara ? "Sara Only" : "Ali Only"]) {
					expect(text, tool).not.toContain(secret);
				}
			}),
		);
		await Promise.all(replies);
	});

	it("ignores a company or person named in the arguments", async () => {
		for (const { me, other, theirs } of pairs()) {
			const extra = { org_id: other.orgId, orgId: other.orgId, user_id: other.person.userId, companyId: other.orgId };
			const listed = await callTool(me.token, "list_orders", { limit: 50, ...extra });
			expect(JSON.stringify(listed)).not.toContain(theirs);
			expect((await callTool(me.token, "get_order", { orderNo: theirs, ...extra })).result.isError).toBe(true);
		}
		const { tools } = (await rpc(ali.token, "tools/list")).result;
		const inputs = tools.flatMap((tool: any) => Object.keys(tool.inputSchema.properties ?? {}));
		expect(inputs.filter((name: string) => /org|company|user|tenant|tier|database/i.test(name))).toEqual([]);
	});

	it("has no resource or prompt to guess", async () => {
		for (const { me, other } of pairs()) {
			expect((await rpc(me.token, "resources/read", { uri: `stockroom://${other.orgId}/orders` })).error).toBeTruthy();
			expect((await rpc(me.token, "prompts/get", { name: other.orgId })).error).toBeTruthy();
		}
	});

	it("writes only to its own company, in its own database", async () => {
		for (const { me, other, database } of pairs()) {
			const order = { customer: me === ali ? "Ali Only Traders" : "Sara Only Traders", items: [{ product: "Sugar 5kg", quantity: 1 }] };
			const saved = (await callTool(me.token, "create_order", order)).result.structuredContent;
			const where = "SELECT org_id FROM orders WHERE order_no = $1";
			expect(await sql(where, [saved.orderNo], database)).toEqual([{ org_id: me.orgId }]);
			expect(await sql(where, [saved.orderNo], database === ENTERPRISE ? "HYPERDRIVE" : ENTERPRISE)).toEqual([]);
			expect((await callTool(other.token, "create_order", order)).result.isError).toBe(true);
		}
	});

	it("gets nothing from a query with no WHERE clause, or on the wrong database", async () => {
		const everything = (orgId: string, database: string) =>
			forTenant({ orgId, database }, (db) => db.query<{ org_id: string }>("SELECT DISTINCT org_id FROM orders")).then(({ rows }) => rows);
		for (const { me, other, database } of pairs()) {
			expect(await everything(me.orgId, database)).toEqual([{ org_id: me.orgId }]);
			const wrong = database === ENTERPRISE ? "HYPERDRIVE" : ENTERPRISE;
			expect(await everything(me.orgId, wrong)).toEqual([]);
			expect(other.orgId).not.toBe(me.orgId);
		}
	});

	it("stops, and doesn't fall back to the shared database, when a company's database is missing", async () => {
		await env.DB.prepare("UPDATE tenants SET database = 'HYPERDRIVE_ENTERPRISE_9' WHERE org_id = ?").bind(sara.orgId).run();
		try {
			const reply = (await callTool(sara.token, "list_orders")).result;
			expect(reply.isError).toBe(true);
			expect(JSON.stringify(reply)).not.toContain("HYPERDRIVE");
		} finally {
			await env.DB.prepare("UPDATE tenants SET database = ? WHERE org_id = ?").bind(ENTERPRISE, sara.orgId).run();
		}
	});

	it("keeps each company's cached settings under its own name", async () => {
		await callTool(ali.token, "update_company_settings", { currency: "USD" });
		await callTool(sara.token, "update_company_settings", { currency: "AED" });
		const read = async (who: Connection) => (await callTool(who.token, "get_company_settings")).result.structuredContent.currency;
		expect([await read(ali), await read(sara), await read(ali)]).toEqual(["USD", "AED", "USD"]);
		const names = (await env.SETTINGS.list()).keys.map((key) => key.name).sort();
		expect(names).toEqual([tenantKey(ali, "settings"), tenantKey(sara, "settings")].sort());
	});
});
