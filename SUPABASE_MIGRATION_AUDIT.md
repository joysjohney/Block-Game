# Supabase Migration Audit & Architecture Specification

**Project:** Block Puzzle Blast  
**Scope:** Phase 4 Backend Migration from Google Firebase to Supabase (Free Tier)  
**Date:** November 2026  
**Author:** Senior Full-Stack Cloud & Database Architect  

---

## 1. Executive Summary

This audit assesses the current Firebase Phase 4 architecture and details the end-to-end migration plan to **Supabase**. The primary objective is to transition from Firebase to Supabase's PostgreSQL, Supabase Auth, Row Level Security (RLS), and Supabase Edge Functions to operate completely within the **Supabase Free Tier** without requiring a Firebase Blaze (credit card/pay-as-you-go) billing plan.

All existing game mechanics, Super Rotation System (SRS) rotations, T-Spin algorithms, scoring systems, 10 career metrics, audio synthesis, offline-first queuing, guest play, and UI/UX will be preserved with 100% fidelity.

---

## 2. Existing Firebase Architecture & Component Mapping

```
┌───────────────────────────────────────────────┐        ┌───────────────────────────────────────────────┐
│              Current Firebase Stack           │        │             Target Supabase Stack             │
├───────────────────────────────────────────────┼────────┼───────────────────────────────────────────────┤
│ Firebase Authentication (Google OAuth)        │  ───►  │ Supabase Auth (GoTrue + Google OAuth Provider)│
├───────────────────────────────────────────────┼────────┼───────────────────────────────────────────────┤
│ Cloud Firestore (/users, /scores, /leaderboards│ ───►  │ Supabase PostgreSQL (Relational tables + RLS)  │
├───────────────────────────────────────────────┼────────┼───────────────────────────────────────────────┤
│ Cloud Functions v2 (Node.js 22 HTTPS)         │  ───►  │ Supabase Edge Functions (Deno / TypeScript)   │
├───────────────────────────────────────────────┼────────┼───────────────────────────────────────────────┤
│ Firestore Security Rules (firestore.rules)    │  ───►  │ PostgreSQL Row Level Security (RLS) Policies   │
├───────────────────────────────────────────────┼────────┼───────────────────────────────────────────────┤
│ Client SDK (firebase-app.js, firebase-auth.js)│  ───►  │ @supabase/supabase-js v2 (ESM)                │
└───────────────────────────────────────────────┴────────┴───────────────────────────────────────────────┘
```

---

## 3. Deep-Dive Component Audit

### 3.1 Authentication Flow
- **Current Flow:**
  - `js/auth-service.js` dynamically loads Firebase Auth from `gstatic.com`.
  - Supports Google Sign-In with popup (`signInWithPopup`) and redirect fallback (`signInWithRedirect`) for mobile browsers.
  - Generates persistent local guest identity (`bpb_guest_id`) when unauthenticated.
  - Subscribes via `onAuthStateChanged`.
- **Supabase Target Flow:**
  - Replace Firebase Auth imports with `@supabase/supabase-js`.
  - `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: ... } })`.
  - `supabase.auth.onAuthStateChange((event, session) => ...)` to detect active sessions.
  - Maintain the existing persistent guest identity `bpb_guest_id` in `localStorage`.
  - Guest mode remains the default until the user explicitly signs in.

### 3.2 Database Structure
- **Current Firestore Documents:**
  1. `/users/{userId}`: Contains user profile (`displayName`, `avatarEmoji`, `photoURL`) and all career metrics (`totalGamesPlayed`, `totalScore`, `highestScore`, `totalLinesCleared`, `totalPiecesPlaced`, `averageScore`, `sprintBestMs`, `ultraBestScore`, `dailyStreak`, `achievementsUnlocked`, `migratedGuestIds`).
  2. `/scores/{scoreId}`: Immutable score log containing `gameSessionId`, `userId`, `score`, `lines`, `durationMs`, `piecesPlaced`, `challengeDate`, `timestamp`.
  3. `/leaderboards/{mode}/entries/{userId}`: Per-user mode high score snapshot for fast query resolution.
