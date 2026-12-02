/**
 * Root Founder Profile Provisioning & Sync (`public.core_profiles`)
 *
 * Resolves Phase 1C.2 Blocker B1:
 * Every user-owned table has FK `user_id REFERENCES public.core_profiles(id)`.
 * `core_profiles` is protected by RLS (`core_profiles_owner_policy`: auth.uid() = id)
 * and is NOT in `apply_entity_mutation`, so we provision it via authenticated PostgREST
 * before any RPC mutation runs.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OSState } from "../types";

export interface AuthUserIdentity {
  readonly id: string;
  readonly email: string;
  readonly newEmail?: string | null | undefined;
  readonly emailConfirmedAt?: string | null | undefined;
}

function normalizeProfileName(rawName?: string, email?: string): string {
  const trimmed = (rawName ?? "").trim();
  if (trimmed.length >= 2) return trimmed;
  const fromEmail = (email ?? "").split("@")[0]?.trim() ?? "";
  if (fromEmail.length >= 2) return fromEmail;
  return "Founder";
}

function clampDailyTargetMinutes(state?: OSState): number {
  const defaultDay = state?.prefs.defaultDayType ?? "Non-College Day";
  const hours = state?.prefs.dayTypeHours?.[defaultDay] ?? 8;
  const mins = Math.round(hours * 60);
  return Math.max(60, Math.min(1200, Number.isFinite(mins) ? mins : 480));
}

export async function ensureCoreProfileExists(
  supabase: SupabaseClient,
  user: AuthUserIdentity,
  state?: OSState,
): Promise<{ ok: boolean; created: boolean; error?: string | undefined }> {
  const { data: existing, error: readErr } = await supabase
    .from("core_profiles")
    .select("id, email")
    .eq("id", user.id)
    .maybeSingle();

  if (readErr) {
    return { ok: false, created: false, error: readErr.message };
  }
  if (existing?.id) {
    const existingEmail =
      typeof (existing as Record<string, unknown>)["email"] === "string"
        ? String((existing as Record<string, unknown>)["email"])
        : null;
    if (
      existingEmail &&
      existingEmail.toLowerCase() !== user.email.toLowerCase()
    ) {
      await supabase
        .from("core_profiles")
        .update({ email: user.email })
        .eq("id", user.id);
    }
    return { ok: true, created: false };
  }

  const { error: insertErr } = await supabase.from("core_profiles").insert({
    id: user.id,
    name: normalizeProfileName(state?.userName, user.email),
    email: user.email,
    avatar_url: state?.userAvatar ?? null,
    timezone: state?.prefs.timeZone || "UTC",
    daily_target_minutes: clampDailyTargetMinutes(state),
    north_star: state?.foundation.northStar ?? null,
    mission: state?.foundation.mission ?? null,
    trajectory: state?.foundation.trajectory ?? null,
    phases: state?.foundation.phases ?? [],
  });

  if (insertErr) {
    // Handle benign race condition where another tab created the profile first
    if (insertErr.code === "23505") {
      return { ok: true, created: false };
    }
    return { ok: false, created: false, error: insertErr.message };
  }

  return { ok: true, created: true };
}

export async function syncCoreProfile(
  supabase: SupabaseClient,
  user: AuthUserIdentity,
  state: OSState,
): Promise<{ ok: boolean; error?: string | undefined }> {
  const ensured = await ensureCoreProfileExists(supabase, user, state);
  if (!ensured.ok) return { ok: false, error: ensured.error };

  const { error } = await supabase
    .from("core_profiles")
    .update({
      email: user.email,
      name: normalizeProfileName(state.userName, user.email),
      avatar_url: state.userAvatar ?? null,
      timezone: state.prefs.timeZone || "UTC",
      daily_target_minutes: clampDailyTargetMinutes(state),
      north_star: state.foundation.northStar ?? null,
      mission: state.foundation.mission ?? null,
      trajectory: state.foundation.trajectory ?? null,
      phases: state.foundation.phases ?? [],
    })
    .eq("id", user.id);

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
