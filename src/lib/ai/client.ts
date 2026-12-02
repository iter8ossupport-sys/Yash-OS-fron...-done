import type { OSState } from "@/lib/os/types";
import { buildSanitizedAiContext } from "./contextBuilder";
import type { AiRecommendationResponse } from "./types";

export async function requestAiRecommendation(
  state: OSState,
  signal?: AbortSignal,
): Promise<AiRecommendationResponse> {
  const payload = buildSanitizedAiContext(state);
  const response = await fetch("/api/ai/recommendation", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });

  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as AiRecommendationResponse;
    if (typeof parsed === "object" && parsed !== null && "ok" in parsed) {
      return parsed;
    }
  } catch {
    // Fall through to structured client error
  }

  return {
    ok: false,
    code: "PROVIDER_ERROR",
    message: `Unexpected server response (HTTP ${response.status}).`,
    retryable: response.status >= 500,
  };
}
