-- 0007: row-level security. The database itself now hides other companies' rows, even if a
-- query forgets its org_id filter.
--
-- The company comes from app.tenant_id, which the server sets for one transaction only.
-- With no company set, current_setting returns NULL (or ''), nothing matches, and the query
-- sees no rows. FORCE applies the policy to the tables' owner as well.

DO $$
DECLARE
	target text;
BEGIN
	FOREACH target IN ARRAY ARRAY[
		'public.customers', 'public.categories', 'public.products', 'public.orders', 'public.order_items',
		'staging.flat_sales', 'staging.sales_1nf', 'staging.orders_2nf', 'staging.products_2nf', 'staging.order_lines_2nf'
	] LOOP
		-- '' is what app.tenant_id becomes after a transaction ends, so no row may belong to it.
		EXECUTE format('ALTER TABLE %s ADD CHECK (org_id <> '''')', target);
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
		EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
		-- USING decides which rows can be seen or changed; WITH CHECK, which rows can be written.
		-- No role is named, so the policy covers every role.
		EXECUTE format(
			'CREATE POLICY one_company ON %s
				USING (org_id = current_setting(''app.tenant_id'', true))
				WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
			target
		);
		-- Policies don't apply to TRUNCATE, so nobody gets to use it, the owner included.
		EXECUTE format('REVOKE TRUNCATE ON %s FROM PUBLIC, stockroom_connector, CURRENT_USER', target);
	END LOOP;
END
$$;

-- list_orders reads the newest orders first, one page at a time.
DROP INDEX orders_date;
CREATE INDEX orders_newest ON orders (org_id, order_date DESC, order_id DESC);
