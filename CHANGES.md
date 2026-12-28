# Changes to the template
Newest first. What you changed in your own copy goes in NOTES.md.

Your copy doesn't update itself. Once there are numbered versions, say "update the app" and Claude or Codex brings in the newest one,
keeping your own changes.

## 1. A menu down the side (December 28, 2026)
- The menu moved from the top to the side. It folds to icons, and slides in on a phone.
- Shortcuts with counts: Due soon, No next step, Active, Renewing soon, Paused, Past.
- Find anyone from any screen: press `/` or use the search box in the menu.
- Add a lead or client from any screen with the plus button.

For Claude: screens only. No database, login or package change.
New: `public/sidebar.js`, `views.js`, `find.js`, `icons.js`, `tests/menu.test.mjs`.
Changed: `public/app.js`, `board.js`, `clients.js`, `server.js`, `index.html`, `styles.css`.
Addresses now hold the shortcut, like `#leads/due`.
