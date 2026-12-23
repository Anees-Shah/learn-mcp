import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "../src/auth.ts";
import { fetchClientMetadata, isKnownClientHost } from "../src/client-metadata.ts";
import {
	BASE,
	Browser,
	callTool,
	connect,
	freshStart,
	giveDemoData,
	locationOf,
	mcpRequest,
	registerApp,
	rpc,
	send,
	sql,
	startAuthorize,
	tokenRequest,
} from "./helpers.ts";

beforeEach(freshStart);
afterEach(() => vi.restoreAllMocks());

async function addMember(orgId: string, userId: string, role: string): Promise<void> {
	await env.DB.prepare(
		'INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, ?, ?)',
	)
		.bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
		.run();
}

describe("the locked door", () => {
	it("tells an app without a token where to sign in", async () => {
		for (const token of [null, "not-a-token"]) {
			const response = await mcpRequest(token, "tools/list");
			expect(response.status).toBe(401);
			expect(response.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource");
		}
		const resource = (await (await send("/.well-known/oauth-protected-resource/mcp")).json()) as any;
		expect(resource.resource).toBe(`${BASE}/mcp`);

		const issuer = new URL(resource.authorization_servers[0]);
		const server = (await (
			await send(`/.well-known/oauth-authorization-server${issuer.pathname.replace(/\/$/, "")}`)
		).json()) as any;
		expect(server).toMatchObject({
			client_id_metadata_document_supported: true,
			code_challenge_methods_supported: ["S256"],
		});
		expect(server.registration_endpoint).toBeDefined();
	});

	it("refuses a token that was changed", async () => {
		const { token } = await connect("Ali");
		const [head, body, seal] = token.split(".");
		const claims = JSON.parse(atob(body.replaceAll("-", "+").replaceAll("_", "/")));
		const forged = btoa(JSON.stringify({ ...claims, org_id: "personal_someone" })).replaceAll("=", "");
		expect((await mcpRequest(`${head}.${forged}.${seal}`, "tools/list")).status).toBe(401);
	});

	it("refuses to run without a proper secret", () => {
		for (const secret of [undefined as unknown as string, "", "short"]) {
			expect(() => createAuth({ DB: env.DB, BETTER_AUTH_URL: BASE, BETTER_AUTH_SECRET: secret })).toThrow("SECRET");
		}
	});

	it("gives other websites no access to the tools", async () => {
		const response = await send("/mcp", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("keeps Better Auth's other addresses closed", async () => {
		for (const path of ["/organization/create", "/organization/add-member", "/sign-up/email", "/token", "/get-session"]) {
			expect((await send(`/api/auth${path}`, { method: "POST" })).status).toBe(404);
		}
	});
});

describe("signing in", () => {
	it("gives a new person their own company, as its admin", async () => {
		const ali = await connect("Ali");
		expect(ali.orgId).toBe(`personal_${ali.person.userId}`);
		expect((await callTool(ali.token, "list_company_members")).result.structuredContent).toEqual({
			members: [{ name: "Ali", email: "ali@example.com", role: "admin" }],
			more: false,
		});
	});

	it("shows what the app asks for, and treats its name as plain text", async () => {
		const browser = new Browser();
		const { path } = await startAuthorize(await registerApp());
		const signIn = locationOf(await browser.open(path));
		const consent = locationOf(
			await browser.submit("/sign-in", {
				oauth_query: signIn.search.slice(1),
				action: "sign-up",
				name: "Ali",
				email: "ali@example.com",
				password: "a-good-password",
			}),
		);
		const page = await browser.open(consent.pathname + consent.search);
		const html = await page.text();
		expect(html).toContain("Test &lt;b&gt;app&lt;/b&gt;");
		expect(html).not.toContain("<b>app</b>");
		expect(html).toContain("127.0.0.1:9999");
		expect(html).toContain("Ali&#39;s company");
		expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

		const denied = locationOf(await browser.submit("/consent", { oauth_query: consent.search.slice(1), answer: "deny" }));
		expect(denied.searchParams.get("error")).toBe("access_denied");
		expect(denied.searchParams.get("code")).toBeNull();
	});

	it("refuses forms sent from another website, and changed requests", async () => {
		const { browser } = await connect("Ali");
		expect((await browser.submit("/consent", { answer: "allow" }, "https://evil.example")).status).toBe(403);
		expect((await browser.submit("/consent", { answer: "allow", oauth_query: "client_id=x&sig=bad" })).status).toBe(400);
	});

	it("refuses a wrong password, then limits repeated guesses", async () => {
		const { person } = await connect("Ali");
		const guesser = new Browser("203.0.113.9");
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const response = await guesser.submit("/sign-in", { action: "sign-in", email: person.email, password: `wrong-${i}-guess` });
			statuses.push(response.status);
		}
		expect(statuses[0]).toBe(400);
		expect(statuses.at(-1)).toBe(429);
	});

	it("only sends the code to the address the app registered", async () => {
		const { path } = await startAuthorize(await registerApp(), "https://evil.example/callback");
		const response = await new Browser().open(path);
		expect(response.headers.get("location") ?? "").not.toContain("evil.example/callback");
	});
});

describe("each company's sales are private", () => {
	const orders = async (token: string) =>
		(await callTool(token, "answer_business_question", { question: "average_order_value" })).result.structuredContent.rows[0]
			.orders;

	it("shows a company only its own data", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);

		expect(await orders(ali.token)).toBe(308);
		expect(await orders(sara.token)).toBe(0);
		const empty = (await callTool(sara.token, "answer_business_question", { question: "top_products" })).result;
		expect(empty.content[0].text).toContain("no sales data");
		const { tables } = (await callTool(sara.token, "describe_schema")).result.structuredContent;
		expect(tables.every((one: any) => one.rows === 0)).toBe(true);
		const compared = (await callTool(sara.token, "compare_designs", { comparison: "customer_count" })).result
			.structuredContent;
		expect(compared.anomalies.update).toEqual([]);
	});

	it("keeps two companies with the same customers apart", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);
		await giveDemoData(sara.orgId);
		// One big order, in Ali's company only.
		await sql(
			`WITH o AS (
				INSERT INTO orders (org_id, order_no, customer_id, order_date)
				SELECT org_id, 'SO-ALI-ONLY', customer_id, '2026-12-20' FROM customers WHERE org_id = $1 ORDER BY customer_id LIMIT 1
				RETURNING org_id, order_id
			)
			INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
			SELECT o.org_id, o.order_id, p.product_id, 100, 99999 FROM o
			JOIN products AS p ON p.org_id = o.org_id ORDER BY p.product_id LIMIT 1`,
			[ali.orgId],
		);
		const largest = async (token: string) =>
			(await callTool(token, "answer_business_question", { question: "largest_orders", limit: 1 })).result.structuredContent
				.rows[0].order_no;
		expect(await largest(ali.token)).toBe("SO-ALI-ONLY");
		expect(await largest(sara.token)).not.toBe("SO-ALI-ONLY");
		expect(await orders(sara.token)).toBe(308);
	});

	it("refuses a row that points at another company's row", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);
		await giveDemoData(sara.orgId);
		const [saras] = await sql<{ customer_id: string }>("SELECT customer_id FROM customers WHERE org_id = $1 LIMIT 1", [
			sara.orgId,
		]);
		// Customer IDs are numbered across all companies, so Sara's ID is never one of Ali's.
		await expect(
			sql("INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ($1, 'X-1', $2, '2026-12-20')", [
				ali.orgId,
				saras.customer_id,
			]),
		).rejects.toThrow(/foreign key/);
	});

	it("lets everyone in a company see the company's data", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);
		await addMember(ali.orgId, sara.person.userId, "member");
		const inAlis = await connect("Sara", { person: sara.person, companyId: ali.orgId });
		expect(await orders(inAlis.token)).toBe(308);
		expect(await orders(sara.token)).toBe(0);
	});

	it("keeps 10 simultaneous callers apart", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);
		const results = await Promise.all(Array.from({ length: 10 }, (_, i) => orders(i % 2 ? sara.token : ali.token)));
		expect(results).toEqual(Array.from({ length: 10 }, (_, i) => (i % 2 ? 0 : 308)));
	});
});

