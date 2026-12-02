/**
 * Minimal, zero-dependency, strongly-typed IndexedDB engine for Yash OS V0.1.
 *
 * Partition Isolation Model:
 * - Global Registry DB: "yash_os_v1_registry"
 *     Stores deviceWorkspaceId (distinct from Supabase auth.uid()), activePartitionKey,
 *     and known partition descriptors.
 * - Per-Partition Data DB:
 *     - Anonymous:     "yash_os_v1_anon_<deviceWorkspaceId>"
 *     - Authenticated: "yash_os_v1_user_<authUserId>"
 *
 * Every account has its own isolated IndexedDB database so demo IDs, outbox queues,
 * local-only P2/P3 stores, and migration manifests can NEVER collide across accounts.
 */

import { generateUuidV4 } from "./uuidv5";
import type {
  IdMappingRecord,
  MigrationBackupRecord,
  MigrationManifest,
  OutboxMutationRecord,
  PartitionDescriptor,
  PersistedEntityRecord,
  V01CloudSyncedTable,
} from "./types";

export const REGISTRY_DB_NAME = "yash_os_v1_registry";
export const REGISTRY_DB_VERSION = 1;
export const PARTITION_DB_VERSION = 1;

export const PARTITION_STORES = {
  STATE_SNAPSHOTS: "state_snapshots",
  ENTITIES: "entities",
  ID_MAPPINGS: "id_mappings",
  OUTBOX: "outbox_mutations",
  MIGRATION_BACKUPS: "migration_backups",
  MIGRATION_MANIFESTS: "migration_manifests",
} as const;

export function isIndexedDBAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function openRegistryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(REGISTRY_DB_NAME, REGISTRY_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("partitions")) {
        db.createObjectStore("partitions", { keyPath: "partitionKey" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Failed to open registry DB"));
  });
}

export function openPartitionDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, PARTITION_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PARTITION_STORES.STATE_SNAPSHOTS)) {
        db.createObjectStore(PARTITION_STORES.STATE_SNAPSHOTS, {
          keyPath: "key",
        });
      }
      if (!db.objectStoreNames.contains(PARTITION_STORES.ENTITIES)) {
        const entitiesStore = db.createObjectStore(PARTITION_STORES.ENTITIES, {
          keyPath: ["tableName", "entityId"],
        });
        entitiesStore.createIndex("by_table", "tableName", { unique: false });
      }
      if (!db.objectStoreNames.contains(PARTITION_STORES.ID_MAPPINGS)) {
        const mapStore = db.createObjectStore(PARTITION_STORES.ID_MAPPINGS, {
          keyPath: "canonicalUuid",
        });
        mapStore.createIndex("by_entity_legacy", ["entityType", "legacyId"], {
          unique: true,
        });
      }
      if (!db.objectStoreNames.contains(PARTITION_STORES.OUTBOX)) {
        const outboxStore = db.createObjectStore(PARTITION_STORES.OUTBOX, {
          keyPath: "operationId",
        });
        outboxStore.createIndex("by_status", "status", { unique: false });
        outboxStore.createIndex("by_entity", ["tableName", "entityId"], {
          unique: false,
        });
      }
      if (!db.objectStoreNames.contains(PARTITION_STORES.MIGRATION_BACKUPS)) {
        db.createObjectStore(PARTITION_STORES.MIGRATION_BACKUPS, {
          keyPath: "backupId",
        });
      }
      if (!db.objectStoreNames.contains(PARTITION_STORES.MIGRATION_MANIFESTS)) {
        db.createObjectStore(PARTITION_STORES.MIGRATION_MANIFESTS, {
          keyPath: "manifestId",
        });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error(`Failed to open partition DB ${dbName}`));
  });
}

export async function getOrCreateDeviceWorkspaceId(): Promise<string> {
  const db = await openRegistryDb();
  try {
    const tx = db.transaction("meta", "readwrite");
    const store = tx.objectStore("meta");
    const existing = (await reqToPromise(store.get("deviceWorkspaceId"))) as
      { key: string; value: string } | undefined;
    if (existing?.value) {
      await txDone(tx);
      return existing.value;
    }
    const workspaceId = generateUuidV4();
    store.put({ key: "deviceWorkspaceId", value: workspaceId });
    await txDone(tx);
    return workspaceId;
  } finally {
    db.close();
  }
}

