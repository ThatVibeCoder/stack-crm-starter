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
| **Fine, with a check** | The names of Active, Paused and Past | Only the name people see can change for now. The saved name has to stay |
| **Fine, with a check** | The names of your stages | The app can hold your own names, but there's no screen to change them yet, so ask for one |
| **Fine, with a check** | A new field, a new screen, a new number on the board | A new field changes the database, so you'll be asked for a yes |
| **Slow down** | The login, who can see what, how saving works, deleting, importing, anything that emails people or costs money | Ask what could go wrong first, and get a fresh check |
| **Not in this app** | Clients signing in | It needs its own login and its own rules in the database. That is a separate project |
| **Plan it first** | Invoices, syncing email or calendars | Write down what it does and what it costs before anyone builds it |

**For the agent**
- Most colors are at the top of `public/styles.css`, and most of the menu's are at the top of its part. A few are fixed further down, like the board's columns and the menu's plus button when you point at it. Change the ones at the top first, then look for leftovers. Check the words are still easy to read.
- A new field usually touches: a file in `migrations/`, `src/fields.js`, `src/data.js`, the form and page in `public/`, import and export, and tests. The full copy picks up a new field by itself.
- Never put anything private in `public/`, like a client's name, a price for one client, a note or a key. Anyone who can sign in can open the scripts and styles there, even if they're not on your team or you've turned them off. Private things belong in the database.
- **A new table is NOT in the full copy, and `restore-check` won't notice, so a backup would quietly lose it.** Add it to `TABLES` in `src/fields.js`, and to "delete forever" if it holds anything about a person. Then export, restore, and look for it.
- Active, Paused and Past are saved with each client, and the database only accepts those. Change what the screens show, never the saved name.
  They're shown straight from the saved name in many places, so changing one leaves a mix. Put the new names in one shared place and have every screen ask it:
  the menu (`public/views.js`), the add and edit form, the clients list, a client's page and its history, and search. Then look at each one.
- A stage's name is only a name: code asks about its kind, through `public/stages.js`. There's no screen to rename one yet.
- A small file of your own is easier to keep through updates than edits spread over many template files.
- Something the owner decided goes in NOTES.md, with the reason.
