-- 0009: each company's own settings, one row per company, under the same policy as its sales.
CREATE TABLE company_settings (
	org_id            text          PRIMARY KEY CHECK (org_id <> ''),
	currency          text          NOT NULL CHECK (currency IN ('PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR')),
	fiscal_year_start integer       NOT NULL CHECK (fiscal_year_start BETWEEN 1 AND 12),
	sales_threshold   numeric(12,2) NOT NULL CHECK (sales_threshold >= 0),
	updated_at        timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY one_company ON company_settings
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON company_settings TO stockroom_connector;
REVOKE TRUNCATE ON company_settings FROM CURRENT_USER;
