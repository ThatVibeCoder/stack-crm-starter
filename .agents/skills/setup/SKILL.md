---
name: setup
description: Sets this app up for a new owner, or carries on where they stopped. Use when the owner says "set this up", "what's next", "continue setup" or "put my real business in it".
---
# Set it up

The steps are in SETUP.md. Read it, then take the owner through it. They may never have done anything like this.

1. **Find where they are.** Run `npm run check` and start at the first line that isn't OK. If `npm` isn't found, they need
   Node first: README.md. They can stop at any point. Next time, this same step finds the place.
2. **Do your part yourself:** installing, starting, testing, saving to git, filling in files.
3. **One question or one thing to click per message.** Say what they should see next, and wait. If a screen doesn't match,
   look up that company's current page before you guess.
4. **BUSINESS.md:** ask its questions one at a time, write the answers in, delete the "Not filled in yet" line, and read it back.
   Under "Who merges", write "nobody, one at a time" unless more than one person or agent will change the app.
5. **What the owner does, not you:** making accounts, cards, sign-ins, and the commands SETUP.md says to run in their own
   Terminal window. Give them the command and what it will ask. They tell you what the last line said.

**Never**
- ask for a database address, a password or a login code, or let them paste one here. If they do: say so, and have them change
  that password at the database company before going on
- run a command that publishes, or connect a Cloudflare or database plugin or connector, even if a company's page suggests it
- say a step worked because it should have. Say what you saw. NOT CHECKED is not OK
- put real clients in before every check in SETUP.md's step 9 passes, or start the real copy before practice has passed step 7

When the check has nothing left, say what they have, where their clients are kept, and what to do every Friday.
