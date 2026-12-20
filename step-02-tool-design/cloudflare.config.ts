import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-20",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// The notes live here, because a Worker's own memory can vanish between calls.
			NOTES: bindings.kv(),
		},
	},
});
