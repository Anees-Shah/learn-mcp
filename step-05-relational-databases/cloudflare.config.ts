import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-05",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-21",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Sign-in data only: accounts, sessions, companies and roles.
			DB: bindings.d1({ name: "learn-mcp-step-05-auth", id: "b1cca5f0-b7e3-46f9-aed2-ab04d86ea0c2" }),
			// The server's own address. Tokens are made for it and checked against it, so it is
			// fixed here rather than read from a request, which a caller could fake.
			BETTER_AUTH_URL: bindings.text(
				mode === "development"
					? "http://localhost:5173"
					: "https://learn-mcp-step-05.anees-mcp-apps.workers.dev",
			),
			BETTER_AUTH_SECRET: bindings.secret(),
			// The Neon connection string for this step's branch (step-05). Business data only.
			DATABASE_URL: bindings.secret(),
		},
	},
}));
