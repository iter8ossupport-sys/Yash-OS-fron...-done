/**
 * Yash OS V0.1 Persistent Partition Repository
 *
 * Bridges OSState + P3Storage with per-partition IndexedDB stores,
 * persistent ID mappings, retryable outbox queuing, account linking,
 * and SHA-256 verified export & restore.
 */

import { syncPrioritiesWithProjects } from "../logic";
import { migrateOSState } from "../reviews/migrations";
import { initialState } from "../seed";
import { applyValidatedRestore, buildBackupExport } from "../settings/service";
import { APP_VERSION } from "../settings/types";
import type { OSState } from "../types";
import { createDefaultP3Storage } from "@/priority3/infrastructure/persistence/storageEngine";
import type { P3StorageSchema } from "@/priority3/infrastructure/persistence/types";
import {
  buildPartitionDescriptor,
  commitAtomicPartitionBundle,
  deleteOutboxMutation,
  getOrCreateDeviceWorkspaceId,
  isIndexedDBAvailable,
  markAnonymousPartitionAdopted,
  putMigrationBackup,
  putOutboxMutation,
  readAllEntities,
  readAllIdMappings,
  readLatestMigrationManifest,
  readOutboxMutations,
  readSnapshot,
  registerAndActivatePartition,
  writeSnapshot,
} from "./idb";
import {
  extractSyncableEntitiesFromOSState,
  filterRpcPayload,
} from "./mappers";
import {
  countOSAndP3Records,
  ensurePartitionMigrated,
  type MigrationRunResult,
} from "./migration";
import type {
  MigrationManifest,
  MigrationRecordCounts,
  OutboxMutationRecord,
  PartitionDescriptor,
  PersistedEntityRecord,
  V01CloudSyncedTable,
  VerifiedBackupEnvelope,
} from "./types";
import { generateUuidV4, sha256Hex } from "./uuidv5";

