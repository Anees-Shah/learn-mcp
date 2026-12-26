import { beforeAll, describe, expect, it, vi } from "vitest";
import { logDatabaseError } from "../src/db.ts";
import { callTool as callToolAs, connect, freshStart, giveDemoData, sql } from "./helpers.ts";

let token: string;
let orgId: string;
beforeAll(async () => {
	await freshStart();
	({ token, orgId } = await connect("Ali"));
	await giveDemoData(orgId);
});
const call = async (name: string, args: Record<string, unknown> = {}) => (await callToolAs(token, name, args)).result;
const countOrders = () => sql<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [orgId]).then((r) => r[0].n);

describe("list_orders", () => {
	it("pages through every order once, newest first", async () => {
		const seen: { order_no: string; order_date: string }[] = [];
		let cursor: string | undefined;
		do {
			const page = (await call("list_orders", { limit: 50, ...(cursor ? { cursor } : {}) })).structuredContent;
			expect(page.orders.length).toBeLessThanOrEqual(50);
			seen.push(...page.orders);
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toHaveLength(308);
		expect(new Set(seen.map((order) => order.order_no)).size).toBe(308);
		const dates = seen.map((order) => order.order_date);
		expect([...dates].sort().reverse()).toEqual(dates);
	});

	it("filters by dates, customer and product, and treats % as plain text", async () => {
		const args = { from: "2026-03-01", to: "2026-03-31", limit: 50 };
		const march = (await call("list_orders", args)).structuredContent.orders;
		expect(march.length).toBeGreaterThan(0);
		for (const order of march) expect(order.order_date).toMatch(/^2026-03-/);
		const karim = (await call("list_orders", { customer: "karim", product: "sugar" })).structuredContent.orders;
		for (const order of karim) expect(order.customer).toBe("Karim Traders");
		expect((await call("list_orders", { customer: "%" })).structuredContent.orders).toEqual([]);
	});

	it("says what to do about a broken cursor", async () => {
		const reply = await call("list_orders", { cursor: "nonsense" });
		expect(reply.isError).toBe(true);
		expect(reply.content[0].text).toContain("without a cursor");
	});
});

describe("get_order", () => {
	it("reads one order, and says when there is none", async () => {
		const [first] = (await call("list_orders", { limit: 1 })).structuredContent.orders;
		const order = (await call("get_order", { orderNo: first.order_no.toLowerCase() })).structuredContent;
		expect(order).toMatchObject({ orderNo: first.order_no, customer: first.customer, total: first.value, currency: "PKR" });
		expect(order.items).toHaveLength(first.lines);
		expect((await call("get_order", { orderNo: "SO-999999" })).isError).toBe(true);
	});
});

describe("get_sales_summary", () => {
	it("gives the same total however it is grouped", async () => {
		for (const groupBy of ["month", "product", "customer"]) {
			const { total, groups } = (await call("get_sales_summary", { groupBy, limit: 50 })).structuredContent;
			expect(total).toMatchObject({ orders: 308, revenue: 6_556_380 });
			expect(groups.reduce((sum: number, row: any) => sum + row.revenue, 0)).toBeCloseTo(6_556_380, 2);
		}
	});

	it("says when there are more groups, and handles dates with no sales", async () => {
		expect((await call("get_sales_summary", { groupBy: "customer", limit: 3 })).structuredContent.more).toBe(true);
		const empty = (await call("get_sales_summary", { groupBy: "month", from: "2020-01-01", to: "2020-12-31" })).structuredContent;
		expect(empty).toMatchObject({ groups: [], total: { orders: 0, revenue: 0 } });
	});
});

describe("create_order", () => {
	it("saves the order with today's list prices, and shows it in list_orders", async () => {
		const { structuredContent: order } = await call("create_order", {
			customer: "karim traders",
			orderDate: "2026-12-01",
			items: [
				{ product: "Cooking Oil 5L", quantity: 2 },
				{ product: "sugar 5kg", quantity: 3 },
			],
		});
		expect(order).toMatchObject({ customer: "Karim Traders", orderDate: "2026-12-01", total: 2 * 3150 + 3 * 780 });
		const found = (await call("list_orders", { from: "2026-12-01", to: "2026-12-01" })).structuredContent.orders;
		expect(found.find((one: any) => one.order_no === order.orderNo)).toMatchObject({ lines: 2, value: 8640 });
		await sql("DELETE FROM orders WHERE org_id = $1 AND order_no = $2", [orgId, order.orderNo]);
	});

	it("saves nothing at all when one part is wrong, and says how to fix it", async () => {
		const before = await countOrders();
		const item = { product: "Sugar 5kg", quantity: 1 };
		const bad: [Record<string, unknown>, string][] = [
			[{ customer: "Karim Traders", items: [item, { product: "Gold Bars", quantity: 1 }] }, "Gold Bars"],
			[{ customer: "Nobody", items: [item] }, "get_sales_summary"],
			[{ customer: "Karim Traders", items: [item, item] }, "twice"],
			[{ customer: "Karim Traders", items: [item], orderDate: "2099-01-01" }, "future"],
		];
		for (const [args, words] of bad) {
			const reply = await call("create_order", args);
			expect(reply.isError).toBe(true);
			expect(reply.content[0].text).toContain(words);
		}
		expect(await countOrders()).toBe(before);
	});

	it("refuses impossible quantities, and ignores a price sent by the model", async () => {
		const send = (item: Record<string, unknown>) =>
			callToolAs(token, "create_order", { customer: "Karim Traders", items: [{ product: "Sugar 5kg", ...item }] });
		for (const quantity of [0, -1, 1.5, 10_001]) {
			const reply = await send({ quantity });
			expect(reply.error ?? reply.result?.isError).toBeTruthy();
		}
		const { structuredContent: order } = (await send({ quantity: 1, unit_price: 1, unitPrice: 1 })).result;
		expect(order.total).toBe(780);
		await sql("DELETE FROM orders WHERE org_id = $1 AND order_no = $2", [orgId, order.orderNo]);
	});
});

it("keeps row values out of the logs", () => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	logDatabaseError("test", null, Object.assign(new Error("Key (email)=(secret@example.com) exists"), { code: "23505", detail: "secret" }));
	expect(JSON.stringify(log.mock.calls)).toContain("23505");
	expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
	log.mockRestore();
});
