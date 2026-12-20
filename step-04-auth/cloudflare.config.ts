import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-04",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-20",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Sign-in data only: accounts, sessions, companies and roles.
			DB: bindings.d1({ name: "learn-mcp-step-04-auth", id: "3f8ebb13-f8e8-4398-bc26-96d6be18facc" }),
			NOTES: bindings.kv(),
			// The server's own address. Tokens are made for it and checked against it, so it is
			// fixed here rather than read from a request, which a caller could fake.
			BETTER_AUTH_URL: bindings.text(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-04.anees-mcp-apps.workers.dev",
			),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
}));
