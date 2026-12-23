import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { currentRole } from "../../src/companies.ts";
import {
	BASE,
	Browser,
	type Connection,
	ENTERPRISE,
	addMember,
	callTool,
	connect,
	freshStart,
	markCompany,
	locationOf,
	makeEnterprise,
	mcpRequest,
	registerApp,
	startAuthorize,
} from "../helpers.ts";

// People joining, leaving and changing roles, with Ali's company on the shared tier and Sara's
// on its own database.
let ali: Connection;
let sara: Connection;

async function start(): Promise<void> {
	await freshStart();
	ali = await connect("Ali");
	sara = await connect("Sara");
	await makeEnterprise(sara.orgId);
}

describe("moving between companies", () => {
	beforeEach(start);

	it("lets a person in two companies pick each in turn, and only see that one", async () => {
		await Promise.all([
			markCompany(ali.orgId, "HYPERDRIVE", "SO-ALIONLY", "Ali Only Traders"),
			markCompany(sara.orgId, ENTERPRISE, "SO-SARAONLY", "Sara Only Traders"),
		]);
		await addMember(sara.orgId, ali.person.userId, "member");
		const inOwn = await connect("Ali", { person: ali.person, companyId: ali.orgId });
		const inSaras = await connect("Ali", { person: ali.person, companyId: sara.orgId });
		expect([inOwn.orgId, inSaras.orgId]).toEqual([ali.orgId, sara.orgId]);

		const found = async (who: Connection, orderNo: string) => !(await callTool(who.token, "get_order", { orderNo })).result.isError;
		expect([await found(inOwn, "SO-ALIONLY"), await found(inOwn, "SO-SARAONLY")]).toEqual([true, false]);
		expect([await found(inSaras, "SO-ALIONLY"), await found(inSaras, "SO-SARAONLY")]).toEqual([false, true]);

		const { companies } = (await callTool(inSaras.token, "list_my_companies")).result.structuredContent;
		expect(companies).toEqual([
			{ name: "Ali's company", role: "admin", current: false },
			{ name: "Sara's company", role: "member", current: true },
		]);
		// An admin at home is still only a member here.
		expect((await callTool(inSaras.token, "list_company_members")).result.isError).toBe(true);
	});

	it("never picks a company for a person in two", async () => {
		await addMember(sara.orgId, ali.person.userId, "member");
		const { path } = await startAuthorize(await registerApp());
		const chooser = locationOf(await ali.browser.open(path));
		expect(chooser.pathname).toBe("/choose-company");
		const html = await (await ali.browser.open(chooser.pathname + chooser.search)).text();
		expect(html.match(/type="radio"[^>]* required>/g)).toHaveLength(2);
		expect(html).not.toContain("checked");
		const oauth_query = chooser.search.slice(1);
		expect((await ali.browser.submit("/choose-company", { oauth_query })).status).toBe(400);
	});

	it("lets a signed-in person who approved one company pick the other, even from the last page", async () => {
		await addMember(sara.orgId, ali.person.userId, "member");
		const clientId = ali.clientId; // The app Ali already approved for the first company.
		const { path } = await startAuthorize(clientId);
		const chooser = locationOf(await ali.browser.open(path));
		const pick = async (query: string, company: string) =>
			locationOf(await ali.browser.submit("/choose-company", { oauth_query: query, company }));
		const read = async (at: URL) => (await ali.browser.open(at.pathname + at.search)).text();

		const saras = await pick(chooser.search.slice(1), sara.orgId);
		expect(saras.pathname).toBe("/consent");
		let html = await read(saras);
		expect(html).toContain("Company: <strong>Sara&#39;s company</strong>");

		// Change it from the last page, using the link shown there, and then change it back.
		const link = () => new URL((/href="(\/choose-company[^"]*)"/.exec(html)?.[1] ?? "").replaceAll("&amp;", "&"), BASE);
		await env.DB.prepare('DELETE FROM "oauthConsent"').run(); // So that each choice asks for approval.
		html = await read(await pick(link().search.slice(1), ali.orgId));
		expect(html).toContain("Company: <strong>Ali&#39;s company</strong>");
		const final = await pick(link().search.slice(1), sara.orgId);
		expect(await read(final)).toContain("Company: <strong>Sara&#39;s company</strong>");
		const allowed = await ali.browser.submit("/consent", { oauth_query: final.search.slice(1), answer: "allow" });
		expect(locationOf(allowed).searchParams.get("code")).toBeTruthy();
		const saved = await env.DB.prepare('SELECT "referenceId" AS company FROM "oauthConsent"').all();
		expect(saved.results).toEqual([{ company: sara.orgId }]);
	});

	it("won't connect a person to a company they don't belong to", async () => {
		const bilal = await connect("Bilal");
		await addMember(ali.orgId, bilal.person.userId, "member");
		await expect(connect("Bilal", { person: bilal.person, companyId: sara.orgId })).rejects.toThrow();
		// Nor by calling Better Auth's own endpoint in their signed-in browser.
		const direct = await bilal.browser.open("/api/auth/organization/set-active", {
			method: "POST",
			headers: { "content-type": "application/json", origin: "http://localhost:5173" },
			body: JSON.stringify({ organizationId: sara.orgId }),
		});
		expect(direct.ok).toBe(false);
	});

	it("shuts out a removed person on their next call, with a token that is still valid", async () => {
		const bilal = await connect("Bilal");
		await addMember(sara.orgId, bilal.person.userId, "admin");
		const inSaras = await connect("Bilal", { person: bilal.person, companyId: sara.orgId });
		expect((await callTool(inSaras.token, "list_company_members")).result.isError).toBeFalsy();
		const removed = (await callTool(sara.token, "remove_member", { email: "BILAL@example.com" })).result;
		expect(removed.isError).toBeFalsy();
		expect((await mcpRequest(inSaras.token, "tools/list")).status).toBe(403);
		expect((await mcpRequest(bilal.token, "tools/list")).status).toBe(200); // Still in their own company.
	});

	it("takes admin rights away on the next call after a demotion", async () => {
		await env.DB.prepare(`UPDATE member SET role = 'member' WHERE "organizationId" = ?`).bind(ali.orgId).run();
		for (const [tool, args] of [
			["update_company_settings", { currency: "USD" }],
			["invite_member", { email: "x@example.com" }],
			["remove_member", { email: "ali@example.com" }],
			["list_company_members", {}],
		] as const) {
			const reply = (await callTool(ali.token, tool, args)).result;
			expect(reply.isError, tool).toBe(true);
			expect(reply.content[0].text, tool).toMatch(/^403 Forbidden/);
		}
		expect((await env.DB.prepare("SELECT count(*) AS n FROM invitation").first<{ n: number }>())?.n).toBe(0);
		expect((await callTool(ali.token, "get_company_settings")).result.structuredContent.currency).toBe("PKR");
	});

	it("can't remove someone in another company, or oneself", async () => {
		expect((await callTool(ali.token, "remove_member", { email: "sara@example.com" })).result.isError).toBe(true);
		expect((await callTool(sara.token, "remove_member", { email: "sara@example.com" })).result.isError).toBe(true);
		expect(await currentRole(env.DB, sara.orgId, sara.person.userId)).toBe("admin");
	});
});

