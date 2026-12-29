# Stack CRM

A simple CRM for a small team. You get both parts: the screens people see, and the part behind them that saves your leads and clients.

**This is an early version, for trying out with made-up clients.** The first full release will be a fresh copy to download, not an update to this one.
What you change or add here won't move over by itself.

**What works today:** trying it on your own computer with made-up people.
**Not ready yet:** the guided setup, and putting it online for your team. Don't put real clients in it yet.

- **You bring** your own accounts. To try it, that's only GitHub, for your copy of the code. Later you'll also need a place to run it and a database. They're yours, and so are any bills.
- **GitHub holds** the code and the made-up people. Never put clients or passwords there.

## Already downloaded it? Try it on your computer

Install Node first (step 1 below), and open a terminal in the app's folder (step 5 below). You don't need GitHub for this.

1. Type `npm start`. The first time, it installs what it needs. The app opens in your browser with made-up people.
2. To see this month's work, choose **This month** in the menu. From a second terminal, these do the same on this computer's copy:
   - `npm run crm -- month` shows everyone, whoever is behind first.
   - `npm run crm -- month "Ben Moss"` shows one client's tasks.
   - `npm run crm -- done "Ben Moss" "Blog 5"` marks one done.
   - `npm run crm -- add "Ben Moss" "Fix contact form"` adds one.
3. To stop the app, press Control and C in the first terminal.

If another program is using the app's usual address, the app picks the next free one and says so. Open the address after `Ready:`.

## Try it

You need a Mac with macOS 13.5 or newer, or a PC with Windows 11.

1. **Install Node first.** Get the version marked LTS from [nodejs.org](https://nodejs.org). The app needs 22.12 or newer.
2. **Install GitHub Desktop** from [desktop.github.com](https://desktop.github.com), and sign in with your GitHub account. It's free.
3. **Make your own copy.** On this page in GitHub, choose **Use this template**, then **Create a new repository**, and pick **Private**. If Claude Code or Codex already downloaded this one for you, ask it to put it in your own private GitHub repo, and skip step 4.
4. **Bring it to your computer.** On your new copy's page, choose **Code**, then **Open with GitHub Desktop**, and follow what it says.
5. **Open a terminal in that folder.**
   - **Mac:** open the Terminal app. Type `cd` and a space, drag the folder from Finder into the window, and press Return.
   - **Windows:** open the folder in File Explorer, right-click an empty spot, and choose **Open in Terminal**.
   - **Claude Code or Codex:** open the folder in it and ask it to run the app. You can skip step 6.
6. **Type `npm start` and press Return.** The first time, it installs what it needs. Then the app opens in your browser. If it doesn't, open the address shown after `Ready:`.

Leave that window open while you use the app. To stop it, press Control and C.

**If Windows says that running scripts is disabled,** type `npm.cmd` wherever this page says `npm`, like `npm.cmd start`.

## Make it yours

Open the folder in Claude Code or Codex and say what you want in plain words, like "make the menu green". [Changing the app](docs/changing-the-app.md) says what's safe to change and what needs care.

## Where your data lives

For now, everything you add is saved on your computer, inside the app's own folder. It isn't on GitHub.

- **If you download a newer copy** into a new folder, it starts again with the made-up people. What you added is still in the old folder.
- **If you delete the folder,** what you added is gone. Files you exported and saved somewhere else stay where you put them.

## Checking it

Run `npm start` once first, because it installs what the tests need. Stop the app, then type `npm test`.

The tests that click through the screens need Google Chrome or Microsoft Edge. If neither one opens, they're skipped, and the end of the list says how many. On Windows one test is always skipped, because it's only for Macs.

[SETUP.md](SETUP.md) has the steps for going online. They're unfinished and nobody has tried them, so wait for now.

## Using it and sharing it

It's free to use and change for your business, and you can pass it on. Keep [LICENSE.md](LICENSE.md) with every copy. You can't use it to offer a product that competes with this one, like selling it as your own CRM. LICENSE.md is what counts; this is only the short version.
