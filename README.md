# Yuzu

Flashcards with spaced repetition (FSRS), for any subject: languages, medicine, story decks that are played line by line. A progressive web app: open it in the browser and install it on Android, iPhone, a tablet or a desktop. It keeps everything on the device and works offline; sync and the two server helpers below are optional.

- `src/` — source (React + TypeScript, no framework beyond that)
- `docs/` — the built app, plain static files. The owner's copy is served by Cloudflare (Worker yuzu, settings in `wrangler.jsonc`) at yuzu.citrusgrove.dev on every push to main.
- `worker/` — two optional server helpers under `/api/` (see "Host it yourself")
- `test/` — unit tests (`npm test`) and browser tests (`npm run e2e`)

Build: `npm run build`. Imports Yuzu deck files (`.json`) and Anki `.colpkg` / `.apkg` files (media-free) with full review history.

## Back up
Everything is in Settings › Sync & backups › Backups and data. No account is needed.
- **Back up everything (one file)** saves `yuzu-everything-DD-MM-YYYY.zip`: your cards, history, settings, pictures, sounds and the books on the Read shelf. This is the one to keep. A very large library comes as several parts; keep them together.
- **Quick backup** saves one small file with what cannot be rebuilt: your reviews, each card's schedule, your settings and your hooks.
- **Full backup** saves that plus the text of every card.
- The quick and full files hold no pictures, sounds or books. Only the everything file does.
- No file holds a sign-in, a password or a key.
- With Google Drive or GitHub connected (Settings › Sync settings), cards, progress and settings are also copied there at every sync. A file you saved yourself is still the safest copy.

## Restore on a new device
1. Open Yuzu in the browser of the new device (yuzu.citrusgrove.dev) and install it if you like.
2. Go to Settings › Sync & backups › Backups and data.
3. Press **Restore backup** and pick the `yuzu-everything` file (all its parts, if there are several).
4. Wait for the line that starts with Restored. Cards, history, settings, pictures, sounds and books are back.
5. If you sync, sign in to Google again in Settings: the sign-in is never in a backup file.

Restoring merges: nothing on the device is deleted, and the later change of each card wins. Restoring the same file twice adds nothing. The same steps are in the app under the button and in the README inside the file.

If you only have the older files: restore a full backup the same way (a quick backup brings back progress only, so import your deck files first), then add pictures and sounds with the media file in Settings › Images and sounds, and add books to the Read shelf from your own copies.

