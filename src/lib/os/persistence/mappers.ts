/**
 * Reversible Frontend <-> Canonical PostgreSQL Entity Mappers & Allowlist Guards.
 *
 * Every allowlist and immutable column array matches the installed SQL RPC in
 * `supabase/migrations/20261129200002_fix_apply_entity_mutation_defaults.sql`.
 */

import type {
  DayRecord,
  DayType,
  Energy,
  KnowledgeConfidence,
  KnowledgeFormat,
  KnowledgeItem,
  KnowledgeType,
  Milestone,
  OSState,
  PeriodReviewRecord,
  Plan,
  PriorityId,
  Project,
  ProjectDoc,
  ProjectDocument,
  ProjectDocumentType,
  ProjectGoal,
  Task,
  TaskKind,
  TaskStatus,
} from "../types";
import type {
  IdMappingRecord,
  PersistedEntityRecord,
  V01CloudSyncedTable,
} from "./types";
import { toCanonicalUuid } from "./uuidv5";

export const ALLOWED_INSERT_COLUMNS: Record<
  V01CloudSyncedTable,
  readonly string[]
> = {
  core_projects: [
    "name",
    "priority_id",
    "status",
    "lifecycle_phase",
    "objective",
    "target_date",
    "budget",
    "is_archived",
    "version",
  ],
  core_project_goals: [
    "project_id",
    "text",
    "metrics",
    "target_deadline",
    "status",
    "achievement_evidence",
    "superseded_by_id",
    "transition_reason",
    "notes",
    "resolved_at",
    "version",
  ],
  core_milestones: [
    "project_id",
    "title",
    "objective",
    "metrics",
    "deadline",
    "status",
    "order_index",
    "is_primary_active",
    "completed_at",
    "version",
  ],
  core_project_documents: [
    "project_id",
    "doc_type",
    "title",
    "content_markdown",
    "version",
  ],
  core_daily_plans: [
    "plan_date",
    "day_type",
    "energy_rating",
    "planned_hours",
    "morning_notes",
    "evening_notes",
    "alignment_score",
    "status",
    "version",
  ],
  core_tasks: [
    "plan_id",
    "project_id",
    "milestone_id",
    "title",
    "priority",
    "status",
    "planned_duration_minutes",
    "elapsed_duration_seconds",
    "focus_score",
    "notes",
    "order_index",
    "completed_at",
    "is_archived",
    "version",
  ],
  core_knowledge_items: [
    "slug",
    "title",
    "summary",
    "content_markdown",
    "knowledge_type",
    "source_authority",
    "lifecycle_state",
    "source_reference_id",
    "source_uri",
    "superseded_by_id",
    "raw_legacy_format",
    "raw_legacy_type",
    "raw_legacy_confidence",
    "unmapped",
    "tags",
    "is_archived",
    "version",
  ],
  core_day_records: [
    "record_date",
    "planned_minutes",
    "actual_minutes",
    "deep_work_minutes",
    "sleep_score",
    "mood_score",
    "energy_score",
    "shutdown_completed",
    "reflections",
    "blockers_encountered",
    "metrics",
    "version",
  ],
  core_period_reviews: [
    "period_id",
    "period_type",
    "start_date",
    "end_date",
    "planned_minutes",
    "actual_minutes",
    "deep_work_minutes",
    "adherence_rate",
    "score",
    "summary_markdown",
    "learnings_summary",
    "status",
    "version",
  ],
  core_user_settings: [
    "theme",
    "timer_enabled",
    "notifications_enabled",
    "default_view",
    "default_day_type",
    "week_start_day",
    "day_type_hours",
    "constraints",
    "review_default_period",
    "version",
  ],
};

export const IMMUTABLE_UPDATE_COLUMNS: Record<
  V01CloudSyncedTable,
  readonly string[]
> = {
  core_projects: [],
  core_project_goals: [],
  core_milestones: [],
  core_project_documents: [],
  core_daily_plans: ["plan_date"],
  core_tasks: [],
  core_knowledge_items: ["slug"],
  core_day_records: ["record_date"],
  core_period_reviews: ["period_id", "period_type"],
  core_user_settings: [],
};

/** Strictly filters a payload to only columns permitted for INSERT or UPDATE. */
export function filterRpcPayload(
  tableName: V01CloudSyncedTable,
  rawPayload: Record<string, unknown>,
  mode: "INSERT" | "UPDATE",
): Record<string, unknown> {
  const allowed = new Set(ALLOWED_INSERT_COLUMNS[tableName]);
  const immutable =
    mode === "UPDATE"
      ? new Set(IMMUTABLE_UPDATE_COLUMNS[tableName])
      : new Set<string>();
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawPayload)) {
    if (v === undefined) continue;
    if (!allowed.has(k)) continue;
    if (immutable.has(k)) continue;
    out[k] = v;
  }
  return out;
}

// =============================================================================
// Versioned Reversible Envelope Helpers (Phase 1C.2 Compliant)
// =============================================================================

const PLAN_META_RE = /\n*<!-- YASH_OS_PLAN_META_V(\d+)\n([\s\S]*?)\n-->$/;
const TASK_META_RE = /\n*<!-- YASH_OS_TASK_META_V(\d+)\n([\s\S]*?)\n-->$/;
const DOC_META_RE = /\n*<!-- YASH_OS_DOC_META_V(\d+)\n([\s\S]*?)\n-->$/;

export function serializePlanMorningNotes(
  plan: Plan,
  freeformNotes = "",
): string {
  const meta = {
    v: 1,
    commitments: plan.context.commitments ?? "",
    allocation: plan.allocation,
    outcomes: plan.outcomes,
    approvedAt: plan.approvedAt ?? null,
    outcomeKnowledgeIds: plan.outcomeKnowledgeIds ?? null,
  };
  const prefix = freeformNotes.trim();
  const block = `<!-- YASH_OS_PLAN_META_V1\n${JSON.stringify(meta)}\n-->`;
  return prefix ? `${prefix}\n\n${block}` : block;
}

