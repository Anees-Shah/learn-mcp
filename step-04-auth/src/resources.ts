import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import type { Caller } from "./companies.ts";
import { NOTE_ID, getNote, listNotes } from "./notes.ts";

// The list is for a person choosing a note in an app, so the newest 50 are enough.
// The list_notes tool can page through all of them.
const LISTED = 50;

/** Publishes each note as note://{id}, for the app or the user to attach to a chat. */
export function registerNoteResources(server: McpServer, caller: Caller): void {
	server.registerResource(
		"note",
		new ResourceTemplate("note://{id}", {
			list: async () => {
				const { notes } = await listNotes(env.NOTES, caller, LISTED);
				return {
					resources: notes.map((note) => ({
						uri: `note://${note.id}`,
						name: note.title,
						description: `A ${note.category} note from ${note.createdAt.slice(0, 10)}`,
						mimeType: "text/plain",
					})),
				};
			},
		}),
		{ title: "Saved note", description: "The full text of one saved note", mimeType: "text/plain" },
		async (uri, { id }) => {
			const note = typeof id === "string" && NOTE_ID.test(id) ? await getNote(env.NOTES, caller, id) : null;
			if (!note) throw new ResourceNotFoundError(uri.href, "This note doesn't exist or was deleted.");
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text: `${note.title}\n\n${note.body}` }],
			};
		},
	);
}
