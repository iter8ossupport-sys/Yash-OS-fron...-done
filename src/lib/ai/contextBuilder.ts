import type { OSState } from "@/lib/os/types";
import { SanitizedOsContextSchema, type SanitizedOsContext } from "./types";

function clampText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Extracts a strictly bounded, sanitized context payload for server AI analysis.
 * Intentionally excludes credentials, user email, tokens, P2 trading/financial records,
 * and full note archives.
 */
export function buildSanitizedAiContext(state: OSState): SanitizedOsContext {
  const today = new Date().toISOString().slice(0, 10);
  const plan = state.plan;

  const priorities = state.priorities.slice(0, 5).map((p) => ({
    id: Number(p.id),
    name: clampText(p.name, 120),
    project: clampText(p.project, 140),
    milestone: clampText(p.milestone, 180),
    status: clampText(p.status, 60),
    bottleneck: clampText(p.bottleneck, 240),
  }));

  const tasks = (plan?.tasks ?? []).slice(0, 20).map((t) => ({
    id: clampText(t.id, 80),
    title: clampText(t.title, 160),
    priorityId: Number(t.priorityId),
    durationMin: Math.max(0, Math.min(1440, Number(t.duration) || 0)),
    status: clampText(t.status, 40),
    kind: clampText(t.kind, 40),
    selected: Boolean(t.selected),
    expectedOutput: clampText(t.expectedOutput, 200),
  }));

  const recentDays = [...(state.history ?? [])]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 3)
    .map((d) => ({
      date: clampText(d.date, 20),
      tasksDone: Math.max(0, Number(d.tasksDone) || 0),
      tasksPlanned: Math.max(0, Number(d.tasksPlanned) || 0),
      unfinished: (d.unfinished ?? [])
        .slice(0, 8)
        .map((u) => clampText(u, 140)),
      bottlenecksNoted: (d.bottlenecksNoted ?? [])
        .slice(0, 6)
        .map((b) => clampText(b, 160)),
      learning: clampText(d.learning, 240),
    }));

  const openBottlenecks = (state.bottlenecks ?? [])
    .filter((b) => b.status !== "resolved")
    .slice(0, 8)
    .map((b) => ({
      title: clampText(b.title, 140),
      description: clampText(b.description, 240),
      severity: clampText(b.severity, 30),
      status: clampText(b.status, 30),
      priorityId: Number(b.priorityId),
    }));

  const fallbackDayType = state.prefs.defaultDayType;
  const fallbackHours = fallbackDayType
    ? state.prefs.dayTypeHours?.[fallbackDayType]
    : undefined;

  return SanitizedOsContextSchema.parse({
    date: clampText(plan?.context.date ?? today, 20),
    dayType: clampText(
      plan?.context.dayType ?? fallbackDayType ?? "Non-College Day",
      60,
    ),
    energy: clampText(plan?.context.energy ?? "Moderate", 40),
    hoursAvailable: Math.max(
      0,
      Math.min(24, Number(plan?.context.hours ?? fallbackHours ?? 8) || 0),
    ),
    commitments: clampText(plan?.context.commitments ?? "", 300),
    priorities,
    tasks,
    recentDays,
    openBottlenecks,
  });
}
