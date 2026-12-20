# Step 16: Security hardening

**Stockroom wants:** proof of safety for a large retailer's security team.

**What gets built:** `SECURITY.md` with each risk, its fix and the test that proves it. Destructive actions now ask the user to confirm.

**Claude does:** tests wrong sign-in tokens, hidden instructions in customer data, oversized input, leaked secrets and changed confirmations.

**You do**
- Read the risk list and challenge it: what is missing?
- Try a refused request yourself.

**Done when:** every listed risk has a passing test.

**Watch out for:** text from customers can contain instructions aimed at the AI. Treat it as data only.

**New idea:** prompt injection means hiding commands in ordinary text to trick an AI.
