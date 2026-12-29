# How the app is built, and why
Part of the template. Write this business's own decisions in NOTES.md.

## Decisions
- One Cloudflare Worker, one Postgres database per copy. It was Cloudflare's D1 first. Postgres can enforce who sees which row, which client logins will need.
- The database can be at Neon or Supabase, and SETUP.md has the clicks for both. Supabase has been tried online. Neon hasn't, only from a computer. For Supabase it's the session pooler: the direct address needs IPv6 unless you pay for an add-on, and the scripts must reach it from a home computer. For Neon it's the direct address, because Neon says to use that one for database updates. The login is Cloudflare Access. `DATABASE_URL` is the only database setting, and the login is one file, `src/login.js`, with its shape written at the top.
- The database's certificate is always checked in full. Supabase signs its own, so its public certificate is in `src/supabase-certificates.js`, trusted only for Supabase's addresses. Cloudflare's direct connection takes no certificate of our own, so publishing with a Supabase address sets up a Hyperdrive for the app (`scripts/hyperdrive.mjs`), with the same full check and its memory of answers off. Each publish with an address makes a new one and never changes one that's there, because an app may be using it. The one the last working version used stays, for a way back, with the password it had. Older ones that lead to the same database are deleted. One that leads anywhere else is never touched. Every other address connects directly. If Supabase changes its certificate, add the new one there and publish again. Tried on a real account on December 29, 2026, practice only. The app knows its Hyperdrive by its own `connect()`, never by its host name: on a published app that name isn't the one a computer shows.
- One save at a time per business: `write()` in `src/data.js` locks the business's row first. Slower than cleverer locks, and far harder to get wrong. A team's saves take a moment each.
- Each database knows which copy it is (`this_copy`). The app and the scripts refuse the wrong one.
- Row level security is on with no rules, so only the app's own database user gets in. The rules between businesses live in `src/data.js`. Client logins need a second, limited database user with real rules.
- `value` is NUMERIC, exact to the cent. `position` is DOUBLE PRECISION, because REAL keeps only about 6 digits in Postgres.
- A full copy from the D1 version loads here: restore-check turns it into a `.sql` file.
- Notes are called `staff_notes` so nobody shows them to a client by accident. Leads, history and team are staff only too: see `STAFF_ONLY` in `src/fields.js`. It is a label, not a lock. The client login project has to enforce it.
- The staff all see the same clients and leads. Only owners can import, export, manage the team or delete forever. History hides team changes and full copies from staff before it counts out each page.
- Two current clients can't share an email. That is how repeats are caught, even when two people add at once.
- Moving a lead to Won makes a client, or links the client who already has that email. Moving it back keeps the client.
- Moving a card up or down inside its column saves, but isn't written in the history.
- Delete forever also blanks that person in the history. Backups and downloaded copies still have them.
- What protects the real copy: publishing leaves nothing on this computer that can open it. The database address is pasted and never saved here (Cloudflare keeps it for the app), and each publish uses its own Cloudflare sign-in, deleted after. The typed yes and the block lists only prevent accidents.
- Leads and clients each have one next step: words, a date, or both. Finishing it gets its own line in the history ("finished"). Taking it away by hand is an ordinary edit.
- Winning a lead gives the client the lead's phone, but only if the client has none.
- Stages have a kind (open, won, lost). Exactly one won and one lost. The owner renames, adds, moves and removes them on Settings (`public/stage-list.js`). Won and Lost can only be renamed, and stay last. A stage has no version number, so each change sends what the screen showed and is refused if that has changed.
- Monthly work: a client's months run from their own start date, and the rules are all in `src/months.js`. When a month opens, the plan's tasks are copied into it, so a plan changed later counts from the next month.
- Nothing runs on a timer. A month opens when someone looks at the page, and just before any change to the client or plan. Months nobody opened are "not recorded" and owe nothing.
- Behind means work left from an earlier month, or under an even pace in the last 7 days. A part month (set up, paused or brought back partway) is never behind.
- The browser says what day it is where the person is, and the server believes it only within a day of its own date.
- Plans, months and tasks are staff only. Everyone on the team does the work, and only the owner changes plans.
- `npm run crm` (scripts/crm.mjs) shows the month, marks a task done and adds tasks, from a terminal. It can only reach the app running on this computer. Reaching the real copy that way would need its own login and its own security check.
- The made-up monthly work (scripts/made-up-months.mjs) is made on the first `npm start`, counted back from that day, by the app's own rules. To make it fresh again, stop the app and delete the `.local-database` folder. That deletes everything typed into this computer's copy.
- Agent teams: the page shows `public/agent-teams.json`, which `npm run teams` (scripts/teams.mjs) writes from the owner's departments folder: names, descriptions and each team's `flow.json`, checked by `checkFlow`. `public/flow.js` draws the picture; with no flow.json, the reader uses team.md workflows, then falls back to the folder structure. The optional automations/index.json in the CRM adds a job directory. Publishing strips jobs unless shareOnline is true and teams are shared. Git leaves the generated file out, so `npm start` can refresh it without stopping a publish. Until it exists, the page shows `public/agent-teams-example.json`. The app online can't read a folder on someone's computer. A publish sends a copy of `public/` without the list, unless the owner chose `npm run teams -- online <their email>` (`.teams-online`, on this computer only). Then the app gets `TEAMS_FOR`, and `src/app.js` gives the list only to the business that owner is in. `.teams-folder` remembers where the folder is.
- The task list (`to_dos`, `public/todo.js`) is anything that needs doing, by a person or an agent. `tasks` is only what a client's plan owes each month. The whole team sees and changes every task, and My tasks is the ones with your name on them. New and To do follow from whether someone has it. Only an agent's own step (`agentStep()` in `src/data.js`) sets "Agent on it" and "Needs a person", inside the save lock, so two agents can't take the same one. It acts under the signed-in person, and the history says both. Agents only get in on this computer, with `npm run crm`. Reaching an online copy needs its own login and security check first.
- Settings opens from your name at the bottom of the menu. Staff see You. Owners can also change the business name and color on this copy and edit Lead stages. Connections, Agent teams, Backups and Developer use `src/connections.js`, for the owner only: `lastFullCopy()` in `src/data.js` refuses staff before anything is looked up. The database company comes from a short list of names, so no part of the address is ever sent.
- What someone else changes shows up by itself in about 5 seconds (`public/live.js`), even a change made straight in the database. The screen asks `/api/latest` for one short mark and fetches its lists when that moves or a new day begins. Not Supabase's Realtime: that needs a key in the browser and a second way into the data, and it wouldn't work on Neon. With nobody at the window it asks every 30 seconds, to go easy on Cloudflare's free plan. History and Team wait for a refresh, and Trash too, so what Empty Trash deletes never moves.
- Emptying Trash erases exactly what the owner was shown, by id and version. Never by time: clocks and saves can disagree.
- The app stays closed if its database is missing a change it needs (`src/changes.js`), for example after going back to an earlier time. A database that is ahead is fine, so update the database first, then publish.
- Publishing asks for the database address the first time, after any other online command, when the app has a new database change, and with `real:new-address`. Only that last one can move the app to another database: `real:deploy` stops if the address is for a different one than last time. `.online/` remembers which database it was (scrambled, never the address), which changes it had, and which Hyperdrive has the address. A publish with nothing pasted first asks Cloudflare what the app uses now, keeps exactly that, and stops if it isn't what this folder remembers, or if the Hyperdrive no longer checks the certificate in full or keeps answers.
- Agents don't publish practice either: it is the same Cloudflare account as real. A real publish stops if another Cloudflare sign-in is on the computer.
- Backups go in `client-board-backups` in the owner's home folder, never the app's folder, which gets zipped, shared and read by agents.
- Plain JavaScript, no framework and no build step, so there is less to update.
- The menu's shortcuts and their counts use one rule each, in `public/views.js`. Due soon is late or within 7 days. Renewing soon is late or within 60 days, and leaves out past clients.
- The menu saves the width and each group in this browser under a key based on the signed-in person's email. It keeps the current group open without changing that choice. The narrow menu's arrows open the full menu.
- The menu counts leads, clients, monthly work and tasks again after each save. Dashboard (`public/dashboard.js`) shares those lists and shows up to three changes from the first page of History that still have a task, lead or client to open. The stage bars count open leads. Renewals use the same rule as the menu. Monthly progress adds up tasks done and owed in current months, leaving out paused months and work left from earlier ones. For a month that has begun but hasn't been opened, the server counts the plan's tasks in memory. Only This month starts new months when you visit it.
- The menu's colors are all at the top of its part of `public/styles.css`.

