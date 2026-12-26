import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { type Queryable, companyQuery, forTenant, withConnection } from "../../src/db.ts";
import { GROUPS, createOrder, getOrder, listOrders, salesSummary } from "../../src/orders.ts";
import { testEmbedder } from "../../src/embed.ts";
import { findProducts, savePolicy, searchPolicies } from "../../src/search.ts";
import { COMPARISON_NAMES, QUESTION_NAMES, answerQuestion, compareDesigns, describeSchema } from "../../src/sales.ts";
import { asOwner as asOwnerOf, giveDemoData, sql as sqlOn } from "../helpers.ts";

// The data matrix: act as company A against every table and every tool, with company B's data
// right beside it. It runs on the shared database and again on a dedicated one, because both
// must have the same guards. New company names each run, because test files share the databases.
// Every company gets the same rule, so only the policy and the filter keep B's copy out.
const QUESTION = "a discount of fifteen percent";
const [NEAR] = await testEmbedder.embed([QUESTION]);

export function dataMatrix({ database, role: roleName, memberships, plantBugs = false }: {
	database: string;
	role: string;
	/** Roles this one belongs to. Only the enterprise role has one: the shared role's table rights. */
	memberships: number;
	plantBugs?: boolean;
}): void {
const { connectionString } = (env as unknown as Record<string, Hyperdrive>)[database];
const sql = <Row = Record<string, unknown>>(text: string, params?: unknown[]) => sqlOn<Row>(text, params, database);
const asOwner = <T>(work: (db: Queryable) => Promise<T>) => asOwnerOf(work, database);
const A = `matrix_a_${crypto.randomUUID()}`;
const B = `matrix_b_${crypto.randomUUID()}`;

const WRITABLE = ["customers", "categories", "products", "orders", "order_items", "company_settings", "policy_documents", "policy_passages"];
const TABLES = [...WRITABLE, "staging.flat_sales"];

beforeAll(async () => {
	await giveDemoData(A, database);
	await giveDemoData(B, database);
	for (const orgId of [A, B]) {
		await sql("INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold) VALUES ($1, 'PKR', 7, 1)", [orgId]);
		const content = orgId === B ? `Only In B: ${QUESTION}` : QUESTION;
		await asOwner((db) => savePolicy(db, orgId, "Discounts", [{ line: 1, content }], [NEAR]));
		await sql("UPDATE products SET description_embedding = $2::vector WHERE org_id = $1", [orgId, `[${NEAR.join(",")}]`]);
	}
	// B looks different from A in every tool: one customer renamed, and one enormous order.
	await sql("UPDATE customers SET name = 'Only In B' WHERE org_id = $1 AND name = 'Karim Traders'", [B]);
	await sql(
		`UPDATE order_items SET unit_price = 9000000 WHERE org_id = $1
		AND order_id = (SELECT min(order_id) FROM orders WHERE org_id = $1)`,
		[B],
	);
});

/** Everything the tools can read, by name. Each takes a database connection and a company. */
const READS: Record<string, (db: Queryable, orgId: string) => Promise<unknown>> = {
	describe_schema: describeSchema,
	search_sales_policy: (db, orgId) => searchPolicies(db, orgId, NEAR, -1),
	find_products: (db, orgId) => findProducts(db, orgId, NEAR, -1, 10),
	get_order: (db, orgId) => getOrder(db, orgId, "SO-1001"),
	list_orders: (db, orgId) => listOrders(db, orgId, { limit: 50 }),
	"list_orders, filtered": (db, orgId) => listOrders(db, orgId, { limit: 50, customer: "mart", product: "tea", from: "2026-02-01" }),
	...Object.fromEntries(
		QUESTION_NAMES.map((name) => [`answer: ${name}`, (db: Queryable, orgId: string) => answerQuestion(db, orgId, name, 20)]),
	),
	...Object.fromEntries(
		COMPARISON_NAMES.map((name) => [`compare: ${name}`, (db: Queryable, orgId: string) => compareDesigns(db, orgId, name)]),
	),
	...Object.fromEntries(
		GROUPS.map((groupBy) => [
			`summary: ${groupBy}`,
			(db: Queryable, orgId: string) => salesSummary(db, orgId, { groupBy, limit: 50 }),
		]),
	),
};

const codeOf = (work: Promise<unknown>) =>
	work.then(
		() => "allowed",
		(error: { code?: string }) => error.code ?? String(error),
	);
const REFUSED_BY_POLICY = "42501"; // "new row violates row-level security policy" and "permission denied"

/** Tries to hand one of A's rows to B, and undoes it. */
async function giveRowToB(db: Queryable, table: string): Promise<string> {
	await db.query("SAVEPOINT attempt");
	const outcome = await codeOf(
		db.query(`UPDATE ${table} SET org_id = $1 WHERE ctid = (SELECT ctid FROM ${table} WHERE org_id = $2 LIMIT 1)`, [B, A]),
	);
	await db.query("ROLLBACK TO SAVEPOINT attempt");
	return outcome;
}

describe("the server's role", () => {
	it("can't skip policies, change the schema or join a powerful role", async () => {
		const [role] = await sql(
			`SELECT rolbypassrls, rolsuper, rolcreaterole, rolcreatedb,
				(SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS memberships,
				has_schema_privilege(rolname, 'public', 'CREATE') OR has_schema_privilege(rolname, 'staging', 'CREATE') AS can_create
			FROM pg_roles AS r WHERE rolname = $1`,
			[roleName],
		);
		expect(role).toEqual({
			rolbypassrls: false,
			rolsuper: false,
			rolcreaterole: false,
			rolcreatedb: false,
			memberships,
			can_create: false,
		});
		const user = await forTenant({ orgId: A, database }, (db) => db.query<{ current_user: string }>("SELECT current_user"));
		expect(user.rows[0].current_user).toBe(roleName);
	});

	it("finds a forced policy on every table that has a company column", async () => {
		const tables = await sql(
			`SELECT c.oid::regclass::text AS name, c.relrowsecurity AND c.relforcerowsecurity AS forced,
				(SELECT count(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies,
				has_table_privilege('${roleName}', c.oid, 'TRUNCATE') OR has_table_privilege(c.relowner, c.oid, 'TRUNCATE') AS truncate
			FROM pg_class AS c JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attname = 'org_id'
			WHERE c.relkind IN ('r', 'p') AND c.relnamespace IN ('public'::regnamespace, 'staging'::regnamespace)`,
		);
		expect(tables).toHaveLength(13);
		for (const table of tables) expect(table).toMatchObject({ forced: true, policies: 1, truncate: false });
	});

	it("has no way around the policies through a function or a view", async () => {
		const doors = await sql(
			`SELECT p.oid::regprocedure::text AS name FROM pg_proc AS p
			WHERE p.pronamespace IN ('public'::regnamespace, 'staging'::regnamespace)
				AND has_function_privilege('${roleName}', p.oid, 'EXECUTE')
				-- pgvector's own functions compare the vectors they are given, and read no table.
				AND NOT EXISTS (SELECT 1 FROM pg_depend AS d WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e')
			UNION ALL
			SELECT c.oid::regclass::text FROM pg_class AS c
			WHERE c.relnamespace IN ('public'::regnamespace, 'staging'::regnamespace) AND c.relkind IN ('v', 'm')
				AND has_table_privilege('${roleName}', c.oid, 'SELECT')
				AND NOT (c.relkind = 'v' AND coalesce(c.reloptions::text, '') LIKE '%security_invoker=true%')`,
		);
		expect(doors).toEqual([]);
	});
});

describe("the data matrix: company A against every table", () => {
	it.each(TABLES)("%s: sees and changes only its own rows", async (table) => {
		await forTenant({ orgId: A, database }, async (db) => {
			const { rows } = await db.query<{ org_id: string }>(`SELECT DISTINCT org_id FROM ${table}`);
			expect(rows).toEqual([{ org_id: A }]);
			if (!WRITABLE.includes(table)) return;
			const update = await db.query(`UPDATE ${table} SET org_id = org_id WHERE org_id = $1 RETURNING 1`, [B]);
			expect(update.rows).toEqual([]);
			// Settings can't be deleted at all.
			const remove = codeOf(db.query(`DELETE FROM ${table} WHERE org_id = $1`, [B]));
			if (table !== "company_settings") expect(await remove).toBe("allowed");
			else {
				expect(await remove).toBe(REFUSED_BY_POLICY);
				return;
			}
			expect(await giveRowToB(db, table)).toBe(REFUSED_BY_POLICY);
		});
	});

	it("can't add a row for company B", async () => {
		const attempt = forTenant({ orgId: A, database }, (db) => db.query("INSERT INTO categories (org_id, name) VALUES ($1, 'Planted')", [B]));
		expect(await codeOf(attempt)).toBe(REFUSED_BY_POLICY);
	});

	it("sees nothing when no company is set, even on a connection another company just used", async () => {
		await withConnection(connectionString, async (db) => {
			await db.query("BEGIN");
			await db.query("SELECT set_config('app.tenant_id', $1, true)", [A]);
			expect((await db.query("SELECT 1 FROM customers")).rows).toHaveLength(20);
			await db.query("COMMIT");
			for (const table of TABLES) expect((await db.query(`SELECT 1 FROM ${table}`)).rows).toEqual([]);
		});
	});

	it("can't truncate a table or change the old spreadsheet", async () => {
		for (const text of ["TRUNCATE order_items", "DELETE FROM staging.flat_sales", "ALTER TABLE orders DISABLE ROW LEVEL SECURITY"]) {
			expect(await codeOf(forTenant({ orgId: A, database }, (db) => db.query(text)))).toBe(REFUSED_BY_POLICY);
		}
	});
});

describe("the data matrix: company A through every tool", () => {
	it("never shows anything of company B's", async () => {
		await forTenant({ orgId: A, database }, async (db) => {
			for (const [name, read] of Object.entries(READS)) {
				const text = JSON.stringify(await read(db, A));
				expect(text, name).not.toContain("Only In B");
				expect(text, name).not.toContain("9000000");
			}
		});
	});

	it("saves an order for company A only", async () => {
		const count = () => sql<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [B]).then((r) => r[0].n);
		const before = await count();
		const order = { items: [{ product: "Sugar 5kg", quantity: 1 }] };
		await forTenant({ orgId: A, database }, (db) => createOrder(db, A, { ...order, customer: "Karim Traders" }));
		expect(await count()).toBe(before);

		// B's customer and one that never existed get exactly the same answer.
		const refusal = (customer: string) =>
			forTenant({ orgId: A, database }, (db) => createOrder(db, A, { ...order, customer })).then(
				() => "saved",
				(error: Error) => error.message.replace(customer, "NAME"),
			);
		expect(await refusal("Only In B")).toBe(await refusal("Never Existed"));
	});
});

