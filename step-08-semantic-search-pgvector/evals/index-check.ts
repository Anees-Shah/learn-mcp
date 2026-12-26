// Shows with EXPLAIN when Postgres starts to use the vector index, and how much space passages
// take. It fills a temporary table with random vectors, and leaves nothing behind.
// Run with: npm run eval:index
import { connect, ownerUrl } from "../scripts/databases.ts";

const client = await connect(ownerUrl());
await client.query("BEGIN");
try {
	await client.query("CREATE TEMP TABLE sample (org_id text, id int, embedding vector(1024), PRIMARY KEY (org_id, id)) ON COMMIT DROP");
	await client.query("CREATE INDEX sample_nearest ON sample USING hnsw (embedding vector_cosine_ops)");
	for (const [companies, passages] of [[2, 12], [1, 1000]]) {
		await client.query("TRUNCATE sample");
		await client.query(
			`INSERT INTO sample SELECT 'c' || c, p, array_agg(random() - 0.5)::vector(1024)
			FROM generate_series(1, $1::int) c, generate_series(1, $2::int) p, generate_series(1, 1024) GROUP BY c, p`,
			[companies, passages],
		);
		await client.query("ANALYZE sample");
		const { rows } = await client.query(
			`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) SELECT id FROM sample WHERE org_id = 'c1'
			ORDER BY embedding <=> (SELECT embedding FROM sample WHERE org_id = 'c1' AND id = 1) LIMIT 3`,
		);
		const steps = rows.map((row) => String(row["QUERY PLAN"]).trim()).filter((line) => /Scan|Execution/.test(line));
		console.log(`${companies} companies with ${passages} passages each:\n  ${steps.join("\n  ")}`);
	}
	const { rows } = await client.query(
		"SELECT pg_total_relation_size('sample') - pg_relation_size('sample_nearest') AS rows, pg_relation_size('sample_nearest') AS index",
	);
	console.log("Bytes for 1,000 passages:", rows[0]);
} finally {
	await client.query("ROLLBACK");
	await client.end();
}
