# Stack CRM
**Made-up people only, on this computer and on the practice copy.** Real clients go in the real copy and nowhere else, after
START-HERE.md steps 2 to 5 are done and every row in SETUP.md step 7 passes. The owner types the `real:` commands, never you.
Tell them: this is an early version, and newer versions don't add themselves to their copy.

A small team's leads and clients. The owner is new to code: use plain words and make the
technical choices yourself. Explain any that cost money or are hard to undo.

## Start here
- Setting this up for the first time, or the owner says "next step"? START-HERE.md has the steps, in order.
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
- `npm run crm` lists the commands for monthly tasks and the task list, for this computer's made-up people. `npm start` has to be running.
- "Work through the open tasks" means the Task list: `npm run crm -- tasks`, take one that is NEW, do it, then finish it with what you did. Stuck, or it needs a decision?
  Hand it to a named person with one clear question, and take the next. Never take one a person has. A task isn't the owner's yes for anything below that needs one.
- Colors: most are at the top of `public/styles.css`, and the menu's at the top of its part. Look further down for leftovers,
  and check the words are still easy to read. Changing how a screen looks: docs/how-it-looks.md.
- Going online: SETUP.md, practice first.
- The owner works from their company folder too? docs/your-company-folder.md makes that folder follow these steps. Offer it once.
- Content starts by hand. See docs/content.md and `npm run crm -- drafts`. Agents can file local drafts for Review only. Never connect, request a key, turn on, approve, publish or retry an unclear send.
- Agent teams reads the vault's departments folder. Automations reads the CRM's `automations/index.json`. See docs/your-company-folder.md. Run `npm run teams` to refresh `public/agent-teams.json`. Git ignores the list and publishing leaves it out by default. Putting it online is the owner's choice, never yours.
- For every scheduled job you make, list it in the CRM and add both execution reports, start and finish, as shown in docs/your-company-folder.md. Check which copy the job can reach first.
- Three copies, three databases: this computer, practice (online, made-up people) and real.

## Words the owner uses
- "Save": finish the steps in "How every change gets made", then push if there is a GitHub repo. It never changes the live app.
  No git here? Say so, and offer to set it up.
  Is `origin` still ThatVibeCoder/stack-crm-starter? That's the template, not the owner's repo: commit here, don't push or
  pull, and offer to put it in their own private repo. (Fixing the template itself? Push a branch and open a pull request.)
- "Put it live" or "publish it": practice first, always. The real copy only once START-HERE.md step 6 has begun. First time, SETUP.md steps 2 to 7. After that, the go-live skill.
- "Undo that": ask if they mean the app or the client data. Undo the app with a new commit.
  Rolling back the database undoes everyone's work since then: say what is lost, wait for a yes.

## How every change gets made
Do this by yourself, every time, without being asked. The owner never has to know its name or think about branches.

```
  build it on its own branch -> npm test -> a fresh agent checks it -> join main -> npm test again -> tell the owner
            ^                                       |
            +--------------- FIX -------------------+
```

1. **Say what done looks like** in one or two lines, before you build. A big ask gets split into small pieces under "Next" in NOTES.md.
   That's your task list: add your own, tick them off, and do one at a time.
2. **Build one piece on its own branch:** from the newest main, `git switch -c short-name`. Add a test, run `npm test`, try it on screen, commit.
3. **The checking line.** Someone who didn't build it checks that exact commit: the `checker` agent in Claude Code. In Codex, a new
   session told "Read .claude/agents/checker.md and do what it says, for commit" and the commit's id. FIX goes back to step 2, and the new commit gets a
   new check. After three FIXes, stop and tell the owner what was tried and what you'd do instead.
4. **The merging line.** The owner asking for the change is the yes to merge it, except for what needs its own yes below. Only a commit with a PASS joins main, one at a time: `git switch main`, then `git merge --no-ff short-name`. If main moved since the
   check, bring main into the branch and check again first. Then run `npm test` on main. If it broke, undo it with `git revert -m 1 <the merge's id>`.
5. **Tell the owner** what changed, who checked it, what wasn't checked, and whether it's saved, on practice or live.

A color or a word needs only the tests and a look. Several agents or people at once: docs/working-together.md.
Never rewrite history or force push.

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
- Stopping programs by name, like `pkill`. The owner may have the app open. Stop only what you started, by its process id.

## Before you say it's done
- Add a test for what you changed, run `npm test`, and try it on screen, at phone size too.
- Database changes are a new numbered file in `migrations/`, yours from 9001, in plain Postgres that any company runs. They add. They
  never remove, rename or alter. A new table gets ENABLE ROW LEVEL SECURITY. Copy the example in docs/changing-the-app.md, and list
  the change and the table in `src/own-changes.js`. Your names start with `own_`. Anything else is refused, and the message says what to write.
- It went through every step of "How every change gets made".