// The queries themselves, checked with row-level security out of the way. Neon lets the
// owner past the policies, so a query that forgets its own org_id filter shows B's rows here.
async function filtersByItself(read: (db: Queryable, orgId: string) => Promise<unknown>): Promise<boolean> {
	const asServer = await forTenant({ orgId: A, database }, (db) => read(db, A));
	const withoutPolicies = await asOwner((db) => read(db, A));
	return JSON.stringify(asServer) === JSON.stringify(withoutPolicies);
}

it("every query filters on the company by itself, without help from the policies", async () => {
	const [owner] = await sql<{ rolbypassrls: boolean }>("SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user");
	expect(owner.rolbypassrls).toBe(true); // Otherwise this check would prove nothing.
	const results = await Promise.all(Object.entries(READS).map(async ([name, read]) => [name, await filtersByItself(read)]));
	expect(results.filter(([, ok]) => !ok)).toEqual([]);
});


if (plantBugs)
describe("planted bugs: proof that the checks above can fail", () => {
	it("1. a policy whose WITH CHECK is true: the matrix catches it", async () => {
		await asOwner(async (db) => {
			// All of this is undone at the end, so the real policy never changes for anyone else.
			await db.query("BEGIN");
			try {
				await db.query("GRANT stockroom_connector TO CURRENT_USER WITH SET TRUE");
				await db.query("ALTER POLICY one_company ON categories WITH CHECK (true)");
				await db.query("SET LOCAL ROLE stockroom_connector");
				await db.query("SELECT set_config('app.tenant_id', $1, true)", [A]);
				const planted = db.query("INSERT INTO categories (org_id, name) VALUES ($1, 'Planted')", [B]);
				expect(await codeOf(planted)).toBe("allowed"); // The matrix expects 42501, so it would fail.
			} finally {
				await db.query("ROLLBACK");
			}
		});
	});

	it("2. a query outside forTenant: the matrix catches it, because it finds nothing", async () => {
		const outside = await withConnection(connectionString, (db) => listOrders(db, A, { limit: 5 }));
		expect(outside.orders).toEqual([]);
		const inside = await forTenant({ orgId: A, database }, (db) => listOrders(db, A, { limit: 5 }));
		expect(inside.orders).toHaveLength(5);
	});

	it("3. a query with no org_id filter: the matrix misses it, and the query check catches it", async () => {
		const careless = async (db: Queryable) => (await db.query("SELECT max(unit_price)::float8 AS top FROM order_items")).rows;
		const seen = await forTenant({ orgId: A, database }, careless);
		expect(JSON.stringify(seen)).not.toContain("9000000"); // Looks fine: the policy hides B.
		expect(await filtersByItself(careless)).toBe(false);
		// And companyQuery refuses to run it at all.
		await expect(companyQuery({ query: careless as never }, A, "SELECT max(unit_price) FROM order_items")).rejects.toThrow("org_id");
	});
});
}
