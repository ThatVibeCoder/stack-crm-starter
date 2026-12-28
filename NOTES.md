# Notes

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

## Next
Going online isn't ready yet, so these are all on your own computer, with made-up people.
- [ ] Try it: run `npm start`, add a lead, and move it to Won.
- [ ] Change how it looks: ask for a new color, then look at it on your screen.
- [ ] Save it to your own private GitHub repo.
- [ ] Stop there. No real clients yet.

## Later, not now
Client logins, email and calendar sync, invoices, automations, an email when the app breaks, a backup that runs itself.
