// Supabase Edge Function: submit-score
// Handles score validation, anti-cheat physics, anti-replay, rate limiting, and stats updates.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];

function validateScorePlausibility(data: any) {
  const { mode, score, lines, durationMs, piecesPlaced, level } = data;

  if (typeof score !== "number" || !Number.isFinite(score) ||
      typeof lines !== "number" || !Number.isFinite(lines) ||
      typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    return { valid: false, reason: "Malformed or non-finite numeric values" };
  }

  if (score < 0 || lines < 0 || durationMs <= 0) {
    return { valid: false, reason: "Negative or zero duration values are invalid" };
  }

  if (typeof level === "number" && (level < 1 || level > 50)) {
    return { valid: false, reason: "Invalid level value" };
  }

  const durationSec = durationMs / 1000;

  // 1. Scoring rate ceiling: impossible to sustain > 3500 points/second
  const pointsPerSec = score / durationSec;
  if (pointsPerSec > 3500) {
    return { valid: false, reason: `Excessive score rate (${Math.round(pointsPerSec)} pts/sec)` };
  }

  // 2. High score with 0 line clears
  if (lines === 0 && score > 2000) {
    return { valid: false, reason: "Score too high without any line clears" };
  }

  // 3. Sprint mode (40 lines): must clear at least 40 lines; reject times under 8 seconds
  if (mode === "sprint") {
    if (lines < 40) {
      return { valid: false, reason: "Sprint mode requires clearing at least 40 lines" };
    }
    if (durationSec < 8.0) {
      return { valid: false, reason: "Sprint completion time physically implausible (<8s)" };
    }
  }

  // 4. Ultra mode (3 minutes): duration cannot exceed 3m 20s (including grace period)
  if (mode === "ultra") {
    if (durationSec > 200) {
      return { valid: false, reason: "Ultra mode duration exceeded 3 minutes" };
    }
  }

  // 5. Piece placement speed (human speed limit: max 8 pieces per second)
  if (typeof piecesPlaced === "number" && piecesPlaced > 0) {
    const pps = piecesPlaced / durationSec;
    if (pps > 8.0) {
      return { valid: false, reason: `Infeasible piece placement speed (${pps.toFixed(1)} PPS)` };
    }
  }

  return { valid: true };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({
        error: "Authentication required for global online score submission. Please sign in with Google."
      }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Authenticate user with their JWT
    const clientAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user }, error: userError } = await clientAuth.auth.getUser();

    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid or expired authentication token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const body = await req.json();
    const {
      mode = "classic",
      score = 0,
      lines = 0,
      level = 1,
      durationMs = 0,
      piecesPlaced = 0,
      gameSessionId,
      challengeDate
    } = body;

    // Validate mode
    if (!ALLOWED_MODES.includes(mode)) {
      return new Response(JSON.stringify({ error: `Invalid game mode: ${mode}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Anti-cheat verification
    const validation = validateScorePlausibility({ mode, score, lines, durationMs, piecesPlaced, level });
    if (!validation.valid) {
      return new Response(JSON.stringify({ error: "Score validation failed", reason: validation.reason }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Replay attack prevention: gameSessionId must be valid
    if (!gameSessionId || typeof gameSessionId !== "string" || gameSessionId.length < 8) {
      return new Response(JSON.stringify({ error: "Valid gameSessionId is required for submission integrity" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Use service role client for server-authoritative data mutation
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Check duplicate session
    const { data: existingScore } = await adminClient
      .from("scores")
      .select("id")
      .eq("game_session_id", gameSessionId)
      .maybeSingle();

    if (existingScore) {
      return new Response(JSON.stringify({ error: "Duplicate submission: game session already recorded" }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Fetch existing stats for rate limiting and career update
    const { data: currentStats } = await adminClient
      .from("player_stats")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    const now = new Date();

    // Rate limiting: 1 submission every 4 seconds
    if (currentStats && currentStats.last_submission_at) {
      const diffMs = now.getTime() - new Date(currentStats.last_submission_at).getTime();
      if (diffMs < 4000) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded. Please wait a few seconds between submissions." }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
      }
    }

    // Fetch user profile for display name & avatar
    const { data: profile } = await adminClient
      .from("profiles")
      .select("display_name, photo_url, avatar_emoji")
      .eq("id", user.id)
      .maybeSingle();

    const displayName = profile?.display_name || user.user_metadata?.full_name || "Player";
    const photoUrl = profile?.photo_url || user.user_metadata?.avatar_url || null;
    const avatarEmoji = profile?.avatar_emoji || "⚡";

    const newGamesPlayed = (currentStats?.total_games_played || 0) + 1;
    const newTotalScore = Number(currentStats?.total_score || 0) + score;
    const newHighestScore = Math.max(currentStats?.highest_score || 0, score);
    const newTotalLines = (currentStats?.total_lines_cleared || 0) + lines;
    const newTotalPieces = (currentStats?.total_pieces_placed || 0) + piecesPlaced;
    const newAverageScore = Math.round(newTotalScore / newGamesPlayed);

    let newSprintBest = currentStats?.sprint_best_ms || null;
    if (mode === "sprint") {
      newSprintBest = newSprintBest ? Math.min(newSprintBest, durationMs) : durationMs;
    }

    let newUltraBest = currentStats?.ultra_best_score || 0;
    if (mode === "ultra") {
      newUltraBest = Math.max(newUltraBest, score);
    }

    // Update career stats
    await adminClient
      .from("player_stats")
      .upsert({
        user_id: user.id,
        total_games_played: newGamesPlayed,
        total_score: newTotalScore,
        highest_score: newHighestScore,
        total_lines_cleared: newTotalLines,
        total_pieces_placed: newTotalPieces,
        average_score: newAverageScore,
        sprint_best_ms: newSprintBest,
        ultra_best_score: newUltraBest,
        last_submission_at: now.toISOString(),
        updated_at: now.toISOString()
      });

    // Record immutable score
    await adminClient
      .from("scores")
      .insert({
        user_id: user.id,
        game_session_id: gameSessionId,
        mode,
        score,
        lines,
        level,
        duration_ms: durationMs,
        pieces_placed: piecesPlaced,
        challenge_date: challengeDate || now.toISOString().slice(0, 10),
        created_at: now.toISOString()
      });

    // Check & update leaderboard entries
    const { data: existingLb } = await adminClient
      .from("leaderboard_entries")
      .select("score, time_ms")
      .eq("mode", mode)
      .eq("user_id", user.id)
      .maybeSingle();

    let isNewRecord = false;
    if (!existingLb) {
      isNewRecord = true;
    } else if (mode === "sprint") {
      if (durationMs < (existingLb.time_ms || Infinity)) isNewRecord = true;
    } else {
      if (score > (existingLb.score || 0)) isNewRecord = true;
    }

    if (isNewRecord) {
      await adminClient
        .from("leaderboard_entries")
        .upsert({
          mode,
          user_id: user.id,
          display_name: displayName,
          photo_url: photoUrl,
          avatar_emoji: avatarEmoji,
          score,
          lines,
          time_ms: durationMs,
          challenge_date: challengeDate || now.toISOString().slice(0, 10),
          updated_at: now.toISOString()
        });
    }

    // Update overall leaderboard (score-based modes)
    if (mode !== "sprint") {
      const { data: existingOverall } = await adminClient
        .from("leaderboard_entries")
        .select("score")
        .eq("mode", "overall")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!existingOverall || score > (existingOverall.score || 0)) {
        await adminClient
          .from("leaderboard_entries")
          .upsert({
            mode: "overall",
            user_id: user.id,
            display_name: displayName,
            photo_url: photoUrl,
            avatar_emoji: avatarEmoji,
            score,
            lines,
            time_ms: durationMs,
            updated_at: now.toISOString()
          });
      }
    }

    // Calculate rank
    let rank = 1;
    if (mode === "sprint") {
      const { count } = await adminClient
        .from("leaderboard_entries")
        .select("*", { count: "exact", head: true })
        .eq("mode", "sprint")
        .lt("time_ms", durationMs);
      rank = (count || 0) + 1;
    } else {
      const { count } = await adminClient
        .from("leaderboard_entries")
        .select("*", { count: "exact", head: true })
        .eq("mode", mode)
        .gt("score", score);
      rank = (count || 0) + 1;
    }

    return new Response(JSON.stringify({
      success: true,
      rank,
      isNewRecord,
      verified: true,
      score,
      mode
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

  } catch (err: any) {
    return new Response(JSON.stringify({ error: "Internal server error", message: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
