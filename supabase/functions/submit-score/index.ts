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

function errorResponse(
  status: number,
  errorCode: string,
  error: string,
  isBatch = false,
  extra: Record<string, unknown> = {}
) {
  const payload: Record<string, unknown> = {
    status,
    success: false,
    errorCode,
    error,
    ...extra
  };
  if (isBatch) {
    payload.batchResults = [];
  }
  return jsonResponse(payload, status);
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
    return errorResponse(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  }

  let isBatchRequest = false;
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse(
        401,
        "UNAUTHORIZED",
        "Authentication required for global online score submission. Please sign in with Google."
      );
    }

    const clientAuth = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });
    const { data: { user }, error: userError } = await clientAuth.auth.getUser();

    if (userError || !user) {
      return errorResponse(401, "UNAUTHORIZED", "Invalid or expired authentication token");
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return errorResponse(400, "MALFORMED_JSON", "Malformed JSON request body");
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Offline Batch Submission Path
    if (Array.isArray(body) || Array.isArray(body?.batch)) {
      isBatchRequest = true;
      const batch = Array.isArray(body) ? body : body.batch;
      if (batch.length < 1) {
        return errorResponse(400, "ENVELOPE_INVALID", "Batch size must be between 1 and 20 games.", true);
      }
      if (batch.length > MAX_BATCH_SIZE) {
        return errorResponse(413, "PAYLOAD_TOO_LARGE", `Batch size exceeds maximum of ${MAX_BATCH_SIZE} games.`, true);
      }

      const { data: rpcData, error: rpcError } = await adminClient.rpc("submit_offline_batch", {
        p_batch: batch,
        p_user_id: user.id
      });

      if (rpcError || !rpcData) {
        return errorResponse(502, "RPC_EXECUTION_FAILED", "Backend batch RPC execution failed", true, {
          message: rpcError?.message || "Unknown RPC error"
        });
      }

      const httpStatus = mapRpcStatus(rpcData);
      return jsonResponse(rpcData, httpStatus);
    }

    if (!body || typeof body !== "object") {
      return errorResponse(400, "ENVELOPE_INVALID", "Request body must be a JSON object or batch array");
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
      return errorResponse(400, "INVALID_MODE", `Invalid game mode: ${String(mode)}`);
    }

    if (typeof gameSessionId !== "string" || !SESSION_ID_REGEX.test(gameSessionId)) {
      return errorResponse(400, "INVALID_SESSION_ID", "Valid gameSessionId is required for submission integrity");
    }

    for (const [key, val] of Object.entries({ score, lines, level, durationMs, piecesPlaced })) {
      if (typeof val !== "number" || !Number.isInteger(val)) {
        return errorResponse(400, "INVALID_METRIC", `${key} must be a valid integer`);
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
      return errorResponse(502, "RPC_EXECUTION_FAILED", "Backend score RPC execution failed", false, {
        message: rpcError?.message || "Unknown RPC error"
      });
    }

    const httpStatus = mapRpcStatus(rpcData);
    if (httpStatus === 200) {
      return jsonResponse({ ...rpcData, verified: true }, 200);
    }
    return jsonResponse({ success: false, ...rpcData }, httpStatus);
  } catch (err: any) {
    return errorResponse(500, "INTERNAL_SERVER_ERROR", "Internal server error", isBatchRequest, {
      message: err?.message || "Unknown error"
    });
  }
});
