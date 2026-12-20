import { z } from "zod";
import type { Caller } from "./companies.ts";

export const CATEGORIES = ["general", "customer", "order", "supplier"] as const;

/** What the list shows. KV keeps this beside each key, so listing needs no extra reads. */
export const noteSummarySchema = z.object({
	id: z.string(),
	title: z.string(),
	category: z.enum(CATEGORIES),
	createdAt: z.string().describe("ISO 8601, UTC"),
});
export const noteSchema = noteSummarySchema.extend({ body: z.string() });

export type NoteSummary = z.infer<typeof noteSummarySchema>;
export type Note = z.infer<typeof noteSchema>;

export const NOTE_ID = /^\d{13}-[0-9a-f]{8}$/;

/**
 * Every key starts with the company and the person, both from the verified token.
 * All reads, lists and deletes go through here, so nobody can reach another person's notes.
 */
function keyPrefix({ orgId, userId }: Caller): string {
	if (!orgId || !userId || `${orgId}${userId}`.includes(":")) throw new Error("Invalid company or user ID");
	return `org:${orgId}:user:${userId}:note:`;
}

const MAX_TIME = 9_999_999_999_999;

/**
 * KV lists keys alphabetically. Counting the time down makes the newest note sort first,
 * and the random part keeps two notes made in the same millisecond apart.
 */
function newId(now: Date): string {
	const countdown = String(MAX_TIME - now.getTime()).padStart(13, "0");
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function createNote(
	kv: KVNamespace,
	caller: Caller,
	input: Pick<Note, "title" | "body" | "category">,
): Promise<Note> {
	const now = new Date();
	const summary: NoteSummary = {
		id: newId(now),
		title: input.title,
		category: input.category,
		createdAt: now.toISOString(),
	};
	const note: Note = { ...summary, body: input.body };
	await kv.put(keyPrefix(caller) + note.id, JSON.stringify(note), { metadata: summary });
	return note;
}

export async function getNote(kv: KVNamespace, caller: Caller, id: string): Promise<Note | null> {
	const stored = await kv.get(keyPrefix(caller) + id, "json");
	return stored === null ? null : noteSchema.parse(stored);
}

export async function listNotes(
	kv: KVNamespace,
	caller: Caller,
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await kv.list({ prefix: keyPrefix(caller), limit, cursor });
	const notes = page.keys.map((key) => noteSummarySchema.parse(key.metadata));
	return page.list_complete ? { notes } : { notes, nextCursor: page.cursor };
}

/** Returns the deleted note, or null if there was nothing to delete. */
export async function deleteNote(kv: KVNamespace, caller: Caller, id: string): Promise<Note | null> {
	const note = await getNote(kv, caller, id);
	if (note) await kv.delete(keyPrefix(caller) + id);
	return note;
}
