// Who a request is for. Worked out once, from the verified token and the database, then handed
// to every tool. Nothing a model or a person types ever changes it.

export type Role = "admin" | "member";
export type Tier = "shared" | "enterprise";

export interface Tenant {
	orgId: string;
	userId: string;
	role: Role;
	tier: Tier;
	/** The name of the Hyperdrive binding that leads to this company's database. Only db.ts reads it. */
	database: string;
	/** Ties together the log lines of one request. */
	requestId: string;
}

export const SHARED_DATABASE = "HYPERDRIVE";

// An unknown role gets the least access, never the most.
export const toRole = (stored: string): Role => (stored === "admin" ? "admin" : "member");

/**
 * The tenant for this request, or null if the person doesn't belong to the company now.
 * The membership and role are read every time, so a removal or demotion works on the next call,
 * even though the token itself lasts up to 10 minutes.
 */
export async function resolveTenant(
	db: D1Database,
	{ orgId, userId, requestId }: { orgId: string; userId: string; requestId: string },
): Promise<Tenant | null> {
	const row = await db
		.prepare(
			`SELECT m.role, t.tier, t.database FROM member AS m
			LEFT JOIN tenants AS t ON t.org_id = m."organizationId"
			WHERE m."organizationId" = ? AND m."userId" = ?`,
		)
		.bind(orgId, userId)
		.first<{ role: string; tier: Tier | null; database: string | null }>();
	if (!row) return null;
	// A company with no row in tenants is on the shared tier.
	return { orgId, userId, requestId, role: toRole(row.role), tier: row.tier ?? "shared", database: row.database ?? SHARED_DATABASE };
}

type Company = Pick<Tenant, "orgId">;
type Person = Pick<Tenant, "orgId" | "userId">;

// ":" separates the parts of a name, so it can't be allowed inside one: otherwise company "a:b"
// and company "a" could end up with the same name.
function part(text: string): string {
	if (!text) throw new Error("A tenant name can't have an empty part");
	return encodeURIComponent(text);
}

/** A name in a store all companies share, such as Workers KV. It always starts with the company. */
export function tenantKey(tenant: Company, ...parts: [string, ...string[]]): string {
	return ["org", tenant.orgId, ...parts].map(part).join(":");
}

/** A Durable Object's name for one person in one company (from step 11). */
export const tenantObjectName = (tenant: Person): string => tenantKey(tenant, "user", tenant.userId);

/** Travels with every queue message, Workflow run, task and event (from step 12). */
export interface TenantEnvelope {
	orgId: string;
	userId: string;
	requestId: string;
}

/** Leaves the role out on purpose: whoever handles the work later must look it up again. */
export const tenantEnvelope = ({ orgId, userId, requestId }: TenantEnvelope): TenantEnvelope => ({ orgId, userId, requestId });
