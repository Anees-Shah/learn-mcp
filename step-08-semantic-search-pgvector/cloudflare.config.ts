import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-08",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-26",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Sign-in data only: accounts, sessions, companies and roles.
			DB: bindings.d1({ name: "learn-mcp-step-08-auth", id: "d40ce9c1-8fcb-4eaa-a09e-1dd10918a4e6" }),
			// The server's own address. Tokens are made for it and checked against it, so it is
			// fixed here rather than read from a request, which a caller could fake.
			BETTER_AUTH_URL: bindings.text(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-08.anees-mcp-apps.workers.dev",
			),
			BETTER_AUTH_SECRET: bindings.secret(),
			// The way to Neon's step-08 branch, as the limited stockroom_connector role. The database
			// password is stored in Hyperdrive, so the Worker never holds a connection string.
			// Query caching is off: the cache can't see which company a query is for.
			HYPERDRIVE: bindings.hyperdrive({ id: "00000000000000000000000000000000" }),
			// One enterprise company's own database, with its own role and password.
			HYPERDRIVE_ENTERPRISE_1: bindings.hyperdrive({ id: "00000000000000000000000000000001" }),
			// A cache of each company's settings. Neon has the real ones.
			SETTINGS: bindings.kv(),
			// Runs the embedding model. EMBEDDER is "test" only in the tests, which need no network.
			AI: bindings.ai(),
			EMBEDDER: bindings.text("workers-ai"),
		},
	},
}));