describe("companies and roles", () => {
	it("stops a member from using the admin tool, and notices a new role on the next call", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await addMember(ali.orgId, sara.person.userId, "member");
		const { token } = await connect("Sara", { person: sara.person, companyId: ali.orgId });

		const refused = (await callTool(token, "list_company_members")).result;
		expect(refused.isError).toBe(true);
		expect(refused.content[0].text).toContain("403");
		expect(JSON.stringify(refused)).not.toContain("ali@example.com");

		const setRole = env.DB.prepare('UPDATE member SET role = ? WHERE "organizationId" = ? AND "userId" = ?');
		await setRole.bind("admin", ali.orgId, sara.person.userId).run();
		expect((await callTool(token, "list_company_members")).result.structuredContent.members).toHaveLength(2);
		await setRole.bind("member", ali.orgId, sara.person.userId).run();
		expect((await callTool(token, "list_company_members")).result.isError).toBe(true);
	});

	it("shuts out a removed person at once, and refuses to renew their token", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await addMember(ali.orgId, sara.person.userId, "member");
		const inAlis = await connect("Sara", { person: sara.person, companyId: ali.orgId });
		const refresh = () =>
			tokenRequest({ grant_type: "refresh_token", refresh_token: inAlis.refreshToken, client_id: inAlis.clientId });

		const renewed = await refresh();
		expect(renewed.status).toBe(200);
		await env.DB.prepare('DELETE FROM member WHERE "organizationId" = ? AND "userId" = ?')
			.bind(ali.orgId, sara.person.userId)
			.run();
		expect((await mcpRequest(inAlis.token, "tools/list")).status).toBe(403);
		const after = await tokenRequest({
			grant_type: "refresh_token",
			refresh_token: renewed.body.refresh_token,
			client_id: inAlis.clientId,
		});
		expect(after.status).toBe(400);
		expect(after.body.access_token).toBeUndefined();
	});

	it("won't let a person choose a company they don't belong to", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		const omar = await connect("Omar");
		await addMember(ali.orgId, sara.person.userId, "member"); // Two companies, so Sara is asked to choose.
		await expect(connect("Sara", { person: sara.person, companyId: omar.orgId })).rejects.toThrow("consent page");
	});

	it("ignores a company or user ID sent as a tool argument", async () => {
		const ali = await connect("Ali");
		const sara = await connect("Sara");
		await giveDemoData(ali.orgId);
		const reply = await callTool(sara.token, "answer_business_question", {
			question: "average_order_value",
			orgId: ali.orgId,
			org_id: ali.orgId,
			userId: ali.person.userId,
		});
		expect(reply.result.structuredContent.rows[0].orders).toBe(0);
		const { tools } = (await rpc(sara.token, "tools/list")).result;
		const inputs = tools.flatMap((tool: any) => Object.keys(tool.inputSchema.properties ?? {}));
		expect(inputs.filter((name: string) => /org|company|user|tenant/i.test(name))).toEqual([]);
	});
});

