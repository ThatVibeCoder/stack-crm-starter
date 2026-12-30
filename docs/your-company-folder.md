# If you open your company folder, not this one
Claude and Codex read the instructions in the folder you open. This app's rules are in this folder, so an agent opened in your company
folder won't see them until that folder says where they are.

**For the agent:** when the owner asks for this, add the section below to the `AGENTS.md` in their company folder. Put the app's real
folder in place of `PATH-TO-THE-APP`. Keep everything that's already there. No `AGENTS.md` yet? Make one. Then make sure `CLAUDE.md` in that folder has
the line `@AGENTS.md`, because Claude opens CLAUDE.md and Codex opens AGENTS.md.

```
## Building or changing an app, a site or a tool
Our CRM is in PATH-TO-THE-APP. Before you change it, read AGENTS.md in that folder and follow it, and work in that folder.

For every scheduled job you make, list it in the CRM and add both execution reports, start and finish, as shown in docs/your-company-folder.md. Check which copy the job can reach first.

Everything we build goes through the same two lines. Do this by yourself, without being asked:
1. Say what done looks like, and split a big ask into small pieces on a task list.
2. Build one piece on its own branch, and test it.
3. The checking line: a fresh agent that didn't build it tries to break that exact version, and says PASS or FIX. Fix, then check
   again. After three FIXes, stop and say what you'd do instead.
4. The merging line: only a version with a PASS joins main, one at a time. Run the tests again on main. If it broke, undo it.
5. Say what changed, who checked it and what wasn't checked. Going live, spending money, deleting, and changing who can see what need the owner's yes.
```

**Have agent teams in that folder?** The app can show them on its Agent teams page. From the app's folder, run this with the path to the folder
that holds the departments, in quotes: `npm run teams -- "../My Company/departments"`. It expects `department/team/member/skills/skill/SKILL.md`, and shows names, descriptions, team flows and the optional automation list. A member with no `description` gets the first plain sentence on its page.
After that, `npm start` refreshes the page on this computer. For the list, the reader skips HTML comments, keeps the words in a link and removes email addresses and paths it spots. It checks the whole path in your company folder or in departments to tell paths from words like "and/or". Put quotes around a full folder path or the reader may remove the rest of that line too. It can't tell which other words are private.

**Read files on this computer.** Open a team, choose **Files**, then pick the whole team or a member. Choose a Markdown file or a skill to see its exact text beside a preview. On a phone, scroll down for the preview. **Copy** copies the text. The path below shows where to edit it in your company folder. Run `npm run teams` and reload to see changes.

The local owner can read these pages. Anyone using this computer can pick the made-up owner, so keep this computer private. The reader takes Markdown files directly inside team and member folders and each skill’s `SKILL.md`. It skips hidden files, links outside the chosen folder, hard links, files over 128 KB and anything it spots that looks like a key or password. It keeps up to 64 files per team or member and 4 MB of file entries in all. The check can miss secrets. Keep them out of these files.

**The list stays on this computer by default.** Online, the page shows the made-up examples. To put your own list online, look through it first, because everyone who can sign in
to your business will see it. Then run `npm run teams -- online owner@example.com`, with the email you sign in with. Each publish says it's included, and
`npm run teams -- offline` takes that back. Your Files tab stays on this computer either way. The shared list still includes descriptions and workflow steps, so check those words before sharing.

**For the agent:** putting the list online is the owner's choice. Never run `online` unless they asked for exactly that. The list is in `public/agent-teams.json`, and git leaves it
out, so there's nothing to commit. If it says something wasn't shown, `npm run teams` names it and says why.

**Show how a team works.** The starter vault already has a `team.md` with a name, command, purpose and workflows. The page reads each `## Workflow: Name`, its `### Phase` headings and numbered steps like `1. **Guide** · welcome · Greets the owner. [you approve]`. The approval tag is optional. A step with just a member and an action works too. If a step is incomplete, `npm run teams` skips it and shows the file and line to fix. Review these descriptions before sharing online. A member with `NOT-READY.md` shows as not ready.

