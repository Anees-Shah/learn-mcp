import { z } from "zod";
import { type Queryable, companyQuery } from "./db.ts";
import type { Row } from "./sales.ts";

/** Something the user can fix. Its text goes to the model, and the transaction is undone. */
export class Refused extends Error {}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The cursor is the last row's sort key. Someone could edit it, but it only says where to
// start reading: the company still comes from the token.
const cursorSchema = z.tuple([z.string().regex(ISO_DATE), z.string().regex(/^\d{1,18}$/)]);

const encodeCursor = (date: string, id: string) => btoa(JSON.stringify([date, id]));

function decodeCursor(cursor: string): [string, string] {
	try {
		return cursorSchema.parse(JSON.parse(atob(cursor)));
	} catch {
		throw new Refused("That page could not be found. Call list_orders again without a cursor to start from the newest order.");
	}
}

/** Text to look for anywhere in a name. % and _ mean something to LIKE, so they are escaped. */
const contains = (text?: string) => (text ? `%${text.replace(/[\\%_]/g, "\\$&")}%` : null);

export interface OrderFilters {
	from?: string;
	to?: string;
	customer?: string;
	product?: string;
	limit: number;
	cursor?: string;
}

interface OrderRow {
	order_id: string;
	order_no: string;
	order_date: string;
	customer: string;
	city: string;
	lines: number;
	value: number;
}

export async function listOrders(db: Queryable, orgId: string, filters: OrderFilters) {
	const [afterDate, afterId] = filters.cursor ? decodeCursor(filters.cursor) : [null, null];
	// Keyset pagination: start after the last row seen, rather than skipping a number of rows.
	// It stays fast on later pages, and a new order doesn't push a row onto two pages.
	const rows = await companyQuery<OrderRow>(
		db,
		orgId,
		`SELECT o.order_id::text, o.order_no, o.order_date::text, cu.name AS customer, cu.city, t.lines, t.value
		FROM orders AS o
		JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		CROSS JOIN LATERAL (
			SELECT count(*)::int AS lines, round(coalesce(sum(i.quantity * i.unit_price), 0), 2)::float8 AS value
			FROM order_items AS i WHERE i.org_id = o.org_id AND i.order_id = o.order_id
		) AS t
		WHERE o.org_id = $1
			AND ($2::date IS NULL OR o.order_date >= $2::date)
			AND ($3::date IS NULL OR o.order_date <= $3::date)
			AND ($4::text IS NULL OR cu.name ILIKE $4::text)
			AND ($5::text IS NULL OR EXISTS (
				SELECT 1 FROM order_items AS i
				JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
				WHERE i.org_id = o.org_id AND i.order_id = o.order_id AND p.name ILIKE $5::text
			))
			AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::bigint))
		ORDER BY o.order_date DESC, o.order_id DESC
		LIMIT $8`,
		[
			filters.from ?? null,
			filters.to ?? null,
			contains(filters.customer),
			contains(filters.product),
			afterDate,
			afterId,
			filters.limit + 1, // One extra row says whether there is another page.
		],
	);
	const page = rows.slice(0, filters.limit);
	const last = page.at(-1);
	return {
		orders: page.map(({ order_id: _, ...order }) => order),
		...(rows.length > filters.limit && last ? { nextCursor: encodeCursor(last.order_date, last.order_id) } : {}),
	};
}

export const GROUPS = ["month", "product", "customer"] as const;
export type Group = (typeof GROUPS)[number];

const SALES = `FROM orders AS o
	JOIN order_items AS i ON i.org_id = o.org_id AND i.order_id = o.order_id
	JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
	JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
	WHERE o.org_id = $1 AND ($2::date IS NULL OR o.order_date >= $2::date) AND ($3::date IS NULL OR o.order_date <= $3::date)`;
const TOTALS = `count(DISTINCT o.order_id)::int AS orders, coalesce(sum(i.quantity), 0)::int AS units,
	round(coalesce(sum(i.quantity * i.unit_price), 0), 2)::float8 AS revenue`;
// Fixed SQL for each choice. Nothing the model sends is ever put into the SQL itself.
const SUMMARIES: Record<Group, string> = {
	month: `SELECT to_char(o.order_date, 'YYYY-MM') AS name, ${TOTALS} ${SALES} GROUP BY 1 ORDER BY 1 DESC LIMIT $4`,
	product: `SELECT p.name, ${TOTALS} ${SALES} GROUP BY p.product_id, p.name ORDER BY revenue DESC, p.name LIMIT $4`,
	customer: `SELECT cu.name, ${TOTALS} ${SALES} GROUP BY cu.customer_id, cu.name ORDER BY revenue DESC, cu.name LIMIT $4`,
};

export async function salesSummary(
	db: Queryable,
	orgId: string,
	{ groupBy, from, to, limit }: { groupBy: Group; from?: string; to?: string; limit: number },
) {
	const dates = [from ?? null, to ?? null];
	const groups = await companyQuery<Row>(db, orgId, SUMMARIES[groupBy], [...dates, limit + 1]);
	const [total] = await companyQuery<{ orders: number; units: number; revenue: number }>(
		db,
		orgId,
		`SELECT ${TOTALS} ${SALES}`,
		dates,
	);
	return { groupBy, total, groups: groups.slice(0, limit), more: groups.length > limit };
}

