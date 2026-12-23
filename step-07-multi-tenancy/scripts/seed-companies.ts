// Gives every company that has signed up a copy of the demo company's year of sales, in the
// database that company uses. Companies that already have data are left alone.
//
// Run with: npm run neon:seed (after signing up on the live server)
import { d1 } from "./d1.ts";
import { DATABASES, connect, ownerUrl } from "./databases.ts";

const companies = d1<{ id: string; name: string; database: string }>(
	"SELECT o.id, o.name, coalesce(t.database, 'HYPERDRIVE') AS database FROM organization o LEFT JOIN tenants t ON t.org_id = o.id",
);
if (companies.length === 0) console.log("No companies yet: sign up on the server first.");

for (const database of DATABASES) {
	const here = companies.filter((company) => company.database === database.binding);
	if (here.length === 0) continue;
	const client = await connect(ownerUrl(database));
	try {
		for (const company of here) {
			const { rows } = await client.query<{ orders: number }>("SELECT copy_demo_data($1) AS orders", [company.id]);
			const what = rows[0].orders ? `copied ${rows[0].orders} orders` : "already has data";
			console.log(`${company.name} (${database.name ?? "shared"}): ${what}`);
		}
	} finally {
		await client.end();
	}
}
