-- 0011: search by meaning. Each policy rule is one passage with its embedding: 1,024 numbers from
-- the bge-m3 model, close together when two texts mean similar things.
CREATE EXTENSION IF NOT EXISTS vector;

-- Migration 0006 stopped new functions being open to every role. The server's role needs the
-- extension's own functions, because comparing two vectors calls one.
DO $$
DECLARE f regprocedure;
BEGIN
	FOR f IN
		SELECT p.oid::regprocedure FROM pg_proc AS p
		JOIN pg_depend AS d ON d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
		JOIN pg_extension AS e ON e.oid = d.refobjid AND e.extname = 'vector'
		WHERE NOT has_function_privilege('stockroom_connector', p.oid, 'EXECUTE')
	LOOP
		EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO stockroom_connector', f);
	END LOOP;
END
$$;

CREATE TABLE policy_documents (
	org_id      text        NOT NULL CHECK (org_id <> ''),
	document_id bigint      GENERATED ALWAYS AS IDENTITY,
	name        text        NOT NULL CHECK (length(trim(name)) > 0),
	updated_at  timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, document_id)
);
-- "Returns" and "returns" are the same document.
CREATE UNIQUE INDEX one_policy_per_name ON policy_documents (org_id, lower(name));

CREATE TABLE policy_passages (
	org_id      text         NOT NULL CHECK (org_id <> ''),
	document_id bigint       NOT NULL,
	line        integer      NOT NULL CHECK (line > 0),
	content     text         NOT NULL CHECK (length(trim(content)) > 0),
	embedding   vector(1024) NOT NULL,
	PRIMARY KEY (org_id, document_id, line),
	FOREIGN KEY (org_id, document_id) REFERENCES policy_documents (org_id, document_id) ON DELETE CASCADE
);
-- Finds near neighbours fast in a large table. At a few hundred rows Postgres ignores it, because
-- reading one company's rows is quicker and exact. NOTES.md shows the evidence.
CREATE INDEX policy_passages_nearest ON policy_passages USING hnsw (embedding vector_cosine_ops);

ALTER TABLE products ADD COLUMN description text, ADD COLUMN description_embedding vector(1024);

DO $$
DECLARE target text;
BEGIN
	FOREACH target IN ARRAY ARRAY['policy_documents', 'policy_passages'] LOOP
		EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
		EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
		EXECUTE format('CREATE POLICY one_company ON %I
			USING (org_id = current_setting(''app.tenant_id'', true))
			WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', target);
		EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stockroom_connector', target);
		EXECUTE format('REVOKE TRUNCATE ON %I FROM CURRENT_USER', target);
	END LOOP;
END
$$;

-- One plain sentence for each sample product, in every company that has it.
UPDATE products AS p SET description = d.description
FROM (VALUES
	('Banaspati Ghee 1kg', 'Solid vegetable fat for frying parathas and making traditional sweets.'),
	('Basmati Rice 5kg', 'Long-grain aromatic rice that stays fluffy, for biryani and pulao.'),
	('Bath Soap x6', 'A pack of six bars for washing hands and body.'),
	('Black Tea 950g', 'Strong loose leaf for making milky chai at home or in a tea stall.'),
	('Canola Oil 3L', 'Light oil low in saturated fat, for people who want healthier everyday cooking.'),
	('Chakki Atta 10kg', 'Stone-ground whole wheat flour for making roti and chapati.'),
	('Cooking Oil 5L', 'A large can of everyday oil for frying and family meals.'),
	('Detergent Powder 1kg', 'Powder for washing clothes by hand or in a machine.'),
	('Dishwash Bar x12', 'Twelve bars that cut grease on plates, pots and pans.'),
	('Green Tea 30 bags', 'Light tea in bags with no milk needed, often chosen after meals or for weight loss.'),
	('Mango Juice 1L x12', 'A carton of twelve sweet fruit drinks, popular with children and at parties.'),
	('Mineral Water 1.5L x6', 'Six bottles of clean drinking water for offices, travel and guests.'),
	('Red Lentils 1kg', 'Quick-cooking masoor for daal, a cheap source of protein.'),
	('Sella Rice 10kg', 'Parboiled rice whose grains don''t break, for cooking in large pots at weddings and restaurants.'),
	('Sugar 5kg', 'White sweetener for tea, desserts and baking.'),
	('White Chickpeas 1kg', 'Dried kabuli chana for chaat, curries and salads.')
) AS d(name, description)
WHERE p.name = d.name;
