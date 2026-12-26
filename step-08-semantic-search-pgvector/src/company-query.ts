// Kept apart from db.ts so that the scripts and evals, which run in Node, can use it too.

/** Anything that can run a query. A pg Client, or a stand-in in a test. */
export interface Queryable {
	query<Row>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

// Reads and changes filter on the company; an INSERT writes it as the first value.
const FILTERS = /\borg_id\s*=\s*\$1(?!\d)/;
const INSERTS = /^\s*INSERT INTO \w+ \(org_id,[^)]*\)\s*(VALUES\s*\(|SELECT\s+)\$1(?!\d)/i;

/**
 * Runs one query with the company as $1, and refuses SQL that doesn't use it. Row-level
 * security would hide the other rows anyway; this is the second lock on the same door.
 */
export async function companyQuery<Row>(db: Queryable, orgId: string, sql: string, params: unknown[] = []): Promise<Row[]> {
	if (!FILTERS.test(sql) && !INSERTS.test(sql)) throw new Error("A company query must filter on org_id = $1");
	const { rows } = await db.query<Row>(sql, [orgId, ...params]);
	return rows;
}
