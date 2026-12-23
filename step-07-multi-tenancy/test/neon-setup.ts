// Runs once, in Node, before any test: empties the tenant databases on the Neon dev branch,
// applies every migration, and gives the server's roles this run's password.
import { execFileSync } from "node:child_process";
import { DATABASES, connect, ownerUrl } from "../scripts/databases.ts";

export default async function setup(): Promise<void> {
	process.loadEnvFile(".env.dev");
	execFileSync(process.execPath, ["scripts/migrate.ts", "--reset"], {
		stdio: ["ignore", "ignore", "inherit"],
		env: { ...process.env, npm_lifecycle_event: "test" },
		timeout: 120_000,
	});
	const password = process.env.TEST_CONNECTOR_PASSWORD;
	if (!password || !/^[0-9a-f]{64}$/.test(password)) throw new Error("vitest.config.ts didn't set the roles' password");
	const client = await connect(ownerUrl());
	try {
		for (const { role } of DATABASES) await client.query(`ALTER ROLE ${role} PASSWORD '${password}'`);
	} finally {
		await client.end();
	}
}
