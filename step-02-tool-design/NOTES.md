# Step 02 notes: Tool design

Live server: https://learn-mcp-step-02.anees-mcp-apps.workers.dev/mcp

## What this step builds

*Technical facts drafted by Claude.*

Four notes tools, stored in Workers KV:

| Tool | What it does | Hint |
| --- | --- | --- |
| `list_notes` | Lists notes, newest first, up to 50 at a time | Read only |
| `get_note` | Reads one note | Read only |
| `create_note` | Saves a new note | Changes data, destroys nothing |
| `delete_note` | Permanently deletes one note | Destructive |

- `src/server.ts` defines the tools, and `src/notes.ts` stores the notes.
- `comparison/comparison.md` compares a bad tool with a good one.
- Commands: `npm install`, `npm run dev`, `npm run typecheck`, `npm test -- --run`, `npm run deploy`.

## Good to know

- **Why KV:** Cloudflare can run many copies of a Worker and stop any of them, so notes kept in memory could vanish.
- **Short delay:** a new or deleted note can take up to a minute to show everywhere.
- **No sign-in yet:** anyone with the address can read, add and delete notes, so use made-up notes only. Step 04 adds sign-in.
