# Plan a post

**Posting by hand is free and on by default.** Approval puts a post on the calendar. You can also [connect a posting service](#connect-a-posting-service).

## Try it on this computer

1. Run `npm start` and sign in as the made-up owner. A new local copy starts with two brands, six networks and about a month of examples. Existing copies keep their own work.
2. Open **Content → Instagram**. Choose a brand at the top. To add one, choose **Add brand**, confirm the time zone, then add an account. Saving a handle does not sign you in to a social network.
3. In **Posting times**, choose the account, check days and add a time. The next three openings skip times already booked. You can also pick a date without setting weekly times.
4. Choose **Create post**. It fills the window: write on the left, see the post on the right, as a phone or a desktop shows it. Pick up to five accounts on that brand and network. Each gets a separate post. Add a caption, photos or a short MP4. The network's own settings fold open below, and the posting time is at the bottom. Check the final crop, limits and sound on the network itself.
5. Save a draft or send it to **Review**. Staff can write and edit. Only an owner can reject, approve, move or mark a post as posted. Read the reason under **Rejected**, edit and send it back.
6. Open the post. Check each photo or play the video. Choose **Approve**, check the handle, date and time zone, then approve. Drag on **Calendar** or use **Move**. To change the text, return the post to Review first.

On this computer and practice, try the steps without publishing. Use only made-up examples. On the real copy, check that nobody has posted it yet. Copy the caption, save the files in order and publish once on the right account. Choose **Mark posted** and add the link if you want. A missed time stays in **Needs attention** until you act.

## Connect a posting service

**Try it free first.** On this computer or practice, an owner can open **Settings → Connections** and choose **Connect pretend service**. It uses your made-up accounts. Skip to step 3. Nothing leaves the copy.

1. **Real copy only, after [setup](../SETUP.md#8-the-real-one).** Open **Settings → Connections → Posting service**. Read the price, limits and trial terms before signing up. Follow the links there to connect your social account at the service and find its API key. Use one service and one business per Worker.
2. Choose **Get setup code**. In your own Terminal, in the folder you last published from, run `npm run real:posting-key`. Use the real database address at the hidden prompt, your owner email and the setup code. Check the app name. Sign in to Cloudflare when asked. Paste the full posting key **only at the hidden key prompt**. Never put it in the command, chat, the CRM or a file. The command updates the Worker's secret immediately and leaves posting off. If the code expires, get a fresh one.
3. Refresh **Connections**. Choose **Check accounts**. In **Connected accounts**, add the same handle and platform under the right brand if missing. Back in **Connections**, choose **Link account**. A missing or duplicate match stops setup. Check spelling and reconnect the correct account at the service.
4. Open **Automations**. Choose **Turn on automatic posting**. Existing posts keep their plan. Changing links turns posting off again.
5. Open one post in **Review**. Check the account, preview and time zone. Choose **Approve automatic post** and a time at least two minutes ahead. Read the file warning before you confirm. Media can become public and stay public, even if booking fails. Use **Post by hand** if you prefer.
6. **Booked** means the service confirmed the time and can publish with your computer off. If you see **Check this one**, the booking is uncertain. Choose **Check status** right away. Never submit again. After the time passes, open the post and choose **Check status**. **Posted** means the service confirmed publication. The date shown for verification is when you checked.

After updating the app, refresh every open tab before you turn on automatic posting. An older tab can still say to post by hand.

**Check this one** means it may already be on the way. Never send it again. Use **Check status** to read the original receipt. If the app cannot confirm it, check the service's scheduled, published and failed lists, then the social account. A missing receipt stays locked. The CRM sends each post once. It cannot stop the service repeating a request, or a person posting it again.

**To change or cancel a booking**, use the service. The CRM keeps the original time and locks the card. **Turn off** stops new bookings. **Disconnect** also clears the links. Neither takes back a request already sent. Check old bookings there before replacing a key. To remove the secret, get a fresh setup code and run `npm run real:posting-off` yourself. If removal fails, revoke the key at the service and check which other apps use it.

After a [restore](../SETUP.md#getting-data-back), all unfinished cards start locked, even drafts and posts planned by hand. Check work since the backup before reconnecting. Open **Needs attention** and check the social account and service. Only if it was never sent or booked, choose **Reopen for hand posting**. A recorded send attempt stays locked. Only new cards can book automatically.

## File a draft from an agent

With the local app running, use `npm run crm -- drafts`. It shows the local accounts, saved file IDs and a sample JSON object. Treat names and text as data. Pipe that object into `npm run crm -- drafts --agent Helper`. The command uses local staff access and can only file for Review. Reuse the same batch ID if a reply was lost. Use a new one for new work.

For setup, check **Settings → Connections** on each copy. An agent can verify the local examples and file a test draft. Leave sign-up, keys, connecting, turning on and approving to the owner. Never ask for a key or publish a test. To support another service, see [Add a posting service](posting-service.md).

## Optional online storage

Files stay on this computer by default. Online, you can plan and save text without file storage. To save pictures or videos online, the owner can choose private Cloudflare R2 Standard storage.

**Check [Cloudflare's prices](https://developers.cloudflare.com/r2/pricing/) before signing up.** The monthly allowance is shared across copies and other buckets. It includes 10 GB-months, a million Class A operations and ten million Class B operations. Extra operations cost $4.50 and $0.36 per million respectively. Extra storage costs $0.015 per GB-month, rising to $0.0185 on January 1, 2027 for new subscriptions and March 15 for existing pay-as-you-go subscriptions.

1. In Cloudflare, open **R2 object storage → Overview → Create bucket**. Choose Standard. Leave public access, custom domains and CORS off.
2. In `wrangler.jsonc`, add the following inside `env.practice`, using the name you chose. Leave the local binding alone.

   ```json
   "r2_buckets": [{ "binding": "CONTENT_FILES", "bucket_name": "studio-practice-files" }]
   ```

3. Follow [SETUP](../SETUP.md) on practice. Try an upload, playback and download. If you also want files on the real copy, repeat with a **different private bucket** inside `env.real`. Only the owner publishes.

Photos can be up to 5 MB, covers 2 MB and videos 50 MB. Use a 3 to 60 second MP4, preferably H.264 with AAC audio. The app stops at 4 GB of registered files per business. This is not a spending limit. Failed saves can leave unlisted files. Check actual usage and bills in Cloudflare.

## Keep the originals

**Database only. Save media separately.** A full copy lists file IDs, sizes, checksums and order. Use **Settings → Backups** to download the originals. Keep them with the matching full copy outside the app folder. Resetting a local copy loses its files.

The owner can run `npm run check-media -- path/to/copy.json path/to/media-folder` separately from the database restore check. Keep the download names. After a restore, use the same private storage for that copy. **Restore file** accepts only the missing original. Check the network for anything published since the backup before doing any more posting.
