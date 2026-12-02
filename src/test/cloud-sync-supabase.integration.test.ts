import "fake-indexeddb/auto";
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { syncPrioritiesWithProjects } from "@/lib/os/logic";
import { migrateOSState } from "@/lib/os/reviews/migrations";
import { initialState } from "@/lib/os/seed";
import {
  bootstrapPersistence,
  buildPartitionDescriptor,
  generateUuidV4,
  persistOSStateToPartition,
  putOutboxMutation,
  readAllEntities,
  readOutboxMutations,
  registerAndActivatePartition,
} from "@/lib/os/persistence";
import {
  createSupabaseClientForConfig,
  ensureCoreProfileExists,
  flushPartitionOutbox,
  pullCloudStateIntoPartition,
  resolveOutboxConflict,
} from "@/lib/os/cloud";
import type { OSState } from "@/lib/os/types";

const LOCAL_SUPABASE_URL =
  process.env["LOCAL_SUPABASE_URL"] ?? "http://127.0.0.1:54321";
const LOCAL_SUPABASE_ANON_KEY =
  process.env["LOCAL_SUPABASE_ANON_KEY"] ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const RUN_LIVE = process.env["RUN_LOCAL_SUPABASE_TESTS"] === "1";

describe.skipIf(!RUN_LIVE)(
  "LIVE Local Supabase End-to-End Auth, RLS, Outbox Sync & OCC Verification",
  () => {
    beforeEach(async () => {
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

    it("verifies Auth, core_profiles bootstrap, 10-table outbox sync, idempotency, OCC conflicts, RLS isolation, and cloud pull round-trip", async () => {
      // Hard safety guard: strictly forbid running against any non-local Supabase URL
      expect(
        LOCAL_SUPABASE_URL.startsWith("http://127.0.0.1:") ||
          LOCAL_SUPABASE_URL.startsWith("http://localhost:"),
      ).toBe(true);

      const suffix = generateUuidV4().slice(0, 8);
      const emailA = `yash-owner-${suffix}@example.com`;
      const emailB = `yash-other-${suffix}@example.com`;
      const password = `TestPass!${suffix}99`;

      const clientA = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );
      const clientB = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );

      // 1. Authenticate two separate identities (User A and User B)
      const signUpA = await clientA.auth.signUp({ email: emailA, password });
      expect(signUpA.error).toBeNull();
      expect(signUpA.data.user?.id).toBeDefined();
      const userA = { id: signUpA.data.user!.id, email: emailA };

      const signUpB = await clientB.auth.signUp({ email: emailB, password });
      expect(signUpB.error).toBeNull();
      expect(signUpB.data.user?.id).toBeDefined();
      const userB = { id: signUpB.data.user!.id, email: emailB };
      expect(userA.id).not.toBe(userB.id);

      // 2. Boot User A partition & create rich multi-domain OSState
      const bootA = await bootstrapPersistence(userA.id);
      const partitionA = bootA.partition!;

      const richStateA: OSState = syncPrioritiesWithProjects(
        migrateOSState({
          ...initialState,
          userName: "Yash Cloud Founder",
          plan: {
            context: {
              date: "2026-12-01",
              dayType: "Non-College Day",
              hours: 8,
              commitments: "Demo sync check at 4pm",
              energy: "High",
            },
            allocation: { 1: 4, 2: 2, 3: 2 },
            outcomes: {
              1: "Ship cloud persistence",
              2: "Verify local P2 isolation",
              3: "Confirm OCC",
            },
            approvedAt: "2026-12-01T08:30:00.000Z",
            tasks: [
              {
                id: "task-live-paused",
                priorityId: 1,
                projectId: "demo-killarity",
                title: "Verify live Supabase sync",
                duration: 45,
                timeBlock: "09:00–09:45",
                expectedOutput: "All 10 tables synced",
                successCriteria: "0 fatal errors",
                what: "Run live integration test",
                how: "Through apply_entity_mutation",
                where: "Local Supabase",
                kind: "measurable",
                selected: false,
                status: "paused",
                elapsedMs: 90_000,
                output: { Note: "Paused cleanly" },
                outcomeAchieved: false,
              },
            ],
          },
          periodReviews: [
            {
              id: "2026-W48",
              type: "weekly",
              startDate: "2026-11-23",
              endDate: "2026-11-29",
              daysIncluded: ["2026-11-23"],
              missingDaysCount: 6,
              totalPlannedHours: 40,
              totalActualHours: 40,
              hoursByPriority: { 1: 20, 2: 10, 3: 10 },
              plannedHoursByPriority: { 1: 20, 2: 10, 3: 10 },
              tasksPlannedTotal: 5,
              tasksDoneTotal: 5,
              taskCompletionRate: 100, // Tests NUMERIC(4,2) normalization fix!
              p2HoursWorkstreamA: 5,
              p2HoursWorkstreamB: 5,
              p2OutputsWorkstreamA: 1,
              p2OutputsWorkstreamB: 1,
              outcomesPlannedTotal: 5,
              outcomesAchievedTotal: 5,
              outcomesRate: 100,
              outcomesByPriority: {
                1: { planned: 2, achieved: 2 },
                2: { planned: 2, achieved: 2 },
                3: { planned: 1, achieved: 1 },
              },
              executiveSummary: "100% completion verified",
              keyOutputs: [],
              recurringBottlenecks: [],
              learningsSummary: [{ date: "2026-11-29", text: "OCC works" }],
              approvedImprovementIds: [],
              finalizedAt: "2026-11-29T21:00:00.000Z",
            },
          ],
          reviewSettings: {
            defaultPeriod: "history", // Tests SQL CHECK compatibility!
            weekStartDay: 1,
            trackP2WorkstreamSplits: true,
            minDataThresholdDays: 3,
            exportDateFormat: "YYYY-MM-DD",
            customViews: [],
          },
        }),
      );

      // 3. Persist & enqueue outbox for User A, then flush to live local Supabase
      const { queuedMutations } = await persistOSStateToPartition(
        partitionA,
        richStateA,
        { enqueueSync: true },
      );
      expect(queuedMutations).toBeGreaterThan(0);

      // First mutation call auto-provisions core_profiles and flushes all tables
      const flush1 = await flushPartitionOutbox(
        clientA,
        userA,
        partitionA,
        richStateA,
      );
      const remaining1 = await readOutboxMutations(partitionA.dbName);
      expect(remaining1).toEqual([]);
      expect(flush1.fatal).toBe(0);
      expect(flush1.conflicts).toBe(0);
      expect(flush1.retrying).toBe(0);
      expect(flush1.converged).toBeGreaterThan(0);

      // Outbox must now be empty
      expect(await readOutboxMutations(partitionA.dbName)).toHaveLength(0);

      // 4. Verify Idempotency (DUPLICATE response handled cleanly on replay)
      const entitiesA = await readAllEntities(partitionA.dbName);
      const projectA = entitiesA.find((e) => e.tableName === "core_projects")!;
      expect(projectA.serverRevision).toBe(1);

      const replayOpId = generateUuidV4();
      const rpc1 = await clientA.rpc("apply_entity_mutation", {
        p_operation_id: replayOpId,
        p_table_name: "core_projects",
        p_entity_id: projectA.entityId,
        p_expected_server_revision: 1,
        p_operation: "UPSERT",
        p_payload: { name: "Killarity Engine Rev 2" },
      });
      expect(rpc1.error).toBeNull();
      expect((rpc1.data as { status: string }).status).toBe("SUCCESS");

      const rpc2 = await clientA.rpc("apply_entity_mutation", {
        p_operation_id: replayOpId,
        p_table_name: "core_projects",
        p_entity_id: projectA.entityId,
        p_expected_server_revision: 1,
        p_operation: "UPSERT",
        p_payload: { name: "Killarity Engine Rev 2" },
      });
      expect(rpc2.error).toBeNull();
      expect((rpc2.data as { status: string }).status).toBe("DUPLICATE");

      // 5. Verify OCC Conflict Surfacing (local still thinks rev=1, server is at rev=2!)
      const staleOpId = generateUuidV4();
      await putOutboxMutation(partitionA.dbName, {
        operationId: staleOpId,
        partitionKey: partitionA.partitionKey,
        tableName: "core_projects",
        entityId: projectA.entityId,
        operation: "UPSERT",
        intent: "UPDATE",
        baseServerRevision: 1, // Stale! Server is now at revision 2
        baseServerData: projectA.baseServerData,
        rpcPayload: { name: "Offline Stale Edit" },
        status: "PENDING",
        retryCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const conflictFlush = await flushPartitionOutbox(
        clientA,
        userA,
        partitionA,
      );
      expect(conflictFlush.conflicts).toBe(1);
      expect(conflictFlush.converged).toBe(0);

      const outboxAfterConflict = await readOutboxMutations(partitionA.dbName);
      expect(outboxAfterConflict).toHaveLength(1);
      expect(outboxAfterConflict[0]!.status).toBe("CONFLICT_MANUAL");
      expect(
        outboxAfterConflict[0]!.conflictContext?.currentServerRevision,
      ).toBe(2);
      expect(
        outboxAfterConflict[0]!.conflictContext?.serverData?.["name"],
      ).toBe("Killarity Engine Rev 2");

      // Resolve conflict explicitly ("keep_local") -> converges cleanly at revision 3!
      const resolved = await resolveOutboxConflict(
        clientA,
        userA,
        partitionA,
        staleOpId,
        "keep_local",
      );
      expect(resolved.ok).toBe(true);
      expect(await readOutboxMutations(partitionA.dbName)).toHaveLength(0);

      // 6. Verify Strict Account Isolation & RLS with User B
      const profB = await ensureCoreProfileExists(clientB, userB);
      expect(profB.ok).toBe(true);
      const bootB = await bootstrapPersistence(userB.id);

      const pullB = await pullCloudStateIntoPartition(
        clientB,
        userB,
        bootB.partition!,
        bootB.osState,
      );
      expect(pullB.pulledRowsCount).toBe(0);

      // Direct PostgREST read as User B for User A's project returns 0 rows
      const intruderRead = await clientB
        .from("core_projects")
        .select("*")
        .eq("id", projectA.entityId);
      expect(intruderRead.error).toBeNull();
      expect(intruderRead.data).toHaveLength(0);

      // Attempting to delete User A's project via RPC as User B cannot touch User A's row
      const intruderDelete = await clientB.rpc("apply_entity_mutation", {
        p_operation_id: generateUuidV4(),
        p_table_name: "core_projects",
        p_entity_id: projectA.entityId,
        p_expected_server_revision: 3,
        p_operation: "DELETE",
        p_payload: {},
      });
      expect(intruderDelete.error).toBeNull();
      // User B sees ALREADY_DELETED for their own tenant scope, while User A's row survives intact!
      expect((intruderDelete.data as { action: string }).action).toBe(
        "ALREADY_DELETED",
      );
      const ownerVerify = await clientA
        .from("core_projects")
        .select("name, server_revision")
        .eq("id", projectA.entityId)
        .single();
      expect(ownerVerify.data?.name).toBe("Offline Stale Edit");
      expect(ownerVerify.data?.server_revision).toBe(3);

      // 7. Cloud Pull Round-Trip on a Fresh Second Device Partition for User A
      const device2Desc = await registerAndActivatePartition({
        ...buildPartitionDescriptor("device-2-uuid", userA.id),
        partitionKey: `device2:${userA.id}`,
        dbName: `yash_os_v1_device2_${userA.id}`,
      });
      const pullA = await pullCloudStateIntoPartition(
        clientA,
        userA,
        device2Desc,
        syncPrioritiesWithProjects(migrateOSState(initialState)),
      );
      expect(pullA.pulledRowsCount).toBeGreaterThan(0);
      expect(
        pullA.osState.projects.some((p) => p.name === "Offline Stale Edit"),
      ).toBe(true);
      expect(pullA.osState.plan?.context.commitments).toBe(
        "Demo sync check at 4pm",
      );
      const pulledTask = pullA.osState.plan?.tasks.find(
        (t) => t.title === "Verify live Supabase sync",
      );
      expect(pulledTask?.status).toBe("paused");
      expect(pulledTask?.selected).toBe(false);
      expect(pulledTask?.elapsedMs).toBe(90_000);
      expect(pulledTask?.what).toBe("Run live integration test");

      const pulledReview = pullA.osState.periodReviews?.find(
        (r) => r.id === "2026-W48",
      );
      expect(pulledReview?.taskCompletionRate).toBe(100);

      // 8. Server-Delete Anti-Resurrection Regression (Device A offline edit vs Device B cloud delete)
      // Delete the synced project on Device B (cloud) while Device A holds stale revision 3 locally
      const deviceBDeleteRes = await clientA.rpc("apply_entity_mutation", {
        p_operation_id: generateUuidV4(),
        p_table_name: "core_projects",
        p_entity_id: projectA.entityId,
        p_expected_server_revision: 3,
        p_operation: "DELETE",
        p_payload: {},
      });
      expect(deviceBDeleteRes.error).toBeNull();
      expect(
        (deviceBDeleteRes.data as { status: string; action: string }).status,
      ).toBe("SUCCESS");
      expect(
        (deviceBDeleteRes.data as { status: string; action: string }).action,
      ).toBe("DELETED");

      // Device A goes offline, edits the previously synced project, and queues stale UPDATE (rev 3)
      const staleResurrectOpId = generateUuidV4();
      await putOutboxMutation(partitionA.dbName, {
        operationId: staleResurrectOpId,
        partitionKey: partitionA.partitionKey,
        tableName: "core_projects",
        entityId: projectA.entityId,
        operation: "UPSERT",
        intent: "UPDATE",
        baseServerRevision: 3,
        baseServerData: projectA.baseServerData,
        rpcPayload: { name: "Zombie Project Title" },
        status: "PENDING",
        retryCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const zombieFlush = await flushPartitionOutbox(
        clientA,
        userA,
        partitionA,
      );
      expect(zombieFlush.conflicts).toBe(1);
      expect(zombieFlush.converged).toBe(0);

      // Confirm Postgres still has 0 rows for this project (never silently resurrected!)
      const checkAfterZombieFlush = await clientA
        .from("core_projects")
        .select("id")
        .eq("id", projectA.entityId);
      expect(checkAfterZombieFlush.error).toBeNull();
      expect(checkAfterZombieFlush.data).toHaveLength(0);

      const outboxZombie = await readOutboxMutations(partitionA.dbName);
      expect(outboxZombie).toHaveLength(1);
      expect(outboxZombie[0]!.status).toBe("CONFLICT_MANUAL");
      expect(outboxZombie[0]!.conflictContext?.kind).toBe("UPDATE_VS_DELETED");
      expect(
        outboxZombie[0]!.conflictContext?.currentServerRevision,
      ).toBeNull();
      expect(outboxZombie[0]!.conflictContext?.serverData).toBeNull();

      // Accept deletion on Device A ("keep_server") -> removes local IDB copy cleanly
      const acceptDelete = await resolveOutboxConflict(
        clientA,
        userA,
        partitionA,
        staleResurrectOpId,
        "keep_server",
      );
      expect(acceptDelete.ok).toBe(true);
      expect(acceptDelete.deletedLocally?.entityId).toBe(projectA.entityId);
      expect(await readOutboxMutations(partitionA.dbName)).toHaveLength(0);

      const entitiesAfterAcceptDelete = await readAllEntities(
        partitionA.dbName,
      );
      expect(
        entitiesAfterAcceptDelete.some((e) => e.entityId === projectA.entityId),
      ).toBe(false);

      // Device 2 also sees remote deletion removed when pulling cloud state
      const device2BeforePull = await readAllEntities(device2Desc.dbName);
      expect(
        device2BeforePull.some(
          (e) =>
            e.tableName === "core_projects" && e.entityId === projectA.entityId,
        ),
      ).toBe(true);
      const pullAfterDelete = await pullCloudStateIntoPartition(
        clientA,
        userA,
        device2Desc,
        pullA.osState,
      );
      expect(
        pullAfterDelete.osState.projects.map((p) => ({
          id: p.id,
          name: p.name,
        })),
      ).not.toContainEqual({
        id: projectA.entityId,
        name: "Offline Stale Edit",
      });
    }, 30_000);

    it("verifies live GoTrue TOTP enrollment, AAL2 unlock, AAL1 rejection, unenroll/re-enroll, and zero secret storage", async () => {
      const decodeBase32 = (raw: string): Buffer => {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        const clean = raw.toUpperCase().replace(/[^A-Z2-7]/g, "");
        let bits = 0;
        let value = 0;
        const out: number[] = [];
        for (const ch of clean) {
          value = (value << 5) | alphabet.indexOf(ch);
          bits += 5;
          if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
          }
        }
        return Buffer.from(out);
      };

      const generateTotp = (base32Secret: string, stepOffset = 0): string => {
        const key = decodeBase32(base32Secret);
        const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
        const buf = Buffer.alloc(8);
        buf.writeBigUInt64BE(BigInt(counter));
        const digest = createHmac("sha1", key).update(buf).digest();
        const offset = digest[digest.length - 1]! & 0x0f;
        const bin =
          ((digest[offset]! & 0x7f) << 24) |
          ((digest[offset + 1]! & 0xff) << 16) |
          ((digest[offset + 2]! & 0xff) << 8) |
          (digest[offset + 3]! & 0xff);
        return String(bin % 1_000_000).padStart(6, "0");
      };

      const suffix = generateUuidV4().slice(0, 8);
      const email = `totp-test-${suffix}@example.com`;
      const password = `TotpVault!${suffix}99`;

      const client1 = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );

      // 1. Create isolated test user & sign in
      const signUpRes = await client1.auth.signUp({ email, password });
      expect(signUpRes.error).toBeNull();
      expect(signUpRes.data.user?.id).toBeDefined();

      const signInRes = await client1.auth.signInWithPassword({
        email,
        password,
      });
      expect(signInRes.error).toBeNull();
      const userId = signInRes.data.user!.id;
      const userIdentity = { id: userId, email };

      const boot = await bootstrapPersistence(userId);
      const partition = boot.partition!;

      // 2. Enroll TOTP authenticator via live local GoTrue
      const enrollRes = await client1.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Test Phone Authenticator",
        issuer: "Yash OS",
      });
      expect(enrollRes.error).toBeNull();
      expect(enrollRes.data?.type).toBe("totp");
      const factorId = enrollRes.data!.id;
      const secret = enrollRes.data!.totp.secret;
      const otpUri = enrollRes.data!.totp.uri;
      expect(secret.length).toBeGreaterThanOrEqual(16);
      expect(otpUri).toContain("otpauth://totp/");

      // 3. Verify enrollment code -> 4. Account reaches AAL2
      const code1 = generateTotp(secret);
      const verifyEnroll = await client1.auth.mfa.challengeAndVerify({
        factorId,
        code: code1,
      });
      expect(verifyEnroll.error).toBeNull();

      const aalAfterEnroll =
        await client1.auth.mfa.getAuthenticatorAssuranceLevel();
      expect(aalAfterEnroll.error).toBeNull();
      expect(aalAfterEnroll.data?.currentLevel).toBe("aal2");
      expect(aalAfterEnroll.data?.nextLevel).toBe("aal2");

      // 5. Cloud sync & protected mutations succeed at AAL2
      const profRes = await ensureCoreProfileExists(client1, userIdentity);
      expect(profRes.ok).toBe(true);

      const mfaProjectId = generateUuidV4();
      const createAtAal2 = await client1.rpc("apply_entity_mutation", {
        p_operation_id: generateUuidV4(),
        p_table_name: "core_projects",
        p_entity_id: mfaProjectId,
        p_expected_server_revision: 0,
        p_operation: "UPSERT",
        p_payload: { name: "Protected Under AAL2", priority_id: 1 },
      });
      expect(createAtAal2.error).toBeNull();
      expect((createAtAal2.data as { status: string }).status).toBe("SUCCESS");

      const sessionsRes = await client1.rpc("get_my_active_sessions");
      expect(sessionsRes.error).toBeNull();
      expect(Array.isArray(sessionsRes.data)).toBe(true);
      expect((sessionsRes.data as unknown[]).length).toBeGreaterThanOrEqual(1);

      // Persist state locally and verify zero TOTP secret/URI leaks into LocalStorage or IndexedDB
      const localState = syncPrioritiesWithProjects(
        migrateOSState(initialState),
      );
      await persistOSStateToPartition(partition, localState, {
        enqueueSync: true,
      });
      const flushRes = await flushPartitionOutbox(
        client1,
        userIdentity,
        partition,
        localState,
      );
      expect(flushRes.fatal).toBe(0);
      expect(flushRes.converged).toBeGreaterThan(0);

      const idbDump = JSON.stringify(await readAllEntities(partition.dbName));
      expect(idbDump).not.toContain(secret);
      expect(idbDump).not.toContain("otpauth://totp/");
      if (typeof localStorage !== "undefined") {
        expect(JSON.stringify(localStorage)).not.toContain(secret);
        expect(JSON.stringify(localStorage)).not.toContain("otpauth://totp/");
      }

      // 6. Fresh AAL1 login while verified TOTP exists -> rejected at DB & RPC layer
      const clientAal1 = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );
      const aal1Login = await clientAal1.auth.signInWithPassword({
        email,
        password,
      });
      expect(aal1Login.error).toBeNull();

      const aal1Check =
        await clientAal1.auth.mfa.getAuthenticatorAssuranceLevel();
      expect(aal1Check.data?.currentLevel).toBe("aal1");
      expect(aal1Check.data?.nextLevel).toBe("aal2");

      // AAL1 cannot run apply_entity_mutation
      const aal1Mutation = await clientAal1.rpc("apply_entity_mutation", {
        p_operation_id: generateUuidV4(),
        p_table_name: "core_projects",
        p_entity_id: mfaProjectId,
        p_expected_server_revision: 1,
        p_operation: "UPSERT",
        p_payload: { name: "Blocked AAL1 Mutation" },
      });
      expect(aal1Mutation.error).not.toBeNull();
      expect(aal1Mutation.error?.message).toContain("aal2 required");

      // AAL1 cannot read protected rows via PostgREST RLS
      const aal1Read = await clientAal1
        .from("core_projects")
        .select("id, name")
        .eq("id", mfaProjectId);
      expect(aal1Read.error).toBeNull();
      expect(aal1Read.data).toHaveLength(0);

      // AAL1 cannot call get_my_active_sessions()
      const aal1Sessions = await clientAal1.rpc("get_my_active_sessions");
      expect(aal1Sessions.error).not.toBeNull();

      // AAL1 cannot unenroll verified MFA factor in GoTrue
      const aal1Unenroll = await clientAal1.auth.mfa.unenroll({ factorId });
      expect(aal1Unenroll.error).not.toBeNull();

      // Elevate clientAal1 -> AAL2 using valid TOTP (try current window or +1 if boundary)
      const elevateCode = generateTotp(secret);
      let elevate = await clientAal1.auth.mfa.challengeAndVerify({
        factorId,
        code: elevateCode,
      });
      if (elevate.error) {
        elevate = await clientAal1.auth.mfa.challengeAndVerify({
          factorId,
          code: generateTotp(secret, 1),
        });
      }
      expect(elevate.error).toBeNull();

      const aal2Read = await clientAal1
        .from("core_projects")
        .select("id, name")
        .eq("id", mfaProjectId);
      expect(aal2Read.error).toBeNull();
      expect(aal2Read.data).toHaveLength(1);
      expect(aal2Read.data![0]!.name).toBe("Protected Under AAL2");

      // 7. At AAL2, test factor removal and re-enrollment cleanly
      const unenrollAtAal2 = await clientAal1.auth.mfa.unenroll({ factorId });
      expect(unenrollAtAal2.error).toBeNull();

      const reEnroll = await clientAal1.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Replacement Phone TOTP",
        issuer: "Yash OS",
      });
      expect(reEnroll.error).toBeNull();
      const verifyReEnroll = await clientAal1.auth.mfa.challengeAndVerify({
        factorId: reEnroll.data!.id,
        code: generateTotp(reEnroll.data!.totp.secret),
      });
      expect(verifyReEnroll.error).toBeNull();

      const factorsAfterReEnroll = await clientAal1.auth.mfa.listFactors();
      expect(factorsAfterReEnroll.error).toBeNull();
      expect(factorsAfterReEnroll.data?.totp).toHaveLength(1);
      expect(factorsAfterReEnroll.data?.totp[0]?.friendly_name).toBe(
        "Replacement Phone TOTP",
      );

      // 8. Wrong password rejection & Backup Authenticator (2nd TOTP factor) workflow
      const wrongCreds = await createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      ).auth.signInWithPassword({ email, password: "WrongPassword!9999" });
      expect(wrongCreds.error).not.toBeNull();
      expect(wrongCreds.data.session).toBeNull();

      // Enroll a second independent Backup TOTP factor while AAL2
      const backupEnroll = await clientAal1.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Backup Vault TOTP",
        issuer: "Yash OS",
      });
      expect(backupEnroll.error).toBeNull();
      const backupId = backupEnroll.data!.id;
      const backupSecret = backupEnroll.data!.totp.secret;
      const verifyBackup = await clientAal1.auth.mfa.challengeAndVerify({
        factorId: backupId,
        code: generateTotp(backupSecret),
      });
      expect(verifyBackup.error).toBeNull();

      // Remove primary factor, then sign in on fresh device using ONLY Backup factor!
      const dropPrimary = await clientAal1.auth.mfa.unenroll({
        factorId: reEnroll.data!.id,
      });
      expect(dropPrimary.error).toBeNull();

      // 9. Option A Multi-Device Sessions (ASUS Laptop + Samsung Phone) & Scoped Revocation
      const clientAsus = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );
      const clientSamsung = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );

      await clientAsus.auth.signInWithPassword({ email, password });
      await clientAsus.auth.mfa.challengeAndVerify({
        factorId: backupId,
        code: generateTotp(backupSecret),
      });

      await clientSamsung.auth.signInWithPassword({ email, password });
      await clientSamsung.auth.mfa.challengeAndVerify({
        factorId: backupId,
        code: generateTotp(backupSecret),
      });

      const activeBeforeLocalOut = await clientAsus.rpc(
        "get_my_active_sessions",
      );
      expect(activeBeforeLocalOut.error).toBeNull();
      expect(
        (activeBeforeLocalOut.data as unknown[]).length,
      ).toBeGreaterThanOrEqual(2);

      // Manual Sign-Out on ASUS uses scope: 'local' -> MUST preserve Samsung session!
      const asusLocalOut = await clientAsus.auth.signOut({ scope: "local" });
      expect(asusLocalOut.error).toBeNull();

      const samsungStillValid = await clientSamsung
        .from("core_projects")
        .select("id, name")
        .eq("id", mfaProjectId);
      expect(samsungStillValid.error).toBeNull();
      expect(samsungStillValid.data).toHaveLength(1);

      const samsungRefresh = await clientSamsung.auth.refreshSession();
      expect(samsungRefresh.error).toBeNull();
      expect(samsungRefresh.data.session).not.toBeNull();

      // Re-sign-in ASUS, then Revoke Other Sessions (scope: 'others') -> ends Samsung, keeps ASUS!
      await clientAsus.auth.signInWithPassword({ email, password });
      await clientAsus.auth.mfa.challengeAndVerify({
        factorId: backupId,
        code: generateTotp(backupSecret),
      });

      const revokeOthers = await clientAsus.auth.signOut({ scope: "others" });
      expect(revokeOthers.error).toBeNull();

      const samsungAfterOthers = await clientSamsung.auth.refreshSession();
      expect(samsungAfterOthers.error).not.toBeNull();

      const asusSessionsAfterOthers = await clientAsus.rpc(
        "get_my_active_sessions",
      );
      expect(asusSessionsAfterOthers.error).toBeNull();
      expect((asusSessionsAfterOthers.data as unknown[]).length).toBe(1);

      // Global sign-out (scope: 'global') ends all remaining sessions
      await clientSamsung.auth.signInWithPassword({ email, password });
      await clientSamsung.auth.mfa.challengeAndVerify({
        factorId: backupId,
        code: generateTotp(backupSecret),
      });

      const globalOut = await clientAsus.auth.signOut({ scope: "global" });
      expect(globalOut.error).toBeNull();

      const asusAfterGlobal = await clientAsus.auth.refreshSession();
      expect(asusAfterGlobal.error).not.toBeNull();
      const samsungAfterGlobal = await clientSamsung.auth.refreshSession();
      expect(samsungAfterGlobal.error).not.toBeNull();

      // 10. Verify zero secret/token leakage in persisted app state
      const afterDump = JSON.stringify(await readAllEntities(partition.dbName));
      expect(afterDump).not.toContain(backupSecret);
      expect(afterDump).not.toContain(password);
      expect(afterDump).not.toContain(
        samsungRefresh.data.session!.access_token,
      );
      expect(afterDump).not.toContain(
        samsungRefresh.data.session!.refresh_token,
      );
    }, 45_000);

    it("verifies supported email change flow with Mailpit double confirmation & core_profiles email sync preserving UUID", async () => {
      const mailpitUrl = "http://127.0.0.1:54324";
      const localServiceRoleKey =
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

      const suffix = generateUuidV4().slice(0, 8);
      const oldEmail = `email-old-${suffix}@example.com`;
      const newEmail = `email-new-${suffix}@example.com`;
      const password = `StrongPass!${suffix}99`;

      const client = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: LOCAL_SUPABASE_ANON_KEY },
        { persistSession: false },
      );
      const admin = createSupabaseClientForConfig(
        { url: LOCAL_SUPABASE_URL, anonKey: localServiceRoleKey },
        { persistSession: false },
      );

      let disposableUserId: string | null = null;
      try {
        const signUp = await client.auth.signUp({ email: oldEmail, password });
        expect(signUp.error).toBeNull();
        disposableUserId = signUp.data.user!.id;

        // Bootstrap core_profiles and an owned project
        await ensureCoreProfileExists(client, {
          id: disposableUserId,
          email: oldEmail,
        });
        const projectId = generateUuidV4();
        const insertProj = await client.from("core_projects").insert({
          id: projectId,
          user_id: disposableUserId,
          name: "Email Transition Preserved Project",
          priority_id: 1,
          status: "active",
          lifecycle_phase: "idea_discovery",
          objective: "Must remain owned by same UUID",
          is_archived: false,
        });
        expect(insertProj.error).toBeNull();

        // Request supported email change
        const updateRes = await client.auth.updateUser({ email: newEmail });
        expect(updateRes.error).toBeNull();
        expect(updateRes.data.user!.id).toBe(disposableUserId);
        expect(updateRes.data.user!.email).toBe(oldEmail);
        expect(updateRes.data.user!.new_email).toBe(newEmail);

        // Locate both double-confirmation emails in local Mailpit
        const extractVerifyLink = async (
          recipientEmail: string,
        ): Promise<string> => {
          const listRes = await fetch(`${mailpitUrl}/api/v1/messages?limit=50`);
          expect(listRes.ok).toBe(true);
          const listJson = (await listRes.json()) as {
            messages: Array<{ ID: string; To: Array<{ Address: string }> }>;
          };
          const match = listJson.messages.find((m) =>
            m.To?.some(
              (to) => to.Address.toLowerCase() === recipientEmail.toLowerCase(),
            ),
          );
          expect(match).toBeDefined();
          const msgRes = await fetch(
            `${mailpitUrl}/api/v1/message/${match!.ID}`,
          );
          expect(msgRes.ok).toBe(true);
          const msgJson = (await msgRes.json()) as { HTML: string };
          const hrefMatch = msgJson.HTML.match(
            /href="([^"]*\/auth\/v1\/verify[^"]*)"/,
          );
          const verifyHref = hrefMatch?.[1];
          expect(verifyHref).toBeTruthy();
          return verifyHref!.replaceAll("&amp;", "&");
        };

        const oldEmailLink = await extractVerifyLink(oldEmail);
        const newEmailLink = await extractVerifyLink(newEmail);
        expect(oldEmailLink).not.toBe(newEmailLink);

        // Before clicking any confirmation link, update remains pending even with mailer_autoconfirm=true
        const beforeClick = await client.auth.refreshSession();
        expect(beforeClick.error).toBeNull();
        expect(beforeClick.data.user!.email).toBe(oldEmail);
        expect(beforeClick.data.user!.new_email).toBe(newEmail);

        // Click confirmation links (locally mailer_autoconfirm=true completes after first link; in production both are required)
        const firstClick = await fetch(oldEmailLink, { redirect: "manual" });
        expect([200, 301, 302, 303, 307, 308]).toContain(firstClick.status);
        let afterConfirm = await client.auth.refreshSession();
        expect(afterConfirm.error).toBeNull();
        if (afterConfirm.data.user!.email !== newEmail) {
          const secondClick = await fetch(newEmailLink, { redirect: "manual" });
          expect([200, 301, 302, 303, 307, 308]).toContain(secondClick.status);
          afterConfirm = await client.auth.refreshSession();
          expect(afterConfirm.error).toBeNull();
        }
        expect(afterConfirm.data.user!.id).toBe(disposableUserId);
        expect(afterConfirm.data.user!.email).toBe(newEmail);
        expect(afterConfirm.data.user!.new_email ?? null).toBeNull();

        // Sync core_profiles.email immediately and verify UUID + project ownership intact
        await ensureCoreProfileExists(client, {
          id: afterConfirm.data.user!.id,
          email: afterConfirm.data.user!.email ?? "",
          newEmail: afterConfirm.data.user!.new_email ?? null,
        });
        const profileRow = await client
          .from("core_profiles")
          .select("id, email")
          .eq("id", disposableUserId)
          .single();
        expect(profileRow.error).toBeNull();
        expect(profileRow.data!.id).toBe(disposableUserId);
        expect(profileRow.data!.email).toBe(newEmail);

        const ownedProject = await client
          .from("core_projects")
          .select("id, user_id, name")
          .eq("id", projectId)
          .single();
        expect(ownedProject.error).toBeNull();
        expect(ownedProject.data!.user_id).toBe(disposableUserId);
        expect(ownedProject.data!.name).toBe(
          "Email Transition Preserved Project",
        );
      } finally {
        if (disposableUserId) {
          await admin.auth.admin.deleteUser(disposableUserId);
        }
      }
    }, 30_000);
  },
);
