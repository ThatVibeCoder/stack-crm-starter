# Stack CRM
**Going online isn't ready yet. Use this on your own computer, with made-up people.** If the owner asks to publish it or add
real clients, say so and stop: no SETUP.md steps past step 1, no `practice:` or `real:` commands, no Cloudflare sign-in.
Tell them too: this is an early version, the first full release will be a fresh copy, and what they put in this one won't move over by itself.

A small team's leads and clients. The owner is new to code: use plain words and make the
technical choices yourself. Explain any that cost money or are hard to undo.

## Start here
- BUSINESS.md says whose app this is. Not filled in? Offer to do it, after what they asked for.
- If BUSINESS.md names someone who merges, or someone else is changing the app too, read docs/working-together.md first.
- Before a change bigger than a color or a word, read docs/how-its-built.md, docs/changing-the-app.md and NOTES.md
  (what this owner decided, and what's next).

## Where things are
- `src/` is the server, `public/` is the screens, `tests/` are the checks. No build step.
- `src/data.js` is the only file that reads or saves data. It fills in the account from the login.
  Every save goes through its `write()`, which takes the lock first.
- A stage has a kind: open, won or lost. Code asks about the kind, never the name.
- `src/db.js` is the connection to Postgres (one setting, `DATABASE_URL`). `src/login.js` is the login. Each is the only one.
- `npm start` runs it here with made-up people. The first time in a new folder, it also installs what the app and the tests need. `npm test` runs all the tests.
- `npm run crm` lists the commands for monthly tasks, for this computer's made-up people. `npm start` has to be running.
- Colors: most are at the top of `public/styles.css`, and the menu's at the top of its part. Look further down for leftovers,
  and check the words are still easy to read.
- Going online: SETUP.md, not ready yet.
- Three copies, three databases: this computer, practice (online, made-up people) and real.

## Words the owner uses
- "Save": commit to main, and push if there is a GitHub repo. It never changes the live app.
  No git here? Say so, and offer to set it up.
  Is `origin` still ThatVibeCoder/stack-crm-starter? That's the template, not the owner's repo: commit here, don't push or
  pull, and offer to put it in their own private repo. (Fixing the template itself? Push a branch and open a pull request.)
- "Put it live": not ready yet, so say so. Later, this runs the go-live skill.
- "Undo that": ask if they mean the app or the client data. Undo the app with a new commit.
  Rolling back the database undoes everyone's work since then: say what is lost, wait for a yes.

## Git is your job
- Work on main, one change at a time. Get the latest first. Never ask the owner about branches.
- Never rewrite history or force push.

## Must never happen
- Data shown to someone not signed in, or any way around `src/login.js`.
- An account id, role or email taken from the browser. New tables get `account_id`, and
  `client_id` if a client might see that data one day. `STAFF_ONLY` in `src/fields.js` never reaches one.
- You running anything on the real copy, or asking for its database address. `real:*` commands,
  `practice:deploy` and `practice:new-address` refuse to run inside Claude Code or Codex. Give the owner the command, for their own Terminal window, and wait. Never work around that.
- Signing this computer in to Cloudflare (`wrangler login`), or using its `cf` tool. Publishing signs itself in and out.
- Opening `client-board-backups` in the owner's home folder, or a downloaded full copy. They have real clients in them.
- Real people in tests, GitHub or a chat, except the team's first names in BUSINESS.md. Passwords, card numbers or keys in any file.
- A login change, database change, new package or new cost without the owner's yes.
- Clients signing in here. That is a separate project.

## Before you say it's done
- Add a test for what you changed, run `npm test`, and try it on screen, at phone size too.
- Database changes are a new numbered file in `migrations/`, yours from 9001, in plain Postgres that any company runs. They add. They
  never remove, rename or alter. A new table gets ENABLE ROW LEVEL SECURITY. Copy the example in docs/changing-the-app.md, and list
  the change and the table in `src/own-changes.js`. Your names start with `own_`. Anything else is refused, and the message says what to write.
- Have someone who didn't make the change check it: the `checker` agent in Claude Code. In Codex, a new session told
  "Read .claude/agents/checker.md and do what it says". A color or a word only needs the tests and a look.
- Say what changed, what you didn't check, and whether it is saved, on practice or live.
