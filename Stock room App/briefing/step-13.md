# Step 13: Long jobs with approval

**Stockroom wants:** year-end reports that survive a crash and wait for a manager's approval.

**What gets built:** a `generate_sales_report` job with `start_sales_report`, `get_report_status` and `approve_report`, using Cloudflare Workflows.

**Claude does:** builds the job in steps that can each be retried, and tests demoting the approver before publishing.

**You do**
- Start a report, follow it, and approve it as a manager.
- Make room on your free plans around this step (see [MY-STEPS.md](MY-STEPS.md)).

**Done when:** an approved report is published, and a demoted approver's isn't.

**Watch out for:** on the free plan, a job's saved state lasts three days.

**New idea:** a workflow remembers which steps are finished, so it can continue after a failure.
