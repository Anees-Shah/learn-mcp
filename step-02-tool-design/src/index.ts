import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// The handler is created once, but it calls createServer for every request,
// so each request gets its own McpServer and nothing is shared between callers.
// It answers on /mcp and returns 404 for any other path.
const handler = createMcpHandler(createServer);

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
