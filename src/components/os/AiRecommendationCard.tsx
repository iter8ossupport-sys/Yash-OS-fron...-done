import { useState } from "react";
import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import { requestAiRecommendation } from "@/lib/ai/client";
import type { AiRecommendationResponse } from "@/lib/ai/types";
import { useOS } from "@/lib/os/store";
import { Button, Glass } from "@/components/os/ui";

export function AiRecommendationCard() {
  const { state } = useOS();
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<AiRecommendationResponse | null>(
    null,
  );

  const handleRequest = async () => {
    setLoading(true);
    try {
      const res = await requestAiRecommendation(state);
      setResponse(res);
    } catch {
      setResponse({
        ok: false,
        code: "PROVIDER_ERROR",
        message: "Network error while requesting AI recommendation.",
        retryable: true,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Glass className="p-6" data-testid="ai-recommendation-card">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan/15 text-cyan">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-xl font-semibold">AI Next-Action Brief</h2>
            <p className="text-sm text-muted-foreground">
              Server-side recommendation synthesized from active priorities,
              plan tasks, and bottlenecks (excludes private balances &
              credentials).
            </p>
          </div>
        </div>
        <Button
          variant="primary"
          onClick={() => void handleRequest()}
          disabled={loading}
          data-testid="request-ai-recommendation-btn"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing...
            </>
          ) : response ? (
            "Refresh recommendation"
          ) : (
            "Get recommendation"
          )}
        </Button>
      </div>

      {response && response.ok && (
        <div
          className="mt-4 rounded-2xl border border-glass-border bg-secondary/40 p-4"
          data-testid="ai-recommendation-result"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-foreground">
              {response.recommendation.title}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {response.recommendation.targetPriorityId ? (
                <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-medium text-primary">
                  Priority #{response.recommendation.targetPriorityId}
                </span>
              ) : null}
              {response.recommendation.estimatedMinutes ? (
                <span className="rounded-full bg-secondary px-2.5 py-0.5">
                  ~{response.recommendation.estimatedMinutes} min
                </span>
              ) : null}
              <span>
                {response.provider} · {response.model}
              </span>
            </div>
          </div>
          <p className="mt-2 text-sm text-foreground">
            {response.recommendation.action}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {response.recommendation.rationale}
          </p>
        </div>
      )}

      {response && !response.ok && (
        <div
          className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"
          data-testid="ai-recommendation-error"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <div className="font-medium text-foreground">
              AI Recommendation Unavailable ({response.code})
            </div>
            <p className="text-xs text-muted-foreground">{response.message}</p>
          </div>
        </div>
      )}
    </Glass>
  );
}
