# Step 06: Production data tools

**Stockroom wants:** staff to page through thousands of orders and add new ones, without ever seeing another customer's rows.

**What gets built:** `list_orders`, `get_sales_summary` and `create_order`, a pooled database connection (Hyperdrive), and row-level security on every business table.

**Claude does:** builds the tools and a low-permission database role, then plants bugs on purpose to prove the tests catch them.

**You do**
- Create the `step-06` Neon branch if Claude can't.
- Run the Hyperdrive command yourself, because it contains a password.
- Read the security rules until you can explain them.

**Done when:** the security tests pass and caught each planted bug.

**Watch out for:** the server must never connect as the database owner. It uses the low-permission role, which can't bypass the security rules.

**New idea:** row-level security makes the database refuse other companies' rows even if the code has a bug.
