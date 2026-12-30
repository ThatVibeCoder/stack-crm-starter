---
name: update
description: Brings a newer version of the Stack CRM template into this copy, keeping the owner's own changes and data. Use when the owner says "update the app", "is there a newer version" or "get the latest fixes".
---
# Update the app

The template never updates this copy by itself. This brings in only what changed between two of its numbered versions.
Stop at the first step that fails, and say so in plain words.

1. **Start clean.** `git status --short` must be empty: save first. If `origin` is ThatVibeCoder/stack-crm-starter itself, stop:
   this folder is the template, so put it in the owner's own repo first.
2. **See what's new.** `version` in package.json is what this copy has. Get the numbered versions:
   ```
   git fetch --no-tags https://github.com/ThatVibeCoder/stack-crm-starter "+refs/tags/v*:refs/template/v*"
   git for-each-ref --sort=-version:refname refs/template
   ```
   No version there with this copy's number? Stop: it's from before numbered versions, so it can't be updated this way.
   Already the newest? Say so and stop.
3. **Ask first.** Read the newer parts of CHANGES.md (`git show refs/template/vNEW:CHANGES.md`). Tell the owner what they get,
   whether the database changes, and any new package or cost. Wait for a yes.
4. **Keep a way back.** If there is anything in the app they'd miss, have the owner download a full copy: Clients, Export, Full copy.
   Never open it.
5. **Bring it in.** Make a `.tmp` folder if there isn't one. OLD is this copy's version, NEW is the newest:
   ```
   git diff --binary --output=.tmp/update.patch refs/template/vOLD refs/template/vNEW -- . ":(exclude)BUSINESS.md" ":(exclude)NOTES.md"
   git update-index -q --refresh
   git apply --3way --index .tmp/update.patch
   ```
   To give up at any point before step 8, `git reset --hard` puts everything back as it was in step 1.
6. **Both changed the same lines?** Git says so, and marks the spot in the file. Read both sides and why, then:
   - looks and words: the owner's stay
   - lists, such as `src/changes.js`: keep both, the template's first
   - the login, saving, or who can see what: the template's stays, and put the owner's change back on top of it only if it's safe
   - can't have both? Ask the owner, in plain words, with your pick
   Then check that nothing is left: `git diff --check`, and no `<<<<<<<` in any file.
7. **Test it.** `npm ci`, then `npm test`. Then `npm start`, and look: the owner's own changes are still there, and the counts at the
   top of Clients and Leads are what they were. Have someone who didn't do this check it, the way AGENTS.md says.
8. **Save it.** Commit it all as one change, and add a dated line to NOTES.md: from which version, to which, and anything you had to choose.
   It isn't live until the owner puts it live: practice first, and the database before the app.
