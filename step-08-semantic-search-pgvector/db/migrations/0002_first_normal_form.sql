-- 0002: first normal form (1NF).
--
-- Rule: every cell holds one value, and every row can be told apart by a key.
-- Broken by: product_name, category, unit_price and quantity, which sometimes hold two
-- values separated by "; ". Fix: split those cells into one row per product, and give the
-- real types (a number can now be stored as a number).
-- Key of the new table: (org_id, order_no, product_name), one line per product per order.

CREATE TABLE staging.sales_1nf (
	org_id         text          NOT NULL,
	order_no       text          NOT NULL,
	order_date     date          NOT NULL,
	customer_name  text          NOT NULL,
	customer_email text          NOT NULL,
	customer_city  text          NOT NULL,
	product_name   text          NOT NULL,
	category       text          NOT NULL,
	unit_price     numeric(10,2) NOT NULL CHECK (unit_price >= 0),
	quantity       integer       NOT NULL CHECK (quantity > 0),
	PRIMARY KEY (org_id, order_no, product_name)
);

-- unnest with several arrays walks them side by side: the first product with the first
-- category, price and quantity, then the second, and so on.
INSERT INTO staging.sales_1nf
SELECT f.org_id, f.order_no, f.order_date, f.customer_name, f.customer_email, f.customer_city,
	trim(cell.product_name), trim(cell.category), trim(cell.unit_price)::numeric, trim(cell.quantity)::integer
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
	string_to_array(f.product_name, ';'),
	string_to_array(f.category, ';'),
	string_to_array(f.unit_price, ';'),
	string_to_array(f.quantity, ';')
) AS cell(product_name, category, unit_price, quantity);
