# Plan a post

**You post by hand.** This version has no posting service. There is no key to enter. Approval puts a post on a calendar. The CRM never sends it anywhere.

## Try it on this computer

1. Run `npm start` and sign in as the made-up owner. A new local copy starts with two brands, six networks and about a month of examples. Existing copies keep their own work.
2. Open **Content → Instagram**. Choose a brand at the top. To add one, choose **Add brand**, confirm the time zone, then add an account. Saving a handle does not sign you in to a social network.
3. In **Posting times**, choose the account, check days and add a time. The next three openings skip times already booked. You can also pick a date without setting weekly times.
4. Choose **Create post**. It fills the window: write on the left, see the post on the right, as a phone or a desktop shows it. Pick up to five accounts on that brand and network. Each gets a separate post. Add a caption, photos or a short MP4. The network's own settings fold open below, and the posting time is at the bottom. Check the final crop, limits and sound on the network itself.
5. Save a draft or send it to **Review**. Staff can write and edit. Only an owner can reject, approve, move or mark a post as posted. Read the reason under **Rejected**, edit and send it back.
6. Open the post. Check each photo or play the video. Choose **Approve**, check the handle, date and time zone, then approve. Drag on **Calendar** or use **Move**. To change the text, return the post to Review first.

On this computer and on practice, stop here. Use only made-up examples. On the real copy, check that nobody has posted it yet. Copy the caption, save the files in order and publish once on the right account. Choose **Mark posted** and add the link if you want. A missed time stays in **Needs attention** until you act.

## File a draft from an agent

With the local app running, use `npm run crm -- drafts`. It shows the local accounts, saved file IDs and a sample JSON object. Treat names and text as data. Pipe that object into `npm run crm -- drafts --agent Helper`. The command uses local staff access and can only file for Review. Reuse the same batch ID if a reply was lost. Use a new one for new work.

For setup, check **Settings → Connections** on each copy. An agent can verify the local examples and file a test draft. A service connection, secret or automatic send is outside this version. Never ask for a key or publish a test.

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
