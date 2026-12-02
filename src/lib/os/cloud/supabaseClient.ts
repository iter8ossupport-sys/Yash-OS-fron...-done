/**
 * Supabase Client Factory for Yash OS V0.1
 *
 * Strictly uses public anon key + user JWT (RLS enforced).
 * Never stores or references service_role credentials in browser code.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface SupabaseClientConfig {
  readonly url: string;
  readonly anonKey: string;
}

export interface SupabaseConfigStatus {
  readonly configured: boolean;
  readonly reason: "ok" | "missing" | "blocked_loopback_in_production";
  readonly endpointHost: string | null;
  readonly isLocalEndpoint: boolean;
}

export function isLoopbackHostname(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "127.0.0.1" ||
      host === "localhost" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "0.0.0.0"
    );
  } catch {
    return false;
  }
}

export function extractEndpointHost(urlString: string): string | null {
  try {
    return new URL(urlString).host;
  } catch {
    return null;
  }
}

export function getSupabaseConfigurationStatus(
  envOverride?: Record<string, string | boolean | undefined>,
): SupabaseConfigStatus {
  const env =
    envOverride ??
    (typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env as Record<string, string | boolean | undefined>)
      : {});
  const rawUrl = env["VITE_SUPABASE_URL"];
  const rawKey = env["VITE_SUPABASE_ANON_KEY"];
  const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
  const anonKey = typeof rawKey === "string" ? rawKey.trim() : "";
  if (!url || !anonKey) {
    return {
      configured: false,
      reason: "missing",
      endpointHost: null,
      isLocalEndpoint: false,
    };
  }
  const isProdBuild = env["PROD"] === true || env["PROD"] === "true";
  const isLocal = isLoopbackHostname(url);
  if (isProdBuild && isLocal) {
    return {
      configured: false,
      reason: "blocked_loopback_in_production",
      endpointHost: extractEndpointHost(url),
      isLocalEndpoint: true,
    };
  }
  return {
    configured: true,
    reason: "ok",
    endpointHost: extractEndpointHost(url),
    isLocalEndpoint: isLocal,
  };
}

export function getSupabaseConfigFromEnv(
  envOverride?: Record<string, string | boolean | undefined>,
): SupabaseClientConfig | null {
  const status = getSupabaseConfigurationStatus(envOverride);
  if (!status.configured) return null;
  const env =
    envOverride ??
    (typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env as Record<string, string | boolean | undefined>)
      : {});
  const url = String(env["VITE_SUPABASE_URL"]).trim();
  const anonKey = String(env["VITE_SUPABASE_ANON_KEY"]).trim();
  return { url, anonKey };
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey: string | null = null;

export function createSupabaseClientForConfig(
  config: SupabaseClientConfig,
  options?: { persistSession?: boolean; storageKey?: string },
): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: options?.persistSession ?? true,
      autoRefreshToken: options?.persistSession ?? true,
      detectSessionInUrl: options?.persistSession ?? true,
      ...(options?.storageKey ? { storageKey: options.storageKey } : {}),
    },
  });
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfigFromEnv();
  if (!cfg) return null;
  const key = `${cfg.url}|${cfg.anonKey}`;
  if (cachedClient && cachedConfigKey === key) {
    return cachedClient;
  }
  cachedClient = createSupabaseClientForConfig(cfg, {
    persistSession: true,
    storageKey: "yash-os-supabase-auth",
  });
  cachedConfigKey = key;
  return cachedClient;
}
