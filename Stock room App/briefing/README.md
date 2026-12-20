# Briefings: the whole build at a glance

One page per step. Each says what gets built, what Claude does, what you do, and when the step is done. These are summaries: the bootcamp's own step `README.md` is always the authority.

## Phases

| Phase | Steps | You end up with | Bootcamp's time estimate |
| --- | --- | --- | --- |
| 0. Get ready | [00](step-00.md) | Tools, accounts and your fork | About 1 hour if you pass every check |
| 1. A signed-in server | [01](step-01.md) · [02](step-02.md) · [03](step-03.md) · [04](step-04.md) 🎥 | A live server with sign-in, companies and roles | 18 to 22 hours |
| 2. Business data | [05](step-05.md) · [06](step-06.md) · [07](step-07.md) · [08](step-08.md) 🎥 | Sales data kept apart per company, and document search | 28 to 36 hours |
| 3. Screens and know-how | [09](step-09.md) · [10](step-10.md) 🎥 | Tables, charts and forms in the chat, plus skills | 10 to 12 hours |
| 4. State and long work | [11](step-11.md) · [12](step-12.md) · [13](step-13.md) · [14](step-14.md) · [15](step-15.md) 🎥 | Drafts, imports, reports, tasks and events | 18 to 24 hours |
| 5. Production | [16](step-16.md) · [17](step-17.md) · [18](step-18.md) 🎥 | A secured, tested server with safe releases | 16 to 20 hours |
| 6. A product | [19](step-19.md) · [20](step-20.md) | A sales dashboard and paid plans | 35 to 50 hours, including step 21 |
| Later | [21](step-21.md) 🎥 | Your own capstone, ProspectDesk | Included above |
| Optional | [22](step-22.md) · [23](step-23.md) · [24](step-24.md) | Exam preparation | 28 to 34 hours |

🎥 = you record a project defence video. The step can't pass without it.

## How we work on every step

| Claude does | You do |
| --- | --- |
| Reads the step and proposes a plan | Approve or change the plan |
| Copies the previous step and writes the code | Read the changes and ask about anything unclear |
| Runs the checks, tests and Cloudflare commands | Approve each deploy, and sign in to websites yourself |
| Explains one tool from start to finish | Be able to explain it back |
| Drafts technical facts for `NOTES.md` | Write your own decisions and reflection |
| Never commits, pushes or tags | Commit, tag and push in GitHub Desktop |

## Every step from 01 to 20 ends the same way

1. The typecheck and tests pass.
2. The server is live on your Cloudflare account, and `NOTES.md` starts with its `/mcp` address.
3. You test it in Claude **and** ChatGPT, and save `claude.png` and `chatgpt.png` in the step folder. Crop out anything private.
4. You write three reflection lines in your own words.
5. You commit, tag it `step-NN-done` and push. Never move or delete a pushed tag: a fix gets a new one, such as `step-NN-done-v2`.

Keep each live server running until its step is graded.

## Rules that never change

- **Secrets never go in the chat or in git.** You paste them into your own terminal when asked.
- **No pull requests** to the bootcamp's repository.
- **Free plans only.** Claude asks before anything that could cost money.
- **One company can never see another's data.** A leak fails the step automatically.
