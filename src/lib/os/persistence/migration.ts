/**
 * Recoverable LocalStorage -> IndexedDB Migration Engine (V0.1)
 *
 * Guarantees:
 * - Never claims cross-storage atomicity between LocalStorage and IndexedDB.
 * - Captures verbatim raw LocalStorage keys ('yash-os-v1', 'yash-os-p3-v1',
 *   and all 'yash-os-p3-active-inquiry-*') BEFORE any normalization.
 * - Persists SHA-256 verified backup into IndexedDB 'migration_backups'.
 * - Commits snapshots, normalized entities, id_mappings, and manifest inside
 *   ONE single atomic IndexedDB transaction.
 * - Verifies counts, FK integrity, and backup SHA-256 in a fresh read-only tx.
 * - Preserves original LocalStorage keys untouched as cold fallback.
 */

import { syncPrioritiesWithProjects } from "../logic";
import { CURRENT_SCHEMA_VERSION, migrateOSState } from "../reviews/migrations";
import { initialState } from "../seed";
import {
  APP_VERSION,
  P3_ACTIVE_INQUIRY_PREFIX,
  P3_STORAGE_KEY,
  PRIMARY_STORAGE_KEY,
} from "../settings/types";
import type { OSState } from "../types";
import { createDefaultP3Storage } from "@/priority3/infrastructure/persistence/storageEngine";
import {
  P3_SCHEMA_VERSION,
  type P3StorageSchema,
} from "@/priority3/infrastructure/persistence/types";
import {
  commitAtomicPartitionBundle,
  putMigrationBackup,
  putMigrationManifest,
  readAllEntities,
  readAllIdMappings,
  readLatestMigrationManifest,
  readMigrationBackup,
  readSnapshot,
} from "./idb";
import { extractSyncableEntitiesFromOSState } from "./mappers";
import type {
  MigrationBackupRecord,
  MigrationManifest,
  MigrationRecordCounts,
  MigrationStage,
  PartitionDescriptor,
  PersistedEntityRecord,
} from "./types";
import { generateUuidV4, sha256Hex } from "./uuidv5";

export const MIGRATION_VERSION = 1;
export const ID_MAPPING_VERSION = 1;
export const LS_MIGRATION_FLAG_KEY = "yash-os-idb-migration-v1-state";

export function countOSAndP3Records(
  state: OSState,
  p3: P3StorageSchema,
  p3ActiveInquiries: Record<string, Record<string, unknown>>,
): MigrationRecordCounts {
  let projectGoals = 0;
  let milestones = 0;
  let projectDocuments = 0;

  for (const p of state.projects ?? []) {
    const goals =
      p.goals && p.goals.length > 0 ? p.goals : (p.goalsHistory ?? []);
    projectGoals += goals.length;
    milestones += (p.milestones ?? []).filter((m) =>
      Boolean(m.title?.trim()),
    ).length;
    projectDocuments += (p.docs ?? []).filter((d) =>
      Boolean(d.title?.trim()),
    ).length;
  }

  const dailyPlans = state.plan?.context?.date ? 1 : 0;
  const tasks =
    dailyPlans > 0
      ? (state.plan?.tasks ?? []).filter((t) => Boolean(t.title?.trim())).length
      : 0;
  const periodReviews = (state.periodReviews ?? []).filter(
    (r) =>
      r.type === "weekly" || r.type === "monthly" || r.type === "quarterly",
  ).length;

  return {
    projects: (state.projects ?? []).filter((p) => Boolean(p.name?.trim()))
      .length,
    projectGoals,
    milestones,
    projectDocuments,
    dailyPlans,
    tasks,
    knowledgeItems: (state.knowledge ?? []).filter((k) =>
      Boolean(k.title?.trim()),
    ).length,
    dayRecords: (state.history ?? []).filter((h) => Boolean(h.date)).length,
    periodReviews,
    p3KnowledgeUnits: Array.isArray(p3.knowledgeUnits)
      ? p3.knowledgeUnits.length
      : 0,
    p3ActiveInquiries: Object.keys(p3ActiveInquiries).length,
  };
}

