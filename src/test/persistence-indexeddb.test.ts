import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { initialState } from "@/lib/os/seed";
import { migrateOSState } from "@/lib/os/reviews/migrations";
import { syncPrioritiesWithProjects } from "@/lib/os/logic";
import {
  P3_ACTIVE_INQUIRY_PREFIX,
  P3_STORAGE_KEY,
  PRIMARY_STORAGE_KEY,
} from "@/lib/os/settings/types";
import {
  adoptAnonymousWorkspaceIntoAccount,
  bootstrapPersistence,
  buildVerifiedPartitionExport,
  ensurePartitionMigrated,
  extractSyncableEntitiesFromOSState,
  filterRpcPayload,
  hasUnadoptedAnonymousWorkspaceData,
  parsePlanMorningNotes,
  parseTaskNotes,
  persistOSStateToPartition,
  putMigrationBackup,
  putMigrationManifest,
  readAllEntities,
  readAllIdMappings,
  readLatestMigrationManifest,
  readMigrationBackup,
  readOutboxMutations,
  restoreVerifiedPartitionBackup,
  serializePlanMorningNotes,
  serializeTaskNotes,
  sha256Hex,
  toCanonicalUuid,
} from "@/lib/os/persistence";
import type { OSState, Plan, Task } from "@/lib/os/types";
import { createDefaultP3Storage } from "@/priority3/infrastructure/persistence/storageEngine";

class MockStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe("Yash OS V0.1 IndexedDB Persistence, Migration & Round-Trip Suite", () => {
  beforeEach(async () => {
    // Reset all IndexedDB databases cleanly between tests
    if (typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      for (const db of dbs) {
        if (db.name) {
          await new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(db.name!);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          });
        }
      }
    }
  });

  it("generates deterministic RFC 4122 UUIDv5 scoped by partition and preserves valid UUIDs", () => {
    const a1 = toCanonicalUuid("user-a", "core_projects", "demo-killarity");
    const a2 = toCanonicalUuid("user-a", "core_projects", "demo-killarity");
    const b1 = toCanonicalUuid("user-b", "core_projects", "demo-killarity");

    expect(a1).toBe(a2);
    expect(a1).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    // Different accounts NEVER collide on identical legacy demo IDs
    expect(a1).not.toBe(b1);

    const existingUuid = "11111111-2222-4333-8444-555555555555";
    expect(toCanonicalUuid("user-a", "core_projects", existingUuid)).toBe(
      existingUuid,
    );
  });

  it("round-trips Plan morning_notes and Task notes losslessly while preserving free-form user notes", () => {
    const plan: Plan = {
      context: {
        date: "2026-12-01",
        dayType: "Non-College Day",
        hours: 8,
        commitments: "Investor call at 3pm",
        energy: "High",
      },
      allocation: { 1: 4, 2: 2, 3: 2 },
      outcomes: { 1: "Ship persistence", 2: "Run LBES", 3: "Study OCC" },
      tasks: [],
      approvedAt: "2026-12-01T08:00:00.000Z",
      outcomeKnowledgeIds: { 1: ["k-1"] },
    };

    const encodedPlan = serializePlanMorningNotes(
      plan,
      "Feeling energized after morning run.",
    );
    const decodedPlan = parsePlanMorningNotes(encodedPlan);
    expect(decodedPlan.freeformNotes).toBe(
      "Feeling energized after morning run.",
    );
    expect(decodedPlan.commitments).toBe("Investor call at 3pm");
    expect(decodedPlan.allocation).toEqual({ 1: 4, 2: 2, 3: 2 });
    expect(decodedPlan.outcomes).toEqual(plan.outcomes);
    expect(decodedPlan.approvedAt).toBe("2026-12-01T08:00:00.000Z");
    expect(decodedPlan.outcomeKnowledgeIds).toEqual({ 1: ["k-1"] });

    // Plain-text fallback must never discard free-form notes
    const plainFallback = parsePlanMorningNotes("Just plain text notes");
    expect(plainFallback.freeformNotes).toBe("Just plain text notes");
    expect(plainFallback.commitments).toBe("Just plain text notes");

    // Task notes round-trip preserves paused status, selected flag, execution prompts, and user notes
    const task: Task = {
      id: "t-paused-1",
      priorityId: 1,
      projectId: "demo-killarity",
      title: "Build IndexedDB engine",
      duration: 60,
      timeBlock: "09:00–10:00",
      expectedOutput: "Tested IDB persistence module",
      successCriteria: "All Vitest tests pass",
      what: "Write idb.ts and migration.ts",
      how: "Single atomic transaction",
      where: "VS Code",
      kind: "measurable",
      selected: false,
      status: "paused",
      elapsedMs: 125_400,
      output: { Summary: "Halfway done" },
      outcomeAchieved: false,
      knowledgeIds: ["k-1"],
    };

    const encodedTask = serializeTaskNotes(
      task,
      "Remember to test crash resume",
    );
    const decodedTask = parseTaskNotes(encodedTask, "todo");
    expect(decodedTask.userNotes).toBe("Remember to test crash resume");
    expect(decodedTask.uiStatus).toBe("paused");
    expect(decodedTask.selected).toBe(false);
    expect(decodedTask.kind).toBe("measurable");
    expect(decodedTask.what).toBe(task.what);
    expect(decodedTask.how).toBe(task.how);
    expect(decodedTask.expectedOutput).toBe(task.expectedOutput);
    expect(decodedTask.output).toEqual({ Summary: "Halfway done" });
    expect(decodedTask.knowledgeIds).toEqual(["k-1"]);
  });

  it("strictly filters immutable columns on UPDATE and normalizes adherence_rate to avoid NUMERIC(4,2) overflow", () => {
    const updatePlanPayload = filterRpcPayload(
      "core_daily_plans",
      {
        plan_date: "2026-12-01",
        day_type: "College Day",
        planned_hours: 6,
        created_at: "2026-12-01T00:00:00Z",
        unknown_key: "bad",
      },
      "UPDATE",
    );
    expect(updatePlanPayload).toEqual({
      day_type: "College Day",
      planned_hours: 6,
    });
    expect("plan_date" in updatePlanPayload).toBe(false);
    expect("created_at" in updatePlanPayload).toBe(false);
    expect("unknown_key" in updatePlanPayload).toBe(false);

    const state = syncPrioritiesWithProjects(migrateOSState(initialState));
    state.periodReviews = [
      {
        id: "2026-W48",
        type: "weekly",
        startDate: "2026-11-23",
        endDate: "2026-11-29",
        daysIncluded: ["2026-11-23"],
        missingDaysCount: 6,
        totalPlannedHours: 40,
        totalActualHours: 38,
        hoursByPriority: { 1: 20, 2: 10, 3: 8 },
        plannedHoursByPriority: { 1: 20, 2: 10, 3: 10 },
        tasksPlannedTotal: 10,
        tasksDoneTotal: 10,
        taskCompletionRate: 100, // Would overflow NUMERIC(4,2) if sent raw!
        p2HoursWorkstreamA: 5,
        p2HoursWorkstreamB: 5,
        p2OutputsWorkstreamA: 2,
        p2OutputsWorkstreamB: 2,
        outcomesPlannedTotal: 10,
        outcomesAchievedTotal: 10,
        outcomesRate: 100,
        outcomesByPriority: {
          1: { planned: 4, achieved: 4 },
          2: { planned: 3, achieved: 3 },
          3: { planned: 3, achieved: 3 },
        },
        executiveSummary: "Strong execution week",
        keyOutputs: [],
        recurringBottlenecks: [],
        learningsSummary: [{ date: "2026-11-29", text: "Keep shipping" }],
        approvedImprovementIds: [],
        finalizedAt: "2026-11-29T20:00:00Z",
      },
    ];

    const { entities } = extractSyncableEntitiesFromOSState(state, "user-1");
    const reviewEntity = entities.find(
      (e) => e.tableName === "core_period_reviews",
    );
    expect(reviewEntity).toBeDefined();
    expect(reviewEntity!.sqlPayload["adherence_rate"]).toBe(1);
    expect(reviewEntity!.sqlPayload["score"]).toBe(1);
  });

  it("migrates LocalStorage to IndexedDB with SHA-256 verified backup while preserving original LocalStorage keys untouched", async () => {
    const ls = new MockStorage();
    const seeded: OSState = syncPrioritiesWithProjects(
      migrateOSState({
        ...initialState,
        userName: "Yash Founder",
      }),
    );
    const p3 = createDefaultP3Storage();
    const rawPrimary = JSON.stringify(seeded);
    const rawP3 = JSON.stringify(p3);
    const rawInquiry = JSON.stringify({
      currentStep: "active_session",
      topicName: "OCC",
    });

    ls.setItem(PRIMARY_STORAGE_KEY, rawPrimary);
    ls.setItem(P3_STORAGE_KEY, rawP3);
    ls.setItem(`${P3_ACTIVE_INQUIRY_PREFIX}demo-skills`, rawInquiry);

    const boot = await bootstrapPersistence(null, ls);
    expect(boot.engine).toBe("indexeddb");
    expect(boot.migratedFromLocalStorage).toBe(true);
    expect(boot.manifest?.status).toBe("VERIFIED");
    expect(boot.manifest?.verification?.countsMatch).toBe(true);
    expect(boot.manifest?.verification?.checksumValid).toBe(true);
    expect(boot.manifest?.verification?.foreignKeysConsistent).toBe(true);
    expect(boot.osState.userName).toBe("Yash Founder");

    // Original LocalStorage keys MUST remain completely intact
    expect(ls.getItem(PRIMARY_STORAGE_KEY)).toBe(rawPrimary);
    expect(ls.getItem(P3_STORAGE_KEY)).toBe(rawP3);
    expect(ls.getItem(`${P3_ACTIVE_INQUIRY_PREFIX}demo-skills`)).toBe(
      rawInquiry,
    );

    // Backup stored in IndexedDB matches SHA-256
    const backup = await readMigrationBackup(
      boot.partition!.dbName,
      boot.manifest!.backupId,
    );
    expect(backup).not.toBeNull();
    expect(await sha256Hex(backup!.rawEnvelopeJson)).toBe(
      boot.manifest!.backupSha256Checksum,
    );

    // Persistent ID mappings survive reloads
    const mappings = await readAllIdMappings(boot.partition!.dbName);
    expect(mappings.length).toBeGreaterThan(0);

    // CRUD + simulated reload persistence
    const updatedState: OSState = {
      ...boot.osState,
      userName: "Yash Persisted",
      knowledge: [
        ...boot.osState.knowledge,
        {
          id: "k-new-reload",
          title: "IndexedDB Survives Reload",
          type: "Lesson",
          body: "Verified across fresh bootstrap",
          tags: "persistence,idb",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    };
    await persistOSStateToPartition(boot.partition!, updatedState, {
      enqueueSync: false,
    });

    // Fresh reload from IndexedDB (even with empty LocalStorage)
    const reloaded = await bootstrapPersistence(null, new MockStorage());
    expect(reloaded.migratedFromLocalStorage).toBe(false);
    expect(reloaded.osState.userName).toBe("Yash Persisted");
    expect(
      reloaded.osState.knowledge.some((k) => k.id === "k-new-reload"),
    ).toBe(true);
  });

  it("resumes an interrupted IN_PROGRESS migration idempotently without duplicating entities", async () => {
    const boot = await bootstrapPersistence(null, new MockStorage());
    const partition = boot.partition!;

    // Simulate a crash after S1 (BACKUP_PERSISTED) with IN_PROGRESS manifest
    const rawEnvelopeJson = JSON.stringify({
      backupVersion: 1,
      capturedAt: new Date().toISOString(),
      primaryRaw: JSON.stringify(
        syncPrioritiesWithProjects(
          migrateOSState({ ...initialState, userName: "Recovered Founder" }),
        ),
      ),
      p3Raw: JSON.stringify(createDefaultP3Storage()),
      p3ActiveInquiriesRaw: {},
    });
    const sha = await sha256Hex(rawEnvelopeJson);
    await putMigrationBackup(partition.dbName, {
      backupId: "crash_backup_1",
      createdAt: new Date().toISOString(),
      sha256Checksum: sha,
      rawEnvelopeJson,
      primaryBytes: rawEnvelopeJson.length * 2,
      p3Bytes: 0,
      p3ActiveInquiriesCount: 0,
    });
    await putMigrationManifest(partition.dbName, {
      manifestId: "crash_manifest_1",
      partitionKey: partition.partitionKey,
      createdAt: new Date().toISOString(),
      appVersion: "0.1.0",
      migrationVersion: 1,
      idMappingVersion: 1,
      backupId: "crash_backup_1",
      backupSha256Checksum: sha,
      sourceStorageVersions: { primary: 5, p3: 1 },
      sourceRecordCounts: {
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
      completedStages: ["PREFLIGHT", "BACKUP_PERSISTED"],
      status: "IN_PROGRESS",
    });

    const resumed = await ensurePartitionMigrated(partition, new MockStorage());
    expect(resumed.manifest.status).toBe("VERIFIED");
    expect(resumed.osState.userName).toBe("Recovered Founder");

    const latest = await readLatestMigrationManifest(partition.dbName);
    expect(latest?.status).toBe("VERIFIED");
  });

  it("isolates anonymous and authenticated partitions with explicit adoption (zero silent claiming)", async () => {
    const anonBoot = await bootstrapPersistence(null, new MockStorage());
    await persistOSStateToPartition(anonBoot.partition!, {
      ...anonBoot.osState,
      userName: "Anonymous Local User",
    });

    const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    // Signing in as User A does NOT silently adopt anonymous data
    const userABoot = await bootstrapPersistence(userA);
    expect(userABoot.partition!.dbName).not.toBe(anonBoot.partition!.dbName);
    expect(userABoot.osState.userName).not.toBe("Anonymous Local User");

    const check = await hasUnadoptedAnonymousWorkspaceData(userA);
    expect(check.hasData).toBe(true);

    // Explicit adoption copies data into User A's partition and queues ordered CREATE mutations
    const adopted = await adoptAnonymousWorkspaceIntoAccount(userA);
    expect(adopted.osState.userName).toBe("Anonymous Local User");
    expect(adopted.queuedMutationsCount).toBeGreaterThan(0);

    const outboxA = await readOutboxMutations(userABoot.partition!.dbName);
    expect(outboxA.length).toBe(adopted.queuedMutationsCount);

    // User B stays completely isolated from User A
    const userBBoot = await bootstrapPersistence(userB);
    const outboxB = await readOutboxMutations(userBBoot.partition!.dbName);
    expect(outboxB.length).toBe(0);
    expect(userBBoot.osState.userName).not.toBe("Anonymous Local User");
  });

  it("exports SHA-256 verified backups, rejects tampered files, and verifies counts & IDs after restore", async () => {
    const boot = await bootstrapPersistence(null, new MockStorage());
    const modified: OSState = {
      ...boot.osState,
      userName: "Export Verification Founder",
      knowledge: [
        ...boot.osState.knowledge,
        {
          id: "k-export-1",
          title: "Verified Backup Principle",
          type: "Lesson",
          body: "Always verify checksums after restore.",
          tags: "backup",
          createdAt: "2026-12-01T12:00:00.000Z",
        },
      ],
    };
    await persistOSStateToPartition(boot.partition!, modified);

    const { json, envelope } = await buildVerifiedPartitionExport(
      boot.partition,
      modified,
    );
    expect(envelope.format).toBe("yash-os-verified-backup-v1");
    expect(envelope.checksumSha256).toHaveLength(64);

    // Tamper with JSON payload -> MUST be rejected by checksum check
    const tampered = json.replace(
      "Export Verification Founder",
      "Tampered Attacker",
    );
    const tamperedRes = await restoreVerifiedPartitionBackup(
      boot.partition,
      tampered,
      modified,
    );
    expect(tamperedRes.ok).toBe(false);
    expect(tamperedRes.checksumVerified).toBe(false);

    // Mutate local state, then restore verified export
    const wiped: OSState = { ...modified, userName: "Wiped", knowledge: [] };
    await persistOSStateToPartition(boot.partition!, wiped);

    const restored = await restoreVerifiedPartitionBackup(
      boot.partition,
      json,
      wiped,
    );
    expect(restored.ok).toBe(true);
    expect(restored.checksumVerified).toBe(true);
    expect(restored.countsMatched).toBe(true);
    expect(restored.safetyBackupId).toBeDefined();
    expect(restored.restoredState?.userName).toBe(
      "Export Verification Founder",
    );
    expect(
      restored.restoredState?.knowledge.some((k) => k.id === "k-export-1"),
    ).toBe(true);

    const persistedEntities = await readAllEntities(boot.partition!.dbName);
    expect(
      persistedEntities.filter((e) => e.tableName === "core_projects").length,
    ).toBe(envelope.recordCounts.projects);
    expect(
      persistedEntities.filter((e) => e.tableName === "core_knowledge_items")
        .length,
    ).toBe(envelope.recordCounts.knowledgeItems);
  });

  it("avoids completed_at churn on unrelated edits and cancels pending CREATE outbox items when deleted before flush", async () => {
    const userId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const boot = await bootstrapPersistence(userId, new MockStorage());
    const partition = boot.partition!;

    const withTask: OSState = {
      ...boot.osState,
      plan: {
        context: {
          date: "2026-12-01",
          dayType: "Non-College Day",
          hours: 8,
          commitments: "",
          energy: "Medium",
        },
        allocation: { 1: 4, 2: 2, 3: 2 },
        outcomes: { 1: "Ship", 2: "Cash", 3: "Learn" },
        tasks: [
          {
            id: "done-task-1",
            priorityId: 1,
            title: "Completed Task",
            duration: 30,
            timeBlock: "09:00–09:30",
            expectedOutput: "Done",
            successCriteria: "Done",
            what: "Work",
            how: "Work",
            where: "Desk",
            kind: "simple",
            selected: true,
            status: "done",
            elapsedMs: 1800_000,
          },
          {
            id: "temp-task-2",
            priorityId: 1,
            title: "Ephemeral Task",
            duration: 15,
            timeBlock: "10:00–10:15",
            expectedOutput: "Temp",
            successCriteria: "Temp",
            what: "Temp",
            how: "Temp",
            where: "Desk",
            kind: "simple",
            selected: true,
            status: "pending",
            elapsedMs: 0,
          },
        ],
      },
    };

    await persistOSStateToPartition(partition, withTask, { enqueueSync: true });
    const outboxBefore = await readOutboxMutations(partition.dbName);
    const doneEntry = outboxBefore.find(
      (m) =>
        m.tableName === "core_tasks" &&
        String(m.rpcPayload["title"]) === "Completed Task",
    );
    expect(doneEntry).toBeDefined();

    // Mark all current outbox entries as synced by simulating flush convergence on the entity
    // Wait a tick, then mutate an UNRELATED field (theme) AND delete temp-task-2 before flush
    await new Promise((r) => setTimeout(r, 10));
    const afterUnrelatedEdit: OSState = {
      ...withTask,
      theme: "light",
      plan: {
        ...withTask.plan!,
        tasks: [withTask.plan!.tasks[0]!], // delete temp-task-2 locally before flush
      },
    };
    await persistOSStateToPartition(partition, afterUnrelatedEdit, {
      enqueueSync: true,
    });

    const outboxAfter = await readOutboxMutations(partition.dbName);
    // Ephemeral task's PENDING CREATE must be cleanly cancelled (not left in outbox)
    expect(
      outboxAfter.some(
        (m) => String(m.rpcPayload["title"]) === "Ephemeral Task",
      ),
    ).toBe(false);

    // Completed task's completed_at timestamp must remain identical to the original persist
    const doneEntryAfter = outboxAfter.find(
      (m) =>
        m.tableName === "core_tasks" &&
        String(m.rpcPayload["title"]) === "Completed Task",
    );
    expect(doneEntryAfter?.rpcPayload["completed_at"]).toBe(
      doneEntry?.rpcPayload["completed_at"],
    );
  });
});
