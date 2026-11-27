-- ==============================================================================
-- Block Puzzle Blast - Stage 3 Schema Migration, Backups & Daily Consolidation
-- Version: 20261126000002
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. PRE-FLIGHT CHECKS (against original schema where surrogate id does not exist)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_pk_cols NAME[];
    v_global_uq_count INT;
    v_unexpected_uq_count INT;
    v_standalone_uq_idx_count INT;
    v_user_id_nullable TEXT;
    v_session_id_nullable TEXT;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'leaderboard_entries'
          AND column_name = 'id'
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: public.leaderboard_entries.id already exists.';
    END IF;

    -- Verify existing primary key on leaderboard_entries covers exactly (mode, user_id)
    SELECT array_agg(a.attname ORDER BY u.ord)
    INTO v_pk_cols
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = u.attnum
    WHERE c.conrelid = 'public.leaderboard_entries'::regclass
      AND c.contype = 'p'
      AND c.conname = 'leaderboard_entries_pkey';

    IF v_pk_cols IS NULL OR v_pk_cols <> ARRAY['mode', 'user_id']::NAME[] THEN
        RAISE EXCEPTION 'Pre-flight failed: Expected primary key leaderboard_entries_pkey on (mode, user_id), found %.', COALESCE(v_pk_cols::TEXT, 'NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE confrelid = 'public.leaderboard_entries'::regclass
          AND contype = 'f'
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: Dependent foreign key constraints reference public.leaderboard_entries; cannot safely drop primary key.';
    END IF;

    -- Verify scores.user_id and scores.game_session_id are NOT NULL and contain no NULLs
    SELECT is_nullable INTO v_user_id_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'scores' AND column_name = 'user_id';

    SELECT is_nullable INTO v_session_id_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'scores' AND column_name = 'game_session_id';

    IF v_user_id_nullable IS DISTINCT FROM 'NO' OR v_session_id_nullable IS DISTINCT FROM 'NO' THEN
        RAISE EXCEPTION 'Pre-flight failed: public.scores(user_id, game_session_id) must be NOT NULL (found user_id=%, game_session_id=%).', v_user_id_nullable, v_session_id_nullable;
    END IF;

    IF EXISTS (SELECT 1 FROM public.scores WHERE user_id IS NULL OR game_session_id IS NULL) THEN
        RAISE EXCEPTION 'Pre-flight failed: NULL user_id or game_session_id rows found in public.scores.';
    END IF;

    -- Inspect existing uniqueness structures on public.scores
    SELECT COUNT(*) INTO v_global_uq_count
    FROM (
        SELECT c.oid
        FROM pg_constraint c
        CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
        WHERE c.conrelid = 'public.scores'::regclass
          AND c.contype = 'u'
        GROUP BY c.oid
        HAVING array_agg(a.attname ORDER BY u.ord) = ARRAY['game_session_id']::NAME[]
    ) g;

    IF v_global_uq_count <> 1 THEN
        RAISE EXCEPTION 'Pre-flight failed: Expected exactly 1 unique constraint on public.scores(game_session_id), found %.', v_global_uq_count;
    END IF;

    SELECT COUNT(*) INTO v_unexpected_uq_count
    FROM (
        SELECT c.oid
        FROM pg_constraint c
        CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
        WHERE c.conrelid = 'public.scores'::regclass
          AND c.contype = 'u'
        GROUP BY c.oid
        HAVING array_agg(a.attname ORDER BY u.ord) <> ARRAY['game_session_id']::NAME[]
    ) uq;

    SELECT COUNT(*) INTO v_standalone_uq_idx_count
    FROM pg_index i
    WHERE i.indrelid = 'public.scores'::regclass
      AND i.indisunique = TRUE
      AND i.indisprimary = FALSE
      AND NOT EXISTS (
          SELECT 1 FROM pg_constraint c
          WHERE c.conindid = i.indexrelid
      );

    IF v_unexpected_uq_count > 0 OR v_standalone_uq_idx_count > 0 THEN
        RAISE EXCEPTION 'Pre-flight failed: Unexpected unique constraints (%) or standalone unique indexes (%) found on public.scores.', v_unexpected_uq_count, v_standalone_uq_idx_count;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.leaderboard_entries
        WHERE mode = 'daily' AND challenge_date IS NULL
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: Found daily leaderboard_entries rows with NULL challenge_date.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.scores
        WHERE mode = 'daily' AND challenge_date IS NULL
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: Found daily public.scores rows with NULL challenge_date.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.scores
        GROUP BY user_id, game_session_id
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: Duplicate (user_id, game_session_id) rows exist in public.scores.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.leaderboard_entries
        WHERE mode != 'daily'
        GROUP BY mode, user_id
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Pre-flight failed: Duplicate (mode, user_id) rows exist for non-daily modes in public.leaderboard_entries.';
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_backup_scores_stage3')
       OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_backup_player_stats_stage3')
       OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_backup_leaderboard_entries_stage3')
       OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'leaderboard_daily_duplicates_archive') THEN
        RAISE EXCEPTION 'Pre-flight failed: Stage 3 backup or archive tables already exist; refusing to overwrite or reuse.';
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. VERIFIED BACKUPS (RESTRICTED FROM anon & authenticated)
-- ------------------------------------------------------------------------------
CREATE TABLE public._backup_scores_stage3 AS
SELECT * FROM public.scores;

