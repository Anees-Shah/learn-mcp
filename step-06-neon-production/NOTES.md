# Step 06 notes: Neon in production

Live server: https://learn-mcp-step-06.anees-mcp-apps.workers.dev/mcp

*Technical facts drafted by Claude.*

## What changed from Step 05

- **Three new tools:** `list_orders` (filters, and pages read with a cursor), `get_sales_summary` (by month, product or customer) and `create_order` (saved in one transaction, at the product's own list price).
- **Hyperdrive** sits between the Worker and Neon and keeps database connections open for reuse. The Worker holds no connection string.
- **Two roles:** the owner runs migrations. The server signs in as `stockroom_connector`, which can read and write business rows but can't change tables, truncate them or skip a policy.
- **Row-level security** is forced on every table with an `org_id`, so the database itself hides other companies' rows.

## How one company's data stays private

1. The company comes from the verified token.
2. `forTenant` (`src/db.ts`) opens a transaction and sets `app.tenant_id` for that transaction only. Hyperdrive gives the same connection to many requests, so a setting that lasted longer could reach another company's request.
3. Every query also filters on `org_id = $1`, and `companyQuery` refuses one that doesn't.
4. The policy checks rows being read (`USING`) and rows being written (`WITH CHECK`). With no company set, nothing matches.

**Query caching is off** in Hyperdrive. The cache compares the SQL and its values, and doesn't know about `app.tenant_id`, so it could give one company an answer saved for another.

Other gaps closed: a missing customer and another company's customer get the same answer, the role can run no functions and read no views, and logs hold only an error's name and code, because Postgres puts row values in its messages.

## Which check catches which bug

| Planted bug | Data matrix | Query check |
| --- | --- | --- |
| A policy with `WITH CHECK (true)` | **Catches it:** company A can write a row for company B | Doesn't look at policies |
| A query outside `forTenant` | **Catches it:** the query finds nothing | Not its job |
| A query with no `org_id` filter | Misses it: the policy still hides B's rows | **Catches it:** run as the owner, whom Neon lets past the policies, the query shows B's rows |

The matrix (`test/matrix.test.ts`) acts as one company against every table and tool. The planted bugs are permanent tests, and the changed policy is always rolled back.

## Tests

The tests run in the Workers runtime against the Neon `dev` branch, signed in as the limited role. Each run empties that branch first.

## Commands

- `npm run neon:migrate:dev` and `npm run neon:migrate`: apply migrations to `dev` or `step-06`.
- `npm run hyperdrive:create`: run once, in your own terminal. It gives the role a random password and creates the Hyperdrive config, without showing the password.
- `npm run connector:dev`, then `npm run dev`: run the server on your PC with the `dev` branch.
- `npm run neon:seed`: give every signed-up company the demo data.
- To see requests going through Hyperdrive: Cloudflare dashboard → **Storage & databases → Hyperdrive → learn-mcp-step-06 → Metrics**.
