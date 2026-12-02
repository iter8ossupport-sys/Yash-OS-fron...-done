/**
 * Yash OS V0.1 Retryable Outbox & OCC Cloud Sync Engine
 *
 * Strict invariants:
 * - Writes exclusively through the approved `public.apply_entity_mutation` RPC
 *   (except `core_profiles` bootstrap via RLS).
 * - Preserves idempotency via `p_operation_id` (handles `DUPLICATE` safely).
 * - Enforces Optimistic Concurrency Control (`p_expected_server_revision`).
 * - NEVER silently overwrites conflicts: surfaces every `CONFLICT` as
 *   `CONFLICT_MANUAL` with server_data so the user explicitly resolves it.
 * - Keeps P2 trading and unsupported P3 auxiliary entities local-only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { OSState } from "../types";
import {
  deleteEntity,
  deleteOutboxMutation,
  putEntity,
  putOutboxMutation,
  readAllEntities,
  readAllIdMappings,
  readOutboxMutations,
  writeSnapshot,
} from "../persistence/idb";
import {
  filterRpcPayload,
  mergeCloudRowsIntoOSState,
  removeCloudDeletedEntitiesFromOSState,
  type CloudPullBundle,
} from "../persistence/mappers";
import { TABLE_INSERT_ORDER } from "../persistence/repository";
import type {
  OutboxMutationRecord,
  PartitionDescriptor,
  PersistedEntityRecord,
  V01CloudSyncedTable,
} from "../persistence/types";
import { generateUuidV4 } from "../persistence/uuidv5";
import {
  ensureCoreProfileExists,
  type AuthUserIdentity,
} from "./profileBootstrap";

interface ApplyEntityMutationRpcResult {
  status: "SUCCESS" | "DUPLICATE" | "CONFLICT";
  action?: "CREATED" | "UPDATED" | "DELETED" | "ALREADY_DELETED";
  reason?: string;
  message?: string;
  operation_id?: string;
  entity_id?: string;
  current_server_revision?: number | null;
  expected_server_revision?: number;
  entity?: Record<string, unknown>;
  server_data?: Record<string, unknown> | null;
  result?: ApplyEntityMutationRpcResult;
}

const FATAL_SQLSTATES = new Set([
  "42501", // insufficient_privilege / immutable column / auth required
  "42703", // undefined_column / unrecognized key
  "22023", // invalid_parameter_value / empty payload
  "23514", // check_violation
  "23502", // not_null_violation
]);

export interface OutboxFlushReport {
  readonly converged: number;
  readonly conflicts: number;
  readonly retrying: number;
  readonly fatal: number;
  readonly skippedNotDue: number;
}

function sortOutboxForDispatch(
  items: OutboxMutationRecord[],
): OutboxMutationRecord[] {
  return [...items].sort((a, b) => {
    if (a.operation !== b.operation) {
      // Process UPSERTs (parents -> children) before DELETEs (children -> parents)
      return a.operation === "UPSERT" ? -1 : 1;
    }
    const rankA = TABLE_INSERT_ORDER[a.tableName];
    const rankB = TABLE_INSERT_ORDER[b.tableName];
    if (rankA !== rankB) {
      return a.operation === "UPSERT" ? rankA - rankB : rankB - rankA;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function computeNextBackoffIso(retryCount: number): string {
  const delayMs = Math.min(60_000, Math.pow(2, Math.min(retryCount, 6)) * 1000);
  return new Date(Date.now() + delayMs).toISOString();
}

/**
 * Dispatches eligible outbox mutations for an authenticated partition through
 * `public.apply_entity_mutation`.
 */
