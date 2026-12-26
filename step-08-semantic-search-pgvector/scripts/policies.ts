import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Embedder } from "../src/embed.ts";
import { type Queryable } from "../src/company-query.ts";
import { passageText, savePolicy, splitRules } from "../src/search.ts";

/** The two sample companies' policies. They differ on purpose, so that a mix-up shows. */
export const POLICY_SETS = ["standard", "strict"] as const;
export type PolicySet = (typeof POLICY_SETS)[number];

/** Reads one set: "credit-terms.md" becomes the document "Credit terms". */
export function readPolicies(set: PolicySet): { name: string; text: string }[] {
	const folder = join(import.meta.dirname, "../db/policies", set);
	return readdirSync(folder).sort().map((file) => {
		const words = file.replace(/\.md$/, "").replaceAll("-", " ");
		return { name: words[0].toUpperCase() + words.slice(1), text: readFileSync(join(folder, file), "utf8") };
	});
}

/** Embeds a set of policies, then returns the work that saves it, to run in a transaction. */
export async function preparePolicies(set: PolicySet, embedder: Embedder) {
	const documents = await Promise.all(
		readPolicies(set).map(async ({ name, text }) => {
			const rules = splitRules(text);
			return { name, rules, vectors: await embedder.embed(rules.map((rule) => passageText(name, rule))) };
		}),
	);
	return async (db: Queryable, orgId: string) => {
		for (const { name, rules, vectors } of documents) await savePolicy(db, orgId, name, rules, vectors);
		return documents.reduce((sum, one) => sum + one.rules.length, 0);
	};
}
