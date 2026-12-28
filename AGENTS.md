# Stack CRM
A small team's leads and clients. The owner is new to code: use plain words and make the
technical choices yourself. Explain any that cost money or are hard to undo.

## Start here
- BUSINESS.md says whose app this is. Not filled in, or the owner asks what's next? `npm run check` names the next
  setup step, and the `setup` skill walks them through it. If they asked for something small, do that first.
- If BUSINESS.md names someone who merges, or someone else is changing the app too, read docs/working-together.md first.
- Before a change bigger than a color or a word, read docs/how-its-built.md, docs/changing-the-app.md and NOTES.md
  (what this owner decided).

## Where things are
- `src/` is the server, `public/` is the screens, `tests/` are the checks. No build step.
- `src/data.js` is the only file that reads or saves data, `src/db.js` the only connection, `src/login.js` the only login.
- `npm start` runs it here with made-up people. `npm test` checks everything. Going online: SETUP.md.
- Three copies, three databases: this computer, practice (online, made-up people) and real.

## Words the owner uses
- "Save": commit to main, and push if there is a GitHub repo. It never changes the live app.
  No git here? Say so, and offer to set it up.
- "Put it live": the `go-live` skill.
- "Undo that": ask if they mean the app or the client data. Undo the app with a new commit.
  Rolling back the database undoes everyone's work since then: say what is lost, wait for a yes.

## Git is your job
- Work on main, one change at a time. Get the latest first. Never ask the owner about branches.
- Never rewrite history or force push.

## Must never happen
- Data shown to someone not signed in, or any way around `src/login.js`.
- An account id, role or email taken from the browser. New tables get `account_id`, and
  `client_id` if a client might see that data one day. `STAFF_ONLY` in `src/fields.js` never reaches one.
- You running anything on the real copy, or asking for a database address. The `real:` commands and anything that publishes
  refuse to run inside Claude Code or Codex. Give the owner the command, for their own Terminal window, and wait. Never work around that.
- Signing this computer in to Cloudflare, or using its `cf` tool. Publishing signs itself in and out.
- Opening `stack-crm-backups` in the owner's home folder, or a downloaded full copy. They have real clients in them.
- Real people in tests, GitHub or a chat, except the team's first names in BUSINESS.md. Passwords, card numbers or keys in any file.
- A login change, database change, new package or new cost without the owner's yes.
- Clients signing in here. That is a separate project.

## Before you say it's done
- Add a test for what you changed, run `npm test`, and try it on screen, on a phone size too.
- Have someone who didn't make the change check it: the `checker` agent in Claude Code. In Codex, a new session told
  "Read .claude/agents/checker.md and do what it says". A color or a word only needs the tests and a look.
- Say what changed, what you didn't check, and whether it is saved, on practice or live.
