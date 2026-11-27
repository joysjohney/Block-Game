-- ==============================================================================
-- Block Puzzle Blast - Stage 3 Forward Recovery Script (Post-Rollback)
-- Note: Re-apply 20261126000003_stage3_rpcs_and_grants.sql after or alongside
--       this script if RPCs were dropped by rollback_stage3.sql.
-- ==============================================================================

BEGIN;

-- 1. Verify backup & archive tables exist
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_backup_scores_stage3') THEN
        RAISE EXCEPTION 'Backup table _backup_scores_stage3 missing – cannot proceed with recovery.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leaderboard_daily_history_archive') THEN
        RAISE EXCEPTION 'Archive table leaderboard_daily_history_archive missing – cannot proceed with recovery.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'scores_rollback_conflicts_archive') THEN
        RAISE EXCEPTION 'Archive table scores_rollback_conflicts_archive missing – cannot proceed with recovery.';
    END IF;
END $$;

-- 2. Restore Stage 3 columns on scores and player_stats
ALTER TABLE public.scores ADD COLUMN IF NOT EXISTS is_new_record BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.player_stats
    ADD COLUMN IF NOT EXISTS last_batch_sync_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS batch_window_inserts INT NOT NULL DEFAULT 0 CHECK (batch_window_inserts >= 0),
    ADD COLUMN IF NOT EXISTS batch_window_requests INT NOT NULL DEFAULT 0 CHECK (batch_window_requests >= 0);

-- 3. Restore original game_session_id and is_new_record for archived conflict rows
ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS scores_game_session_id_key;

UPDATE public.scores s
SET game_session_id = a.original_game_session_id,
    is_new_record = a.is_new_record
FROM public.scores_rollback_conflicts_archive a
WHERE s.id = a.id;

-- Restore is_new_record for non-conflict legacy rows from _backup_scores_stage3 if column existed
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = '_backup_scores_stage3' AND column_name = 'is_new_record'
    ) THEN
        UPDATE public.scores s
        SET is_new_record = b.is_new_record
        FROM public._backup_scores_stage3 b
        WHERE s.id = b.id;
    END IF;
END $$;

ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS scores_user_game_session_key;
ALTER TABLE public.scores ADD CONSTRAINT scores_user_game_session_key UNIQUE (user_id, game_session_id);
ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS chk_scores_daily_challenge_date;
ALTER TABLE public.scores ADD CONSTRAINT chk_scores_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL);

-- 4. Restore surrogate id PK and partial unique indexes on leaderboard_entries
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'leaderboard_entries' AND column_name = 'id'
    ) THEN
        ALTER TABLE public.leaderboard_entries ADD COLUMN id UUID NOT NULL DEFAULT gen_random_uuid();
        ALTER TABLE public.leaderboard_entries DROP CONSTRAINT IF EXISTS leaderboard_entries_pkey;
        ALTER TABLE public.leaderboard_entries ADD PRIMARY KEY (id);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_entries_nondaily
    ON public.leaderboard_entries (mode, user_id)
    WHERE mode != 'daily';

CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_entries_daily
    ON public.leaderboard_entries (user_id, challenge_date)
    WHERE mode = 'daily';

ALTER TABLE public.leaderboard_entries DROP CONSTRAINT IF EXISTS chk_lb_daily_challenge_date;
ALTER TABLE public.leaderboard_entries ADD CONSTRAINT chk_lb_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL);

-- 5. Restore deterministic ordering indexes
DROP INDEX IF EXISTS public.idx_lb_score_ordering;
CREATE INDEX idx_lb_score_ordering
    ON public.leaderboard_entries (mode, score DESC, updated_at ASC, user_id ASC);

DROP INDEX IF EXISTS public.idx_lb_sprint_ordering;
CREATE INDEX idx_lb_sprint_ordering
    ON public.leaderboard_entries (mode, time_ms ASC, updated_at ASC, user_id ASC)
    WHERE mode = 'sprint';

DROP INDEX IF EXISTS public.idx_lb_daily_ordering;
CREATE INDEX idx_lb_daily_ordering
    ON public.leaderboard_entries (challenge_date, score DESC, updated_at ASC, user_id ASC)
    WHERE mode = 'daily';

-- 6. Restore full daily leaderboard history without collapsing dates
INSERT INTO public.leaderboard_entries (
    mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, challenge_date, created_at, updated_at
)
SELECT
    mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, challenge_date, created_at, updated_at
FROM public.leaderboard_daily_history_archive
ON CONFLICT (user_id, challenge_date) WHERE mode = 'daily' DO UPDATE
SET score = GREATEST(leaderboard_entries.score, EXCLUDED.score),
    lines = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.lines ELSE leaderboard_entries.lines END,
    time_ms = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.time_ms ELSE leaderboard_entries.time_ms END,
    display_name = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.display_name ELSE leaderboard_entries.display_name END,
    photo_url = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.photo_url ELSE leaderboard_entries.photo_url END,
    avatar_emoji = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.avatar_emoji ELSE leaderboard_entries.avatar_emoji END,
    updated_at = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.updated_at ELSE leaderboard_entries.updated_at END;

COMMIT;
