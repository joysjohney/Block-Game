-- ==============================================================================
-- Block Puzzle Blast - Initial Schema & Row Level Security (RLS) Migration
-- Version: 20261123000001
-- Target: Supabase PostgreSQL (Free Tier Optimized)
-- ==============================================================================

-- Enable UUID extension if not already active
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- 1. PROFILES TABLE (User identity & display properties linked to auth.users)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT 'Player' CHECK (char_length(display_name) <= 24),
    avatar_emoji TEXT NOT NULL DEFAULT '⚡' CHECK (char_length(avatar_emoji) <= 8),
    photo_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trigger to automatically create a profile record when a new user signs up in auth.users
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, display_name, photo_url, created_at, updated_at)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', 'Player'),
        NEW.raw_user_meta_data->>'avatar_url',
        now(),
        now()
    )
    ON CONFLICT (id) DO NOTHING;
    
    INSERT INTO public.player_stats (user_id, created_at, updated_at)
    VALUES (NEW.id, now(), now())
    ON CONFLICT (user_id) DO NOTHING;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ------------------------------------------------------------------------------
-- 2. PLAYER STATS TABLE (10 Server-Authoritative Career Statistics)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.player_stats (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    total_games_played INT NOT NULL DEFAULT 0 CHECK (total_games_played >= 0),
    total_score BIGINT NOT NULL DEFAULT 0 CHECK (total_score >= 0),
    highest_score INT NOT NULL DEFAULT 0 CHECK (highest_score >= 0),
    total_lines_cleared INT NOT NULL DEFAULT 0 CHECK (total_lines_cleared >= 0),
    total_pieces_placed INT NOT NULL DEFAULT 0 CHECK (total_pieces_placed >= 0),
    average_score INT NOT NULL DEFAULT 0 CHECK (average_score >= 0),
    sprint_best_ms INT CHECK (sprint_best_ms IS NULL OR sprint_best_ms > 0),
    ultra_best_score INT NOT NULL DEFAULT 0 CHECK (ultra_best_score >= 0),
    daily_streak INT NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
    achievements_unlocked TEXT[] NOT NULL DEFAULT '{}',
    migrated_guest_ids TEXT[] NOT NULL DEFAULT '{}',
    last_submission_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bind trigger on auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------------------------
-- 3. SCORES AUDIT LOG TABLE (Immutable game completion records)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    game_session_id TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK (mode IN ('overall', 'classic', 'sprint', 'ultra', 'daily', 'zen', 'challenge')),
    score INT NOT NULL CHECK (score >= 0),
    lines INT NOT NULL CHECK (lines >= 0),
    level INT NOT NULL DEFAULT 1 CHECK (level >= 1),
    duration_ms INT NOT NULL CHECK (duration_ms > 0),
    pieces_placed INT NOT NULL CHECK (pieces_placed >= 0),
    challenge_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 4. LEADERBOARD ENTRIES (Fast personal-best snapshots per mode and player)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leaderboard_entries (
    mode TEXT NOT NULL CHECK (mode IN ('overall', 'classic', 'sprint', 'ultra', 'daily', 'zen', 'challenge')),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT 'Player',
    photo_url TEXT,
    avatar_emoji TEXT NOT NULL DEFAULT '⚡',
    score INT NOT NULL DEFAULT 0 CHECK (score >= 0),
    lines INT NOT NULL DEFAULT 0 CHECK (lines >= 0),
    time_ms INT CHECK (time_ms IS NULL OR time_ms > 0),
    challenge_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (mode, user_id)
);

-- ------------------------------------------------------------------------------
-- 5. INDEXES FOR LIGHTNING FAST QUERIES (FREE TIER OPTIMIZED)
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_scores_user_id ON public.scores(user_id);
CREATE INDEX IF NOT EXISTS idx_scores_game_session ON public.scores(game_session_id);
CREATE INDEX IF NOT EXISTS idx_scores_mode_created ON public.scores(mode, created_at DESC);

-- Composite indexes on leaderboard_entries
CREATE INDEX IF NOT EXISTS idx_lb_score_ordering 
    ON public.leaderboard_entries(mode, score DESC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_lb_sprint_ordering 
    ON public.leaderboard_entries(mode, time_ms ASC, updated_at ASC)
    WHERE mode = 'sprint';

CREATE INDEX IF NOT EXISTS idx_lb_daily_ordering 
    ON public.leaderboard_entries(challenge_date, score DESC, updated_at ASC)
    WHERE mode = 'daily';

-- ------------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS) POLICIES
-- ------------------------------------------------------------------------------

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_entries ENABLE ROW LEVEL SECURITY;

-- PROFILES POLICIES
-- Anyone can view profile display details (needed for leaderboards & social)
CREATE POLICY "Public profiles are viewable by everyone" 
    ON public.profiles FOR SELECT 
    USING (true);

-- Users can update only their own profile
CREATE POLICY "Users can update own profile" 
    ON public.profiles FOR UPDATE 
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- Users can insert their own profile
CREATE POLICY "Users can insert own profile" 
    ON public.profiles FOR INSERT 
    WITH CHECK (auth.uid() = id);

-- Direct deletes forbidden from client
CREATE POLICY "Profiles cannot be deleted directly" 
    ON public.profiles FOR DELETE 
    USING (false);

-- PLAYER STATS POLICIES
-- Anyone can view player stats
CREATE POLICY "Player stats are viewable by everyone" 
    ON public.player_stats FOR SELECT 
    USING (true);

-- Direct client modification of career stats is STRICTLY FORBIDDEN
-- Stats can ONLY be updated by Edge Functions using the service role
CREATE POLICY "Direct client insert to player_stats forbidden" 
    ON public.player_stats FOR INSERT 
    WITH CHECK (false);

CREATE POLICY "Direct client update to player_stats forbidden" 
    ON public.player_stats FOR UPDATE 
    USING (false);

CREATE POLICY "Direct client delete from player_stats forbidden" 
    ON public.player_stats FOR DELETE 
    USING (false);

-- SCORES POLICIES
-- Scores are viewable by authenticated users or public
CREATE POLICY "Scores are viewable by everyone" 
    ON public.scores FOR SELECT 
    USING (true);

-- Direct client insertion or modification of scores is STRICTLY FORBIDDEN
-- All scores must be validated through the submitScore Edge Function
CREATE POLICY "Direct client insert to scores forbidden" 
    ON public.scores FOR INSERT 
    WITH CHECK (false);

CREATE POLICY "Direct client update to scores forbidden" 
    ON public.scores FOR UPDATE 
    USING (false);

CREATE POLICY "Direct client delete from scores forbidden" 
    ON public.scores FOR DELETE 
    USING (false);

-- LEADERBOARD ENTRIES POLICIES
-- Leaderboards are publicly readable
CREATE POLICY "Leaderboard entries are viewable by everyone" 
    ON public.leaderboard_entries FOR SELECT 
    USING (true);

-- Direct client writes to leaderboard are STRICTLY FORBIDDEN
CREATE POLICY "Direct client insert to leaderboard forbidden" 
    ON public.leaderboard_entries FOR INSERT 
    WITH CHECK (false);

CREATE POLICY "Direct client update to leaderboard forbidden" 
    ON public.leaderboard_entries FOR UPDATE 
    USING (false);

CREATE POLICY "Direct client delete from leaderboard forbidden" 
    ON public.leaderboard_entries FOR DELETE 
    USING (false);
