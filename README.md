# Planner

Shared checklists for two people. Each person has their own username; both see and edit the same lists, live.

- **App:** Preact + Vite, wrapped as an Android app with Capacitor
- **Sync:** Firebase Auth (username + password) and Firestore (works offline, syncs when back online)
- **Updates:** every push to `main` runs the tests; if they pass, GitHub Actions publishes a signed APK as a GitHub Release. The app checks Releases on launch (and every 30 minutes) and offers **Install**.

## Install on a phone

1. On the phone, open **https://github.com/kypopete/share-task-planner/releases/latest**
2. Download `planner-1.0.N.apk` and open it. Android asks to allow installs from your browser; allow it once.
3. Open Planner → **Create account** → pick a username and password.
4. First person: **Start a space**. Then **Share** tab → the invite code.
5. Second person: create an account → **Join with a code** → type the code.

Updates: when a new build is published, a banner appears in the app. Tap **Install**. The first time, Android asks you to allow "Install unknown apps" for Planner. Then Android shows its own update prompt.

## How testing works (CI)

| Job | What it does |
|---|---|
| `web` | Firestore security-rules tests, then a Playwright test with two users on Pixel 7–sized screens against the Firebase emulators: sign up, invite/join, create/rename/delete lists, add/edit/tick/untick/delete items, clear completed, sign out/in, duplicate usernames, wrong passwords |
| `android` | Builds a test APK, boots an Android 15 emulator, and drives the real app while a second device (browser) edits the same list. It also checks offline edits syncing after airplane mode, the app restart, and (when a previous release exists) the update banner and installer hand-off |
| `release` | Only runs if both pass: signed `assembleRelease`, versionCode = run number, and publishes `v1.0.<run>` |

Screenshots from both test jobs are attached to each workflow run as artifacts.

## Local development

```bash
npm ci
npm run dev          # fake in-browser backend: open two tabs to act as two people
npm test             # Playwright on a phone viewport with the fake backend
npm run test:emulator  # same test + rules tests against Firebase emulators (needs Java 21 + firebase-tools)
```

Capacitor needs Node 24+.

## Firebase setup (one-time)

1. Firebase console → create project (Spark / free plan)
2. Security → Authentication → Email/Password → Enable
3. Databases → Firestore → Create database (production mode, `europe-west2`)
4. Firestore → **Rules** → paste `firestore.rules` → Publish
5. Project settings → Your apps → Web → copy the config into `src/firebase-config.ts`
6. Google sign-in: enable the Google provider; add an Android app `uk.kypopete.planner` with the release key's
   SHA-1 `C0:C6:AB:8B:3D:A2:F2:00:F8:C6:FF:BF:B4:63:02:FF:FB:B0:73:48`; put the Web client ID in
   `googleWebClientId`. Check a fingerprint with `apksigner verify --print-certs planner.apk`, never by eye.

## Cloudflare Worker: app updates + nudge push (one-time, free)

The repo is private, so phones can't download releases from GitHub. A tiny Cloudflare Worker (`worker/`)
hosts the latest APK and `version.json` for the in-app updater, and pushes nudges to the other phone
through Firebase Cloud Messaging (so they pop up even when the app is closed; without it they still
appear in the in-app Inbox):

1. `android/app/google-services.json`: Firebase → Project settings → Your apps → the Android app → download.
   (It holds the same public identifiers as `src/firebase-config.ts`, so it is fine in this public repo.)
2. Secret `FIREBASE_SERVICE_ACCOUNT`: Firebase → Project settings → Service accounts → Generate new private
   key; paste the whole JSON file. It also lets CI publish `firestore.rules` automatically.
3. Secrets `CLOUDFLARE_API_TOKEN` (Cloudflare → My Profile → API Tokens → "Edit Cloudflare Workers" template)
   and `CLOUDFLARE_ACCOUNT_ID` (both required). Open Workers & Pages once in the dashboard first so the account has a
   workers.dev subdomain.

CI deploys the worker with each release (after all tests pass) and builds its address into the app.

## Privacy (public repo)

Nothing in this repo is private: lists live only in Firestore, and `firestore.rules` lets only the
members of a space read or change it. A space holds two people; once both have joined, the invite code
stops working. The Firebase API keys in `src/firebase-config.ts` and `google-services.json` identify the
app and are public by design. Real secrets (signing keystore, service-account key, Cloudflare token) live
only in GitHub secrets; `.gitignore` blocks the usual secret files and CI runs a secret scan on every push.

## Secrets

The release job needs two repository secrets: `KEYSTORE_B64` (base64 of the signing keystore) and `KEYSTORE_PASSWORD`. **Keep a backup of the keystore.** Android only installs an update if it is signed with the same key, so a lost key means uninstalling and reinstalling the app.