function readRawLocalStorageSources(storage?: Storage | null): {
  primaryRaw: string | null;
  p3Raw: string | null;
  p3ActiveInquiriesRaw: Record<string, string>;
} {
  const s =
    storage ??
    (typeof window !== "undefined" && window.localStorage
      ? window.localStorage
      : null);
  if (!s) {
    return { primaryRaw: null, p3Raw: null, p3ActiveInquiriesRaw: {} };
  }
  const primaryRaw = s.getItem(PRIMARY_STORAGE_KEY);
  const p3Raw = s.getItem(P3_STORAGE_KEY);
  const p3ActiveInquiriesRaw: Record<string, string> = {};
  for (let i = 0; i < s.length; i++) {
    const key = s.key(i);
    if (key && key.startsWith(P3_ACTIVE_INQUIRY_PREFIX)) {
      const val = s.getItem(key);
      if (val !== null) {
        p3ActiveInquiriesRaw[key] = val;
      }
    }
  }
  return { primaryRaw, p3Raw, p3ActiveInquiriesRaw };
}

function parseSources(raw: {
  primaryRaw: string | null;
  p3Raw: string | null;
  p3ActiveInquiriesRaw: Record<string, string>;
}): {
  osState: OSState;
  p3Storage: P3StorageSchema;
  p3ActiveInquiries: Record<string, Record<string, unknown>>;
  primarySchemaVersion: number;
  p3SchemaVersion: number;
} {
  let primarySchemaVersion = CURRENT_SCHEMA_VERSION;
  let osState: OSState;

  if (raw.primaryRaw) {
    const parsed = JSON.parse(raw.primaryRaw) as Record<string, unknown>;
    if (typeof parsed["schemaVersion"] === "number") {
      primarySchemaVersion = parsed["schemaVersion"];
    }
    osState = syncPrioritiesWithProjects(migrateOSState(parsed));
  } else {
    osState = syncPrioritiesWithProjects(migrateOSState(initialState));
  }

  let p3Storage: P3StorageSchema = createDefaultP3Storage();
  let p3SchemaVersion = P3_SCHEMA_VERSION;
  if (raw.p3Raw) {
    try {
      const parsedP3 = JSON.parse(raw.p3Raw) as Partial<P3StorageSchema>;
      if (
        parsedP3 &&
        typeof parsedP3 === "object" &&
        !Array.isArray(parsedP3)
      ) {
        if (typeof parsedP3.schemaVersion === "number") {
          p3SchemaVersion = parsedP3.schemaVersion;
        }
        p3Storage = { ...p3Storage, ...parsedP3 };
      }
    } catch {
      // Keep default P3 storage if malformed
    }
  }

  const p3ActiveInquiries: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(raw.p3ActiveInquiriesRaw)) {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        p3ActiveInquiries[k] = parsed as Record<string, unknown>;
      }
    } catch {
      // Skip malformed entry
    }
  }

  return {
    osState,
    p3Storage,
    p3ActiveInquiries,
    primarySchemaVersion,
    p3SchemaVersion,
  };
}

function verifyEntitiesForeignKeys(entities: PersistedEntityRecord[]): {
  consistent: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  const projectIds = new Set(
    entities
      .filter((e) => e.tableName === "core_projects")
      .map((e) => e.entityId),
  );
  const milestoneIds = new Set(
    entities
      .filter((e) => e.tableName === "core_milestones")
      .map((e) => e.entityId),
  );
  const planIds = new Set(
    entities
      .filter((e) => e.tableName === "core_daily_plans")
      .map((e) => e.entityId),
  );

  for (const e of entities) {
    if (
      e.tableName === "core_project_goals" ||
      e.tableName === "core_milestones" ||
      e.tableName === "core_project_documents"
    ) {
      const pid = String(e.sqlPayload["project_id"] ?? "");
      if (!projectIds.has(pid)) {
        notes.push(
          `${e.tableName}:${e.entityId} references missing project ${pid}`,
        );
      }
    }
    if (e.tableName === "core_tasks") {
      const planId = String(e.sqlPayload["plan_id"] ?? "");
      if (!planIds.has(planId)) {
        notes.push(
          `core_tasks:${e.entityId} references missing plan ${planId}`,
        );
      }
      const projId = e.sqlPayload["project_id"];
      if (typeof projId === "string" && !projectIds.has(projId)) {
        notes.push(
          `core_tasks:${e.entityId} references missing project ${projId}`,
        );
      }
      const msId = e.sqlPayload["milestone_id"];
      if (typeof msId === "string" && !milestoneIds.has(msId)) {
        notes.push(
          `core_tasks:${e.entityId} references missing milestone ${msId}`,
        );
      }
    }
  }

  return { consistent: notes.length === 0, notes };
}

