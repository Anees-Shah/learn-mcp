// Applies the numbered SQL files in db/migrations/ in order, and records each one in
// schema_migrations, so a file never runs twice. Each file runs in its own transaction:
// if any statement fails, none of that file's changes stay.
//
// Run with: npm run neon:migrate:dev (the dev branch) or npm run neon:migrate (step-06).
// The connection string comes from a git-ignored .env file, never from the code.
// Add --reset to empty the database first (refused on the step-06 branch's file).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url?.startsWith("postgres")) throw new Error("DATABASE_URL is missing: run this through an npm script");
const reset = process.argv.includes("--reset");
if (reset && process.env.npm_lifecycle_event === "neon:migrate") throw new Error("--reset is only for the dev branch");

const folder = join(import.meta.dirname, "../db/migrations");
const files = readdirSync(folder).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();

// verify-full: check the server's certificate and name (what "require" means in pg today, said plainly).
const client = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
client.on("error", (error) => console.error("Database connection error:", error.message));
await client.connect();
try {
	if (reset) {
		await client.query("DROP SCHEMA IF EXISTS staging CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
		console.log("Emptied the database.");
	}
	await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
		name       text PRIMARY KEY,
		checksum   text NOT NULL,
		applied_at timestamptz NOT NULL DEFAULT now()
	)`);
	const { rows } = await client.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations");
	const applied = new Map(rows.map((row) => [row.name, row.checksum]));

	for (const name of files) {
		// Git may change line endings on Windows, which must not look like an edited migration.
		const sql = readFileSync(join(folder, name), "utf8").replaceAll("\r\n", "\n");
		const checksum = createHash("sha256").update(sql).digest("hex");
		if (applied.has(name)) {
			// A migration that already ran must never be edited: write a new one instead.
			if (applied.get(name) !== checksum) throw new Error(`${name} has changed since it was applied`);
			continue;
		}
		await client.query("BEGIN");
		try {
			await client.query(sql);
			await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
			await client.query("COMMIT");
			console.log(`Applied ${name}`);
		} catch (error) {
			await client.query("ROLLBACK");
			throw new Error(`${name} failed, nothing from it was kept: ${(error as Error).message}`);
		}
	}
	console.log(`Up to date: ${files.length} migrations.`);
} finally {
	await client.end();
}
