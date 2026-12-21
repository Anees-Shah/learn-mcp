// Runs once, in Node, before any test: empties the Neon dev branch and applies every
// migration, so each run starts from the same data and also tests the migrations.
import { execFileSync } from "node:child_process";

export default function setup(): void {
	execFileSync(process.execPath, ["--env-file=.env.dev", "scripts/migrate.ts", "--reset"], {
		stdio: ["ignore", "ignore", "inherit"],
		env: { ...process.env, npm_lifecycle_event: "test" },
		timeout: 120_000,
	});
}
