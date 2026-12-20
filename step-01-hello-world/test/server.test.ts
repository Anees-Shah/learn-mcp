import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL = "2026-07-28";

interface RpcReply {
	id: number;
	result?: any; // The shape depends on the method, and each test checks what it reads.
	error?: { code: number; message: string };
}

/** Sends one MCP request to the Worker, the way a client would. No session, no handshake. */
async function rpc(method: string, params: Record<string, unknown> = {}, id = 1): Promise<RpcReply> {
	const headers: Record<string, string> = {
		// Real clients always send Host. The handler checks it to block DNS rebinding attacks.
		host: "localhost",
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
		"mcp-protocol-version": PROTOCOL,
		"mcp-method": method,
	};
	if (typeof params.name === "string") headers["mcp-name"] = params.name;

	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL,
					"io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
	const body = await response.text();
	// A reply may arrive as plain JSON or as one server-sent event.
	const data = body.split("\n").filter((line) => line.startsWith("data: ")).at(-1);
	return JSON.parse(data ? data.slice(6) : body);
}

const callTool = (name: string, args: Record<string, unknown>, id?: number) =>
	rpc("tools/call", { name, arguments: args }, id);

describe("tools", () => {
	it("lists greet and get_time as read-only tools", async () => {
		const { result } = await rpc("tools/list");
		expect(result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(["get_time", "greet"]);
		for (const tool of result.tools) expect(tool.annotations.readOnlyHint).toBe(true);
	});

	it("greets a person by name", async () => {
		const { result } = await callTool("greet", { name: "Ali" });
		expect(result.structuredContent.greeting).toContain("Ali");
		expect(result.content[0].text).toBe(result.structuredContent.greeting);
	});

	it("refuses an empty name", async () => {
		const { id, result, error } = await callTool("greet", { name: "  " }, 7);
		expect(id).toBe(7); // The request reached the tool layer, not just the web checks.
		expect(error !== undefined || result.isError === true).toBe(true);
		expect(JSON.stringify(error ?? result.content)).toContain("name");
	});

	it("returns the time in UTC by default and in a named zone", async () => {
		expect((await callTool("get_time", {})).result.structuredContent.timezone).toBe("UTC");

		const { result } = await callTool("get_time", { timezone: "Asia/Karachi" });
		// Work out Karachi's hour without the tool's code: it is UTC+5 all year.
		const { utc, local } = result.structuredContent;
		const hour = String((new Date(utc).getUTCHours() + 5) % 24).padStart(2, "0");
		expect(local).toContain(`${hour}:`);
	});

	it("explains how to fix an unknown time zone", async () => {
		const { result } = await callTool("get_time", { timezone: "Karachi" });
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain("Asia/Karachi");
	});
});

describe("stateless server", () => {
	it("keeps 20 simultaneous callers apart", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Caller-${i}-end`);
		const replies = await Promise.all(names.map((name, i) => callTool("greet", { name }, i + 1)));
		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i + 1);
			expect(reply.result.structuredContent.greeting).toContain(names[i]);
		});
	});

	it("answers only on /mcp", async () => {
		expect((await exports.default.fetch("http://localhost/")).status).toBe(404);
	});
});
