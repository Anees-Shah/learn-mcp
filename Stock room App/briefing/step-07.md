# Step 07: Many companies, one server

**Stockroom wants:** small distributors on a shared plan, and one large retailer with its own database.

**What gets built:** one place that works out the company, user and role for each request; a router for shared and dedicated databases; company settings; inviting and removing members; a cross-company attack test suite; and `TENANCY.md`.

**Claude does:** builds the routing and tests many ways of reaching another company's data.

**You do**
- Choose the isolation approach and record why in `TENANCY.md`.
- Create a second Neon database for the enterprise customer.
- Test with two users in different companies.

**Done when:** every cross-company attempt fails, for both kinds of customer.

**Watch out for:** every later step depends on this one. Don't rush it.

**New idea:** a tenant is one customer company sharing your app with others.
