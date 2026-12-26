import { z } from "zod";
import { type Queryable, companyQuery } from "./company-query.ts";
import { Refused } from "./refused.ts";

// Search by meaning. Every query runs inside forTenant, so it only ever ranks the signed-in
// company's own rows.

export const PASSAGES = 3;
export const MAX_DOCUMENT = 20_000;
const MAX_RULES = 60;
const MAX_RULE = 1_000;

export interface Rule {
	line: number;
	content: string;
}

/**
 * Splits a document into one passage per rule, so that a match, its citation and the answer are
 * all about one thing. `line` is the real line in the document, so a person can check it.
 */
export function splitRules(text: string): Rule[] {
	const marker = /^(?:\d{1,3}[.)]|[-*•])\s+/;
	const lines = text.split(/\r?\n/).map((content, i) => ({ line: i + 1, content: content.trim() }));
	const marked = lines.some(({ content }) => marker.test(content));
	const rules: Rule[] = [];
	for (const { line, content } of lines) {
		if (!content || content.startsWith("#")) continue; // A heading is not a rule.
		const previous = rules.at(-1);
		// In a numbered list, a line without a number carries on the rule above it.
		if (marked && !marker.test(content)) {
			if (previous) previous.content += ` ${content}`;
			continue;
		}
		rules.push({ line, content: content.replace(marker, "") });
	}
	if (rules.length === 0) throw new Refused("No rules were found in that document. Send one rule on each line.");
	if (rules.length > MAX_RULES) {
		throw new Refused(`That document has ${rules.length} rules, and the limit is ${MAX_RULES}. Split it into smaller documents.`);
	}
	const long = rules.find(({ content }) => content.length > MAX_RULE);
	if (long) throw new Refused(`The rule on line ${long.line} is longer than ${MAX_RULE} characters. Put each rule on its own line.`);
	return rules;
}

/** What is embedded for a rule: its document's name gives a short rule its topic. */
export const passageText = (document: string, rule: Rule) => `${document}: ${rule.content}`;

const asVector = (numbers: number[]) => `[${numbers.join(",")}]`;

/** Saves a document in place of its previous version. Runs in one transaction, so nobody sees half of it. */
export async function savePolicy(db: Queryable, orgId: string, name: string, rules: Rule[], embeddings: number[][]) {
	const [document] = await companyQuery<{ id: string; replaced: boolean }>(
		db,
		orgId,
		`INSERT INTO policy_documents (org_id, name) VALUES ($1, $2)
		ON CONFLICT (org_id, lower(name)) DO UPDATE SET name = excluded.name, updated_at = now()
		RETURNING document_id::text AS id, xmax <> 0 AS replaced`,
		[name],
	);
	await companyQuery(db, orgId, "DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2::bigint", [document.id]);
	await companyQuery(
		db,
		orgId,
		`INSERT INTO policy_passages (org_id, document_id, line, content, embedding)
		SELECT $1, $2::bigint, r.line, r.content, r.embedding::vector
		FROM unnest($3::int[], $4::text[], $5::text[]) AS r(line, content, embedding)`,
		[document.id, rules.map((rule) => rule.line), rules.map((rule) => rule.content), embeddings.map(asVector)],
	);
	return { document: name, rules: rules.length, replaced: document.replaced };
}

export const passageSchema = z.object({
	document: z.string(),
	line: z.number(),
	text: z.string(),
	similarity: z.number().describe("How close in meaning, where 1 is identical"),
});

/**
 * An index on nearness finds the nearest rows of every company, and the policy then hides the
 * others, which could leave too few. This makes Postgres keep looking until it has enough.
 */
const keepLooking = (db: Queryable) => db.query("SELECT set_config('hnsw.iterative_scan', 'strict_order', true)");

export async function searchPolicies(db: Queryable, orgId: string, question: number[], threshold: number) {
	await keepLooking(db);
	const nearest = await companyQuery<z.infer<typeof passageSchema>>(
		db,
		orgId,
		`SELECT d.name AS document, p.line, p.content AS text, round((1 - (p.embedding <=> $2::vector))::numeric, 3)::float8 AS similarity
		FROM policy_passages AS p JOIN policy_documents AS d ON d.org_id = p.org_id AND d.document_id = p.document_id
		WHERE p.org_id = $1 ORDER BY p.embedding <=> $2::vector LIMIT ${PASSAGES}`,
		[asVector(question)],
	);
	// Something is always nearest, even to a question no policy answers. So weak matches are left
	// out here, in code, and not left to the model to judge.
	const passages = nearest.filter((one) => one.similarity >= threshold);
	return { passages, abstained: passages.length === 0, hasPolicies: nearest.length > 0 };
}

export const productSchema = z.object({
	product: z.string(),
	category: z.string(),
	description: z.string(),
	listPrice: z.number().describe("In the company's currency"),
	similarity: z.number(),
});

export async function findProducts(db: Queryable, orgId: string, need: number[], threshold: number, limit: number) {
	await keepLooking(db);
	const nearest = await companyQuery<z.infer<typeof productSchema>>(
		db,
		orgId,
		`SELECT p.name AS product, c.name AS category, p.description, p.list_price::float8 AS "listPrice",
			round((1 - (p.description_embedding <=> $2::vector))::numeric, 3)::float8 AS similarity
		FROM products AS p JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
		WHERE p.org_id = $1 AND p.description IS NOT NULL AND p.description_embedding IS NOT NULL
		ORDER BY p.description_embedding <=> $2::vector LIMIT $3::int`,
		[asVector(need), limit],
	);
	return nearest.filter((one) => one.similarity >= threshold);
}

/** What is embedded for a product. */
export const productText = (product: { name: string; description: string }) => `${product.name}: ${product.description}`;

/** Embeds the products of one company that have a description and no embedding yet. */
export async function embedProducts(db: Queryable, orgId: string, embed: (texts: string[]) => Promise<number[][]>): Promise<number> {
	const products = await companyQuery<{ id: string; name: string; description: string }>(
		db,
		orgId,
		`SELECT product_id::text AS id, name, description FROM products
		WHERE org_id = $1 AND description IS NOT NULL AND description_embedding IS NULL ORDER BY product_id`,
	);
	if (products.length === 0) return 0;
	const vectors = await embed(products.map(productText));
	await companyQuery(
		db,
		orgId,
		`UPDATE products AS p SET description_embedding = r.embedding::vector
		FROM unnest($2::text[], $3::text[]) AS r(id, embedding) WHERE p.org_id = $1 AND p.product_id = r.id::bigint`,
		[products.map((one) => one.id), vectors.map(asVector)],
	);
	return products.length;
}
