// Turns text into an embedding: 1,024 numbers, close together for texts with similar meaning.
// The question and the passages must come from the same model. Another model's numbers mean
// something else, so comparing the two would give nonsense with no error.

export const MODEL = "@cf/baai/bge-m3";
export const DIMENSIONS = 1024;
const BATCH = 20;

export interface Embedder {
	/**
	 * The lowest similarity (1 is identical) that counts as a match. Each model spreads its
	 * numbers differently, so each has its own, tuned with npm run eval:retrieval.
	 */
	threshold: { policies: number; products: number };
	embed(texts: string[]): Promise<number[][]>;
}

/** Fails loudly on a wrong answer. A short or missing vector would spoil every later search. */
function checked(vectors: unknown, expected: number): number[][] {
	const good = (one: unknown) =>
		Array.isArray(one) && one.length === DIMENSIONS && one.every((n) => typeof n === "number" && Number.isFinite(n));
	if (!Array.isArray(vectors) || vectors.length !== expected || !vectors.every(good)) {
		throw new Error(`The embedding model did not return ${expected} vectors of ${DIMENSIONS} numbers`);
	}
	return vectors as number[][];
}

/** The real model. `run` sends one batch of texts and returns the model's reply. */
export function realEmbedder(run: (text: string[]) => Promise<unknown>): Embedder {
	return {
		threshold: { policies: 0.5, products: 0.55 },
		async embed(texts) {
			const vectors: number[][] = [];
			for (let i = 0; i < texts.length; i += BATCH) {
				const batch = texts.slice(i, i + BATCH);
				vectors.push(...checked(((await run(batch)) as { data?: unknown }).data, batch.length));
			}
			return vectors;
		},
	};
}

// Words that say nothing about the topic.
const COMMON = new Set("a an and any are as at be by can do does for from has have how i if in is it its may much my of on or our the their they this to up us was we what when which who will with you your".split(" "));

/**
 * For tests and CI only: no network, and the same answer every time. It counts words, so it
 * matches shared words and not meaning. It checks the plumbing; the real model is measured apart.
 */
export const testEmbedder: Embedder = {
	threshold: { policies: 0.2, products: 0.2 },
	async embed(texts) {
		return texts.map((text) => {
			const vector = new Array<number>(DIMENSIONS).fill(0);
			for (const word of text.toLowerCase().match(/[a-z0-9.]+/g) ?? []) {
				if (COMMON.has(word)) continue;
				let hash = 2166136261;
				// The first five letters, so that "return" and "returned" count as one word.
				for (const letter of word.slice(0, 5)) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0;
				vector[hash % DIMENSIONS] += 1;
			}
			const length = Math.hypot(...vector);
			if (length === 0) vector[0] = 1; // Postgres can't compare a vector of zeros.
			return length === 0 ? vector : vector.map((n) => n / length);
		});
	},
};

/** The embedder this Worker is set to use. An unknown name stops it: a silent default would hide a mistake. */
export function embedderFor(env: { EMBEDDER: string; AI: Ai }): Embedder {
	if (env.EMBEDDER === "test") return testEmbedder;
	if (env.EMBEDDER === "workers-ai") return realEmbedder((text) => env.AI.run(MODEL, { text }));
	throw new Error("EMBEDDER must be workers-ai or test");
}
