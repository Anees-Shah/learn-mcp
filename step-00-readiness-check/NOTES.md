# Step 00 notes: Are You Ready? Readiness Check

Route: Semester edition / On my own / FDE Hackathon   (keep one)
Hours: in class ___ · at home ___ · total ___

## Tool versions (checked by Claude, 20 December 2026)

| Tool | Version | Result |
| --- | --- | --- |
| Node.js | 26.13.1 | Newer than the required 24.22.1. The bootcamp is written for Node 24 LTS, so use that if a step misbehaves |
| npm | 11.20.0 | OK |
| Git | 2.51.2 | OK |
| Cloudflare CLI (`npx cf`) | 1.2.0 | OK |
| Python (for the two bootcamp skills) | 3.14 | Works as `py`. Typing `python` opens the Microsoft Store shortcut instead |
| GitHub Desktop | 3.7.2 | Installed |

## Bootcamp skill self-tests on this PC

Neither self-test passes on this Windows PC. Claude traced the failures to the scripts, not to my setup:

| Skill | Result | Cause | What we do |
| --- | --- | --- | --- |
| work-checker | 35 of 38 passed | Two failures are a text-encoding problem; the third is that the script can't start `npm` on Windows | Run it with `py -X utf8`, and run the typecheck and tests directly |
| practice-questions | Stopped with an error | Windows folder separators make newly generated mocks (Mock C onwards) save in the wrong folder | Use it for step questions, Mock A and Mock B; don't generate new mocks on this PC |

## The seven checks (I fill this in)

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | | |
| 2. The terminal | | |
| 3. Reading TypeScript | | |
| 4. HTTP, JSON and APIs | | |
| 5. SQL basics | | |
| 6. Keeping secrets safe | | |
| 7. Working with Claude in a Claude project | | |

## Reflection (my own words)

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
