import { type Queryable, companyQuery } from "./db.ts";

export type Row = Record<string, string | number | null>;

// Every join matches org_id as well as the ID, and every query filters on org_id = $1,
// the caller's company. $2, when used, is the number of rows to return.
// Amounts are rounded and returned as numbers (float8), counts as int.
const LINE_VALUE = "i.quantity * i.unit_price";
const ORDER_LINES = `orders AS o
	JOIN order_items AS i ON i.org_id = o.org_id AND i.order_id = o.order_id`;

interface Question {
	title: string;
	sql: string;
}

export const QUESTIONS = {
	monthly_revenue: {
		title: "Revenue by month",
		sql: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, count(DISTINCT o.order_id)::int AS orders,
			round(sum(${LINE_VALUE}), 2)::float8 AS revenue
		FROM ${ORDER_LINES}
		WHERE o.org_id = $1
		GROUP BY 1 ORDER BY 1`,
	},
	top_products: {
		title: "Top products by revenue",
		sql: `SELECT p.name AS product, c.name AS category, sum(i.quantity)::int AS units,
			round(sum(${LINE_VALUE}), 2)::float8 AS revenue
		FROM order_items AS i
		JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
		WHERE i.org_id = $1
		GROUP BY p.product_id, p.name, c.name ORDER BY revenue DESC LIMIT $2`,
	},
	best_customers: {
		title: "Best customers by revenue",
		sql: `SELECT cu.name AS customer, cu.city, count(DISTINCT o.order_id)::int AS orders,
			round(sum(${LINE_VALUE}), 2)::float8 AS revenue
		FROM ${ORDER_LINES}
		JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		WHERE o.org_id = $1
		GROUP BY cu.customer_id, cu.name, cu.city ORDER BY revenue DESC LIMIT $2`,
	},
	revenue_by_category: {
		title: "Revenue by category",
		sql: `SELECT c.name AS category, count(DISTINCT p.product_id)::int AS products_sold,
			round(sum(${LINE_VALUE}), 2)::float8 AS revenue,
			round(100 * sum(${LINE_VALUE}) / sum(sum(${LINE_VALUE})) OVER (), 1)::float8 AS share_percent
		FROM order_items AS i
		JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
		WHERE i.org_id = $1
		GROUP BY c.category_id, c.name ORDER BY revenue DESC`,
	},
	revenue_by_city: {
		title: "Revenue by customer city",
		sql: `SELECT cu.city, count(DISTINCT cu.customer_id)::int AS customers, count(DISTINCT o.order_id)::int AS orders,
			round(sum(${LINE_VALUE}), 2)::float8 AS revenue
		FROM ${ORDER_LINES}
		JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		WHERE o.org_id = $1
		GROUP BY cu.city ORDER BY revenue DESC LIMIT $2`,
	},
	average_order_value: {
		title: "Average order value",
		sql: `WITH totals AS (
			SELECT o.order_id, sum(${LINE_VALUE}) AS value
			FROM ${ORDER_LINES}
			WHERE o.org_id = $1
			GROUP BY o.order_id
		)
		SELECT count(*)::int AS orders, round(sum(value), 2)::float8 AS revenue,
			round(avg(value), 2)::float8 AS average_order_value,
			round(min(value), 2)::float8 AS smallest_order, round(max(value), 2)::float8 AS largest_order
		FROM totals`,
	},
	largest_orders: {
		title: "Largest orders",
		sql: `SELECT o.order_no, o.order_date::text AS order_date, cu.name AS customer, count(*)::int AS lines,
			round(sum(${LINE_VALUE}), 2)::float8 AS value
		FROM ${ORDER_LINES}
		JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		WHERE o.org_id = $1
		GROUP BY o.order_id, o.order_no, o.order_date, cu.name ORDER BY value DESC LIMIT $2`,
	},
	products_never_sold: {
		title: "Products never sold",
		sql: `SELECT p.name AS product, c.name AS category, p.list_price::float8 AS list_price
		FROM products AS p
		JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
		WHERE p.org_id = $1
			AND NOT EXISTS (SELECT 1 FROM order_items AS i WHERE i.org_id = p.org_id AND i.product_id = p.product_id)
		ORDER BY p.name LIMIT $2`,
	},
	quiet_customers: {
		title: "Customers with no order in the last 60 days",
		// "The last 60 days" counts back from the company's latest order, not from today,
		// so the answer doesn't change just because time passes.
		sql: `WITH last_orders AS (
			SELECT customer_id, max(order_date) AS last_order FROM orders WHERE org_id = $1 GROUP BY customer_id
		), latest AS (
			SELECT max(order_date) AS day FROM orders WHERE org_id = $1
		)
		SELECT cu.name AS customer, cu.city, l.last_order::text AS last_order, (latest.day - l.last_order)::int AS days_quiet
		FROM customers AS cu
		LEFT JOIN last_orders AS l ON l.customer_id = cu.customer_id
		CROSS JOIN latest
		WHERE cu.org_id = $1 AND (l.last_order IS NULL OR latest.day - l.last_order > 60)
		ORDER BY days_quiet DESC NULLS FIRST LIMIT $2`,
	},
	price_changes: {
		title: "Products sold at more than one price",
		sql: `SELECT p.name AS product, min(i.unit_price)::float8 AS lowest_price, max(i.unit_price)::float8 AS highest_price,
			p.list_price::float8 AS list_price_now, count(DISTINCT i.unit_price)::int AS prices
		FROM order_items AS i
		JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		WHERE i.org_id = $1
		GROUP BY p.product_id, p.name, p.list_price
		HAVING count(DISTINCT i.unit_price) > 1
		ORDER BY p.name`,
	},
} as const satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

export async function answerQuestion(db: Queryable, orgId: string, name: QuestionName, limit: number) {
	const { title, sql } = QUESTIONS[name];
	const rows = await companyQuery<Row>(db, orgId, sql, sql.includes("$2") ? [limit] : []);
	return { question: name, title, rows };
}

// The tables the server uses. The staging schema holds the old spreadsheet and the steps
// of its normalization; describe_schema leaves it out, and compare_designs uses it.
export const TABLES = ["customers", "categories", "products", "orders", "order_items"] as const;

interface ColumnRow {
	table_name: string;
	column_name: string;
	data_type: string;
	is_nullable: "YES" | "NO";
}
interface ConstraintRow {
	table_name: string;
	kind: "p" | "f" | "u" | "c";
	definition: string;
}

export async function describeSchema(db: Queryable, orgId: string) {
	// The design is the same for every company, so these two read the catalogue directly.
	const columns = (
		await db.query<ColumnRow>(
			`SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
			WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY table_name, ordinal_position`,
			[TABLES],
		)
	).rows;
	const constraints = (
		await db.query<ConstraintRow>(
			`SELECT rel.relname AS table_name, con.contype AS kind, pg_get_constraintdef(con.oid) AS definition
			FROM pg_constraint AS con JOIN pg_class AS rel ON rel.oid = con.conrelid
			WHERE con.connamespace = 'public'::regnamespace AND rel.relname = ANY($1) AND con.contype IN ('p', 'f', 'u', 'c')
			ORDER BY rel.relname, con.contype, con.conname`,
			[TABLES],
		)
	).rows;
	// The row counts are the caller's company's own.
	const [counts] = await companyQuery<Record<string, number>>(
		db,
		orgId,
		`SELECT ${TABLES.map((table) => `(SELECT count(*) FROM ${table} WHERE org_id = $1)::int AS ${table}`).join(", ")}`,
	);

	return TABLES.map((table) => {
		const own = constraints.filter((one) => one.table_name === table);
		const byKind = (kind: ConstraintRow["kind"]) => own.filter((one) => one.kind === kind).map((one) => one.definition);
		return {
			table,
			rows: counts?.[table] ?? 0,
			columns: columns
				.filter((column) => column.table_name === table)
				.map((column) => ({ name: column.column_name, type: column.data_type, nullable: column.is_nullable === "YES" })),
			primaryKey: byKind("p")[0] ?? "",
			foreignKeys: byKind("f"),
			unique: byKind("u"),
			checks: byKind("c"),
		};
	});
}

// compare_designs: the same question asked of the old flat spreadsheet and of the
// normalized tables. The flat answers are what someone summing the spreadsheet would get.
const SINGLE_VALUE = "unit_price NOT LIKE '%;%'";

export const COMPARISONS = {
	customer_count: {
		title: "How many customers do we have?",
		flat: `SELECT count(DISTINCT (customer_name, customer_city))::int AS customers
			FROM staging.flat_sales WHERE org_id = $1`,
		normalized: `SELECT count(*)::int AS customers FROM customers WHERE org_id = $1`,
	},
	total_revenue: {
		title: "What was the total revenue?",
		flat: `SELECT round(sum(quantity::numeric * unit_price::numeric), 2)::float8 AS revenue, count(*)::int AS rows_counted
			FROM staging.flat_sales WHERE org_id = $1 AND ${SINGLE_VALUE}`,
		normalized: `SELECT round(sum(quantity * unit_price), 2)::float8 AS revenue, count(*)::int AS rows_counted
			FROM order_items WHERE org_id = $1`,
	},
	revenue_by_category: {
		title: "What was the revenue in each category?",
		flat: `SELECT category,
				round(sum(CASE WHEN ${SINGLE_VALUE} THEN quantity::numeric * unit_price::numeric END), 2)::float8 AS revenue
			FROM staging.flat_sales WHERE org_id = $1 GROUP BY category ORDER BY category`,
		normalized: `SELECT c.name AS category, round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
			FROM order_items AS i
			JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
			JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
			WHERE i.org_id = $1 GROUP BY c.name ORDER BY c.name`,
	},
} as const;

export type ComparisonName = keyof typeof COMPARISONS;
export const COMPARISON_NAMES = Object.keys(COMPARISONS) as [ComparisonName, ...ComparisonName[]];

const ANOMALIES = {
	// Update anomaly: a customer's details are on many rows, and not all were updated.
	update: `SELECT customer_name AS customer, string_agg(DISTINCT customer_city, ', ' ORDER BY customer_city) AS cities
		FROM staging.flat_sales WHERE org_id = $1
		GROUP BY customer_email, customer_name HAVING count(DISTINCT customer_city) > 1 ORDER BY customer_name`,
	// Insert anomaly: a product can only be in the spreadsheet once it has been sold.
	insert: `SELECT p.name AS product FROM products AS p
		WHERE p.org_id = $1 AND NOT EXISTS (
			SELECT 1 FROM staging.flat_sales AS f
			WHERE f.org_id = p.org_id AND p.name = ANY (string_to_array(replace(f.product_name, '; ', ';'), ';'))
		) ORDER BY p.name`,
	// Delete anomaly: a customer on a single row disappears completely if that sale is deleted.
	delete: `SELECT customer_name AS customer FROM staging.flat_sales WHERE org_id = $1
		GROUP BY customer_email, customer_name HAVING count(*) = 1 ORDER BY customer_name`,
	multiValued: `SELECT count(*)::int AS cells FROM staging.flat_sales WHERE org_id = $1 AND NOT (${SINGLE_VALUE})`,
};

export async function compareDesigns(db: Queryable, orgId: string, name: ComparisonName) {
	const { title, flat, normalized } = COMPARISONS[name];
	const run = (sql: string) => companyQuery<Row>(db, orgId, sql);
	const [flatRows, normalizedRows, update, insert, del, multi] = await Promise.all([
		run(flat),
		run(normalized),
		run(ANOMALIES.update),
		run(ANOMALIES.insert),
		run(ANOMALIES.delete),
		run(ANOMALIES.multiValued),
	]);
	const multiValuedRows = Number(multi[0]?.cells ?? 0);

	const differences: string[] = [];
	if (name === "customer_count") {
		const [a, b] = [Number(flatRows[0]?.customers), Number(normalizedRows[0]?.customers)];
		if (a !== b) {
			differences.push(
				`The spreadsheet seems to have ${a} customers but there are really ${b}: a customer listed with two cities looks like two customers.`,
			);
		}
	} else if (name === "total_revenue") {
		const gap = Number(normalizedRows[0]?.revenue) - Number(flatRows[0]?.revenue);
		if (gap > 0) {
			differences.push(
				`The spreadsheet total is ${gap.toFixed(2)} too low: ${multiValuedRows} rows hold two products in one cell, so their prices can't be added up.`,
			);
		}
	} else {
		const mixed = flatRows.filter((row) => String(row.category).includes(";"));
		if (mixed.length > 0) {
			differences.push(
				`The spreadsheet has ${mixed.length} made-up categories such as "${mixed[0].category}", from cells holding two products, and their sales are missing from the real categories.`,
			);
		}
	}
	if (differences.length === 0) differences.push("Both designs give the same answer for this company's data.");

	return {
		comparison: name,
		title,
		flat: flatRows,
		normalized: normalizedRows,
		differences,
		anomalies: {
			multiValuedRows,
			update: update.map((row) => `${row.customer} is listed in ${row.cities}`),
			insert: insert.map((row) => `${row.product} is in the catalogue but can't be in the spreadsheet, because it has never been sold`),
			delete: del.map((row) => `${row.customer} is on one row only: deleting that sale would delete the customer too`),
		},
	};
}

/** A small Markdown table for the text part of a result. */
export function table(rows: Row[]): string {
	if (rows.length === 0) return "(no rows)";
	const columns = Object.keys(rows[0]);
	const cell = (value: unknown) => (typeof value === "number" ? value.toLocaleString("en-US") : String(value ?? "—"));
	return [
		`| ${columns.join(" | ")} |`,
		`| ${columns.map(() => "---").join(" | ")} |`,
		...rows.map((row) => `| ${columns.map((column) => cell(row[column])).join(" | ")} |`),
	].join("\n");
}
