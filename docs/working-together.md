# When more than one person or agent changes the app
Only for that. One agent, one change at a time? "How every change gets made" in AGENTS.md is enough.

```
  you      change  ->  npm test  ->  pull request
                                          |
  someone else             checks that exact version
                                          |  PASS
  the merger               adds it to main, one at a time
                                          |
                           all tests again on main
                                          |
  the owner                puts it live, when they choose
```

**What changes from AGENTS.md:** "Save" means save to your own branch and push it. Only the merger adds things to main. Still don't ask the owner about branches: say "it's ready, and waiting to be added".

**This is a habit, not a lock.** GitHub's free plan can't lock main on a private repo, so nothing stops someone who skips it.

## Before you start
- **Pick one merger,** a person or one agent, and write the name in BUSINESS.md. It needs a GitHub repo.
- **Everyone gets their own folder.** Two people: each opens the repo on their own computer. Two agents on one computer:
  `git fetch origin`, then `git worktree add ../stack-crm-short-name -b short-name origin/main`. Each folder has its own made-up data.
  Run `npm ci` once in each new folder: it installs what the app and its tests need.
- **Say what you're changing,** so two of you don't change the same thing. Only one database change at a time.

## Each change
1. **Start from the newest main,** on a new branch: `git fetch origin`, then `git switch -c short-name origin/main`. One small change per branch.
2. **Build it and run `npm test`.** Push the branch and open a pull request that says what changed and how to see it.
3. **Someone who didn't build it checks it.** Claude Code: the `checker` agent. Codex: a new session in this folder, told
   "Read .claude/agents/checker.md and do what it says, for commit" and the commit's id.
   They write the result on the pull request with the commit's full id, `PASS` or `FIX`, and what they ran. A newer commit needs a new check.
4. **The merger adds it, one at a time.**
   - Is the PASS for the newest commit on the branch? If not, it needs a check.
   - Has main moved since? Bring main into the branch, run the tests and push. That is a new commit, so it gets a new check too.
   - Then `gh pr merge <number> --merge --match-head-commit <full id>`. No `gh`? Use **Create a merge commit** on the pull request's page,
     after looking that its newest commit is the one that passed.
5. **Run all the tests again on main:** `git switch main`, `git pull --ff-only`, `npm test`. Two good changes can break each other.
   If something fails, add nothing else. The merger undoes it (`git revert -m 1 <the merge's id>`), tests, pushes, and sends the change back.
   To bring it in again, start a new branch from main, undo the undo there first (`git revert <the undo's id>`), then add the fix.

**Three failed checks on one change?** Stop fixing. Someone who didn't build it reads what was tried, finds what every try got
wrong, and tells the owner in a few words what to do instead.

## Going live
Practice first, then real. Only from the newest main, with nothing unsaved in the folder, and only by the owner. In main is not live.
