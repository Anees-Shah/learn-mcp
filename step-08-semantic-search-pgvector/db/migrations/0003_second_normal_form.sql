-- 0003: second normal form (2NF).
--
-- Rule: 1NF, and every non-key column depends on the WHOLE key, not just part of it.
-- The 1NF key is (org_id, order_no, product_name). Broken by:
--   order_date, customer_name, customer_email, customer_city depend on order_no alone;
--   category depends on product_name alone.
-- Only unit_price and quantity need the whole key: they describe one product in one order.
-- Fix: move each group to a table keyed by the part it depends on.

CREATE TABLE staging.orders_2nf (
	org_id         text NOT NULL,
	order_no       text NOT NULL,
	order_date     date NOT NULL,
	customer_name  text NOT NULL,
	customer_email text NOT NULL,
	customer_city  text NOT NULL,
	PRIMARY KEY (org_id, order_no)
);

CREATE TABLE staging.products_2nf (
	org_id       text NOT NULL,
	product_name text NOT NULL,
	category     text NOT NULL,
	PRIMARY KEY (org_id, product_name)
);

CREATE TABLE staging.order_lines_2nf (
	org_id       text          NOT NULL,
	order_no     text          NOT NULL,
	product_name text          NOT NULL,
	unit_price   numeric(10,2) NOT NULL,
	quantity     integer       NOT NULL,
	PRIMARY KEY (org_id, order_no, product_name),
	FOREIGN KEY (org_id, order_no) REFERENCES staging.orders_2nf (org_id, order_no),
	FOREIGN KEY (org_id, product_name) REFERENCES staging.products_2nf (org_id, product_name)
);

INSERT INTO staging.orders_2nf
SELECT DISTINCT org_id, order_no, order_date, customer_name, customer_email, customer_city FROM staging.sales_1nf;

INSERT INTO staging.products_2nf
SELECT DISTINCT org_id, product_name, category FROM staging.sales_1nf;

INSERT INTO staging.order_lines_2nf
SELECT org_id, order_no, product_name, unit_price, quantity FROM staging.sales_1nf;
