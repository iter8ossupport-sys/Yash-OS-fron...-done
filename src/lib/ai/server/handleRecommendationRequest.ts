import {
  SanitizedOsContextSchema,
  type AiRecommendationErrorResponse,
  type AiRecommendationSuccessResponse,
} from "../types";
import { resolveAiProvider } from "./providers";
import { AiProviderError, type AiRecommendationProvider } from "./types";

const MAX_REQUEST_BYTES = 32_768;
const REQUEST_TIMEOUT_MS = 15_000;

function jsonResponse(
  body: AiRecommendationSuccessResponse | AiRecommendationErrorResponse,
  status: number,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function isAbortOrTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError";
}

export async function handleAiRecommendationRequest(
  request: Request,
  runtimeEnv?: unknown,
  options?: {
    providerOverride?: AiRecommendationProvider | null;
    timeoutMs?: number;
  },
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        code: "METHOD_NOT_ALLOWED",
        message: "Use POST /api/ai/recommendation.",
        retryable: false,
      },
      405,
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_REQUEST",
        message: "Unable to read request body.",
        retryable: false,
      },
      400,
    );
  }

  if (!rawBody || rawBody.length > MAX_REQUEST_BYTES) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_REQUEST",
        message: "Request body is missing or exceeds 32 KB limit.",
        retryable: false,
      },
      400,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON.",
        retryable: false,
      },
      400,
    );
  }

  const contextResult = SanitizedOsContextSchema.safeParse(parsedJson);
  if (!contextResult.success) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_REQUEST",
        message: "OS context payload failed validation.",
        retryable: false,
      },
      400,
    );
  }

  const provider =
    options?.providerOverride !== undefined
      ? options.providerOverride
      : resolveAiProvider(runtimeEnv);

  if (!provider) {
    return jsonResponse(
      {
        ok: false,
        code: "AI_NOT_CONFIGURED",
        message:
          "Server AI provider is not configured. Set server-side AI_API_KEY (or GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY) on the runtime host.",
        retryable: false,
      },
      503,
    );
  }

  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const recommendation = await provider.generateRecommendation(
      contextResult.data,
      controller.signal,
    );

    return jsonResponse(
      {
        ok: true,
        provider: provider.name,
        model: provider.model,
        generatedAt: new Date().toISOString(),
        recommendation,
      },
      200,
    );
  } catch (error) {
    if (error instanceof AiProviderError) {
      return jsonResponse(
        {
          ok: false,
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
        error.status,
      );
    }

    if (isAbortOrTimeout(error)) {
      return jsonResponse(
        {
          ok: false,
          code: "TIMEOUT",
          message: "AI recommendation request timed out. Please retry.",
          retryable: true,
        },
        504,
      );
    }

    return jsonResponse(
      {
        ok: false,
        code: "PROVIDER_ERROR",
        message: "Unable to reach configured AI provider.",
        retryable: true,
      },
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}
