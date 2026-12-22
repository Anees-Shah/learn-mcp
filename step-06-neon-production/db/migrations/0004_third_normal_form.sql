-- 0004: third normal form (3NF), and the tables the server uses.
--
-- Rule: 2NF, and no non-key column depends on another non-key column.
-- Broken by: in staging.orders_2nf, customer_name and customer_city depend on customer_email,
-- which is not the key (order_no is). So a customer's name and city are still repeated on
-- every order, and Karim Traders still has two cities. Fix: a customers table, keyed on its
-- own ID, with the email UNIQUE, and orders that point at it.
--
-- staging.products_2nf is already in 3NF (category depends only on the product). Categories
-- still get their own table, so a category's name is stored once and a category can exist
-- before any product is in it.
--
-- Every table carries org_id, the company from step 4, and every key starts with it. A foreign
-- key includes org_id too, so a row can only ever point at a row of the same company.

CREATE TABLE customers (
	org_id      text   NOT NULL,
	customer_id bigint GENERATED ALWAYS AS IDENTITY,
	name        text   NOT NULL CHECK (length(trim(name)) > 0),
	email       text   NOT NULL CHECK (email LIKE '%_@_%'),
	city        text   NOT NULL,
	PRIMARY KEY (org_id, customer_id),
	UNIQUE (org_id, email)
);

CREATE TABLE categories (
	org_id      text   NOT NULL,
	category_id bigint GENERATED ALWAYS AS IDENTITY,
	name        text   NOT NULL CHECK (length(trim(name)) > 0),
	PRIMARY KEY (org_id, category_id),
	UNIQUE (org_id, name)
);

CREATE TABLE products (
	org_id      text          NOT NULL,
	product_id  bigint        GENERATED ALWAYS AS IDENTITY,
	category_id bigint        NOT NULL,
	name        text          NOT NULL CHECK (length(trim(name)) > 0),
	-- Today's price. What a customer actually paid is kept on each order line.
	list_price  numeric(10,2) NOT NULL CHECK (list_price >= 0),
	PRIMARY KEY (org_id, product_id),
	UNIQUE (org_id, name),
	FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE orders (
	org_id      text   NOT NULL,
	order_id    bigint GENERATED ALWAYS AS IDENTITY,
	order_no    text   NOT NULL,
	customer_id bigint NOT NULL,
	order_date  date   NOT NULL,
	PRIMARY KEY (org_id, order_id),
	UNIQUE (org_id, order_no),
	FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE order_items (
	org_id     text          NOT NULL,
	order_id   bigint        NOT NULL,
	product_id bigint        NOT NULL,
	quantity   integer       NOT NULL CHECK (quantity > 0),
	-- A copy of the price on the day of the sale, kept on purpose: when the list price
	-- changes, last month's revenue must not change with it.
	unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
	PRIMARY KEY (org_id, order_id, product_id),
	FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id) ON DELETE CASCADE,
	FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

-- Postgres indexes primary keys and UNIQUE columns itself, but not foreign keys.
-- These make joins and "orders by date" fast.
CREATE INDEX products_category ON products (org_id, category_id);
CREATE INDEX orders_customer ON orders (org_id, customer_id);
CREATE INDEX orders_date ON orders (org_id, order_date);
CREATE INDEX order_items_product ON order_items (org_id, product_id);

-- Load the demo company's data from the 2NF tables.

-- A customer's current city is the one on their latest order.
INSERT INTO customers (org_id, name, email, city)
SELECT DISTINCT ON (org_id, customer_email) org_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf
ORDER BY org_id, customer_email, order_date DESC, order_no DESC;

INSERT INTO categories (org_id, name)
SELECT DISTINCT org_id, category FROM staging.products_2nf;

-- A product's list price is the price of its latest sale.
INSERT INTO products (org_id, category_id, name, list_price)
SELECT p.org_id, c.category_id, p.product_name, latest.unit_price
FROM staging.products_2nf AS p
JOIN categories AS c ON c.org_id = p.org_id AND c.name = p.category
JOIN LATERAL (
	SELECT l.unit_price
	FROM staging.order_lines_2nf AS l
	JOIN staging.orders_2nf AS o ON o.org_id = l.org_id AND o.order_no = l.order_no
	WHERE l.org_id = p.org_id AND l.product_name = p.product_name
	ORDER BY o.order_date DESC, o.order_no DESC
	LIMIT 1
) AS latest ON true;

-- Two new products that have never been sold. The spreadsheet had nowhere to put them,
-- because each of its rows is a sale (its insert anomaly). Here they are just products.
INSERT INTO products (org_id, category_id, name, list_price)
SELECT 'demo', c.category_id, v.name, v.price
FROM (VALUES ('Green Tea 30 bags', 'Beverages', 420.00), ('White Chickpeas 1kg', 'Pulses & Sugar', 390.00)) AS v(name, category, price)
JOIN categories AS c ON c.org_id = 'demo' AND c.name = v.category;

INSERT INTO orders (org_id, order_no, customer_id, order_date)
SELECT o.org_id, o.order_no, c.customer_id, o.order_date
FROM staging.orders_2nf AS o
JOIN customers AS c ON c.org_id = o.org_id AND c.email = o.customer_email;

INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT l.org_id, o.order_id, p.product_id, l.quantity, l.unit_price
FROM staging.order_lines_2nf AS l
JOIN orders AS o ON o.org_id = l.org_id AND o.order_no = l.order_no
JOIN products AS p ON p.org_id = l.org_id AND p.name = l.product_name;
