import { reset } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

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
	const target = params.name ?? params.uri;
	if (typeof target === "string") headers["mcp-name"] = target;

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

async function saveNote(title: string, extra: Record<string, unknown> = {}) {
	const { result } = await callTool("create_note", { title, body: `Body of ${title}`, ...extra });
	return result.structuredContent as { id: string; title: string; category: string };
}

// Each test starts with empty storage.
afterEach(() => reset());

describe("tool design", () => {
	it("marks which tools read, write and delete", async () => {
		const { result } = await rpc("tools/list");
		const hints = Object.fromEntries(
			result.tools.map((tool: any) => [tool.name, [tool.annotations.readOnlyHint, tool.annotations.destructiveHint]]),
		);
		expect(hints).toEqual({
			list_notes: [true, undefined],
			get_note: [true, undefined],
			create_note: [false, false],
			delete_note: [false, true],
		});
		for (const tool of result.tools) {
			expect(tool.description.length).toBeGreaterThan(60);
			expect(tool.outputSchema).toBeDefined();
		}
	});
});

describe("notes", () => {
	it("saves, reads and deletes a note", async () => {
		const saved = await saveNote("Call Karim Traders", { category: "customer" });
		const read = await callTool("get_note", { id: saved.id });
		expect(read.result.structuredContent).toMatchObject({
			title: "Call Karim Traders",
			body: "Body of Call Karim Traders",
			category: "customer",
		});

		const gone = await callTool("delete_note", { id: saved.id });
		expect(gone.result.structuredContent).toEqual({ deletedId: saved.id, title: "Call Karim Traders" });
		expect((await callTool("get_note", { id: saved.id })).result.isError).toBe(true);
	});

	it("lists the newest note first, one page at a time", async () => {
		for (const title of ["first", "second", "third"]) {
			await saveNote(title);
			await new Promise((done) => setTimeout(done, 5));
		}
		const one = (await callTool("list_notes", { limit: 2 })).result.structuredContent;
		expect(one.notes.map((note: any) => note.title)).toEqual(["third", "second"]);
		const two = (await callTool("list_notes", { limit: 2, cursor: one.nextCursor })).result.structuredContent;
		expect(two.notes.map((note: any) => note.title)).toEqual(["first"]);
		expect(two.nextCursor).toBeUndefined();
	});

	it("handles an empty list and a long title in Urdu", async () => {
		expect((await callTool("list_notes", {})).result.structuredContent.notes).toEqual([]);
		const title = "نوٹ".repeat(40);
		expect((await saveNote(title)).title).toBe(title);
		expect((await callTool("list_notes", {})).result.structuredContent.notes[0].title).toBe(title);
	});

	it("keeps 20 notes saved at the same moment", async () => {
		const titles = Array.from({ length: 20 }, (_, i) => `Note ${i}`);
		const saved = await Promise.all(titles.map((title) => saveNote(title)));
		expect(saved.map((note) => note.title)).toEqual(titles);
		const { notes } = (await callTool("list_notes", { limit: 50 })).result.structuredContent;
		expect(notes.map((note: any) => note.title).sort()).toEqual([...titles].sort());
	});
});

describe("errors the model can act on", () => {
	it("says how to find a note that doesn't exist", async () => {
		for (const tool of ["get_note", "delete_note"]) {
			const { result } = await callTool(tool, { id: "1234567890123-abcdef01" });
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain("list_notes");
		}
	});

	it.each([
		["create_note", { title: " ", body: "x" }, "title"],
		["create_note", { title: "x", body: "x".repeat(5001) }, "body"],
		["create_note", { title: "x", body: "x", category: "invoice" }, "category"],
		["get_note", { id: "Karim" }, "list_notes"],
		["list_notes", { limit: 500 }, "limit"],
	])("refuses bad input to %s and names the problem", async (tool, args, hint) => {
		const { id, result, error } = await callTool(tool, args, 7);
		expect(id).toBe(7); // The request reached the tool layer, not just the web checks.
		expect(error !== undefined || result.isError === true).toBe(true);
		expect(JSON.stringify(error ?? result.content)).toContain(hint);
	});
});

describe("notes as resources", () => {
	it("lists each note and returns its text", async () => {
		const note = await saveNote("Call Karim Traders", { category: "customer" });
		const { resources } = (await rpc("resources/list")).result;
		expect(resources).toHaveLength(1);
		expect(resources[0]).toMatchObject({ uri: `note://${note.id}`, name: "Call Karim Traders" });

		const { contents } = (await rpc("resources/read", { uri: resources[0].uri })).result;
		expect(contents[0].text).toBe("Call Karim Traders\n\nBody of Call Karim Traders");
	});

	it("publishes the note://{id} template", async () => {
		const { resourceTemplates } = (await rpc("resources/templates/list")).result;
		expect(resourceTemplates.map((template: any) => template.uriTemplate)).toEqual(["note://{id}"]);
	});

	it("reports a note that doesn't exist", async () => {
		for (const id of ["1234567890123-abcdef01", "nonsense"]) {
			const { error } = await rpc("resources/read", { uri: `note://${id}` });
			expect(error?.message).toContain("doesn't exist");
		}
	});
});

describe("summarize_notes prompt", () => {
	it("names the tools to use, and the category when one is chosen", async () => {
		const all = (await rpc("prompts/get", { name: "summarize_notes", arguments: {} })).result.messages[0].content.text;
		expect(all).toContain("list_notes");
		expect(all).toContain("get_note");
		expect(all).not.toContain("customer");

		const one = (await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "customer" } })).result;
		expect(one.messages[0].content.text).toContain('"customer"');
	});

	it("refuses an unknown category", async () => {
		const { error } = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "invoice" } });
		expect(error).toBeDefined();
	});
});
