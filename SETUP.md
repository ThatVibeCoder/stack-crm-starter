<!-- DRAFT, December 28, 2026. `npm run check`, `practice:setup` and `real:setup` are planned, not built. Nobody has done steps 3 to 7. -->
# Setting it up

Easiest: open this folder in Claude Code and type `/setup`, or in Codex and type `$setup`. It takes you through this page one
step at a time. You can stop anywhere: do the same thing next time and it carries on.

**What you'll have:** a web address where your team signs in with their email and sees your leads and clients. The accounts,
the database and any bills are yours.

**You need:** a GitHub account, a Cloudflare account, a Neon account, and Claude Code or Codex. Cloudflare asks for a card, even on
its free plan. If a screen shows a price, stop and read it before you agree.

**What has been checked:** everything on your own computer. **Not steps 3 to 7.** They come from the companies' own guides,
read on December 28, 2026. Buttons may have moved. If a screen doesn't match, stop and ask Claude or Codex to look up the
current page.

**Where am I?** `npm run check` says what's done and names the next step. It changes nothing.

## 1. Try it on your computer
Run `npm start`, then `npm test` in a second window. Click around: these are made-up people, so you can't break anything.
**You should see:** the board opens, and the tests end with `fail 0` and `skipped 0`.

This is a fine place to stop for the day.

## 2. Say what your business is
Claude or Codex asks a few questions and writes the answers in [BUSINESS.md](BUSINESS.md): your name, what you sell, how a
lead becomes a client, and who's on the team. No clients in it.

