# Changes
Newest first. Your copy doesn't update itself. To bring a change over, give your Claude the newer
folder and say: "Bring change 1 into my copy, keep anything we changed ourselves, then run the tests."

## 18. Leads and This month, redrawn (December 30, 2026)
- A lead's card reads in one look: name, next step, then money, where they came from and when. Late, today and no next step stand out.
- Type a name at the end of a column and press Enter to add a lead there. Each column says what it's worth.
- This month puts who needs help first, says what's left to do for each client, and draws one piece for each task.
- Amounts with cents always show both digits, like $3,600.50.

`public/board.js`, `public/month.js`, `public/styles.css`, `public/icons.js` and `public/ui.js` changed. The database didn't.

## 17. A calmer look (December 30, 2026)
- Closed, the menu is a strip of icons. Point at it and it opens over the page. Click the button at the top to keep it open.
- White cards with thin edges, near-black main buttons, one matching set of icons and a new logo. Color is kept for what needs attention.
- Content's calendar shows the whole month.
- Approving a post offers the next free time if the one asked for is taken.
- `docs/how-it-looks.md` is new, so agents keep the look when they change a screen.

The files in `public/` for the menu, styles, icons and Content changed. The database didn't.

## 16. A simpler menu (December 29, 2026)
- While the menu is closed, move the mouse to the left edge and it slides out over the page. Move away and it goes back.
- Click a place and its links open under it, while the last ones close. Click it again to close them. There's no separate arrow.
- The numbers beside each place are gone. Dashboard and each screen still show theirs.

`public/sidebar.js`, `public/index.html`, `public/styles.css`, `public/dashboard.js`, `public/app.js`, `public/server.js`, `public/board.js` and `public/views.js` changed, and a comment in `src/data.js`. The database didn't.

## 15. A menu that closes (December 29, 2026)
- The button at the top of the menu now closes it all the way, and the page fills the space. The button in the corner brings it back. So does the `[` key.
- Every group opens and closes, including the one you're in. Until you choose, only the group you're in is open.
- The menu is shorter, and its scrollbar matches its color.

This replaces the menu that folded to icons. `public/sidebar.js`, `public/index.html` and `public/styles.css` changed. The database didn't.

## 14. Plans (December 29, 2026)
A plan line with a number but no name used to be left out without a word. Now it asks you to type the kind of work or remove the line. If you made a plan before this, open **This month**, then **Plans**, and check that nothing is missing. Only `public/plans.js` changed in the app. The database didn't.

## 13. Opening right after a publish (December 29, 2026)
- For a few seconds after you publish, the page could stay on "Opening...". Now it tries again by itself, and if it still can't open, it says so and gives you **Try again**.
- Pasting only the password, not the whole database address, now says exactly that.
- Typing only "yes" for the real copy asks for the whole line once more, instead of stopping.

The new file is `public/start-check.js`. `public/index.html`, `public/styles.css`, `scripts/online.mjs` and `scripts/lib.mjs` changed. The database didn't.

## 12. Winning another lead (December 29, 2026)
If the email matches a client in Trash, choose **Restore and link** to bring them back without a second set of setup tasks. A stage refresh no longer makes an untouched form ask you to save. Extra spaces no longer let the same stage name slip in twice.

## 11. Open tabs, unsaved forms and Agent teams (December 29, 2026)
- When your sign-in ends, other tabs hide the business at their next check. If you were typing, sign in again in another tab, then choose **Try again** to finish.
- Forms warn before Back or a refresh would lose your changes. Saving or closing the form clears the warning.
- Agent teams catches more file and folder paths. Everyday words like "and/or" still show up. A bad automation gets its own note and the other jobs stay on the list.

## 10. New clients, monthly work and renewals (December 29, 2026)
- On a client you won, Choose plan and person opens Edit at Plan if both are blank. You can leave them blank for one-off work.
- When My tasks is empty, it points you to monthly work. This month and Dashboard show how much is left, including overdue work from earlier months.
- Renewing soon puts the earliest dates first. If renewal and service ended on the same date and you extend the renewal, you can move the end date too. You choose before it changes.

## 9. New client setup and meetings (December 29, 2026)
- When a win makes a new client, their setup tasks appear once. The owner can edit the steps in **Settings > New client setup**. The button on Task list opens that section.
- **Meetings** keeps calls and notes with each client or lead. Turn a promise into a task and open the meeting from the task. Agents can add meetings on this computer with `npm run crm`.
- Full copies include meetings. Older copies start with no meetings.
- History and Team refresh when someone else makes a change. Staff cannot see changes to the team, full copies or setup steps in History.

Make a full copy and ask the owner before updating the database. Use `migrations/0005_meetings_and_setup.sql` and `src/changes.js`. Keep the owner's own changes and numbers as they are.

## 8. Agent teams and Automations (December 29, 2026)
- Open a team to explore its flow, use the map to move around, or copy its command with Summon.
- Back returns you to the same department and team card, even after Next team.
- Automations lists scheduled and event-driven jobs, even without a company folder. See docs/your-company-folder.md to add yours.

## 7. Wide screens and a menu you can fold by section (December 29, 2026)
- Pages start beside the menu. On bigger screens you can compare clients and tasks in columns and see more cards side by side.
- Use the arrows beside Leads, Clients and Task list to hide or show their views. Your browser remembers each person's choices. The section you're in stays open.
- Dashboard shows open leads by stage, progress on monthly work and clients renewing soon. Add a lead, client or task from the top.
- Dashboard counts work due even before you open This month. Only owners see who made a full copy and when in History.
- Settings previews the business name and color, warns before you leave unsaved changes and keeps the keyboard on the form after a save. Back to CRM remembers your place through a reload.

This uses changes 4 to 6. No database change.

## 6. Dashboard (December 29, 2026)
- **Dashboard** opens first unless you follow a link. It shows clients behind and up to three tasks and three lead steps. Upcoming tasks fill any spare rows. Lead steps match **Leads > Due soon**, including late steps and those due through the next seven days.
- Open a row to work on it. Staff see their tasks and clients first. **History** has the full list of changes.
- On an empty copy, add your first lead, client or task from Dashboard.

For Claude, this needs the task list from change 3. No database changes.
New files are `public/dashboard.js` and `tests/dashboard.test.mjs`. Changes in `public/` are in `app.js`, `views.js`, `sidebar.js`, `icons.js`, `history.js`, `live.js` and `styles.css`.

## 5. Settings by section (December 29, 2026)
- Click your name to open Settings. Staff see their own details. Owners can change the business name and color on this copy, edit Lead stages and check connections, teams, backups and developer information.

## 4. Change your lead stages on Settings (December 29, 2026)
- The owner can rename any stage, and add, move or remove the ones besides Won and Lost. Under your name, then Lead stages.
- A stage with leads in it, Trash included, can't be removed until they are moved.

For Claude: no database change.
New: `public/stage-list.js` and `tests/stage-list.test.mjs`.
Changed: `src/api.js`, `data.js`, `fields.js`, `public/app.js`, `board.js`, `client.js`, `form.js`, `settings.js`, `stages.js`, `styles.css`, `tests/database.test.mjs`, `START-HERE.md`, `docs/changing-the-app.md` and `docs/how-its-built.md`.

## 3. A task list, for people and agents (December 29, 2026)
- **Task list**, a new page: anything that needs doing, for a client, a lead or nobody. **My tasks** is the ones with your name on them.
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
