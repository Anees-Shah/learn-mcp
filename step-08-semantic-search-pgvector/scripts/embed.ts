// Embeds the products in every tenant database, and loads a set of sample policies into the
// companies you name, each in the database that company uses.
//
// Run with: npm run embed -- ali@example.com=standard sara@example.com=strict
import type { Queryable } from "../src/company-query.ts";
import { embedProducts } from "../src/search.ts";
import { d1 } from "./d1.ts";
import { DATABASES, connect, ownerUrl } from "./databases.ts";
import { workersAi } from "./embedder.ts";
import { POLICY_SETS, type PolicySet, preparePolicies } from "./policies.ts";

const wanted = new Map(
	process.argv.slice(2).map((argument) => {
		const [email, set] = argument.toLowerCase().split("=");
		if (!/^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(email) || !POLICY_SETS.includes(set as PolicySet)) {
			throw new Error(`Write each company as email=${POLICY_SETS.join(" or email=")}`);
		}
		return [email, set as PolicySet] as const;
	}),
);
const companies = d1<{ id: string; name: string; email: string; database: string }>(
	`SELECT o.id, o.name, u.email, coalesce(t.database, 'HYPERDRIVE') AS database FROM organization o
	JOIN "user" u ON o.id = 'personal_' || u.id LEFT JOIN tenants t ON t.org_id = o.id`,
);
for (const email of wanted.keys()) {
	if (!companies.some((company) => company.email === email)) throw new Error(`Nobody has signed up as ${email}`);
}

for (const database of DATABASES) {
	const label = database.name ?? "shared";
	const client = await connect(ownerUrl(database));
	const asCompany = async <T>(orgId: string, work: (db: Queryable) => Promise<T>): Promise<T> => {
		await client.query("BEGIN");
		try {
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
			const result = await work(client as unknown as Queryable);
			await client.query("COMMIT");
			return result;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		}
	};
	try {
		// The demo company comes first: new companies copy its products, embeddings included.
		const { rows } = await client.query<{ org_id: string }>("SELECT org_id FROM products GROUP BY org_id ORDER BY org_id <> 'demo'");
		let embedded = 0;
		for (const { org_id } of rows) embedded += await asCompany(org_id, (db) => embedProducts(db, org_id, workersAi.embed));
		console.log(`${label}: embedded ${embedded} products`);

		for (const company of companies.filter((one) => one.database === database.binding && wanted.has(one.email))) {
			const set = wanted.get(company.email) as PolicySet;
			const save = await preparePolicies(set, workersAi);
			const rules = await asCompany(company.id, (db) => save(db, company.id));
			console.log(`${label}: ${company.name} has the ${set} policies, ${rules} rules`);
		}
	} finally {
		await client.end();
	}
}