describe("fetching an app's published document", () => {
	const DOCUMENT = "https://claude.ai/oauth/test-client";
	const answer = (response: () => Response) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());

	it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
		const fetched = answer(() => new Response(null, { status, headers: { location: "http://10.0.0.1/" } }));
		await expect(fetchClientMetadata(DOCUMENT)).rejects.toThrow("redirected");
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(fetched.mock.calls[0][1]?.redirect).toBe("manual");
	});

	it("lets 304 Not Modified through, and passes on If-None-Match", async () => {
		const fetched = answer(() => new Response(null, { status: 304 }));
		const response = await fetchClientMetadata(DOCUMENT, { headers: { "if-none-match": '"v1"' } });
		expect(response.status).toBe(304);
		expect(new Headers(fetched.mock.calls[0][1]?.headers).get("if-none-match")).toBe('"v1"');
	});

	it("only fetches from known app makers, over https", async () => {
		const fetched = answer(() => new Response("{}"));
		for (const url of [
			"http://claude.ai/x",
			"https://evil.example/x",
			"https://claude.ai.evil.example/x",
			"https://claude.ai:8443/x",
			"https://127.0.0.1/x",
		]) {
			expect(isKnownClientHost(url)).toBe(false);
			await expect(fetchClientMetadata(url)).rejects.toThrow("known apps");
		}
		expect(fetched).not.toHaveBeenCalled();
	});

	it("accepts an app that uses a published document", async () => {
		const redirect = "https://claude.ai/api/mcp/auth_callback";
		answer(() =>
			Response.json({
				client_id: DOCUMENT,
				client_name: "Claude",
				redirect_uris: [redirect],
				token_endpoint_auth_method: "none",
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
			}),
		);
		const { path } = await startAuthorize(DOCUMENT, redirect);
		expect(locationOf(await new Browser().open(path)).pathname).toBe("/sign-in");
	});
});
