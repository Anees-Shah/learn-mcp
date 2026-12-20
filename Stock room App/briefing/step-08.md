# Step 08: Search by meaning 🎥

**Stockroom wants:** answers from each customer's own policies, with the source cited, and an honest "not covered" otherwise.

**What gets built:** `search_sales_policy`, `find_products` and an admin-only `add_policy_document`, using pgvector in Neon and Cloudflare's free AI allowance. Twelve test questions measure the quality.

**Claude does:** prepares the documents, builds the search, and sets up tests that don't spend the free allowance.

**You do**
- Check the expected answers to the twelve questions.
- Choose how close a match must be before the app answers.
- Record **defence 2**.

**Done when:** both apps show one cited answer and one honest refusal.

**Watch out for:** re-indexing too often in one day can use up the free allowance.

**New idea:** an embedding turns text into numbers, so similar meanings sit close together.
