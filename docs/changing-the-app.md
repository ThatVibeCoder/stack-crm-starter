# Changing the app
For the owner. Say what you want in plain words. Claude or Codex does the work.

**How to ask:** say what you see now, what you want instead, and who it's for. One change at a time.
- "Make the menu dark green."
- "On a client's page, I want to see when we last called them."
- "Staff shouldn't see what a lead is worth. Only me."

Then look at it on your own computer. If it isn't right, say what's wrong. "Undo that" works too.

| | Examples | What to expect |
|---|---|---|
| **Go ahead** | Colors, words, the order of things, a new shortcut in the menu | Quick. Look at it on your computer, at phone size too: the app doesn't open on a phone yet |
| **Do it yourself** | Hide pages for everyone | To hide Agent teams, change `[]` to `['agents']` in `public/pages-off.js` and refresh. Change it back to show the page again. Data and access stay the same. |
| **Fine, with a check** | The names of Active, Paused and Past | Only the name people see can change for now. The saved name has to stay |
| **Do it yourself** | Business name and color on this copy | On Settings, under Business. Only the owner can |
| **Do it yourself** | Your stages: names, order, adding and removing | On Settings, under Lead stages. Only the owner can |
| **Do it yourself** | Tasks for new clients when a lead is won | In Settings, under New client setup. Only the owner can change the steps. Leave them blank to turn this off |
| **Fine, with a check** | A new field, a new screen, a new number on the board | A new field changes the database, so you'll be asked for a yes |
| **Slow down** | The login, who can see what, how saving works, deleting, importing, anything that emails people or costs money | Ask what could go wrong first, and get a fresh check |
| **Not in this app** | Clients signing in | It needs its own login and its own rules in the database. That is a separate project |
| **Plan it first** | Invoices, syncing email or calendars | Write down what it does and what it costs before anyone builds it |

**For the agent**
- Most colors are at the top of `public/styles.css`, and most of the menu's are at the top of its part. A few are fixed further down, like the board's columns and the menu's plus button when you point at it. Change the ones at the top first, then look for leftovers. Check the words are still easy to read.
- A new field usually touches: a file in `migrations/`, `src/fields.js`, `src/data.js`, the form and page in `public/`, import and export, and tests. The full copy picks up a new field by itself.
- Never put anything private in `public/`, like a client's name, a price for one client, a note or a key. Anyone who can sign in can open the scripts and styles there, even if they're not on your team or you've turned them off. Private things belong in the database.
- For [Content](content.md), keep the owner’s approval tied to one account and version. Never put secrets in the app or send posts from a draft or a retry.
- A new table: copy the example below. Also add its name to `OWN_TABLES` in `src/own-changes.js`, or every full copy stops and says so.
  Then make a full copy, run `restore-check` on it, and look for your table.
- Active, Paused and Past are saved with each client, and the database only accepts those. Change what the screens show, never the saved name.
  They're shown straight from the saved name in many places, so changing one leaves a mix. Put the new names in one shared place and have every screen ask it:
  the menu (`public/views.js`), the add and edit form, the clients list, a client's page and its history, and search. Then look at each one.
- A stage's name is only a name: code asks about its kind, through `public/stages.js`. The owner changes them on Settings, so don't edit `STARTING_STAGES` in `src/fields.js`: it is only what a new business starts with.
- A small file of your own is easier to keep through updates than edits spread over many template files.
- Something the owner decided goes in NOTES.md, with the reason.

## A table of your own that works
Put it in a file like `migrations/9001_own_calls.sql`, and add that name to `OWN_CHANGES` in `src/own-changes.js`. The table's name goes in `OWN_TABLES` there. This one keeps the calls you have with each client, one row for each client and day.

```sql
CREATE TABLE own_calls (
  id TEXT PRIMARY KEY, -- the app fills it in with crypto.randomUUID(), as it does for clients
  account_id TEXT NOT NULL REFERENCES accounts (id),
  client_id TEXT NOT NULL,
  day TEXT NOT NULL, -- like 2027-03-15
  minutes INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  about TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'done')),
  made_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client_id, day),
  -- Only a client of the same business. Deleting the client forever deletes these too.
  FOREIGN KEY (client_id, account_id) REFERENCES clients (id, account_id) ON DELETE CASCADE
);
ALTER TABLE own_calls ENABLE ROW LEVEL SECURITY;
```

A full copy has to load back in exactly, so the scripts allow only what is known to do that, and refuse the rest before anything changes:

| Instead of | Write |
|---|---|
| `SERIAL`, `IDENTITY` or another kind of id | `id TEXT PRIMARY KEY`, as above |
| A field worked out from others (`GENERATED ALWAYS AS`) | Nothing. The app works it out when it shows it |
| `REFERENCES` to its own table, like a parent, or added to a table that is there already | A `TEXT` field that holds the id, without `REFERENCES` |
| A link without `ON DELETE CASCADE`, or with `ON DELETE SET NULL` | `ON DELETE CASCADE` after it, as above. "Delete forever" then deletes these rows too, and the app says so first |
| A field on `months`, `tasks` or `plan_items`, or a link to one | A table of your own that links to the client or the plan, with the day the month starts or the name of the work. The app deletes those rows and makes them again with new ids, so what you save there would be lost |
| `NOT VALID`, or a `CHECK` with a date, a sum or something like `now()` in it | Let the app check it, in `src/fields.js` |
| `CREATE INDEX` | Nothing, for now. A small team's lists are fast without it, and on long text it stops notes from saving |
| `INSERT` | Let the app add the rows |

Names have small letters, numbers and `_` only, up to 63 long. A table of your own starts with `own_`, and so does a field you add to one of the app's tables.
To keep a row after its client is deleted forever, hold the client's id in a `TEXT` field without `REFERENCES`. **Anything personal in that row stays too.**

Which kinds of field there are: `TYPE` in `scripts/migrate.mjs`.
