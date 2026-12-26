# Step 08 notes: search by meaning

Live server: https://learn-mcp-step-08.anees-mcp-apps.workers.dev/mcp

*Technical facts drafted by Claude.*

Defence video: *(add the link here)*

## What changed from Step 07

- **`search_sales_policy`** finds the company's own rules by meaning. It returns up to three, each with its document and line, or abstains.
- **`find_products`** finds products from a description of the need.
- **`add_policy_document`** (admins only) splits a document into one passage per rule, embeds them and replaces the earlier version in one transaction.
- **Orders and summaries now give their currency.** In Step 07, Claude had to say it was missing.

## How it works

Each rule is stored with 1,024 numbers from the `bge-m3` model on Workers AI. The question goes through the same model, and Postgres returns the rules whose numbers are closest. The search runs inside `forTenant`, so it only ever ranks the signed-in company's rows, on the shared database or a dedicated one.

## Measured quality

Twelve policy questions (`evals/retrieval.json`), with the real model:

| | Real model | Test embedder (CI) |
| --- | --- | --- |
| Right rule in the top three | **10 of 10** (all ranked first) | 7 of 10 |
| Off-topic question refused | **2 of 2** | 2 of 2 |
| Right product found | 4 of 4 | 3 of 4 |
| Unsuitable product need refused | 2 of 2 | 2 of 2 |

- **Thresholds:** 0.50 for policies and 0.55 for products. The weakest right policy answer scored 0.546, and the strongest off-topic one 0.438. At 0.50, "a laptop for the office" matched mineral water (0.536), so products need the higher value. The margin there is small.
- **What a threshold can't do:** "What commission does a salesperson earn?" is not covered, but scores 0.582 because it sounds like the discount rule. So the tool also tells the model to check that a rule really answers the question, and to say so if none does.
- **Languages:** a question in Urdu script scored 0.660. One in Roman Urdu scored 0.464, below the threshold, so the tool asks the model to write those in English or Urdu script.
- **Search by words:** on three exact product names, both kinds of search put the right one first. Words added nothing, so there is no hybrid search.
- The set is small, and the thresholds were tuned on it, so real use may score lower.

**CI** (`.github/workflows/step-08.yml`) runs the tests and this question set on every change, and fails if a number drops. The test embedder matches shared words, not meaning. It needs no network, and it catches broken plumbing, not a worse model.

## Index, storage and cost

`npm run eval:index` shows what Postgres does:

| Table | Plan |
| --- | --- |
| 2 companies with 12 rules each (our size) | Reads every row. Exact, and faster |
| 1 company with 1,000 rules | Uses the HNSW index |

An HNSW index ranks every company's rows before the policy hides the others, so a search could come back short. `hnsw.iterative_scan` makes Postgres keep looking.

For 1,000 passages: about 14 MB in Neon (6 MB of rows and 8 MB of index), and about 30 neurons to embed, measured from one real call. The free plan gives 10,000 neurons a day.

## Commands

- `npm run embed -- <email>=standard <email>=strict`: embeds the products, and loads sample policies for those companies. It uses the Cloudflare CLI's sign-in, so there is no API token to keep.
- `npm run eval:retrieval`: measures the real model. Add `-- --test` for the CI version.
