import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-07",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-23",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Sign-in data only: accounts, sessions, companies and roles.
			DB: bindings.d1({ name: "learn-mcp-step-07-auth", id: "8014eabf-6c41-43cb-8dfc-52eb579e27c6" }),
			// The server's own address. Tokens are made for it and checked against it, so it is
			// fixed here rather than read from a request, which a caller could fake.
			BETTER_AUTH_URL: bindings.text(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-07.anees-mcp-apps.workers.dev",
			),
			BETTER_AUTH_SECRET: bindings.secret(),
			// The way to Neon's step-07 branch, as the limited stockroom_connector role. The database
			// password is stored in Hyperdrive, so the Worker never holds a connection string.
			// Query caching is off: the cache can't see which company a query is for.
			HYPERDRIVE: bindings.hyperdrive({ id: "78674d08fd1f417cb2fa9f326b1213b7" }),
			// One enterprise company's own database, with its own role and password.
			HYPERDRIVE_ENTERPRISE_1: bindings.hyperdrive({ id: "2a12a5c2573f48a0a78fb8ce334637bc" }),
			// A cache of each company's settings. Neon has the real ones.
			SETTINGS: bindings.kv(),
		},
	},
}));