## Packages, and why
All free to reuse: jose, pg and miniflare are MIT, PGlite is Apache 2.0, wrangler is MIT or Apache 2.0, playwright-core is Apache 2.0. The icons are our own.
- `jose`: checks the login token. It is the one Cloudflare's own guide uses. It goes online.
- `pg`: the ordinary Postgres driver, so any Postgres works. It goes online.
- `@electric-sql/pglite`: real Postgres for this computer and the tests, with no account or install. Its own socket package mixed up callers asking at the same moment, so `scripts/local-database.mjs` does that part.
- `wrangler`: Cloudflare's tool to run and publish the app. 4.172.0 because newer ones need a newer Node than 22.12.
- Not `cf`, Cloudflare's newer tool. It picks a database by a long id and goes online by default, so it can't be told to leave the real copy alone.
- `miniflare`: runs the built app for the tests, the way Cloudflare does. It comes with wrangler, so keep the two matched.
- `playwright-core`: clicks through the app in Chrome for the tests.

## Database changes
- A change is a new numbered file in `migrations/`. The template's start at 0001. **Yours start at 9001**, and your own tables, and fields you add to the app's tables, start with `own_`, like `own_last_call`, so a newer version never brings the same number or name.
- A new table of yours goes in `OWN_TABLES` in `src/own-changes.js`, or every full copy and backup stops and says so. The template's go in `TABLES` in `src/fields.js`.
- They only add. They never remove or rename. The scripts allow only what adds and comes back exactly from a full copy (`scripts/migrate.mjs`), and docs/changing-the-app.md has an example. Someone who didn't write it reads every line.

## Before it can go online
- [ ] Run `npm run test:server` again after any change to saving. It passed on a real Postgres 18 on 12/28/2026, 10 of 10, and 9 of 10 fail without the lock (the tenth is covered by the database's own email rule). This computer's database takes one caller at a time, so `npm test` can't prove the lock.
- [ ] On the online database, check: the locked connection and its certificate from a Worker, the wait when the database has been asleep, and how much of Cloudflare's free time limit a page uses.
- [ ] Finish SETUP.md steps 7 and 8. Steps 2 to 6 were done on real accounts on December 29, 2026.
- [ ] Real clients only after every check at the end of SETUP.md passes.
- [ ] Every Friday: download a full copy (Clients, Export).

## Later, not now
Client logins, email and calendar sync, invoices, automations, an email when the app breaks, a backup that runs itself.
