// Supabase Edge Function: get-leaderboard
// Provides fast, paginated leaderboard queries across modes and timeframes with tie-breaking.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS"
};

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
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "50", 10), 1), 100);
    const timeframe = url.searchParams.get("timeframe") || "all";
    const userId = url.searchParams.get("userId") || null;
    const dateParam = url.searchParams.get("date") || null;

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const client = createClient(supabaseUrl, supabaseAnonKey);

    let query = client
      .from("leaderboard_entries")
      .select("user_id, display_name, photo_url, avatar_emoji, score, lines, time_ms, mode, challenge_date, updated_at")
      .eq("mode", mode);

    if (mode === "daily" && dateParam) {
      query = query.eq("challenge_date", dateParam);
    } else if (timeframe === "weekly") {
      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      query = query.gte("updated_at", oneWeekAgo);
    } else if (timeframe === "monthly") {
      const oneMonthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      query = query.gte("updated_at", oneMonthAgo);
    }

    if (mode === "sprint") {
      query = query.order("time_ms", { ascending: true }).order("updated_at", { ascending: true });
    } else {
      query = query.order("score", { ascending: false }).order("updated_at", { ascending: true });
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
        // Fetch exact player record outside top limit
        const { data: userLb } = await client
          .from("leaderboard_entries")
          .select("*")
          .eq("mode", mode)
          .eq("user_id", userId)
          .maybeSingle();

        if (userLb) {
          let countQuery = client
            .from("leaderboard_entries")
            .select("*", { count: "exact", head: true })
            .eq("mode", mode);

          if (mode === "sprint") {
            countQuery = countQuery.lt("time_ms", userLb.time_ms);
          } else {
            countQuery = countQuery.gt("score", userLb.score);
          }

          const { count } = await countQuery;
          playerRank = (count || 0) + 1;
          playerEntry = {
            rank: playerRank,
            userId: userLb.user_id,
            displayName: userLb.display_name,
            photoURL: userLb.photo_url,
            avatarEmoji: userLb.avatar_emoji,
            score: userLb.score,
            timeMs: userLb.time_ms,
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
