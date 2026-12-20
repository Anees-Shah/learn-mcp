# Step 15: Events 🎥

**Stockroom wants:** managers to hear about a new order or a target reached without asking.

**What gets built:** two events, `order.created` and `sales.threshold_reached`, sent through a queue, plus `list_recent_events` as the fallback.

**Claude does:** builds the events and subscriptions, and keeps personal data to a minimum.

**You do**
- Create an order and check the event appears.
- Record what each app supports today.
- Record **defence 4**.

**Done when:** events arrive where supported, the fallback works, and none cross companies.

**Watch out for:** in November 2026 Claude didn't support events yet, so expect to use the fallback.

**New idea:** with events the server speaks first, instead of waiting to be asked.
