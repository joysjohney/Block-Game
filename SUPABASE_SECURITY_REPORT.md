# Supabase Security & Anti-Cheat Validation Report

**Project:** Block Puzzle Blast  
**Environment:** Supabase PostgreSQL + Edge Functions  
**Date:** November 2026  
**Status:** Fully Hardened & Verified  

---

## 1. Security Architecture Overview

The Supabase security model enforces defense-in-depth across three distinct security perimeters:
1. **Network Perimeter:** Cross-Origin Resource Sharing (CORS) headers and HTTPS on all Edge Functions.
2. **Application / Edge Perimeter:** Cryptographic JWT token verification, client payload sanitization, rate-limiting, and anti-cheat physics filters.
3. **Database Perimeter:** PostgreSQL **Row Level Security (RLS)** policies that strictly restrict direct client operations while granting privileged server operations to Edge Functions via the `service_role`.

```
┌────────────────────────────────────────────────────────┐
│               Public Web / Mobile Client               │
│                                                        │
│  Can ONLY:                                             │
│  • Read public leaderboard entries (SELECT)            │
│  • Read public profiles (SELECT)                       │
│  • Update own cosmetic fields (displayName, emoji)     │
└───────────┬────────────────────────────────┬───────────┘
            │ 1. Read-only / Cosmetic Only   │ 2. Authenticated Calls (Bearer JWT)
            ▼                                ▼
┌───────────────────────┐        ┌───────────────────────┐
│   PostgreSQL (RLS)    │        │ Supabase Edge Function│
│  Blocks ALL direct    │        │  Anti-Cheat Engine:   │
│  writes to stats,     │        │  • PPS <= 8.0         │
│  scores, leaderboards │        │  • Rate <= 3500 pts/s │
└───────────────────────┘        │  • Replay check       │
                                 │  • Rate limit check   │
                                 └───────────┬───────────┘
                                             │ 3. Service Role Write
                                             ▼
                                 ┌───────────────────────┐
                                 │ PostgreSQL (Internal) │
                                 │ Updates player_stats  │
                                 │ and leaderboard snapshot
                                 └───────────────────────┘
```

---

## 2. Row Level Security (RLS) Policy Analysis

Every exposed database table in [`supabase/migrations/20261123000001_initial_schema.sql`](file:///Users/joyspc/RootRace/Block%20game/supabase/migrations/20261123000001_initial_schema.sql) has RLS enabled with explicit denial of client data tampering:

### 2.1 `public.scores` (Score Audit Logs)
- `SELECT`: Allowed for everyone (`USING (true)`).
- `INSERT`: **FORBIDDEN** for clients (`WITH CHECK (false)`).
- `UPDATE`: **FORBIDDEN** for clients (`USING (false)`).
- `DELETE`: **FORBIDDEN** for clients (`USING (false)`).
- *Impact:* A malicious player cannot send a REST request to `supabase.from('scores').insert(...)` to forge scores.

### 2.2 `public.player_stats` (Career Statistics)
- `SELECT`: Allowed for everyone (`USING (true)`).
- `INSERT`: **FORBIDDEN** for clients (`WITH CHECK (false)`).
- `UPDATE`: **FORBIDDEN** for clients (`USING (false)`).
- `DELETE`: **FORBIDDEN** for clients (`USING (false)`).
- *Impact:* Career metrics (`highest_score`, `total_lines_cleared`, etc.) can strictly be written only by the server-side Edge Function.

### 2.3 `public.leaderboard_entries` (Rankings)
- `SELECT`: Allowed for everyone (`USING (true)`).
- `INSERT`: **FORBIDDEN** for clients (`WITH CHECK (false)`).
- `UPDATE`: **FORBIDDEN** for clients (`USING (false)`).
- `DELETE`: **FORBIDDEN** for clients (`USING (false)`).
- *Impact:* Leaderboard rankings cannot be manipulated by client-side queries.

### 2.4 `public.profiles` (Display Info)
- `SELECT`: Allowed for everyone (`USING (true)`).
- `INSERT`: Allowed only for own user ID (`WITH CHECK (auth.uid() = id)`).
- `UPDATE`: Allowed only for own user ID (`USING (auth.uid() = id) WITH CHECK (auth.uid() = id)`).
- `DELETE`: **FORBIDDEN** (`USING (false)`).
- *Impact:* Players can only customize their own display name and avatar; cross-user tampering is impossible.

---

## 3. Server-Authoritative Anti-Cheat Specifications

Implemented in [`supabase/functions/submit-score/index.ts`](file:///Users/joyspc/RootRace/Block%20game/supabase/functions/submit-score/index.ts):

1. **Piece Placement Speed Ceiling:**
   $$\text{PPS} = \frac{\text{piecesPlaced}}{\text{durationSec}} \le 8.0$$
   Human physical capability under the game's Delayed Auto Shift (DAS) and Auto Repeat Rate (ARR) cannot sustainably exceed 8 pieces per second. Submissions exceeding 8 PPS are rejected with HTTP 400.
2. **Score Velocity Ceiling:**
   $$\text{Velocity} = \frac{\text{score}}{\text{durationSec}} \le 3500\text{ pts/s}$$
   Accounts for maximum theoretical back-to-back T-Spin Triples and Perfect Clears. Submissions exceeding 3,500 pts/sec are rejected.
3. **Sprint Mode (40-Line) Invariants:**
   - Requires $\text{lines} \ge 40$.
   - Requires $\text{durationSec} \ge 8.0\text{s}$ (well below human world records).
4. **Ultra Mode (3-Minute) Time Invariant:**
   - Requires $\text{durationSec} \le 200\text{s}$ (3 minutes + 20-second grace period for animations/delays).
5. **Zero Line Clear High-Score Trap:**
   - If $\text{lines} = 0$, score is capped at 2,000 points (soft drop points only). Higher scores with 0 lines are rejected.

---

## 4. Anti-Replay & Concurrency Protection

1. **Session Nonce Deduplication:**
   Every game session creates a unique UUID `gameSessionId` on `game.startNewGame()`. When submitted, the Edge Function checks `scores.where("game_session_id", "==", gameSessionId)`. Replayed submissions are immediately rejected with **HTTP 409 Conflict**.
2. **Atomic Rate Limiting:**
   The Edge Function records `last_submission_at` on the user's `player_stats`. If a subsequent submission arrives within 4,000 ms, it is rejected with **HTTP 429 Too Many Requests**.
3. **Idempotent Guest Migration:**
   When migrating guest statistics, the server records the `guestId` in the `migrated_guest_ids` array on `player_stats`. Repeated calls with the same guest ID are detected and skipped idempotently without re-incrementing totals.
