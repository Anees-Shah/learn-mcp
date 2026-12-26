import { env } from "cloudflare:workers";
import { Client } from "pg";
import type { Queryable } from "./company-query.ts";
import type { Tenant } from "./tenant.ts";

export { type Queryable, companyQuery } from "./company-query.ts";

/** Opens one connection, and always closes it. Tools use forTenant instead. */
export async function withConnection<T>(url: string, work: (db: Queryable) => Promise<T>): Promise<T> {
	const { client, close } = await open(url).catch(() => open(url));
	try {
		return await work(client as unknown as Queryable);
	} finally {
		await close();
	}
}

/** Opens one connection. Safe to try again if it fails, because nothing has been asked yet. */
async function open(url: string) {
	const client = new Client({
		// Hyperdrive's own address needs no change. A direct Neon address does: verify-full
		// checks the server's certificate and name.
		connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
		connectionTimeoutMillis: 7_000,
		query_timeout: 15_000,
	});
	// Without a listener, a dropped connection would crash the request as an unhandled error.
	// Once we close it ourselves, the socket reports that it was closed. That is not a problem.
	let closing = false;
	client.on("error", (error) => {
		if (!closing) logDatabaseError("connection", null, error);
	});
	const close = () => {
		closing = true;
		return client.end().catch(() => {});
	};
	try {
		await client.connect();
	} catch (error) {
		await close();
		throw error;
	}
	return { client, close };
}

/** The tenant router: the one place that turns a company into its database. Tools never see the choice. */
function databaseUrl({ database }: Pick<Tenant, "database">): string {
	const binding = (env as unknown as Record<string, Hyperdrive | undefined>)[database];
	// Never fall back to the shared database: a dedicated company's data must not end up there.
	if (!database.startsWith("HYPERDRIVE") || !binding?.connectionString) throw new Error("This company's database isn't set up");
	return binding.connectionString;
}

/**
 * The only way a tool reaches business data. It opens a transaction, tells Postgres which
 * company the verified token belongs to, runs the tool's queries, and commits. Row-level
 * security then hides every other company's rows. A dedicated database works the same way, so a
 * wrong route there would still show nothing.
 *
 * The third argument of set_config (true) ends the setting with the transaction. Hyperdrive
 * hands the same database connection to many requests, so a setting that outlived the
 * transaction would follow the connection into another company's request.
 */
export function forTenant<T>(ctx: Pick<Tenant, "orgId" | "database">, work: (db: Queryable) => Promise<T>): Promise<T> {
	if (!ctx.orgId) throw new Error("forTenant needs a company");
	return withConnection(databaseUrl(ctx), async (db) => {
		await db.query("BEGIN");
		try {
			await db.query("SELECT set_config('app.tenant_id', $1, true), set_config('statement_timeout', '10000', true)", [
				ctx.orgId,
			]);
			const result = await work(db);
			await db.query("COMMIT");
			return result;
		} catch (error) {
			await db.query("ROLLBACK").catch(() => {});
			throw error;
		}
	});
}

/** Logs what kind of error it was, never its message or detail: Postgres puts row values in those. */
export function logDatabaseError(where: string, tenant: Pick<Tenant, "orgId" | "requestId"> | null, error: unknown): void {
	const { name, code } = error as { name?: string; code?: string };
	console.error("Database error", { org: tenant ? `org:${tenant.orgId}` : "none", requestId: tenant?.requestId, where, name: name ?? "unknown", code: code ?? "none" });
}
