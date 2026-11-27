// Supabase Edge Function: get-leaderboard
// Provides fast, paginated leaderboard queries across modes and timeframes with deterministic tie-breaking.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS"
};

const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCalendarDate(dateStr: string): boolean {
  if (typeof dateStr !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;

  const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use GET." }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  try {
    const url = new URL(req.url);
    const mode = url.searchParams.get("mode") || "classic";
    if (!ALLOWED_MODES.includes(mode)) {
      return new Response(JSON.stringify({ error: `Invalid mode: ${mode}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "50", 10), 1), 100);
    const timeframe = url.searchParams.get("timeframe") || "all";

    const rawUserId = url.searchParams.get("userId");
    const trimmedUserId = rawUserId ? rawUserId.trim() : null;
    const userId = trimmedUserId && trimmedUserId.length > 0 ? trimmedUserId : null;
    if (userId !== null && !UUID_REGEX.test(userId)) {
      return new Response(JSON.stringify({ error: "Invalid userId parameter. Expected valid UUID format." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const rawDate = url.searchParams.get("date");
    const trimmedDate = rawDate ? rawDate.trim() : null;
    const dateParam = trimmedDate && trimmedDate.length > 0 ? trimmedDate : null;
    if (dateParam !== null && !isValidCalendarDate(dateParam)) {
      return new Response(JSON.stringify({ error: "Invalid date parameter. Expected real calendar date in YYYY-MM-DD format." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const effectiveDailyDate = mode === "daily" ? (dateParam || new Date().toISOString().slice(0, 10)) : null;
    let timeframeCutoff: string | null = null;
    if (mode !== "daily") {
      if (timeframe === "weekly") {
        timeframeCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      } else if (timeframe === "monthly") {
        timeframeCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const client = createClient(supabaseUrl, supabaseAnonKey);

    let query = client
      .from("leaderboard_entries")
      .select("user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, mode, challenge_date, updated_at")
      .eq("mode", mode);

    if (effectiveDailyDate) {
      query = query.eq("challenge_date", effectiveDailyDate);
    } else if (timeframeCutoff) {
      query = query.gte("updated_at", timeframeCutoff);
    }

    if (mode === "sprint") {
      query = query
        .order("time_ms", { ascending: true })
        .order("updated_at", { ascending: true })
        .order("user_id", { ascending: true });
    } else {
      query = query
        .order("score", { ascending: false })
        .order("updated_at", { ascending: true })
        .order("user_id", { ascending: true });
    }

    const { data, error } = await query.limit(limit);

    if (error) {
      throw error;
    }

    const entries = (data || []).map((row, idx) => ({
      rank: idx + 1,
      userId: row.user_id,
      displayName: row.display_name || "Player",
      photoURL: row.photo_url || null,
      avatarEmoji: row.avatar_emoji || "⚡",
      score: row.score || 0,
      lines: row.lines || 0,
      timeMs: row.time_ms || null,
      mode: row.mode,
      timestamp: row.updated_at
    }));

    let playerRank = null;
    let playerEntry = null;

    if (userId) {
      const foundIdx = entries.findIndex(e => e.userId === userId);
      if (foundIdx !== -1) {
        playerRank = foundIdx + 1;
        playerEntry = entries[foundIdx];
      } else {
        // Fetch exact player record outside top limit with identical mode/date/timeframe filters
        let userQuery = client
          .from("leaderboard_entries")
          .select("user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, updated_at")
          .eq("mode", mode)
          .eq("user_id", userId);

        if (effectiveDailyDate) {
          userQuery = userQuery.eq("challenge_date", effectiveDailyDate);
        } else if (timeframeCutoff) {
          userQuery = userQuery.gte("updated_at", timeframeCutoff);
        }

        const { data: userLb } = await userQuery.maybeSingle();

        if (userLb) {
          let countQuery = client
            .from("leaderboard_entries")
            .select("*", { count: "exact", head: true })
            .eq("mode", mode);

          if (effectiveDailyDate) {
            countQuery = countQuery.eq("challenge_date", effectiveDailyDate);
          } else if (timeframeCutoff) {
            countQuery = countQuery.gte("updated_at", timeframeCutoff);
          }

          if (mode === "sprint") {
            countQuery = countQuery.or(
              `time_ms.lt.${userLb.time_ms},` +
              `and(time_ms.eq.${userLb.time_ms},updated_at.lt.${userLb.updated_at}),` +
              `and(time_ms.eq.${userLb.time_ms},updated_at.eq.${userLb.updated_at},user_id.lt.${userLb.user_id})`
            );
          } else {
            countQuery = countQuery.or(
              `score.gt.${userLb.score},` +
              `and(score.eq.${userLb.score},updated_at.lt.${userLb.updated_at}),` +
              `and(score.eq.${userLb.score},updated_at.eq.${userLb.updated_at},user_id.lt.${userLb.user_id})`
            );
          }

          const { count } = await countQuery;
          playerRank = (count || 0) + 1;
          playerEntry = {
            rank: playerRank,
            userId: userLb.user_id,
            displayName: userLb.display_name || "Player",
            photoURL: userLb.photo_url || null,
            avatarEmoji: userLb.avatar_emoji || "⚡",
            score: userLb.score || 0,
            lines: userLb.lines || 0,
            timeMs: userLb.time_ms || null,
            timestamp: userLb.updated_at
          };
        }
      }
    }

    return new Response(JSON.stringify({
      mode,
      timeframe,
      totalEntries: entries.length,
      entries,
      playerRank,
      playerEntry
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

  } catch (err: any) {
    return new Response(JSON.stringify({ error: "Failed to fetch leaderboard", message: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
