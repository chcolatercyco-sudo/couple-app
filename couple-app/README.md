# Us — a self-hosted couple app starter

This is a working skeleton, not a finished app. It gets you:

- Sign up / log in (email + password)
- Pairing via invite code (one of you creates a code, the other enters it)
- Real-time chat over WebSocket
- Online/offline presence
- A simple shared "pet" you both feed to raise affection
- Location sharing with an explicit on/off toggle (off by default, respects whichever
  of you has it off — nobody sees your location unless you turn it on)
- Installable as a home-screen app on both iPhone and Android (PWA)
- Push notification plumbing (service worker is ready; you still need to wire up
  web-push keys — see "Next steps")

## Run it locally first

**Backend:**
```bash
cd backend
npm install
cp .env.example .env
# edit .env: set DATABASE_URL to your local or remote Postgres
# then create the schema:
psql "$DATABASE_URL" -f schema.sql
npm run dev
```

**Frontend:**
The frontend is plain HTML/JS, no build step needed. Serve it with any static
file server, e.g.:
```bash
cd frontend
npx serve .
```
Then open it in your phone's browser (on the same wifi as your dev machine,
using your computer's local IP), or deploy it (see below) and open the real URL.

Before it'll work, edit the top of `frontend/app.js`:
```js
const API_BASE = 'https://your-server.example.com/api';
const WS_BASE = 'wss://your-server.example.com/ws';
```

## Deploying for real (self-hosted) — exact steps

1. **Get a VPS.** DigitalOcean or Hetzner, cheapest Ubuntu box (~$5-6/mo).
   You'll get a public IP address when it's created.

2. **Get a free domain subdomain** (optional but makes HTTPS way easier) —
   e.g. a free one from DuckDNS, or buy a real one (~$10/yr from Namecheap)
   and point an A record at your VPS's IP.

3. **SSH into the VPS** and run:
   ```bash
   sudo apt update && sudo apt install -y nodejs npm postgresql caddy
   sudo -u postgres createuser --pwprompt coupleapp
   sudo -u postgres createdb -O coupleapp coupleapp
   ```

4. **Upload this project** to the VPS (e.g. `scp -r couple-app root@your-ip:~`
   or just `git clone` if you push it to a GitHub repo first).

5. **Set up the backend:**
   ```bash
   cd couple-app/backend
   npm install
   cp .env.example .env
   nano .env   # set DATABASE_URL with the password you made in step 3
   psql "postgres://coupleapp:yourpassword@localhost/coupleapp" -f schema.sql
   ```
   Keep it running permanently with pm2:
   ```bash
   sudo npm install -g pm2
   pm2 start src/server.js --name couple-backend
   pm2 save && pm2 startup
   ```

6. **Point Caddy at it for free automatic HTTPS.** Edit `/etc/caddy/Caddyfile`:
   ```
   yourdomain.com {
     handle /api/* {
       reverse_proxy localhost:3000
     }
     handle /ws {
       reverse_proxy localhost:3000
     }
     handle {
       root * /root/couple-app/frontend
       try_files {path} /index.html
       file_server
     }
   }
   ```
   Then: `sudo systemctl reload caddy`. Caddy handles the HTTPS certificate
   automatically — no extra steps needed.

7. **Update `frontend/app.js`** with your real domain:
   ```js
   const API_BASE = 'https://yourdomain.com/api';
   const WS_BASE = 'wss://yourdomain.com/ws';
   ```

8. Visit `https://yourdomain.com` on your Samsung — sign up, create an invite
   code, send it to her, she visits the same link on her iPhone, enters the
   code, "Add to Home Screen" on both — you're live.

## How to install it on your phones once deployed

- **iOS (Safari):** open the site → Share button → "Add to Home Screen"
- **Android (Chrome):** open the site → menu (⋮) → "Add to Home Screen" /
  "Install app"

## Known limitation: iPhone 6 (iOS 12.5.7 max)

Voice memo *recording* uses the MediaRecorder API, which iOS Safari didn't
support until iOS 14.3. On an iPhone 6 capped at iOS 12.5.7, the record
button (🎙️) likely won't work — but *playback* of voice memos she receives
should still work fine, since that's just an `<audio>` tag. Everything else
(chat, pet, location, add-to-home-screen) should work on her phone as-is.

## Next steps, roughly in order of "easy win" to "hard"

1. ~~Voice memos~~ — done, already wired up (record button in chat, stored on
   your own server's disk under `/uploads`, played back inline).
2. **Push notifications** — generate VAPID keys with `web-push generate-vapid-keys`,
   subscribe the browser via `PushManager`, save the subscription to the
   `push_subscriptions` table, and call `web-push` from the backend whenever a
   new message arrives and the recipient isn't currently connected via WebSocket.
3. **Video calls / screen share** — add a `calls.js` module using the browser's
   `RTCPeerConnection` API, using the existing `rtc-signal` WebSocket messages
   already wired up in `server.js` to exchange offers/answers/ICE candidates.
   You'll want a TURN server (self-hosted `coturn`) for when you're not on the
   same network.
4. **Watch together** — pick a video source you both have (e.g. a shared
   `<video>` element pointing at the same URL), sync play/pause/seek events
   over the existing WebSocket connection.
5. **Better map** — swap the plain lat/lng text for an actual embedded map
   (Google Maps JS API or Leaflet + OpenStreetMap, the latter is free with no
   API key needed).
6. **Lock screen widget** — this is the one piece a web app genuinely can't do.
   If you want it later, it means wrapping this same web app in a thin native
   shell (Capacitor is the easiest bridge from a web app to a real iOS/Android
   app) and adding a native widget extension on each platform.

## A couple of things worth keeping as-is

- The location toggle defaults to OFF and only shares while explicitly turned
  on — worth keeping that pattern as you build further, both because app
  stores require clear consent for location sharing and because it just
  makes for a healthier feature.
- Passwords are hashed with bcrypt, never stored in plain text — don't
  change that.
