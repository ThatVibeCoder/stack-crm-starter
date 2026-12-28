# How the app is built, and why
Part of the template, so updates may replace it. Write this business's own decisions in NOTES.md.

## Data
- One Cloudflare Worker, and one Postgres database per copy. `DATABASE_URL` is the only database setting. Postgres can decide who sees which row, which client logins will need.
- Every save goes through `write()` in `src/data.js`, which locks the business's row first, so saves take turns. Slower than cleverer locks, and far harder to get wrong. After changing how saving works, also run `npm run test:server` on a real Postgres server: this computer's database takes one caller at a time, so `npm test` can't prove the lock.
- Each database knows which copy it is (`this_copy`). The app and the scripts refuse the wrong one.
- Row level security is on with no rules, so only the app's own database user gets in. The rules between businesses are in `src/data.js`. Client logins would need a second, limited database user with real rules.
- `value` is NUMERIC, exact to the cent. `position` is DOUBLE PRECISION: REAL keeps only about 6 digits.
- The app stays closed if its database is missing a change it needs. A database that is ahead is fine, so update the database first, then publish.
- Emptying Trash erases exactly what the owner was shown, by id and version, never by time.

## Database changes
- A change is a new numbered file in `migrations/`, also listed in `src/changes.js`, in plain Postgres. The template's files start at 0001. **Yours start at 9001**, so an update never brings a file with the same number. Start your own table and column names with `own_`, like `own_last_call`, so an update never brings the same name either.
- They only add. They never remove, rename or alter, because the app from before the change has to keep working on it. The scripts refuse the obvious ones but can't catch everything, so someone who didn't write it reads every line.
- A new table gets `account_id` and `ENABLE ROW LEVEL SECURITY`.

## How it behaves
- A stage has a kind: open, won or lost. Exactly one won and one lost. Code asks about the kind, never the name, because owners rename stages.
- Moving a lead to the won stage makes a client, or links the client who already has that email. Moving it back keeps the client.
- Two current clients can't share an email. That is how repeats are caught, even when two people add at once.
- Everyone on the team sees the same leads and clients. Owner only: import, export, team, delete forever.
- `staff_notes`, leads, history and team are for staff only. `STAFF_ONLY` in `src/fields.js` is a label, not a lock: a client login would have to enforce it.
- Moving a card inside its column saves, but isn't written in the history.
- Delete forever also blanks that person in the history. Backups and downloaded copies still have them.
- The menu's shortcuts and counts share one rule each, in `public/views.js`. It counts by asking for both lists after each save: fine for a few hundred people.

## Keeping the real copy safe
- Publishing leaves nothing on this computer that can open the real copy. The database address is pasted and never saved here. Cloudflare keeps it for the app. Each publish uses its own Cloudflare sign-in, deleted after.
- The typed yes and the block lists only prevent accidents.
- Agents don't publish practice either: it is the same Cloudflare account as real.
- Backups go in `stack-crm-backups` in the owner's home folder, never the app's folder, which gets zipped, shared and read by agents.

## Packages
Plain JavaScript, no framework and no build step, so there is less to update. All free to reuse.
- `jose` checks the login token, and `pg` talks to Postgres. These two go online.
- `@electric-sql/pglite` is Postgres for this computer and the tests. `scripts/local-database.mjs` stands in for its socket package, which mixed up callers asking at the same moment.
- `wrangler` runs and publishes the app. 4.172.0, because newer ones need a newer Node than 22.12. `miniflare` comes with it: keep the two matched.
- `playwright-core` clicks through the app for the tests.
- Not `cf`, Cloudflare's newer tool: it goes online by default, so it can't be told to leave the real copy alone.
