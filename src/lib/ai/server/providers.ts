import {
  AiRecommendationSchema,
  type AiRecommendation,
  type SanitizedOsContext,
} from "../types";
import {
  AiProviderError,
  type AiRecommendationProvider,
  type AiServerEnv,
} from "./types";

const SYSTEM_PROMPT = `You are a concise personal operating-system strategist for Yash OS.
Analyze the provided priorities, today's plan/tasks, recent execution days, and active bottlenecks.
Return STRICT valid JSON matching this exact object shape and nothing else:
{
  "title": "Short decisive headline (max 10 words)",
  "action": "One concrete next action to take right now based on active priorities, tasks, and energy",
  "rationale": "1-2 sentences citing the specific priority, task, or bottleneck driving this choice",
  "targetPriorityId": 1,
  "targetTaskTitle": "Optional matching task title or concise deliverable",
  "estimatedMinutes": 30
}
Keep title under 140 chars, action under 400 chars, rationale under 500 chars. Prioritize unblocking bottlenecks or completing the highest-leverage selected P1/P2 task.`;

function readEnvValue(
  runtimeEnv: Record<string, unknown> | undefined,
  key: keyof AiServerEnv,
): string | undefined {
  const fromRuntime = runtimeEnv?.[key];
  if (typeof fromRuntime === "string" && fromRuntime.trim()) {
    return fromRuntime.trim();
  }
  if (typeof process !== "undefined" && typeof process.env === "object") {
    const fromProcess = process.env[key];
    if (typeof fromProcess === "string" && fromProcess.trim()) {
      return fromProcess.trim();
    }
  }
  return undefined;
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fencedMatch?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new AiProviderError(
      "PROVIDER_ERROR",
      "AI provider returned malformed JSON output.",
      502,
      true,
    );
  }
}

function validateAiOutput(raw: unknown): AiRecommendation {
  const parsed = AiRecommendationSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AiProviderError(
      "PROVIDER_ERROR",
      "AI provider response did not match the recommendation schema.",
      502,
      true,
    );
  }
  return parsed.data;
}

function buildUserPrompt(context: SanitizedOsContext): string {
  return JSON.stringify(context);
}

function handleHttpFailure(status: number, providerName: string): never {
  if (status === 429) {
    throw new AiProviderError(
      "RATE_LIMITED",
      `${providerName} rate limit reached. Try again shortly.`,
      429,
      true,
    );
  }
  if (status === 401 || status === 403) {
    throw new AiProviderError(
      "PROVIDER_ERROR",
      `${providerName} rejected server credentials (HTTP ${status}). Verify server API key configuration.`,
      502,
      false,
    );
  }
  throw new AiProviderError(
    "PROVIDER_ERROR",
    `${providerName} request failed with HTTP ${status}.`,
    502,
    status >= 500,
  );
}

export function createOpenAICompatibleProvider(options: {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}): AiRecommendationProvider {
  const model = options.model ?? "gpt-4o-mini";
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(
    /\/+$/,
    "",
  );

  return {
    name: "openai",
    model,
    async generateRecommendation(context, signal) {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildUserPrompt(context) },
          ],
        }),
        ...(signal ? { signal } : {}),
      });

      if (!response.ok) {
        handleHttpFailure(response.status, "OpenAI");
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) {
        throw new AiProviderError(
          "PROVIDER_ERROR",
          "OpenAI returned an empty recommendation.",
          502,
          true,
        );
      }
      return validateAiOutput(extractJsonObject(text));
    },
  };
}

export function createGeminiProvider(options: {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}): AiRecommendationProvider {
  const model = options.model ?? "gemini-2.5-flash";
  const baseUrl = (
    options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
  ).replace(/\/+$/, "");

  return {
    name: "gemini",
    model,
    async generateRecommendation(context, signal) {
      const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(options.apiKey)}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            { role: "user", parts: [{ text: buildUserPrompt(context) }] },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
        ...(signal ? { signal } : {}),
      });

      if (!response.ok) {
        handleHttpFailure(response.status, "Gemini");
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text !== "string" || !text.trim()) {
        throw new AiProviderError(
          "PROVIDER_ERROR",
          "Gemini returned an empty recommendation.",
          502,
          true,
        );
      }
      return validateAiOutput(extractJsonObject(text));
    },
  };
}

export function createAnthropicProvider(options: {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}): AiRecommendationProvider {
  const model = options.model ?? "claude-3-5-haiku-latest";
  const baseUrl = (options.baseUrl ?? "https://api.anthropic.com/v1").replace(
    /\/+$/,
    "",
  );

  return {
    name: "anthropic",
    model,
    async generateRecommendation(context, signal) {
      const response = await fetch(`${baseUrl}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": options.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 512,
          temperature: 0.2,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: buildUserPrompt(context) }],
        }),
        ...(signal ? { signal } : {}),
      });

      if (!response.ok) {
        handleHttpFailure(response.status, "Anthropic");
      }

      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = data.content?.find((c) => c.type === "text")?.text;
      if (typeof text !== "string" || !text.trim()) {
        throw new AiProviderError(
          "PROVIDER_ERROR",
          "Anthropic returned an empty recommendation.",
          502,
          true,
        );
      }
      return validateAiOutput(extractJsonObject(text));
    },
  };
}

/**
 * Resolves the configured server AI provider strictly from server-side runtime bindings
 * (`env` on Cloudflare Workers) or `process.env` (Node dev/SSR). Never reads `VITE_*`.
 */
export function resolveAiProvider(
  runtimeEnv?: unknown,
): AiRecommendationProvider | null {
  const envObj =
    runtimeEnv && typeof runtimeEnv === "object"
      ? (runtimeEnv as Record<string, unknown>)
      : undefined;

  const explicitProvider = readEnvValue(envObj, "AI_PROVIDER")?.toLowerCase();
  const genericKey = readEnvValue(envObj, "AI_API_KEY");
  const model = readEnvValue(envObj, "AI_MODEL");
  const baseUrl = readEnvValue(envObj, "AI_BASE_URL");

  const geminiKey = readEnvValue(envObj, "GEMINI_API_KEY");
  const openaiKey = readEnvValue(envObj, "OPENAI_API_KEY");
  const anthropicKey = readEnvValue(envObj, "ANTHROPIC_API_KEY");

  const provider =
    explicitProvider ??
    (geminiKey
      ? "gemini"
      : openaiKey
        ? "openai"
        : anthropicKey
          ? "anthropic"
          : genericKey
            ? "openai"
            : undefined);

  if (!provider) return null;

  if (provider === "gemini") {
    const key = genericKey ?? geminiKey;
    if (!key) return null;
    return createGeminiProvider({
      apiKey: key,
      ...(model ? { model } : {}),
      ...(baseUrl ? { baseUrl } : {}),
    });
  }

  if (provider === "anthropic") {
    const key = genericKey ?? anthropicKey;
    if (!key) return null;
    return createAnthropicProvider({
      apiKey: key,
      ...(model ? { model } : {}),
      ...(baseUrl ? { baseUrl } : {}),
    });
  }

  if (provider === "openai" || provider === "openai-compatible") {
    const key = genericKey ?? openaiKey;
    if (!key) return null;
    return createOpenAICompatibleProvider({
      apiKey: key,
      ...(model ? { model } : {}),
      ...(baseUrl ? { baseUrl } : {}),
    });
  }

  return null;
}
