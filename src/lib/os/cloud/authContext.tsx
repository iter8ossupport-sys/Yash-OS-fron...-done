/**
 * Authentication, Single-Owner Security, Account Partitioning & Cloud Sync Context
 *
 * Bridges Supabase Auth (single verified owner, TOTP MFA / AAL2 enforcement,
 * password recovery, native session visibility & revocation) with OSProvider's
 * per-partition IndexedDB stores and the retryable OCC outbox sync engine.
 *
 * Strict security & persistence invariants:
 * - Zero silent claiming: anonymous local records are NEVER auto-assigned on sign-in.
 * - Zero OTP secrets persisted: TOTP secrets exist only transiently during enrollment.
 * - Cloud sync & mutations are gated on AAL2 whenever verified TOTP MFA exists.
 * - Switching accounts or logging out cleanly swaps IndexedDB partitions.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useOS } from "../store";
import {
  adoptAnonymousWorkspaceIntoAccount,
  getPartitionSyncMetrics,
  hasUnadoptedAnonymousWorkspaceData,
  inspectAnonymousWorkspaceSummary,
  readOutboxMutations,
  type AnonymousWorkspaceSummary,
  type MigrationRecordCounts,
  type OutboxMutationRecord,
} from "../persistence";
import {
  ensureCoreProfileExists,
  syncCoreProfile,
  type AuthUserIdentity,
} from "./profileBootstrap";
import {
  formatTotpQrDataUrl,
  isPublicSignupAllowed,
  normalizeTotpCode,
  validateStrongPassword,
} from "./securityPolicy";
import {
  getSupabaseClient,
  getSupabaseConfigurationStatus,
  type SupabaseConfigStatus,
} from "./supabaseClient";
import {
  flushPartitionOutbox,
  pullCloudStateIntoPartition,
  resolveOutboxConflict,
} from "./syncEngine";

export type SyncStatus =
  | "unconfigured"
  | "local_only"
  | "mfa_required"
  | "idle"
  | "syncing"
  | "synced"
  | "conflict"
  | "error";

export type AssuranceLevel = "aal1" | "aal2";

export interface TotpFactorSummary {
  readonly id: string;
  readonly friendlyName: string;
  readonly status: "verified" | "unverified";
  readonly createdAt?: string | undefined;
}

export interface TotpEnrollmentPayload {
  readonly factorId: string;
  readonly qrCodeDataUrl: string;
  readonly secret: string;
  readonly uri: string;
}

export interface ActiveSessionInfo {
  readonly sessionId: string;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly aal: string | null;
  readonly userAgent: string | null;
  readonly ipAddress: string | null;
  readonly isCurrent: boolean;
}

export interface PendingAdoptionInfo {
  readonly counts: MigrationRecordCounts;
}

export interface AuthSyncContextValue {
  readonly isConfigured: boolean;
  readonly cloudConfigStatus: SupabaseConfigStatus;
  readonly publicSignupEnabled: boolean;
  readonly user: AuthUserIdentity | null;
  readonly authLoading: boolean;
  readonly syncStatus: SyncStatus;
  readonly syncError: string | null;
  readonly lastSyncedAt: string | null;
  readonly pendingCount: number;
  readonly conflicts: OutboxMutationRecord[];
  readonly failedCount: number;
  readonly pendingAdoption: PendingAdoptionInfo | null;
  readonly anonymousSummary: AnonymousWorkspaceSummary | null;
  readonly aalLevel: AssuranceLevel | null;
  readonly nextAalLevel: AssuranceLevel | null;
  readonly mfaFactors: TotpFactorSummary[];
  readonly mfaRequired: boolean;
  readonly passwordRecoveryPending: boolean;
  readonly activeSessions: ActiveSessionInfo[];
  readonly sessionsLoading: boolean;
  signIn: (
    email: string,
    password: string,
  ) => Promise<{
    ok: boolean;
    mfaRequired?: boolean | undefined;
    error?: string | undefined;
  }>;
  signUp: (
    email: string,
    password: string,
  ) => Promise<{
    ok: boolean;
    needsEmailConfirmation?: boolean | undefined;
    error?: string | undefined;
  }>;
  signOut: () => Promise<void>;
  enrollTotp: (friendlyName?: string) => Promise<{
    ok: boolean;
    enrollment?: TotpEnrollmentPayload | undefined;
    error?: string | undefined;
  }>;
  verifyTotpCode: (
    factorId: string,
    code: string,
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
  unenrollMfaFactor: (
    factorId: string,
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
  sendPasswordReset: (
    email: string,
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
  completePasswordUpdate: (
    newPassword: string,
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
  requestEmailChange: (
    newEmail: string,
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
  refreshSecurityState: () => Promise<void>;
  revokeOtherSessions: () => Promise<{
    ok: boolean;
    error?: string | undefined;
  }>;
  signOutAllDevices: () => Promise<{ ok: boolean; error?: string | undefined }>;
  adoptAnonymousData: () => Promise<{
    ok: boolean;
    error?: string | undefined;
  }>;
  dismissAdoption: () => void;
  syncNow: () => Promise<void>;
  resolveConflict: (
    operationId: string,
    resolution: "keep_server" | "keep_local",
  ) => Promise<{ ok: boolean; error?: string | undefined }>;
}

const AuthSyncContext = createContext<AuthSyncContextValue | null>(null);

function normalizeAal(raw: unknown): AssuranceLevel | null {
  if (raw === "aal2") return "aal2";
  if (raw === "aal1") return "aal1";
  return null;
}

function toAuthIdentity(user: {
  id: string;
  email?: string | null;
  new_email?: string | null;
  email_confirmed_at?: string | null;
}): AuthUserIdentity | null {
  if (!user.email) return null;
  return {
    id: user.id,
    email: user.email,
    newEmail: user.new_email ?? null,
    emailConfirmedAt: user.email_confirmed_at ?? null,
  };
}

export function AuthSyncProvider({
  children,
  supabaseClientOverride,
}: {
  children: ReactNode;
  supabaseClientOverride?: SupabaseClient | null | undefined;
}) {
  const {
    state,
    partition,
    switchAccountPartition,
    replaceStateWithoutSync,
    registerSyncQueuedListener,
  } = useOS();

  const supabase =
    supabaseClientOverride !== undefined
      ? supabaseClientOverride
      : getSupabaseClient();
  const isConfigured = supabase !== null;
  const cloudConfigStatus: SupabaseConfigStatus =
    supabaseClientOverride !== undefined
      ? {
          configured: supabaseClientOverride !== null,
          reason: supabaseClientOverride !== null ? "ok" : "missing",
          endpointHost: supabaseClientOverride !== null ? "supabase" : null,
          isLocalEndpoint: false,
        }
      : getSupabaseConfigurationStatus();
  const publicSignupEnabled = isPublicSignupAllowed();

  const [user, setUser] = useState<AuthUserIdentity | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(isConfigured);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    isConfigured ? "local_only" : "unconfigured",
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflicts, setConflicts] = useState<OutboxMutationRecord[]>([]);
  const [failedCount, setFailedCount] = useState(0);
  const [pendingAdoption, setPendingAdoption] =
    useState<PendingAdoptionInfo | null>(null);
  const [anonymousSummary, setAnonymousSummary] =
    useState<AnonymousWorkspaceSummary | null>(null);

  const [aalLevel, setAalLevel] = useState<AssuranceLevel | null>(null);
  const [nextAalLevel, setNextAalLevel] = useState<AssuranceLevel | null>(null);
  const [mfaFactors, setMfaFactors] = useState<TotpFactorSummary[]>([]);
  const [passwordRecoveryPending, setPasswordRecoveryPending] = useState(false);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const partitionRef = useRef(partition);
  partitionRef.current = partition;
  const userRef = useRef(user);
  userRef.current = user;
  const clientRef = useRef<SupabaseClient | null>(supabase);
  clientRef.current = supabase;
  const mfaRequiredRef = useRef<boolean>(false);
  const syncingRef = useRef(false);
  const pulledOnceForUserRef = useRef<string | null>(null);

  const verifiedFactors = mfaFactors.filter((f) => f.status === "verified");
  const mfaRequired = Boolean(
    user &&
    (verifiedFactors.length > 0 || nextAalLevel === "aal2") &&
    aalLevel !== "aal2",
  );
  mfaRequiredRef.current = mfaRequired;

  const resolveActiveClient = useCallback(
    () =>
      supabaseClientOverride !== undefined
        ? supabaseClientOverride
        : getSupabaseClient(),
    [supabaseClientOverride],
  );

  const loadAssuranceAndFactors = useCallback(
    async (client: SupabaseClient) => {
      let currentAal: AssuranceLevel | null = "aal1";
      let nextAal: AssuranceLevel | null = "aal1";
      let factorsList: TotpFactorSummary[] = [];

      if (client.auth.mfa) {
        const [aalRes, factorsRes] = await Promise.all([
          client.auth.mfa.getAuthenticatorAssuranceLevel().catch(() => null),
          client.auth.mfa.listFactors().catch(() => null),
        ]);

        if (aalRes && !aalRes.error && aalRes.data) {
          currentAal = normalizeAal(aalRes.data.currentLevel) ?? "aal1";
          nextAal = normalizeAal(aalRes.data.nextLevel) ?? currentAal;
        }

        if (factorsRes && !factorsRes.error && factorsRes.data) {
          factorsList = (factorsRes.data.all ?? [])
            .filter((f) => f.factor_type === "totp")
            .map((f) => ({
              id: f.id,
              friendlyName: f.friendly_name || "Phone Authenticator",
              status: f.status === "verified" ? "verified" : "unverified",
              createdAt: f.created_at,
            }));
        }
      }

      const hasVerified = factorsList.some((f) => f.status === "verified");
      const requiresChallenge =
        (hasVerified || nextAal === "aal2") && currentAal !== "aal2";

      setAalLevel(currentAal);
      setNextAalLevel(nextAal);
      setMfaFactors(factorsList);
      mfaRequiredRef.current = requiresChallenge;

      return {
        currentAal,
        nextAal,
        factorsList,
        requiresChallenge,
      };
    },
    [],
  );

  const loadActiveSessions = useCallback(async (client: SupabaseClient) => {
    setSessionsLoading(true);
    try {
      const { data, error } = await client.rpc("get_my_active_sessions");
      if (error || !Array.isArray(data)) {
        setActiveSessions([]);
        return;
      }
      setActiveSessions(
        data.map((row: Record<string, unknown>) => ({
          sessionId: String(row["session_id"] ?? ""),
          createdAt:
            typeof row["created_at"] === "string" ? row["created_at"] : null,
          updatedAt:
            typeof row["updated_at"] === "string" ? row["updated_at"] : null,
          aal: typeof row["aal"] === "string" ? row["aal"] : null,
          userAgent:
            typeof row["user_agent"] === "string" ? row["user_agent"] : null,
          ipAddress:
            typeof row["ip_address"] === "string" ? row["ip_address"] : null,
          isCurrent: Boolean(row["is_current"]),
        })),
      );
    } catch {
      setActiveSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const refreshOutboxIndicators = useCallback(
    async (explicitPartition?: typeof partition) => {
      const activePartition =
        explicitPartition !== undefined
          ? explicitPartition
          : partitionRef.current;
      if (!activePartition) {
        setPendingCount(0);
        setConflicts([]);
        setFailedCount(0);
        return;
      }
      const [metrics, outbox] = await Promise.all([
        getPartitionSyncMetrics(activePartition),
        readOutboxMutations(activePartition.dbName),
      ]);
      setPendingCount(metrics.pendingOutboxCount);
      setFailedCount(metrics.failedCount);
      const manualConflicts = outbox.filter(
        (m) => m.status === "CONFLICT_MANUAL",
      );
      setConflicts(manualConflicts);
      if (manualConflicts.length > 0 && !mfaRequiredRef.current) {
        setSyncStatus("conflict");
      }
    },
    [],
  );

  const syncNow = useCallback(async () => {
    const client = resolveActiveClient();
    const activeUser = userRef.current;
    const activePartition = partitionRef.current;
    if (!client || !activeUser || !activePartition) return;
    if (activePartition.kind !== "authenticated") return;
    if (mfaRequiredRef.current) {
      setSyncStatus("mfa_required");
      setSyncError(
        "Enter your 6-digit authenticator code (AAL2) to sync with cloud.",
      );
      return;
    }
    if (syncingRef.current) return;

    syncingRef.current = true;
    setSyncStatus("syncing");
    setSyncError(null);
    try {
      if (pulledOnceForUserRef.current !== activeUser.id) {
        const initialPull = await pullCloudStateIntoPartition(
          client,
          activeUser,
          activePartition,
          stateRef.current,
        );
        pulledOnceForUserRef.current = activeUser.id;
        if (initialPull.pulledRowsCount > 0) {
          stateRef.current = initialPull.osState;
          replaceStateWithoutSync(initialPull.osState);
        }
      } else {
        await syncCoreProfile(client, activeUser, stateRef.current);
      }
      const report = await flushPartitionOutbox(
        client,
        activeUser,
        activePartition,
        stateRef.current,
      );
      const pulled = await pullCloudStateIntoPartition(
        client,
        activeUser,
        activePartition,
        stateRef.current,
      );
      pulledOnceForUserRef.current = activeUser.id;
      if (pulled.pulledRowsCount > 0) {
        replaceStateWithoutSync(pulled.osState);
      }
      await refreshOutboxIndicators();
      setLastSyncedAt(new Date().toISOString());
      if (report.conflicts > 0) {
        setSyncStatus("conflict");
      } else if (report.fatal > 0) {
        setSyncStatus("error");
        setSyncError(`${report.fatal} mutation(s) failed validation.`);
      } else {
        setSyncStatus("synced");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Cloud sync failed.";
      if (/aal2 required/i.test(msg)) {
        await loadAssuranceAndFactors(client);
        setSyncStatus("mfa_required");
        setSyncError(
          "Two-factor verification (AAL2) is required before cloud sync.",
        );
      } else if (
        /jwt.*expired|session.*not.*found|invalid.*refresh.*token/i.test(msg)
      ) {
        await client.auth.signOut({ scope: "local" }).catch(() => undefined);
        setUser(null);
        userRef.current = null;
        setSyncStatus("local_only");
        setSyncError(
          "Cloud session expired or was revoked — sign in again (local workspace remains intact).",
        );
      } else {
        setSyncError(msg);
        setSyncStatus("error");
      }
    } finally {
      syncingRef.current = false;
    }
  }, [
    loadAssuranceAndFactors,
    refreshOutboxIndicators,
    replaceStateWithoutSync,
    resolveActiveClient,
  ]);

  // Trigger background flush whenever OSProvider queues new authenticated mutations (only if AAL2 satisfied)
  useEffect(() => {
    if (!isConfigured || !user || mfaRequired) {
      registerSyncQueuedListener(null);
      return;
    }
    registerSyncQueuedListener(() => {
      void refreshOutboxIndicators().then(() => {
        if (
          !mfaRequiredRef.current &&
          (typeof navigator === "undefined" || navigator.onLine !== false)
        ) {
          void syncNow();
        }
      });
    });
    return () => registerSyncQueuedListener(null);
  }, [
    isConfigured,
    user,
    mfaRequired,
    registerSyncQueuedListener,
    refreshOutboxIndicators,
    syncNow,
  ]);

  // Listen for browser online recovery
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !isConfigured ||
      !user ||
      mfaRequired
    ) {
      return;
    }
    const handleOnline = () => {
      void syncNow();
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [isConfigured, user, mfaRequired, syncNow]);

  const activateAuthenticatedUser = useCallback(
    async (identity: AuthUserIdentity) => {
      userRef.current = identity;
      const nextPartition = await switchAccountPartition(identity.id);
      partitionRef.current = nextPartition;
      const client = resolveActiveClient();

      let requiresChallenge = false;
      if (client) {
        const assurance = await loadAssuranceAndFactors(client);
        requiresChallenge = assurance.requiresChallenge;
        setUser(identity);

        if (requiresChallenge) {
          pulledOnceForUserRef.current = null;
          setActiveSessions([]);
          setSyncStatus("mfa_required");
          setSyncError(null);
        } else {
          await ensureCoreProfileExists(client, identity, stateRef.current);
          if (nextPartition && nextPartition.kind === "authenticated") {
            try {
              const pulled = await pullCloudStateIntoPartition(
                client,
                identity,
                nextPartition,
                stateRef.current,
              );
              pulledOnceForUserRef.current = identity.id;
              if (pulled.pulledRowsCount > 0) {
                replaceStateWithoutSync(pulled.osState);
              }
              setSyncStatus("synced");
              setLastSyncedAt(new Date().toISOString());
            } catch {
              pulledOnceForUserRef.current = null;
              setSyncStatus("idle");
            }
          }
          await loadActiveSessions(client);
        }
      } else {
        setUser(identity);
        setSyncStatus("idle");
      }

      const [adoptionCheck, anonSum] = await Promise.all([
        hasUnadoptedAnonymousWorkspaceData(identity.id),
        inspectAnonymousWorkspaceSummary().catch(() => null),
      ]);
      setAnonymousSummary(anonSum);
      if (adoptionCheck.hasData && adoptionCheck.counts) {
        setPendingAdoption({ counts: adoptionCheck.counts });
      } else {
        setPendingAdoption(null);
      }
      await refreshOutboxIndicators(nextPartition);
      return { mfaRequired: requiresChallenge };
    },
    [
      loadActiveSessions,
      loadAssuranceAndFactors,
      refreshOutboxIndicators,
      replaceStateWithoutSync,
      resolveActiveClient,
      switchAccountPartition,
    ],
  );

  // Restore existing Supabase session on boot & listen for auth state / recovery events
  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    let active = true;

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return;
        const sessionUser = data.session?.user;
        const identity = sessionUser ? toAuthIdentity(sessionUser) : null;
        if (!identity) {
          setUser(null);
          setAalLevel(null);
          setNextAalLevel(null);
          setMfaFactors([]);
          setActiveSessions([]);
          setSyncStatus("local_only");
          return;
        }

        // Validate server-side session health when online (handles remote revocation immediately)
        const online =
          typeof navigator === "undefined" || navigator.onLine !== false;
        if (online && typeof supabase.auth.getUser === "function") {
          try {
            const userCheck = await supabase.auth.getUser();
            if (!active) return;
            const err = userCheck.error as
              | { status?: number; code?: string; message?: string }
              | null
              | undefined;
            const isExplicitAuthRejection = Boolean(
              err &&
              (err.status === 401 ||
                err.status === 403 ||
                err.code === "session_not_found" ||
                err.code === "user_not_found" ||
                /session.*not.*found|revoked|invalid.*jwt|jwt.*expired/i.test(
                  err.message ?? "",
                )),
            );
            if (isExplicitAuthRejection) {
              await supabase.auth
                .signOut({ scope: "local" })
                .catch(() => undefined);
              setUser(null);
              setAalLevel(null);
              setNextAalLevel(null);
              setMfaFactors([]);
              setActiveSessions([]);
              setSyncError(
                "Cloud session expired or was revoked — sign in again (local workspace remains intact).",
              );
              setSyncStatus("local_only");
              return;
            }
          } catch {
            // Network unavailable: keep cached offline session cleanly
          }
        }

        await activateAuthenticatedUser(identity);
      })
      .catch(() => {
        if (active) setSyncStatus("local_only");
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (!active) return;
        if (event === "PASSWORD_RECOVERY") {
          setPasswordRecoveryPending(true);
        }
        const identity = session?.user ? toAuthIdentity(session.user) : null;
        if (identity) {
          if (userRef.current?.id !== identity.id || event === "USER_UPDATED") {
            await activateAuthenticatedUser(identity);
          }
        } else if (userRef.current !== null) {
          pulledOnceForUserRef.current = null;
          setUser(null);
          setAalLevel(null);
          setNextAalLevel(null);
          setMfaFactors([]);
          setActiveSessions([]);
          setPasswordRecoveryPending(false);
          setPendingAdoption(null);
          setConflicts([]);
          setPendingCount(0);
          setFailedCount(0);
          setSyncStatus("local_only");
          await switchAccountPartition(null);
        }
      },
    );

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, activateAuthenticatedUser, switchAccountPartition]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const client = resolveActiveClient();
      if (!client) {
        return { ok: false, error: "Supabase is not configured." };
      }
      if (!email.trim() || !password) {
        return { ok: false, error: "Enter your email and password." };
      }
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      const identity = data.user ? toAuthIdentity(data.user) : null;
      if (error || !identity) {
        return { ok: false, error: error?.message ?? "Sign-in failed." };
      }
      const activated = await activateAuthenticatedUser(identity);
      return { ok: true, mfaRequired: activated.mfaRequired };
    },
    [activateAuthenticatedUser, resolveActiveClient],
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      const client = resolveActiveClient();
      if (!client) {
        return { ok: false, error: "Supabase is not configured." };
      }
      if (!isPublicSignupAllowed()) {
        return {
          ok: false,
          error:
            "Public signup is disabled in single-owner mode. Provision the owner account via Supabase Auth or enable VITE_ALLOW_PUBLIC_SIGNUP=true during initial setup.",
        };
      }
      const pwCheck = validateStrongPassword(password);
      if (!pwCheck.valid) {
        return { ok: false, error: pwCheck.error };
      }
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
      });
      if (error) {
        return { ok: false, error: error.message };
      }
      const identity = data.session?.user
        ? toAuthIdentity(data.session.user)
        : null;
      if (identity) {
        await activateAuthenticatedUser(identity);
        return { ok: true, needsEmailConfirmation: false };
      }
      return { ok: true, needsEmailConfirmation: true };
    },
    [activateAuthenticatedUser, resolveActiveClient],
  );

  const clearLocalAuthState = useCallback(async () => {
    setUser(null);
    userRef.current = null;
    setAalLevel(null);
    setNextAalLevel(null);
    setMfaFactors([]);
    setActiveSessions([]);
    setPasswordRecoveryPending(false);
    pulledOnceForUserRef.current = null;
    mfaRequiredRef.current = false;
    setPendingAdoption(null);
    setAnonymousSummary(null);
    setConflicts([]);
    setPendingCount(0);
    setFailedCount(0);
    setSyncError(null);
    setSyncStatus(isConfigured ? "local_only" : "unconfigured");
    await switchAccountPartition(null);
  }, [isConfigured, switchAccountPartition]);

  // Option A: Manual sign-out ends ONLY the current browser/device session
  const signOut = useCallback(async () => {
    const client = resolveActiveClient();
    if (client) {
      await client.auth.signOut({ scope: "local" });
    }
    await clearLocalAuthState();
  }, [clearLocalAuthState, resolveActiveClient]);

  const refreshSecurityState = useCallback(async () => {
    const client = resolveActiveClient();
    if (!client || !userRef.current) return;
    const assurance = await loadAssuranceAndFactors(client);
    if (!assurance.requiresChallenge) {
      await loadActiveSessions(client);
    }
  }, [loadActiveSessions, loadAssuranceAndFactors, resolveActiveClient]);

  const enrollTotp = useCallback(
    async (friendlyName?: string) => {
      const client = resolveActiveClient();
      if (!client || !userRef.current) {
        return { ok: false, error: "Sign in before enrolling TOTP MFA." };
      }
      const targetName = friendlyName?.trim() || "Phone Authenticator";

      // Clean up abandoned/stale unverified factors so interrupted enrollment never blocks retry
      if (client.auth.mfa) {
        const existing = await client.auth.mfa.listFactors().catch(() => null);
        const staleUnverified = (existing?.data?.all ?? []).filter(
          (f) => f.factor_type === "totp" && f.status === "unverified",
        );
        for (const stale of staleUnverified) {
          await client.auth.mfa
            .unenroll({ factorId: stale.id })
            .catch(() => undefined);
        }
      }

      const { data, error } = await client.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: targetName,
        issuer: "Yash OS",
      });
      if (error || !data || data.type !== "totp") {
        return {
          ok: false,
          error: error?.message ?? "Unable to initialize TOTP MFA enrollment.",
        };
      }
      await loadAssuranceAndFactors(client);
      return {
        ok: true,
        enrollment: {
          factorId: data.id,
          qrCodeDataUrl: formatTotpQrDataUrl(data.totp.qr_code),
          secret: data.totp.secret,
          uri: data.totp.uri,
        },
      };
    },
    [loadAssuranceAndFactors, resolveActiveClient],
  );

  const verifyTotpCode = useCallback(
    async (factorId: string, code: string) => {
      const client = resolveActiveClient();
      const activeUser = userRef.current;
      if (!client || !activeUser) {
        return { ok: false, error: "Not authenticated." };
      }
      const normalized = normalizeTotpCode(code);
      if (!/^\d{6}$/.test(normalized)) {
        return {
          ok: false,
          error: "Enter a valid 6-digit authenticator code.",
        };
      }
      const { error } = await client.auth.mfa.challengeAndVerify({
        factorId,
        code: normalized,
      });
      if (error) {
        return { ok: false, error: error.message };
      }

      const assurance = await loadAssuranceAndFactors(client);
      if (assurance.currentAal !== "aal2" || assurance.requiresChallenge) {
        return {
          ok: false,
          error:
            "Session did not reach AAL2 verification. Wait for a fresh 6-digit authenticator code and try again.",
        };
      }
      setSyncError(null);
      await ensureCoreProfileExists(client, activeUser, stateRef.current);
      await loadActiveSessions(client);
      await syncNow();
      return { ok: true };
    },
    [loadActiveSessions, loadAssuranceAndFactors, resolveActiveClient, syncNow],
  );

  const unenrollMfaFactor = useCallback(
    async (factorId: string) => {
      const client = resolveActiveClient();
      if (!client || !userRef.current) {
        return { ok: false, error: "Not authenticated." };
      }
      const assuranceBefore = await loadAssuranceAndFactors(client);
      if (assuranceBefore.requiresChallenge) {
        return {
          ok: false,
          error:
            "Verify your current TOTP code (AAL2) before removing MFA factors.",
        };
      }
      const { error } = await client.auth.mfa.unenroll({ factorId });
      if (error) {
        return { ok: false, error: error.message };
      }
      const assuranceAfter = await loadAssuranceAndFactors(client);
      if (assuranceAfter.requiresChallenge) {
        pulledOnceForUserRef.current = null;
        setActiveSessions([]);
        setSyncStatus("mfa_required");
      }
      return { ok: true };
    },
    [loadAssuranceAndFactors, resolveActiveClient],
  );

  const sendPasswordReset = useCallback(
    async (email: string) => {
      const client = resolveActiveClient();
      if (!client) {
        return { ok: false, error: "Supabase is not configured." };
      }
      const trimmed = email.trim();
      if (!trimmed) {
        return { ok: false, error: "Enter your verified owner email address." };
      }
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/settings?section=security`
          : undefined;
      const { error } = await client.auth.resetPasswordForEmail(
        trimmed,
        redirectTo ? { redirectTo } : undefined,
      );
      if (error) {
        return { ok: false, error: error.message };
      }
      return { ok: true };
    },
    [resolveActiveClient],
  );

  const completePasswordUpdate = useCallback(
    async (newPassword: string) => {
      const client = resolveActiveClient();
      if (!client) {
        return { ok: false, error: "Supabase is not configured." };
      }
      const pwCheck = validateStrongPassword(newPassword);
      if (!pwCheck.valid) {
        return { ok: false, error: pwCheck.error };
      }
      // GoTrue requires AAL2 when verified MFA factors exist before updating password/email
      if (userRef.current && client.auth.mfa) {
        const assurance = await loadAssuranceAndFactors(client);
        if (assurance.requiresChallenge) {
          return {
            ok: false,
            error:
              "Enter your 6-digit phone TOTP code (AAL2) first before saving a new password.",
          };
        }
      }
      const { data, error } = await client.auth.updateUser({
        password: newPassword,
      });
      if (error) {
        return { ok: false, error: error.message };
      }
      setPasswordRecoveryPending(false);
      if (data.user) {
        const identity = toAuthIdentity(data.user);
        if (identity) {
          await activateAuthenticatedUser(identity);
        }
      }
      return { ok: true };
    },
    [activateAuthenticatedUser, loadAssuranceAndFactors, resolveActiveClient],
  );

  const requestEmailChange = useCallback(
    async (newEmail: string) => {
      const client = resolveActiveClient();
      const activeUser = userRef.current;
      if (!client || !activeUser) {
        return {
          ok: false,
          error: "Sign in before changing your account email.",
        };
      }
      const trimmed = newEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        return { ok: false, error: "Enter a valid email address." };
      }
      if (trimmed === activeUser.email.toLowerCase()) {
        return {
          ok: false,
          error: "New email matches your current active email.",
        };
      }
      if (client.auth.mfa) {
        const assurance = await loadAssuranceAndFactors(client);
        if (assurance.requiresChallenge) {
          return {
            ok: false,
            error:
              "Enter your 6-digit phone TOTP code (AAL2) before changing your email.",
          };
        }
      }
      const emailRedirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/settings?section=security`
          : undefined;
      const { data, error } = await client.auth.updateUser(
        { email: trimmed },
        emailRedirectTo ? { emailRedirectTo } : undefined,
      );
      if (error) {
        return { ok: false, error: error.message };
      }
      if (data.user) {
        const identity = toAuthIdentity(data.user);
        if (identity) {
          userRef.current = identity;
          setUser(identity);
        }
      }
      return { ok: true };
    },
    [loadAssuranceAndFactors, resolveActiveClient],
  );

  const revokeOtherSessions = useCallback(async () => {
    const client = resolveActiveClient();
    if (!client || !userRef.current) {
      return { ok: false, error: "Not authenticated." };
    }
    if (mfaRequiredRef.current) {
      return {
        ok: false,
        error: "Verify your TOTP code (AAL2) before revoking sessions.",
      };
    }
    const { error } = await client.auth.signOut({ scope: "others" });
    if (error) {
      return { ok: false, error: error.message };
    }
    await loadActiveSessions(client);
    return { ok: true };
  }, [loadActiveSessions, resolveActiveClient]);

  const signOutAllDevices = useCallback(async () => {
    const client = resolveActiveClient();
    if (!client) {
      return { ok: false, error: "Supabase is not configured." };
    }
    const { error } = await client.auth.signOut({ scope: "global" });
    if (error) {
      return { ok: false, error: error.message };
    }
    await clearLocalAuthState();
    return { ok: true };
  }, [clearLocalAuthState, resolveActiveClient]);

  const adoptAnonymousData = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) return { ok: false, error: "Not authenticated." };
    try {
      const adopted = await adoptAnonymousWorkspaceIntoAccount(activeUser.id);
      replaceStateWithoutSync(adopted.osState);
      setPendingAdoption(null);
      const updatedSummary = await inspectAnonymousWorkspaceSummary().catch(
        () => null,
      );
      setAnonymousSummary(updatedSummary);
      await refreshOutboxIndicators();
      if (!mfaRequiredRef.current) {
        void syncNow();
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to import local workspace.",
      };
    }
  }, [replaceStateWithoutSync, refreshOutboxIndicators, syncNow]);

  const dismissAdoption = useCallback(() => {
    setPendingAdoption(null);
  }, []);

  const resolveConflict = useCallback(
    async (operationId: string, resolution: "keep_server" | "keep_local") => {
      const client = resolveActiveClient();
      const activeUser = userRef.current;
      const activePartition = partitionRef.current;
      if (!client || !activeUser || !activePartition) {
        return { ok: false, error: "Not signed in." };
      }
      if (mfaRequiredRef.current) {
        return {
          ok: false,
          error:
            "Verify your TOTP code (AAL2) before resolving cloud conflicts.",
        };
      }
      const res = await resolveOutboxConflict(
        client,
        activeUser,
        activePartition,
        operationId,
        resolution,
      );
      if (res.ok) {
        const pulled = await pullCloudStateIntoPartition(
          client,
          activeUser,
          activePartition,
          stateRef.current,
        );
        replaceStateWithoutSync(pulled.osState);
        await refreshOutboxIndicators();
      }
      return res;
    },
    [refreshOutboxIndicators, replaceStateWithoutSync, resolveActiveClient],
  );

  return (
    <AuthSyncContext.Provider
      value={{
        isConfigured,
        cloudConfigStatus,
        publicSignupEnabled,
        user,
        authLoading,
        syncStatus,
        syncError,
        lastSyncedAt,
        pendingCount,
        conflicts,
        failedCount,
        pendingAdoption,
        anonymousSummary,
        aalLevel,
        nextAalLevel,
        mfaFactors,
        mfaRequired,
        passwordRecoveryPending,
        activeSessions,
        sessionsLoading,
        signIn,
        signUp,
        signOut,
        enrollTotp,
        verifyTotpCode,
        unenrollMfaFactor,
        sendPasswordReset,
        completePasswordUpdate,
        requestEmailChange,
        refreshSecurityState,
        revokeOtherSessions,
        signOutAllDevices,
        adoptAnonymousData,
        dismissAdoption,
        syncNow,
        resolveConflict,
      }}
    >
      {children}
    </AuthSyncContext.Provider>
  );
}

export function useAuthSync(): AuthSyncContextValue {
  const ctx = useContext(AuthSyncContext);
  if (!ctx) {
    return {
      isConfigured: false,
      cloudConfigStatus: {
        configured: false,
        reason: "missing",
        endpointHost: null,
        isLocalEndpoint: false,
      },
      publicSignupEnabled: false,
      user: null,
      authLoading: false,
      syncStatus: "unconfigured",
      syncError: null,
      lastSyncedAt: null,
      pendingCount: 0,
      conflicts: [],
      failedCount: 0,
      pendingAdoption: null,
      anonymousSummary: null,
      aalLevel: null,
      nextAalLevel: null,
      mfaFactors: [],
      mfaRequired: false,
      passwordRecoveryPending: false,
      activeSessions: [],
      sessionsLoading: false,
      signIn: async () => ({ ok: false, error: "Auth provider not mounted." }),
      signUp: async () => ({ ok: false, error: "Auth provider not mounted." }),
      signOut: async () => {},
      enrollTotp: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      verifyTotpCode: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      unenrollMfaFactor: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      sendPasswordReset: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      completePasswordUpdate: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      requestEmailChange: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      refreshSecurityState: async () => {},
      revokeOtherSessions: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      signOutAllDevices: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      adoptAnonymousData: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
      dismissAdoption: () => {},
      syncNow: async () => {},
      resolveConflict: async () => ({
        ok: false,
        error: "Auth provider not mounted.",
      }),
    };
  }
  return ctx;
}
