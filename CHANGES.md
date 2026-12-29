# Changes
Newest first. Your copy doesn't update itself. To bring a change over, give your Claude the newer
folder and say: "Bring change 1 into my copy, keep anything we changed ourselves, then run the tests."

## 4. Dashboard (December 29, 2026)
- **Dashboard** opens first unless you follow a link. It shows clients behind and up to three tasks and three lead steps. Upcoming tasks fill any spare rows. Lead steps match **Leads > Due soon**, including late steps and those due through the next seven days.
- Open a row to work on it. Staff see their tasks and clients first. **History** has the full list of changes.
- On an empty copy, add your first lead, client or task from Dashboard.

For Claude, this needs the task list from change 3. No database changes.
New files are `public/dashboard.js` and `tests/dashboard.test.mjs`. Changes in `public/` are in `app.js`, `views.js`, `sidebar.js`, `icons.js`, `history.js`, `live.js` and `styles.css`.

## 3. A task list, for people and agents (December 29, 2026)
- **Task list**, a new page: anything that needs doing, for a client, a lead or nobody. It starts out empty. **My tasks** is the ones with your name on them.
- Each task says who has it, like "Claude's on it" or "Needs Sam".
- Ask your agent to "work through the open tasks". It takes one, does it, and hands you anything it's stuck on. Only on the copy on your own computer.
- What a client's plan owes each month is still under This month, and its counts don't change.

For Claude: this one changes the database, so make a full copy first and ask for a yes.
New: `migrations/0004_task_list.sql`, `public/todo.js` and `tests/task-list.test.mjs`.

## 2. Monthly work for each client (December 28, 2026)
- **This month**, a new page: what each client is owed, what's done, who looks after them, and who's behind.
- **Plans:** what you offer, and how many of each thing a month. Only the owner changes them. A change counts from a client's next month.
- Anyone on the team can tick work off, or add tasks to a client's month by pasting a list, one task on each line.
- Ask Claude who's behind, or to mark something done or add tasks. For now that only works on the copy on your own computer.
- Months and tasks are in the full copy. Deleting a client forever deletes theirs too.

For Claude: this one changes the database, so make a full copy first and ask for a yes.
New: `migrations/0003_monthly_tasks.sql`, `src/months.js`, `public/month.js`, `public/plans.js`, `scripts/crm.mjs`, `scripts/made-up-months.mjs`, and tests.
Changed: `src/app.js`, `api.js`, `data.js`, `fields.js`, `changes.js`, 10 files in `public/` (`app.js`, `client.js`, `clients.js`, `form.js`, `history.js`, `icons.js`, `server.js`, `sidebar.js`, `styles.css`, `trash.js`), `scripts/start.mjs`, `migrate.mjs`, `restore-check.mjs` and `package.json`.
It needs the Postgres version of the app. If your copy has no `src/own-changes.js`, it is older than that: don't bring this change over on its own.
Tell the owner, and plan the move of the app and its data first. The rules for months are in `docs/how-its-built.md`.

## 1. A menu down the side (December 28, 2026)
- The menu moved from the top to the side. It folds to icons, and slides in on a phone.
- Shortcuts with counts: Due soon, No next step, Active, Renewing soon, Paused, Past.
- Find anyone from any screen: press `/` or use the search box in the menu.
- Add a lead or client from any screen with the plus button.

For Claude: screens only. No database, login or package change.
New: `public/sidebar.js`, `views.js`, `find.js`, `icons.js`, `tests/menu.test.mjs`.
Changed: `public/app.js`, `board.js`, `clients.js`, `server.js`, `index.html`, `styles.css`.
Addresses now hold the shortcut, like `#leads/due`.
