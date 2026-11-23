// Supabase Edge Function: migrate-guest
// Idempotently merges guest career progression into an authenticated account.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use POST." }), {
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
      return new Response(JSON.stringify({ error: "Authentication required to migrate guest data" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const clientAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user }, error: userError } = await clientAuth.auth.getUser();

    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid authentication token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const body = await req.json();
    const { guestId, guestStats, guestAchievements } = body;

    if (!guestId || typeof guestId !== "string") {
      return new Response(JSON.stringify({ error: "Valid guestId is required for migration" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Fetch existing stats
    const { data: existingStats } = await adminClient
      .from("player_stats")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    const migratedList: string[] = existingStats?.migrated_guest_ids || [];
    if (migratedList.includes(guestId)) {
      return new Response(JSON.stringify({
        success: true,
        alreadyMigrated: true,
        message: "Guest data was previously merged."
      }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Bounds checking
    const gGames = Math.min(Math.max(Number(guestStats?.gamesPlayed) || 0, 0), 100000);
    const gScore = Math.min(Math.max(Number(guestStats?.highestScore) || 0, 0), 10000000);
    const gTotalScore = Math.min(Math.max(Number(guestStats?.totalScore) || 0, 0), 100000000);
    const gLines = Math.min(Math.max(Number(guestStats?.totalLinesCleared) || 0, 0), 500000);
    const gPieces = Math.min(Math.max(Number(guestStats?.totalPiecesPlaced) || 0, 0), 1000000);
    const gSprint = (guestStats?.sprintBestMs && guestStats.sprintBestMs >= 8000) ? Number(guestStats.sprintBestMs) : null;
    const gUltra = Math.min(Math.max(Number(guestStats?.ultraBestScore) || 0, 0), 500000);

    const mergedGames = Math.max(existingStats?.total_games_played || 0, gGames);
    const mergedScore = Math.max(existingStats?.highest_score || 0, gScore);
    const mergedTotalScore = Math.max(Number(existingStats?.total_score || 0), gTotalScore);
    const mergedLines = Math.max(existingStats?.total_lines_cleared || 0, gLines);
    const mergedPieces = Math.max(existingStats?.total_pieces_placed || 0, gPieces);
    const mergedAverage = mergedGames > 0 ? Math.round(mergedTotalScore / mergedGames) : 0;

    let mergedSprint = existingStats?.sprint_best_ms || null;
    if (gSprint) {
      mergedSprint = mergedSprint ? Math.min(mergedSprint, gSprint) : gSprint;
    }

    const mergedUltra = Math.max(existingStats?.ultra_best_score || 0, gUltra);

    // Achievements union
    const achSet = new Set<string>(existingStats?.achievements_unlocked || []);
    if (Array.isArray(guestAchievements)) {
      guestAchievements.forEach(a => {
        if (typeof a === "string" && a.length < 32) achSet.add(a);
      });
    }

    const newMigratedGuests = [...migratedList, guestId];
    const now = new Date().toISOString();

    await adminClient
      .from("player_stats")
      .upsert({
        user_id: user.id,
        total_games_played: mergedGames,
        total_score: mergedTotalScore,
        highest_score: mergedScore,
        total_lines_cleared: mergedLines,
        total_pieces_placed: mergedPieces,
        average_score: mergedAverage,
        sprint_best_ms: mergedSprint,
        ultra_best_score: mergedUltra,
        achievements_unlocked: Array.from(achSet),
        migrated_guest_ids: newMigratedGuests,
        updated_at: now
      });

    return new Response(JSON.stringify({
      success: true,
      alreadyMigrated: false,
      message: "Guest data successfully merged."
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

  } catch (err: any) {
    return new Response(JSON.stringify({ error: "Data migration failed", message: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
