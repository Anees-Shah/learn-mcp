# Step 01: Hello world server

**Stockroom wants:** proof that its customers can reach your server from Claude and ChatGPT.

**What gets built:** a small server with two tools, `greet` and `get_time`, live on the internet.

**Claude does:** sets up the project, writes the tools, tests them locally, shows the server keeps no memory between requests, and deploys it after you approve.

**You do**
- Create a Cloudflare account and approve the sign-in in your browser.
- Add the server's address as a connector in Claude and in ChatGPT.
- Ask each one to greet you, and take the screenshots.

**Done when:** both apps call `greet` on your live server.

**Watch out for:** finding out late that your ChatGPT plan can't add a custom server. Check that first.

**New idea:** an MCP server is a set of tools an AI app can call over the internet.
