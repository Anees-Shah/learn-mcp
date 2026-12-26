import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { DATABASES } from "./scripts/databases.ts";

// The tests use real Postgres, not a mock, because a mock can't catch a wrong SQL statement.
// They run on the Neon dev branch, which test/neon-setup.ts empties and migrates first.
// Never point this at the step-08 branch: the live server uses that one.
function devDatabaseUrl(): string {
	let text = "";
	try {
		text = readFileSync(".env.dev", "utf8");
	} catch {
		throw new Error("The tests need .env.dev with DATABASE_URL for your Neon dev branch");
	}
	const url = /^DATABASE_URL=(.+)$/m.exec(text)?.[1]?.trim();
	if (!url?.startsWith("postgres")) throw new Error(".env.dev has no DATABASE_URL");
	return url;
}

// The server under test signs in as the limited roles, as it does in production. They get a
// new password for each run, which test/neon-setup.ts sets on the dev branch.
const ownerUrl = devDatabaseUrl();
process.env.TEST_CONNECTOR_PASSWORD ??= randomBytes(32).toString("hex");
for (const { name, binding, role } of DATABASES) {
	const url = new URL(ownerUrl);
	if (name) url.pathname = `/${name}`;
	url.username = role;
	url.password = process.env.TEST_CONNECTOR_PASSWORD;
	process.env[`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding}`] = url.href;
}

// Runs the tests inside the Workers runtime, with the settings in cloudflare.config.ts.
export default defineConfig(async () => ({
	plugins: [
		cloudflareTest({
			config: true,
			// No sign-in to Cloudflare and no calls to the real model: the tests use the test embedder.
			remoteBindings: false,
			miniflare: {
				bindings: {
					BETTER_AUTH_URL: "http://localhost:5173",
					BETTER_AUTH_SECRET: "t".repeat(32),
					EMBEDDER: "test",
					// Only the tests get the owner's address, to add data and to check the queries themselves.
					OWNER_DATABASE_URL: ownerUrl,
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
				},
			},
		}),
	],
	test: {
		globalSetup: ["./test/neon-setup.ts"],
		// pg is written in CommonJS, which the Workers test runner can only load once Vite has bundled it.
		deps: {
			optimizer: {
				// Node built-ins such as events are left out of the bundle: the Workers runtime provides them.
				ssr: { enabled: true, include: ["pg"], rolldownOptions: { external: [/^node:/, ...builtinModules, /^cloudflare:/] } },
			},
		},
		testTimeout: 30_000,
		hookTimeout: 60_000,
	},
}));