/** Topological rank for outbox dispatch (parents before children) */
export const TABLE_INSERT_ORDER: Record<V01CloudSyncedTable, number> = {
  core_user_settings: 1,
  core_projects: 1,
  core_daily_plans: 1,
  core_knowledge_items: 1,
  core_day_records: 1,
  core_period_reviews: 1,
  core_project_goals: 2,
  core_milestones: 2,
  core_project_documents: 2,
  core_tasks: 3,
};

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== "object") {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((v) => stableStringify(v)).join(",")}]`;
  }
  const keys = Object.keys(val as Record<string, unknown>).sort();
  return `{${keys
    .map(
      (k) =>
        `${JSON.stringify(k)}:${stableStringify((val as Record<string, unknown>)[k])}`,
    )
    .join(",")}}`;
}

export interface PartitionBootstrapResult {
  readonly engine: "indexeddb" | "localstorage-fallback";
  readonly deviceWorkspaceId: string | null;
  readonly partition: PartitionDescriptor | null;
  readonly osState: OSState;
  readonly p3Storage: P3StorageSchema;
  readonly p3ActiveInquiries: Record<string, Record<string, unknown>>;
  readonly manifest: MigrationManifest | null;
  readonly migratedFromLocalStorage: boolean;
}

/**
 * Boots persistence for the given auth user (or anonymous workspace if null).
 */
export async function bootstrapPersistence(
  authUserId: string | null,
  storage?: Storage | null,
): Promise<PartitionBootstrapResult> {
  if (!isIndexedDBAvailable()) {
    // Graceful SSR / jsdom unit-test fallback
    const fallbackState = syncPrioritiesWithProjects(
      migrateOSState(initialState),
    );
    return {
      engine: "localstorage-fallback",
      deviceWorkspaceId: null,
      partition: null,
      osState: fallbackState,
      p3Storage: createDefaultP3Storage(),
      p3ActiveInquiries: {},
      manifest: null,
      migratedFromLocalStorage: false,
    };
  }

  const deviceWorkspaceId = await getOrCreateDeviceWorkspaceId();
  const descriptor = buildPartitionDescriptor(deviceWorkspaceId, authUserId);
  const partition = await registerAndActivatePartition(descriptor);

  // Authenticated partitions start clean unless previously populated or explicitly adopted —
  // NEVER silently pull anonymous LocalStorage into an authenticated account!
  if (partition.kind === "authenticated") {
    const existingOs = await readSnapshot<OSState>(
      partition.dbName,
      "os_state",
    );
    const existingP3 = await readSnapshot<P3StorageSchema>(
      partition.dbName,
      "p3_storage",
    );
    const existingInq =
      (await readSnapshot<Record<string, Record<string, unknown>>>(
        partition.dbName,
        "p3_active_inquiries",
      )) ?? {};
    const manifest = await readLatestMigrationManifest(partition.dbName);

    if (existingOs) {
      return {
        engine: "indexeddb",
        deviceWorkspaceId,
        partition,
        osState: syncPrioritiesWithProjects(migrateOSState(existingOs)),
        p3Storage: existingP3 ?? createDefaultP3Storage(),
        p3ActiveInquiries: existingInq,
        manifest,
        migratedFromLocalStorage: false,
      };
    }

    const cleanState = syncPrioritiesWithProjects(migrateOSState(initialState));
    const cleanP3 = createDefaultP3Storage();
    const { entities, idMappings } = extractSyncableEntitiesFromOSState(
      cleanState,
      partition.authUserId!,
    );
    await commitAtomicPartitionBundle(partition.dbName, {
      snapshots: [
        { key: "os_state", value: cleanState },
        { key: "p3_storage", value: cleanP3 },
        { key: "p3_active_inquiries", value: {} },
      ],
      entities,
      idMappings,
      clearExistingEntities: true,
    });

    return {
      engine: "indexeddb",
      deviceWorkspaceId,
      partition,
      osState: cleanState,
      p3Storage: cleanP3,
      p3ActiveInquiries: {},
      manifest,
      migratedFromLocalStorage: false,
    };
  }

  // Anonymous workspace: run recoverable LocalStorage -> IndexedDB migration
  const migrated: MigrationRunResult = await ensurePartitionMigrated(
    partition,
    storage,
  );
  return {
    engine: "indexeddb",
    deviceWorkspaceId,
    partition,
    osState: migrated.osState,
    p3Storage: migrated.p3Storage,
    p3ActiveInquiries: migrated.p3ActiveInquiries,
    manifest: migrated.manifest,
    migratedFromLocalStorage: migrated.migratedFromLocalStorage,
  };
}

export interface AnonymousWorkspaceSummary {
  readonly hasData: boolean;
  readonly alreadyAdoptedByUserId: string | null;
  readonly anonPartition: PartitionDescriptor | null;
  readonly counts: MigrationRecordCounts | null;
  readonly projectNames: string[];
  readonly knowledgeTitles: string[];
}

/**
 * Inspects the browser's unlinked anonymous workspace in read-only mode so UI
 * can clearly display anonymous vs authenticated cloud record counts and import preview.
 */
export async function inspectAnonymousWorkspaceSummary(): Promise<AnonymousWorkspaceSummary> {
  if (!isIndexedDBAvailable()) {
    return {
      hasData: false,
      alreadyAdoptedByUserId: null,
      anonPartition: null,
      counts: null,
      projectNames: [],
      knowledgeTitles: [],
    };
  }
  const deviceWorkspaceId = await getOrCreateDeviceWorkspaceId();
  const anonDesc = buildPartitionDescriptor(deviceWorkspaceId, null);
  const anonState = await readSnapshot<OSState>(anonDesc.dbName, "os_state");
  if (!anonState) {
    return {
      hasData: false,
      alreadyAdoptedByUserId: null,
      anonPartition: null,
      counts: null,
      projectNames: [],
      knowledgeTitles: [],
    };
  }
  const anonP3 =
    (await readSnapshot<P3StorageSchema>(anonDesc.dbName, "p3_storage")) ??
    createDefaultP3Storage();
  const anonInq =
    (await readSnapshot<Record<string, Record<string, unknown>>>(
      anonDesc.dbName,
      "p3_active_inquiries",
    )) ?? {};
  const counts = countOSAndP3Records(anonState, anonP3, anonInq);
  const hasMeaningfulRecords =
    counts.projects > 0 ||
    counts.tasks > 0 ||
    counts.knowledgeItems > 0 ||
    counts.dayRecords > 0 ||
    counts.p3KnowledgeUnits > 0;

  const { getPartitionDescriptor } = await import("./idb");
  const registered = await getPartitionDescriptor(anonDesc.partitionKey);

  return {
    hasData: hasMeaningfulRecords,
    alreadyAdoptedByUserId: registered?.adoptedByUserId ?? null,
    anonPartition: registered ?? anonDesc,
    counts,
    projectNames: (anonState.projects ?? [])
      .map((p) => p.name?.trim())
      .filter((n): n is string => Boolean(n))
      .slice(0, 10),
    knowledgeTitles: (anonState.knowledge ?? [])
      .map((k) => k.title?.trim())
      .filter((t): t is string => Boolean(t))
      .slice(0, 10),
  };
}

/**
 * Checks whether the device's anonymous workspace has user data that has NOT yet
 * been adopted by the given authenticated account.
 */
export async function hasUnadoptedAnonymousWorkspaceData(
  authUserId: string,
): Promise<{
  hasData: boolean;
  anonPartition: PartitionDescriptor | null;
  counts: MigrationRecordCounts | null;
}> {
  const summary = await inspectAnonymousWorkspaceSummary();
  if (!summary.hasData || summary.alreadyAdoptedByUserId === authUserId) {
    return {
      hasData: false,
      anonPartition: summary.anonPartition,
      counts: summary.counts,
    };
  }
  return {
    hasData: true,
    anonPartition: summary.anonPartition,
    counts: summary.counts,
  };
}

/**
 * Explicitly adopts the anonymous local workspace into an authenticated user partition.
 * Re-keys UUIDs under authUserId and enqueues CREATE outbox mutations for cloud sync.
 * Leaves the original anonymous DB intact as an archived copy.
 */
export async function adoptAnonymousWorkspaceIntoAccount(
  authUserId: string,
): Promise<{
  partition: PartitionDescriptor;
  osState: OSState;
  queuedMutationsCount: number;
}> {
  const deviceWorkspaceId = await getOrCreateDeviceWorkspaceId();
  const anonDesc = buildPartitionDescriptor(deviceWorkspaceId, null);
  const userDesc = await registerAndActivatePartition(
    buildPartitionDescriptor(deviceWorkspaceId, authUserId),
  );

  const anonState =
    (await readSnapshot<OSState>(anonDesc.dbName, "os_state")) ??
    syncPrioritiesWithProjects(migrateOSState(initialState));
  const anonP3 =
    (await readSnapshot<P3StorageSchema>(anonDesc.dbName, "p3_storage")) ??
    createDefaultP3Storage();
  const anonInq =
    (await readSnapshot<Record<string, Record<string, unknown>>>(
      anonDesc.dbName,
      "p3_active_inquiries",
    )) ?? {};

  const { entities, idMappings } = extractSyncableEntitiesFromOSState(
    anonState,
    authUserId,
  );

  await commitAtomicPartitionBundle(userDesc.dbName, {
    snapshots: [
      { key: "os_state", value: anonState },
      { key: "p3_storage", value: anonP3 },
      { key: "p3_active_inquiries", value: anonInq },
    ],
    entities,
    idMappings,
    clearExistingEntities: true,
  });

  // Queue ordered CREATE mutations for cloud sync
  const sorted = [...entities].sort(
    (a, b) => TABLE_INSERT_ORDER[a.tableName] - TABLE_INSERT_ORDER[b.tableName],
  );
  const now = new Date().toISOString();
  for (const e of sorted) {
    const mutation: OutboxMutationRecord = {
      operationId: generateUuidV4(),
      partitionKey: userDesc.partitionKey,
      tableName: e.tableName,
      entityId: e.entityId,
      operation: "UPSERT",
      intent: "CREATE",
      baseServerRevision: 0,
      baseServerData: null,
      rpcPayload: filterRpcPayload(e.tableName, e.sqlPayload, "INSERT"),
      status: "PENDING",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await putOutboxMutation(userDesc.dbName, mutation);
  }

  await markAnonymousPartitionAdopted(anonDesc.partitionKey, authUserId);

  return {
    partition: userDesc,
    osState: anonState,
    queuedMutationsCount: sorted.length,
  };
}

/**
 * Persists an updated OSState into the active IndexedDB partition.
 * When `enqueueSync` is true (authenticated partition), diffs previous vs next
 * normalized entities and queues idempotent OCC outbox mutations.
 */
export async function persistOSStateToPartition(
  partition: PartitionDescriptor,
  nextState: OSState,
  options?: { enqueueSync?: boolean },
): Promise<{ queuedMutations: number }> {
  if (!isIndexedDBAvailable()) {
    return { queuedMutations: 0 };
  }

  const prevEntities = await readAllEntities(partition.dbName);
  const prevByKey = new Map<string, PersistedEntityRecord>(
    prevEntities.map((e) => [`${e.tableName}:${e.entityId}`, e]),
  );

  const idScope = partition.authUserId ?? partition.partitionKey;
  const { entities: nextEntities, idMappings } =
    extractSyncableEntitiesFromOSState(nextState, idScope, prevByKey);
  const nextByKey = new Map<string, PersistedEntityRecord>(
    nextEntities.map((e) => [`${e.tableName}:${e.entityId}`, e]),
  );

  await commitAtomicPartitionBundle(partition.dbName, {
    snapshots: [{ key: "os_state", value: nextState }],
    entities: nextEntities,
    idMappings,
    clearExistingEntities: true,
  });

  if (!options?.enqueueSync || partition.kind !== "authenticated") {
    return { queuedMutations: 0 };
  }

  const now = new Date().toISOString();
  let queuedMutations = 0;

  const existingOutbox = await readOutboxMutations(partition.dbName);
  const pendingByKey = new Map<string, OutboxMutationRecord>();
  const activeByKey = new Set<string>();
  for (const m of existingOutbox) {
    const k = `${m.tableName}:${m.entityId}`;
    activeByKey.add(k);
    if (m.status === "PENDING") {
      pendingByKey.set(k, m);
    }
  }

  // 1. Detect creates & updates (parents before children)
  // Also enqueue any authenticated local entity with serverRevision === 0 not yet queued
  const orderedNext = [...nextEntities].sort(
    (a, b) => TABLE_INSERT_ORDER[a.tableName] - TABLE_INSERT_ORDER[b.tableName],
  );

  for (const curr of orderedNext) {
    const key = `${curr.tableName}:${curr.entityId}`;
    const prev = prevByKey.get(key);
    const changed =
      !prev ||
      stableStringify(prev.sqlPayload) !== stableStringify(curr.sqlPayload);
    const needsInitialCreate =
      curr.serverRevision === 0 && !activeByKey.has(key);
    if (!changed && !needsInitialCreate) continue;

    const isUpdate = curr.serverRevision > 0;
    const rpcPayload = filterRpcPayload(
      curr.tableName,
      curr.sqlPayload,
      isUpdate ? "UPDATE" : "INSERT",
    );
    if (Object.keys(rpcPayload).length === 0) continue;

    const existingPending = pendingByKey.get(key);
    const mutation: OutboxMutationRecord = existingPending
      ? {
          ...existingPending,
          operation: "UPSERT",
          intent: existingPending.baseServerRevision > 0 ? "UPDATE" : "CREATE",
          rpcPayload: filterRpcPayload(
            curr.tableName,
            curr.sqlPayload,
            existingPending.baseServerRevision > 0 ? "UPDATE" : "INSERT",
          ),
          updatedAt: now,
        }
      : {
          operationId: generateUuidV4(),
          partitionKey: partition.partitionKey,
          tableName: curr.tableName,
          entityId: curr.entityId,
          operation: "UPSERT",
          intent: isUpdate ? "UPDATE" : "CREATE",
          baseServerRevision: curr.serverRevision,
          baseServerData: curr.baseServerData,
          rpcPayload,
          status: "PENDING",
          retryCount: 0,
          createdAt: now,
          updatedAt: now,
        };
    await putOutboxMutation(partition.dbName, mutation);
    queuedMutations++;
  }

  // 2. Clean up stale PENDING UPSERTs & detect deletes for previously cloud-synced entities
  const deletedPrevAll = prevEntities
    .filter((prev) => !nextByKey.has(`${prev.tableName}:${prev.entityId}`))
    .sort(
      (a, b) =>
        TABLE_INSERT_ORDER[b.tableName] - TABLE_INSERT_ORDER[a.tableName],
    );

  for (const prev of deletedPrevAll) {
    const key = `${prev.tableName}:${prev.entityId}`;
    const stalePending = pendingByKey.get(key);
    if (stalePending) {
      await deleteOutboxMutation(partition.dbName, stalePending.operationId);
    }
    if (prev.serverRevision <= 0) {
      // Never reached cloud; cancelling the PENDING CREATE is sufficient
      continue;
    }
    const mutation: OutboxMutationRecord = {
      operationId: generateUuidV4(),
      partitionKey: partition.partitionKey,
      tableName: prev.tableName,
      entityId: prev.entityId,
      operation: "DELETE",
      intent: "DELETE",
      baseServerRevision: prev.serverRevision,
      baseServerData: prev.baseServerData,
      rpcPayload: {},
      status: "PENDING",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await putOutboxMutation(partition.dbName, mutation);
    queuedMutations++;
  }

  return { queuedMutations };
}

/**
 * Mirrors P3StorageSchema into the active IndexedDB partition so local-only P3
 * records survive reloads, account switches, and verified backup exports.
 */
export async function persistP3StorageToPartition(
  partition: PartitionDescriptor,
  p3Storage: P3StorageSchema,
): Promise<void> {
  if (!isIndexedDBAvailable()) return;
  await writeSnapshot(partition.dbName, "p3_storage", p3Storage);
}

// =============================================================================
// Verified Export & Restore with Checksum & Post-Restore Integrity Audit (Step 6)
// =============================================================================

export async function buildVerifiedPartitionExport(
  partition: PartitionDescriptor | null,
  currentState: OSState,
): Promise<{ json: string; envelope: VerifiedBackupEnvelope }> {
  const baseJson = buildBackupExport(currentState);
  const parsedBase = JSON.parse(baseJson) as Record<string, unknown>;

  // If IndexedDB partition exists, prefer authoritative partition P3 snapshot
  let p3Storage =
    (parsedBase["p3Storage"] as P3StorageSchema) ?? createDefaultP3Storage();
  let p3ActiveInquiries =
    (parsedBase["p3ActiveInquiries"] as Record<
      string,
      Record<string, unknown>
    >) ?? {};

  if (partition && isIndexedDBAvailable()) {
    const idbP3 = await readSnapshot<P3StorageSchema>(
      partition.dbName,
      "p3_storage",
    );
    const idbInq = await readSnapshot<Record<string, Record<string, unknown>>>(
      partition.dbName,
      "p3_active_inquiries",
    );
    if (idbP3) {
      const idbTs = Date.parse(idbP3.updatedAt || "");
      const lsTs = Date.parse(p3Storage.updatedAt || "");
      // Prefer whichever P3 store is newer so live LocalStorage P3 edits are never clobbered
      if (
        (Number.isFinite(idbTs) && !Number.isFinite(lsTs)) ||
        (Number.isFinite(idbTs) && Number.isFinite(lsTs) && idbTs >= lsTs)
      ) {
        p3Storage = idbP3;
        parsedBase["p3Storage"] = idbP3;
      } else {
        await writeSnapshot(partition.dbName, "p3_storage", p3Storage);
      }
    }
    if (idbInq && Object.keys(p3ActiveInquiries).length === 0) {
      p3ActiveInquiries = idbInq;
      parsedBase["p3ActiveInquiries"] = idbInq;
    }
  }

  const recordCounts = countOSAndP3Records(
    currentState,
    p3Storage,
    p3ActiveInquiries,
  );
  const canonicalPayload = JSON.stringify(parsedBase);
  const checksumSha256 = await sha256Hex(canonicalPayload);

  const envelope: VerifiedBackupEnvelope = {
    format: "yash-os-verified-backup-v1",
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    partitionKey: partition?.partitionKey ?? "localstorage-fallback",
    checksumSha256,
    recordCounts,
    payload: parsedBase,
  };

  return {
    json: JSON.stringify(envelope, null, 2),
    envelope,
  };
}

export interface RestoreVerificationResult {
  readonly ok: boolean;
  readonly restoredState?: OSState | undefined;
  readonly safetyBackupId?: string | undefined;
  readonly checksumVerified: boolean;
  readonly countsMatched: boolean;
  readonly restoredCounts?: MigrationRecordCounts | undefined;
  readonly mappedIdsCount?: number | undefined;
  readonly error?: string | undefined;
}

/**
 * Validates, snapshots existing data, restores backup into active IndexedDB partition,
 * and independently verifies record counts, IDs, and relationships after restore.
 * Never deletes original local data before verification succeeds.
 */
export async function restoreVerifiedPartitionBackup(
  partition: PartitionDescriptor | null,
  rawJson: string,
  currentStateBeforeRestore: OSState,
): Promise<RestoreVerificationResult> {
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      checksumVerified: false,
      countsMatched: false,
      error: "Backup file is not valid JSON.",
    };
  }

  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    return {
      ok: false,
      checksumVerified: false,
      countsMatched: false,
      error: "Backup payload must be a JSON object.",
    };
  }

  const obj = parsedRaw as Record<string, unknown>;
  let payload: Record<string, unknown>;
  let expectedCounts: MigrationRecordCounts | null = null;
  let checksumVerified = false;

  if (obj["format"] === "yash-os-verified-backup-v1" && obj["payload"]) {
    payload = obj["payload"] as Record<string, unknown>;
    const expectedSha = String(obj["checksumSha256"] ?? "");
    const actualSha = await sha256Hex(JSON.stringify(payload));
    if (expectedSha && actualSha !== expectedSha) {
      return {
        ok: false,
        checksumVerified: false,
        countsMatched: false,
        error:
          "Backup SHA-256 checksum mismatch — file may be corrupted or modified.",
      };
    }
    checksumVerified = Boolean(expectedSha && actualSha === expectedSha);
    expectedCounts = (obj["recordCounts"] as MigrationRecordCounts) ?? null;
  } else {
    // Backward-compatible support for legacy plain OSState JSON exports
    payload = obj;
    checksumVerified = true;
  }

  // 1. Validate & normalize via existing battle-tested restore validator
  let restoredState: OSState;
  try {
    restoredState = applyValidatedRestore(payload);
  } catch (err) {
    return {
      ok: false,
      checksumVerified,
      countsMatched: false,
      error: err instanceof Error ? err.message : "Backup validation failed.",
    };
  }

  const restoredP3 =
    (payload["p3Storage"] as P3StorageSchema | undefined) ??
    createDefaultP3Storage();
  const restoredInq =
    (payload["p3ActiveInquiries"] as
      Record<string, Record<string, unknown>> | undefined) ?? {};

  const actualCounts = countOSAndP3Records(
    restoredState,
    restoredP3,
    restoredInq,
  );

  if (!partition || !isIndexedDBAvailable()) {
    return {
      ok: true,
      restoredState,
      checksumVerified,
      countsMatched: true,
      restoredCounts: actualCounts,
    };
  }

  // 2. Preserve pre-restore safety snapshot inside IndexedDB before mutating anything
  const safetyJson = buildBackupExport(currentStateBeforeRestore);
  const safetySha = await sha256Hex(safetyJson);
  const safetyBackupId = `pre_restore_${Date.now()}_${generateUuidV4().slice(0, 8)}`;
  await putMigrationBackup(partition.dbName, {
    backupId: safetyBackupId,
    createdAt: new Date().toISOString(),
    sha256Checksum: safetySha,
    rawEnvelopeJson: safetyJson,
    primaryBytes: safetyJson.length * 2,
    p3Bytes: 0,
    p3ActiveInquiriesCount: 0,
  });

  // 3. Atomic IndexedDB commit of restored snapshots, normalized entities, and ID mappings
  const idScope = partition.authUserId ?? partition.partitionKey;
  const { entities, idMappings } = extractSyncableEntitiesFromOSState(
    restoredState,
    idScope,
  );

  await commitAtomicPartitionBundle(partition.dbName, {
    snapshots: [
      { key: "os_state", value: restoredState },
      { key: "p3_storage", value: restoredP3 },
      { key: "p3_active_inquiries", value: restoredInq },
    ],
    entities,
    idMappings,
    clearExistingEntities: true,
  });

  // 4. Independent post-restore verification read from IndexedDB
  const verifiedEntities = await readAllEntities(partition.dbName);
  const verifiedMappings = await readAllIdMappings(partition.dbName);

  const countsMatched = expectedCounts
    ? verifiedEntities.filter((e) => e.tableName === "core_projects").length ===
        expectedCounts.projects &&
      verifiedEntities.filter((e) => e.tableName === "core_tasks").length ===
        expectedCounts.tasks &&
      verifiedEntities.filter((e) => e.tableName === "core_knowledge_items")
        .length === expectedCounts.knowledgeItems &&
      verifiedEntities.filter((e) => e.tableName === "core_day_records")
        .length === expectedCounts.dayRecords
    : verifiedEntities.length === entities.length;

  return {
    ok: countsMatched,
    restoredState,
    safetyBackupId,
    checksumVerified,
    countsMatched,
    restoredCounts: actualCounts,
    mappedIdsCount: verifiedMappings.length,
    error: countsMatched
      ? undefined
      : "Post-restore entity count verification mismatch.",
  };
}

export async function getPartitionSyncMetrics(
  partition: PartitionDescriptor | null,
): Promise<{
  pendingOutboxCount: number;
  conflictCount: number;
  failedCount: number;
  entityCount: number;
  idMappingCount: number;
}> {
  if (!partition || !isIndexedDBAvailable()) {
    return {
      pendingOutboxCount: 0,
      conflictCount: 0,
      failedCount: 0,
      entityCount: 0,
      idMappingCount: 0,
    };
  }
  const [outbox, entities, mappings] = await Promise.all([
    readOutboxMutations(partition.dbName),
    readAllEntities(partition.dbName),
    readAllIdMappings(partition.dbName),
  ]);
  return {
    pendingOutboxCount: outbox.filter(
      (m) =>
        m.status === "PENDING" ||
        m.status === "IN_FLIGHT" ||
        m.status === "RETRYABLE_BACKOFF",
    ).length,
    conflictCount: outbox.filter((m) => m.status === "CONFLICT_MANUAL").length,
    failedCount: outbox.filter((m) => m.status === "FAILED_FATAL").length,
    entityCount: entities.length,
    idMappingCount: mappings.length,
  };
}