A `flow.json` takes priority. Without either format, the page shows the team from its folders. To show the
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


## List your automations

Under Agent teams, choose Automations. Each job links to its latest reports under Executions. These pages cannot start jobs.

In the CRM repo, create `automations/index.json`. Keep the jobs and their code here. Your company vault holds your teams. Start with this example and replace it with your own jobs.

```json
{
  "shareOnline": false,
  "jobs": [
    {
      "id": "monday-report",
      "name": "Monday lead report",
      "purpose": "List leads that need a call.",
      "type": "schedule",
      "when": "Monday at 9 am Eastern",
      "runner": "GitHub Actions",
      "team": "Sales Team",
      "check": "Actions, then Lead report"
    }
  ]
}
```

Use exactly these eight fields per job. Each takes 1 to 200 characters of plain text. Give each job a different ID of up to 64 lowercase letters, digits or hyphens. Use `schedule` with a time zone or `event` with the trigger. Keep private information, web addresses, file paths, commands and secrets out. Everyone in your business who can open the list can read these words.

Run `npm run teams` from the CRM folder and reload. You can do this before you connect a company folder. You'll see your jobs alongside the example teams. Slashes in words like "24/7" and "America/New_York" are fine. If a job has a problem, the command gives its ID or its place in the list and skips just that job. If the whole list is unreadable, the page shows a warning and keeps the teams. To clear the list, use an empty `jobs` array.

Even when your teams are online, jobs stay local unless you choose `"shareOnline": true` too. Review the words before sharing. Run the command again after a change. The online copy changes at the next publish.

## Report each run

**For the agent.** For every scheduled job you make, list it in the CRM and add both execution reports, start and finish, as shown in docs/your-company-folder.md. Check which copy the job can reach first.

On this computer, leave `npm start` open. From the CRM folder, send the first line before the work and the second on every way out, including errors. Use made-up data here.

```sh
echo '{"run_id":"monday-report-42","automation":"monday-report","name":"Monday lead report","team":"Sales Team"}' | npm run crm -- execution start
echo '{"run_id":"monday-report-42","result":"Done","note":"Three leads need a call.","url":"https://example.org/reports/42"}' | npm run crm -- execution finish
```

Use a new `run_id` for each run across the whole business. Keep it for both lines and any repeat. Use the job ID from the list for `automation`. For a team working alone, leave that field out. Send `Done`, `Needs a person` or `Failed`. A corrected finish updates the same row. After 24 hours without a finish it says **No finish reported** until a finish arrives.

The note (up to 2,000 characters) and http or https link are optional. Keep them safe for all staff. Leave out secrets, sign-in links and client details. Examples disappear with the first report.

**Online.** The terminal command only reaches this computer. Nothing syncs. A job already working inside the signed-in CRM can send the same JSON to `POST /api/executions/start` and `POST /api/executions/finish` on that copy with `x-client-board: 1`. It needs an active team member's normal sign-in. Reports are visible to staff even if the job list stays private.

Inside that signed-in page, the CRM’s own helper adds the header. Use the same fields as above.

```js
const { post } = await import('/server.js');
await post('/executions/start', { run_id: 'monday-report-42', automation: 'monday-report', name: 'Monday lead report', team: 'Sales Team' });
await post('/executions/finish', { run_id: 'monday-report-42', result: 'Done', note: 'Three leads need a call.' });
```

GitHub Actions cannot sign in this way by itself. Before scheduling remote reports, the owner's agent needs to plan a separate, limited sign-in with the owner, get approval and a security review, and test it on practice. Never copy a session, share a database address or open a public webhook.

## Content drafts

In the CRM folder, [file a local draft for Review](content.md#file-a-draft-from-an-agent). Adding a team or automation does not give it posting access.
