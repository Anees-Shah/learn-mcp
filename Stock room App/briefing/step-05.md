# Step 05: A proper sales database

**Stockroom wants:** answers such as "who bought the most last month?" from a messy sales spreadsheet.

**What gets built:** a Neon Postgres database with customers, categories, products, orders and order items. Three read-only tools sit on top: `describe_schema`, `answer_business_question` and `compare_designs`.

**Claude does:** writes the database scripts, sample data, tools and tests.

**You do**
- Create a Neon account, a project, a `step-05` branch and a development branch.
- Save the connection string in a git-ignored file, never in the chat.
- Explain the table design in your notes, with its diagram.

**Done when:** the scripts run on a fresh branch and both apps answer a sales question.

**Watch out for:** every business row must carry its company ID from the start.

**New idea:** storing each fact once prevents contradictions. That is what "normal forms" are about.
