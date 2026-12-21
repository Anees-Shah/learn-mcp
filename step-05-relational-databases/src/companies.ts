// Companies (tenants) and their members. Better Auth's organization plugin owns these tables;
// this file holds the few queries our own rules need.

export type Role = "admin" | "member";

/** The person and company behind one request, worked out from the verified token. */
export interface Caller {
	userId: string;
	orgId: string;
	role: Role;
}

export interface Company {
	id: string;
	name: string;
	role: Role;
}

// An unknown role gets the least access, never the most.
const toRole = (stored: string): Role => (stored === "admin" ? "admin" : "member");

/** The person's role in a company right now, or null if they don't belong to it. */
export async function currentRole(db: D1Database, orgId: string, userId: string): Promise<Role | null> {
	const row = await db
		.prepare('SELECT role FROM member WHERE "organizationId" = ? AND "userId" = ?')
		.bind(orgId, userId)
		.first<{ role: string }>();
	return row ? toRole(row.role) : null;
}

export async function listCompanies(db: D1Database, userId: string): Promise<Company[]> {
	const { results } = await db
		.prepare(
			`SELECT o.id, o.name, m.role FROM member m JOIN organization o ON o.id = m."organizationId"
			 WHERE m."userId" = ? ORDER BY m."createdAt", o.id`,
		)
		.bind(userId)
		.all<{ id: string; name: string; role: string }>();
	return results.map((row) => ({ ...row, role: toRole(row.role) }));
}

/**
 * Gives a person with no company a personal one, with them as its admin.
 * The IDs come from the user's ID, so two first sign-ins at once still make only one company.
 */
export async function ensureCompany(db: D1Database, user: { id: string; name: string }): Promise<Company[]> {
	const existing = await listCompanies(db, user.id);
	if (existing.length > 0) return existing;
	const id = `personal_${user.id}`;
	const now = new Date().toISOString();
	// A batch runs as one transaction: both rows are saved, or neither is.
	await db.batch([
		db
			.prepare('INSERT OR IGNORE INTO organization (id, name, slug, "createdAt") VALUES (?, ?, ?, ?)')
			.bind(id, `${user.name}'s company`, id.toLowerCase(), now),
		db
			.prepare(
				`INSERT OR IGNORE INTO member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, 'admin', ?)`,
			)
			.bind(`member_${user.id}`, id, user.id, now),
	]);
	return listCompanies(db, user.id);
}

export interface CompanyMember {
	userId: string;
	name: string;
	email: string;
	role: Role;
}

export async function listMembers(db: D1Database, orgId: string, limit: number): Promise<CompanyMember[]> {
	const { results } = await db
		.prepare(
			`SELECT u.id AS "userId", u.name, u.email, m.role FROM member m JOIN "user" u ON u.id = m."userId"
			 WHERE m."organizationId" = ? ORDER BY u.name, u.id LIMIT ?`,
		)
		.bind(orgId, limit)
		.all<{ userId: string; name: string; email: string; role: string }>();
	return results.map((row) => ({ ...row, role: toRole(row.role) }));
}
