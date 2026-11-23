# Supabase Production Deployment Checklist

**Project:** Block Puzzle Blast  
**Target:** Supabase Free Tier  
**Status:** Pre-flight Validation Complete  

Follow this checklist to deploy the Supabase backend and configure the live game.

---

## Step 1: Supabase Project Creation

- [ ] Create a free account at [supabase.com](https://supabase.com/).
- [ ] Create a new project named `block-puzzle-blast` on the **Free Plan ($0/mo)**.
- [ ] Note down:
  - **Project URL:** `https://<project-ref>.supabase.co`
  - **Anon Public Key:** found in Project Settings > API.
  - **Database Password:** securely stored.

---

## Step 2: Database Migration & RLS Execution

- [ ] In Supabase Dashboard, open the **SQL Editor**.
- [ ] Copy the full contents of [`supabase/migrations/20261123000001_initial_schema.sql`](file:///Users/joyspc/RootRace/Block%20game/supabase/migrations/20261123000001_initial_schema.sql).
- [ ] Execute the SQL query.
- [ ] Verify in **Table Editor** that:
  - `profiles` table is created with RLS enabled.
  - `player_stats` table is created with RLS enabled.
  - `scores` table is created with RLS enabled.
  - `leaderboard_entries` table is created with RLS enabled.

---

## Step 3: Google OAuth Setup

- [ ] In [Google Cloud Console](https://console.cloud.google.com/), configure OAuth Consent Screen (External, Support Email).
- [ ] Under **Credentials**, create an OAuth 2.0 Web Client.
- [ ] Add Authorized Redirect URI:
  ```text
  https://<project-ref>.supabase.co/auth/v1/callback
  ```
- [ ] In Supabase Dashboard > **Authentication > Providers > Google**:
  - Enable Google provider.
  - Paste **Client ID** and **Client Secret**.
  - Save.
- [ ] Under **Authentication > URL Configuration**:
  - Set Site URL to your live web hosting domain (or `http://localhost:8080` for local dev).

---

## Step 4: Supabase Edge Functions Deployment

- [ ] Install Supabase CLI:
  ```bash
  npm install -g supabase
  ```
- [ ] Log in and link your project:
  ```bash
  supabase login
  supabase link --project-ref <project-ref>
  ```
- [ ] Deploy the 4 Edge Functions:
  ```bash
  supabase functions deploy submit-score
  supabase functions deploy get-leaderboard
  supabase functions deploy migrate-guest
  supabase functions deploy update-profile
  ```
- [ ] Confirm in Supabase Dashboard > **Edge Functions** that all 4 functions are active.

---

## Step 5: Frontend Client Configuration

- [ ] Open [`js/supabase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/supabase-config.js).
- [ ] Populate `supabaseUrl` and `supabaseAnonKey`:
  ```javascript
  const DEFAULT_CONFIG = {
    supabaseUrl: "https://<your-project-ref>.supabase.co",
    supabaseAnonKey: "<your-anon-key>"
  };
  ```
- [ ] Save the file.

---

## Step 6: Live Smoke Testing Protocol

- [ ] **Guest Play:** Open the game in an incognito window. Verify guest ID renders in header and scores save locally.
- [ ] **Google Sign-In:** Click "Sign In with Google". Verify Google OAuth completes and player name/avatar load into header and Profile screen.
- [ ] **Guest Data Migration:** Verify local high score and achievements are merged into cloud profile.
- [ ] **Score Submission:** Play an authentic game and hard-drop a block. Verify score submits to Supabase and is recorded in `scores`.
- [ ] **Leaderboard Ranking:** Open Leaderboards > Global Online. Verify your score appears on the classic leaderboard with accurate rank.
- [ ] **Profile Customization:** Edit your display name in the Profile Modal. Save and verify it updates in `profiles` and on the leaderboard.
- [ ] **Offline Resilience:** Disconnect internet, play a game, and reconnect. Verify the score synchronizes from the offline queue.

---

## Step 7: Rollback Plan (If Needed)

If an unexpected infrastructure failure occurs on Supabase:
1. Re-point [`js/supabase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/supabase-config.js) or leave placeholder keys to immediately revert the frontend to 100% resilient **Local Guest Mode**.
2. Legacy Firebase files remain preserved in [`js/firebase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/firebase-config.js), `functions/index.js`, and `firestore.rules`.
