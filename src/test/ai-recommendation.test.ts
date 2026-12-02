import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSanitizedAiContext } from "@/lib/ai/contextBuilder";
import { handleAiRecommendationRequest } from "@/lib/ai/server/handleRecommendationRequest";
import { resolveAiProvider } from "@/lib/ai/server/providers";
import { AiProviderError } from "@/lib/ai/server/types";
import { initialState } from "@/lib/os/seed";
import type { OSState } from "@/lib/os/types";

describe("AI recommendation context sanitization, server routing & provider isolation", () => {
  it("builds a bounded context while excluding sensitive P2 financial records and credentials", () => {
    const dirtyState: OSState = {
      ...initialState,
      userName: "yash@private-email.example",
      plan: {
        context: {
          date: "2026-12-01",
          dayType: "Non-College Day",
          hours: 8,
          commitments: "Team check-in at 5pm",
          energy: "High",
        },
        allocation: { 1: 4, 2: 2, 3: 2 },
        outcomes: { 1: "Ship V0.1", 2: "Stay sharp", 3: "Clear study" },
        tasks: [
          {
            id: "task-1",
            priorityId: 1,
            title: "Verify cloud sync",
            duration: 45,
            timeBlock: "09:00-09:45",
            expectedOutput: "Zero resurrection bugs",
            successCriteria: "Tests pass",
            what: "Audit RPC",
            how: "Vitest + pgTAP",
            where: "Repo",
            kind: "measurable",
            selected: true,
            status: "pending",
            elapsedMs: 0,
          },
        ],
      },
      ...(initialState.tradingOperation
        ? {
            tradingOperation: {
              ...initialState.tradingOperation,
              name: "SECRET_HDFC_ACCOUNT_9999",
              operatingProfile: {
                ...initialState.tradingOperation.operatingProfile,
                flexibleContent: "SECRET_PROP_ACCOUNT_250000",
              },
            },
          }
        : {}),
    };

    const sanitized = buildSanitizedAiContext(dirtyState);
    const serialized = JSON.stringify(sanitized);

    expect(sanitized.tasks).toHaveLength(1);
    expect(sanitized.tasks[0]!.title).toBe("Verify cloud sync");
    expect(serialized).not.toContain("SECRET_HDFC_ACCOUNT_9999");
    expect(serialized).not.toContain("250000");
    expect(serialized).not.toContain("yash@private-email.example");
  });

  it("never resolves AI credentials from VITE_* client env keys", () => {
    const provider = resolveAiProvider({
      VITE_AI_API_KEY: "should-never-be-read",
      VITE_GEMINI_API_KEY: "should-never-be-read",
    });
    expect(provider).toBeNull();
  });

  it("resolves server-only provider bindings cleanly from Cloudflare Worker env", () => {
    const gemini = resolveAiProvider({
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "test-server-key",
      AI_MODEL: "gemini-2.5-flash",
    });
    expect(gemini?.name).toBe("gemini");
    expect(gemini?.model).toBe("gemini-2.5-flash");

    const openai = resolveAiProvider({
      AI_PROVIDER: "openai",
      AI_API_KEY: "test-openai-key",
    });
    expect(openai?.name).toBe("openai");
    expect(openai?.model).toBe("gpt-4o-mini");
  });

  it("returns 503 AI_NOT_CONFIGURED cleanly when no provider credentials exist", async () => {
    const req = new Request("http://localhost:3000/api/ai/recommendation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildSanitizedAiContext(initialState)),
    });
    const res = await handleAiRecommendationRequest(
      req,
      {},
      { providerOverride: null },
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe("AI_NOT_CONFIGURED");
  });

  it("returns 405 for GET and 400 for invalid JSON payload", async () => {
    const getRes = await handleAiRecommendationRequest(
      new Request("http://localhost:3000/api/ai/recommendation", {
        method: "GET",
      }),
      {},
      { providerOverride: null },
    );
    expect(getRes.status).toBe(405);

    const badRes = await handleAiRecommendationRequest(
      new Request("http://localhost:3000/api/ai/recommendation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad json",
      }),
      {},
      { providerOverride: null },
    );
    expect(badRes.status).toBe(400);
  });

  it("returns validated recommendation from replaceable provider and sanitizes upstream failures", async () => {
    const reqOk = new Request("http://localhost:3000/api/ai/recommendation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildSanitizedAiContext(initialState)),
    });

    const okRes = await handleAiRecommendationRequest(reqOk, undefined, {
      providerOverride: {
        name: "mock-provider",
        model: "mock-model-1",
        async generateRecommendation() {
          return {
            title: "Ship V0.1 Sync",
            action: "Finish Priority #1 integration tests.",
            rationale: "Unblocks production rollout.",
            targetPriorityId: 1,
            estimatedMinutes: 30,
          };
        },
      },
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      provider: string;
      recommendation: { title: string };
    };
    expect(okBody.ok).toBe(true);
    expect(okBody.provider).toBe("mock-provider");
    expect(okBody.recommendation.title).toBe("Ship V0.1 Sync");

    const reqFail = new Request("http://localhost:3000/api/ai/recommendation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildSanitizedAiContext(initialState)),
    });

    const failRes = await handleAiRecommendationRequest(reqFail, undefined, {
      providerOverride: {
        name: "mock-provider",
        model: "mock-model-1",
        async generateRecommendation() {
          throw new AiProviderError("RATE_LIMITED", "Rate limited", 429, true);
        },
      },
    });
    expect(failRes.status).toBe(429);
    const failBody = (await failRes.json()) as {
      ok: boolean;
      code: string;
      retryable: boolean;
    };
    expect(failBody.ok).toBe(false);
    expect(failBody.code).toBe("RATE_LIMITED");
    expect(failBody.retryable).toBe(true);
  });

  it("ensures client AI files never import server AI modules", () => {
    const clientSource = readFileSync(
      join(process.cwd(), "src/lib/ai/client.ts"),
      "utf-8",
    );
    const cardSource = readFileSync(
      join(process.cwd(), "src/components/os/AiRecommendationCard.tsx"),
      "utf-8",
    );
    expect(clientSource).not.toContain("/server/");
    expect(cardSource).not.toContain("/server/");
    expect(clientSource).not.toContain("AI_API_KEY");
  });
});
