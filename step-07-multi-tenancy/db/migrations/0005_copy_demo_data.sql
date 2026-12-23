-- 0005: copy the demo company's data into a real company, so a signed-in account has
-- something to ask about. Used by scripts/seed-companies.ts and by the tests; the MCP server
-- never calls it. It copies nothing into a company that already has data, so running it
-- twice is safe. The new rows get their own IDs and are matched up by email, name and
-- order number, never by the demo company's IDs.

CREATE FUNCTION copy_demo_data(target text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
	copied integer;
BEGIN
	IF target IS NULL OR target = '' OR target = 'demo' THEN
		RAISE EXCEPTION 'copy_demo_data needs a real company ID';
	END IF;
	IF EXISTS (SELECT 1 FROM customers WHERE org_id = target)
		OR EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = target) THEN
		RETURN 0;
	END IF;

	INSERT INTO staging.flat_sales
		(org_id, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
	SELECT target, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity
	FROM staging.flat_sales WHERE org_id = 'demo' ORDER BY row_id;

	INSERT INTO customers (org_id, name, email, city)
	SELECT target, name, email, city FROM customers WHERE org_id = 'demo' ORDER BY customer_id;

	INSERT INTO categories (org_id, name)
	SELECT target, name FROM categories WHERE org_id = 'demo' ORDER BY category_id;

	INSERT INTO products (org_id, category_id, name, list_price)
	SELECT target, tc.category_id, p.name, p.list_price
	FROM products AS p
	JOIN categories AS dc ON dc.org_id = 'demo' AND dc.category_id = p.category_id
	JOIN categories AS tc ON tc.org_id = target AND tc.name = dc.name
	WHERE p.org_id = 'demo' ORDER BY p.product_id;

	INSERT INTO orders (org_id, order_no, customer_id, order_date)
	SELECT target, o.order_no, tcu.customer_id, o.order_date
	FROM orders AS o
	JOIN customers AS dcu ON dcu.org_id = 'demo' AND dcu.customer_id = o.customer_id
	JOIN customers AS tcu ON tcu.org_id = target AND tcu.email = dcu.email
	WHERE o.org_id = 'demo' ORDER BY o.order_id;

	INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
	SELECT target, tor.order_id, tp.product_id, i.quantity, i.unit_price
	FROM order_items AS i
	JOIN orders AS dor ON dor.org_id = 'demo' AND dor.order_id = i.order_id
	JOIN orders AS tor ON tor.org_id = target AND tor.order_no = dor.order_no
	JOIN products AS dp ON dp.org_id = 'demo' AND dp.product_id = i.product_id
	JOIN products AS tp ON tp.org_id = target AND tp.name = dp.name
	WHERE i.org_id = 'demo';

	SELECT count(*) INTO copied FROM orders WHERE org_id = target;
	RETURN copied;
END;
$$;