describe("settings", () => {
	beforeAll(start);

	it("starts with defaults, changes only what is sent, and shows it at once", async () => {
		const read = async () => (await callTool(ali.token, "get_company_settings")).result.structuredContent;
		expect(await read()).toEqual({ currency: "PKR", fiscalYearStart: 7, salesThreshold: 100_000 });
		await callTool(ali.token, "update_company_settings", { salesThreshold: 50_000 });
		expect(await read()).toEqual({ currency: "PKR", fiscalYearStart: 7, salesThreshold: 50_000 });
		await callTool(ali.token, "update_company_settings", { fiscalYearStart: 1 });
		expect(await read()).toEqual({ currency: "PKR", fiscalYearStart: 1, salesThreshold: 50_000 });
	});

	it("refuses an empty change and a wrong value", async () => {
		for (const args of [{}, { currency: "XYZ" }, { fiscalYearStart: 13 }, { salesThreshold: -1 }]) {
			const reply = await callTool(ali.token, "update_company_settings", args);
			expect(reply.error ?? reply.result?.isError).toBeTruthy();
		}
	});
});

describe("invitations", () => {
	beforeEach(start);
	const confirmEmail = (email: string) => env.DB.prepare('UPDATE "user" SET "emailVerified" = 1 WHERE email = ?').bind(email).run();
	const invitationId = async () => (await env.DB.prepare("SELECT id FROM invitation WHERE status = 'pending'").first<{ id: string }>())?.id ?? "";

	it("lets the invited person join once their email is confirmed, with the invited role", async () => {
		const invited = (await callTool(sara.token, "invite_member", { email: "Ali@Example.com" })).result;
		expect(invited.structuredContent).toMatchObject({ email: "ali@example.com", role: "member", acceptAt: "http://localhost:5173/invitations" });

		// Anyone could have signed up with this address, so nothing is shown yet.
		const before = await (await ali.browser.open("/invitations")).text();
		expect(before).toContain("confirmed");
		expect(before).not.toContain("Sara");
		expect((await ali.browser.submit("/invitations", { invitation: await invitationId() })).status).toBe(403);
		const direct = await ali.browser.open("/api/auth/organization/accept-invitation", {
			method: "POST",
			headers: { "content-type": "application/json", origin: "http://localhost:5173" },
			body: JSON.stringify({ invitationId: await invitationId() }),
		});
		expect(direct.ok).toBe(false);
		expect(await currentRole(env.DB, sara.orgId, ali.person.userId)).toBeNull();

		await confirmEmail("ali@example.com");
		expect(await (await ali.browser.open("/invitations")).text()).toContain("Sara&#39;s company");
		const joined = await ali.browser.submit("/invitations", { invitation: await invitationId() });
		expect(joined.status).toBe(200);
		expect(await currentRole(env.DB, sara.orgId, ali.person.userId)).toBe("member");
		// The open connection still speaks for Ali's own company.
		const { companies } = (await callTool(ali.token, "list_my_companies")).result.structuredContent;
		expect(companies.find((one: any) => one.current).name).toBe("Ali's company");
	});

	it("can't be used by someone else, from another site, or after it runs out", async () => {
		const bilal = await connect("Bilal");
		await callTool(sara.token, "invite_member", { email: "ali@example.com", role: "admin" });
		const invitation = await invitationId();
		await confirmEmail("bilal@example.com");
		await confirmEmail("ali@example.com");
		expect((await bilal.browser.submit("/invitations", { invitation })).status).toBe(400);
		expect((await ali.browser.submit("/invitations", { invitation }, "https://evil.example")).status).toBe(403);
		await env.DB.prepare(`UPDATE invitation SET "expiresAt" = ?`).bind(new Date(Date.now() - 1000).toISOString()).run();
		expect((await ali.browser.submit("/invitations", { invitation })).status).toBe(400);
		for (const who of [ali, bilal]) expect(await currentRole(env.DB, sara.orgId, who.person.userId)).toBeNull();
	});

	it("keeps only the latest invitation, and doesn't invite someone twice", async () => {
		await callTool(sara.token, "invite_member", { email: "ali@example.com", role: "admin" });
		await callTool(sara.token, "invite_member", { email: "ali@example.com" });
		const { results } = await env.DB.prepare("SELECT role FROM invitation WHERE status = 'pending'").all();
		expect(results).toEqual([{ role: "member" }]);
		expect((await callTool(sara.token, "invite_member", { email: "sara@example.com" })).result.isError).toBe(true);
	});

	it("asks a signed-out visitor to sign in", async () => {
		expect(locationOf(await new Browser().open("/invitations")).pathname).toBe("/sign-in");
	});
});
