/**
 * Yash OS V0.1 Persistence & Sync Contracts
 * Strictly aligned with Phase 1C.2 audit and installed PostgreSQL schema/RPCs.
 */

export type AllowedMutationTable =
  | "core_projects"
  | "core_project_goals"
  | "core_milestones"
  | "core_project_documents"
  | "core_daily_plans"
  | "core_tasks"
  | "core_knowledge_sources"
  | "core_knowledge_items"
  | "core_day_records"
  | "core_period_reviews"
  | "core_user_settings"
  | "intelligence_domains"
  | "intelligence_subjects"
  | "intelligence_topics"
  | "intelligence_learning_sessions"
  | "intelligence_knowledge_units"
  | "intelligence_sources";

/** Tables actively synced in V0.1 (P2 deferred; P3 auxiliary & mismatched tables kept local-only) */
export type V01CloudSyncedTable =
  | "core_user_settings"
  | "core_projects"
  | "core_project_goals"
  | "core_milestones"
  | "core_project_documents"
  | "core_daily_plans"
  | "core_tasks"
  | "core_knowledge_items"
  | "core_day_records"
  | "core_period_reviews";

export interface PartitionDescriptor {
  readonly partitionKey: string; // "anon:<deviceWorkspaceId>" | "user:<authUserId>"
  readonly kind: "anonymous" | "authenticated";
  readonly authUserId: string | null;
  readonly dbName: string;
  readonly createdAt: string;
  readonly lastOpenedAt: string;
  readonly adoptedByUserId?: string | undefined;
}

export interface IdMappingRecord {
  readonly canonicalUuid: string;
  readonly entityType: string;
  readonly legacyId: string;
  readonly createdAt: string;
  readonly sourceContext: string;
}

export interface PersistedEntityRecord {
  readonly tableName: V01CloudSyncedTable;
  readonly entityId: string; // Canonical UUID
  readonly legacyId: string;
  readonly serverRevision: number; // 0 = never synced to cloud yet
  readonly baseServerData: Record<string, unknown> | null;
  readonly sqlPayload: Record<string, unknown>;
  readonly updatedAt: string;
}

export type OutboxStatus =
  | "PENDING"
  | "IN_FLIGHT"
  | "RETRYABLE_BACKOFF"
  | "CONFLICT_MANUAL"
  | "CONVERGED"
  | "FAILED_FATAL";

export interface OutboxConflictContext {
  readonly detectedAt: string;
  readonly kind:
    | "SERVER_REVISION_MISMATCH"
    | "DELETE_VS_UPDATE"
    | "CREATE_VS_EXISTING"
    | "UPDATE_VS_DELETED";
  readonly currentServerRevision: number | null;
  readonly expectedServerRevision: number;
  readonly serverData: Record<string, unknown> | null;
  readonly message: string;
}

export interface OutboxMutationRecord {
  readonly operationId: string;
  readonly partitionKey: string;
  readonly tableName: V01CloudSyncedTable;
  readonly entityId: string;
  readonly operation: "UPSERT" | "DELETE";
  readonly intent: "CREATE" | "UPDATE" | "DELETE";
  readonly baseServerRevision: number; // Strict non-null integer: 0 for CREATE, >= 1 for UPDATE/DELETE
  readonly baseServerData: Record<string, unknown> | null;
  readonly rpcPayload: Record<string, unknown>;
  status: OutboxStatus;
  retryCount: number;
  nextRetryAt?: string | undefined;
  lastAttemptAt?: string | undefined;
  lastErrorCode?: string | undefined;
  lastErrorMessage?: string | undefined;
  conflictContext?: OutboxConflictContext | undefined;
  readonly createdAt: string;
  updatedAt: string;
}

export type MigrationStage =
  | "PREFLIGHT"
  | "BACKUP_PERSISTED"
  | "NORMALIZE_AND_MAP"
  | "IDB_COMMIT"
  | "VERIFY"
  | "COMPLETE";

export interface MigrationBackupRecord {
  readonly backupId: string;
  readonly createdAt: string;
  readonly sha256Checksum: string;
  readonly rawEnvelopeJson: string;
  readonly primaryBytes: number;
  readonly p3Bytes: number;
  readonly p3ActiveInquiriesCount: number;
}

export interface MigrationRecordCounts {
  readonly projects: number;
  readonly projectGoals: number;
  readonly milestones: number;
  readonly projectDocuments: number;
  readonly dailyPlans: number;
  readonly tasks: number;
  readonly knowledgeItems: number;
  readonly dayRecords: number;
  readonly periodReviews: number;
  readonly p3KnowledgeUnits: number;
  readonly p3ActiveInquiries: number;
}

export interface MigrationManifest {
  readonly manifestId: string;
  readonly partitionKey: string;
  readonly createdAt: string;
  readonly completedAt?: string | undefined;
  readonly appVersion: string;
  readonly migrationVersion: number;
  readonly idMappingVersion: number;
  readonly backupId: string;
  readonly backupSha256Checksum: string;
  readonly sourceStorageVersions: {
    readonly primary: number;
    readonly p3: number;
  };
  readonly sourceRecordCounts: MigrationRecordCounts;
  readonly migratedRecordCounts: MigrationRecordCounts;
  readonly completedStages: MigrationStage[];
  readonly status: "IN_PROGRESS" | "VERIFIED" | "FAILED" | "ROLLED_BACK";
  readonly verification?: {
    readonly countsMatch: boolean;
    readonly checksumValid: boolean;
    readonly foreignKeysConsistent: boolean;
    readonly notes: string[];
  };
  readonly failureDetails?: {
    readonly stage: MigrationStage;
    readonly errorMessage: string;
    readonly timestamp: string;
  };
}

export interface VerifiedBackupEnvelope {
  readonly format: "yash-os-verified-backup-v1";
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly partitionKey: string;
  readonly checksumSha256: string;
  readonly recordCounts: MigrationRecordCounts;
  readonly payload: Record<string, unknown>;
}
