# Step 01 notes: Hello World: A Minimal Remote MCP Server on Cloudflare

Live server: https://learn-mcp-step-01.anees-mcp-apps.workers.dev/mcp
Route: Semester edition / On my own / FDE Hackathon   (keep one)
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

*Technical facts drafted by Claude. Check them, then add your own explanation.*

A small MCP server with two read-only tools:

- `greet` takes a name and returns a greeting.
- `get_time` takes an optional time zone, such as `Asia/Karachi`, and returns the current time.

| File | What it does |
| --- | --- |
| `src/index.ts` | Receives each web request and passes it to the MCP handler at `/mcp` |
| `src/server.ts` | Builds the MCP server and defines the two tools |
| `test/server.test.ts` | Seven tests, including 20 callers at the same moment |
| `cloudflare.config.ts` | The Worker's name, date and logging settings |
| `vite.config.ts`, `vitest.config.ts`, `tsconfig.json` | Build, test and type-check settings |

Run these inside `step-01-hello-world/`:

- `npm install` installs the packages.
- `npm run dev` starts the server on your PC at `http://localhost:5173/mcp`.
- `npm run typecheck` checks the types.
- `npm test -- --run` runs the tests once.
- `npm run deploy` publishes it to Cloudflare.

## Checked on 20 December 2026

- The typecheck passes, and so do all 7 tests.
- MCP Inspector 2.20.0 listed both tools and called them on the local server. An unknown time zone returned a message saying how to fix it.
- Deployed to Cloudflare. On the live address, the Inspector listed and called both tools, and 20 calls at the same moment each got the right name back.
- Still to check: Claude and ChatGPT.

## Why each request gets its own server

The handler is created once, but it builds a new `McpServer` for every request. If one server were shared, people calling at the same moment could get mixed up or fail. The test with 20 simultaneous callers checks that each gets their own name back.

## My decisions

<!-- In your own words: what you chose, changed or refused, and why. -->

## Practice

Practice:

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