export function parsePlanMorningNotes(raw: string | null | undefined): {
  freeformNotes: string;
  commitments: string;
  allocation: Record<PriorityId, number>;
  outcomes: Record<PriorityId, string>;
  approvedAt?: string | undefined;
  outcomeKnowledgeIds?: Partial<Record<PriorityId, string[]>> | undefined;
} {
  const defaults = {
    freeformNotes: "",
    commitments: "",
    allocation: { 1: 3, 2: 2, 3: 1 } as Record<PriorityId, number>,
    outcomes: { 1: "", 2: "", 3: "" } as Record<PriorityId, string>,
  };
  if (!raw) return defaults;
  const match = raw.match(PLAN_META_RE);
  if (!match) {
    return {
      ...defaults,
      freeformNotes: raw,
      commitments: raw,
    };
  }
  const freeformNotes = raw.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[2]!) as Record<string, unknown>;
    return {
      freeformNotes,
      commitments:
        typeof parsed["commitments"] === "string"
          ? parsed["commitments"]
          : freeformNotes,
      allocation:
        (parsed["allocation"] as Record<PriorityId, number>) ??
        defaults.allocation,
      outcomes:
        (parsed["outcomes"] as Record<PriorityId, string>) ?? defaults.outcomes,
      approvedAt:
        typeof parsed["approvedAt"] === "string"
          ? parsed["approvedAt"]
          : undefined,
      outcomeKnowledgeIds:
        parsed["outcomeKnowledgeIds"] &&
        typeof parsed["outcomeKnowledgeIds"] === "object"
          ? (parsed["outcomeKnowledgeIds"] as Partial<
              Record<PriorityId, string[]>
            >)
          : undefined,
    };
  } catch {
    return { ...defaults, freeformNotes: raw, commitments: raw };
  }
}

export function serializeTaskNotes(task: Task, userNotes = ""): string {
  const meta = {
    v: 1,
    uiStatus: task.status,
    selected: Boolean(task.selected),
    kind: task.kind,
    timeBlock: task.timeBlock ?? "",
    expectedOutput: task.expectedOutput ?? "",
    successCriteria: task.successCriteria ?? "",
    what: task.what ?? "",
    how: task.how ?? "",
    where: task.where ?? "",
    output: task.output ?? null,
    outcomeAchieved:
      task.outcomeAchieved !== undefined ? task.outcomeAchieved : null,
    planOutcomeId: task.planOutcomeId ?? null,
    scope: task.scope ?? null,
    knowledgeIds: task.knowledgeIds ?? null,
  };
  const prefix = userNotes.trim();
  const block = `<!-- YASH_OS_TASK_META_V1\n${JSON.stringify(meta)}\n-->`;
  return prefix ? `${prefix}\n\n${block}` : block;
}

export function parseTaskNotes(
  raw: string | null | undefined,
  sqlStatus: string,
): {
  userNotes: string;
  uiStatus: TaskStatus;
  selected: boolean;
  kind: TaskKind;
  timeBlock: string;
  expectedOutput: string;
  successCriteria: string;
  what: string;
  how: string;
  where: string;
  output?: Record<string, string> | undefined;
  outcomeAchieved?: boolean | undefined;
  planOutcomeId?: string | undefined;
  scope?: "milestone_execution" | "project_scoping" | undefined;
  knowledgeIds?: string[] | undefined;
} {
  const statusFromSql = (s: string): TaskStatus => {
    if (s === "in_progress") return "active";
    if (s === "completed") return "done";
    return "pending";
  };
  const defaults = {
    userNotes: raw ?? "",
    uiStatus: statusFromSql(sqlStatus),
    selected: true,
    kind: "simple" as TaskKind,
    timeBlock: "",
    expectedOutput: "",
    successCriteria: "",
    what: "",
    how: "",
    where: "",
  };
  if (!raw) return defaults;
  const match = raw.match(TASK_META_RE);
  if (!match) return defaults;
  const userNotes = raw.slice(0, match.index).trim();
  try {
    const m = JSON.parse(match[2]!) as Record<string, unknown>;
    let uiStatus = statusFromSql(sqlStatus);
    if (sqlStatus === "todo" && m["uiStatus"] === "paused") {
      uiStatus = "paused";
    }
    return {
      userNotes,
      uiStatus,
      selected: typeof m["selected"] === "boolean" ? m["selected"] : true,
      kind:
        m["kind"] === "simple" ||
        m["kind"] === "measurable" ||
        m["kind"] === "validation"
          ? m["kind"]
          : "simple",
      timeBlock: typeof m["timeBlock"] === "string" ? m["timeBlock"] : "",
      expectedOutput:
        typeof m["expectedOutput"] === "string" ? m["expectedOutput"] : "",
      successCriteria:
        typeof m["successCriteria"] === "string" ? m["successCriteria"] : "",
      what: typeof m["what"] === "string" ? m["what"] : "",
      how: typeof m["how"] === "string" ? m["how"] : "",
      where: typeof m["where"] === "string" ? m["where"] : "",
      output:
        m["output"] && typeof m["output"] === "object"
          ? (m["output"] as Record<string, string>)
          : undefined,
      outcomeAchieved:
        typeof m["outcomeAchieved"] === "boolean"
          ? m["outcomeAchieved"]
          : undefined,
      planOutcomeId:
        typeof m["planOutcomeId"] === "string" ? m["planOutcomeId"] : undefined,
      scope:
        m["scope"] === "milestone_execution" || m["scope"] === "project_scoping"
          ? m["scope"]
          : undefined,
      knowledgeIds: Array.isArray(m["knowledgeIds"])
        ? (m["knowledgeIds"] as string[])
        : undefined,
    };
  } catch {
    return defaults;
  }
}

export function energyToScore(energy?: Energy): number | null {
  if (energy === "Low") return 2;
  if (energy === "Medium") return 3;
  if (energy === "High") return 5;
  return null;
}

export function scoreToEnergy(score: number | null | undefined): Energy {
  if (score == null) return "Medium";
  if (score <= 2) return "Low";
  if (score >= 5) return "High";
  return "Medium";
}

function normalizeIsoDateOrNull(val?: string): string | null {
  if (!val || !val.trim()) return null;
  const trimmed = val.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1]!;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "item";
}

function mapDocTypeToSql(type?: ProjectDocumentType): string {
  switch (type) {
    case "project_brief":
      return "brief";
    case "execution_plan":
      return "strategy";
    case "legal_compliance":
      return "compliance";
    default:
      return "other";
  }
}

