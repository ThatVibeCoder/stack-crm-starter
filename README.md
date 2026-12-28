# Client Board

A whole CRM for a small team: the screens people see, and the part behind them that saves your leads and clients.

**What works today:** trying it on your own computer with made-up people.
**Not ready yet:** the guided setup, and putting it online for your team. Don't put real clients in it yet.

- **You bring** your own accounts. To try it, that's only GitHub, for your copy of the code. Later you'll also need a place to run it and a database. They're yours, and so are any bills.
- **GitHub holds** the code and the made-up people. Never put clients or passwords there.

## Try it

1. **Install Node first.** Get the version marked LTS from [nodejs.org](https://nodejs.org). The app needs 22.12 or newer.
2. **Make your own copy.** On this page in GitHub, choose **Use this template**, then **Create a new repository**, and pick **Private**.
3. **Bring it to your computer.** On your new copy's page, choose **Code**, then **Open with GitHub Desktop**, and follow what it says. It's a free app from GitHub.
4. **Open a terminal in that folder.**
   - **Mac:** open the Terminal app. Type `cd` and a space, drag the folder from Finder into the window, and press Return.
   - **Windows 11:** open the folder in File Explorer, right-click an empty spot, and choose **Open in Terminal**.
   - **Claude Code:** open the folder in it and ask it to run the app. You can skip step 5.
5. **Type `npm start` and press Return.** The first time, it installs what it needs. Then the app opens in your browser.

Leave that window open while you use the app. To stop it, press Control and C.

If Windows says that running scripts is disabled, type `npm.cmd start` instead.

## Where your data lives

For now, everything you add is saved on your computer, inside the app's own folder. It isn't on GitHub.

- **If you download a newer copy** into a new folder, it starts again with the made-up people. What you added is still in the old folder.
- **If you delete the folder,** what you added is gone.

## Checking it

`npm test` checks that everything works. It needs Google Chrome or Microsoft Edge.

[SETUP.md](SETUP.md) has the steps for going online. They're unfinished and nobody has tried them, so wait for now.
