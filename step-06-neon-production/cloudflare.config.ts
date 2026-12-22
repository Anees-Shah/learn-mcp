import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-06",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-22",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Sign-in data only: accounts, sessions, companies and roles.
			DB: bindings.d1({ name: "learn-mcp-step-06-auth", id: "d1e3c391-92a9-43fc-bba0-189c72faab7d" }),
			// The server's own address. Tokens are made for it and checked against it, so it is
			// fixed here rather than read from a request, which a caller could fake.
			BETTER_AUTH_URL: bindings.text(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-06.anees-mcp-apps.workers.dev",
			),
			BETTER_AUTH_SECRET: bindings.secret(),
			// The way to Neon's step-06 branch, as the limited stockroom_connector role. The database
			// password is stored in Hyperdrive, so the Worker never holds a connection string.
			// Query caching is off: the cache can't see which company a query is for.
			HYPERDRIVE: bindings.hyperdrive({ id: "004a3c741bc2455abe4873567e73670e" }),
		},
	},
}));
