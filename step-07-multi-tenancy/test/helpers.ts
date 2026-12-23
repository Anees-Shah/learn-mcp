import { applyD1Migrations, reset } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { type Queryable, withConnection } from "../src/db.ts";

export const BASE = "http://localhost:5173";
const PROTOCOL = "2026-07-28";
const REDIRECT = "http://127.0.0.1:9999/callback";

type Migrations = Parameters<typeof applyD1Migrations>[1];

export const send = (path: string, init: RequestInit = {}) =>
	exports.default.fetch(path.startsWith("http") ? path : BASE + path, { redirect: "manual", ...init });

/** Empties all storage, then makes the tables again. */
export async function freshStart(): Promise<void> {
	await reset();
	await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: Migrations }).TEST_MIGRATIONS);
}

/** A browser: it keeps cookies and sends forms like a person would. */
export class Browser {
	private cookies = new Map<string, string>();
	// Each browser gets its own address, because sign-in tries are limited per address.
	constructor(private address = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) {}

	async open(path: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		headers.set("cf-connecting-ip", this.address);
		if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
		const response = await send(path, { ...init, headers });
		for (const cookie of response.headers.getSetCookie()) {
			const [pair] = cookie.split(";");
			const at = pair.indexOf("=");
			if (/max-age=0/i.test(cookie)) this.cookies.delete(pair.slice(0, at));
			else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
		}
		return response;
	}

	submit(path: string, fields: Record<string, string>, origin = BASE): Promise<Response> {
		return this.open(path, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", origin },
			body: new URLSearchParams(fields).toString(),
		});
	}
}

const base64url = (bytes: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

export async function registerApp(): Promise<string> {
	const response = await send("/api/auth/oauth2/register", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ client_name: "Test <b>app</b>", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }),
	});
	const body = (await response.json()) as { client_id?: string };
	if (!body.client_id) throw new Error(`register: ${response.status} ${JSON.stringify(body)}`);
	return body.client_id;
}

export async function startAuthorize(clientId: string, redirect = REDIRECT) {
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
	const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
	const query = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: redirect,
		scope: "openid offline_access mcp:tools",
		state: "xyz",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource: `${BASE}/mcp`,
	});
	return { verifier, path: `/api/auth/oauth2/authorize?${query}` };
}

export const locationOf = (response: Response) => new URL(response.headers.get("location") ?? "", BASE);

export async function tokenRequest(fields: Record<string, string>) {
	const response = await send("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ resource: `${BASE}/mcp`, ...fields }).toString(),
	});
	return { status: response.status, body: (await response.json()) as Record<string, string> };
}

export interface Person {
	email: string;
	password: string;
	userId: string;
}

export interface Connection {
	person: Person;
	browser: Browser;
	clientId: string;
	token: string;
	refreshToken: string;
	orgId: string;
}

