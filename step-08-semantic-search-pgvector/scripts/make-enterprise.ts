// Gives one person's own company its dedicated database. Only for a company with no sales data
// yet: this changes where the server looks, and doesn't move rows.
//
// Run with: npm run company:enterprise -- sara@example.com
import { d1, emailArgument } from "./d1.ts";
import { DATABASES, connect, ownerUrl } from "./databases.ts";

const email = emailArgument();
const [company] = d1<{ id: string; name: string; tier: string | null }>(
	`SELECT o.id, o.name, t.tier FROM "user" u JOIN organization o ON o.id = 'personal_' || u.id LEFT JOIN tenants t ON t.org_id = o.id WHERE u.email = '${email}'`,
);
if (!company) throw new Error(`Nobody with their own company has signed up as ${email}`);
if (company.tier === "enterprise") {
	console.log(`${company.name} already has its own database.`);
	process.exit(0);
}
const client = await connect(ownerUrl());
try {
	await client.query("BEGIN");
	await client.query("SELECT set_config('app.tenant_id', $1, true)", [company.id]);
	const { rows } = await client.query("SELECT 1 FROM customers WHERE org_id = $1 LIMIT 1", [company.id]);
	await client.query("ROLLBACK");
	if (rows.length > 0) throw new Error(`${company.name} already has data in the shared database, which would be left behind`);
} finally {
	await client.end();
}
const taken = new Set(d1<{ database: string }>("SELECT database FROM tenants").map((row) => row.database));
const free = DATABASES.find((database) => database.name && !taken.has(database.binding));
if (!free) throw new Error("Every dedicated database is in use. Add one in scripts/databases.ts.");
if (!/^[\w-]+$/.test(company.id)) throw new Error("Unexpected company ID");
d1(`INSERT INTO tenants (org_id, tier, database) VALUES ('${company.id}', 'enterprise', '${free.binding}')`);
console.log(`${company.name} now uses its own database, ${free.name}.`);