export function buildPartitionDescriptor(
  deviceWorkspaceId: string,
  authUserId: string | null,
): PartitionDescriptor {
  const now = new Date().toISOString();
  if (authUserId) {
    return {
      partitionKey: `user:${authUserId}`,
      kind: "authenticated",
      authUserId,
      dbName: `yash_os_v1_user_${authUserId}`,
      createdAt: now,
      lastOpenedAt: now,
    };
  }
  return {
    partitionKey: `anon:${deviceWorkspaceId}`,
    kind: "anonymous",
    authUserId: null,
    dbName: `yash_os_v1_anon_${deviceWorkspaceId}`,
    createdAt: now,
    lastOpenedAt: now,
  };
}

export async function registerAndActivatePartition(
  descriptor: PartitionDescriptor,
): Promise<PartitionDescriptor> {
  const db = await openRegistryDb();
  try {
    const tx = db.transaction(["meta", "partitions"], "readwrite");
    const partitionsStore = tx.objectStore("partitions");
    const existing = (await reqToPromise(
      partitionsStore.get(descriptor.partitionKey),
    )) as PartitionDescriptor | undefined;

    const merged: PartitionDescriptor = existing
      ? {
          ...existing,
          lastOpenedAt: new Date().toISOString(),
        }
      : descriptor;

    partitionsStore.put(merged);
    tx.objectStore("meta").put({
      key: "activePartitionKey",
      value: merged.partitionKey,
    });
    await txDone(tx);
    return merged;
  } finally {
    db.close();
  }
}

export async function markAnonymousPartitionAdopted(
  anonPartitionKey: string,
  adoptedByUserId: string,
): Promise<void> {
  const db = await openRegistryDb();
  try {
    const tx = db.transaction("partitions", "readwrite");
    const store = tx.objectStore("partitions");
    const existing = (await reqToPromise(store.get(anonPartitionKey))) as
      PartitionDescriptor | undefined;
    if (existing) {
      store.put({
        ...existing,
        adoptedByUserId,
        lastOpenedAt: new Date().toISOString(),
      });
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function getPartitionDescriptor(
  partitionKey: string,
): Promise<PartitionDescriptor | null> {
  const db = await openRegistryDb();
  try {
    const tx = db.transaction("partitions", "readonly");
    const rec = (await reqToPromise(
      tx.objectStore("partitions").get(partitionKey),
    )) as PartitionDescriptor | undefined;
    await txDone(tx);
    return rec ?? null;
  } finally {
    db.close();
  }
}

export async function listPartitions(): Promise<PartitionDescriptor[]> {
  const db = await openRegistryDb();
  try {
    const tx = db.transaction("partitions", "readonly");
    const recs = (await reqToPromise(
      tx.objectStore("partitions").getAll(),
    )) as PartitionDescriptor[];
    await txDone(tx);
    return recs;
  } finally {
    db.close();
  }
}

export interface SnapshotRecord<T = unknown> {
  readonly key: string;
  readonly value: T;
  readonly updatedAt: string;
}

export async function readSnapshot<T>(
  dbName: string,
  key: string,
): Promise<T | null> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.STATE_SNAPSHOTS, "readonly");
    const rec = (await reqToPromise(
      tx.objectStore(PARTITION_STORES.STATE_SNAPSHOTS).get(key),
    )) as SnapshotRecord<T> | undefined;
    await txDone(tx);
    return rec ? rec.value : null;
  } finally {
    db.close();
  }
}

export async function writeSnapshot<T>(
  dbName: string,
  key: string,
  value: T,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.STATE_SNAPSHOTS, "readwrite");
    tx.objectStore(PARTITION_STORES.STATE_SNAPSHOTS).put({
      key,
      value,
      updatedAt: new Date().toISOString(),
    });
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function readAllEntities(
  dbName: string,
  tableName?: V01CloudSyncedTable,
): Promise<PersistedEntityRecord[]> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.ENTITIES, "readonly");
    const store = tx.objectStore(PARTITION_STORES.ENTITIES);
    const result = tableName
      ? ((await reqToPromise(
          store.index("by_table").getAll(tableName),
        )) as PersistedEntityRecord[])
      : ((await reqToPromise(store.getAll())) as PersistedEntityRecord[]);
    await txDone(tx);
    return result;
  } finally {
    db.close();
  }
}

export async function putEntity(
  dbName: string,
  entity: PersistedEntityRecord,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.ENTITIES, "readwrite");
    tx.objectStore(PARTITION_STORES.ENTITIES).put(entity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteEntity(
  dbName: string,
  tableName: V01CloudSyncedTable,
  entityId: string,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.ENTITIES, "readwrite");
    tx.objectStore(PARTITION_STORES.ENTITIES).delete([tableName, entityId]);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function readAllIdMappings(
  dbName: string,
): Promise<IdMappingRecord[]> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.ID_MAPPINGS, "readonly");
    const result = (await reqToPromise(
      tx.objectStore(PARTITION_STORES.ID_MAPPINGS).getAll(),
    )) as IdMappingRecord[];
    await txDone(tx);
    return result;
  } finally {
    db.close();
  }
}

