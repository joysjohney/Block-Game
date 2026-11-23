# Phase 4 Production Deployment Checklist

**Project:** Block Puzzle Blast  
**Environment:** Firebase Production  
**Scope:** Firebase Authentication, Cloud Firestore, Cloud Functions, and Firebase Hosting  

Follow this step-by-step checklist to deploy Phase 4 to production.

---

## Step 1: Firebase Project Setup & Console Configuration

- [ ] **Create or Select Firebase Project:**
  - Navigate to the [Firebase Console](https://console.firebase.google.com/).
  - Ensure the project is linked to a Google Cloud Billing account (Blaze plan is required for Cloud Functions).
- [ ] **Configure Firebase Authentication:**
  - In Firebase Console > Authentication > **Sign-in method**, enable **Google**.
  - Configure the public-facing project name and support email.
  - Under **Authorized domains**, add your production domain(s) and staging domains:
    - `your-app-domain.web.app`
    - `your-app-domain.firebaseapp.com`
    - `localhost` (for local development testing)
- [ ] **Configure Web App in Firebase:**
  - Register web app in Project Settings.
  - Copy the configuration object: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
  - Populate these credentials into [`js/firebase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/firebase-config.js).

---

## Step 2: Firestore Database & Security Rules

- [ ] **Initialize Cloud Firestore:**
  - Create the Firestore database in **production mode** in your desired multi-region or regional location.
- [ ] **Deploy Security Rules:**
  - Verify [`firestore.rules`](file:///Users/joyspc/RootRace/Block%20game/firestore.rules) contains client-write restrictions:
    ```bash
    firebase deploy --only firestore:rules
    ```
  - Verify in Firebase Console that writes to `/leaderboards` and `/scores` are disallowed for clients.
- [ ] **Deploy Compound Query Indexes:**
  - Deploy index definitions from [`firestore.indexes.json`](file:///Users/joyspc/RootRace/Block%20game/firestore.indexes.json):
    ```bash
    firebase deploy --only firestore:indexes
    ```
  - Monitor index build status in Firebase Console > Firestore > Indexes until state is **Enabled**.

---

## Step 3: Cloud Functions Backend Deployment

- [ ] **Install Cloud Function Dependencies:**
  ```bash
  cd functions
  npm install --production
  cd ..
  ```
- [ ] **Set Function Environment Configuration (Optional):**
  - If using custom rate limiting or administrative keys, configure via Google Cloud Secret Manager or Firebase environment config.
- [ ] **Deploy Cloud Functions:**
  ```bash
  firebase deploy --only functions
  ```
  - Verify all 4 functions deploy with HTTP 200:
    - `submitScore`
    - `getLeaderboard`
    - `migrateGuestData`
    - `updateProfile`

---

## Step 4: Firebase App Check (Recommended for Anti-Abuse)

- [ ] **Enable App Check in Firebase Console:**
  - Navigate to App Check > Apps.
  - Register reCAPTCHA Enterprise or reCAPTCHA v3 provider for the web app.
- [ ] **Enable App Check Verification in Cloud Functions:**
  - In `functions/index.js`, enable `verifyAppCheck(req)` to enforce that only verified web clients can call `submitScore`.

---

## Step 5: Static Asset Deployment (Firebase Hosting)

- [ ] **Verify Production Asset Headers:**
  - Check `firebase.json` for proper cache headers:
    - HTML (`index.html`): `Cache-Control: no-cache, no-store, must-revalidate`
    - Static JS/CSS/Audio: `Cache-Control: public, max-age=31536000, immutable`
- [ ] **Deploy Web App:**
  ```bash
  firebase deploy --only hosting
  ```
- [ ] **Verify Live URL:**
  - Open the live URL on desktop and mobile browsers.

---

## Step 6: Post-Deployment Smoke Verification

- [ ] **Guest Play:**
  - Open an incognito browser window.
  - Verify the player starts as a Guest with a valid `guest_*` ID.
  - Play a game and verify score persists to Local Records.
- [ ] **Google Sign-In:**
  - Click "Sign In with Google" and complete authentication.
  - Verify profile picture, display name, and unique user ID render in the top header and Profile Modal.
- [ ] **Guest Data Migration:**
  - Verify that the previous guest's high score and achievements are merged into the Google account.
  - Verify in Firestore that `migratedGuestIds` contains the previous guest ID.
- [ ] **Profile Customization:**
  - Edit display name and select an avatar emoji in the Profile Modal.
  - Save and verify the changes update instantly without errors.
- [ ] **Global Leaderboard:**
  - Submit a new high score.
  - Open Leaderboards > Global Online.
  - Verify your score appears in the Top 100 with accurate tie-breaking and rank badge.
- [ ] **Offline Handling:**
  - Disconnect network or enable "Offline" in Chrome DevTools Network tab.
  - Verify the offline notification pill appears.
  - Play a game; verify the score queues in `bpb_offline_score_queue`.
  - Re-enable network; verify the queued score automatically syncs to the server.