ALTER TABLE public._backup_scores_stage3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public._backup_scores_stage3 FROM PUBLIC, anon, authenticated;

CREATE TABLE public._backup_player_stats_stage3 AS
SELECT * FROM public.player_stats;

ALTER TABLE public._backup_player_stats_stage3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public._backup_player_stats_stage3 FROM PUBLIC, anon, authenticated;

CREATE TABLE public._backup_leaderboard_entries_stage3 AS
SELECT * FROM public.leaderboard_entries;

ALTER TABLE public._backup_leaderboard_entries_stage3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public._backup_leaderboard_entries_stage3 FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    v_src_scores BIGINT;
    v_bak_scores BIGINT;
    v_src_stats BIGINT;
    v_bak_stats BIGINT;
    v_src_lb BIGINT;
    v_bak_lb BIGINT;
BEGIN
    SELECT COUNT(*) INTO v_src_scores FROM public.scores;
    SELECT COUNT(*) INTO v_bak_scores FROM public._backup_scores_stage3;
    IF v_src_scores <> v_bak_scores THEN
        RAISE EXCEPTION 'Backup verification failed for scores: source=%, backup=%', v_src_scores, v_bak_scores;
    END IF;

    SELECT COUNT(*) INTO v_src_stats FROM public.player_stats;
    SELECT COUNT(*) INTO v_bak_stats FROM public._backup_player_stats_stage3;
    IF v_src_stats <> v_bak_stats THEN
        RAISE EXCEPTION 'Backup verification failed for player_stats: source=%, backup=%', v_src_stats, v_bak_stats;
    END IF;

    SELECT COUNT(*) INTO v_src_lb FROM public.leaderboard_entries;
    SELECT COUNT(*) INTO v_bak_lb FROM public._backup_leaderboard_entries_stage3;
    IF v_src_lb <> v_bak_lb THEN
        RAISE EXCEPTION 'Backup verification failed for leaderboard_entries: source=%, backup=%', v_src_lb, v_bak_lb;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 3. SCORES & PLAYER_STATS SCHEMA UPDATES
-- ------------------------------------------------------------------------------
ALTER TABLE public.scores
    ADD COLUMN IF NOT EXISTS is_new_record BOOLEAN NOT NULL DEFAULT FALSE;

-- Drop ONLY the verified single-column (game_session_id) unique constraint and replace with (user_id, game_session_id)
DO $$
DECLARE
    v_global_uq_name TEXT;
    v_composite_cols NAME[];
BEGIN
    SELECT c.conname INTO v_global_uq_name
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
    WHERE c.conrelid = 'public.scores'::regclass
      AND c.contype = 'u'
    GROUP BY c.oid, c.conname
    HAVING array_agg(a.attname ORDER BY u.ord) = ARRAY['game_session_id']::NAME[];

    IF v_global_uq_name IS NULL THEN
        RAISE EXCEPTION 'Failed to locate verified global unique constraint on public.scores(game_session_id).';
    END IF;

    EXECUTE format('ALTER TABLE public.scores DROP CONSTRAINT %I', v_global_uq_name);
    ALTER TABLE public.scores ADD CONSTRAINT scores_user_game_session_key UNIQUE (user_id, game_session_id);

    SELECT array_agg(a.attname ORDER BY u.ord) INTO v_composite_cols
    FROM pg_constraint c
    CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
    WHERE c.conrelid = 'public.scores'::regclass
      AND c.contype = 'u'
      AND c.conname = 'scores_user_game_session_key';

    IF v_composite_cols IS NULL OR v_composite_cols <> ARRAY['user_id', 'game_session_id']::NAME[] THEN
        RAISE EXCEPTION 'Composite uniqueness verification failed on public.scores: %', COALESCE(v_composite_cols::TEXT, 'NULL');
    END IF;