function mapKnowledgeTypeToSql(
  type: KnowledgeType,
  format?: KnowledgeFormat,
): { knowledgeType: string; unmapped: boolean } {
  if (format === "principle")
    return { knowledgeType: "Principle", unmapped: false };
  if (format === "method") return { knowledgeType: "Method", unmapped: false };
  if (format === "framework")
    return { knowledgeType: "Framework", unmapped: false };
  switch (type) {
    case "Lesson":
      return { knowledgeType: "Lesson", unmapped: false };
    case "Market Insight":
      return { knowledgeType: "Insight", unmapped: false };
    case "Research":
      return { knowledgeType: "Synthesis", unmapped: false };
    default:
      return { knowledgeType: "Concept", unmapped: true };
  }
}

function serializeProjectDocMarkdown(
  doc: ProjectDoc | ProjectDocument,
): string {
  const full = doc as Partial<ProjectDocument>;
  const content = doc.content ?? "";
  if (!full.type && !full.flexibleContent) return content;
  const meta = {
    v: 1,
    frontendType: full.type ?? "legacy_unclassified",
    flexibleContent: full.flexibleContent ?? null,
  };
  return `${content}\n\n<!-- YASH_OS_DOC_META_V1\n${JSON.stringify(meta)}\n-->`;
}

export function parseProjectDocMarkdown(raw: string): {
  content: string;
  frontendType?: ProjectDocumentType | undefined;
} {
  const match = raw.match(DOC_META_RE);
  if (!match) return { content: raw };
  const content = raw.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[2]!) as {
      frontendType?: ProjectDocumentType;
    };
    return { content, frontendType: parsed.frontendType };
  } catch {
    return { content: raw };
  }
}

// =============================================================================
// Full OSState -> Normalized Cloud-Syncable Entities + ID Mappings Extraction
// =============================================================================

export interface ExtractedPartitionEntities {
  readonly entities: PersistedEntityRecord[];
  readonly idMappings: IdMappingRecord[];
}

/**
 * Extracts normalized relational entities for all V0.1 cloud-syncable tables from OSState.
 * Insertion order respects foreign-key topological ranking:
 *   Rank 1: core_user_settings, core_projects, core_daily_plans, core_day_records, core_period_reviews, core_knowledge_items
 *   Rank 2: core_project_goals, core_milestones, core_project_documents
 *   Rank 3: core_tasks
 */
