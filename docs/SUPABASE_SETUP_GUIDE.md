# Supabase Setup Guide — Block Puzzle Blast

Complete guide to configuring the **Supabase Free Tier** backend for Block Puzzle Blast, including PostgreSQL database migrations, Row Level Security (RLS), Google OAuth Authentication, and Supabase Edge Functions.

---

## 1. Create Supabase Project (Free Plan)

1. Sign in or create a free account at [supabase.com](https://supabase.com/).
2. Click **New Project** and select an organization.
3. Configure your project:
   - **Name:** `block-puzzle-blast` (or your preferred name)
   - **Database Password:** Generate and securely store a strong database password.
   - **Region:** Choose a region geographically closest to your primary player base.
   - **Pricing Plan:** Select **Free ($0/month)**.
4. Click **Create new project** and wait 1–2 minutes for database provisioning.

---

## 2. Apply Database Schema & RLS Policies

1. In your Supabase Dashboard, navigate to the **SQL Editor** (icon on the left sidebar).
2. Click **New query**.
3. Open [`supabase/migrations/20261123000001_initial_schema.sql`](file:///Users/joyspc/RootRace/Block%20game/supabase/migrations/20261123000001_initial_schema.sql) in your code editor and copy its entire contents.
4. Paste the SQL script into the Supabase SQL Editor and click **Run**.
5. Verify in **Table Editor** that the following tables exist with RLS enabled (shield icon):
   - `profiles`
   - `player_stats`
   - `scores`
   - `leaderboard_entries`

---

## 3. Configure Google OAuth Authentication

### Step A: Google Cloud Console Setup
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a Google Cloud project.
3. Navigate to **APIs & Services > OAuth consent screen**:
   - User Type: **External**
   - App Name: `Block Puzzle Blast`
   - User Support Email: your email
   - Developer Contact Email: your email
   - Click **Save and Continue** through the scopes.
4. Navigate to **APIs & Services > Credentials**:
   - Click **Create Credentials > OAuth client ID**.
   - Application type: **Web application**.
   - Name: `Block Puzzle Blast Web Client`.
   - Under **Authorized redirect URIs**, add your Supabase project callback URL:
     ```text
     https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback
     ```
     *(Find your Project Ref in Supabase Dashboard > Project Settings > General)*.
   - Click **Create** and copy your **Client ID** and **Client Secret**.

### Step B: Supabase Dashboard Provider Configuration
1. In your Supabase Dashboard, navigate to **Authentication > Providers**.
2. Click on **Google** to expand its settings:
   - Toggle **Enable Sign in with Google** to ON.
   - Paste your **Client ID** from Google Cloud Console.
   - Paste your **Client Secret** from Google Cloud Console.
   - Click **Save**.
3. Navigate to **Authentication > URL Configuration**:
   - Under **Site URL**, add your web app's URL (e.g., `https://your-domain.com` or `http://localhost:8080` for local dev).
   - Under **Redirect URLs**, add your web app URL.

---

## 4. Deploy Supabase Edge Functions

Install the Supabase CLI on your development computer if not already installed:

```bash
# macOS via Homebrew:
brew install supabase/tap/supabase

# Or via npm:
npm install -g supabase
```

Log in and link to your remote Supabase project:

```bash
# Login to Supabase account
supabase login

# Link your local workspace to your Supabase project
supabase link --project-ref <YOUR_SUPABASE_PROJECT_REF>
```

Deploy the 4 backend Edge Functions:

```bash
supabase functions deploy submit-score
supabase functions deploy get-leaderboard
supabase functions deploy migrate-guest
supabase functions deploy update-profile
```

*(Note: Supabase Edge Functions automatically receive `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` inside the execution environment).*

---

## 5. Configure Frontend Client

1. Open [`js/supabase-config.js`](file:///Users/joyspc/RootRace/Block%20game/js/supabase-config.js) in the project.
2. Replace the placeholders with your public project credentials found in Supabase Dashboard > **Project Settings > API**:
   ```javascript
   const DEFAULT_CONFIG = {
     supabaseUrl: "https://<YOUR_PROJECT_REF>.supabase.co",
     supabaseAnonKey: "<YOUR_ANON_PUBLIC_KEY>"
   };
   ```
3. Save the file. The game will now automatically connect to your Supabase project!

---

## 6. Verify Local and Production Play

1. Start your local web server:
   ```bash
   python3 -m http.server 8080
   ```
2. Open `http://localhost:8080` in Chrome or mobile browser.
3. Test guest play: play a game and verify score saves to Local Records.
4. Click **Sign In**: verify Google OAuth initiates and redirects back with authenticated profile.
5. Submit a game: verify score appears on the Global Online leaderboard!