END $$;

ALTER TABLE public.scores
    ADD CONSTRAINT chk_scores_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL);

-- Add offline batch sync cooldown & bounded recovery window columns
ALTER TABLE public.player_stats
    ADD COLUMN IF NOT EXISTS last_batch_sync_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS batch_window_inserts INT NOT NULL DEFAULT 0 CHECK (batch_window_inserts >= 0),
    ADD COLUMN IF NOT EXISTS batch_window_requests INT NOT NULL DEFAULT 0 CHECK (batch_window_requests >= 0);

-- ------------------------------------------------------------------------------
-- 4. DAILY LEADERBOARD DUPLICATE ARCHIVAL & RANKED CONSOLIDATION (RESTRICTED)
-- ------------------------------------------------------------------------------
-- Archive ONLY the exact rows scheduled for deletion (rn > 1) using deterministic ROW_NUMBER()
CREATE TABLE public.leaderboard_daily_duplicates_archive AS
WITH ranked AS (
    SELECT
        le.*,
        ROW_NUMBER() OVER (
            PARTITION BY le.user_id, le.challenge_date
            ORDER BY le.score DESC NULLS LAST, le.updated_at ASC NULLS LAST, le.ctid ASC
        ) AS rn
    FROM public.leaderboard_entries le
    WHERE le.mode = 'daily'
)
SELECT
    mode, user_id, display_name, photo_url, avatar_emoji,
    score, lines, time_ms, challenge_date, created_at, updated_at
FROM ranked
WHERE rn > 1;

ALTER TABLE public.leaderboard_daily_duplicates_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.leaderboard_daily_duplicates_archive FROM PUBLIC, anon, authenticated;

-- Consolidate duplicates strictly within (user_id, challenge_date) using identical ROW_NUMBER() ranking.
-- Preserves rn = 1 (highest score, earliest updated_at, smallest ctid) and deletes rn > 1.
DO $$
DECLARE
    v_expected_deletes BIGINT;
    v_deleted_count BIGINT;
BEGIN
    SELECT COUNT(*) INTO v_expected_deletes
    FROM public.leaderboard_daily_duplicates_archive;

    WITH ranked AS (
        SELECT
            ctid AS row_ctid,
            ROW_NUMBER() OVER (
                PARTITION BY user_id, challenge_date
                ORDER BY score DESC NULLS LAST, updated_at ASC NULLS LAST, ctid ASC
            ) AS rn
        FROM public.leaderboard_entries
        WHERE mode = 'daily'
    )
    DELETE FROM public.leaderboard_entries le
    USING ranked r
    WHERE le.ctid = r.row_ctid
      AND r.rn > 1;

    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    IF v_deleted_count <> v_expected_deletes THEN
        RAISE EXCEPTION 'Daily duplicate consolidation mismatch: expected_deletes=%, actual_deleted=%', v_expected_deletes, v_deleted_count;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.leaderboard_entries
        WHERE mode = 'daily'
        GROUP BY user_id, challenge_date
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Daily duplicate consolidation failed: duplicate (user_id, challenge_date) rows remain.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.leaderboard_daily_duplicates_archive a
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.leaderboard_entries le
            WHERE le.mode = 'daily'
              AND le.user_id = a.user_id
              AND le.challenge_date = a.challenge_date
        )
    ) THEN
        RAISE EXCEPTION 'Daily duplicate consolidation failed: survivor missing for archived (user_id, challenge_date) group.';
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 5. SURROGATE PRIMARY KEY & PARTIAL UNIQUE INDEXES ON LEADERBOARD_ENTRIES
-- ------------------------------------------------------------------------------
ALTER TABLE public.leaderboard_entries
    ADD COLUMN id UUID NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE public.leaderboard_entries
    DROP CONSTRAINT leaderboard_entries_pkey;

ALTER TABLE public.leaderboard_entries
    ADD PRIMARY KEY (id);

ALTER TABLE public.leaderboard_entries
    ADD CONSTRAINT chk_lb_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL);

CREATE UNIQUE INDEX uq_lb_entries_nondaily
    ON public.leaderboard_entries (mode, user_id)
    WHERE mode != 'daily';

CREATE UNIQUE INDEX uq_lb_entries_daily
    ON public.leaderboard_entries (user_id, challenge_date)
    WHERE mode = 'daily';

-- ------------------------------------------------------------------------------
-- 6. DETERMINISTIC ORDERING INDEXES (INCLUDING user_id ASC TIE-BREAKER)
-- ------------------------------------------------------------------------------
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

COMMIT;
