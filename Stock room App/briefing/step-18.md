# Step 18: Going live 🎥

**Stockroom wants:** a safe way to release to paying customers, and to undo a bad release.

**What gets built:** separate staging and production versions, automatic testing before each deploy, `plan.md`, `REVIEW.md`, and a release checklist with rollback steps.

**Claude does:** sets up both versions and the release process, and reruns the checks on staging.

**You do**
- Approve the production plan before anything changes.
- Store the deploy keys in GitHub yourself.
- Test production in both apps.
- Record **defence 5**.

**Done when:** staging passes every test, production works in both apps, and you can explain the rollback.

**Watch out for:** the step describes a custom domain, which usually costs money. The first learner to finish used Cloudflare's free address instead. If you do the same, say so in your notes.

**New idea:** staging is a full rehearsal copy that customers never see.