export interface MigrationRunResult {
  readonly manifest: MigrationManifest;
  readonly osState: OSState;
  readonly p3Storage: P3StorageSchema;
  readonly p3ActiveInquiries: Record<string, Record<string, unknown>>;
  readonly migratedFromLocalStorage: boolean;
}

/**
 * Ensures the given partition has been initialized or migrated from LocalStorage.
 * - If already verified in IndexedDB, loads directly from IndexedDB.
 * - If an IN_PROGRESS manifest is found (interrupted crash), resumes idempotently from its backup.
 * - Never mutates or deletes original LocalStorage keys.
 */
export async function ensurePartitionMigrated(
  partition: PartitionDescriptor,
  storage?: Storage | null,
): Promise<MigrationRunResult> {
  const existingManifest = await readLatestMigrationManifest(partition.dbName);
  const existingOsState = await readSnapshot<OSState>(
    partition.dbName,
    "os_state",
  );
  const existingP3 = await readSnapshot<P3StorageSchema>(
    partition.dbName,
    "p3_storage",
  );
  const existingInquiries =
    (await readSnapshot<Record<string, Record<string, unknown>>>(
      partition.dbName,
      "p3_active_inquiries",
    )) ?? {};

  if (existingManifest?.status === "VERIFIED" && existingOsState) {
    return {
      manifest: existingManifest,
      osState: syncPrioritiesWithProjects(migrateOSState(existingOsState)),
      p3Storage: existingP3 ?? createDefaultP3Storage(),
      p3ActiveInquiries: existingInquiries,
      migratedFromLocalStorage: false,
    };
  }

  const now = new Date().toISOString();
  const stages: MigrationStage[] = ["PREFLIGHT"];

  // Stage S0 & S1: Resume from existing backup if crash interrupted a prior run,
  // otherwise capture fresh verbatim LocalStorage snapshot.
  let backupRecord: MigrationBackupRecord | null = null;
  let rawSources: {
    primaryRaw: string | null;
    p3Raw: string | null;
    p3ActiveInquiriesRaw: Record<string, string>;
  };

  if (existingManifest?.status === "IN_PROGRESS" && existingManifest.backupId) {
    const priorBackup = await readMigrationBackup(
      partition.dbName,
      existingManifest.backupId,
    );
    if (priorBackup) {
      const recomputed = await sha256Hex(priorBackup.rawEnvelopeJson);
      if (recomputed === priorBackup.sha256Checksum) {
        backupRecord = priorBackup;
        rawSources = JSON.parse(
          priorBackup.rawEnvelopeJson,
        ) as typeof rawSources;
      } else {
        rawSources = readRawLocalStorageSources(storage);
      }
    } else {
      rawSources = readRawLocalStorageSources(storage);
    }
  } else {
    rawSources = readRawLocalStorageSources(storage);
  }

  const hasLocalStorageData = Boolean(
    rawSources.primaryRaw ||
    rawSources.p3Raw ||
    Object.keys(rawSources.p3ActiveInquiriesRaw).length > 0,
  );

  if (!backupRecord) {
    const rawEnvelopeJson = JSON.stringify({
      backupVersion: 1,
      capturedAt: now,
      primaryRaw: rawSources.primaryRaw,
      p3Raw: rawSources.p3Raw,
      p3ActiveInquiriesRaw: rawSources.p3ActiveInquiriesRaw,
    });
    const sha = await sha256Hex(rawEnvelopeJson);
    backupRecord = {
      backupId: `backup_${Date.now()}_${generateUuidV4().slice(0, 8)}`,
      createdAt: now,
      sha256Checksum: sha,
      rawEnvelopeJson,
      primaryBytes: (rawSources.primaryRaw?.length ?? 0) * 2,
      p3Bytes: (rawSources.p3Raw?.length ?? 0) * 2,
      p3ActiveInquiriesCount: Object.keys(rawSources.p3ActiveInquiriesRaw)
        .length,
    };
    await putMigrationBackup(partition.dbName, backupRecord);
  }
  stages.push("BACKUP_PERSISTED");

  const manifestId = existingManifest?.manifestId ?? generateUuidV4();
  const parsed = parseSources(rawSources);
  const sourceCounts = countOSAndP3Records(
    parsed.osState,
    parsed.p3Storage,
    parsed.p3ActiveInquiries,
  );

  // Checkpoint IN_PROGRESS before normalization/commit
  const inProgressManifest: MigrationManifest = {
    manifestId,
    partitionKey: partition.partitionKey,
    createdAt: existingManifest?.createdAt ?? now,
    appVersion: APP_VERSION,
    migrationVersion: MIGRATION_VERSION,
    idMappingVersion: ID_MAPPING_VERSION,
    backupId: backupRecord.backupId,
    backupSha256Checksum: backupRecord.sha256Checksum,
    sourceStorageVersions: {
      primary: parsed.primarySchemaVersion,
      p3: parsed.p3SchemaVersion,
    },
    sourceRecordCounts: sourceCounts,
    migratedRecordCounts: {
      projects: 0,
      projectGoals: 0,
      milestones: 0,
      projectDocuments: 0,
      dailyPlans: 0,
      tasks: 0,
      knowledgeItems: 0,
      dayRecords: 0,
      periodReviews: 0,
      p3KnowledgeUnits: 0,
      p3ActiveInquiries: 0,
    },
    completedStages: [...stages],
    status: "IN_PROGRESS",
  };
  await putMigrationManifest(partition.dbName, inProgressManifest);

  try {
    // Stage S2: Normalize & map IDs deterministically
    const idScope = partition.authUserId ?? partition.partitionKey;
    const { entities, idMappings } = extractSyncableEntitiesFromOSState(
      parsed.osState,
      idScope,
    );
    stages.push("NORMALIZE_AND_MAP");

    // Stage S3: Single atomic IndexedDB transaction for snapshots + entities + id_mappings + manifest
    const committedManifest: MigrationManifest = {
      ...inProgressManifest,
      completedStages: [...stages, "IDB_COMMIT"],
    };

    await commitAtomicPartitionBundle(partition.dbName, {
      snapshots: [
        { key: "os_state", value: parsed.osState },
        { key: "p3_storage", value: parsed.p3Storage },
        { key: "p3_active_inquiries", value: parsed.p3ActiveInquiries },
      ],
      entities,
      idMappings,
      manifest: committedManifest,
      clearExistingEntities: true,
    });
    stages.push("IDB_COMMIT");

    // Stage S4: Independent read-only verification pass
    const persistedEntities = await readAllEntities(partition.dbName);
    const persistedMappings = await readAllIdMappings(partition.dbName);
    const persistedBackup = await readMigrationBackup(
      partition.dbName,
      backupRecord.backupId,
    );
    const checksumValid = persistedBackup
      ? (await sha256Hex(persistedBackup.rawEnvelopeJson)) ===
        backupRecord.sha256Checksum
      : false;

    const migratedCounts: MigrationRecordCounts = {
      projects: persistedEntities.filter((e) => e.tableName === "core_projects")
        .length,
      projectGoals: persistedEntities.filter(
        (e) => e.tableName === "core_project_goals",
      ).length,
      milestones: persistedEntities.filter(
        (e) => e.tableName === "core_milestones",
      ).length,
      projectDocuments: persistedEntities.filter(
        (e) => e.tableName === "core_project_documents",
      ).length,
      dailyPlans: persistedEntities.filter(
        (e) => e.tableName === "core_daily_plans",
      ).length,
      tasks: persistedEntities.filter((e) => e.tableName === "core_tasks")
        .length,
      knowledgeItems: persistedEntities.filter(
        (e) => e.tableName === "core_knowledge_items",
      ).length,
      dayRecords: persistedEntities.filter(
        (e) => e.tableName === "core_day_records",
      ).length,
      periodReviews: persistedEntities.filter(
        (e) => e.tableName === "core_period_reviews",
      ).length,
      p3KnowledgeUnits: parsed.p3Storage.knowledgeUnits.length,
      p3ActiveInquiries: Object.keys(parsed.p3ActiveInquiries).length,
    };

    const countsMatch =
      migratedCounts.projects === sourceCounts.projects &&
      migratedCounts.projectGoals === sourceCounts.projectGoals &&
      migratedCounts.milestones === sourceCounts.milestones &&
      migratedCounts.projectDocuments === sourceCounts.projectDocuments &&
      migratedCounts.dailyPlans === sourceCounts.dailyPlans &&
      migratedCounts.tasks === sourceCounts.tasks &&
      migratedCounts.knowledgeItems === sourceCounts.knowledgeItems &&
      migratedCounts.dayRecords === sourceCounts.dayRecords &&
      migratedCounts.periodReviews === sourceCounts.periodReviews &&
      migratedCounts.p3KnowledgeUnits === sourceCounts.p3KnowledgeUnits &&
      migratedCounts.p3ActiveInquiries === sourceCounts.p3ActiveInquiries;

    const fkCheck = verifyEntitiesForeignKeys(persistedEntities);
    const mappingsComplete =
      persistedMappings.length >= persistedEntities.length;
    const verified =
      countsMatch && checksumValid && fkCheck.consistent && mappingsComplete;

    stages.push("VERIFY");
    const finalManifest: MigrationManifest = {
      ...inProgressManifest,
      completedAt: new Date().toISOString(),
      migratedRecordCounts: migratedCounts,
      completedStages: verified ? [...stages, "COMPLETE"] : [...stages],
      status: verified ? "VERIFIED" : "FAILED",
      verification: {
        countsMatch,
        checksumValid,
        foreignKeysConsistent: fkCheck.consistent,
        notes: [
          ...fkCheck.notes,
          ...(mappingsComplete
            ? []
            : [
                `Expected at least ${persistedEntities.length} ID mappings, found ${persistedMappings.length}`,
              ]),
        ],
      },
    };

    await putMigrationManifest(partition.dbName, finalManifest);

    // Record non-destructive completion flag in LocalStorage (original keys remain untouched!)
    if (verified) {
      try {
        const s =
          storage ??
          (typeof window !== "undefined" && window.localStorage
            ? window.localStorage
            : null);
        s?.setItem(
          LS_MIGRATION_FLAG_KEY,
          JSON.stringify({
            status: "VERIFIED",
            manifestId: finalManifest.manifestId,
            partitionKey: partition.partitionKey,
            verifiedAt: finalManifest.completedAt,
            backupSha256: finalManifest.backupSha256Checksum,
          }),
        );
      } catch {
        // Ignore if LocalStorage is unavailable
      }
    }

    return {
      manifest: finalManifest,
      osState: parsed.osState,
      p3Storage: parsed.p3Storage,
      p3ActiveInquiries: parsed.p3ActiveInquiries,
      migratedFromLocalStorage: hasLocalStorageData,
    };
  } catch (err) {
    const failedManifest: MigrationManifest = {
      ...inProgressManifest,
      completedStages: [...stages],
      status: "FAILED",
      failureDetails: {
        stage: stages[stages.length - 1] ?? "PREFLIGHT",
        errorMessage: err instanceof Error ? err.message : String(err),
        timestamp: new Date().toISOString(),
      },
    };
    await putMigrationManifest(partition.dbName, failedManifest);
    throw err;
  }
}
