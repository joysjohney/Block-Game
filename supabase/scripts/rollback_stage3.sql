-- ==============================================================================
-- Block Puzzle Blast - Stage 3 Conditional Rollback Script
-- ==============================================================================

BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leaderboard_daily_history_archive') THEN
        RAISE EXCEPTION 'Archive table leaderboard_daily_history_archive already exists.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'scores_rollback_conflicts_archive') THEN
        RAISE EXCEPTION 'Archive table scores_rollback_conflicts_archive already exists.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'scores_rollback_is_new_record_archive') THEN
        RAISE EXCEPTION 'Archive table scores_rollback_is_new_record_archive already exists.';
    END IF;
END $$;

-- 1. Archive daily leaderboard for historical reference (restricted from anon/authenticated)
CREATE TABLE public.leaderboard_daily_history_archive AS
SELECT * FROM public.leaderboard_entries WHERE mode = 'daily';

ALTER TABLE public.leaderboard_daily_history_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.leaderboard_daily_history_archive FROM PUBLIC, anon, authenticated;

-- 1b. Archive is_new_record for ALL scores rows before dropping the column
CREATE TABLE public.scores_rollback_is_new_record_archive AS
SELECT id, is_new_record FROM public.scores;

ALTER TABLE public.scores_rollback_is_new_record_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.scores_rollback_is_new_record_archive FROM PUBLIC, anon, authenticated;

-- 2. Archive conflicting score rows (sharing a duplicate game_session_id across users)
--    Capturing exact post-rollback disambiguated_game_session_id for rn > 1 and retained id for rn = 1.
CREATE TABLE public.scores_rollback_conflicts_archive AS
WITH ranked AS (
    SELECT
        s.*,
        row_number() OVER (PARTITION BY s.game_session_id ORDER BY s.created_at ASC, s.id ASC) AS rn,
        COUNT(*) OVER (PARTITION BY s.game_session_id) AS grp_count
    FROM public.scores s
)
SELECT
    r.id,
    r.user_id,
    r.game_session_id AS original_game_session_id,
    CASE
        WHEN r.rn > 1 THEN ('rb_' || replace(r.id::TEXT, '-', ''))
        ELSE r.game_session_id
    END AS disambiguated_game_session_id,
    r.rn,
    r.is_new_record,
    r.mode,
    r.score,
    r.lines,
    r.level,
    r.duration_ms,
    r.pieces_placed,
    r.challenge_date,
    r.created_at
FROM ranked r
WHERE r.grp_count > 1;

ALTER TABLE public.scores_rollback_conflicts_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.scores_rollback_conflicts_archive FROM PUBLIC, anon, authenticated;

-- 3. Abort if any generated disambiguated_game_session_id collides with an existing row
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.scores_rollback_conflicts_archive a
        JOIN public.scores s ON s.game_session_id = a.disambiguated_game_session_id
        WHERE a.rn > 1
    ) THEN
        RAISE EXCEPTION 'Collision detected: generated rb_<uuid> already exists in public.scores.';
    END IF;
END $$;

-- 4. Revoke and drop Stage 3 RPCs and private schema
REVOKE ALL ON FUNCTION public.submit_live_score(TEXT, TEXT, INT, INT, INT, INT, INT, DATE, UUID) FROM authenticated, service_role;
REVOKE ALL ON FUNCTION public.submit_offline_batch(JSONB, UUID) FROM authenticated, service_role;
DROP FUNCTION IF EXISTS public.submit_live_score(TEXT, TEXT, INT, INT, INT, INT, INT, DATE, UUID);
DROP FUNCTION IF EXISTS public.submit_offline_batch(JSONB, UUID);
DROP FUNCTION IF EXISTS private.process_score_internal(UUID, TEXT, TEXT, INT, INT, INT, INT, INT, DATE, BOOLEAN);
DROP FUNCTION IF EXISTS private.get_player_pb_rank(UUID, TEXT, DATE);
DROP FUNCTION IF EXISTS private.parse_batch_item(JSONB, TIMESTAMPTZ, DATE);
DROP FUNCTION IF EXISTS private.validate_score_metrics(TEXT, INT, INT, INT, INT, INT);
DROP SCHEMA IF EXISTS private RESTRICT;

-- 5. Consolidate daily entries ONLY within the same (user_id, challenge_date) before restoring (mode, user_id) PK
--    Wait: restoring (mode, user_id) PK requires at most 1 row per (mode, user_id); we first consolidate per (user_id, challenge_date)
--    and then if multiple dates exist for one user, historical rows are already preserved in leaderboard_daily_history_archive.
DELETE FROM public.leaderboard_entries a
USING public.leaderboard_entries b
WHERE a.mode = 'daily' AND b.mode = 'daily'
  AND a.user_id = b.user_id
  AND a.challenge_date = b.challenge_date
  AND (
        a.score < b.score OR
        (a.score = b.score AND a.updated_at > b.updated_at) OR
        (a.score = b.score AND a.updated_at = b.updated_at AND a.id > b.id)
      );

DELETE FROM public.leaderboard_entries a
USING public.leaderboard_entries b
WHERE a.mode = 'daily' AND b.mode = 'daily'
  AND a.user_id = b.user_id
  AND a.challenge_date <> b.challenge_date
  AND (
        a.challenge_date < b.challenge_date OR
        (a.challenge_date = b.challenge_date AND a.id > b.id)
      );

-- 6. Drop Stage 3 indexes, constraints & restore original PK on leaderboard_entries
ALTER TABLE public.leaderboard_entries DROP CONSTRAINT IF EXISTS chk_lb_daily_challenge_date;
DROP INDEX IF EXISTS public.uq_lb_entries_nondaily;
DROP INDEX IF EXISTS public.uq_lb_entries_daily;
ALTER TABLE public.leaderboard_entries DROP CONSTRAINT IF EXISTS leaderboard_entries_pkey;
ALTER TABLE public.leaderboard_entries DROP COLUMN IF EXISTS id;
ALTER TABLE public.leaderboard_entries ADD PRIMARY KEY (mode, user_id);

-- Restore original ordering indexes
DROP INDEX IF EXISTS public.idx_lb_score_ordering;
CREATE INDEX idx_lb_score_ordering ON public.leaderboard_entries (mode, score DESC, updated_at ASC);
DROP INDEX IF EXISTS public.idx_lb_sprint_ordering;
CREATE INDEX idx_lb_sprint_ordering ON public.leaderboard_entries (mode, time_ms ASC, updated_at ASC) WHERE mode = 'sprint';
DROP INDEX IF EXISTS public.idx_lb_daily_ordering;
CREATE INDEX idx_lb_daily_ordering ON public.leaderboard_entries (challenge_date, score DESC, updated_at ASC) WHERE mode = 'daily';

-- 7. Disambiguate duplicate session IDs and reinstate global uniqueness
ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS chk_scores_daily_challenge_date;
ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS scores_user_game_session_key;

UPDATE public.scores s
SET game_session_id = a.disambiguated_game_session_id
FROM public.scores_rollback_conflicts_archive a
WHERE s.id = a.id AND a.rn > 1;

ALTER TABLE public.scores ADD CONSTRAINT scores_game_session_id_key UNIQUE (game_session_id);
ALTER TABLE public.scores DROP COLUMN IF EXISTS is_new_record;
ALTER TABLE public.player_stats
    DROP COLUMN IF EXISTS batch_window_requests,
    DROP COLUMN IF EXISTS batch_window_inserts,
    DROP COLUMN IF EXISTS last_batch_sync_at;

COMMIT;
