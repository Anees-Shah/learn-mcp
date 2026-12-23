-- 0010: the role for dedicated databases. Each kind of database has its own password, so the
-- shared tier's password can't open an enterprise company's database.
-- It takes its table rights from stockroom_connector, so later migrations grant them once.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_enterprise') THEN
		CREATE ROLE stockroom_enterprise LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT;
	END IF;
	GRANT stockroom_connector TO stockroom_enterprise;

	-- By default every role may connect to every database.
	EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database());
	IF current_database() LIKE 'enterprise%' THEN
		EXECUTE format('GRANT CONNECT ON DATABASE %I TO stockroom_enterprise', current_database());
	ELSE
		EXECUTE format('GRANT CONNECT ON DATABASE %I TO stockroom_connector', current_database());
	END IF;
END
$$;
