# Step 04: Sign-in and companies 🎥

**Stockroom wants:** each customer's staff to sign in and see only their own notes, with extra rights for admins.

**What gets built:** sign-in with Better Auth, a Cloudflare D1 database for accounts, companies with `member` and `admin` roles, and an admin-only `list_company_members` tool.

**Claude does:** builds sign-in in small stages, scopes every note to its company and user, and runs a security review.

**You do**
- Paste the sign-in secret into your own terminal when asked.
- Create two test users and check that neither sees the other's notes.
- Record **defence 1**.

**Done when:** you can sign in from both apps and see only your own notes.

**Watch out for:** this is the hardest step of the first phase. Company sign-in (SSO) is optional, so skip it at first.

**New idea:** the company comes from the verified sign-in, never from what the user or AI types.
