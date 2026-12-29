# If you open your company folder, not this one
Claude and Codex read the instructions in the folder you open. This app's rules are in this folder, so an agent opened in your company
folder won't see them until that folder says where they are.

**For the agent:** when the owner asks for this, add the section below to the `AGENTS.md` in their company folder. Put the app's real
folder in place of `PATH-TO-THE-APP`. Keep everything that's already there. No `AGENTS.md` yet? Make one. Then make sure `CLAUDE.md` in that folder has
the line `@AGENTS.md`, because Claude opens CLAUDE.md and Codex opens AGENTS.md.

```
## Building or changing an app, a site or a tool
Our CRM is in PATH-TO-THE-APP. Before you change it, read AGENTS.md in that folder and follow it, and work in that folder.

Everything we build goes through the same two lines. Do this by yourself, without being asked:
1. Say what done looks like, and split a big ask into small pieces on a task list.
2. Build one piece on its own branch, and test it.
3. The checking line: a fresh agent that didn't build it tries to break that exact version, and says PASS or FIX. Fix, then check
   again. After three FIXes, stop and say what you'd do instead.
4. The merging line: only a version with a PASS joins main, one at a time. Run the tests again on main. If it broke, undo it.
5. Say what changed, who checked it and what wasn't checked. Going live, spending money, deleting, and changing who can see what need the owner's yes.
```

**Have agent teams in that folder?** The app can show them on its Agent teams page. From the app's folder, run `npm run teams -- ` and the path to the folder
that holds the departments. It expects `department/team/member/skills/skill/SKILL.md`, and reads only names and descriptions. Everyone who can sign in sees them, so look through
them first. After that, `npm start` keeps the page current on this computer, and the online copy catches up at the next publish.

**Check it worked:** open a new chat in the company folder and ask "How do you change our CRM?" It should name both lines without being told.