export const orderSchema = z.object({
	orderNo: z.string(),
	orderDate: z.string(),
	customer: z.string(),
	items: z.array(z.object({ product: z.string(), quantity: z.number(), unitPrice: z.number(), value: z.number() })),
	total: z.number().describe("In the company's currency"),
});

const totalOf = (items: { value: number }[]) => Math.round(items.reduce((sum, item) => sum + item.value, 0) * 100) / 100;

function orderItems(db: Queryable, orgId: string, orderId: string) {
	return companyQuery<{ product: string; quantity: number; unitPrice: number; value: number }>(
		db,
		orgId,
		`SELECT p.name AS product, i.quantity, i.unit_price::float8 AS "unitPrice", (i.quantity * i.unit_price)::float8 AS value
		FROM order_items AS i JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		WHERE i.org_id = $1 AND i.order_id = $2::bigint ORDER BY p.name`,
		[orderId],
	);
}

export async function getOrder(db: Queryable, orgId: string, orderNo: string) {
	const [order] = await companyQuery<{ order_id: string; orderNo: string; orderDate: string; customer: string }>(
		db,
		orgId,
		`SELECT o.order_id::text, o.order_no AS "orderNo", o.order_date::text AS "orderDate", cu.name AS customer
		FROM orders AS o JOIN customers AS cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		WHERE o.org_id = $1 AND o.order_no = upper($2)`,
		[orderNo],
	);
	// The same words whether the order doesn't exist or is another company's.
	if (!order) throw new Refused(`No order ${orderNo} was found. Call list_orders to see the company's orders.`);
	const items = await orderItems(db, orgId, order.order_id);
	return { orderNo: order.orderNo, orderDate: order.orderDate, customer: order.customer, items, total: totalOf(items) };
}

export interface NewOrder {
	customer: string;
	orderDate?: string;
	items: { product: string; quantity: number }[];
}

/** Adds an order and its lines. Runs inside forTenant's transaction, so it's all saved or none is. */
export async function createOrder(db: Queryable, orgId: string, order: NewOrder) {
	const names = order.items.map((item) => item.product.toLowerCase());
	if (new Set(names).size !== names.length) {
		throw new Refused("A product is on this order twice. Send each product once, with its total quantity.");
	}

	// The clients are in Pakistan, so "today" is the date there.
	const customers = await companyQuery<{ customer_id: string; name: string; day: string; in_past: boolean }>(
		db,
		orgId,
		`SELECT customer_id::text, name, coalesce($3::date, today)::text AS day, coalesce($3::date, today) <= today AS in_past
		FROM customers CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Karachi')::date AS today) AS clock
		WHERE org_id = $1 AND (lower(name) = lower($2) OR lower(email) = lower($2)) LIMIT 2`,
		[order.customer, order.orderDate ?? null],
	);
	// The same words whether the customer doesn't exist or belongs to another company:
	// a different answer would tell the caller that someone else has them.
	if (customers.length === 0) {
		throw new Refused(
			`No customer called "${order.customer}" was found. Call get_sales_summary with groupBy "customer" to see the exact names. Nothing was saved.`,
		);
	}
	if (customers.length > 1) {
		throw new Refused(`More than one customer is called "${order.customer}". Use the customer's email instead. Nothing was saved.`);
	}
	const [customer] = customers;
	if (!customer.in_past) throw new Refused("The order date is in the future. Use today or an earlier date. Nothing was saved.");

	const orderNo = `SO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
	const [{ order_id }] = await companyQuery<{ order_id: string }>(
		db,
		orgId,
		"INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ($1, $2, $3::bigint, $4::date) RETURNING order_id::text",
		[orderNo, customer.customer_id, customer.day],
	);
	// The price is copied from the product by the database. The model never supplies one.
	const saved = await companyQuery<{ product_id: string }>(
		db,
		orgId,
		`INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
		SELECT $1, $2::bigint, p.product_id, x.quantity, p.list_price
		FROM unnest($3::text[], $4::int[]) AS x(name, quantity)
		JOIN products AS p ON p.org_id = $1 AND lower(p.name) = lower(x.name)
		RETURNING product_id::text`,
		[order_id, names, order.items.map((item) => item.quantity)],
	);
	if (saved.length !== names.length) {
		const products = await companyQuery<{ name: string }>(
			db,
			orgId,
			"SELECT name FROM products WHERE org_id = $1 ORDER BY name LIMIT 50",
		);
		const known = new Set(products.map((product) => product.name.toLowerCase()));
		const unknown = order.items.map((item) => item.product).filter((name) => !known.has(name.toLowerCase()));
		// Throwing undoes the order row above as well.
		throw new Refused(
			`These products were not found: ${unknown.join(", ")}. Products you can use: ${products.map((one) => one.name).join(", ")}. Nothing was saved.`,
		);
	}
	const items = await orderItems(db, orgId, order_id);
	return { orderNo, orderDate: customer.day, customer: customer.name, items, total: totalOf(items) };
}
