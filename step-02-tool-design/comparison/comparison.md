# A bad tool and a good one

`bad-tool.ts` holds `do_note`, a deliberately bad version of `create_note` from `src/server.ts`.

| | `do_note` (bad) | `create_note` (good) | Why it matters |
| --- | --- | --- | --- |
| Name | Doesn't say which action | Says the action and the thing | Some clients search tool names for the user's words |
| Description | None | When to use it, and what it can't do | The model uses it to choose between tools |
| Input | One `data` field of any type | Title, body and category, with limits | The model knows what to send, and bad calls fail early |
| Output | Raw JSON as text | A short sentence plus structured data | The model gets the new note's ID without guessing |
| Hints | None | Marked as a change that destroys nothing | The app can decide when to ask the user first |
| Errors | `Error 500` | Says what was wrong and what to do next | The model can correct its call |

These are design reasons, not measurements. Step 17 measures how often the model picks the right tool.
