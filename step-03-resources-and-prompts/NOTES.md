# Step 03 notes: Resources and prompts

Live server: https://learn-mcp-step-03.anees-mcp-apps.workers.dev/mcp

## What this step builds

*Technical facts drafted by Claude.*

The same notes can now be reached in three ways:

| Feature | Type | Who picks it | Why |
| --- | --- | --- | --- |
| `list_notes`, `get_note` | Tools | The model | It looks notes up while answering |
| `create_note`, `delete_note` | Tools | The model | They change data, which a resource can't do |
| `note://{id}` | Resource | The user or the app | Attaches one note to a chat |
| `summarize_notes` | Prompt | The user | Starts a task the user chose from a menu |

Nothing should move. `list_notes` and `get_note` overlap with the resource on purpose, because some apps show only tools.

The bootcamp calls the prompt's filter `tag`. Here it takes one of the note categories.

## Why prompts are rarely used, and how skills differ

A person has to find a prompt in the app's menu, and not every app shows one. A skill served over MCP (step 10) is loaded by the model when the task needs it, so it doesn't depend on that menu.

## Seeing a live update

A client hears about a new or deleted note only while it holds a `subscriptions/listen` stream open. The message also reaches only streams on the same running copy of the Worker. That is fine here, because a client that misses it sees the change the next time it lists the notes.

Start `npm run dev`, then use two Git Bash windows. The first one listens:

```bash
curl -N http://localhost:5173/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: subscriptions/listen' -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
```

The second one saves a note, and `notifications/resources/list_changed` appears in the first:

```bash
curl http://localhost:5173/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: create_note' -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Hello","body":"Test"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
```

## Good to know

- Commands: `npm install`, `npm run dev`, `npm run typecheck`, `npm test -- --run`, `npm run deploy`.
- There is no sign-in yet, so use made-up notes only. Step 04 adds it.
