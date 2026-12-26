-- 0012: copy_demo_data also copies each product's description and its embedding, so a new company
-- can search its products at once. The rest is as in 0008.

CREATE OR REPLACE FUNCTION copy_demo_data(target text) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
	flat jsonb;
	people jsonb;
	kinds jsonb;
	goods jsonb;
	sales jsonb;
	lines jsonb;
	copied integer;
BEGIN
	IF target IS NULL OR target = '' OR target = 'demo' THEN
		RAISE EXCEPTION 'copy_demo_data needs a real company ID';
	END IF;

	PERFORM set_config('app.tenant_id', target, true);
	IF EXISTS (SELECT 1 FROM customers WHERE org_id = target)
		OR EXISTS (SELECT 1 FROM staging.flat_sales WHERE org_id = target) THEN
		RETURN 0;
	END IF;

	PERFORM set_config('app.tenant_id', 'demo', true);
	SELECT jsonb_agg(to_jsonb(f) ORDER BY f.row_id) INTO flat FROM staging.flat_sales AS f WHERE f.org_id = 'demo';
	SELECT jsonb_agg(to_jsonb(c) ORDER BY c.customer_id) INTO people FROM customers AS c WHERE c.org_id = 'demo';
	SELECT jsonb_agg(to_jsonb(c) ORDER BY c.category_id) INTO kinds FROM categories AS c WHERE c.org_id = 'demo';
	SELECT jsonb_agg(jsonb_build_object('name', p.name, 'category', c.name, 'list_price', p.list_price,
		'description', p.description, 'embedding', p.description_embedding::text) ORDER BY p.product_id)
		INTO goods FROM products AS p JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
		WHERE p.org_id = 'demo';
	SELECT jsonb_agg(jsonb_build_object('order_no', o.order_no, 'email', c.email, 'order_date', o.order_date) ORDER BY o.order_id)
		INTO sales FROM orders AS o JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
		WHERE o.org_id = 'demo';
	SELECT jsonb_agg(jsonb_build_object('order_no', o.order_no, 'product', p.name, 'quantity', i.quantity, 'unit_price', i.unit_price))
		INTO lines FROM order_items AS i
		JOIN orders AS o ON o.org_id = i.org_id AND o.order_id = i.order_id
		JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		WHERE i.org_id = 'demo';

	PERFORM set_config('app.tenant_id', target, true);
	INSERT INTO staging.flat_sales
		(org_id, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
	SELECT target, r.order_no, r.order_date, r.customer_name, r.customer_email, r.customer_city, r.product_name, r.category, r.unit_price, r.quantity
	FROM jsonb_to_recordset(flat) AS r(order_no text, order_date date, customer_name text, customer_email text,
		customer_city text, product_name text, category text, unit_price text, quantity text);

	INSERT INTO customers (org_id, name, email, city)
	SELECT target, r.name, r.email, r.city FROM jsonb_to_recordset(people) AS r(name text, email text, city text);

	INSERT INTO categories (org_id, name)
	SELECT target, r.name FROM jsonb_to_recordset(kinds) AS r(name text);

	INSERT INTO products (org_id, category_id, name, list_price, description, description_embedding)
	SELECT target, c.category_id, r.name, r.list_price, r.description, r.embedding::vector
	FROM jsonb_to_recordset(goods) AS r(name text, category text, list_price numeric, description text, embedding text)
	JOIN categories AS c ON c.org_id = target AND c.name = r.category;

	INSERT INTO orders (org_id, order_no, customer_id, order_date)
	SELECT target, r.order_no, c.customer_id, r.order_date
	FROM jsonb_to_recordset(sales) AS r(order_no text, email text, order_date date)
	JOIN customers AS c ON c.org_id = target AND c.email = r.email;

	INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
	SELECT target, o.order_id, p.product_id, r.quantity, r.unit_price
	FROM jsonb_to_recordset(lines) AS r(order_no text, product text, quantity integer, unit_price numeric)
	JOIN orders AS o ON o.org_id = target AND o.order_no = r.order_no
	JOIN products AS p ON p.org_id = target AND p.name = r.product;

	SELECT count(*) INTO copied FROM orders WHERE org_id = target;
	RETURN copied;
END;
$$;
