# Step 12: Background imports

**Stockroom wants:** to load years of orders from a CSV file while the chat keeps working.

**What gets built:** `bulk_import_orders` and `get_import_status`, using Cloudflare Queues, with retries and a report of bad rows.

**Claude does:** splits the file into batches, makes retries safe, and tests removing a user in the middle of an import.

**You do**
- Import a sample file that contains some bad rows.
- Check that the totals and the reported errors are right.

**Done when:** good rows load once, bad rows are explained, and a removed user's remaining batches are refused.

**Watch out for:** the same message can arrive twice, so a repeat must never create a duplicate order.

**New idea:** a queue holds work to be done later, outside the chat.