/** Connects the way Claude does: register, sign in, choose a company, allow, swap the code for tokens. */
export async function connect(name: string, options: { person?: Person; companyId?: string } = {}): Promise<Connection> {
	const browser = new Browser();
	const clientId = await registerApp();
	const { verifier, path } = await startAuthorize(clientId);
	let step = locationOf(await browser.open(path));
	if (step.pathname !== "/sign-in") throw new Error(`expected the sign-in page, got ${step}`);

	const email = options.person?.email ?? `${name.toLowerCase()}@example.com`;
	const password = options.person?.password ?? `${name}-password-123`;
	const signedIn = await browser.submit("/sign-in", {
		oauth_query: step.search.slice(1),
		action: options.person ? "sign-in" : "sign-up",
		name,
		email,
		password,
	});
	if (signedIn.status !== 303) throw new Error(`sign-in: ${signedIn.status} ${await signedIn.text()}`);
	step = locationOf(signedIn);

	if (step.pathname === "/choose-company") {
		const oauth_query = step.search.slice(1);
		step = locationOf(await browser.submit("/choose-company", { oauth_query, company: options.companyId ?? "" }));
	}
	if (step.pathname !== "/consent") throw new Error(`expected the consent page, got ${step}`);
	const allowed = await browser.submit("/consent", { oauth_query: step.search.slice(1), answer: "allow" });
	step = locationOf(allowed);
	const code = step.searchParams.get("code");
	if (!code) throw new Error(`no code: ${step}`);

	const { status, body } = await tokenRequest({
		grant_type: "authorization_code",
		code,
		client_id: clientId,
		redirect_uri: REDIRECT,
		code_verifier: verifier,
	});
	if (status !== 200) throw new Error(`token: ${status} ${JSON.stringify(body)}`);
	const claims = JSON.parse(atob(body.access_token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
	return {
		person: { email, password, userId: claims.sub },
		browser,
		clientId,
		token: body.access_token,
		refreshToken: body.refresh_token,
		orgId: claims.org_id,
	};
}

export interface RpcReply {
	id: number;
	result?: any; // The shape depends on the method, and each test checks what it reads.
	error?: { code: number; message: string };
}

/** Sends one MCP request to the Worker, the way a client would. No session, no handshake. */
export function mcpRequest(token: string | null, method: string, params: Record<string, unknown> = {}, id = 1) {
	const headers: Record<string, string> = {
		// Real clients always send Host. The handler checks it to block DNS rebinding attacks.
		host: "localhost",
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
		"mcp-protocol-version": PROTOCOL,
		"mcp-method": method,
	};
	if (token) headers.authorization = `Bearer ${token}`;
	const target = params.name ?? params.uri;
	if (typeof target === "string") headers["mcp-name"] = target;
	return send("/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL,
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
}

export async function rpc(token: string, method: string, params?: Record<string, unknown>, id?: number): Promise<RpcReply> {
	const body = await (await mcpRequest(token, method, params, id)).text();
	// A reply may arrive as plain JSON or as one server-sent event.
	const data = body.split("\n").filter((line) => line.startsWith("data: ")).at(-1);
	return JSON.parse(data ? data.slice(6) : body);
}

export const callTool = (token: string, name: string, args: Record<string, unknown> = {}, id?: number) =>
	rpc(token, "tools/call", { name, arguments: args }, id);

export const ENTERPRISE = "HYPERDRIVE_ENTERPRISE_1";

/** Runs work as the tables' owner, whom Neon lets past row-level security. Tests only. */
export function asOwner<T>(work: (db: Queryable) => Promise<T>, database = "HYPERDRIVE"): Promise<T> {
	const url = new URL((env as unknown as { OWNER_DATABASE_URL: string }).OWNER_DATABASE_URL);
	if (database === ENTERPRISE) url.pathname = "/enterprise_1";
	return withConnection(url.href, work);
}

export const sql = <Row = Record<string, unknown>>(text: string, params: unknown[] = [], database?: string) =>
	asOwner((db) => db.query<Row>(text, params), database).then((result) => result.rows);

/** Copies the demo company's year of sales into a company, as scripts/seed-companies.ts does. */
export const giveDemoData = (orgId: string, database?: string) => sql("SELECT copy_demo_data($1) AS orders", [orgId], database);

/** Gives a company its own database, as scripts/make-enterprise.ts does. */
export const makeEnterprise = (orgId: string) =>
	env.DB.prepare("INSERT INTO tenants (org_id, tier, database) VALUES (?, 'enterprise', ?)").bind(orgId, ENTERPRISE).run();

export const addMember = (orgId: string, userId: string, role: string) =>
	env.DB.prepare('INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, ?, ?)')
		.bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
		.run();

/** Demo data for a company, with one order number and one customer that no other company has. */
export async function markCompany(orgId: string, database: string, orderNo: string, customer: string) {
	await giveDemoData(orgId, database);
	await sql("UPDATE customers SET name = $2 WHERE org_id = $1 AND name = 'Karim Traders'", [orgId, customer], database);
	await sql(
		"UPDATE orders SET order_no = $2 WHERE order_id = (SELECT max(order_id) FROM orders WHERE org_id = $1) AND org_id = $1",
		[orgId, orderNo],
		database,
	);
}
