# Start here: build your team's CRM

**If you own the business, read this page only.** The rest is for your AI.

You're getting one place your team signs in to and sees every client: who looks after them, what's done, what's owed and who's behind.
You start from a working app, so nobody builds it from nothing. This is the beginning. Get your team in first, then keep adding to it.

**How to start.** Open a new chat in Claude Code or Codex and paste this:

> Go to https://github.com/ThatVibeCoder/stack-crm-starter and read START-HERE.md. Do step 1 with me, then stop and show me.

After step 1, open every new chat in the app's folder and say "Read START-HERE.md and do the next step."

**Made-up people only until step 6.** Don't type in or import a real client before then, on your computer or online.

| Step | What you'll have when it's done |
|---|---|
| 1. Set up your AI | Your own copy of the app, open on your computer, and an AI that checks its own work |
| 2. Logins and your database | A web address where each person signs in, as owner or staff, with made-up people, in your own Supabase or Neon database |
| 3. Clients | The client list set up your way, still with made-up people |
| 4. Leads | Your leads board, set up your way |
| 5. This month | Every client's work, done out of owed, and who's behind |
| 6. Real clients | Your real clients in it, and your team using it |
| Next | A money page only the people you pick can open, and whatever you want after that |

To try [Content](docs/content.md), open Instagram under Content and choose a made-up post. You can plan posts here and publish them yourself later. Posting starts by hand. Try the [pretend service](docs/content.md#connect-a-posting-service) for free.

**Your part:** look at what your AI shows you, say yes or say what's wrong, make the accounts, and type the passwords yourself.
**Not your part:** code, branches, merging and testing. Your AI handles those and stops for the choices that need your okay. If you see a word you don't know, ask what it means.

**What it costs:** your AI plan, and later your database. Supabase and Cloudflare have free plans to start. Cloudflare asks for a card or PayPal, even on the free plan.
**To make your AI plan last,** use a new chat for each step. If you run out in the middle, start a new chat later and say the same thing. Your AI writes down where you are.

---

# For your AI

The owner is new to code and doesn't want to learn it to use this. Explain things in one plain sentence. When there are accounts to make, give one click at a time.
These are goals and checks, not a script. You choose how.

**`AGENTS.md` is how you work here.** Read it first, in every chat. It has the checking line and the merging line, and every change goes through both without the
owner asking. The pictures: [checking line](docs/pictures/checking-line.png), [merging line](docs/pictures/merging-line.png), and
[software factory](docs/pictures/software-factory.png), which is the whole loop. If a picture and `AGENTS.md` differ, `AGENTS.md` is right.

**At the end of each step:** leave something open for them to look at, say what they should see, say what was checked, who checked it and what wasn't. Write where you are
in `NOTES.md`. Then stop for their yes. A yes covers one step.

**Keep it cheap.** One builder and one fresh checker is enough. Read what the step needs, and build only what they asked for.

**Never:** put a real client in the app before step 6, or in the code, a test, GitHub or a chat at any time. Never ask them to paste a password or a database address to you. Never
loosen a check to get past an error.

## Step 1. Set up your AI

**Goal:** their own private copy, running, and an AI that follows both lines from any folder they work in.

1. **Get the app.** The README has the steps, and what to install first. Put the folder somewhere it will stay, never a temporary one, and put it in their own **private** GitHub repo.
   GitHub is the backup, like Google Drive for the app's code.
2. **Run it and let them look before you run any tests.** `npm start`, then show them **Dashboard** and the **Leads** board as **Olive Owner**, and again as a staff person. Staff see their own tasks and clients behind first. Renewals show the earliest dates first. Try the arrows next to Leads, Clients and Task list to hide or show their views. The section you're in stays open.
   In **Agent teams**, open an example team and try the map. Choose **Automations** to see jobs.
   On a fresh local copy, open **Meetings**. One of the three sample calls has two promises. One is already on the task list.
3. **Fill in `BUSINESS.md`** together, one question at a time.
4. **Do they work from a company folder too?** Follow `docs/your-company-folder.md` so an agent opened there uses the same two lines. Show them what you'll add, and keep what they have.
5. **Do they have agent teams?** `docs/your-company-folder.md` says how to show them on the app's **Agent teams** page. It has examples until then.
6. **Is there something they already built,** like a tracker or a dashboard? Ask for its column names, with no real clients in it, and save them in `NOTES.md`. Steps 3 and 5 use them.
7. **Make the task list.** Put steps 2 to 6 under "Next" in `NOTES.md`, split into small pieces.

**Prove it:** `npm test` ends with `fail 0`, and skips nothing (Windows always skips one). Then have them open a new chat, in each folder they work in, and ask "How do you make a change to our CRM?" The answer must name the
checking line and the merging line. If it doesn't, fix that before step 2.

## Step 2. Logins and your database

**Goal:** a practice copy online, with made-up people, where each person signs in with a code sent to their email, as owner or staff.

The login is already built. It's Cloudflare's, and the database is Supabase or Neon. Don't swap in another login: it's the most sensitive part of the app.

1. **Follow `SETUP.md`, steps 2 to 7.** The owner makes the accounts and types every password and address, in their own Terminal window. Some commands refuse to run for you, on purpose.
   On Supabase, also open the Data API page under **Integrations** and turn **Enable Data API** off. The app doesn't use it, and off is one less way in.
2. **Two levels.** Go through this table with them, and write their answer in `NOTES.md`:

| | Owner | Staff |
|---|---|---|
| See and change clients, leads, meetings, tasks and this month's work | Yes | Yes |
| See what a lead is worth | Yes | **Yes** |
| Change business details, stages, plans or setup steps, import, export, manage the team, delete forever | Yes | No |

   **Nothing about money is locked from staff yet.** So leave out what clients pay, and leave a lead's value blank, until there's a money page.
3. **Try to break in.** Hiding a button isn't a lock: the server has to say no. With a second email signed in as staff, open the owner-only addresses, and send the owner-only requests in
   `src/api.js` straight to the server, with the header `x-client-board: 1`. Then try signed out, try an email that isn't on the team, and turn a person off while they're signed in. Do it on this
   computer yourself. On the practice address, give the owner short steps, because the sign-ins are theirs.

**Prove it:** every row of the table in `SETUP.md` step 7, and a fresh checker that tries the same break-ins without seeing your results.

**If a code email never arrives:** check that the person is on the list in Cloudflare, then spam. The sender is `noreply@notify.cloudflare.com`.

## Step 3. Clients

**Goal:** the client list says what this team needs, and no more.

Most of it is there: who looks after each client, their plan and their dates. Compare it with the column names from step 1, name what's missing, and ask which ones they'd really miss. Add only those, one
at a time. A new field changes the database, so it needs their yes.

**Prove it:** add, change, trash and restore a client. Export a full copy, run `npm run restore-check` on it, and find the new field in there. Publish it to practice, and look at it there as staff.

## Step 4. Leads

**Goal:** the board matches how they sell.

Ask what their stages are called. The owner sets them on Settings (their name, at the bottom of the menu), under Lead stages: rename, add, move and remove. Nothing to build. Don't polish here: step 5 matters more.

The owner can open **Settings > New client setup** and put one step on each line. The button on **Task list** takes them there too. Clear the list to turn it off.
A win that makes a new client adds those tasks once. A lead matched to a current client keeps that client's tasks.

**Prove it:** drag a card and refresh. Move a new lead to the won stage (Won until you rename it), move it back and win it again. Check for one client and one set of tasks.
Open **Meetings** on the lead or client. Add a call with one promise per line. Press **Make task** and open the meeting from that task.

## Step 5. This month

**Goal:** they look at the page for ten seconds and know who's behind.

It's built: plans, each client's month, done out of owed, and ticking work off. Don't build a second one. How it counts is in `docs/how-its-built.md`.

1. **Put in their plans,** with what each one owes a month, like 5 blogs and 3 Google posts. Open **This month**, then **Plans**. Only an owner can change plans.
2. **Make a few made-up clients like theirs:** one on track, one behind, one in the last month, one just started.
3. **Explain "behind",** and ask if it fits. Red means work is left from an earlier month, or it's the last 7 days of the month and they're behind pace. Before that, being under pace shows in grey.
4. **Show them how to add tasks without filling in cards.** Their plan adds the regular work. For extras, open **This month**, choose the client’s name, press **Add tasks** and paste one task per line. On this computer, `npm run crm` also lets you do it when
   they say it, like "mark the second blog done for Ada Lark". That command doesn't reach the online copy.

**Prove it:** count one client by hand. Then a fresh checker opens the page with no explanation and says, for each client, who has them, what's done out of owed, and who's behind.

## Step 6. Real clients

**Goal:** the team stops using the old tracker, and nothing gets lost on the way.

Start only when steps 2 to 5 are proven on practice. Read them what the database's free plan leaves out (`SETUP.md` step 3) and let them pick a plan. Then `SETUP.md` step 8, which the owner types.
Do the break-ins from step 2 again on the real address. Then five clients, then a week, then the rest. The old tracker stays as it is until that week is over.

**Prove it:** the five clients match the old tracker, a full copy passes `npm run restore-check`, and an email that isn't on the team can't get in.

## Next, one piece at a time

Put these on the task list and let the owner pick the order.
- **Money.** Its own page, an extra click away, that only the people they pick can open. The server must refuse everyone else, in lists, search, history and exports. Settle who, by name, before you build.
- **Anything else they ask for.** Say what done looks like, build one piece, and send it through both lines.

**Stop and get a person when** the same step fails three times, something costs money they didn't expect, or you're not sure who can see something. Write down the exact words on the screen, never a password.
