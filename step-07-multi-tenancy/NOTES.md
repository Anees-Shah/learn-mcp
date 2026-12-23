# Step 07 notes: many companies, one server

Live server: https://learn-mcp-step-07.anees-mcp-apps.workers.dev/mcp

*Technical facts drafted by Claude.*

The decision, the attack tests and the known limits are in [TENANCY.md](TENANCY.md).

## What changed from Step 06

- **One tenant module** (`src/tenant.ts`) works out the company, person, role and tier once per request.
- **A tenant router** (`forTenant` in `src/db.ts`) sends most companies to the shared database and an enterprise company to its own. Tools don't know which.
- **Six new tools:** `get_order`, `list_my_companies`, `get_company_settings`, `update_company_settings`, `invite_member` and `remove_member`. The last three are for admins.
- **An invitations page** at `/invitations`, for people whose email has been confirmed.
- **Fewer failed calls:** a database connection that fails to open is tried once more. Nothing has been sent at that point, so nothing can be saved twice.

## Commands

- `npm run neon:migrate:dev` and `npm run neon:migrate`: apply migrations to every tenant database, on the `dev` or `step-07` branch.
- `npm run hyperdrive:create`: gives each role a random password and creates one Hyperdrive config per database, without showing a password.
- `npm run company:enterprise -- <email>`: gives that person's company its own database. Do this before adding sales.
- `npm run neon:seed`: gives every company the demo data, in the database it uses.
- `npm run person:confirm -- <email>`: confirms a person's email so that they can accept invitations.

## Which database did a company's query reach?

Cloudflare dashboard → **Workers & Pages → learn-mcp-step-07 → Observability**. Each tool call logs `org`, `tool` and `database`: `HYPERDRIVE` is the shared database, and `HYPERDRIVE_ENTERPRISE_1` is the dedicated one. **Storage & databases → Hyperdrive** also shows each config's own query count.
