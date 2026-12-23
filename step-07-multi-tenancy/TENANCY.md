# How companies are kept apart

Stockroom serves many companies from one server. This records how their data is kept apart, why, and how we know it works.

## The three ways

| | Shared tables with row-level security | A schema per company | A database per company |
| --- | --- | --- | --- |
| **Isolation** | By the database's own policy on every row. One missing policy would expose everyone, so tests check each table | By name. A wrong `search_path` reads another company's tables | Strongest. A query can't reach another database |
| **Cost** | Lowest: one database, one connection pool | Low, but thousands of tables slow the database's own housekeeping | Highest: storage, a connection pool and a Hyperdrive config each |
| **Migrations** | Once | Once per company. They drift if one fails | Once per database. A script must reach all of them |
| **Noisy neighbours** | One company's heavy query slows the rest. Limits are needed | The same | Separate connections. Still shared compute if on one Neon branch; separate with a Neon project each |
| **Backups** | One company can't be restored alone without extra work | Possible with a schema dump | A company can be restored alone when it has its own Neon project |
| **Compliance** | Hard to promise a region or a deletion date for one company | The same | Region, keys and deletion can be set per company with its own Neon project |

## Decision

- **Most companies: shared tables with row-level security.** Our customers are small distributors. One database keeps cost and migrations flat as they grow in number.
- **Enterprise companies: their own database**, with its own Hyperdrive config, database role and password. The same row-level security applies there too, so a wrong route still shows nothing.
- **Not a schema per company.** It has most of the work of separate databases with little more isolation than shared tables.

The enterprise database is a second database on the same Neon branch, because this is a free-plan build. It separates the data and the password, but it shares compute, region and backups with the shared tier. **A real enterprise client gets its own Neon project.** Only its address in `scripts/databases.ts` and its Hyperdrive config would change.

The separation of passwords works one way. The shared role can't connect to the enterprise database. The enterprise role takes its table rights from the shared role, so it could connect to the shared database, where row-level security still limits it to its own company.

## How a request finds its data

1. The company and person come from the verified token. No tool takes either as input.
2. `src/tenant.ts` reads the person's membership and role, and the company's tier, from the sign-in database. It does this once on every request, so a removal or demotion works on the next call.
3. `forTenant` in `src/db.ts` is the tenant router: the one place that chooses a database. It sets the company for one transaction. If a company's database is missing, it stops, and never falls back to the shared one.
4. Tools get the result. They don't know the tier.

## Every place that touches company data

| Place | How it gets the company |
| --- | --- |
| Sales, order and settings tools | `forTenant(tenant, ...)`, plus `org_id = $1` in every query |
| Member and invitation tools | Every query names `tenant.orgId`, and the admin role is checked first |
| `list_my_companies` | Reads by the person's ID: it shows only companies they belong to |
| Settings cache (Workers KV) | `tenantKey(tenant, "settings")`, which gives `org:<orgId>:settings` |
| Logs | Each tool call logs the company, database binding and request ID, never the question or answer |
| Resources and prompts | None in this server |
| Later steps | `tenantObjectName` for Durable Objects; `TenantEnvelope` for queues, Workflows, tasks and events |

## Known limits

- **No email is sent.** Anyone can sign up with any address, so an address proves nothing until it is confirmed. An invitation can be seen and accepted only by a signed-in person whose email is confirmed. For now an operator confirms it by hand with `npm run person:confirm -- <email>`, after checking that the address is really theirs. A real launch needs a confirmation email.
- **Settings can be about a minute old.** They are cached in Workers KV, and a change can take up to a minute to reach every location. Neon holds the real values. Nothing that decides access is cached.
- **A tier change doesn't move data.** `npm run company:enterprise` refuses a company that already has sales in the shared database.
- **A currency change relabels amounts.** It doesn't convert them.

## Proof

`npm test` runs everything against a real Neon branch, with a company on the shared tier and one on a dedicated database. Results on 2026-12-23: **all 109 tests passed**.

| Attack | Result | Test |
| --- | --- | --- |
| Guess another company's order number | "Not found", in the same words as a number that never existed | `tenancy/cross-tenant` |
| Read through all 8 reading tools, both ways | Nothing of the other company | `tenancy/cross-tenant` |
| Name another company or person in the arguments | Ignored | `tenancy/cross-tenant` |
| Guess a resource address or prompt | Error: there are none | `tenancy/cross-tenant` |
| Collide on a cache name | Names stay different | `tenancy/cross-tenant`, `tenancy/names` |
| Run a query with no `WHERE`, or on the wrong database | Only the caller's rows, or none | `tenancy/cross-tenant` |
| Take away a company's database | Stops. No fallback | `tenancy/cross-tenant` |
| Connect to a company one doesn't belong to | Refused | `tenancy/membership` |
| Use a valid token after removal | 403 on the next call | `tenancy/membership` |
| Use admin tools after a demotion | 403 message on the next call, nothing changed | `tenancy/membership` |
| Accept someone else's, an expired or an unconfirmed invitation | Refused | `tenancy/membership` |
| Read, change, delete or plant rows in all 7 business tables, on both databases | Refused, or no rows | `tenancy/shared`, `tenancy/enterprise` |

Three planted bugs (a loose policy, a query outside `forTenant`, a missing company filter) are each caught, which shows that these tests can fail.
