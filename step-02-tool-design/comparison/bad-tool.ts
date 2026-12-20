import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Deliberately bad, for comparison.md. Nothing imports it, so it is never deployed.
export function registerBadTool(server: McpServer): void {
	server.registerTool("do_note", { inputSchema: z.object({ data: z.unknown() }) }, async ({ data }) => {
		if (!data) throw new Error("Error 500");
		return { content: [{ type: "text", text: JSON.stringify(data) }] };
	});
}
