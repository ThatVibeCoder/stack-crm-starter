# Stack CRM

See who needs a call, which clients are behind and what your team promised to do next. Try it on your computer with made-up people before you connect any accounts.

![Dashboard showing what is late, new leads and clients over 12 weeks, and open leads](docs/pictures/dashboard.png)

**[Start here with Claude Code or Codex](START-HERE.md)** to set up your business. Already have the folder? [Try it on your computer](#already-downloaded-it-try-it-on-your-computer).

## What's in it

- **Dashboard** brings overdue tasks, lead follow-ups and clients who need attention into one view.
- **Leads** lets you drag a card to Won to create a client and their setup tasks.
- **Clients** keeps contact details, notes and renewal dates together.
- **This month** shows what each plan includes, what’s done and what’s left from earlier months.
- **Task list** is for extra jobs. Open **My tasks** to see yours.
- **Meetings** keeps notes with the lead or client. Turn a promise into a task with one click.
- **[Content](docs/content.md)** lets you write, preview and review posts for six networks. Post by hand for free or [connect a posting service](docs/content.md#connect-a-posting-service).
- **Agent teams** shows who does what and how a job moves through a team. **Automations** links each job to its latest run. **Executions** shows [what jobs and teams report](docs/your-company-folder.md#report-each-run).
- **Settings** opens from your name at the bottom of the menu. Owners can change the business name, lead stages and setup tasks.

| Leads | This month | Agent teams |
| --- | --- | --- |
| [![Lead cards grouped from New to Won and Lost](docs/pictures/leads.png)](docs/pictures/leads.png) | [![Monthly work by client with overdue items in red](docs/pictures/month.png)](docs/pictures/month.png) | [![Content Team workflow from planning to approval](docs/pictures/team.png)](docs/pictures/team.png) |

## Your two folders

Your company vault holds your business knowledge, departments, agent teams, members and skills. Change them there. This app keeps your client records in its database, holds your automations and shows your teams. [Connect the two folders](docs/your-company-folder.md) when you’re ready.

## What’s been tried

**This is an early version, for trying out with made-up clients.** The first full release will be a fresh copy to download, not an update to this one.
What you change or add here won't move over by itself.

**What works today:** the app on your own computer, and a practice copy online with a Supabase database. An owner and a second person on staff have both signed in there, and every check in SETUP.md step 7 passed, with made-up people.
**Newer, so go slowly:** the real copy, with your clients. It uses the same steps, and one owner has run them on real accounts, with made-up people only. Finish the checks in SETUP.md and START-HERE.md first, then start with five clients.

- **You bring** your own accounts. You need none to try it. GitHub is only for making your own copy of the code there. Later you'll also need a place to run it and a database. They're yours, and so are any bills.
- **GitHub holds** the code and the made-up people. Never put clients or passwords there.

## Already downloaded it? Try it on your computer

Install Node first (step 1 below), and open a terminal in the app's folder (step 5 below). You don't need GitHub for this.

1. Type `npm start`. The first time, it installs what it needs. The app opens in your browser with made-up people. If the browser doesn't open, open the address after `Ready:`. Choose **Olive Owner** to see **Dashboard**. Choose **Leads** for the board.
2. To see this month's work, choose **This month** in the menu. Or leave the app running, open a second terminal in the same folder, and type one of these:
   - `npm run crm -- month` shows everyone, whoever is behind first.
   - `npm run crm -- month "Ben Moss"` shows one client's tasks.
   - `npm run crm -- done "Ben Moss" "Blog 5"` marks one done.
   - `npm run crm -- add "Ben Moss" "Fix contact form"` adds one.

   If it says there are 2 tasks with that name, add `--month` and the first date it shows for the one you mean, like `npm run crm -- done "Ben Moss" "Blog 5" --month 2026-12-17`.
3. To stop the app, press Control and C in the first terminal.

If the app can't use its usual address, it takes the next free one and says so.

## Get your own copy

You need a Mac with macOS 13.5 or newer, or a PC with Windows 11.

1. **Install Node first.** Get the version marked LTS from [nodejs.org](https://nodejs.org). The app needs 22.12 or newer.
   Also install Git from [git-scm.com](https://git-scm.com), and Google Chrome if you don't have it. The checks need both.
2. **Install GitHub Desktop** from [desktop.github.com](https://desktop.github.com), and sign in with your GitHub account. It's free.
3. **Make your own copy.** On this page in GitHub, choose **Use this template**, then **Create a new repository**, and pick **Private**. If Claude Code or Codex already downloaded this one for you, ask it to put it in your own private GitHub repo, and skip step 4.
4. **Bring it to your computer.** On your new copy's page, choose **Code**, then **Open with GitHub Desktop**, and follow what it says.
5. **Open a terminal in that folder.**
   - **Mac:** open the Terminal app. Type `cd` and a space, drag the folder from Finder into the window, and press Return.
   - **Windows:** open the folder in File Explorer, right-click an empty spot, and choose **Open in Terminal**.
   - **Claude Code or Codex:** open the folder in it and ask it to run the app. You can skip step 6.
6. **Type `npm start` and press Return.** The first time, it installs what it needs. Then the app opens in your browser. If the browser doesn't open, open the address after `Ready:`. Choose **Olive Owner** to see **Dashboard**. Choose **Leads** for the board.

Leave that window open while you use the app. To stop it, press Control and C.

**If Windows says that running scripts is disabled,** type `npm.cmd` wherever this page says `npm`, like `npm.cmd start`.

## Make it yours

Open the folder in Claude Code or Codex and say what you want in plain words, like "make the menu green". [Changing the app](docs/changing-the-app.md) says what's safe to change and what needs care.

## Where your data lives

On your computer, the demo saves what you add inside the app folder. Online, practice and real each use a separate database. Keep real client records out of the demo, practice and GitHub.

- **If you download a newer copy** into a new folder, it starts again with the made-up people. What you added is still in the old folder.
- **If you delete the folder,** what you added is gone. Files you exported and saved somewhere else stay where you put them.

## Checking it

Run `npm start` once first, because it installs what the tests need. Stop the app, then type `npm test`. Expect `fail 0` at the end.

Some tests can be skipped, and the end of the list says how many. Windows always skips one, because it's only for Macs. The tests that click through the screens need Google Chrome or Microsoft Edge, and a few need Git, so without those more are skipped.

[SETUP.md](SETUP.md) has the steps for going online. Do practice first, with made-up people.

## Using it and sharing it

It's free to use and change for your business, and you can pass it on. Keep [LICENSE.md](LICENSE.md) with every copy. You can't use it to offer a product that competes with this one, like selling it as your own CRM. LICENSE.md is what counts; this is only the short version.
