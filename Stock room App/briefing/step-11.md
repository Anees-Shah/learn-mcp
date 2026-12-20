# Step 11: Draft orders and limits

**Stockroom wants:** orders built over several messages, and protection from a user who floods the system.

**What gets built:** `add_to_draft`, `view_draft`, `clear_draft` and `submit_draft`, plus an exact per-user limit, using Cloudflare Durable Objects. Untouched drafts are cleared after a day.

**Claude does:** builds the drafts, the limit and the automatic clean-up.

**You do**
- Build an order over several messages, then submit it.
- Trigger the limit and check the message is helpful.

**Done when:** both apps show a submitted draft and the limit message.

**Watch out for:** finished orders belong in Neon. Durable Objects hold only small, temporary state.

**New idea:** the server forgets everything between requests, so state needs a proper home.
