# Step 20: Billing and listing

**Stockroom wants:** paid plans, usage limits that protect its costs, and new customers finding the app.

**What gets built:** three plans, Stripe test payments, a monthly limit per company, `get_my_plan`, and `DISTRIBUTION.md` with the directory listing material.

**Claude does:** builds billing and attacks it: wrong company, repeated messages, many calls at once, and cancellations.

**You do**
- Create a Stripe account and stay in test mode.
- Paste the test keys into your own terminal.
- Decide the plans and prices.

**Done when:** a test upgrade works and no attack gets past the limits.

**Watch out for:** never switch to live payments. You don't have to submit the listing.

**New idea:** payment happens on Stripe's page, never inside the chat.
