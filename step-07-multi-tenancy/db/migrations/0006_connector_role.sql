-- 0006: the role the server signs in as. The owner role runs migrations; this one can only
-- read and write business rows. It is made here, not in the Neon console, because a role made
-- in the console joins neon_superuser and gets BYPASSRLS, which skips every policy.
-- It has no password yet: scripts/connector.ts sets a random one.

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_connector') THEN
		CREATE ROLE stockroom_connector LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
	END IF;
END
$$;

GRANT USAGE ON SCHEMA public, staging TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO stockroom_connector;
-- compare_designs reads the old spreadsheet. Nothing may change it.
GRANT SELECT ON staging.flat_sales TO stockroom_connector;

-- Functions can be run by everyone unless we say otherwise, now and in later migrations.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public, staging FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
