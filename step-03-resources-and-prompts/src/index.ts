import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// The handler is created once, but it calls createServer for every request,
// so each request gets its own McpServer and nothing is shared between callers.
// It answers on /mcp and returns 404 for any other path.
//
// Sharing one handler also lets a change made in one request reach clients that are
// listening through another, as long as both requests landed on the same running copy
// of this Worker.
const handler = createMcpHandler(() =>
	createServer({ onNotesChanged: () => handler.notify.resourcesChanged() }),
);

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
