# How the app looks
For whoever changes a screen. This is the look it has now and why. The owner's own taste wins: write what they choose in NOTES.md.

**The idea:** quiet screens where the work stands out. Color means something, like late, behind or done. It isn't decoration.

- **Colors and lines** are names at the top of `public/styles.css`, and the menu's at the top of its part. Use a name before adding a new color.
- **Cards** are white, on a light gray page, with rounded corners (`--round`) and a rim you barely see. Each main number gets its own card. Only things that float, like an open list, get a shadow.
- **Buttons:** one blue, fully rounded button for the main thing on a screen. The rest are white. Links in a card's header are gray until you point at them.
- **Light and dark:** every color has a name at the top of `public/styles.css`, with a light and a dark value. Use the names, never a color code, and look at both. The button at the top right changes it, and `public/look.js` remembers.
- **Icons** are all in `public/icons.js`. Solid ones are places in the menu, lines are for everything else. Draw a new one to match its neighbors.
- **The leads board:** a column is its stage's color at the top, fading into the page. The ring in its heading fills up toward won. On a card the name comes first, then the next step, then one line of facts that never move: money, source, and the date at the right. Late and today are the only dates with a color. A new lead starts as a name typed at the end of a column.
- **This month** is one list in groups, with who needs help first. Each piece of a bar is one task: done, would be done by now at an even pace, or still to come. A group stays the same while the page is open, so a row doesn't jump as its tasks are ticked.
- **People** on the team are a small round mark with their initials (`face` in `public/ui.js`), always with the name beside it.
- **Status and dates** are plain words in their color (Late, Today, Behind, Done), with no tinted box behind them. Always a word, never color alone.
- **The menu** floats: a rounded bar off the edge of the window. Its icons are solid in the light look and outlines in the dark one, from the same drawings. Closed, it is a strip of icons that opens over the page. The icons and the page don't move when it does, so a place's links open under it only when it's clicked.
- **Spacing** goes in steps of 4. Things in a column share a left edge.
- **Every size:** the page fills a wide screen, and on a phone the page itself never scrolls sideways. Wide things, like the leads board, the Settings tabs and a table, scroll inside their own box.

Look at a change at 390, 1440 and 2000 wide before you call it done.

## Worth reading for a bigger redesign
All public on GitHub. Learn from them. Adding a package or installing a skill needs the owner's yes.

| Repo | Open it for |
|---|---|
| [web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines) | focus, keyboard, touch, loading and forms |
| [shadcn/ui](https://github.com/shadcn-ui/ui) | how good menus, tables and forms are put together |
| [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) | how well-known apps are styled. Borrow the system, never a name, logo or words |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | when something should move, and how |
