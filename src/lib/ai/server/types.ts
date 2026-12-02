import type {
  AiErrorCode,
  AiRecommendation,
  SanitizedOsContext,
} from "../types";

export interface AiServerEnv {
  readonly AI_PROVIDER?: string | undefined;
  readonly AI_API_KEY?: string | undefined;
  readonly AI_MODEL?: string | undefined;
  readonly AI_BASE_URL?: string | undefined;
  readonly OPENAI_API_KEY?: string | undefined;
  readonly GEMINI_API_KEY?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
}

export interface AiRecommendationProvider {
  readonly name: string;
  readonly model: string;
  generateRecommendation(
    context: SanitizedOsContext,
    signal?: AbortSignal,
  ): Promise<AiRecommendation>;
}

export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    code: AiErrorCode,
    message: string,
    status: number,
    retryable: boolean,
  ) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}
