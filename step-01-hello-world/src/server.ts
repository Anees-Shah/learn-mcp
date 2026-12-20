import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/** Builds a new MCP server with its tools. Called once per request. */
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Return a friendly greeting for one person. Use it when the user asks to greet, welcome or say hello to someone by name.",
			inputSchema: z.object({
				name: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.describe("The person's name, for example 'Ali'"),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Return the current date and time in one time zone. Use it when the user asks what time or date it is now, here or in a named place. It does not convert other times.",
			inputSchema: z.object({
				timezone: z
					.string()
					.trim()
					.min(1)
					.max(64)
					.optional()
					.describe("IANA time zone name, for example 'Asia/Karachi'. Defaults to 'UTC'."),
			}),
			outputSchema: z.object({
				timezone: z.string(),
				utc: z.string().describe("The same moment in ISO 8601, UTC"),
				local: z.string().describe("The time written out for the time zone"),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone = "UTC" }) => {
			const now = new Date();
			let local: string;
			try {
				local = new Intl.DateTimeFormat("en-GB", {
					dateStyle: "full",
					timeStyle: "long",
					timeZone: timezone,
				}).format(now);
			} catch {
				// Intl throws on an unknown zone. Tell the model how to fix its call
				// instead of failing with an error it can't act on.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `"${timezone}" is not a known time zone. Try again with an IANA name such as "Asia/Karachi" or "Europe/London".`,
						},
					],
				};
			}
			return {
				content: [{ type: "text", text: `It is ${local} in ${timezone}.` }],
				structuredContent: { timezone, utc: now.toISOString(), local },
			};
		},
	);

	return server;
}
