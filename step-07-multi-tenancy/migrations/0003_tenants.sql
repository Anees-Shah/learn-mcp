-- Which database each company's sales data is in. It sits beside the companies themselves,
-- because it must be read before the server knows which Neon database to open.
-- A company with no row is on the shared tier.
CREATE TABLE tenants (
	org_id   TEXT NOT NULL PRIMARY KEY REFERENCES organization (id) ON DELETE CASCADE,
	tier     TEXT NOT NULL CHECK (tier IN ('shared', 'enterprise')),
	database TEXT NOT NULL,
	CHECK ((tier = 'shared' AND database = 'HYPERDRIVE') OR (tier = 'enterprise' AND database LIKE 'HYPERDRIVE#_%' ESCAPE '#'))
);

-- A dedicated database belongs to one company only.
CREATE UNIQUE INDEX one_company_per_dedicated_database ON tenants (database) WHERE tier = 'enterprise';
