// Applies the numbered SQL files in db/migrations/ to every tenant database, in order: the shared
// one, then each dedicated one, which it creates if needed. Each database records its own files in
// schema_migrations, so a file never runs twice, and each file runs in its own transaction.
//
// Run with: npm run neon:migrate:dev (the dev branch) or npm run neon:migrate (step-07).
// Add --reset to empty the databases first (refused on the step-07 branch).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { DATABASES, connect, ownerUrl } from "./databases.ts";

const reset = process.argv.includes("--reset");
if (reset && process.env.npm_lifecycle_event === "neon:migrate") throw new Error("--reset is only for the dev branch");

const folder = join(import.meta.dirname, "../db/migrations");
const files = readdirSync(folder).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();

async function migrate(client: pg.Client, label: string): Promise<void> {
	if (reset) {
		await client.query("DROP SCHEMA IF EXISTS staging CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
		console.log(`${label}: emptied`);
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
			if (applied.get(name) !== checksum) throw new Error(`${label}: ${name} has changed since it was applied`);
			continue;
		}
		await client.query("BEGIN");
		try {
			await client.query(sql);
			await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
			await client.query("COMMIT");
			console.log(`${label}: applied ${name}`);
		} catch (error) {
			await client.query("ROLLBACK");
			throw new Error(`${label}: ${name} failed, nothing from it was kept: ${(error as Error).message}`);
		}
	}
	console.log(`${label}: up to date, ${files.length} migrations`);
}

const shared = await connect(ownerUrl());
try {
	for (const database of DATABASES) {
		if (!database.name) {
			await migrate(shared, "shared");
			continue;
		}
		const { rows } = await shared.query("SELECT 1 FROM pg_database WHERE datname = $1", [database.name]);
		// The name comes from scripts/databases.ts, and this keeps it to plain letters all the same.
		if (!/^enterprise_[a-z0-9_]+$/.test(database.name)) throw new Error(`Bad database name ${database.name}`);
		if (rows.length === 0) await shared.query(`CREATE DATABASE ${database.name}`);
		const client = await connect(ownerUrl(database));
		try {
			await migrate(client, database.name);
		} finally {
			await client.end();
		}
	}
} finally {
	await shared.end();
}
