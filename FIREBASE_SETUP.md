# [LEGACY - MIGRATED TO SUPABASE]
# Block Puzzle Blast — Firebase & Google Authentication Setup Guide
> **NOTICE:** This backend architecture has been migrated to **Supabase (Free Tier)**.  
> Please refer to [SUPABASE_SETUP_GUIDE.md](file:///Users/joyspc/RootRace/Block%20game/SUPABASE_SETUP_GUIDE.md) for active configuration instructions.

This guide details the complete process for configuring Google Authentication, Cloud Firestore, and Firebase Cloud Functions for **Block Puzzle Blast**.

---

## 1. Create a Firebase Project

1. Visit the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add Project** (or **Create a Project**).
3. Name your project (e.g. `block-puzzle-blast`).
4. (Optional) Enable Google Analytics if desired.
5. Click **Create project** and wait for provisioning to complete.

---

## 2. Register Your Web App & Retrieve Client Configuration

1. In your Firebase Project Overview, click the **Web** icon (`</>`) to add a web application.
2. Enter an App nickname (e.g., `Block Puzzle Blast Web`).
3. (Optional) Check "Also set up Firebase Hosting for this app".
4. Click **Register app**.
5. Copy the `firebaseConfig` object shown on screen:
   ```javascript
   const firebaseConfig = {
     apiKey: "AIzaSy...",
     authDomain: "your-project-id.firebaseapp.com",
     projectId: "your-project-id",
     storageBucket: "your-project-id.firebasestorage.app",
     messagingSenderId: "123456789...",
     appId: "1:123456789:web:abcdef..."
   };
   ```
6. Open [`js/firebase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/firebase-config.js) in this project and replace the placeholder `DEFAULT_CONFIG` with your real keys.

> [!NOTE]
> Firebase Web API keys are client identifiers designed to be publicly embedded in frontend code. They identify your Firebase project to Google APIs and are protected server-side via Firestore Security Rules and Cloud Functions. Never commit Google Cloud service-account private keys (`service-account.json`) to client code or Git repositories.

---

## 3. Enable Google Authentication

1. In the Firebase Console left sidebar, go to **Build** → **Authentication**.
2. Click **Get Started**.
3. Under the **Sign-in method** tab, click **Google**.
4. Toggle **Enable**.
5. Select a **Project support email** from the dropdown.
6. Under **Authorized domains**, ensure:
   - `localhost` is listed (for local testing).
   - Your custom domain or `your-project-id.firebaseapp.com` is listed.
7. Click **Save**.

### OAuth Consent Screen (Google Cloud Console)
If prompted to configure your OAuth consent screen:
1. Open the [Google Cloud Console](https://console.cloud.google.com/) for your project.
2. Navigate to **APIs & Services** → **OAuth consent screen**.
3. Choose **External** user type and provide app name and developer contact email.
4. Save and publish.

---

## 4. Set Up Cloud Firestore Database

1. In Firebase Console, go to **Build** → **Firestore Database**.
2. Click **Create database**.
3. Choose **Start in production mode** (our `firestore.rules` will enforce security).
4. Select a Firestore location closest to your users (e.g. `us-central1` or `europe-west1`).
5. Click **Enable**.

### Firestore Collections Architecture

The game uses three primary collections:

| Collection Path | Purpose | Access Control |
|---|---|---|
| `/users/{uid}` | Player profiles, lifetime career stats, achievements, display names | Publicly readable; writable only by profile owner |
| `/leaderboards/{category}/entries/{uid}` | Mode-specific leaderboards (`overall`, `classic`, `sprint`, `ultra`, `daily`) | Publicly readable; writable exclusively by Cloud Functions |
| `/scores/{scoreId}` | Raw tamper-proof score audit log with server timestamps | Readable only by score owner; written by Cloud Functions |

---

## 5. Deploy Security Rules & Indexes

Install the Firebase CLI if you haven't already:
```bash
npm install -g firebase-tools
```

Log in to your Google account:
```bash
firebase login
```

Associate this local directory with your Firebase project:
```bash
firebase use --add
# Select your newly created Firebase project from the list
```

Deploy the pre-written `firestore.rules` and `firestore.indexes.json`:
```bash
firebase deploy --only firestore:rules,firestore:indexes
```

---

## 6. Deploy Firebase Cloud Functions (Server-Side Anti-Cheat Backend)

The project includes an end-to-end serverless backend in the [`functions/`](file:///Users/joyspc/RootRace/Block%20game/functions) directory.

### Install Functions Dependencies
```bash
cd functions
npm install
cd ..
```

### Deploy Functions to Firebase
```bash
firebase deploy --only functions
```

Once deployment completes, Firebase CLI will output the function URLs:
- `submitScore`: `https://submitscore-<hash>-uc.a.run.app` or `https://<region>-<project-id>.cloudfunctions.net/submitScore`
- `getGlobalLeaderboard`: `https://getgloballeaderboard-<hash>-uc.a.run.app`
- `migrateGuestData`: `https://migrateguestdata-<hash>-uc.a.run.app`

Update `window.__FUNCTIONS_BASE_URL__` or host functions behind Firebase Hosting rewrites as defined in `firebase.json`.

---

## 7. Local Development & Emulator Suite

You can develop, test, and debug authentication and leaderboards locally using the Firebase Emulator Suite without incurring any cloud billing:

1. Start emulators:
   ```bash
   firebase emulators:start
   ```
2. The Emulator UI will be accessible at:
   `http://localhost:4000`
   - Authentication Emulator: `localhost:9099`
   - Firestore Emulator: `localhost:8085`
   - Functions Emulator: `localhost:5001`
   - Hosting Emulator: `localhost:5000`

---

## 8. Verifying Operational Status

> [!IMPORTANT]
> The game operates in **Offline / Local Mode** by default until valid Firebase credentials are added to `js/firebase-config.js`. In Local Mode:
> - Players can immediately play all game modes.
> - High scores, achievements, and career statistics are saved to LocalStorage.
> - When a player connects a Google account, their local records and achievements are automatically migrated to their cloud profile.
