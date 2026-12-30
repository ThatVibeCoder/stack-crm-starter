# Putting it online

Do this in order. You make two copies: **practice** (made-up people) and **real**. Do all of practice first. No real client goes in before step 8.

**What has been checked:** on December 29, 2026 one owner did steps 2 to 6 on new, real Supabase and Cloudflare accounts, signed in, and
saved a lead. The same owner put the real copy online with step 8, signed in, and found it empty and separate from practice. Every row
in step 7 passed online too, with a second person signed in as staff. All of it was with made-up people. Buttons move. If a screen doesn't
match, stop and ask Claude to look up the current page.

**Have ready:** your email open for sign-in codes, your password manager, and a card or PayPal. Cloudflare asks for one in step 5, with a billing
address, even on the free plan.

**Cost:** Cloudflare's free plan covers a small team (its login is free up to 50 people). The database company's price is extra.
If a screen shows a price above $0, stop and read it before you agree.

## 1. Try it on your computer
Run `npm start` and look around. Stop it with Control and C, then run `npm test`.
**You should see:** the sign-in page with made-up people. If the browser doesn't open, open the address after `Ready:`. Choose **Olive Owner** to open **Dashboard**, then **Leads** to see the board. The tests end with `fail 0`. Windows always skips one test, because it's only for Macs. Without Google Chrome or Microsoft Edge, or without Git, more are skipped.

