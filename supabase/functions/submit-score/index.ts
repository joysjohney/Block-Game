// Supabase Edge Function: submit-score
// Delegates single live submissions and offline batches to atomic PostgreSQL RPCs.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];
const SESSION_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_BATCH_SIZE = 20;

function jsonResponse(payload: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function mapRpcStatus(rpcData: any): number {
  const s = Number(rpcData?.status);
  if ([200, 400, 401, 403, 413, 429, 500].includes(s)) return s;
  return rpcData?.success ? 200 : 500;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({
        error: "Authentication required for global online score submission. Please sign in with Google."
      }, 401);
    }

    const clientAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user }, error: userError } = await clientAuth.auth.getUser();

    if (userError || !user) {
      return jsonResponse({ error: "Invalid or expired authentication token" }, 401);
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Malformed JSON request body" }, 400);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Offline Batch Submission Path
    if (Array.isArray(body) || Array.isArray(body?.batch)) {
      const batch = Array.isArray(body) ? body : body.batch;
      if (batch.length < 1) {
        return jsonResponse({ error: "Batch size must be between 1 and 20 games." }, 400);
      }
      if (batch.length > MAX_BATCH_SIZE) {
        return jsonResponse({ error: `Batch size exceeds maximum of ${MAX_BATCH_SIZE} games.` }, 413);
      }

      const { data: rpcData, error: rpcError } = await adminClient.rpc("submit_offline_batch", {
        p_batch: batch,
        p_user_id: user.id
      });

      if (rpcError || !rpcData) {
        return jsonResponse({
          error: "Backend batch RPC execution failed",
          message: rpcError?.message || "Unknown RPC error"
        }, 502);
      }

      const httpStatus = mapRpcStatus(rpcData);
      return jsonResponse(rpcData, httpStatus);
    }

    if (!body || typeof body !== "object") {
      return jsonResponse({ error: "Request body must be a JSON object or batch array" }, 400);
    }

    // Single Live Submission Path
    const {
      mode,
      score,
      lines,
      level,
      durationMs,
      piecesPlaced,
      gameSessionId,
      challengeDate
    } = body;

    if (typeof mode !== "string" || !ALLOWED_MODES.includes(mode)) {
      return jsonResponse({ error: `Invalid game mode: ${String(mode)}` }, 400);
    }

    if (typeof gameSessionId !== "string" || !SESSION_ID_REGEX.test(gameSessionId)) {
      return jsonResponse({ error: "Valid gameSessionId is required for submission integrity" }, 400);
    }

    for (const [key, val] of Object.entries({ score, lines, level, durationMs, piecesPlaced })) {
      if (typeof val !== "number" || !Number.isInteger(val)) {
        return jsonResponse({ error: `${key} must be a valid integer` }, 400);
      }
    }

    const { data: rpcData, error: rpcError } = await adminClient.rpc("submit_live_score", {
      p_game_session_id: gameSessionId,
      p_mode: mode,
      p_score: score,
      p_lines: lines,
      p_level: level,
      p_duration_ms: durationMs,
      p_pieces_placed: piecesPlaced,
      p_challenge_date: typeof challengeDate === "string" && challengeDate.trim() ? challengeDate.trim() : null,
      p_user_id: user.id
    });

    if (rpcError || !rpcData) {
      return jsonResponse({
        error: "Backend score RPC execution failed",
        message: rpcError?.message || "Unknown RPC error"
      }, 502);
    }

    const httpStatus = mapRpcStatus(rpcData);
    if (httpStatus === 200) {
      return jsonResponse({ ...rpcData, verified: true }, 200);
    }
    return jsonResponse(rpcData, httpStatus);
  } catch (err: any) {
    return jsonResponse({ error: "Internal server error", message: err?.message || "Unknown error" }, 500);
  }
});
