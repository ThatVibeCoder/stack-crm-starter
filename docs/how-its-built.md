# How the app is built, and why
Part of the template. Write this business's own decisions in NOTES.md.

## Decisions
- One Cloudflare Worker, one D1 database per copy, Cloudflare Access for the login. No passwords in our code.
- D1 can't hide rows by person. The rules live in `src/data.js`, and tests check them. Look at this again before any client gets a login.
- Notes are called `staff_notes` so nobody shows them to a client by accident. Leads, history and team are staff only too: see `STAFF_ONLY` in `src/fields.js`. It is a label, not a lock. The client login project has to enforce it.
- The staff all see the same clients and leads. Owner only: import, export, team, delete forever.
- Two current clients can't share an email. That is how repeats are caught, even when two people add at once.
- Moving a lead to Won makes a client, or links the client who already has that email. Moving it back keeps the client.
- Moving a card up or down inside its column saves, but isn't written in the history.
- Delete forever also blanks that person in the history. Backups and downloaded copies still have them.
- Plain JavaScript, no framework and no build step, so there is less to update.
- The menu's shortcuts and their counts use one rule each, in `public/views.js`. Due soon is late or within 7 days. Renewing soon is late or within 60 days, and leaves out past clients.
- The menu counts by asking for the leads and clients lists again after each save. Fine for a few hundred people. Count on the server if it ever feels slow.
- The menu's colors are all at the top of its part of `public/styles.css`.

## Packages, and why
All free to reuse: jose and miniflare are MIT, wrangler is MIT or Apache 2.0, playwright-core is Apache 2.0. The icons are our own.
- `jose`: checks the login token. It is the one Cloudflare's own guide uses. The only one that goes online.
- `wrangler`: Cloudflare's tool to run and publish the app. 4.172.0 because newer ones need a newer Node than 22.12.
- Not `cf`, Cloudflare's newer tool. It picks a database by a long id and goes online by default, so it can't be told to leave the real copy alone.
- `miniflare`: Cloudflare's local database, for the tests. It comes with wrangler, so keep the two matched.
- `playwright-core`: clicks through the app in Chrome for the tests.

## Database changes
- A change is a new numbered file in `migrations/`. The template's start at 0001. **Yours start at 9001**, and your own table and column names start with `own_`, like `own_last_call`, so a newer version never brings the same number or name.
- A new table has to be added to the full copy by hand, or backups lose it. See "For the agent" in docs/changing-the-app.md.
- They only add. They never remove or rename. Someone who didn't write it reads every line.

## Later, not now
Client logins, email and calendar sync, invoices, automations, an email when the app breaks, a backup that runs itself.
