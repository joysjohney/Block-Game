# Stage 3 Security Implementation Report

## 1. Defects Identified & Remediated

| # | Subsystem | Defect / Root Cause | Fix Implemented |
|---|-----------|---------------------|-----------------|
| 1 | `public.scores` Schema & Backups | Global `UNIQUE(game_session_id)` prevented per-user idempotency; `CREATE TABLE IF NOT EXISTS` on backups could silently reuse incompatible tables; daily `challenge_date` lacked a `CHECK` constraint. | `20261126000002_stage3_schema_and_backups.sql` aborts if backup/archive tables already exist, adds `is_new_record`, replaces global uniqueness with `UNIQUE (user_id, game_session_id)`, and adds `chk_scores_daily_challenge_date`. |
| 2 | Live Idempotency vs. Rate Limit | `submit-score/index.ts` returned HTTP `409` on duplicates and checked rate limit independently without row locking. | `public.submit_live_score` acquires `FOR UPDATE` on `player_stats`, checks `(user_id, game_session_id)` existence **before** the 4-second cooldown, and returns the original recorded result (`status: 200`, `alreadyRecorded: true`) via `INSERT ... ON CONFLICT DO NOTHING`. |
| 3 | Offline Batch Recovery & Cooldown | A binary 60-second lockout after the first successful sub-batch caused subsequent split-retry chunks to fail with HTTP `429`. | Added server-enforced bounded 60-second recovery window columns (`last_batch_sync_at`, `batch_window_inserts`, `batch_window_requests`) on `player_stats`: max 20 new inserts and max 10 batch RPC requests per 60-second window per user under `FOR UPDATE` lock; pure idempotent retries (`v_new_item_count = 0`) do not consume quota. |
| 4 | Batch Envelope vs. Per-Item Contract | Envelope-level `400` responses lacked `batchResults` and `errorCode`, and `retryBatchWithSplit()` previously discarded a 1-item chunk on `400`. | `submit_offline_batch` returns `{ status, success: FALSE, errorCode, error, batchResults: [] }` on all envelope failures. `js/leaderboard-api.js` never discards unprocessed items on envelope `400` or malformed `200` responses without `batchResults`; only per-item `status === 400` entries inside `batchResults` are evicted. |
| 5 | Daily Leaderboard Consolidation | `public.leaderboard_entries` had PK `(mode, user_id)` and lacked `id`; consolidation needed to run before `id` creation. | `20261126000002_stage3_schema_and_backups.sql` consolidates duplicates strictly within `(user_id, challenge_date)` using `ctid` before adding `id UUID` PK, partial unique indexes (`uq_lb_entries_nondaily`, `uq_lb_entries_daily`), `chk_lb_daily_challenge_date`, and deterministic ordering indexes with `user_id ASC`. |
| 6 | Deterministic Ranking Parity | `get-leaderboard/index.ts` lacked `user_id ASC` tie-breaker, omitted `updated_at`/`user_id` tie-breakers in `countQuery`, and omitted `challenge_date` filtering in out-of-page daily lookup. | Added `.order("user_id", { ascending: true })`, `challenge_date` filtering for `daily`, and full tie-breaker `.or(...)` logic to `countQuery` matching `private.get_player_pb_rank`. |
| 7 | Rollback & Forward Recovery | Rollback/recovery scripts needed exact `disambiguated_game_session_id` mapping, collision checks, and matching schema/index targets. | `supabase/scripts/rollback_stage3.sql` archives conflicts with exact `rb_<uuid>` mapping (`rn > 1`), aborts on collision, and restores `(mode, user_id)` PK; `supabase/scripts/recover_stage3_from_archive.sql` verifies archives, restores columns/constraints/indexes, and restores daily history using `ON CONFLICT (user_id, challenge_date) WHERE mode = 'daily'`. |

## 2. Verification Status Breakdown

- **Verified by source inspection:** All SQL migrations, rollback/recovery scripts, Edge Functions, and `js/leaderboard-api.js`.
- **Verified by automated local tests:** `test/stage3-security-verification.js` (15/15), `test/get-leaderboard-validation.js` (30/30), `test/leaderboard-xss.js` (14/14), `test/suite.js` (130/130), `test/supabase-security-penetration.js` (26/26).
- **Verified by local PostgreSQL execution:** **NOT RUN** (`psql`, `pg_query`, and `supabase` CLI are not installed in this workspace).
- **Verified against live staging:** **NOT RUN**.
- **Not verified:** Runtime SQL syntax/execution against PostgreSQL, Deno Edge Function runtime execution, and browser E2E against a live Supabase project.

## 3. Security Trade-offs

- **Bounded 60-Second Batch Window (`<= 20` inserts, `<= 10` requests):** Allowing up to 10 sub-batch requests within a 60-second window (capped at 20 total new inserts) enables split-retry recovery to finish within one window without a 60-second wait per chunk, while preserving the 20-game/60s server-enforced ceiling and preventing caller-controlled bypasses.