export async function flushPartitionOutbox(
  supabase: SupabaseClient,
  user: AuthUserIdentity,
  partition: PartitionDescriptor,
  stateForProfile?: OSState,
): Promise<OutboxFlushReport> {
  if (partition.kind !== "authenticated" || partition.authUserId !== user.id) {
    throw new Error(
      "Refusing to sync: active partition does not match authenticated user.",
    );
  }

  const profileRes = await ensureCoreProfileExists(
    supabase,
    user,
    stateForProfile,
  );
  if (!profileRes.ok) {
    throw new Error(
      `Cannot sync before core_profiles bootstrap: ${profileRes.error}`,
    );
  }

  const allOutbox = await readOutboxMutations(partition.dbName);
  const nowMs = Date.now();
  let converged = 0;
  let conflicts = 0;
  let retrying = 0;
  let fatal = 0;
  let skippedNotDue = 0;

  const eligible: OutboxMutationRecord[] = [];
  for (const item of allOutbox) {
    if (item.status === "PENDING") {
      eligible.push(item);
    } else if (item.status === "RETRYABLE_BACKOFF") {
      if (!item.nextRetryAt || Date.parse(item.nextRetryAt) <= nowMs) {
        eligible.push(item);
      } else {
        skippedNotDue++;
      }
    }
  }

  const ordered = sortOutboxForDispatch(eligible);
  const existingEntities = await readAllEntities(partition.dbName);
  const entityMap = new Map<string, PersistedEntityRecord>(
    existingEntities.map((e) => [`${e.tableName}:${e.entityId}`, e]),
  );

  for (const item of ordered) {
    const attemptTime = new Date().toISOString();
    const inFlight: OutboxMutationRecord = {
      ...item,
      status: "IN_FLIGHT",
      lastAttemptAt: attemptTime,
      updatedAt: attemptTime,
    };
    await putOutboxMutation(partition.dbName, inFlight);

    const safePayload =
      item.operation === "UPSERT"
        ? filterRpcPayload(
            item.tableName,
            item.rpcPayload,
            item.baseServerRevision > 0 ? "UPDATE" : "INSERT",
          )
        : {};

    const { data, error } = await supabase.rpc("apply_entity_mutation", {
      p_operation_id: item.operationId,
      p_table_name: item.tableName,
      p_entity_id: item.entityId,
      p_expected_server_revision: item.baseServerRevision,
      p_operation: item.operation,
      p_payload: safePayload,
    });

    if (error) {
      const code = error.code ?? "";
      const isFatal = FATAL_SQLSTATES.has(code);
      const nextRetryCount = item.retryCount + 1;
      const updatedRecord: OutboxMutationRecord = {
        ...inFlight,
        status: isFatal ? "FAILED_FATAL" : "RETRYABLE_BACKOFF",
        retryCount: nextRetryCount,
        nextRetryAt: isFatal
          ? undefined
          : computeNextBackoffIso(nextRetryCount),
        lastErrorCode: code || "RPC_ERROR",
        lastErrorMessage: error.message,
        updatedAt: new Date().toISOString(),
      };
      await putOutboxMutation(partition.dbName, updatedRecord);
      if (isFatal) fatal++;
      else retrying++;
      continue;
    }

    const res = data as ApplyEntityMutationRpcResult;

    if (res.status === "SUCCESS" || res.status === "DUPLICATE") {
      const effective =
        res.status === "DUPLICATE" && res.result ? res.result : res;
      const returnedEntity = effective.entity;

      if (item.operation === "DELETE") {
        await deleteEntity(partition.dbName, item.tableName, item.entityId);
        entityMap.delete(`${item.tableName}:${item.entityId}`);
      } else if (returnedEntity) {
        const rev = Number(returnedEntity["server_revision"]) || 1;
        const prev = entityMap.get(`${item.tableName}:${item.entityId}`);
        const updatedEntity: PersistedEntityRecord = {
          tableName: item.tableName,
          entityId: item.entityId,
          legacyId: prev?.legacyId ?? item.entityId,
          serverRevision: rev,
          baseServerData: returnedEntity,
          sqlPayload: filterRpcPayload(
            item.tableName,
            returnedEntity,
            "INSERT",
          ),
          updatedAt: new Date().toISOString(),
        };
        await putEntity(partition.dbName, updatedEntity);
        entityMap.set(`${item.tableName}:${item.entityId}`, updatedEntity);
      }

      await deleteOutboxMutation(partition.dbName, item.operationId);
      converged++;
      continue;
    }

    if (res.status === "CONFLICT") {
      const isDeletedOnServer =
        res.reason === "DELETED_ON_SERVER" ||
        (item.operation === "UPSERT" &&
          (res.current_server_revision === null ||
            res.current_server_revision === undefined) &&
          (res.server_data === null || res.server_data === undefined));
      const conflictKind =
        item.operation === "DELETE"
          ? "DELETE_VS_UPDATE"
          : isDeletedOnServer
            ? "UPDATE_VS_DELETED"
            : item.baseServerRevision === 0
              ? "CREATE_VS_EXISTING"
              : "SERVER_REVISION_MISMATCH";

      const conflictRecord: OutboxMutationRecord = {
        ...inFlight,
        status: "CONFLICT_MANUAL",
        conflictContext: {
          detectedAt: new Date().toISOString(),
          kind: conflictKind,
          currentServerRevision:
            typeof res.current_server_revision === "number"
              ? res.current_server_revision
              : null,
          expectedServerRevision: item.baseServerRevision,
          serverData: res.server_data ?? null,
          message: res.message ?? "Server revision conflict detected.",
        },
        updatedAt: new Date().toISOString(),
      };
      await putOutboxMutation(partition.dbName, conflictRecord);
      conflicts++;
    }
  }

  return { converged, conflicts, retrying, fatal, skippedNotDue };
}

