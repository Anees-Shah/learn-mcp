// Measures the search on a fixed set of questions, the same way every time.
//
//   npm run eval:retrieval            the real model, on the Neon dev branch
//   npm run eval:retrieval -- --test  the test embedder, as CI runs it, with no network
//
// It fails if a number is lower than the baseline in retrieval.json. Everything is loaded inside
// a transaction that is always undone, so it leaves nothing behind.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "../src/company-query.ts";
import { testEmbedder } from "../src/embed.ts";
import { embedProducts, findProducts, searchPolicies } from "../src/search.ts";
import { connect, ownerUrl } from "../scripts/databases.ts";
import { workersAi } from "../scripts/embedder.ts";
import { type PolicySet, preparePolicies } from "../scripts/policies.ts";

type Expected = { document: string; line: number } | "abstain";
interface Set {
	policies: { company: PolicySet; question: string; expect: Expected }[];
	products: { need: string; expect: string }[];
	names: string[];
	baseline: Record<string, Record<string, number>>;
}
const set = JSON.parse(readFileSync(join(import.meta.dirname, "retrieval.json"), "utf8")) as Set;
const mode = process.argv.includes("--test") ? "test" : "real";
const embedder = mode === "test" ? testEmbedder : workersAi;
const { threshold } = embedder;

const scores: Record<string, number> = { policiesFound: 0, policiesAbstained: 0, productsFound: 0, productsAbstained: 0 };
const mark = (ok: boolean, name: string) => {
	if (ok) scores[name] += 1;
	return ok ? "ok  " : "MISS";
};

// All the model's work first, so that no transaction waits for the network.
const [saveStandard, saveStrict, questions, needs, names] = await Promise.all([
	preparePolicies("standard", embedder),
	preparePolicies("strict", embedder),
	embedder.embed(set.policies.map((one) => one.question)),
	embedder.embed(set.products.map((one) => one.need)),
	embedder.embed(set.names),
]);

const client = await connect(ownerUrl());
const db = client as unknown as Queryable;
const actAs = (orgId: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
await client.query("BEGIN");
try {
	for (const [company, save] of [["standard", saveStandard], ["strict", saveStrict]] as const) {
		await actAs(`eval_${company}`);
		await save(db, `eval_${company}`);
	}
	console.log(`Policies (${mode} embedder, threshold ${threshold.policies})`);
	for (const [i, { company, question, expect }] of set.policies.entries()) {
		await actAs(`eval_${company}`);
		const { passages: all } = await searchPolicies(db, `eval_${company}`, questions[i], -1);
		const kept = all.filter((one) => one.similarity >= threshold.policies);
		const ok = expect === "abstain" ? kept.length === 0 : kept.some((one) => one.document === expect.document && one.line === expect.line);
		const rank = expect === "abstain" ? "-" : all.findIndex((one) => one.document === expect.document && one.line === expect.line) + 1;
		console.log(`  ${mark(ok, expect === "abstain" ? "policiesAbstained" : "policiesFound")} rank ${rank}, best ${all.map((one) => one.similarity).join(" ")}  ${question}`);
	}

	await actAs("demo");
	await client.query("UPDATE products SET description_embedding = NULL WHERE org_id = 'demo'");
	await embedProducts(db, "demo", embedder.embed);
	console.log(`Products (threshold ${threshold.products})`);
	for (const [i, { need, expect }] of set.products.entries()) {
		const all = await findProducts(db, "demo", needs[i], -1, 3);
		const kept = all.filter((one) => one.similarity >= threshold.products);
		const ok = expect === "abstain" ? kept.length === 0 : kept.some((one) => one.product === expect);
		console.log(`  ${mark(ok, expect === "abstain" ? "productsAbstained" : "productsFound")} ${all.map((one) => `${one.product} ${one.similarity}`).join(", ")}  <- ${need}`);
	}

	// Exact names and sizes are where search by words is strongest, so compare the two here.
	console.log("Exact product names: is the right product first?");
	for (const [i, name] of set.names.entries()) {
		const [meaning] = await findProducts(db, "demo", names[i], -1, 1);
		const { rows } = await client.query<{ name: string }>(
			`SELECT name FROM products WHERE org_id = 'demo' AND to_tsvector('simple', name) @@ plainto_tsquery('simple', $1)
			ORDER BY ts_rank(to_tsvector('simple', name), plainto_tsquery('simple', $1)) DESC, name LIMIT 1`,
			[name],
		);
		console.log(`  ${name}: by meaning ${meaning?.product === name ? "yes" : `no (${meaning?.product})`}, by words ${rows[0]?.name === name ? "yes" : "no"}`);
	}
} finally {
	await client.query("ROLLBACK");
	await client.end();
}

console.log(JSON.stringify(scores));
const baseline = set.baseline[mode] ?? {};
const dropped = Object.entries(baseline).filter(([name, least]) => scores[name] < least);
if (dropped.length > 0) {
	console.error(`Search got worse: ${dropped.map(([name, least]) => `${name} is ${scores[name]}, was ${least}`).join("; ")}`);
	process.exit(1);
}
