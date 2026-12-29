# Client Board
Our team's leads and clients. The owner is new to code: use plain words and make the
technical choices yourself. Explain any that cost money or are hard to undo.

## Where things are
- `src/` is the server, `public/` is the screens, `tests/` are the checks. No build step.
- `src/data.js` is the only file that reads or saves data. It fills in the account from the login.
  Every save goes through its `write()`, which takes the lock first.
- A stage has a kind: open, won or lost. Code asks about the kind, never the name, because owners rename stages.
- `src/db.js` is the connection to Postgres (one setting, `DATABASE_URL`). `src/login.js` is the login. Each is the only one.
- `npm start` runs it here with made-up people. `npm test` checks everything.
- Decisions and next steps: NOTES.md. Read it first, keep it short. Going online: SETUP.md.
- Three copies, three databases: this computer, practice (online, made-up people) and real.

## Words the owner uses
- "Save": commit to main, and push if there is a GitHub repo. It never changes the live app.
  No git here? Say so, and offer to set it up.
- "Put it live": run the go-live skill.
- "Undo that": ask if they mean the app or the client data. Undo the app with a new commit.
  Rolling back the database undoes everyone's work since then: say what is lost, wait for a yes.

## Git is your job
- Work on main, one change at a time. Get the latest first. Never ask the owner about branches.
- Never rewrite history or force push.

## Must never happen
- Data shown to someone not signed in, or any way around `src/login.js`.
- An account id, role or email taken from the browser. New tables get `account_id`, and
  `client_id` if a client might see that data one day. `STAFF_ONLY` in `src/fields.js` never reaches one.
- You running anything on the real copy, or asking for its database address. `real:*` commands, and
  `practice:deploy` and `practice:new-address`, refuse to run inside Claude Code or Codex. Give the owner the command, for their own Terminal window, and wait. Never work around that.
- Signing this computer in to Cloudflare (`wrangler login`), or using its `cf` tool. Publishing signs itself in and out.
- Opening `client-board-backups` in the owner's home folder, or a downloaded full copy. They have real clients in them.
- Real people in tests, GitHub or a chat. Passwords, card numbers or keys in any file.
- A login change, database change, new package or new cost without the owner's yes.
- Clients signing in here. That is a separate project.

## Before you say it's done
- Add a test for what you changed, run `npm test`, and try it on screen, on a phone size too.
- Database changes are a new numbered file in `migrations/`, also listed in `src/own-changes.js`. Yours start at 9001, and your own table and
  field names start with `own_`. The template's start at 0001 and are listed in `src/changes.js`. Use plain Postgres that any company runs. They add. They
  never remove, rename or alter, because the app from before the change has to keep working on it.
  The scripts allow only what adds and comes back exactly from a full copy: a new table, a plain index, a new column. Before you write one, copy the
  example in `docs/changing-the-app.md`. Anything else is refused, and the message says what to write instead. Read each change yourself too. A new table gets ENABLE ROW LEVEL SECURITY, and yours goes in `OWN_TABLES` in `src/own-changes.js` too.
- Say what changed, what you didn't check, and whether it is saved, on practice or live.
