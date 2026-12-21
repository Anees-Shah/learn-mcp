import { Client } from "pg";

/** Anything that can run a query. A pg Client, or a stand-in in a test. */
export interface Queryable {
	query<Row>(sql: string, params: unknown[]): Promise<{ rows: Row[] }>;
}

/**
 * Opens one connection for one tool call, and always closes it.
 * Step 6 replaces this with Hyperdrive, which keeps connections warm between requests.
 */
export async function withDatabase<T>(url: string, work: (db: Queryable) => Promise<T>): Promise<T> {
	const client = new Client({
		// verify-full: check the server's certificate and name.
		connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
		connectionTimeoutMillis: 10_000,
		statement_timeout: 10_000,
		application_name: "learn-mcp-step-05",
	});
	// Without a listener, a dropped connection would crash the request as an unhandled error.
	client.on("error", (error) => console.error("Neon connection error", error.message));
	await client.connect();
	try {
		return await work(client as unknown as Queryable);
	} finally {
		await client.end().catch(() => {});
	}
}

/**
 * The only way the tools read business data. It always sends the company as $1, so a
 * query that forgets "WHERE org_id = $1" fails its test rather than leaking every company.
 * Step 6 adds row-level security, so the database enforces this as well.
 */
export async function companyQuery<Row>(db: Queryable, orgId: string, sql: string, params: unknown[] = []): Promise<Row[]> {
	if (!/\borg_id\s*=\s*\$1\b/.test(sql)) throw new Error("A company query must filter on org_id = $1");
	const { rows } = await db.query<Row>(sql, [orgId, ...params]);
	return rows;
}
