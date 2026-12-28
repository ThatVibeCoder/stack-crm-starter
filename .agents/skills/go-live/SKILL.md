---
name: go-live
description: Publishes the app safely. Use when the owner says "put it live", "publish it" or "go live". Practice copy first, then the owner publishes the real one.
---
# Put it live

Stop at the first step that fails, and say so in plain words. Never skip a step to save time.

1. **Save.** Commit everything on main. `git status` must be clean. If BUSINESS.md names someone who merges, don't commit here:
   everything has to be merged already (docs/working-together.md).
   If there's no git, the publish keeps a copy in `backups/app-<date>`.
2. **Check.** Have the `checker` agent look at the change. In Codex, use a new session told "Read .claude/agents/checker.md and do what it says". Fix what it finds and ask a fresh one again. Go on only with PASS.
   After three that fail, stop and tell the owner what every try got wrong.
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
7. **Write it down.** Add one dated line to NOTES.md, under "What went live": what changed, and the commit.

**If the new version is broken:** go back to the last good version with a new commit, then do step 5 again. The database
does not go back with it. If client data is wrong or was seen by someone it shouldn't be: stop using the app, write down
the time, export what is there, and only then restore. No quick fixes on the real copy.