## 3. Make your databases, at Neon
A database is where your leads and clients are kept. You make two: one for practice, one for real.
1. Sign up at [console.neon.tech](https://console.neon.tech). The free plan doesn't ask for a card.
2. Choose **New Project**. Name it `practice`, pick the region nearest you, leave **Postgres database** on and **Neon Auth** off, then **Create project**.
3. Choose **Connect**, leave **Connection pooling** on, and copy the address. It starts with `postgresql://`.
4. Save it in your password manager, named "practice".
5. Do 2 to 4 again, with the name `real`.

**Each address has its password in it.** Paste it only in your own Terminal window, when a command asks. Never in a chat, a file or
GitHub. If Neon offers to connect to Claude or Codex, say no.

## 4. Make your Cloudflare account
Cloudflare runs the app and checks who may come in.
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Open **Workers & Pages**. The first visit sets up a name ending in `.workers.dev`, which goes in your web address. To pick your own,
   select **Change** next to **Your subdomain**. If you already have an app at a workers.dev address, leave it alone: changing it changes that app's address too.
3. Open **Zero Trust**. Choose a team name and the **Free** plan, and enter a card.
4. **Zero Trust > Integrations > Identity providers > Add new identity provider > One-time PIN.** This emails your team a code to sign in with.

## 5. Put practice online
Claude or Codex has a fresh agent check the app, then saves it to git. Then, **in your own Terminal window**, not inside Claude Code or Codex:
```
npm run practice:setup
```
It asks for the practice database's address (nothing shows as you paste), your email, your name and your business name. Then it:
1. fills the database, and puts the app online, closed to everyone
2. waits while you turn on the login:
   - **Workers & Pages > stack-crm-practice > Access > Protect this Worker behind Access.** Choose **All traffic**, then **Cloudflare account**, then **Apply Access**.
     Only this one: "Protect all Workers" would put a login on your other sites.
   - **Zero Trust > Access controls > Applications > Edit** on the new one. Change its policy: action **Allow**, include **Emails**, and list
     each teammate's exact email. Not "Email domain" with gmail.com: that lets in everyone with a Gmail address. Make sure **One-time PIN** is on.
3. connects the app to that login, puts it online again, and checks that a stranger is turned away

**You should see:** "a signed-out visitor is sent to the login page". Your browser opens twice, to allow each publish. If it
stops, run the same command again: it skips what's done.

**Now check it,** at the address it shows. Made-up people only.

| Do this | You should see |
|---|---|
| Open the address in a private window | The sign-in page, never the board |
| Try an email that isn't on the list | No code arrives (the page says one was sent either way) |
| Add an email to the list in Cloudflare but not on the Team screen, and sign in with it | "not on this team" |
| Sign in as someone on your staff | No Import, Export or Team |
| Drag a card, then refresh | It stays |
| Turn off wifi, drag a card | A message, and the card goes back |
| Trash a client with notes, then restore it | It's back, notes too |
| Clients, Export, Full copy. Then `npm run restore-check -- path/to/the/file.json` | "Everything in this file can be restored", and counts that match the Clients and Leads screens |
| Add a client called TEST ZEBRA | It's in practice. After step 6, check it is not in real |

## 6. Put the real one online
The same, with the real database's address, once everything in step 5 passes. Save to git first, or it stops. It also asks you to
type `yes, change the real one`. If it says this computer has another Cloudflare sign-in, run the command it shows you, then try again.
```
npm run real:setup
```
Turn on the login for **stack-crm-real** when it waits, the same way.

## 7. Check the real one
Use made-up people. All of these, and all of step 5's, have to pass before a real client goes in.

| Do this | You should see |
|---|---|
| Open the address in a private window | The sign-in page, never the board |
| Try an email that isn't on the list | No code arrives (the page says one was sent either way) |
| Add an email to the list in Cloudflare but not on the Team screen, and sign in with it | "not on this team" |
| Sign in as someone on your staff | No Import, Export or Team |
| Look for TEST ZEBRA | It isn't here |
| Add a made-up client, and refresh | It stays |

Take the extra email off the list, and put the made-up client in Trash. **Now add your real clients.** Start with five.

## Looking after it
- **Updating the app:** practice first, then real. If there is a database change, run `npm run real:db` first, then
  `npm run real:deploy`. The app stays closed if it is newer than its database, and the publish stops if a change is waiting.
  Publishing asks for the address only the first time, or after you've run a database command. If you have a new database, or
  changed its password, run `npm run real:new-address` instead.
- **Every Friday:** Clients, Export, Full copy. Run `npm run restore-check -- path/to/the/file.json` on it right away, and
  compare its client and lead counts with the top of the Clients and Leads screens, and with Trash. Keep it somewhere private, outside your database company and GitHub.
- **Once a month:** ask Claude or Codex to update the packages, and try the update on practice first.
- **Someone leaves:** take their email off the list in Cloudflare, and turn them off on the Team screen. Turning them off
  works at once, even if they're still signed in. If they ever had the real database's address, change its password at the
  database company, then run `npm run real:new-address` and paste the new one.
- **Backups have real clients in them:** `real:db` saves one before it changes anything, in a folder called `stack-crm-backups` in your
  home folder. Only you can open it, and the command prints where it is. Don't move it into the app's folder or let an agent
  read it. If this computer is lost, so are these, so keep a copy somewhere else private. Delete the ones you don't need.

## Getting data back
1. **One client or lead:** the Trash screen.
2. **Everything, to an earlier time:** your database company does this, and how far back depends on the plan: 6 hours on Neon's free one. This throws away
   everyone's work since then, so export a full copy first. Ask Claude or Codex to look up Neon's current page for restoring, and do the clicks yourself.
   If the app then says it is newer than its database, run the command it shows you.
3. **From a Friday copy, or a backup, into a new empty database:** run `npm run restore-check -- path/to/the/file.json`. It checks that
   everything in the file can be restored, and writes a `.sql` file in `stack-crm-backups` in your home folder. It can't tell if someone was missing from the
   file to begin with, so compare the date and the counts it prints with what you expect. Then run `npm run real:db` on the new
   database, and the `real:load` command that restore-check printed. It never goes into one that already has a business in it.
   Last, run `npm run real:new-address` and paste the NEW database's address. Until then the app still uses the old one.
   Then delete the `.sql` file: it has every client in it.
