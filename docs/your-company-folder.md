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

**Have agent teams in that folder?** The app can show them on its Agent teams page. From the app's folder, run this with the path to the folder
that holds the departments, in quotes: `npm run teams -- "../My Company/departments"`. It expects `department/team/member/skills/skill/SKILL.md`, and shows only names, descriptions and each team's `flow.json`. A member with no `description` gets the first plain sentence on its page. 
After that, `npm start` keeps the page current on this computer.

**The list stays on this computer.** Online, the page shows the made-up examples. To put your own list online, look through it first, because everyone who can sign in
to your business will see it. Then run `npm run teams -- online owner@example.com`, with the email you sign in with. Each publish says it's included, and
`npm run teams -- offline` takes that back.

**For the agent:** putting the list online is the owner's choice. Never run `online` unless they asked for exactly that. The list is in `public/agent-teams.json`, and git leaves it
out, so there's nothing to commit. If it says something wasn't shown, `npm run teams` names it and says why.

**Show how a team works.** Without a `flow.json`, the page draws a team from its folders: where it starts, its members and their skills. To show the
work itself, put a `flow.json` in the team's folder, next to its `SKILL.md`, then run `npm run teams` again. **For the agent:** read that team's own
files first and draw only steps that are really in them. No made-up steps or numbers, no client names and nothing private.

```json
{
  "phases": [
    { "id": "write", "label": "Write", "color": "amber" },
    { "id": "check", "label": "Check", "color": "pink" }
  ],
  "nodes": [
    { "id": "draft", "phase": "write", "label": "Write the draft", "sub": "Writer", "icon": "form", "detail": "What you read when you press the step." },
    { "id": "review", "phase": "check", "label": "Read it fresh", "sub": "Reviewer", "icon": "shield" },
    { "id": "yes", "phase": "check", "label": "You say yes", "icon": "user", "badge": "you" }
  ],
  "edges": [
    { "from": "draft", "to": "review" },
    { "from": "review", "to": "yes", "label": "ready" },
    { "from": "review", "to": "draft", "label": "fix", "dashed": true }
  ]
}
```

- `phases` are the boxes, in order. `nodes` are the steps, in order inside their phase. `edges` are the arrows, from a step or phase to another. Every id is different.
- `sub`, `icon`, `badge`, `detail`, `color`, `label` on an arrow, and `dashed` can be left out. Use `dashed` for a way back, or one that isn't always taken.
- Colors: blue, purple, amber, pink, teal, green, red, gray. Icons: terminal, user, sparkle, clock, mail, search, form, check, send, log, trend, shield, route.
- If something in the file is wrong, `npm run teams` says what, and that team is drawn from its folders until it's fixed.

**Check it worked:** open a new chat in the company folder and ask "How do you change our CRM?" It should name both lines without being told.