## 2. Make a Cloudflare account
Sign up at [dash.cloudflare.com](https://dash.cloudflare.com). Don't sign this computer in: each publish opens the browser,
asks you to allow it, and deletes that sign-in when it ends.

**Put only one copy of this app in a Cloudflare account.** Setting it up for another business? Use a different Cloudflare account.
Two copies start out with the same names there. If a publish ever says "already has a database" about an app that isn't this one, stop.
Don't run `practice:new-address` or `real:new-address`: it would replace that app.

## 3. Choose your workers.dev name, then make two databases
Open the [Cloudflare dashboard](https://dash.cloudflare.com) and go to **Compute > Workers & Pages**. The first visit makes a name that
goes in every address you publish. Don't see it? Reload the page once. It's under **Account details**, next to **Subdomain**, and the
pencil changes it. If you already have a live app at a workers.dev address, leave the name alone: changing it changes that app's address too.
**You should see:** a name ending in `.workers.dev`. Without one, step 4 stops and sends you back here.

Now the databases. Pick **one** company, Supabase or Neon, and make two new projects there: one for practice, one for real. Each
project comes with an empty database. Supabase has been tried with this app online. Neon has only been tried from a computer.

**Supabase**
1. In the [Supabase dashboard](https://supabase.com/dashboard), make a new project. Use a long password of only letters and numbers, and
   save it in your password manager now: Supabase doesn't show it again. A new project takes about 5 minutes to start, and until then
   there is no address to copy.
2. Open the project, select **Connect** at the top, and choose **Session pooler**. Copy that address.
3. Put your password in place of `[YOUR-DATABASE-PASSWORD]`, brackets too.

**You should see:** an address with `.pooler.supabase.com:5432` in it, and a name that starts with `postgres.` and a code. Don't use
**Direct connection**: without a paid add-on many home connections can't reach it. Don't use **Transaction pooler** (it ends in `:6543`).

**Neon**
1. In the [Neon console](https://console.neon.tech), make a new project.
2. Select **Connect**, and turn **Connection pooling** off. Copy that address. The password is already in it.

**You should see:** an address with `.neon.tech` in it, and no `-pooler`.

Do the same for the second project. Save both addresses in your password manager, marked practice and real. Never put one in a file here, in
GitHub or in a chat.

**Before real clients go in,** read what the free plan leaves out. On December 28, 2026, [Supabase's](https://supabase.com/pricing) had no
automatic backups and paused a project after a week without use. [Neon's](https://neon.com/docs/introduction/plans) could go back 6 hours at most,
and stopped until the next billing period if that project's free computing time ran out.

## 4. Fill the practice database and publish it, closed
```
npm run practice:db
npm run practice:owner
npm run practice:deploy
```
You run all three yourself, in your own Terminal window (README, "Get your own copy", step 5, shows how to open it in the app's folder). The last one
refuses to run inside Claude Code or Codex, because practice and real share one Cloudflare account.
Each asks you to paste the practice database's address: the whole line, not only the password. Nothing shows as you paste. The middle one also asks for the email
you'll sign in with, your name and your business name. The last one opens your browser to sign in to Cloudflare, and stores the address there, where only the app can use it.
**You should see:** an address ending in `workers.dev`, and "refusing everyone". That's right. With no login set up, the
app is closed to everybody, you too. If you open it, it says the login isn't set up yet.

**It says the password is wrong?** Something else was probably on your clipboard. Copy the address from your password manager again, then
paste it straight away.

## 5. Turn on Cloudflare's login
1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Zero Trust** and choose the **Free** plan. Check that it says
   **$0/month**. It asks for a card or PayPal, a billing address, and a box that lets Cloudflare charge you if you ever go past the free
   limit of 50 people. Only you can do this part. It may ask for a team name, or pick one for you. Either is fine.
2. **Zero Trust > Integrations > Identity providers > Add new identity provider > One-time PIN.** Without this, people
   need their own Cloudflare account to sign in.
3. **Workers & Pages > client-board-practice > Security > Enable access.** It starts on previews only, so choose **All traffic**. For
   the policy choose **Cloudflare account** for now, then apply it.
   - Protect only this one. Don't use "Protect all Workers": it would put a login on your other sites.
   - Don't choose "Email domain" with gmail.com. That lets in everyone with a Gmail address.
4. **Zero Trust > Access controls > Policies**, then **Configure** on the new one. Action **Allow**, include **Emails**. List
   your own email first, the one you gave `practice:owner`, or you lock yourself out. Then each teammate's exact email. Save.
5. **Zero Trust > Access controls > Applications**, then open the new one. Under **Login methods**, add **One-time PIN**. Save.

**You should see:** the address now shows a Cloudflare sign-in page that offers to email a code.

## 6. Tell the app about the login
Copy the tag and the team name for your AI, and it puts them in `wrangler.jsonc` for you. You run the command in part 3 yourself.

1. On that same application, under **Additional settings**, copy the **Application Audience (AUD) Tag**. In
   `wrangler.jsonc`, put it in place of `PASTE-PRACTICE-AUD`.
2. Find your team name in **Zero Trust > Settings**. It's also in the address of the sign-in page. Put `https://your-team-name.cloudflareaccess.com` in place of
   `PASTE-TEAM-DOMAIN`, in both spots, with no slash at the end.
3. Run `npm run practice:deploy`. There is nothing to paste this time: Cloudflare still has the address.

**You should see:** "a signed-out visitor is sent to the login page". Open the address, sign in with the emailed code, and
Dashboard offers to add your first lead, client or task. Your name is at the bottom of the menu. Neither the tag nor the team name is a password, so both are fine to save to GitHub.

**It stays on "Opening..." right after publishing?** The new version is still reaching everywhere. The page tries again by itself. If it doesn't open, wait a minute and choose **Try again**.
**It still says the login isn't set up?** The code worked, but part 3 hasn't finished. Run it again, then refresh.
**It says the database couldn't be reached?** In Cloudflare open **Workers & Pages > client-board-practice**, then its live logs, and start them.
Refresh the app, and open the newest line. It says why, with the address hidden, so it's safe to show Claude.

## 7. Check practice
Use made-up people only.

| Do this | You should see |
|---|---|
| Open the address in a private window | The sign-in page, never Dashboard |
| Try an email that isn't on the list | No code arrives (the page says one was sent either way) |
| Add an email to the login list in Cloudflare but not on the Team screen, and sign in with it | "not on this team" |
| On the Team screen, add a second email of yours as staff. Add it to the login list in Cloudflare too. Sign in with it | No Import, Export or Team |
| Add a made-up lead, drag its card, then refresh | It stays |
| Turn off wifi, drag a card | A message, and the card goes back |
| Trash a client with notes, then restore it | It's back, notes too |
| Clients, Export, Full copy. Then `npm run restore-check -- path/to/the/file.json` | "Everything in this file can be restored", and client and lead counts that match the top of the Clients and Leads screens. Don't run the load command it prints: this file is practice. Delete only the generated .sql file it names after the check. Keep the full copy. |
| Add a client called TEST ZEBRA | It's in practice. Step 8 has you check that it is not in real |

## 8. The real one
Only when every row in step 7 passed (for TEST ZEBRA, that it's in practice) and START-HERE.md steps 2 to 5 are done. These are the same commands you ran for practice, and one owner has run them on real accounts, with made-up people only.
**You type these yourself**, in your own Terminal window, not inside Claude Code or Codex: they refuse to run there. Each asks for
the real database's address, and to type the whole line `yes, change the real one`. Each publish runs every test first, which takes a few minutes. Red lines partway through are normal if it ends with `fail 0`. If `real:deploy` says this computer has another Cloudflare sign-in,
run the command it shows you, then try again. You'll sign in again next time another project needs it. `real:db` also asks for the practice one, to check it had the changes first.
If this folder uses git, save your work first, or the last command stops. If it doesn't, that command keeps a copy of this
version of the app in `backups/app-<date>`.
```
npm run real:db
npm run real:owner
npm run real:deploy
```
Then do steps 5 (parts 3 to 5) and 6 again for **client-board-real**. Choose **Cloudflare account** as its policy again and give it its own list of emails. Don't pick
the practice policy from the menu: then anyone you add to practice later gets past the real login too. It gets its own, different AUD tag: in
`wrangler.jsonc`, put it in place of `PASTE-REAL-AUD`. The team name is already filled in. Save to git, run
`npm run real:deploy` again, and do the first five checks in step 7 on the real address. Then check that TEST ZEBRA is **not** there.

**Only when all of that passed, add real clients.** Start with five, and make a full copy that day. Add the rest after a week without surprises.

## Optional automatic posting

Use [the posting guide](docs/content.md#connect-a-posting-service). Practice runs a pretend service. Try a booking there before the owner connects anything real. The checks above cover the CRM. They do not verify live posting or the service bill.

## Photos and videos

[Optional private storage and its cost](docs/content.md#optional-online-storage) are separate for practice and real. Without it you can still plan text posts.

## Looking after it
- **Updating the app:** practice first, then real. If there is a database change, run `npm run real:db` first, then
  `npm run real:deploy`. The app stays closed if it is newer than its database, and the publish stops if a change is waiting.
  Publishing asks for the address only the first time, or after you've run a database command. If you have a new database, or
  changed its password, or you're on another computer, run `npm run real:new-address` instead. When you paste an address, it shows
  the business, the number of clients and the last change in that database. Check they're yours before you type the yes.
  This folder only remembers the last database it published with itself. If you moved the app from another computer since, an
  old address would still be accepted here, so those details are what tells you.
- **Every Friday:** Clients, Export, Full copy. Run `npm run restore-check -- path/to/the/file.json` on it right away, and
  compare its client and lead counts with the top of the Clients and Leads screens, and with Trash. Keep it somewhere private, outside your database company and GitHub.
- A full copy holds the database and a file list. [Save and check media separately](docs/content.md#keep-the-originals).
- **Once a month:** ask Claude to update the packages, and try the update on practice first.
- **Someone leaves:** take their email off the list in Cloudflare, and turn them off on the Team screen. Turning them off
  works at once, even if they're still signed in. If they ever had the real database's address, or it leaked some
  other way, change its password at the database company, then run `npm run real:new-address` and paste the new one. The app can't reach its database until you do, so do both together.
- **Backups have real clients in them:** `real:db` saves one before it changes anything, in a folder called `client-board-backups` in your
  home folder. Only you can open it, and the command prints where it is. Don't move it into the app's folder or let an agent
  read it. If this computer is lost, so are these, so keep a copy somewhere else private. Delete the ones you don't need.

## Getting data back
Before a database restore, stop team access and turn off posting. Remove or revoke the service key and retire the old app before switching over. Check the service and each account for bookings and posts since the backup. They can still go out. Check the [original files](docs/content.md#keep-the-originals) too.

1. **One client or lead:** the Trash screen.
2. **Going back in time** loses everyone's later work. Export a full copy first. A rewind can also bring back old posting permissions. Keep a rewound database isolated. Use it only to recover a full copy for step 3. Never point the app back at it.
3. **From a Friday copy, or a backup, into a new empty database:** run `npm run restore-check -- path/to/the/file.json`. It checks that
   everything in the file can be restored, and writes a `.sql` file in `client-board-backups` in your home folder. It can't tell if someone was missing from the
   file to begin with, so compare the date and the counts it prints with what you expect. Then run `npm run real:db` on the new
   database, and the `real:load` command that restore-check printed. It never goes into one that already has a business in it.
   Last, run `npm run real:new-address` and paste the NEW database's address. Until then the app still uses the old one.
   Posting is off. Unfinished posts from the backup are locked. Check the service before linking accounts and turning posting on again.
   Then delete the `.sql` file: it has every client in it.
