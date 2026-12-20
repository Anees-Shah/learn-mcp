# Step 17: Testing and monitoring

**Stockroom wants:** weekly changes that don't quietly break a customer's work.

**What gets built:** a full test suite, 30 test prompts, logs and traces, automatic checks on every push, and the documents `ARCHITECTURE.md`, `OBSERVABILITY.md` and `VERIFICATION.md`.

**Claude does:** writes the tests and checks, and drives a browser as a test user.

**You do**
- Work out the correct business answers yourself, without the server's code.
- Choose which browser tool to use.
- Run the 30 prompts by hand in both apps if you don't want to pay for the Claude API.

**Done when:** checks pass on GitHub and all four levels of verification are recorded.

**Watch out for:** a long step with a lot of your own work. Leave time for it.

**New idea:** tests prove the code works; evals check that the AI uses it correctly.
