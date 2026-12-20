import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { type Caller, listMembers } from "./companies.ts";
import { registerSummarizeNotes } from "./prompts.ts";
import { registerNoteResources } from "./resources.ts";
import {
	CATEGORIES,
	NOTE_ID,
	createNote,
	deleteNote,
	getNote,
	listNotes,
	noteSchema,
	noteSummarySchema,
} from "./notes.ts";

const noteId = z
	.string()
	.trim()
	.regex(NOTE_ID, "Use a note ID exactly as list_notes or create_note returned it")
	.describe("The note's ID, copied exactly from list_notes or create_note");

/** An error the model can act on: it says what went wrong and what to do next. */
function problem(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

const noteMissing = (id: string) =>
	problem(`There is no note with ID "${id}". Call list_notes to see the current notes and their IDs.`);

const MEMBERS_SHOWN = 100;

/**
 * Builds a new MCP server for one caller. Called once per request.
 * No tool takes a company or user ID: they come only from the verified token.
 */
export function createServer(caller: Caller): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });

	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List the user's own saved notes, newest first, with each note's ID, title, category and date. Use it when the user asks what notes they have, or to find a note's ID before reading or deleting it. It does not return the note text; use get_note for that.",
			inputSchema: z.object({
				limit: z.number().int().min(1).max(50).default(20).describe("How many notes to return"),
				cursor: z
					.string()
					.max(500)
					.optional()
					.describe("For the next page only: the nextCursor from the previous list_notes result"),
			}),
			outputSchema: z.object({
				notes: z.array(noteSummarySchema),
				nextCursor: z.string().optional().describe("Present only when there are more notes"),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			let page;
			try {
				page = await listNotes(env.NOTES, caller, limit, cursor);
			} catch (error) {
				console.error("list_notes failed", error);
				return problem(
					cursor
						? "That page could not be read. Call list_notes again without a cursor to start from the newest note."
						: "The notes could not be read just now. Try list_notes again in a moment.",
				);
			}
			const lines = page.notes.map((note) => `- ${note.title} (${note.category}, ID ${note.id})`);
			const text =
				lines.length === 0
					? "There are no notes to show."
					: [...lines, ...(page.nextCursor ? ["There are more notes: pass nextCursor as cursor."] : [])].join("\n");
			return { content: [{ type: "text", text }], structuredContent: page };
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Read the full text of one saved note. Use it when the user wants to open, read or quote a note. If you don't have its ID, call list_notes first.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: noteSchema,
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await getNote(env.NOTES, caller, id);
			if (!note) return noteMissing(id);
			return {
				content: [{ type: "text", text: `${note.title}\n\n${note.body}` }],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a new note",
			description:
				"Save a new note. Use it when the user asks to write down, remember, record or save something as a note. Each call makes another note, so don't repeat a call that worked. It cannot change an existing note.",
			inputSchema: z.object({
				title: z.string().trim().min(1).max(120).describe("A short title, up to 120 characters"),
				body: z.string().trim().min(1).max(5000).describe("The note's text, up to 5,000 characters"),
				category: z
					.enum(CATEGORIES)
					.default("general")
					.describe("What the note is about. Use 'general' when none of the others clearly fits"),
			}),
			outputSchema: noteSchema,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const note = await createNote(env.NOTES, caller, input);
			return {
				content: [
					{
						type: "text",
						text: `Saved "${note.title}" with ID ${note.id}. It can take up to a minute to appear in list_notes.`,
					},
				],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently delete one saved note. This cannot be undone. Use it only when the user clearly asks to delete or remove a specific note. If more than one note could match, ask the user which one first.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: z.object({ deletedId: z.string(), title: z.string() }),
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await deleteNote(env.NOTES, caller, id);
			if (!note) return noteMissing(id);
			return {
				content: [{ type: "text", text: `Deleted "${note.title}".` }],
				structuredContent: { deletedId: note.id, title: note.title },
			};
		},
	);

	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List the people in the user's company, with their names, emails and roles. Use it when the user asks who is in their company, team or account. Only company admins may use it.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				members: z.array(
					z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) }),
				),
				more: z.boolean().describe(`True when the company has more than ${MEMBERS_SHOWN} people`),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async () => {
			if (caller.role !== "admin") {
				return problem(
					"403 Forbidden: only a company admin can list its members, and this user is a member. Don't try again. Suggest asking a company admin.",
				);
			}
			const found = await listMembers(env.DB, caller.orgId, MEMBERS_SHOWN + 1);
			const members = found.slice(0, MEMBERS_SHOWN).map(({ name, email, role }) => ({ name, email, role }));
			return {
				content: [
					{ type: "text", text: members.map((one) => `- ${one.name} (${one.email}, ${one.role})`).join("\n") },
				],
				structuredContent: { members, more: found.length > MEMBERS_SHOWN },
			};
		},
	);

	registerNoteResources(server, caller);
	registerSummarizeNotes(server);

	return server;
}