/**
 * Explicitly resolves a surfaced OCC conflict — either adopting the server's
 * authoritative row or re-queuing the local intent against the latest revision.
 */
export async function resolveOutboxConflict(
  supabase: SupabaseClient,
  user: AuthUserIdentity,
  partition: PartitionDescriptor,
  operationId: string,
  resolution: "keep_server" | "keep_local",
): Promise<{
  ok: boolean;
  error?: string | undefined;
  deletedLocally?:
    | { tableName: V01CloudSyncedTable; entityId: string; legacyId: string }
    | undefined;
}> {
  const outbox = await readOutboxMutations(partition.dbName);
  const item = outbox.find((m) => m.operationId === operationId);
  if (!item || item.status !== "CONFLICT_MANUAL" || !item.conflictContext) {
    return { ok: false, error: "Conflict record not found." };
  }

  const serverRev = item.conflictContext.currentServerRevision;
  const serverData = item.conflictContext.serverData;
  const isDeletedOnServer = item.conflictContext.kind === "UPDATE_VS_DELETED";
  const existing = await readAllEntities(partition.dbName, item.tableName);
  const prev = existing.find((e) => e.entityId === item.entityId);

  if (resolution === "keep_server") {
    if (isDeletedOnServer) {
      await deleteEntity(partition.dbName, item.tableName, item.entityId);
      await deleteOutboxMutation(partition.dbName, operationId);
      return {
        ok: true,
        deletedLocally: {
          tableName: item.tableName,
          entityId: item.entityId,
          legacyId: prev?.legacyId ?? item.entityId,
        },
      };
    }

    if (serverData && serverRev !== null) {
      await putEntity(partition.dbName, {
        tableName: item.tableName,
        entityId: item.entityId,
        legacyId: prev?.legacyId ?? item.entityId,
        serverRevision: serverRev,
        baseServerData: serverData,
        sqlPayload: filterRpcPayload(item.tableName, serverData, "INSERT"),
        updatedAt: new Date().toISOString(),
      });
    }
    await deleteOutboxMutation(partition.dbName, operationId);
    return { ok: true };
  }

  // resolution === "keep_local": recreate cleanly if deleted on server, else re-enqueue against serverRev
  if (isDeletedOnServer) {
    const insertSource =
      prev?.sqlPayload && Object.keys(prev.sqlPayload).length > 0
        ? prev.sqlPayload
        : item.rpcPayload;
    const recreatePayload = filterRpcPayload(
      item.tableName,
      insertSource,
      "INSERT",
    );
    const now = new Date().toISOString();
    const recreateOp: OutboxMutationRecord = {
      operationId: generateUuidV4(),
      partitionKey: item.partitionKey,
      tableName: item.tableName,
      entityId: item.entityId,
      operation: "UPSERT",
      intent: "CREATE",
      baseServerRevision: 0,
      baseServerData: null,
      rpcPayload: recreatePayload,
      status: "PENDING",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await deleteOutboxMutation(partition.dbName, operationId);
    await putOutboxMutation(partition.dbName, recreateOp);
    await flushPartitionOutbox(supabase, user, partition);
    return { ok: true };
  }

  if (serverRev === null) {
    return {
      ok: false,
      error: "Cannot overwrite: current server revision is unknown.",
    };
  }

  const nextPayload =
    item.operation === "UPSERT"
      ? filterRpcPayload(item.tableName, item.rpcPayload, "UPDATE")
      : {};

  if (item.operation === "UPSERT" && Object.keys(nextPayload).length === 0) {
    // Only immutable/system fields were present; hydrate server state and converge cleanly
    if (serverData) {
      await putEntity(partition.dbName, {
        tableName: item.tableName,
        entityId: item.entityId,
        legacyId: prev?.legacyId ?? item.entityId,
        serverRevision: serverRev,
        baseServerData: serverData,
        sqlPayload: filterRpcPayload(item.tableName, serverData, "INSERT"),
        updatedAt: new Date().toISOString(),
      });
    }
    await deleteOutboxMutation(partition.dbName, operationId);
    return { ok: true };
  }

  const now = new Date().toISOString();
  const replacement: OutboxMutationRecord = {
    operationId: generateUuidV4(),
    partitionKey: item.partitionKey,
    tableName: item.tableName,
    entityId: item.entityId,
    operation: item.operation,
    intent: item.operation === "DELETE" ? "DELETE" : "UPDATE",
    baseServerRevision: serverRev,
    baseServerData: serverData,
    rpcPayload: nextPayload,
    status: "PENDING",
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  await deleteOutboxMutation(partition.dbName, operationId);
  await putOutboxMutation(partition.dbName, replacement);

  await flushPartitionOutbox(supabase, user, partition);
  return { ok: true };
}

/**
 * Pulls all V0.1 cloud-synced tables owned by `auth.uid()` (enforced by RLS),
 * updates local entity base-states, and merges cleanly onto local OSState
 * without discarding local-only P2/P3/draft records.
 */
export async function pullCloudStateIntoPartition(
  supabase: SupabaseClient,
  user: AuthUserIdentity,
  partition: PartitionDescriptor,
  currentLocalState: OSState,
): Promise<{
  osState: OSState;
  pulledRowsCount: number;
}> {
  if (partition.kind !== "authenticated" || partition.authUserId !== user.id) {
    throw new Error(
      "Refusing to pull: active partition does not match authenticated user.",
    );
  }

  const [
    profileRes,
    settingsRes,
    projectsRes,
    goalsRes,
    milestonesRes,
    docsRes,
    plansRes,
    tasksRes,
    knowledgeRes,
    dayRecordsRes,
    reviewsRes,
  ] = await Promise.all([
    supabase.from("core_profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase
      .from("core_user_settings")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.from("core_projects").select("*").eq("user_id", user.id),
    supabase.from("core_project_goals").select("*").eq("user_id", user.id),
    supabase.from("core_milestones").select("*").eq("user_id", user.id),
    supabase.from("core_project_documents").select("*").eq("user_id", user.id),
    supabase.from("core_daily_plans").select("*").eq("user_id", user.id),
    supabase.from("core_tasks").select("*").eq("user_id", user.id),
    supabase.from("core_knowledge_items").select("*").eq("user_id", user.id),
    supabase.from("core_day_records").select("*").eq("user_id", user.id),
    supabase.from("core_period_reviews").select("*").eq("user_id", user.id),
  ]);

  const errors = [
    profileRes.error,
    settingsRes.error,
    projectsRes.error,
    goalsRes.error,
    milestonesRes.error,
    docsRes.error,
    plansRes.error,
    tasksRes.error,
    knowledgeRes.error,
    dayRecordsRes.error,
    reviewsRes.error,
  ].filter(Boolean);

  if (errors.length > 0) {
    throw new Error(`Cloud pull failed: ${errors[0]!.message}`);
  }

  const [mappings, prevEntities, currentOutbox] = await Promise.all([
    readAllIdMappings(partition.dbName),
    readAllEntities(partition.dbName),
    readOutboxMutations(partition.dbName),
  ]);
  const uuidToLegacy = new Map<string, string>(
    mappings.map((m) => [m.canonicalUuid, m.legacyId]),
  );
  const outboxKeys = new Set(
    currentOutbox.map((m) => `${m.tableName}:${m.entityId}`),
  );

  // Build map of pulled entity IDs per table to detect remote deletions of previously-synced items
  const settingsArr = settingsRes.data
    ? [settingsRes.data as Record<string, unknown>]
    : [];
  const projects = (projectsRes.data ?? []) as Record<string, unknown>[];
  const projectGoals = (goalsRes.data ?? []) as Record<string, unknown>[];
  const milestones = (milestonesRes.data ?? []) as Record<string, unknown>[];
  const projectDocuments = (docsRes.data ?? []) as Record<string, unknown>[];
  const dailyPlans = (plansRes.data ?? []) as Record<string, unknown>[];
  const tasks = (tasksRes.data ?? []) as Record<string, unknown>[];
  const knowledgeItems = (knowledgeRes.data ?? []) as Record<string, unknown>[];
  const dayRecords = (dayRecordsRes.data ?? []) as Record<string, unknown>[];
  const periodReviews = (reviewsRes.data ?? []) as Record<string, unknown>[];

  const pulledKeySet = new Set<string>();
  const addPulled = (
    t: V01CloudSyncedTable,
    rows: Record<string, unknown>[],
  ) => {
    for (const r of rows) pulledKeySet.add(`${t}:${String(r["id"])}`);
  };
  addPulled("core_user_settings", settingsArr);
  addPulled("core_projects", projects);
  addPulled("core_project_goals", projectGoals);
  addPulled("core_milestones", milestones);
  addPulled("core_project_documents", projectDocuments);
  addPulled("core_daily_plans", dailyPlans);
  addPulled("core_tasks", tasks);
  addPulled("core_knowledge_items", knowledgeItems);
  addPulled("core_day_records", dayRecords);
  addPulled("core_period_reviews", periodReviews);

  const remoteDeletions: Array<{
    tableName: V01CloudSyncedTable;
    entityId: string;
    legacyId: string;
  }> = [];
  for (const prev of prevEntities) {
    const key = `${prev.tableName}:${prev.entityId}`;
    if (
      prev.serverRevision > 0 &&
      !pulledKeySet.has(key) &&
      !outboxKeys.has(key)
    ) {
      remoteDeletions.push({
        tableName: prev.tableName,
        entityId: prev.entityId,
        legacyId: prev.legacyId,
      });
      await deleteEntity(partition.dbName, prev.tableName, prev.entityId);
    }
  }

  // Sync authoritative server revisions into local entities store
  const recordTableRows = async (
    tableName: V01CloudSyncedTable,
    rows: Record<string, unknown>[],
  ) => {
    const now = new Date().toISOString();
    for (const row of rows) {
      const entityId = String(row["id"]);
      await putEntity(partition.dbName, {
        tableName,
        entityId,
        legacyId: uuidToLegacy.get(entityId) ?? entityId,
        serverRevision: Number(row["server_revision"]) || 1,
        baseServerData: row,
        sqlPayload: filterRpcPayload(tableName, row, "INSERT"),
        updatedAt: now,
      });
    }
  };

  await Promise.all([
    recordTableRows("core_user_settings", settingsArr),
    recordTableRows("core_projects", projects),
    recordTableRows("core_project_goals", projectGoals),
    recordTableRows("core_milestones", milestones),
    recordTableRows("core_project_documents", projectDocuments),
    recordTableRows("core_daily_plans", dailyPlans),
    recordTableRows("core_tasks", tasks),
    recordTableRows("core_knowledge_items", knowledgeItems),
    recordTableRows("core_day_records", dayRecords),
    recordTableRows("core_period_reviews", periodReviews),
  ]);

  const bundle: CloudPullBundle = {
    settings: (settingsRes.data as Record<string, unknown> | null) ?? null,
    projects,
    projectGoals,
    milestones,
    projectDocuments,
    dailyPlans,
    tasks,
    knowledgeItems,
    dayRecords,
    periodReviews,
  };

  let merged = removeCloudDeletedEntitiesFromOSState(
    mergeCloudRowsIntoOSState(currentLocalState, bundle, uuidToLegacy),
    remoteDeletions,
  );

  // Overlay core_profiles fields if present
  if (profileRes.data) {
    const prof = profileRes.data as Record<string, unknown>;
    merged = {
      ...merged,
      userName:
        typeof prof["name"] === "string" && prof["name"].trim()
          ? prof["name"]
          : merged.userName,
      userAvatar:
        typeof prof["avatar_url"] === "string"
          ? prof["avatar_url"]
          : merged.userAvatar,
      prefs: {
        ...merged.prefs,
        timeZone:
          typeof prof["timezone"] === "string"
            ? prof["timezone"]
            : merged.prefs.timeZone,
      },
      foundation: {
        ...merged.foundation,
        northStar:
          typeof prof["north_star"] === "string" && prof["north_star"]
            ? prof["north_star"]
            : merged.foundation.northStar,
        mission:
          typeof prof["mission"] === "string" && prof["mission"]
            ? prof["mission"]
            : merged.foundation.mission,
        trajectory:
          typeof prof["trajectory"] === "string" && prof["trajectory"]
            ? prof["trajectory"]
            : merged.foundation.trajectory,
        phases:
          Array.isArray(prof["phases"]) && prof["phases"].length > 0
            ? (prof["phases"] as string[])
            : merged.foundation.phases,
      },
    };
  }

  await writeSnapshot(partition.dbName, "os_state", merged);

  const pulledRowsCount =
    settingsArr.length +
    projects.length +
    projectGoals.length +
    milestones.length +
    projectDocuments.length +
    dailyPlans.length +
    tasks.length +
    knowledgeItems.length +
    dayRecords.length +
    periodReviews.length;

  return { osState: merged, pulledRowsCount };
}
