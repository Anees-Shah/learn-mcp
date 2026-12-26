import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { realEmbedder, testEmbedder } from "../../src/embed.ts";
import { embedProducts, splitRules } from "../../src/search.ts";
import { type Connection, ENTERPRISE, asOwner, callTool, connect, freshStart, giveDemoData, makeEnterprise, sql } from "../helpers.ts";

// Search by meaning through the whole server, with the test embedder. How good the real model's
// matches are is measured by npm run eval:retrieval instead.
let ali: Connection;
let sara: Connection;
const add = async (who: Connection, name: string, text: string) => (await callTool(who.token, "add_policy_document", { name, text })).result;
const search = async (who: Connection, question: string) =>
	(await callTool(who.token, "search_sales_policy", { question })).result.structuredContent;

beforeAll(async () => {
	await freshStart();
	ali = await connect("Ali");
	sara = await connect("Sara");
	await makeEnterprise(sara.orgId);
	for (const [who, database] of [[ali, "HYPERDRIVE"], [sara, ENTERPRISE]] as const) {
		await giveDemoData(who.orgId, database);
		await asOwner((db) => embedProducts(db, who.orgId, testEmbedder.embed), database);
	}
	await add(ali, "Discounts", "# Discounts\n\n1. Salespeople may give a 15% discount.\n2. Delivery is free for large orders.");
	await add(sara, "Discounts", "# Discounts\n\n1. Salespeople may give a 5% discount.");
});

describe("search_sales_policy", () => {
	it("gives each company its own rule for the same question, with its document and line", async () => {
		const question = "What discount may salespeople give?";
		const [alis, saras] = [await search(ali, question), await search(sara, question)];
		expect(alis.passages[0]).toMatchObject({ document: "Discounts", line: 3, text: "Salespeople may give a 15% discount." });
		expect(saras.passages[0]).toMatchObject({ document: "Discounts", line: 3, text: "Salespeople may give a 5% discount." });
		expect(JSON.stringify(alis)).not.toContain(" 5%");
		expect(JSON.stringify(saras)).not.toContain("15%");
	});

	it("abstains when nothing is close, and says so", async () => {
		const reply = await search(ali, "Where is the nearest hospital?");
		expect(reply).toMatchObject({ abstained: true, passages: [] });
		expect(reply.message).toContain("don't cover this");
	});

	it("tells a company with no policies apart from a question that isn't covered", async () => {
		const bilal = await connect("Bilal");
		const reply = await search(bilal, "What discount may salespeople give?");
		expect(reply).toMatchObject({ abstained: true, passages: [] });
		expect(reply.message).toContain("no sales policies");
	});
});

describe("add_policy_document", () => {
	it("replaces the whole earlier version, whatever the capitals in its name", async () => {
		expect((await add(ali, "Returns", "1. Unopened goods come back within 14 days.\n2. Broken bottles need a photo.")).structuredContent).toEqual({ document: "Returns", rules: 2, replaced: false });
		expect((await add(ali, "RETURNS", "1. Unopened goods come back within 3 days.")).structuredContent).toEqual({ document: "RETURNS", rules: 1, replaced: true });
		const rows = await sql(
			"SELECT content FROM policy_passages JOIN policy_documents USING (org_id, document_id) WHERE org_id = $1 AND lower(name) = 'returns'",
			[ali.orgId],
		);
		expect(rows).toEqual([{ content: "Unopened goods come back within 3 days." }]);
		expect((await search(ali, "broken bottles photo")).abstained).toBe(true);
	});

	it("refuses members, and documents that are too large or empty", async () => {
		const huge = await callTool(ali.token, "add_policy_document", { name: "Huge", text: "x".repeat(20_001) });
		expect(JSON.stringify(huge)).toContain("too large");
		expect((await add(ali, "Many", Array.from({ length: 61 }, (_, i) => `${i + 1}. Rule`).join("\n"))).content[0].text).toContain("limit is 60");
		expect((await add(ali, "Empty", "# Only a heading")).isError).toBe(true);

		await env.DB.prepare(`UPDATE member SET role = 'member' WHERE "organizationId" = ?`).bind(ali.orgId).run();
		const refused = await add(ali, "Discounts", "1. Everyone gets 90% off.");
		await env.DB.prepare(`UPDATE member SET role = 'admin' WHERE "organizationId" = ?`).bind(ali.orgId).run();
		expect(refused.content[0].text).toMatch(/^403 Forbidden/);
		expect(JSON.stringify(await search(ali, "What discount may salespeople give?"))).not.toContain("90%");
	});
});

describe("find_products", () => {
	it("matches a need against the descriptions, and abstains when nothing fits", async () => {
		const find = async (need: string) => (await callTool(sara.token, "find_products", { need })).result;
		const [first] = (await find("cooking rice in large pots for weddings")).structuredContent.products;
		expect(first).toMatchObject({ product: "Sella Rice 10kg", category: "Rice & Grains" });
		const none = await find("bicycle tyre");
		expect(none.structuredContent.products).toEqual([]);
		expect(none.content[0].text).toContain("No product");
	});
});

describe("splitRules", () => {
	it("keeps real line numbers, joins wrapped rules and skips headings", () => {
		expect(splitRules("# Returns\r\n\r\n1. First rule\r\nthat goes on.\r\n2) Second rule")).toEqual([
			{ line: 3, content: "First rule that goes on." },
			{ line: 5, content: "Second rule" },
		]);
		expect(splitRules("One rule\nAnother rule")).toHaveLength(2);
	});
});

describe("the real embedder", () => {
	it("refuses a reply with the wrong number or size of vectors", async () => {
		const good = new Array(1024).fill(0.1);
		await expect(realEmbedder(async () => ({ data: [good] })).embed(["a"])).resolves.toHaveLength(1);
		for (const data of [undefined, [], [good, good], [good.slice(1)], [[...good.slice(1), null]]]) {
			await expect(realEmbedder(async () => ({ data })).embed(["a"])).rejects.toThrow("1024");
		}
	});
});