export function extractSyncableEntitiesFromOSState(
  state: OSState,
  idScope: string,
  existingByKey?: Map<string, PersistedEntityRecord>,
): ExtractedPartitionEntities {
  const now = new Date().toISOString();
  const entities: PersistedEntityRecord[] = [];
  const mappingByUuid = new Map<string, IdMappingRecord>();

  const mapId = (
    table: V01CloudSyncedTable,
    legacyId: string,
    sourceContext: string,
  ): string => {
    const canonicalUuid = toCanonicalUuid(idScope, table, legacyId);
    if (!mappingByUuid.has(canonicalUuid)) {
      mappingByUuid.set(canonicalUuid, {
        canonicalUuid,
        entityType: table,
        legacyId,
        createdAt: now,
        sourceContext,
      });
    }
    return canonicalUuid;
  };

  const pushEntity = (
    tableName: V01CloudSyncedTable,
    entityId: string,
    legacyId: string,
    rawSql: Record<string, unknown>,
  ) => {
    const existing = existingByKey?.get(`${tableName}:${entityId}`);
    entities.push({
      tableName,
      entityId,
      legacyId,
      serverRevision: existing?.serverRevision ?? 0,
      baseServerData: existing?.baseServerData ?? null,
      sqlPayload: filterRpcPayload(tableName, rawSql, "INSERT"),
      updatedAt: now,
    });
  };

  // 1. core_user_settings (Singleton per account)
  const settingsUuid = mapId(
    "core_user_settings",
    "singleton",
    "os_state.prefs",
  );
  const rawPeriod = state.reviewSettings?.defaultPeriod ?? "weekly";
  // Map 'history' to 'monthly' to stay compliant with SQL CHECK ('daily','weekly','monthly','quarterly')
  const sqlReviewPeriod =
    rawPeriod === "daily" || rawPeriod === "weekly" || rawPeriod === "monthly"
      ? rawPeriod
      : "monthly";
  pushEntity("core_user_settings", settingsUuid, "singleton", {
    theme: state.theme ?? "system",
    timer_enabled: Boolean(state.prefs.timer),
    notifications_enabled: Boolean(state.prefs.notifications),
    default_view: state.prefs.defaultView || "plan",
    default_day_type: state.prefs.defaultDayType || "Non-College Day",
    week_start_day: state.reviewSettings?.weekStartDay ?? 1,
    day_type_hours: state.prefs.dayTypeHours,
    constraints: state.prefs.constraints ?? "",
    review_default_period: sqlReviewPeriod,
    version: 1,
  });

  // 2. core_projects + child goals, milestones, documents
  const projectUuidByLegacy = new Map<string, string>();
  const milestoneUuidByLegacy = new Map<string, string>();

  for (const project of state.projects ?? []) {
    if (!project.name?.trim()) continue;
    const projectUuid = mapId("core_projects", project.id, "os_state.projects");
    projectUuidByLegacy.set(project.id, projectUuid);
    const phase = (project.lifecyclePhase || "idea_discovery").slice(0, 64);

    pushEntity("core_projects", projectUuid, project.id, {
      name: project.name.trim(),
      priority_id: project.priorityId,
      status: project.status,
      lifecycle_phase: phase,
      objective: project.objective ?? "",
      target_date: normalizeIsoDateOrNull(project.deadline),
      is_archived: project.status === "archived",
      version: 1,
    });

    // Child: core_project_goals (topologically order targets before goals referencing superseded_by_id)
    const goals: ProjectGoal[] =
      project.goals && project.goals.length > 0
        ? project.goals
        : (project.goalsHistory ?? []);
    const goalUuidByLegacy = new Map<string, string>();
    for (const g of goals) {
      goalUuidByLegacy.set(
        g.id,
        mapId("core_project_goals", g.id, `project:${project.id}.goals`),
      );
    }
    const orderedGoals = [...goals].sort((a, b) => {
      const aHasRef = Boolean(
        a.supersededBy && goalUuidByLegacy.has(a.supersededBy),
      );
      const bHasRef = Boolean(
        b.supersededBy && goalUuidByLegacy.has(b.supersededBy),
      );
      if (aHasRef === bHasRef) return 0;
      return aHasRef ? 1 : -1;
    });
    for (const g of orderedGoals) {
      const gUuid = goalUuidByLegacy.get(g.id)!;
      const supersededUuid = g.supersededBy
        ? (goalUuidByLegacy.get(g.supersededBy) ?? null)
        : null;
      pushEntity("core_project_goals", gUuid, g.id, {
        project_id: projectUuid,
        text: g.text || "Project Goal",
        metrics: g.metrics ?? [],
        target_deadline: normalizeIsoDateOrNull(g.targetDeadline),
        status: g.status,
        achievement_evidence: g.achievementEvidence ?? null,
        superseded_by_id: supersededUuid,
        transition_reason: g.transitionReason ?? null,
        notes: g.notes ?? null,
        resolved_at: g.resolvedAt ?? null,
        version: 1,
      });
    }

    // Child: core_milestones
    for (const m of project.milestones ?? []) {
      if (!m.title?.trim()) continue;
      const mUuid = mapId(
        "core_milestones",
        m.id,
        `project:${project.id}.milestones`,
      );
      milestoneUuidByLegacy.set(m.id, mUuid);
      pushEntity("core_milestones", mUuid, m.id, {
        project_id: projectUuid,
        title: m.title.trim(),
        objective: m.objective ?? "",
        metrics: m.metrics ?? [],
        deadline: normalizeIsoDateOrNull(m.deadline),
        status: m.status,
        order_index: Number.isFinite(m.order) ? Math.round(m.order) : 0,
        is_primary_active: Boolean(m.isPrimaryActive),
        completed_at: m.completedAt ?? null,
        version: 1,
      });
    }

    // Child: core_project_documents
    for (const doc of project.docs ?? []) {
      if (!doc.title?.trim()) continue;
      const docUuid = mapId(
        "core_project_documents",
        doc.id,
        `project:${project.id}.docs`,
      );
      const docWithType = doc as Partial<ProjectDocument>;
      pushEntity("core_project_documents", docUuid, doc.id, {
        project_id: projectUuid,
        doc_type: mapDocTypeToSql(docWithType.type),
        title: doc.title.trim(),
        content_markdown: serializeProjectDocMarkdown(doc),
        version:
          typeof docWithType.version === "number" && docWithType.version >= 1
            ? Math.round(docWithType.version)
            : 1,
      });
    }
  }

  // 3. core_daily_plans + core_tasks (approved plan ONLY — OSState.draft remains local-only!)
  if (state.plan && state.plan.context?.date) {
    const planDate = normalizeIsoDateOrNull(state.plan.context.date);
    if (planDate) {
      const planUuid = mapId("core_daily_plans", planDate, "os_state.plan");
      pushEntity("core_daily_plans", planUuid, planDate, {
        plan_date: planDate,
        day_type: state.plan.context.dayType || "Non-College Day",
        energy_rating: energyToScore(state.plan.context.energy),
        planned_hours: Number(
          Math.max(0, Math.min(24, state.plan.context.hours || 0)).toFixed(2),
        ),
        morning_notes: serializePlanMorningNotes(state.plan),
        status: "active",
        version: 1,
      });

      state.plan.tasks.forEach((task, idx) => {
        if (!task.title?.trim()) return;
        const taskUuid = mapId("core_tasks", task.id, `plan:${planDate}.tasks`);
        const prevTask = existingByKey?.get(`core_tasks:${taskUuid}`);
        const prevCompletedAt =
          typeof prevTask?.sqlPayload["completed_at"] === "string"
            ? prevTask.sqlPayload["completed_at"]
            : null;
        const sqlStatus =
          task.status === "active"
            ? "in_progress"
            : task.status === "done"
              ? "completed"
              : "todo";
        pushEntity("core_tasks", taskUuid, task.id, {
          plan_id: planUuid,
          project_id: task.projectId
            ? (projectUuidByLegacy.get(task.projectId) ?? null)
            : null,
          milestone_id: task.milestoneId
            ? (milestoneUuidByLegacy.get(task.milestoneId) ?? null)
            : null,
          title: task.title.trim(),
          priority: `P${task.priorityId}`,
          status: sqlStatus,
          planned_duration_minutes: Math.max(0, Math.round(task.duration || 0)),
          elapsed_duration_seconds: Math.max(
            0,
            Math.floor((task.elapsedMs || 0) / 1000),
          ),
          notes: serializeTaskNotes(task),
          order_index: idx,
          completed_at:
            task.status === "done" ? (prevCompletedAt ?? now) : null,
          is_archived: false,
          version: 1,
        });
      });
    }
  }

  // 4. core_knowledge_items
  for (const item of state.knowledge ?? []) {
    if (!item.title?.trim()) continue;
    const itemUuid = mapId(
      "core_knowledge_items",
      item.id,
      "os_state.knowledge",
    );
    const { knowledgeType, unmapped } = mapKnowledgeTypeToSql(
      item.type,
      item.knowledgeFormat,
    );
    const tagsArray = (item.tags ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    pushEntity("core_knowledge_items", itemUuid, item.id, {
      slug: `${slugify(item.title)}-${itemUuid.slice(0, 8)}`,
      title: item.title.trim(),
      summary: (item.body ?? "").slice(0, 200),
      content_markdown: item.body ?? "",
      knowledge_type: knowledgeType,
      source_authority: "Current Working",
      lifecycle_state: "ratified",
      raw_legacy_format: item.knowledgeFormat ?? null,
      raw_legacy_type: item.type,
      raw_legacy_confidence: item.confidence ?? null,
      unmapped,
      tags: tagsArray,
      is_archived: false,
      version: 1,
    });
  }

  // 5. core_day_records (Full lossless JSONB snapshot in metrics._v = 1)
  for (const rec of state.history ?? []) {
    const recDate = normalizeIsoDateOrNull(rec.date);
    if (!recDate) continue;
    const recUuid = mapId("core_day_records", recDate, "os_state.history");
    const plannedTotal =
      (rec.plannedMin?.[1] ?? 0) +
      (rec.plannedMin?.[2] ?? 0) +
      (rec.plannedMin?.[3] ?? 0);
    const actualTotal =
      (rec.actualMin?.[1] ?? 0) +
      (rec.actualMin?.[2] ?? 0) +
      (rec.actualMin?.[3] ?? 0);
    pushEntity("core_day_records", recUuid, recDate, {
      record_date: recDate,
      planned_minutes: Math.max(0, Math.round(plannedTotal)),
      actual_minutes: Math.max(0, Math.round(actualTotal)),
      deep_work_minutes: Math.max(0, Math.round(rec.actualMin?.[1] ?? 0)),
      energy_score: energyToScore(rec.energy),
      shutdown_completed:
        rec.state === "finalized" || rec.state === "corrected",
      reflections: rec.learning || "",
      blockers_encountered: (rec.bottlenecksNoted ?? []).join("\n") || null,
      metrics: {
        _v: 1,
        plannedMin: rec.plannedMin,
        actualMin: rec.actualMin,
        tasksDone: rec.tasksDone,
        tasksPlanned: rec.tasksPlanned,
        outputs: rec.outputs,
        outcomesAchieved: rec.outcomesAchieved,
        unfinished: rec.unfinished,
        learning: rec.learning,
        state: rec.state ?? "finalized",
        source: rec.source ?? "closeout",
        dayType: rec.dayType ?? null,
        availableHours: rec.availableHours ?? null,
        p2WorkstreamMinutes: rec.p2WorkstreamMinutes ?? null,
        bottlenecksNoted: rec.bottlenecksNoted ?? [],
        reflectionsObj: rec.reflections ?? null,
        taskSnapshots: rec.taskSnapshots ?? [],
        finalizedAt: rec.finalizedAt ?? null,
        correctedAt: rec.correctedAt ?? null,
      },
      version: 1,
    });
  }

  // 6. core_period_reviews (Only SQL-supported types: weekly|monthly|quarterly; normalized adherence_rate 0..1)
  for (const rev of state.periodReviews ?? []) {
    if (
      rev.type !== "weekly" &&
      rev.type !== "monthly" &&
      rev.type !== "quarterly"
    ) {
      continue; // daily / custom remain local-only to respect SQL CHECK
    }
    const startDate = normalizeIsoDateOrNull(rev.startDate);
    const endDate = normalizeIsoDateOrNull(rev.endDate);
    if (!startDate || !endDate) continue;
    const revUuid = mapId(
      "core_period_reviews",
      rev.id,
      "os_state.periodReviews",
    );
    const adherenceNormalized = Number(
      Math.max(0, Math.min(1, (rev.taskCompletionRate ?? 0) / 100)).toFixed(2),
    );
    const scoreNormalized = Number(
      Math.max(0, Math.min(1, (rev.outcomesRate ?? 0) / 100)).toFixed(2),
    );
    pushEntity("core_period_reviews", revUuid, rev.id, {
      period_id: rev.id,
      period_type: rev.type,
      start_date: startDate,
      end_date: endDate,
      planned_minutes: Math.max(
        0,
        Math.round((rev.totalPlannedHours || 0) * 60),
      ),
      actual_minutes: Math.max(0, Math.round((rev.totalActualHours || 0) * 60)),
      deep_work_minutes: Math.max(
        0,
        Math.round((rev.hoursByPriority?.[1] || 0) * 60),
      ),
      adherence_rate: adherenceNormalized,
      score: scoreNormalized,
      summary_markdown: rev.executiveSummary ?? "",
      learnings_summary: JSON.stringify(rev.learningsSummary ?? []),
      status: "completed",
      version: 1,
    });
  }

  return {
    entities,
    idMappings: Array.from(mappingByUuid.values()),
  };
}

// =============================================================================
// Cloud Pull Overlay (SQL Rows -> OSState without dropping local-only fields)
// =============================================================================

export interface CloudPullBundle {
  settings?: Record<string, unknown> | null;
  projects: Record<string, unknown>[];
  projectGoals: Record<string, unknown>[];
  milestones: Record<string, unknown>[];
  projectDocuments: Record<string, unknown>[];
  dailyPlans: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  knowledgeItems: Record<string, unknown>[];
  dayRecords: Record<string, unknown>[];
  periodReviews: Record<string, unknown>[];
}

/**
 * Applies remote cloud deletions (only for previously synced items `serverRevision > 0`
 * whose IDs are absent from the cloud pull and have no pending/conflict outbox entry).
 */
export function removeCloudDeletedEntitiesFromOSState(
  state: OSState,
  deletions: Array<{
    tableName: V01CloudSyncedTable;
    entityId: string;
    legacyId: string;
  }>,
): OSState {
  if (deletions.length === 0) return state;

  const deletedByTable = new Map<V01CloudSyncedTable, Set<string>>();
  for (const d of deletions) {
    let set = deletedByTable.get(d.tableName);
    if (!set) {
      set = new Set<string>();
      deletedByTable.set(d.tableName, set);
    }
    set.add(d.legacyId);
    set.add(d.entityId);
  }

  const delProjects = deletedByTable.get("core_projects");
  const delGoals = deletedByTable.get("core_project_goals");
  const delMilestones = deletedByTable.get("core_milestones");
  const delDocs = deletedByTable.get("core_project_documents");
  const delPlans = deletedByTable.get("core_daily_plans");
  const delTasks = deletedByTable.get("core_tasks");
  const delKnowledge = deletedByTable.get("core_knowledge_items");
  const delDays = deletedByTable.get("core_day_records");
  const delReviews = deletedByTable.get("core_period_reviews");

  let nextProjects = state.projects;
  if (delProjects) {
    nextProjects = nextProjects.filter((p) => !delProjects.has(p.id));
  }
  if (delGoals || delMilestones || delDocs) {
    nextProjects = nextProjects.map((p) => ({
      ...p,
      ...(delGoals && p.goals
        ? {
            goals: p.goals.filter((g) => !delGoals.has(g.id)),
            goalsHistory: (p.goalsHistory ?? p.goals).filter(
              (g) => !delGoals.has(g.id),
            ),
          }
        : {}),
      ...(delMilestones && p.milestones
        ? { milestones: p.milestones.filter((m) => !delMilestones.has(m.id)) }
        : {}),
      ...(delDocs && p.docs
        ? { docs: p.docs.filter((d) => !delDocs.has(d.id)) }
        : {}),
    }));
  }

  let nextPlan = state.plan;
  if (nextPlan) {
    if (delPlans && delPlans.has(nextPlan.context.date)) {
      nextPlan = null;
    } else if (delTasks) {
      nextPlan = {
        ...nextPlan,
        tasks: nextPlan.tasks.filter((t) => !delTasks.has(t.id)),
      };
    }
  }

  const nextKnowledge = delKnowledge
    ? state.knowledge.filter((k) => !delKnowledge.has(k.id))
    : state.knowledge;

  const nextHistory = delDays
    ? state.history.filter((h) => !delDays.has(h.date))
    : state.history;

  const nextReviews =
    delReviews && state.periodReviews
      ? state.periodReviews.filter((r) => !delReviews.has(r.id))
      : state.periodReviews;

  return {
    ...state,
    projects: nextProjects,
    plan: nextPlan,
    knowledge: nextKnowledge,
    history: nextHistory,
    periodReviews: nextReviews,
  };
}

/**
 * Merges pulled cloud rows onto an existing OSState while preserving local-only fields
 * (P2 tradingOperation, OSState.draft, priorities, goals, P3, local project fields).
 */
export function mergeCloudRowsIntoOSState(
  baseState: OSState,
  cloud: CloudPullBundle,
  uuidToLegacy: Map<string, string>,
): OSState {
  const toUiId = (uuid: string): string => uuidToLegacy.get(uuid) ?? uuid;

  // 1. Settings overlay
  let nextTheme = baseState.theme;
  let nextPrefs = { ...baseState.prefs };
  const nextReviewSettings = baseState.reviewSettings
    ? { ...baseState.reviewSettings }
    : undefined;

  if (cloud.settings) {
    const s = cloud.settings;
    if (
      s["theme"] === "dark" ||
      s["theme"] === "light" ||
      s["theme"] === "system"
    ) {
      nextTheme = s["theme"];
    }
    nextPrefs = {
      ...nextPrefs,
      timer:
        typeof s["timer_enabled"] === "boolean"
          ? s["timer_enabled"]
          : nextPrefs.timer,
      notifications:
        typeof s["notifications_enabled"] === "boolean"
          ? s["notifications_enabled"]
          : nextPrefs.notifications,
      defaultView:
        typeof s["default_view"] === "string"
          ? s["default_view"]
          : nextPrefs.defaultView,
      defaultDayType:
        typeof s["default_day_type"] === "string"
          ? (s["default_day_type"] as DayType)
          : nextPrefs.defaultDayType,
      dayTypeHours:
        s["day_type_hours"] && typeof s["day_type_hours"] === "object"
          ? (s["day_type_hours"] as Record<DayType, number>)
          : nextPrefs.dayTypeHours,
      constraints:
        typeof s["constraints"] === "string"
          ? s["constraints"]
          : nextPrefs.constraints,
    };
    if (nextReviewSettings && typeof s["week_start_day"] === "number") {
      nextReviewSettings.weekStartDay = s["week_start_day"] === 0 ? 0 : 1;
    }
  }

  // 2. Projects overlay (preserve local-only fields like hypothesis, executionPlan, complianceContent)
  const existingProjectsById = new Map<string, Project>(
    baseState.projects.map((p) => [p.id, p]),
  );
  const goalsByProjectUuid = new Map<string, ProjectGoal[]>();
  for (const row of cloud.projectGoals) {
    const projUuid = String(row["project_id"]);
    const g: ProjectGoal = {
      id: toUiId(String(row["id"])),
      projectId: toUiId(projUuid),
      text: String(row["text"] ?? ""),
      metrics: Array.isArray(row["metrics"]) ? row["metrics"] : [],
      targetDeadline:
        typeof row["target_deadline"] === "string"
          ? row["target_deadline"]
          : undefined,
      status: (row["status"] as ProjectGoal["status"]) ?? "active",
      createdAt: String(row["created_at"] ?? new Date().toISOString()),
      resolvedAt:
        typeof row["resolved_at"] === "string" ? row["resolved_at"] : undefined,
      achievementEvidence:
        typeof row["achievement_evidence"] === "string"
          ? row["achievement_evidence"]
          : undefined,
      supersededBy:
        typeof row["superseded_by_id"] === "string"
          ? toUiId(row["superseded_by_id"])
          : undefined,
      transitionReason:
        typeof row["transition_reason"] === "string"
          ? row["transition_reason"]
          : undefined,
      notes: typeof row["notes"] === "string" ? row["notes"] : undefined,
    };
    const list = goalsByProjectUuid.get(projUuid) ?? [];
    list.push(g);
    goalsByProjectUuid.set(projUuid, list);
  }

  const milestonesByProjectUuid = new Map<string, Milestone[]>();
  for (const row of cloud.milestones) {
    const projUuid = String(row["project_id"]);
    const m: Milestone = {
      id: toUiId(String(row["id"])),
      projectId: toUiId(projUuid),
      title: String(row["title"] ?? ""),
      objective: String(row["objective"] ?? ""),
      metrics: Array.isArray(row["metrics"]) ? row["metrics"] : [],
      deadline: typeof row["deadline"] === "string" ? row["deadline"] : "",
      status: (row["status"] as Milestone["status"]) ?? "pending",
      order: typeof row["order_index"] === "number" ? row["order_index"] : 0,
      isPrimaryActive: Boolean(row["is_primary_active"]),
      completedAt:
        typeof row["completed_at"] === "string"
          ? row["completed_at"]
          : undefined,
      createdAt: String(row["created_at"] ?? new Date().toISOString()),
    };
    const list = milestonesByProjectUuid.get(projUuid) ?? [];
    list.push(m);
    milestonesByProjectUuid.set(projUuid, list);
  }

  const docsByProjectUuid = new Map<string, ProjectDocument[]>();
  for (const row of cloud.projectDocuments) {
    const projUuid = String(row["project_id"]);
    const parsedDoc = parseProjectDocMarkdown(
      String(row["content_markdown"] ?? ""),
    );
    const d: ProjectDocument = {
      id: toUiId(String(row["id"])),
      projectId: toUiId(projUuid),
      type: parsedDoc.frontendType ?? "legacy_unclassified",
      title: String(row["title"] ?? ""),
      content: parsedDoc.content,
      version: typeof row["version"] === "number" ? row["version"] : 1,
      createdAt: String(row["created_at"] ?? new Date().toISOString()),
      updatedAt: String(row["updated_at"] ?? new Date().toISOString()),
    };
    const list = docsByProjectUuid.get(projUuid) ?? [];
    list.push(d);
    docsByProjectUuid.set(projUuid, list);
  }

  const nextProjects: Project[] =
    cloud.projects.length > 0
      ? cloud.projects.map((row) => {
          const uuid = String(row["id"]);
          const uiId = toUiId(uuid);
          const existing = existingProjectsById.get(uiId);
          const cloudGoals = goalsByProjectUuid.get(uuid);
          const cloudMilestones = milestonesByProjectUuid.get(uuid);
          const cloudDocs = docsByProjectUuid.get(uuid);
          return {
            ...(existing ?? {
              id: uiId,
              name: "",
              objective: "",
              priorityId: 1 as PriorityId,
              status: "active" as const,
              hypothesis: "",
              milestone: "",
              metrics: "",
              bottlenecks: "",
              evidence: "",
              decisions: "",
              learning: "",
              documents: "",
              createdAt: String(row["created_at"] ?? new Date().toISOString()),
            }),
            id: uiId,
            name: String(row["name"] ?? existing?.name ?? ""),
            priorityId: (Number(row["priority_id"]) || 1) as PriorityId,
            status: (row["status"] as Project["status"]) ?? "active",
            lifecyclePhase:
              typeof row["lifecycle_phase"] === "string"
                ? row["lifecycle_phase"]
                : existing?.lifecyclePhase,
            objective:
              typeof row["objective"] === "string"
                ? row["objective"]
                : (existing?.objective ?? ""),
            deadline:
              typeof row["target_date"] === "string"
                ? row["target_date"]
                : existing?.deadline,
            goals: cloudGoals ?? existing?.goals,
            goalsHistory: cloudGoals ?? existing?.goalsHistory,
            milestones: cloudMilestones
              ? cloudMilestones.sort((a, b) => a.order - b.order)
              : existing?.milestones,
            docs: cloudDocs ?? existing?.docs,
          };
        })
      : baseState.projects;

  // 3. Daily Plan & Tasks (latest active plan by plan_date)
  let nextPlan = baseState.plan;
  if (cloud.dailyPlans.length > 0) {
    const sortedPlans = [...cloud.dailyPlans].sort((a, b) =>
      String(b["plan_date"] ?? "").localeCompare(String(a["plan_date"] ?? "")),
    );
    const latest = sortedPlans[0]!;
    const latestPlanUuid = String(latest["id"]);
    const parsedNotes = parsePlanMorningNotes(
      typeof latest["morning_notes"] === "string"
        ? latest["morning_notes"]
        : null,
    );
    const planTasks: Task[] = cloud.tasks
      .filter((t) => String(t["plan_id"]) === latestPlanUuid)
      .sort(
        (a, b) =>
          (Number(a["order_index"]) || 0) - (Number(b["order_index"]) || 0),
      )
      .map((t) => {
        const sqlStatus = String(t["status"] ?? "todo");
        const parsedTask = parseTaskNotes(
          typeof t["notes"] === "string" ? t["notes"] : null,
          sqlStatus,
        );
        const priStr = String(t["priority"] ?? "P1");
        const priorityId = (
          priStr === "P2" ? 2 : priStr === "P3" ? 3 : 1
        ) as PriorityId;
        return {
          id: toUiId(String(t["id"])),
          priorityId,
          projectId:
            typeof t["project_id"] === "string"
              ? toUiId(t["project_id"])
              : undefined,
          milestoneId:
            typeof t["milestone_id"] === "string"
              ? toUiId(t["milestone_id"])
              : undefined,
          planOutcomeId: parsedTask.planOutcomeId,
          scope: parsedTask.scope,
          title: String(t["title"] ?? ""),
          duration: Number(t["planned_duration_minutes"]) || 30,
          timeBlock: parsedTask.timeBlock,
          expectedOutput: parsedTask.expectedOutput,
          successCriteria: parsedTask.successCriteria,
          what: parsedTask.what,
          how: parsedTask.how,
          where: parsedTask.where,
          kind: parsedTask.kind,
          selected: parsedTask.selected,
          status: parsedTask.uiStatus,
          elapsedMs: (Number(t["elapsed_duration_seconds"]) || 0) * 1000,
          output: parsedTask.output,
          outcomeAchieved: parsedTask.outcomeAchieved,
          knowledgeIds: parsedTask.knowledgeIds,
        };
      });

    nextPlan = {
      context: {
        date: String(latest["plan_date"]),
        dayType: (latest["day_type"] as DayType) ?? "Non-College Day",
        hours: Number(latest["planned_hours"]) || 8,
        commitments: parsedNotes.commitments,
        energy: scoreToEnergy(
          typeof latest["energy_rating"] === "number"
            ? latest["energy_rating"]
            : null,
        ),
      },
      allocation: parsedNotes.allocation,
      outcomes: parsedNotes.outcomes,
      tasks: planTasks,
      approvedAt: parsedNotes.approvedAt,
      outcomeKnowledgeIds: parsedNotes.outcomeKnowledgeIds,
    };
  }

  // 4. Knowledge Items overlay
  const existingKnowledgeById = new Map<string, KnowledgeItem>(
    baseState.knowledge.map((k) => [k.id, k]),
  );
  const nextKnowledge: KnowledgeItem[] =
    cloud.knowledgeItems.length > 0
      ? cloud.knowledgeItems.map((row) => {
          const uiId = toUiId(String(row["id"]));
          const existing = existingKnowledgeById.get(uiId);
          const tagsArr = Array.isArray(row["tags"])
            ? (row["tags"] as string[])
            : [];
          return {
            ...(existing ?? {}),
            id: uiId,
            title: String(row["title"] ?? ""),
            type:
              (row["raw_legacy_type"] as KnowledgeType) ??
              existing?.type ??
              "Note",
            body: String(row["content_markdown"] ?? ""),
            tags: tagsArr.join(", "),
            createdAt: String(row["created_at"] ?? new Date().toISOString()),
            updatedAt:
              typeof row["updated_at"] === "string"
                ? row["updated_at"]
                : existing?.updatedAt,
            knowledgeFormat:
              (row["raw_legacy_format"] as KnowledgeFormat | undefined) ??
              existing?.knowledgeFormat,
            confidence:
              (row["raw_legacy_confidence"] as
                KnowledgeConfidence | undefined) ?? existing?.confidence,
          };
        })
      : baseState.knowledge;

  // 5. Day Records overlay
  const existingHistoryByDate = new Map<string, DayRecord>(
    baseState.history.map((h) => [h.date, h]),
  );
  const nextHistory: DayRecord[] =
    cloud.dayRecords.length > 0
      ? cloud.dayRecords.map((row) => {
          const date = String(row["record_date"]);
          const existing = existingHistoryByDate.get(date);
          const m =
            row["metrics"] && typeof row["metrics"] === "object"
              ? (row["metrics"] as Record<string, unknown>)
              : {};
          const actualTotal = Number(row["actual_minutes"]) || 0;
          const plannedTotal = Number(row["planned_minutes"]) || 0;
          return {
            ...(existing ?? {}),
            date,
            plannedMin: (m["plannedMin"] as Record<PriorityId, number>) ?? {
              1: plannedTotal,
              2: 0,
              3: 0,
            },
            actualMin: (m["actualMin"] as Record<PriorityId, number>) ?? {
              1: actualTotal,
              2: 0,
              3: 0,
            },
            tasksDone: Number(m["tasksDone"]) || existing?.tasksDone || 0,
            tasksPlanned:
              Number(m["tasksPlanned"]) || existing?.tasksPlanned || 0,
            outputs: Array.isArray(m["outputs"])
              ? (m["outputs"] as DayRecord["outputs"])
              : (existing?.outputs ?? []),
            outcomesAchieved: Array.isArray(m["outcomesAchieved"])
              ? (m["outcomesAchieved"] as PriorityId[])
              : (existing?.outcomesAchieved ?? []),
            unfinished: Array.isArray(m["unfinished"])
              ? (m["unfinished"] as string[])
              : (existing?.unfinished ?? []),
            learning:
              typeof m["learning"] === "string"
                ? m["learning"]
                : String(row["reflections"] ?? existing?.learning ?? ""),
            state:
              (m["state"] as DayRecord["state"]) ??
              (row["shutdown_completed"] ? "finalized" : "live"),
            source: (m["source"] as DayRecord["source"]) ?? "closeout",
            dayType: (m["dayType"] as DayType | undefined) ?? existing?.dayType,
            availableHours:
              typeof m["availableHours"] === "number"
                ? m["availableHours"]
                : existing?.availableHours,
            energy: scoreToEnergy(
              typeof row["energy_score"] === "number"
                ? row["energy_score"]
                : null,
            ),
            bottlenecksNoted: Array.isArray(m["bottlenecksNoted"])
              ? (m["bottlenecksNoted"] as string[])
              : existing?.bottlenecksNoted,
            taskSnapshots: Array.isArray(m["taskSnapshots"])
              ? (m["taskSnapshots"] as DayRecord["taskSnapshots"])
              : existing?.taskSnapshots,
            finalizedAt:
              typeof m["finalizedAt"] === "string"
                ? m["finalizedAt"]
                : existing?.finalizedAt,
          };
        })
      : baseState.history;

  // 6. Period Reviews overlay (preserve local daily/custom reviews!)
  const localOnlyReviews = (baseState.periodReviews ?? []).filter(
    (r) => r.type === "daily" || r.type === "custom",
  );
  const existingReviewsById = new Map<string, PeriodReviewRecord>(
    (baseState.periodReviews ?? []).map((r) => [r.id, r]),
  );
  const syncedReviews: PeriodReviewRecord[] =
    cloud.periodReviews.length > 0
      ? cloud.periodReviews.map((row) => {
          const periodId = String(row["period_id"]);
          const existing = existingReviewsById.get(periodId);
          let learningsSummary: { date: string; text: string }[] =
            existing?.learningsSummary ?? [];
          if (typeof row["learnings_summary"] === "string") {
            try {
              const parsed = JSON.parse(row["learnings_summary"]);
              if (Array.isArray(parsed)) learningsSummary = parsed;
            } catch {
              // ignore non-JSON summary
            }
          }
          return {
            ...(existing ?? {
              id: periodId,
              type:
                (row["period_type"] as PeriodReviewRecord["type"]) ?? "weekly",
              startDate: String(row["start_date"]),
              endDate: String(row["end_date"]),
              daysIncluded: [],
              missingDaysCount: 0,
              totalPlannedHours: 0,
              totalActualHours: 0,
              hoursByPriority: { 1: 0, 2: 0, 3: 0 },
              plannedHoursByPriority: { 1: 0, 2: 0, 3: 0 },
              tasksPlannedTotal: 0,
              tasksDoneTotal: 0,
              taskCompletionRate: 0,
              p2HoursWorkstreamA: 0,
              p2HoursWorkstreamB: 0,
              p2OutputsWorkstreamA: 0,
              p2OutputsWorkstreamB: 0,
              outcomesPlannedTotal: 0,
              outcomesAchievedTotal: 0,
              outcomesRate: 0,
              outcomesByPriority: {
                1: { planned: 0, achieved: 0 },
                2: { planned: 0, achieved: 0 },
                3: { planned: 0, achieved: 0 },
              },
              executiveSummary: "",
              keyOutputs: [],
              recurringBottlenecks: [],
              learningsSummary: [],
              approvedImprovementIds: [],
              finalizedAt: String(
                row["updated_at"] ?? new Date().toISOString(),
              ),
            }),
            id: periodId,
            startDate: String(row["start_date"]),
            endDate: String(row["end_date"]),
            totalPlannedHours: Number(
              ((Number(row["planned_minutes"]) || 0) / 60).toFixed(2),
            ),
            totalActualHours: Number(
              ((Number(row["actual_minutes"]) || 0) / 60).toFixed(2),
            ),
            taskCompletionRate: Math.round(
              (Number(row["adherence_rate"]) || 0) * 100,
            ),
            outcomesRate: Math.round((Number(row["score"]) || 0) * 100),
            executiveSummary: String(row["summary_markdown"] ?? ""),
            learningsSummary,
          };
        })
      : (baseState.periodReviews ?? []).filter(
          (r) => r.type !== "daily" && r.type !== "custom",
        );

  return {
    ...baseState,
    theme: nextTheme,
    prefs: nextPrefs,
    reviewSettings: nextReviewSettings,
    projects: nextProjects,
    plan: nextPlan,
    knowledge: nextKnowledge,
    history: nextHistory,
    periodReviews: [...syncedReviews, ...localOnlyReviews],
  };
}