### What is in the everything file
A plain zip that any unzip tool opens:
- `backup.json`: what the file is (`app: "yuzu"`, `kind: "backup"`, `contract: 1`, counts, part number)
- `README.txt`: the restore steps
- `collection.json`: the full backup (cards, notes, note types, reviews, settings, hooks)
- `extras.json`: small things the full backup never held (imported packs, captures, reading places, this device's look)
- `books/`: the Read shelf, with `books/index.json`
- `m/`: every picture and sound; `yuzu-media.json` marks the file as a Yuzu media file too

## Host it yourself
The app is the `docs/` folder and nothing else. Copy that folder to any web host that serves static files over https (Cloudflare Pages, Netlify, GitHub Pages, a folder on your own server) and open its address. https is needed for installing the app and for offline use. No build step and no database are needed; each person's cards stay in their own browser.

Two things are answered by a small server (`worker/`, a Cloudflare Worker) and are optional. Without them the app still studies, imports, backs up and syncs:
- `/api/google…` keeps a device signed in to Google. Without it, Google's sign-in lasts about an hour and Drive sync then asks for one tap. Details below.
- `/api/grade` is the "Check with AI" button on typed answers. It is off until switched on in Settings › Language and voice. Without the endpoint or its key (`ANTHROPIC_API_KEY`) the button says the AI check isn't working; every card still grades as usual.

One more thing depends on the address: Google only signs in on addresses listed in the Google client (see below). On your own address, make your own Google client and enter its id in Yuzu under Settings › Sync settings › Client ID (advanced), or sync through GitHub, which works from any address.

## Development
- `npm run check` — type check (libs and UI), unit tests, build, browser e2e (phone + desktop) and the two-device sync e2e through a fake GitHub.
- `tools/probes/` — manual probes against the real collection (import timing, design screenshots, scheduler fit). They take file paths as arguments.
- Design: see `src/styles.css` (warm ink chrome, paper cards with a system-colored spine, Bricolage Grotesque). System colors live in `src/ui/theme.ts`.

## Stay signed in to Google (2.2)
Without this, Google's sign-in lasts an hour and Drive sync then waits for a tap. With it, Yuzu renews the sign-in by itself. It is off until the Worker has the client's secret, and costs nothing extra (one small request to the Worker about once an hour per open device).

How it works: sign-in uses Google's authorization-code flow; the Worker (`worker/google.ts`, `/api/google*`) swaps the code for an hour-long token and a long-lived refresh token, encrypts the refresh token and hands the device only the locked blob. The device keeps the blob in its browser storage and sends it back for a fresh token. Nothing is stored on Cloudflare.

Set it up once:
1. Google Cloud Console › the project of the "Citrus apps" web client › Clients (Credentials) › open that client and copy its client secret. If the console no longer shows the old secret, add a new one there and copy it (to check: newer consoles show a secret only when it is made).
2. Cloudflare › Workers › yuzu › Settings › Variables and Secrets › add a **Secret** named `GOOGLE_CLIENT_SECRET` with that value, then Deploy. (`GOOGLE_CLIENT_ID` in `wrangler.jsonc` is the public id that secret belongs to; change it only if Yuzu signs in with another client.)
3. In Yuzu on each device, the next time Google asks for a tap, Google shows its consent screen once. From then on that device stays signed in. Settings › Sync says so.

What the client must list in Google Cloud Console:
- Authorized JavaScript origins: `https://yuzu.citrusgrove.dev` (the sign-in window already needs it today).
- Authorized redirect URIs: `https://yuzu.citrusgrove.dev/`, only for devices set to "Google opens: In this page". The sign-in window needs no redirect URI: the Worker sends Google the fixed word `postmessage` for it. If Google refuses that for this client, Yuzu says so once and switches that device to "In this page".

What the locked blob is, in plain words:
- It is a pass. Whoever holds a device's blob can ask the Worker for a Drive token, the same as that device can, for as long as the blob is good. The Worker cannot tell two holders apart.
- It sits in the browser's storage for `yuzu.citrusgrove.dev`. Anything able to read that storage could copy it: someone using the unlocked device, a browser extension allowed on the site, a backup of the browser profile, or a script injected into the page.
- It is good for at most 180 days from the sign-in that made it. After that the Worker refuses it and Yuzu asks for one tap again. It also ends sooner when Google ends the grant (see below).
- The Worker only answers pages on Yuzu's own https address, takes small JSON requests only, limits how many it answers per minute, stores nothing and logs nothing.

Ending it:
- **Sign out** in Yuzu tells Google to end the grant. That also ends stay-signed-in on the other devices, and for any other Citrus app signed in with the same Google client; each needs one tap to sign in again.
- A lost or shared device: remove the app's access at myaccount.google.com › Security › Third-party apps. Every copy of the blob stops working at once.
- Changing `GOOGLE_KEEP_KEY` (or the client secret, when no keep key is set) makes every blob on every device unreadable at once. Each device then needs one tap.
- Turn the feature off: delete the `GOOGLE_CLIENT_SECRET` secret. Each device forgets its blob the next time it asks, and Yuzu goes back to the hourly tap.

One client for all Citrus apps, or one for Yuzu:
- Today Yuzu signs in with the Google client the other Citrus apps use. So the secret on this Worker is their secret too, and ending the grant in one app ends it for all of them.
- The stronger setup is a Google client only for Yuzu: make a new "Web application" client in the same project (origin and redirect URI as above), put its id in `GOOGLE_CLIENT_ID` in `wrangler.jsonc`, save its secret as `GOOGLE_CLIENT_SECRET`, and enter the same id in Yuzu under Settings › Client ID (advanced) on each device (or change `DEFAULT_CLIENT_ID` in `src/lib/google.ts` and release). Then a leak or a sign-out touches Yuzu only. Each device signs in once more after the change.
- Optional either way: a second secret `GOOGLE_KEEP_KEY` (any long random text) to lock the blobs with, set before the first sign-in. The client secret can then be rotated without signing every device out.

Good to know:
- While the Google project's publishing status is "Testing", Google ends every kept sign-in after 7 days; Yuzu then asks for a tap again. Publishing the app (Audience › Publish app) lifts that (to check for this project: Drive is a restricted scope, and an unverified app shows Google's warning screen at sign-in).
- Google also ends a kept sign-in that goes unused for six months.
- If the Worker or Google is slow, Yuzu waits a few seconds, keeps the blob, tries again later (after 1, 2, 4 … up to 15 minutes), and a tap on Sync still opens Google's window.
- If Google hands out nothing to keep, Yuzu says "Google gave nothing to keep" under Settings › Sync › last step, drops any older blob, and works as before with the hourly tap.

Later (not built):
- Tie each blob to a key the device cannot export, so a copied blob is useless on another machine.
- A list of signed-in devices with a way to end one of them.

Not yet tried against the real Google (needs the secret): whether Google's sign-in window hands out a refresh token for this client, whether it accepts `postmessage` for the window's code, and the redirect URI for "In this page".
