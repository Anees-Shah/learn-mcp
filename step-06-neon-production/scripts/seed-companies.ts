// Gives every company that has signed up a copy of the demo company's year of sales, so a
// new account has data to ask about. Companies that already have data are left alone.
// The company list comes from the step's D1 sign-in database, through the Cloudflare CLI.
//
// Run with: npm run neon:seed (after signing up on the live server)
import { execSync } from "node:child_process";
import pg from "pg";

const D1_ID = "d1e3c391-92a9-43fc-bba0-189c72faab7d";
const url = process.env.DATABASE_URL;
if (!url?.startsWith("postgres")) throw new Error("DATABASE_URL is missing: run this through npm run neon:seed");

// One fixed command line, run through the shell because npx is a script on Windows. The quotes
// keep the SQL together as one argument. Nothing from outside this file goes into it.
const output = execSync(`npx cf d1 query ${D1_ID} --sql "SELECT id, name FROM organization"`, { encoding: "utf8" });
const [{ results }] = JSON.parse(output.slice(output.indexOf("["))) as [{ results: { id: string; name: string }[] }];

const client = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
client.on("error", (error) => console.error("Database connection error:", error.message));
await client.connect();
try {
	for (const company of results) {
		const { rows } = await client.query<{ orders: number }>("SELECT copy_demo_data($1) AS orders", [company.id]);
		console.log(rows[0].orders ? `${company.name}: copied ${rows[0].orders} orders` : `${company.name}: already has data`);
	}
	if (results.length === 0) console.log("No companies yet: sign up on the server first.");
} finally {
	await client.end();
}
