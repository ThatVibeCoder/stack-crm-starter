# Changing the app
For the owner. Say what you want in plain words. Claude or Codex does the work.

**How to ask:** say what you see now, what you want instead, and who it's for. One change at a time.
- "Make the menu dark green."
- "On a client's page, I want to see when we last called them."
- "Staff shouldn't see what a lead is worth. Only me."

Then look at it on your own computer before it goes live. If it isn't right, say what's wrong. "Undo that" works too.

| | Examples | What to expect |
|---|---|---|
| **Go ahead** | Colors, words, the order of things, a new shortcut in the menu | Quick. Look at it on your computer and phone |
| **Fine, with a check** | A new field, a new screen, a new number on the board | A new field changes the database, so you'll be asked for a yes. It goes on practice first |
| **Slow down** | The login, who can see what, how saving works, deleting, importing, anything that emails people or costs money | Ask what could go wrong first. Get a fresh check, and try it on practice with made-up people |
| **Not in this app** | Clients signing in | It needs its own login and its own rules in the database. That is a separate project |
| **Plan it first** | Invoices, syncing email or calendars | Write down what it does and what it costs before anyone builds it |

**For the agent**
- Colors are at the top of `public/styles.css`, and the menu's own are at the top of its part. Change the color there, never screen by screen. Check the words on it are still easy to read.
- A new field usually touches: a file in `migrations/` and `src/changes.js`, `src/fields.js`, `src/data.js`, the form and page in `public/`, import, export and the full copy, and tests. Miss the full copy and a backup loses it.
- A small file of your own is easier to keep through updates than edits spread over many template files.
- Something the owner decided goes in NOTES.md, with the reason.