export async function upsertIdMapping(
  dbName: string,
  mapping: IdMappingRecord,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.ID_MAPPINGS, "readwrite");
    tx.objectStore(PARTITION_STORES.ID_MAPPINGS).put(mapping);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function readOutboxMutations(
  dbName: string,
): Promise<OutboxMutationRecord[]> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.OUTBOX, "readonly");
    const result = (await reqToPromise(
      tx.objectStore(PARTITION_STORES.OUTBOX).getAll(),
    )) as OutboxMutationRecord[];
    await txDone(tx);
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    db.close();
  }
}

export async function putOutboxMutation(
  dbName: string,
  record: OutboxMutationRecord,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.OUTBOX, "readwrite");
    tx.objectStore(PARTITION_STORES.OUTBOX).put(record);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteOutboxMutation(
  dbName: string,
  operationId: string,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.OUTBOX, "readwrite");
    tx.objectStore(PARTITION_STORES.OUTBOX).delete(operationId);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function putMigrationBackup(
  dbName: string,
  backup: MigrationBackupRecord,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.MIGRATION_BACKUPS, "readwrite");
    tx.objectStore(PARTITION_STORES.MIGRATION_BACKUPS).put(backup);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function readMigrationBackup(
  dbName: string,
  backupId: string,
): Promise<MigrationBackupRecord | null> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.MIGRATION_BACKUPS, "readonly");
    const rec = (await reqToPromise(
      tx.objectStore(PARTITION_STORES.MIGRATION_BACKUPS).get(backupId),
    )) as MigrationBackupRecord | undefined;
    await txDone(tx);
    return rec ?? null;
  } finally {
    db.close();
  }
}

export async function putMigrationManifest(
  dbName: string,
  manifest: MigrationManifest,
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(
      PARTITION_STORES.MIGRATION_MANIFESTS,
      "readwrite",
    );
    tx.objectStore(PARTITION_STORES.MIGRATION_MANIFESTS).put(manifest);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function readLatestMigrationManifest(
  dbName: string,
): Promise<MigrationManifest | null> {
  const db = await openPartitionDb(dbName);
  try {
    const tx = db.transaction(PARTITION_STORES.MIGRATION_MANIFESTS, "readonly");
    const all = (await reqToPromise(
      tx.objectStore(PARTITION_STORES.MIGRATION_MANIFESTS).getAll(),
    )) as MigrationManifest[];
    await txDone(tx);
    if (all.length === 0) return null;
    all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return all[0] ?? null;
  } finally {
    db.close();
  }
}

/**
 * Atomic single-transaction commit of snapshots, normalized entities, ID mappings,
 * and migration manifest inside IndexedDB.
 */
export async function commitAtomicPartitionBundle(
  dbName: string,
  bundle: {
    snapshots: Array<{ key: string; value: unknown }>;
    entities: PersistedEntityRecord[];
    idMappings: IdMappingRecord[];
    manifest?: MigrationManifest;
    clearExistingEntities?: boolean;
  },
): Promise<void> {
  const db = await openPartitionDb(dbName);
  try {
    const storeNames = [
      PARTITION_STORES.STATE_SNAPSHOTS,
      PARTITION_STORES.ENTITIES,
      PARTITION_STORES.ID_MAPPINGS,
      PARTITION_STORES.MIGRATION_MANIFESTS,
    ];
    const tx = db.transaction(storeNames, "readwrite");
    const now = new Date().toISOString();

    const snapStore = tx.objectStore(PARTITION_STORES.STATE_SNAPSHOTS);
    for (const s of bundle.snapshots) {
      snapStore.put({ key: s.key, value: s.value, updatedAt: now });
    }

    const entityStore = tx.objectStore(PARTITION_STORES.ENTITIES);
    if (bundle.clearExistingEntities) {
      entityStore.clear();
    }
    for (const e of bundle.entities) {
      entityStore.put(e);
    }

    const mapStore = tx.objectStore(PARTITION_STORES.ID_MAPPINGS);
    for (const m of bundle.idMappings) {
      mapStore.put(m);
    }

    if (bundle.manifest) {
      tx.objectStore(PARTITION_STORES.MIGRATION_MANIFESTS).put(bundle.manifest);
    }

    await txDone(tx);
  } finally {
    db.close();
  }
}
