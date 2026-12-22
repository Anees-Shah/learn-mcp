// Runs once, in Node, before any test: empties the Neon dev branch, applies every migration,
// and gives the server's role this run's password.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

export default async function setup(): Promise<void> {
	execFileSync(process.execPath, ["--env-file=.env.dev", "scripts/migrate.ts", "--reset"], {
		stdio: ["ignore", "ignore", "inherit"],
		env: { ...process.env, npm_lifecycle_event: "test" },
		timeout: 120_000,
	});
	const password = process.env.TEST_CONNECTOR_PASSWORD;
	if (!password || !/^[0-9a-f]{64}$/.test(password)) throw new Error("vitest.config.ts didn't set the role's password");
	const url = /^DATABASE_URL=(.+)$/m.exec(readFileSync(".env.dev", "utf8"))?.[1]?.trim() ?? "";
	const client = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
	await client.connect();
	try {
		await client.query(`ALTER ROLE stockroom_connector PASSWORD '${password}'`);
	} finally {
		await client.end();
	}
}
