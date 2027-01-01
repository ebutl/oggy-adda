# OGGY ADDA · Version 3.1

Run prerecorded video on YouTube Live from your own Render service. The server holds your videos and schedules. You can close your browser after the upload completes. The admin and each invited member have separate studios.

**Quick start in Roman Urdu**

1. ZIP extract karo aur files aur folders **private GitHub repo** ke root mein upload karo. Is copy mein owner email set hai.
2. [Render Dashboard](https://dashboard.render.com/) mein **New → Blueprint** se repo connect karo. Paid setup ke liye `render.yaml` select karo aur monthly estimate zaroor dekh lo.
3. Admin email `ebutlob@gmail.com` pehle se set hai. Render khud `APP_SECRET` aur `ADMIN_DEVICE_KEY` generate karega. Charges dekh kar **Deploy Blueprint** karo.
4. Render → apni service → **Environment** mein `ADMIN_DEVICE_KEY` ki value privately copy karo. Website ke end par `/admin` lagao. Apni Gmail, initial PIN aur naye browser ke liye device key daalo. Default PIN ko strong `ADMIN_PIN` se replace karna behtar hai.
5. **Open studio** se apni videos upload karo. Phone par ye option upar menu mein hai. **Generate key** se user ki email, slots, storage aur expiry set karo. **Copy sign-in details** se user ko uski alag key privately do. User main URL par login karega.
6. **Open studio → Upload video** mein saari files ek saath choose karo. Order review karo, **Loop playlist** on rakho, YouTube stream key lagao aur **Start stream** karo. Continuous playback ke liye end time khaali rakho. Pehle YouTube Studio mein private test kar lo.

## Quick checks before a long broadcast

1. Use a private repository. Review the Render service price and disk allocation before deploying. Use `render-free.yaml` only for a short disposable test. Choose `render.yaml` for the requested 12 CPU, 96 GB setup. The two configurations create independent services and do not share uploads.
2. After the Docker service starts, open `/healthz` on its HTTPS domain. Expect `{"ok":true}`. This checks the app process. An actual broadcast also depends on your channel and the outbound connection.
3. Open `/admin` and sign in with the owner email, your PIN and the private device key from the service environment. Save a private copy of `APP_SECRET`. Keep it stable through every redeploy. A public production process needs either device protection or a custom admin PIN. The Blueprints generate device protection automatically.
4. Create a private test event in YouTube Studio. Put the three 12-second sample clips in order, turn on **Loop playlist**, set an end time about three minutes ahead and start. In YouTube Studio confirm the preview, sound on your own test file, visibility and stream health. These bundled samples are silent. Verify the sequence returns to the first clip and the stream ends on its timer. Confirm the event also ended on YouTube.
5. For the paid service, upload a small test video, log out and sign back in. Restart the service once outside the broadcast. Confirm the file and a saved slot remain available. Test a member key with a short expiry. Check the CPU, disk and transfer meter before raising simultaneous usage. For 24/7 operation, use the paid service with a mounted disk, loop enabled and no end time.
6. Keep your original video files. [YouTube may not save the archive](https://support.google.com/youtube/answer/6247592) if the stream exceeds 12 hours.

Version 3.1 handles late retries of the last upload chunk after video compression and blocks new schedules beyond a member's expiry time. When data depends on the app secret, startup checks its saved verification record before running workers. On first upgrade from an older database without that record, the check uses an existing encrypted slot or API key if available. If the secret fails verification, restore the original in Render before restarting.

## Choose the Render configuration

| Blueprint path | Compute and storage | Intended use |
| --- | --- | --- |
| `render.yaml` | Singapore · 12 CPU · 96 GB RAM · 500 GB persistent disk · 12 simultaneous streams | Always-on production service with paid resources |
| `render-free.yaml` | Temporary filesystem · 1 stream · 100 MiB per upload | Short demo with disposable accounts. The service can sleep and lose data. |

**Cost check** — At the listed rates of $1,500/month for `12c-96g` and $0.25/GB/month for persistent SSD, 500 GB adds $125. The estimated base is **$1,625/month**, excluding workspace fees, taxes and data transfer over your allowance. Review the actual [Render price](https://render.com/pricing) before deploying. Each 3 Mbps stream sends about 972 GB in 30 days before overhead. Twelve continuous streams at that rate send about 11.7 TB. [Public outbound traffic](https://render.com/docs/outbound-bandwidth) above the plan allowance is currently listed at $0.15/GB.

The 500 GB disk is a starting choice. Change `disk.sizeGB` before the first deployment if needed. A [Render disk](https://render.com/docs/disks) can grow later. It cannot shrink. One service instance owns the disk. RAM and disk capacity are separate.

## First deployment

1. Unzip the release into an empty Git repository. Check that `render.yaml`, `Dockerfile`, `package.json`, `server.js`, `container.js`, `studio/`, `public/` and `clips/` appear together at the top level. Push the extracted contents, preserving folders.
2. Open [Render](https://dashboard.render.com/), select **New → Blueprint**, connect the repository, choose the branch and pick the Blueprint path from the table. This is a Docker web service. The Dockerfile supplies both build and run commands.
3. The owner email is already configured. The Blueprints generate `ADMIN_DEVICE_KEY` and `APP_SECRET`. Save both privately. The app secret protects stored stream keys and member access. Keep the GitHub repository private.
4. Review the paid resources and region before selecting **Deploy Blueprint**. If the desired service name is taken, change its `name` in the YAML. Check `/healthz` for a successful startup.
5. Open your HTTPS address followed by `/admin`. Use the same email and the initial PIN supplied separately with this release. To override it, set `ADMIN_PIN` in the service's **Environment**. Use a long unique value before sharing the site. The app accepts letters, numbers and symbols.
6. On a new browser enter the device key from **Render → your web service → Environment → ADMIN_DEVICE_KEY**. After sign-in the browser remembers it for up to 90 days. Keep it private. To remove previously trusted browsers, change this secret to another random value of at least 24 characters. Do not share it with members.

If you prefer a manual **Web Service** deployment, choose Docker, mount a persistent disk at `/var/data` and copy the settings from the paid Blueprint. Supply your own unique `APP_SECRET` of at least 32 random characters. Only set `PERSISTENT_DISK=true` when the volume is actually mounted.

## Access and administration

| Where | What you can do |
| --- | --- |
| `/admin` → **Overview** | Inspect sending, scheduled and retrying slots. Switch between 7 and 30 days of stream time, media sent and errors. Select a day to see its totals. Check uptime, CPU, memory and disk. |
| **Users & keys** | Create a key for a specific email. Set simultaneous streams, optional storage in GiB and an optional expiration in your browser's time zone. Search members and inspect last login, online state, uploads and stream totals. |
| **Streams** | Filter every slot by owner or status. Inspect input, start and end times, retries and traffic. Stop an active feed, cancel a schedule or delete a stopped slot and its stored key. |
| **Videos** | Preview media and remove uploads or saved playlists. Remove links in any saved playlist and slot before deleting a video. |
| **Activity** | Review recent actions, connection problems, starts, stops and access changes. The admin view shows the latest 200 events. |
| **Open studio** | Upload your own video as admin. Use the navigation menu on a phone. |
| `/` | Members sign in with the exact invited email and its current access key. Each member can access their own videos, slots, events and the shared samples. The owner can inspect all uploads in the admin panel. |

Email is an account identifier. There is no mailbox verification, Google login or public signup. Send each newly generated key to the right person privately. You can copy it only when shown. YouTube stream keys are different from website access keys.

- **Rotate key** signs out existing sessions and enables a new key. Existing broadcasts continue.
- **Suspend** stops access, live feeds and future schedules. **Enable access** restores the same key. A user can restart their feed manually.
- **Revoke** invalidates the key, signs the member out and stops their streams. A new key is required for future access. Expiry also stops access and streams.
- Lowering a slot limit applies to future starts. Storage limits reserve capacity against each pending upload and count each prepared video. A blank or zero quota shares available disk space. Lowering a quota preserves existing videos.
- The dashboard refreshes about every 4 seconds. “Online” means a valid session contacted the service recently, within roughly 75 seconds. Daily usage is recorded in UTC. Stream time combines concurrent senders. Successful reconnections count as additional connections.
- Data sent means encoder output. Render can bill network overhead and previews separately. The optional YouTube integration displays available public counts. Private watch time and full account reports stay in [YouTube Studio](https://studio.youtube.com/).

## Automatic playlists

1. Choose **Upload video**, select multiple files and check the displayed order. Use **Sort by name** for numbered parts. You can select up to 250 videos in each batch. Transfer runs one file at a time. Keep the tab open through transfer. To resume after a pause, select only unfinished files with the same quality.
2. When all files are ready, a fresh dashboard automatically assembles them in selection order. Choose **Use playlist** if you already have a draft, are watching another slot or are on the Library page. A failed file is identified separately. Check the order before going live. Uploading alone never starts a public broadcast.
3. **Build playlist** or **Edit playlist** opens the builder. Add files from the library, search by name, repeat an item, reorder with the arrows, or use **Shuffle** to randomize once. **Save list** saves a named template without a YouTube key. **Use playlist** puts the current order into Stream setup. The studio displays the running time for a full round.
4. Add your YouTube stream key. Turn **Loop playlist** on for 1 → 2 → 3 → 1. Turn it off to stop after the last item. Select **Start stream**, **Schedule** or **Save slot**. Each slot stores its own copy of the order. Editing a template leaves running broadcasts unchanged. Stop a slot before changing its source order.
5. Check **Live slots** or **Admin → Streams → Stream details** for current clip and sequence. During normal playback one FFmpeg publisher maintains one RTMPS connection across clip boundaries. A server or network interruption can still cause a gap. Loops reconnect at the beginning.

Matching clips can be sent directly. For differing stream formats, the server prepares compatible H.264/AAC copies using the first video's orientation and a 720p or 1080p canvas. Copies occupy disk space and count against the uploader's storage allowance. A prepared copy is reused while referenced. Unused copies are removed after the last linked slot is changed or deleted. For long mixed playlists, **Save slot** early and wait for preparation to finish before scheduling. Starting immediately can delay the broadcast until the formats match. The estimate uses source sizes until prepared sizes are known.

## Optional public YouTube statistics

Open **Admin → Overview → YouTube statistics → Set up**. Enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and create an [API key](https://console.cloud.google.com/apis/credentials) restricted to this API. Save it once in the panel or use the `YOUTUBE_API_KEY` Render variable. The in-app key is encrypted with `APP_SECRET` and stays on the server.

In **Stream setup → YouTube stats**, paste the public watch URL for the broadcast. You can also add or edit the link from the running slot. The YouTube stream key and the watch URL serve different purposes. Live viewers, views, likes and comments appear when YouTube returns them. A dash means unavailable. Verify the video title matches the intended event. The app batches checks while dashboards are open, about once a minute for live slots and every ten minutes for inactive ones. Public statistics are optional and do not affect streaming. See [YouTube public metrics](https://developers.google.com/youtube/v3/docs/videos) for visibility limits.

## Long uploads and storage

The production configuration has no fixed duration or per-file size ceiling in the app. Remaining disk space, reservations, optional member quotas and media compatibility determine what fits. Input must be at least one second long and no more than 4K by pixel count. Supported containers include MP4, M4V, MOV, WebM and MKV.

| Upload option | Behavior |
| --- | --- |
| **Auto** | Keeps a compatible MP4 at its original resolution and bitrate. Converts other supported inputs to 720p, including silent sources. |
| **Original MP4** | Fastest for very long prepared files. Requires non-rotated H.264 video in 4:2:0 with AAC audio. Uses the original file as the stream source. Source bitrate, encoding quality and keyframe spacing are preserved. |
| **720p / 1080p** | Converts to H.264, 30 fps, two-second keyframes and AAC stereo. Preserves portrait or landscape layout. Adds silent audio when needed. |

**How long can a video be?** For a compatible original, divide available decimal GB by the combined audio and video rate in Mbps times 0.45. These estimates use a 450 GB media budget, keeping 50 GB of the selected disk for other work.

| Combined rate | Size for 24 hours | Approximate duration in 450 GB |
| --- | ---: | ---: |
| 3 Mbps | 32.4 GB | 333 hours |
| 5 Mbps | 54.0 GB | 200 hours |
| 8 Mbps | 86.4 GB | 125 hours |

These are storage estimates. A small file can loop continuously. Conversions temporarily need space for the source and output together. A converted copy can be larger than its source. Keep your original files outside the server. For a long upload, use a compatible MP4 with regular keyframes, a suitable bitrate and a fast-start header. Test it privately first.

- The upload uses 4 MiB chunks with retries. Keep the page open while transferring. An interrupted upload can resume after sign-in by selecting the same unchanged file with the same name and quality. Partial files expire after 30 idle days. You can remove them earlier.
- After transfer, ordinary preparation runs in a server queue. A separate queue handles playlist conversions. Conversions may restart after a service interruption. Keep free space for both source and prepared files.
- The dashboard shows the source preview. Its playback, seek and volume controls only affect your device. The three 12-second samples are silent test loops. Use material you own or have permission to stream.


## Send your first YouTube stream

1. Open [YouTube Studio](https://studio.youtube.com/). Choose **Create → Go live** and set up an encoder broadcast. Enable live streaming if prompted. Choose **Private** for the first test.
2. Copy the event's **stream key**. Enter only that key into the OGGY ADDA studio over HTTPS. The RTMPS destination is built in. Keep your Google password private.
3. Choose a video, enter a slot name and paste your YouTube stream key. Use **Loop video** and leave the end time empty for continuous playback. For one pass, switch looping off.
4. Choose **Start stream** or **Schedule**. Check the time zone on the form. Give the first test a short end time. **Save slot** stores the configuration without transmitting.
5. Check the preview on YouTube. **Sending** means the encoder is producing output. Confirm **Go live** in YouTube Studio if prompted. For unattended events, match the key and schedule on YouTube and configure auto-start and auto-stop as needed.
6. Each overlapping slot needs a distinct YouTube stream key. Set the title, visibility, audience and thumbnail in YouTube Studio. Use **Live slots → Stop stream** to stop a sender and check that YouTube ended the event.

### Continuous operation and recovery

- Closing your phone or signing out leaves active streams running on the server. The paid configuration has no automatic 24-hour stop. One FFmpeg process per slot copies the prepared media in real time to YouTube over RTMPS on port 443. Actual capacity depends on bitrate, disk I/O, network and channel eligibility.
- Startup failures retry with increasing delays of 5, 15, 30, 60 and 120 seconds. A previously connected loop can continue retrying transient failures every five minutes. Check failed or rejected keys in YouTube Studio. A reconnected loop plays from the beginning.
- On startup, the service attempts to recover active loops and pending schedules from the disk. A missed scheduled start more than five minutes late is skipped. An interrupted single play that was already sending needs a manual restart.
- A restart, outage or deploy may cause gaps. Render attaches this disk to one instance. Automatic code deploys are disabled in the provided Blueprints. Changes to the Blueprint, disk configuration or environment can still restart the service. Schedule maintenance outside important broadcasts.
- Back up the entire data directory privately while the service is stopped, including SQLite and its side files. Keep a separate backup of `APP_SECRET`. Protect shell access. Stream keys use AES-256-GCM at rest and never appear in dashboard responses, but a trusted server operator with process access may see the active FFmpeg publishing URL. Replace compromised stream keys in YouTube Studio.
- Admin sessions last up to 24 hours. Member sessions last up to seven days or their access expiry. A server restart clears sessions. Login attempts are rate-limited and member keys are stored as keyed digests. Use HTTPS.

## Upgrading from version 1, 2 or 3

First back up the disk and `APP_SECRET`. Keep the same service, original disk, data path and secret to preserve keys. Confirm the owner email and set a strong `ADMIN_PIN`. If using an older manual setup, add `ADMIN_DEVICE_KEY` as a separate random value of at least 24 characters. Review the new compute and disk costs before syncing. Version 1 slots belong to the owner. Existing ownership and schedules are preserved. Version 3 playlists keep their order. Earlier single-video slots remain single videos. A new independent Blueprint will not see an old disk.

## Settings and local tests

| Environment variable | Paid Blueprint or default |
| --- | --- |
| `ADMIN_EMAIL` | Owner address already set in both Blueprints and the native fallback. |
| `ADMIN_PIN` | Optional override for the initial PIN. Accepts 4 to 128 characters. Use a unique long value. |
| `ADMIN_DEVICE_KEY` | Automatically generated by both Blueprints. Required on new browsers when configured. |
| `YOUTUBE_API_KEY` | Optional server-managed YouTube Data API key. Overrides the in-app key. |
| `APP_SECRET` | Stable random secret, 32 or more characters. Generated by the Blueprint. |
| `MAX_STREAMS` | 12 total simultaneous streams. Configurable from 1 to 256. Test any increase against real network and CPU usage. |
| `MAX_UPLOAD_MB` | 0 removes the app's per-file cap. A positive value sets a cap in MiB. |
| `ENCODE_THREADS` | 8 threads for the conversion encoder. |
| `RESERVE_MB` | 1024 MiB on the production Blueprint. |
| `SECURE_COOKIES` | True for Render HTTPS. |
| `PERSISTENT_DISK` | True on the paid setup with an attached volume. |
| `PORT` | Supplied by Render. Defaults to 10000 locally. |
| `DATA_DIR` | Docker uses `/var/data/oggy` on the mounted volume. Native Node uses `./data` by default. |

Node.js 24 uses built-in SQLite. No npm runtime packages or separate database are needed. For a local run, install FFmpeg 7 with ffprobe, libx264, AAC, TLS and RTMP support. The tests also use OpenSSL. From the repository root in Bash, enter private values at the prompts.

```bash
read -rp 'Your admin email ' ADMIN_EMAIL
read -rsp 'Choose an admin PIN or passphrase ' ADMIN_PIN
echo
export ADMIN_EMAIL ADMIN_PIN
export APP_SECRET="$(openssl rand -hex 32)"
npm test
npm start
```

Open [local admin](http://127.0.0.1:10000/admin). Save the generated secret securely and reuse it for future launches. For a Docker test with the same environment, stop the native server first.

```bash
docker build -t oggy-adda .
docker run --rm -p 127.0.0.1:10000:10000 -v oggy-data:/var/data \
  -e ADMIN_EMAIL -e ADMIN_PIN -e APP_SECRET oggy-adda
```

The test suite uses local RTMP and TLS receivers with synthetic credentials. It checks authentication, key lifecycle, isolation, resumable uploads, encryption, playback, scheduling, reconnects, shutdown, media output and administrator controls. Running the tests never broadcasts to YouTube.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Service fails to start | Ensure the repo root contains the Dockerfile and folders. Verify `ADMIN_EMAIL`, `APP_SECRET` and numeric settings. |
| Unable to sign in | Use `/admin` for the owner and `/` for members. Use the current key and matching email. After repeated failures, allow 15 minutes before retrying. |
| No room to upload | Inspect free space and the member quota. Cancel abandoned uploads, remove old saved slots then their videos, or expand the disk. |
| Original fails | Choose Auto or 720p and upload again. If a large conversion fails, check the space required for both files. |
| Retrying | Verify channel live access, event key and availability of outgoing TLS on port 443. Only one sender can use a key at a time. |
| Sending with no audience | Open the YouTube preview and confirm event visibility, auto-start and **Go live**. |
| Keys stopped working after a deploy | Restore the previous `APP_SECRET` and verify your disk backup. A wrong secret can prevent startup. Protect the original disk and backup before considering a new installation. |
| Missing uploads | Verify the correct service and the volume mounted at `/var/data`. Free service data is temporary. |

[Render setup](https://render.com/docs/infrastructure-as-code) · [Plan IDs](https://render.com/docs/blueprint-spec) · [Free service limits](https://render.com/docs/free) · [YouTube encoder guide](https://support.google.com/youtube/answer/2907883) · [YouTube RTMPS](https://support.google.com/youtube/answer/10364924)

DM Sans is bundled under the SIL Open Font License in `public/fonts/OFL.txt`.


## V3.2 Telegram remote control

Open **Telegram control** in the administrator or member web panel after signing in. Create a dedicated bot in BotFather, enter its token and your positive numeric Telegram user ID, then open the generated private pairing link and tap Start. Pairing expires in ten minutes; reconnect to generate a new link. The bot ignores all other users and group chats. A bot cannot be shared between studio accounts. Existing webhooks are rejected, not removed; do not run another bot service on the same token.

The private menu has paged streams, videos, saved playlists and analytics. It supports starting/stopping saved streams and renaming videos and deleting unreferenced videos, slots and playlists, with one-time confirmation. The administrator can also inspect all member content, suspend/enable/revoke access and see connected bot statuses. Creating accounts, issuing keys, editing plans, entering new YouTube stream keys and uploading remain in the authenticated web dashboard; no secrets are sent in bot messages. YouTube public statistics require the existing Data API setup. Bots are encrypted in SQLite using the existing APP_SECRET and a separate identifier, and token fields are never returned or logged. Revoking or rotating a member key disconnects its bot; suspension/expiry blocks bot access. Use a paid persistent disk for bot setup and reliable long polling. Free instances can sleep, lose data and stop polling. User IDs must match a direct private Telegram chat, not a group/channel ID. Test with your own dedicated bot only and keep your token private.

The existing disposable service named `oggy-adda-test` can be upgraded using the optional `render-upgrade.yaml` path on its **existing** Blueprint rather than creating a second service. First disable automatic Blueprint syncing, back up any existing media/settings and private secrets, and review the planned change and the price before approving. The file leaves the existing manually set admin email/PIN untouched and retains existing generated secrets. This preparation does not change the active `render-free.yaml` path. Render's current listed base cost for the specified compute and 500 GB disk is $1,625 per month plus usage. No 24/7 or load capacity guarantee is made without a real test. 


## V3.3 live control room and authorized link import

Open a slot on the member dashboard or Admin → Streams → Stream details. The live monitor shows the server’s recent events and encoder progress for that exact slot. When the administrator has enabled YouTube Data API v3, paste the public live broadcast watch link (not the encoder key). Viewers, views, likes and video comments are returned as available. The live chat panel shows recent public text, Super Chat/Sticker amounts, membership gifts and YouTube gift units where the public API returns them. These are recent observed events, not total revenue. A public API key cannot access private chats or channel earnings. Use YouTube Studio → Analytics → Revenue for authorized channel payout information; the official monetary analytics API requires channel-owner OAuth permission. Chat is read-only, in memory, limited to the last 30 minutes and 40 displayed messages per video; polling only when the monitor is visible, once per 30 seconds or the longer server-specified delay, with a project-wide cap of 1,200 chat calls per Pacific-time day (6,000 of the usual 10,000 API units). Deleted messages are removed on received deletion events. No viewer data is written to disk. Monitor failures do not stop the encoder.

To set up: Google Cloud Console → select/create project → enable YouTube Data API v3 → Credentials → create API key and restrict it to that API → Admin → Overview → YouTube statistics → save. Keep the key private. Link the actual public broadcast in your stream slot and verify the channel title and visibility. Live metrics may lag and some fields are absent. The live encoder runs in a loop until stopped (or a scheduled end time, access expiry, quota/capacity or platform/network failure). Host usage charges apply. Verify YouTube Studio visibility.

In Upload videos, select Import my video link for an authorized direct HTTPS MP4/MOV/WebM/MKV file link (up to 100 MiB, CORS must permit browser access). The file is read in the browser, not fetched by the server; credentials and referrers are omitted, redirects rejected. For your own YouTube uploads, use the official Studio download feature and upload the file; no extraction from public watch links and no copyright evasion. Stream setup → Title & hashtags generates editable suggestions from the source name. Copy these to YouTube Studio and confirm the metadata and stream key before starting. No automatic edits to YouTube metadata or public broadcast.

### Stop on YouTube
OGGY ADDA stops its encoder immediately, but YouTube controls whether the event itself ends. Enable Auto-stop in YouTube Studio → Go live → Stream settings. YouTube normally ends the broadcast about one minute after the encoder stops. If it remains live, use End stream in YouTube Studio. The monitor separates local encoder status from the publicly observed YouTube status. Programmatic end and video metadata edits require the channel owner's OAuth authorization; an API key cannot perform those mutations.
