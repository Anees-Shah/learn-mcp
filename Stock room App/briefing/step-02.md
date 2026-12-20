# Step 02: Designing good tools

**Stockroom wants:** account notes for sales reps, with tools the AI picks correctly every time.

**What gets built:** `list_notes`, `get_note`, `create_note` and `delete_note`, stored in Cloudflare Workers KV. You also compare a badly designed version with a good one.

**Claude does:** builds the tools with clear names, strict inputs, useful errors and safety labels.

**You do**
- Read every tool description and improve the wording yourself.
- Try realistic requests in both apps and note any wrong choice.

**Done when:** both apps choose the right notes tool.

**Watch out for:** vague descriptions. The AI reads them to decide what to call.

**New idea:** a tool's name and description are instructions for the AI, not just labels.
