# Capstone brief: ProspectDesk (working name)

*Draft, 20 December 2026. Lines marked **[assumption]** must be tested in the client interview.*

**In one sentence:** ProspectDesk helps a small web or marketing agency find local businesses that need its service, see the evidence for each match, and prepare a message that a person approves, all inside Claude or ChatGPT.

## Client and problem

- **Client:** an agency of 2 to 10 people selling websites, SEO or booking systems to local businesses. Each agency is one tenant.
- **Problem [assumption]:** staff spend hours searching maps and websites by hand, can't say why a business is a good fit, and lose track of who was contacted or opted out.
- **Why not Apollo or Explee?** They centre on decision makers and outreach at volume. ProspectDesk covers local businesses, shows a source for every claim, and never sends anything itself.

## First version

**One city, one business type:** dental clinics in Lahore **[assumption: choose with the client]**.

| In scope | Out of scope |
| --- | --- |
| Agency profile: service and ideal client | Automatic or bulk email sending |
| Import, search and rank businesses | Databases of named people |
| Evidence for each match, with source and date | Scanning websites from the cloud |
| Drafts, human approval, CSV export | Reading replies, booking meetings |
| Pipeline status and do-not-contact list | Live CRM connections |

**Roles:** *staff* search, save and draft. *Managers* also import, approve, export and manage the do-not-contact list.

## How it meets the Core requirements

| Core requirement | In ProspectDesk |
| --- | --- |
| Remote server, good tools | `search_prospects`, `get_prospect`, `save_prospect`, `get_draft_facts`, `save_draft`, `approve_draft`, `set_status`, `add_do_not_contact`, `export_approved` |
| Sign-in, many companies | Better Auth and D1; the agency comes from the verified token, never from tool input |
| Tenant isolation | `org_id` on every business row, forced row-level security, cross-tenant tests |
| Business data (3NF, Neon) | Agency profiles, businesses, contact points, evidence, prospects, drafts, approvals, do-not-contact entries |
| Screens in the chat | Ranked list, business card with evidence, draft review, pipeline dashboard |
| Security | Website text treated as untrusted data; confirmation before export; do-not-contact checked again at export |
| Proven and observable | Tests, 25 evaluation prompts, logs, and `VERIFICATION.md` at all four levels |
| Production | Staging, production, CI/CD and rollback |
| A price | Monthly price per agency, set after the interview from its value and running cost |

## Extras, and what I leave out

| Extra | Need | Why simpler isn't enough | Cost |
| --- | --- | --- | --- |
| **Search by meaning** (pgvector) | "Clinics that focus on cosmetic work" | Category filters miss what the website text says | Free allowance at this size |
| **Background import** (Queues) | Load thousands of rows from a CSV and report bad ones | One tool call would hit the free plan's limits | Free allowance at this size |

**Left out, because the client has no need yet:**

- **Resources and prompts:** tools cover every task.
- **SSO and a dedicated database:** small agencies don't ask for them.
- **KV cache:** Neon is fast enough at this size.
- **Skills:** one short workflow fits in the tool descriptions.
- **Durable Objects:** drafts are business records, so they live in Neon.
- **Workflows, Tasks and Events:** no long waits, long reports or alerts.
- **Self-serve billing and a directory listing:** invoice the first clients by hand.

## Data and free-plan limits

- **Source:** Overture Maps places, prepared on my PC with my LeadGen project and imported as CSV. Keep the Overture and Foursquare credits and licences. Leave out OpenStreetMap data, because of its share-alike licence.
- **Size:** start under 5,000 businesses per agency. The Neon free plan holds 1 GB per project.
- **AI cost:** the user's own Claude or ChatGPT writes the drafts. The server only supplies stored facts.
- **Privacy:** prefer general business addresses, record where each fact came from, and check the outreach rules of each target country.

## Acceptance tests (proposed; rewrite in the client's words)

1. I ask for dental clinics without online booking, and every result shows the evidence, its source and its date.
2. When the evidence is missing, the app says "not known" instead of guessing.
3. A draft uses only facts stored for that business.
4. Nothing is exported without a manager's approval, and a do-not-contact business is never exported.
5. A second agency can't see my prospects, drafts or lists, even if it has an ID from mine.

## Before building

- [ ] Finish steps 1 to 20
- [ ] Interview one real agency for 30 minutes: how they find clients, what they'd pay, which city and business type
- [ ] Hand-check 50 businesses: is the website right, and is the evidence correct?
- [ ] Update this brief, then use it for the design prompt in step 21 and for `CLIENT.md`

**Go or change:** if the agency wouldn't use the list, or fewer than 45 of the 50 checks are right, change the city, the business type or the idea before building.
