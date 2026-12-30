# Nightjar — the OSINT kit that keeps watching

Android app. Five tabs:

| Tab | What it does |
|---|---|
| **Pivot** | Type a domain, IP, email or link. Runs every lookup that fits (DNS, DMARC/SPF, registration, certificate logs, live site + certificate, Wayback, hosting/ASN, open ports, redirects), links the results into a graph, and saves a case with a SHA-256 of every source. Tap any dot to pivot from it. |
| **Hunt** | Generates typo / look-alike / fake-ending versions of a domain and shows which are registered and which can send email. |
| **Watch** | Re-checks domains in the background (every 3–24 h) and notifies you about DNS changes, new subdomains, downtime, certificate swaps/expiry and new lookalikes. |
| **Sweep** | Room sweep (camera Wi-Fi names, camera ports on the local network, Bluetooth trackers, lens/IR finder, magnetic sweep) and a Spyware check (public stalkerware list + accessibility, device-admin, hidden-icon, notification-access, user CA certs, USB debugging). |
| **Cases** | Every pivot and hunt, with a PDF report (Print → Save as PDF) and data export. |

**New in 1.1:** radar home screen with live stats · the link graph grows live while a pivot runs · a 0–100 risk score with a plain-English verdict and one-tap "next moves" · favicon fingerprint (Shodan/FOFA hash) · email breach check (XposedOrNot) and email watchlist · QR scanner (camera or screenshot) that explains a code before you open it · tracker tail mode (flags a tag that moves with you) · leaked-password check (k-anonymity) · CertSpotter backup when crt.sh is down · automatic retry on rate limits · haptics.

**New in 1.4:** Tracker guard (Sweep → Room → Bluetooth trackers): keeps listening for AirTags, SmartTags, Tiles and Google Find My tags for 2–12 hours with the app closed and the screen off, and sends an alert if one travels with you · Shadow Clock (Pivot home → Shadow clock): works out when a photo was taken from the length and direction of its shadows, or checks a claimed time; reads the photo's own date and GPS if the file still has them.

**New in 1.3:** web app (PWA) + optional relay — see below.

**New in 1.2:** Message Check (share any text/email in — flags scam wording, checks every link, number and crypto wallet) · Is this Wi-Fi safe? (DNS hijack, TLS interception, captive redirects, router ports, public IP) · phone-number intel offline (country, line type, VoIP/premium/one-ring) · shareable Scam Check card image · home-screen widget.

Everything runs on the phone. No accounts, no API keys, no server.

## Web app (new in 1.3)
The same app runs in any browser as an installable web app (PWA) — `web/`.

**Works on the web:** Pivot (domain, IP, email, link, phone, message), Shadow Clock, Hunt, Watch (checks while the app is open), QR scanner, lens finder, password leak check, risk score, share card, PDF report, offline phone/QR/message checks.
**Android only:** Wi-Fi/Bluetooth/network scans, tracker tail mode and tracker guard, spyware app check, Wi-Fi safety, home-screen widget, background alerts.

Browsers can only call sources that allow it. Live-website, certificate, redirect and favicon checks need the small **relay** in `web/api/fetch.js` (included). It blocks private/local addresses (re-checked on every redirect, pinned against DNS rebinding), allows only GET/HEAD on ports 80/443/8080/8443, and caps size and time.

### Option A — Vercel (full features, free tier)
1. Push this repo to GitHub.
2. On vercel.com → Add New Project → import the repo → set **Root Directory** to `web`, **Build Command** `bash build.sh`, **Output Directory** `public`.
3. Deploy. The app finds its relay at `/api/fetch` automatically.
4. Optional env vars: `NJ_RELAY_TOKEN` (then enter the same token in the app's ⚙ Settings), `NJ_ALLOWED_ORIGINS` (other sites allowed to use the relay).

### Option B — GitHub Pages (no relay, nothing to sign up for)
Repo → Settings → Pages → Source: **GitHub Actions**. The `web-pages.yml` workflow publishes `web/public` on every push to `main`. Relay-only checks show as skipped; point ⚙ Settings → Relay URL at a Vercel relay to unlock them.

### Run it locally
```
bash web/build.sh
node web/dev-server.js        # http://localhost:8790 (relay included)
```

## Install on Android
1. On the phone, open `https://github.com/Dpapag77/nightjar/releases/latest` and tap `nightjar.apk`.
2. Open the downloaded file and tap Install. If Android asks, allow your browser to "Install unknown apps".
3. Open Nightjar. Permissions are asked only when a feature needs them.

Every push to `main` builds a new APK and publishes it as the latest release. These test builds are signed with a
throwaway key per build, so if Android refuses to install a newer one over an older one, uninstall the old one first.

## Build it yourself with GitHub (no computer setup)
1. Create a new GitHub repo (e.g. `nightjar`) and upload everything in this folder, including the hidden `.github` folder.
2. Open the **Actions** tab — the "Build APK" workflow runs on every push.
3. When it finishes, open the run and download **nightjar-apk** from Artifacts.

## Build on a computer
Needs JDK 17+, Gradle 8.14, Android SDK 35.
```
echo "sdk.dir=/path/to/android-sdk" > local.properties
gradle assembleDebug
```
APK: `app/build/outputs/apk/debug/app-debug.apk`

## How it's put together
- `app/src/main/assets/web/` — the whole interface and engine (HTML/CSS/JS). `engine.js` holds the lookups, graph, lookalikes and watch logic; `app.js` the screens.
- `app/src/main/java/.../` — native helpers: HTTP + TLS certificate (`Net`), Wi-Fi/Bluetooth (`Radio`), local network scan (`Lan`), app audit (`Audit`), background job (`WatchJob`), tracker guard service (`TrackerGuard`), notifications.
- `app/src/main/assets/web/shadow.js` — Shadow Clock: NOAA sun-position equations, EXIF reader, measuring and charts. `guard.js` — the tracker guard's control box.
- `app/src/main/assets/web/vendor/jsqr.js` — jsQR 1.4.0 (Apache-2.0) QR decoder.
- `app/src/main/assets/web/vendor/libphonenumber.js` — libphonenumber-js 1.13.17 (MIT), offline phone metadata.
- `app/src/main/assets/web/plain.js` — Plain English: what each check looks for and what each result means, plus the guide screen.
- `app/src/main/assets/web/lockdown.js` — Home lockdown: device list, emergency steps and contacts. Stored on the device, works offline.
- `tests/unit-ports.js` — offline unit test for the open-ports lookup: `node tests/unit-ports.js`.
- `tests/` — desktop test rig: `node tests/devserver.js` then `node tests/run.js domain ip email url hunt watch bg room phone cases small empty qr email2 tail pw watchmail`.

## Data sources
dns.google (DNS), rdap.org (registration), crt.sh + CertSpotter (certificate logs), Shodan InternetDB (open ports, known CVEs; free for non-commercial use, refreshed about weekly), XposedOrNot (breaches), Pwned Passwords (leaked passwords, k-anonymity), ipinfo.io + RIPEstat (hosting), archive.org (history), AssoEchap/stalkerware-indicators (spyware list).

## Notes
- Android only shows Wi-Fi/Bluetooth scan results with Location on — that's an Android rule.
- Wi-Fi scans are throttled by Android to 4 per 2 minutes; Nightjar shows cached results when throttled.
- Guest Wi-Fi often isolates devices, so a clean local-network scan there proves less.
- Built for sideloading/F-Droid. Google Play would require extra declarations for "see all apps".
