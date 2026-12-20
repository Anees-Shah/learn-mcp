# Step 04 notes: Authentication with Better Auth

Live server: https://learn-mcp-step-04.anees-mcp-apps.workers.dev/mcp

Defence video: (add the link here)

## What this step builds

*Technical facts drafted by Claude.*

The notes server now needs a sign-in. Each person gets their own company as its admin, and sees only their own notes.

| File | What it does |
| --- | --- |
| `src/index.ts` | Checks the token, looks up the person's role, then runs the tools |
| `src/auth.ts` | Better Auth's settings |
| `src/companies.ts` | Companies, members and roles |
| `src/pages.ts`, `src/html.ts` | The sign-in, company and approval pages |
| `src/client-metadata.ts` | Safely fetches Claude's and ChatGPT's published documents |
| `migrations/` | The sign-in tables for D1 |

## How a request is checked

1. Claude calls `/mcp` without a token and gets a 401 that says where to sign in.
2. The person signs in, chooses a company if they have several, and approves the app.
3. Claude gets a token that names the person and the company, works only at this address and lasts 10 minutes.
4. On every call, the server checks the token, then reads the person's **current** role from the database. Someone who was removed gets a 403 on their next call, and can't renew their token.
5. Notes are stored under `org:<company>:user:<person>:note:<id>`. Both IDs come from the token, and no tool accepts them as input.

## Better Auth settings and why

| Setting | Why |
| --- | --- |
| `mcp()` | Makes this server the sign-in server for Claude and ChatGPT |
| `cimd()` | Lets an app identify itself with a document it publishes. Claude and ChatGPT both do this |
| Dynamic registration on | A fallback for older apps. Anyone can register, so the approval page shows where the answer is sent |
| `jwt()`, with `/token` off | Signs our tokens. Its own session tokens use the same key, so they are never handed out |
| `organization()` | Companies, members and roles. People can't create or change companies through the web yet |
| `postLogin` | Asks which company to use, and ties the approval to it |
| `customAccessTokenClaims` | Puts the company in the token, after checking the person still belongs to it |
| `rateLimit` in the database | Slows password guessing across every copy of the Worker |

## Security review

- **Tokens:** changed, missing and wrong tokens get a 401. Tests cover this.
- **Return addresses:** a code goes only to an address the app registered.
- **Published documents:** fetched only from `claude.ai`, `claude.com` and `chatgpt.com`, over https. Redirects (301, 302, 303, 307, 308) are refused, and 304 is allowed.
- **Secrets:** `BETTER_AUTH_SECRET` is stored in Cloudflare, not in the code. The server refuses to run without it.
- **Other websites:** no cross-site access to `/mcp`, and forms sent from another site are refused.
- **Changed from Step 03:** the live "notes changed" message is gone, because it would have told every company whenever anyone saved a note.

## Known limits

- Emails aren't confirmed, and there is no password reset. Use made-up accounts only.
- A Worker can't fully check which computer an address leads to. That is why the list of allowed apps is short.

## Commands

- `npm install`, `npm run typecheck`, `npm test -- --run`
- To run it on your PC: copy `.dev.vars.example` to `.dev.vars` and add a random secret, run `npm run db:local`, then `npm run dev`.
- `npm run db:remote` updates the online tables, and `npm run deploy` publishes.
