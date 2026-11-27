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

-- Restore is_new_record for ALL scores rows from scores_rollback_is_new_record_archive (if present)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_tables
        WHERE schemaname = 'public' AND tablename = 'scores_rollback_is_new_record_archive'
    ) THEN
        UPDATE public.scores s
        SET is_new_record = r.is_new_record
        FROM public.scores_rollback_is_new_record_archive r
        WHERE s.id = r.id;
    ELSIF EXISTS (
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

-- 7. Restore private schema, Stage 3 RPCs, ownership and grants
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 1. SHARED SCORE METRICS VALIDATOR
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.validate_score_metrics(
    p_mode TEXT,
    p_score INT,
    p_lines INT,
    p_level INT,
    p_duration_ms INT,
    p_pieces_placed INT
) RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_duration_sec NUMERIC;
    v_points_per_sec NUMERIC;
    v_pps NUMERIC;
BEGIN
    IF p_mode IS NULL OR p_mode NOT IN ('overall', 'classic', 'sprint', 'ultra', 'daily', 'zen', 'challenge') THEN
        RETURN 'Invalid game mode';
    END IF;

    IF p_score IS NULL OR p_lines IS NULL OR p_level IS NULL OR p_duration_ms IS NULL OR p_pieces_placed IS NULL THEN
        RETURN 'Missing required numeric metric';
    END IF;

    IF p_score < 0 OR p_lines < 0 OR p_pieces_placed < 0 OR p_duration_ms <= 0 THEN
        RETURN 'Negative or zero duration values are invalid';
    END IF;

    IF p_level < 1 OR p_level > 50 THEN
        RETURN 'Invalid level value (must be between 1 and 50)';
    END IF;

    v_duration_sec := p_duration_ms::NUMERIC / 1000.0;
    v_points_per_sec := p_score::NUMERIC / v_duration_sec;

    IF v_points_per_sec > 3500.0 THEN
        RETURN 'Excessive score rate';
    END IF;

    IF p_lines = 0 AND p_score > 2000 THEN
        RETURN 'Score too high without any line clears';
    END IF;

    IF p_mode = 'sprint' THEN
        IF p_lines < 40 THEN
            RETURN 'Sprint mode requires clearing at least 40 lines';
        END IF;
        IF p_duration_ms < 8000 THEN
            RETURN 'Sprint completion time physically implausible (<8s)';
        END IF;
    END IF;

    IF p_mode = 'ultra' AND p_duration_ms > 200000 THEN
        RETURN 'Ultra mode duration exceeded 3 minutes';
    END IF;

    IF p_pieces_placed > 0 THEN
        v_pps := p_pieces_placed::NUMERIC / v_duration_sec;
        IF v_pps > 8.0 THEN
            RETURN 'Infeasible piece placement speed';
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. SAFE BATCH ITEM PARSER & VALIDATOR (NO UNSAFE CASTS)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.parse_batch_item(
    p_item JSONB,
    p_now TIMESTAMPTZ,
    p_server_today DATE
) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_session_id TEXT;
    v_mode TEXT;
    v_raw_num TEXT;
    v_big BIGINT;
    v_score INT;
    v_lines INT;
    v_level INT;
    v_duration_ms INT;
    v_pieces_placed INT;
    v_ts_text TEXT;
    v_client_ts TIMESTAMPTZ;
    v_date_text TEXT;
    v_year INT;
    v_month INT;
    v_day INT;
    v_max_day INT;
    v_challenge_date DATE;
    v_metric_err TEXT;
BEGIN
    IF p_item IS NULL OR jsonb_typeof(p_item) IS DISTINCT FROM 'object' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', 'unknown', 'error', 'Batch item must be a JSON object');
    END IF;

    -- gameSessionId
    IF NOT (p_item ? 'gameSessionId') OR jsonb_typeof(p_item->'gameSessionId') IS DISTINCT FROM 'string' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', 'unknown', 'error', 'gameSessionId must be a non-null string');
    END IF;
    v_session_id := p_item->>'gameSessionId';
    IF v_session_id !~ '^[A-Za-z0-9_-]{8,64}$' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', COALESCE(left(v_session_id, 64), 'unknown'), 'error', 'Invalid gameSessionId format');
    END IF;

    -- mode
    IF NOT (p_item ? 'mode') OR jsonb_typeof(p_item->'mode') IS DISTINCT FROM 'string' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'mode must be a non-null string');
    END IF;
    v_mode := p_item->>'mode';

    -- score
    IF NOT (p_item ? 'score') OR jsonb_typeof(p_item->'score') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'score must be a non-null integer');
    END IF;
    v_raw_num := p_item->>'score';
    IF v_raw_num !~ '^-?[0-9]+$' OR char_length(v_raw_num) > 11 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'score must be an integer without decimals or overflow');
    END IF;
    v_big := v_raw_num::BIGINT;
    IF v_big < -2147483648 OR v_big > 2147483647 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'score out of 32-bit integer range');
    END IF;
    v_score := v_big::INT;

    -- lines
    IF NOT (p_item ? 'lines') OR jsonb_typeof(p_item->'lines') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'lines must be a non-null integer');
    END IF;
    v_raw_num := p_item->>'lines';
    IF v_raw_num !~ '^-?[0-9]+$' OR char_length(v_raw_num) > 11 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'lines must be an integer without decimals or overflow');
    END IF;
    v_big := v_raw_num::BIGINT;
    IF v_big < -2147483648 OR v_big > 2147483647 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'lines out of 32-bit integer range');
    END IF;
    v_lines := v_big::INT;

    -- level
    IF NOT (p_item ? 'level') OR jsonb_typeof(p_item->'level') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'level must be a non-null integer');
    END IF;
    v_raw_num := p_item->>'level';
    IF v_raw_num !~ '^-?[0-9]+$' OR char_length(v_raw_num) > 11 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'level must be an integer without decimals or overflow');
    END IF;
    v_big := v_raw_num::BIGINT;
    IF v_big < -2147483648 OR v_big > 2147483647 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'level out of 32-bit integer range');
    END IF;
    v_level := v_big::INT;

    -- durationMs
    IF NOT (p_item ? 'durationMs') OR jsonb_typeof(p_item->'durationMs') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'durationMs must be a non-null integer');
    END IF;
    v_raw_num := p_item->>'durationMs';
    IF v_raw_num !~ '^-?[0-9]+$' OR char_length(v_raw_num) > 11 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'durationMs must be an integer without decimals or overflow');
    END IF;
    v_big := v_raw_num::BIGINT;
    IF v_big < -2147483648 OR v_big > 2147483647 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'durationMs out of 32-bit integer range');
    END IF;
    v_duration_ms := v_big::INT;

    -- piecesPlaced
    IF NOT (p_item ? 'piecesPlaced') OR jsonb_typeof(p_item->'piecesPlaced') IS DISTINCT FROM 'number' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'piecesPlaced must be a non-null integer');
    END IF;
    v_raw_num := p_item->>'piecesPlaced';
    IF v_raw_num !~ '^-?[0-9]+$' OR char_length(v_raw_num) > 11 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'piecesPlaced must be an integer without decimals or overflow');
    END IF;
    v_big := v_raw_num::BIGINT;
    IF v_big < -2147483648 OR v_big > 2147483647 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'piecesPlaced out of 32-bit integer range');
    END IF;
    v_pieces_placed := v_big::INT;

    -- clientTimestamp (must include explicit timezone offset or Z)
    IF NOT (p_item ? 'clientTimestamp') OR jsonb_typeof(p_item->'clientTimestamp') IS DISTINCT FROM 'string' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'clientTimestamp must be a non-null ISO-8601 string');
    END IF;
    v_ts_text := p_item->>'clientTimestamp';
    IF v_ts_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'clientTimestamp must be ISO-8601 with explicit timezone');
    END IF;
    BEGIN
        v_client_ts := v_ts_text::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'Invalid clientTimestamp value');
    END;

    IF v_client_ts < (p_now - INTERVAL '30 days') OR v_client_ts > (p_now + INTERVAL '5 minutes') THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'clientTimestamp outside allowed 30-day window');
    END IF;

    -- challengeDate (required for daily mode; optional for others)
    IF v_mode = 'daily' THEN
        IF NOT (p_item ? 'challengeDate') OR jsonb_typeof(p_item->'challengeDate') IS DISTINCT FROM 'string' THEN
            RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'challengeDate is required for daily mode');
        END IF;
        v_date_text := p_item->>'challengeDate';
    ELSIF (p_item ? 'challengeDate') AND jsonb_typeof(p_item->'challengeDate') IS DISTINCT FROM 'null' THEN
        IF jsonb_typeof(p_item->'challengeDate') IS DISTINCT FROM 'string' THEN
            RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'challengeDate must be a YYYY-MM-DD string');
        END IF;
        v_date_text := p_item->>'challengeDate';
    ELSE
        v_date_text := to_char(p_server_today, 'YYYY-MM-DD');
    END IF;

    IF v_date_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'challengeDate must match YYYY-MM-DD');
    END IF;

    v_year := substring(v_date_text, 1, 4)::INT;
    v_month := substring(v_date_text, 6, 2)::INT;
    v_day := substring(v_date_text, 9, 2)::INT;
    IF v_year < 1 OR v_month < 1 OR v_month > 12 OR v_day < 1 THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'Invalid calendar challengeDate');
    END IF;
    v_max_day := CASE v_month
        WHEN 2 THEN CASE WHEN (v_year % 4 = 0 AND v_year % 100 != 0) OR (v_year % 400 = 0) THEN 29 ELSE 28 END
        WHEN 4 THEN 30 WHEN 6 THEN 30 WHEN 9 THEN 30 WHEN 11 THEN 30
        ELSE 31
    END;
    IF v_day > v_max_day THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'Non-existent calendar challengeDate');
    END IF;
    v_challenge_date := v_date_text::DATE;

    IF v_mode = 'daily' THEN
        -- Enforce 36-hour grace period after the UTC challenge day ends, plus UTC+14 forward timezone allowance
        IF v_challenge_date > ((p_now + INTERVAL '14 hours') AT TIME ZONE 'UTC')::DATE
           OR p_now > (((v_challenge_date + 1)::TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '36 hours') THEN
            RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', 'challengeDate outside 36-hour daily grace window');
        END IF;
    END IF;

    -- Physics & metric plausibility
    v_metric_err := private.validate_score_metrics(v_mode, v_score, v_lines, v_level, v_duration_ms, v_pieces_placed);
    IF v_metric_err IS NOT NULL THEN
        RETURN jsonb_build_object('valid', FALSE, 'gameSessionId', v_session_id, 'error', v_metric_err);
    END IF;

    RETURN jsonb_build_object(
        'valid', TRUE,
        'gameSessionId', v_session_id,
        'mode', v_mode,
        'score', v_score,
        'lines', v_lines,
        'level', v_level,
        'durationMs', v_duration_ms,
        'piecesPlaced', v_pieces_placed,
        'clientTimestamp', v_client_ts,
        'challengeDate', v_challenge_date
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. DETERMINISTIC PERSONAL-BEST RANK HELPER
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.get_player_pb_rank(
    p_user_id UUID,
    p_mode TEXT,
    p_challenge_date DATE
) RETURNS INT
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_pb_score INT;
    v_pb_time INT;
    v_pb_updated_at TIMESTAMPTZ;
    v_rank INT;
BEGIN
    IF p_mode = 'sprint' THEN
        SELECT time_ms, updated_at INTO v_pb_time, v_pb_updated_at
        FROM public.leaderboard_entries
        WHERE mode = 'sprint' AND user_id = p_user_id;
        IF v_pb_time IS NULL THEN RETURN NULL; END IF;
        SELECT count(*) + 1 INTO v_rank
        FROM public.leaderboard_entries
        WHERE mode = 'sprint'
          AND (
                time_ms < v_pb_time OR
                (time_ms = v_pb_time AND updated_at < v_pb_updated_at) OR
                (time_ms = v_pb_time AND updated_at = v_pb_updated_at AND user_id < p_user_id)
              );
        RETURN v_rank;
    ELSIF p_mode = 'daily' THEN
        SELECT score, updated_at INTO v_pb_score, v_pb_updated_at
        FROM public.leaderboard_entries
        WHERE mode = 'daily' AND user_id = p_user_id AND challenge_date = p_challenge_date;
        IF v_pb_score IS NULL THEN RETURN NULL; END IF;
        SELECT count(*) + 1 INTO v_rank
        FROM public.leaderboard_entries
        WHERE mode = 'daily' AND challenge_date = p_challenge_date
          AND (
                score > v_pb_score OR
                (score = v_pb_score AND updated_at < v_pb_updated_at) OR
                (score = v_pb_score AND updated_at = v_pb_updated_at AND user_id < p_user_id)
              );
        RETURN v_rank;
    ELSE
        SELECT score, updated_at INTO v_pb_score, v_pb_updated_at
        FROM public.leaderboard_entries
        WHERE mode = p_mode AND user_id = p_user_id;
        IF v_pb_score IS NULL THEN RETURN NULL; END IF;
        SELECT count(*) + 1 INTO v_rank
        FROM public.leaderboard_entries
        WHERE mode = p_mode
          AND (
                score > v_pb_score OR
                (score = v_pb_score AND updated_at < v_pb_updated_at) OR
                (score = v_pb_score AND updated_at = v_pb_updated_at AND user_id < p_user_id)
              );
        RETURN v_rank;
    END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. INTERNAL ATOMIC SCORE PROCESSOR
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.process_score_internal(
    p_user_id UUID,
    p_game_session_id TEXT,
    p_mode TEXT,
    p_score INT,
    p_lines INT,
    p_level INT,
    p_duration_ms INT,
    p_pieces_placed INT,
    p_challenge_date DATE,
    p_is_batch BOOLEAN
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_inserted_id UUID;
    v_existing_score INT;
    v_existing_mode TEXT;
    v_existing_duration INT;
    v_existing_date DATE;
    v_existing_is_new BOOLEAN;
    v_existing_created_at TIMESTAMPTZ;
    v_existing_time INT;
    v_display_name TEXT := 'Player';
    v_photo_url TEXT := NULL;
    v_avatar_emoji TEXT := '⚡';
    v_is_new_record BOOLEAN := FALSE;
    v_rank INT;
BEGIN
    INSERT INTO public.scores (
        user_id, game_session_id, mode, score, lines, level, duration_ms, pieces_placed, challenge_date, created_at
    ) VALUES (
        p_user_id, p_game_session_id, p_mode, p_score, p_lines, p_level, p_duration_ms, p_pieces_placed, p_challenge_date, v_now
    )
    ON CONFLICT (user_id, game_session_id) DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NULL THEN
        SELECT score, mode, duration_ms, challenge_date, is_new_record, created_at
        INTO v_existing_score, v_existing_mode, v_existing_duration, v_existing_date, v_existing_is_new, v_existing_created_at
        FROM public.scores
        WHERE user_id = p_user_id AND game_session_id = p_game_session_id;

        v_rank := private.get_player_pb_rank(p_user_id, v_existing_mode, v_existing_date);

        RETURN jsonb_build_object(
            'status', 200,
            'success', TRUE,
            'alreadyRecorded', TRUE,
            'score', v_existing_score,
            'mode', v_existing_mode,
            'durationMs', v_existing_duration,
            'rank', v_rank,
            'isNewRecord', v_existing_is_new,
            'recordedAt', v_existing_created_at
        );
    END IF;

    UPDATE public.player_stats
    SET total_games_played = total_games_played + 1,
        total_score = total_score + p_score,
        highest_score = GREATEST(highest_score, p_score),
        total_lines_cleared = total_lines_cleared + p_lines,
        total_pieces_placed = total_pieces_placed + p_pieces_placed,
        average_score = ROUND((total_score + p_score)::NUMERIC / (total_games_played + 1)),
        sprint_best_ms = CASE WHEN p_mode = 'sprint' THEN LEAST(COALESCE(sprint_best_ms, p_duration_ms), p_duration_ms) ELSE sprint_best_ms END,
        ultra_best_score = CASE WHEN p_mode = 'ultra' THEN GREATEST(ultra_best_score, p_score) ELSE ultra_best_score END,
        last_submission_at = v_now,
        updated_at = v_now
    WHERE user_id = p_user_id;

    SELECT display_name, photo_url, avatar_emoji
    INTO v_display_name, v_photo_url, v_avatar_emoji
    FROM public.profiles
    WHERE id = p_user_id;

    v_display_name := COALESCE(NULLIF(TRIM(v_display_name), ''), 'Player');
    v_avatar_emoji := COALESCE(NULLIF(TRIM(v_avatar_emoji), ''), '⚡');

    IF p_mode = 'daily' THEN
        SELECT score INTO v_existing_score
        FROM public.leaderboard_entries
        WHERE mode = 'daily' AND user_id = p_user_id AND challenge_date = p_challenge_date;
        IF v_existing_score IS NULL OR p_score > v_existing_score THEN
            v_is_new_record := TRUE;
            INSERT INTO public.leaderboard_entries (
                mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, challenge_date, updated_at
            ) VALUES (
                'daily', p_user_id, v_display_name, v_photo_url, v_avatar_emoji, p_score, p_lines, p_duration_ms, p_challenge_date, v_now
            )
            ON CONFLICT (user_id, challenge_date) WHERE mode = 'daily' DO UPDATE
            SET score = EXCLUDED.score, lines = EXCLUDED.lines, time_ms = EXCLUDED.time_ms,
                display_name = EXCLUDED.display_name, photo_url = EXCLUDED.photo_url,
                avatar_emoji = EXCLUDED.avatar_emoji, updated_at = EXCLUDED.updated_at;
        END IF;
    ELSIF p_mode = 'sprint' THEN
        SELECT time_ms INTO v_existing_time
        FROM public.leaderboard_entries
        WHERE mode = 'sprint' AND user_id = p_user_id;
        IF v_existing_time IS NULL OR p_duration_ms < v_existing_time THEN
            v_is_new_record := TRUE;
            INSERT INTO public.leaderboard_entries (
                mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, updated_at
            ) VALUES (
                'sprint', p_user_id, v_display_name, v_photo_url, v_avatar_emoji, p_score, p_lines, p_duration_ms, v_now
            )
            ON CONFLICT (mode, user_id) WHERE mode != 'daily' DO UPDATE
            SET time_ms = EXCLUDED.time_ms, score = EXCLUDED.score, lines = EXCLUDED.lines,
                display_name = EXCLUDED.display_name, photo_url = EXCLUDED.photo_url,
                avatar_emoji = EXCLUDED.avatar_emoji, updated_at = EXCLUDED.updated_at;
        END IF;
    ELSE
        SELECT score INTO v_existing_score
        FROM public.leaderboard_entries
        WHERE mode = p_mode AND user_id = p_user_id;
        IF v_existing_score IS NULL OR p_score > v_existing_score THEN
            v_is_new_record := TRUE;
            INSERT INTO public.leaderboard_entries (
                mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, updated_at
            ) VALUES (
                p_mode, p_user_id, v_display_name, v_photo_url, v_avatar_emoji, p_score, p_lines, p_duration_ms, v_now
            )
            ON CONFLICT (mode, user_id) WHERE mode != 'daily' DO UPDATE
            SET score = EXCLUDED.score, lines = EXCLUDED.lines, time_ms = EXCLUDED.time_ms,
                display_name = EXCLUDED.display_name, photo_url = EXCLUDED.photo_url,
                avatar_emoji = EXCLUDED.avatar_emoji, updated_at = EXCLUDED.updated_at;
        END IF;
    END IF;

    IF v_is_new_record THEN
        UPDATE public.scores SET is_new_record = TRUE WHERE id = v_inserted_id;
    END IF;

    IF p_mode != 'sprint' THEN
        INSERT INTO public.leaderboard_entries (
            mode, user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, updated_at
        ) VALUES (
            'overall', p_user_id, v_display_name, v_photo_url, v_avatar_emoji, p_score, p_lines, p_duration_ms, v_now
        )
        ON CONFLICT (mode, user_id) WHERE mode != 'daily' DO UPDATE
        SET score = GREATEST(leaderboard_entries.score, EXCLUDED.score),
            lines = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.lines ELSE leaderboard_entries.lines END,
            display_name = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.display_name ELSE leaderboard_entries.display_name END,
            photo_url = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.photo_url ELSE leaderboard_entries.photo_url END,
            avatar_emoji = CASE WHEN EXCLUDED.score > leaderboard_entries.score THEN EXCLUDED.avatar_emoji ELSE leaderboard_entries.avatar_emoji END,
            updated_at = v_now
        WHERE EXCLUDED.score > leaderboard_entries.score;
    END IF;

    v_rank := private.get_player_pb_rank(p_user_id, p_mode, p_challenge_date);

    RETURN jsonb_build_object(
        'status', 200,
        'success', TRUE,
        'alreadyRecorded', FALSE,
        'score', p_score,
        'mode', p_mode,
        'durationMs', p_duration_ms,
        'rank', v_rank,
        'isNewRecord', v_is_new_record,
        'recordedAt', v_now
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. PUBLIC LIVE SCORE RPC (IDEMPOTENCY BEFORE RATE LIMIT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_live_score(
    p_game_session_id TEXT,
    p_mode TEXT,
    p_score INT,
    p_lines INT,
    p_level INT,
    p_duration_ms INT,
    p_pieces_placed INT,
    p_challenge_date DATE DEFAULT NULL,
    p_user_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_server_today DATE := (v_now AT TIME ZONE 'UTC')::DATE;
    v_effective_date DATE;
    v_metric_err TEXT;
    v_stats public.player_stats%ROWTYPE;
    v_existing_id UUID;
BEGIN
    IF auth.role() = 'service_role' THEN
        IF p_user_id IS NULL THEN
            RETURN jsonb_build_object('status', 400, 'error', 'p_user_id is required for service_role calls.');
        END IF;
        v_user_id := p_user_id;
    ELSIF auth.role() = 'authenticated' THEN
        v_user_id := auth.uid();
        IF v_user_id IS NULL THEN
            RETURN jsonb_build_object('status', 401, 'error', 'Authentication required.');
        END IF;
        IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_user_id THEN
            RETURN jsonb_build_object('status', 403, 'error', 'Forbidden: Caller identity mismatch.');
        END IF;
    ELSE
        RETURN jsonb_build_object('status', 401, 'error', 'Authentication required.');
    END IF;

    IF p_game_session_id IS NULL OR p_game_session_id !~ '^[A-Za-z0-9_-]{8,64}$' THEN
        RETURN jsonb_build_object('status', 400, 'error', 'Valid gameSessionId is required (8-64 alphanumeric/underscore/hyphen chars).');
    END IF;

    v_metric_err := private.validate_score_metrics(p_mode, p_score, p_lines, p_level, p_duration_ms, p_pieces_placed);
    IF v_metric_err IS NOT NULL THEN
        RETURN jsonb_build_object('status', 400, 'error', v_metric_err);
    END IF;

    v_effective_date := COALESCE(p_challenge_date, v_server_today);
    IF p_mode = 'daily' THEN
        IF p_challenge_date IS NULL THEN
            RETURN jsonb_build_object('status', 400, 'error', 'challengeDate is required for daily mode.');
        END IF;
        IF p_challenge_date > ((v_now + INTERVAL '14 hours') AT TIME ZONE 'UTC')::DATE
           OR v_now > (((p_challenge_date + 1)::TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '36 hours') THEN
            RETURN jsonb_build_object('status', 400, 'error', 'challengeDate outside 36-hour daily grace window.');
        END IF;
    END IF;

    -- Acquire per-user row lock before idempotency & cooldown checks
    INSERT INTO public.player_stats (user_id, created_at, updated_at)
    VALUES (v_user_id, v_now, v_now)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_stats
    FROM public.player_stats
    WHERE user_id = v_user_id
    FOR UPDATE;

    -- Idempotency BEFORE 4-second rate limit: retries of already-recorded sessions return original result
    SELECT id INTO v_existing_id
    FROM public.scores
    WHERE user_id = v_user_id AND game_session_id = p_game_session_id;

    IF v_existing_id IS NOT NULL THEN
        RETURN private.process_score_internal(
            v_user_id, p_game_session_id, p_mode, p_score, p_lines, p_level, p_duration_ms, p_pieces_placed, v_effective_date, FALSE
        );
    END IF;

    -- Rate limit for new submissions
    IF v_stats.last_submission_at IS NOT NULL AND (v_now - v_stats.last_submission_at) < INTERVAL '4 seconds' THEN
        RETURN jsonb_build_object('status', 429, 'error', 'Rate limit exceeded. Please wait a few seconds between submissions.');
    END IF;

    RETURN private.process_score_internal(
        v_user_id, p_game_session_id, p_mode, p_score, p_lines, p_level, p_duration_ms, p_pieces_placed, v_effective_date, FALSE
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. PUBLIC OFFLINE BATCH RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_offline_batch(
    p_batch JSONB,
    p_user_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_server_today DATE := (v_now AT TIME ZONE 'UTC')::DATE;
    v_stats public.player_stats%ROWTYPE;
    v_item JSONB;
    v_parsed JSONB;
    v_results JSONB := '[]'::JSONB;
    v_seen_sessions TEXT[] := '{}';
    v_total_duration BIGINT := 0;
    v_earliest_start TIMESTAMPTZ := v_now;
    v_item_start TIMESTAMPTZ;
    v_successful_inserts INT := 0;
    v_item_res JSONB;
    v_session_id TEXT;
    v_duration_ms INT;
    v_item_ts TIMESTAMPTZ;
    v_window_active BOOLEAN := FALSE;
    v_new_item_count INT := 0;
BEGIN
    IF auth.role() = 'service_role' THEN
        IF p_user_id IS NULL THEN
            RETURN jsonb_build_object('status', 400, 'success', FALSE, 'errorCode', 'ENVELOPE_INVALID', 'error', 'p_user_id is required for service_role calls.', 'batchResults', '[]'::JSONB);
        END IF;
        v_user_id := p_user_id;
    ELSIF auth.role() = 'authenticated' THEN
        v_user_id := auth.uid();
        IF v_user_id IS NULL THEN
            RETURN jsonb_build_object('status', 401, 'success', FALSE, 'errorCode', 'UNAUTHORIZED', 'error', 'Authentication required.', 'batchResults', '[]'::JSONB);
        END IF;
        IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_user_id THEN
            RETURN jsonb_build_object('status', 403, 'success', FALSE, 'errorCode', 'FORBIDDEN', 'error', 'Forbidden: Caller identity mismatch.', 'batchResults', '[]'::JSONB);
        END IF;
    ELSE
        RETURN jsonb_build_object('status', 401, 'success', FALSE, 'errorCode', 'UNAUTHORIZED', 'error', 'Authentication required.', 'batchResults', '[]'::JSONB);
    END IF;

    IF p_batch IS NULL OR jsonb_typeof(p_batch) IS DISTINCT FROM 'array' THEN
        RETURN jsonb_build_object('status', 400, 'success', FALSE, 'errorCode', 'ENVELOPE_INVALID', 'error', 'Payload must be a JSON array.', 'batchResults', '[]'::JSONB);
    END IF;
    IF jsonb_array_length(p_batch) < 1 OR jsonb_array_length(p_batch) > 20 THEN
        RETURN jsonb_build_object('status', 400, 'success', FALSE, 'errorCode', 'ENVELOPE_INVALID', 'error', 'Batch size must be between 1 and 20 games.', 'batchResults', '[]'::JSONB);
    END IF;

    INSERT INTO public.player_stats (user_id, created_at, updated_at)
    VALUES (v_user_id, v_now, v_now)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_stats
    FROM public.player_stats
    WHERE user_id = v_user_id
    FOR UPDATE;

    v_window_active := v_stats.last_batch_sync_at IS NOT NULL
        AND (v_now - v_stats.last_batch_sync_at) < INTERVAL '60 seconds';

    -- Pre-scan: completion-time plausibility heuristic (skips invalid & already-recorded items)
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_batch) LOOP
        v_parsed := private.parse_batch_item(v_item, v_now, v_server_today);
        IF (v_parsed->>'valid')::BOOLEAN IS TRUE THEN
            v_session_id := v_parsed->>'gameSessionId';
            IF NOT (v_session_id = ANY(v_seen_sessions)) AND
               NOT EXISTS (SELECT 1 FROM public.scores WHERE user_id = v_user_id AND game_session_id = v_session_id) THEN
                v_seen_sessions := array_append(v_seen_sessions, v_session_id);
                v_duration_ms := (v_parsed->>'durationMs')::INT;
                v_item_ts := (v_parsed->>'clientTimestamp')::TIMESTAMPTZ;
                v_item_start := v_item_ts - (v_duration_ms * INTERVAL '1 millisecond');
                IF v_item_start < v_earliest_start THEN v_earliest_start := v_item_start; END IF;
                v_total_duration := v_total_duration + v_duration_ms;
            END IF;
        END IF;
    END LOOP;

    v_new_item_count := COALESCE(array_length(v_seen_sessions, 1), 0);

    -- Server-enforced bounded recovery window:
    -- Max 20 new score inserts and max 10 batch requests per 60-second window per user.
    -- Pure idempotent retries (v_new_item_count = 0) are allowed without consuming quota.
    IF v_new_item_count > 0 AND v_window_active THEN
        IF v_stats.batch_window_requests >= 10
           OR (v_stats.batch_window_inserts + v_new_item_count) > 20 THEN
            RETURN jsonb_build_object(
                'status', 429,
                'success', FALSE,
                'errorCode', 'BATCH_COOLDOWN',
                'error', 'Batch sync rate limit reached (max 20 new games per 60 seconds). Please wait.',
                'batchResults', '[]'::JSONB
            );
        END IF;
    END IF;

    IF v_new_item_count > 0
       AND (v_now - v_earliest_start + INTERVAL '5 minutes') < (v_total_duration * INTERVAL '1 millisecond') THEN
        RETURN jsonb_build_object(
            'status', 400,
            'success', FALSE,
            'errorCode', 'HEURISTIC_REJECTED',
            'error', 'Playtime plausibility heuristic failed across new batch items.',
            'batchResults', '[]'::JSONB
        );
    END IF;

    -- Isolated per-item processing
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_batch) LOOP
        BEGIN
            v_parsed := private.parse_batch_item(v_item, v_now, v_server_today);
            IF (v_parsed->>'valid')::BOOLEAN IS NOT TRUE THEN
                v_results := v_results || jsonb_build_object(
                    'gameSessionId', v_parsed->>'gameSessionId',
                    'status', 400,
                    'error', v_parsed->>'error'
                );
                CONTINUE;
            END IF;

            v_item_res := private.process_score_internal(
                v_user_id,
                v_parsed->>'gameSessionId',
                v_parsed->>'mode',
                (v_parsed->>'score')::INT,
                (v_parsed->>'lines')::INT,
                (v_parsed->>'level')::INT,
                (v_parsed->>'durationMs')::INT,
                (v_parsed->>'piecesPlaced')::INT,
                (v_parsed->>'challengeDate')::DATE,
                TRUE
            );

            IF (v_item_res->>'alreadyRecorded')::BOOLEAN IS FALSE THEN
                v_successful_inserts := v_successful_inserts + 1;
            END IF;

            v_results := v_results || (jsonb_build_object('gameSessionId', v_parsed->>'gameSessionId') || v_item_res);
        EXCEPTION WHEN OTHERS THEN
            v_results := v_results || jsonb_build_object(
                'gameSessionId', COALESCE(v_item->>'gameSessionId', 'unknown'),
                'status', 500,
                'error', 'Internal item processing error'
            );
        END;
    END LOOP;

    -- Advance/update bounded 60-second recovery window ONLY when at least one new score row was inserted
    IF v_successful_inserts > 0 THEN
        UPDATE public.player_stats
        SET last_batch_sync_at = CASE WHEN v_window_active THEN last_batch_sync_at ELSE v_now END,
            batch_window_inserts = CASE WHEN v_window_active THEN batch_window_inserts + v_successful_inserts ELSE v_successful_inserts END,
            batch_window_requests = CASE WHEN v_window_active THEN batch_window_requests + 1 ELSE 1 END,
            last_submission_at = v_now,
            updated_at = v_now
        WHERE user_id = v_user_id;
    END IF;

    RETURN jsonb_build_object('status', 200, 'success', TRUE, 'batchResults', v_results);
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. OWNERSHIP & PERMISSIONS
-- ------------------------------------------------------------------------------
ALTER FUNCTION private.validate_score_metrics(TEXT, INT, INT, INT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_score_metrics(TEXT, INT, INT, INT, INT, INT) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION private.parse_batch_item(JSONB, TIMESTAMPTZ, DATE) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.parse_batch_item(JSONB, TIMESTAMPTZ, DATE) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION private.get_player_pb_rank(UUID, TEXT, DATE) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.get_player_pb_rank(UUID, TEXT, DATE) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION private.process_score_internal(UUID, TEXT, TEXT, INT, INT, INT, INT, INT, DATE, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.process_score_internal(UUID, TEXT, TEXT, INT, INT, INT, INT, INT, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.submit_live_score(TEXT, TEXT, INT, INT, INT, INT, INT, DATE, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_live_score(TEXT, TEXT, INT, INT, INT, INT, INT, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_live_score(TEXT, TEXT, INT, INT, INT, INT, INT, DATE, UUID) TO authenticated, service_role;

ALTER FUNCTION public.submit_offline_batch(JSONB, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_offline_batch(JSONB, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_offline_batch(JSONB, UUID) TO authenticated, service_role;

COMMIT;
