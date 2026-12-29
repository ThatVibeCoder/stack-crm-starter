---
name: go-live
description: Publishes the app safely. Use when the owner says "put it live", "publish it" or "go live". Practice copy only for now, with made-up people.
---
# Put it live

**The practice copy only, for now.** Never been online? Do SETUP.md steps 2 to 7 instead, with made-up people. To publish a change to a
practice copy that's already online, do steps 1 to 4 below, then step 7. Steps 5 and 6 are for real clients: not ready yet, so stop and say so.

Stop at the first step that fails, and say so in plain words. Never skip a step to save time.

1. **Save.** Commit everything on main. `git status` must be clean.
   If there's no git, the publish keeps a copy in `backups/app-<date>`.
2. **Check.** Have the `checker` agent look at the change. Fix what it finds and ask a fresh one again. Go on only with PASS.
3. **Practice copy.** If there is a new file in `migrations/`, show it to the owner, say what it does, and get a yes.
   Then `npm run practice:db`. It needs the practice database's address: have the owner run it, or use it if it's already in
   `PRACTICE_DATABASE_URL`. Never write an address in a file or a chat.
   **The owner runs `npm run practice:deploy`, not you**, in their own Terminal window: practice and real share one Cloudflare account.
4. **Look at it.** Ask the owner to open the practice address, sign in, and try the change.
5. **Real copy. The owner runs this, not you.** In their own Terminal window, not inside Claude Code or Codex: the commands refuse to run there.
   Say what will change, then give them:
   - only if there is a database change: `npm run real:db` (it checks practice has it already, saves a backup first, and asks for both databases' addresses). Always before the publish, never after
   - `npm run real:deploy`
   Each one asks them to type a yes. If it stops because of another Cloudflare sign-in, the owner runs the command it shows. Never you.
6. **Signed-out check.** The last line must say a signed-out visitor is sent to the login page. Then have the owner open the
   address in a private window: it must ask them to sign in.
7. **Write it down.** Add one dated line to NOTES.md: what went live, and the commit.

**If the new version is broken:** go back to the last good version with a new commit, then publish practice again with steps 2 to 4. The database
does not go back with it. If client data is wrong or was seen by someone it shouldn't be: stop using the app, write down
the time, export what is there, and only then restore. No quick fixes on the real copy.
