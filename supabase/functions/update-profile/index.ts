// Supabase Edge Function: update-profile
// Securely updates cosmetic display attributes (name, avatar) without exposing stats.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function sanitizePlayerName(name: any): string {
  if (typeof name !== "string") return "Player";
  return name.replace(/[<>'"&]/g, "").trim().slice(0, 24) || "Player";
}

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
      return new Response(JSON.stringify({ error: "Authentication required to update profile" }), {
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
    const sanitizedName = sanitizePlayerName(body.displayName);
    const emoji = (typeof body.avatarEmoji === "string") ? body.avatarEmoji.slice(0, 4) : undefined;

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    const updatePayload: any = {
      id: user.id,
      display_name: sanitizedName,
      updated_at: new Date().toISOString()
    };

    if (emoji) {
      updatePayload.avatar_emoji = emoji;
    }

    const { error } = await adminClient
      .from("profiles")
      .upsert(updatePayload);

    if (error) {
      throw error;
    }

    // Also update any existing leaderboard display names for this user
    await adminClient
      .from("leaderboard_entries")
      .update({
        display_name: sanitizedName,
        avatar_emoji: emoji || "⚡"
      })
      .eq("user_id", user.id);

    return new Response(JSON.stringify({ success: true, displayName: sanitizedName }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });

  } catch (err: any) {
    return new Response(JSON.stringify({ error: "Profile update failed", message: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