- **Supabase Relational PostgreSQL Schema:**
  1. `public.profiles`: Stores user identity and cosmetic settings (`id UUID REFERENCES auth.users`, `display_name TEXT`, `avatar_emoji TEXT`, `photo_url TEXT`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`).
  2. `public.player_stats`: Stores the 10 career metrics and migration history (`user_id UUID PRIMARY KEY`, `total_games_played INT`, `total_score BIGINT`, `highest_score INT`, `total_lines_cleared INT`, `total_pieces_placed INT`, `average_score INT`, `sprint_best_ms INT`, `ultra_best_score INT`, `daily_streak INT`, `achievements_unlocked TEXT[]`, `migrated_guest_ids TEXT[]`, `last_submission_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`).
  3. `public.scores`: Validated submission records (`id UUID PRIMARY KEY`, `user_id UUID REFERENCES auth.users`, `game_session_id TEXT UNIQUE`, `mode TEXT`, `score INT`, `lines INT`, `level INT`, `duration_ms INT`, `pieces_placed INT`, `challenge_date DATE`, `created_at TIMESTAMPTZ`).
  4. Leaderboard Queries: Directly querying indexed `scores` (or an optimized materialized / view query) avoiding data synchronization anomalies.

### 3.3 Score Submission & Anti-Cheat Rules
- **Current Rules in Cloud Functions:**
  - Authentication check (Bearer ID token required for global leaderboards).
  - Valid mode in `['overall', 'classic', 'sprint', 'ultra', 'daily', 'zen', 'challenge']`.
  - Plausibility checks:
    - Finite non-negative numbers.
    - Scoring rate ceiling: $\frac{\text{score}}{\text{durationSec}} \le 3500\text{ pts/sec}$.
    - Zero lines ceiling: $\le 2000$ points if lines cleared is 0.
    - Sprint 40L: $\ge 40$ lines, $\ge 8.0\text{s}$ duration.
    - Ultra: duration $\le 200\text{s}$.
    - Human speed limit: $\text{PPS} = \frac{\text{piecesPlaced}}{\text{durationSec}} \le 8.0$.
  - Anti-replay: unique `gameSessionId`.
  - Rate limiting: 1 submission every 4,000 ms per user.
- **Supabase Edge Function (`submit-score`):**
  - Port all anti-cheat formulas directly into TypeScript/Deno.
  - Use `SUPABASE_SERVICE_ROLE_KEY` internally inside Edge Function to execute database updates within a transaction.
  - Enforce `UNIQUE(game_session_id)` constraint in PostgreSQL.

### 3.4 Leaderboard Logic
- **Current Rules:**
  - Modes: `overall` (combines classic, ultra, daily, challenge), `classic`, `sprint` (sorted by `durationMs ASC`), `ultra`, `daily` (filtered by `challengeDate = YYYY-MM-DD`).
  - Timeframes: `all`, `weekly` (7 days), `monthly` (30 days).
  - Tie-breaker: `created_at ASC` (earlier submission wins ties).
- **Supabase Edge Function (`get-leaderboard`):**
  - PostgreSQL SQL query with `ORDER BY score DESC, created_at ASC` (or `time_ms ASC, created_at ASC` for Sprint).
  - Window functions `ROW_NUMBER() OVER (...)` or `RANK()` for exact player rank calculation.

### 3.5 Guest Player Functionality & Migration
- **Current Rules:**
  - Unauthenticated players play completely client-side. Scores store in `Storage` (localStorage / IndexedDB).
  - When signing in, `migrateGuestData` merges local stats into cloud account using non-decreasing invariants (`Math.max` for high score, `Math.min` for sprint time, `Set` union for achievements).
  - Idempotency enforced by recording `guestId` in `migrated_guest_ids`.
- **Supabase Edge Function (`migrate-guest`):**
  - Implements the exact same idempotent merging logic inside a PostgreSQL transaction.

---

## 4. Potential Risks & Mitigation Strategies

| Risk | Impact | Mitigation Strategy |
| :--- | :--- | :--- |
| **Free Tier Inactivity Pause** | Supabase free projects pause after 7 days of inactivity | Document project unpausing in setup guide; keep client resilient with local storage fallback |
| **Edge Function Cold Start** | 100-300ms latency on initial request | Keep client optimistic; show loading indicator; auto-retry on network glitches |
| **CORS / Preflight Latency** | Options requests to Edge Functions | Implement standard CORS headers (`Access-Control-Allow-Origin: *`, `Methods`, `Headers`) |
| **Direct Client DB Writes** | Cheaters tampering with career stats or leaderboards | Strict RLS: Client is only allowed `SELECT` on leaderboards/stats and `UPDATE` on cosmetic profile fields (`display_name`, `avatar_emoji`) |
| **Google OAuth Configuration** | Redirect URI mismatch in Google Cloud Console | Provide explicit callback URL format (`https://<project-ref>.supabase.co/auth/v1/callback`) in setup documentation |

---

## 5. Migration Execution Steps

1. **Step 1:** Create Supabase SQL Migrations (`supabase/migrations/20261123000001_initial_schema.sql`) with tables, indexes, and RLS policies.
2. **Step 2:** Implement Supabase Edge Functions (`submit-score`, `get-leaderboard`, `migrate-guest`, `update-profile`).
3. **Step 3:** Create `js/supabase-config.js` and update client modules (`auth-service.js`, `profile-service.js`, `leaderboard-api.js`, `main.js`).
4. **Step 4:** Build automated Supabase test suite (`test/supabase-suite.js`) validating auth, RLS simulation, Edge Functions, anti-cheat, and guest migration.
5. **Step 5:** Run full regression testing (core 130 tests + phase 4 tests + browser E2E tests).
6. **Step 6:** Generate required documentation deliverables (`SUPABASE_SETUP_GUIDE.md`, `SUPABASE_MIGRATION_REPORT.md`, `SUPABASE_SECURITY_REPORT.md`, `SUPABASE_TEST_RESULTS.md`, `SUPABASE_DEPLOYMENT_CHECKLIST.md`).
