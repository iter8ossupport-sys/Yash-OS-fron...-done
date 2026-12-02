import "fake-indexeddb/auto";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { OSProvider } from "@/lib/os/store";
import {
  bootstrapPersistence,
  persistOSStateToPartition,
} from "@/lib/os/persistence";
import {
  AuthSyncProvider,
  formatTotpQrDataUrl,
  getSupabaseConfigurationStatus,
  useAuthSync,
  validateStrongPassword,
  type AuthSyncContextValue,
} from "@/lib/os/cloud";
import { AccountSyncPanel } from "@/components/os/settings/AccountSyncPanel";
import { DataStorageSettings } from "@/components/os/settings/DataStorageSettings";
import { ProfileSettings } from "@/components/os/settings/ProfileSettings";
import { SecurityAccessSettings } from "@/components/os/settings/SecurityAccessSettings";

function createMockSupabaseForSecurityTests(options?: {
  initialSessionUser?: {
    id: string;
    email: string;
    email_confirmed_at?: string;
  };
  initialAal?: "aal1" | "aal2";
  nextAal?: "aal1" | "aal2";
  verifiedTotpFactors?: Array<{
    id: string;
    friendly_name: string;
    status: "verified" | "unverified";
  }>;
  getUserMode?: "ok" | "revoked" | "offline";
}) {
  let currentAal = options?.initialAal ?? "aal1";
  let nextAal = options?.nextAal ?? "aal1";
  const factors = [...(options?.verifiedTotpFactors ?? [])];
  const sessionUser = options?.initialSessionUser ?? null;
  const getUserMode = options?.getUserMode ?? "ok";
  let authListener: ((event: string, session: unknown) => void) | null = null;

  const rpcCalls: string[] = [];
  const profileQueries: string[] = [];
  const signOutScopes: Array<string | undefined> = [];
  let resetEmailSentTo: string | null = null;
  let updatedPassword: string | null = null;

  const mockClient = {
    auth: {
      async getSession() {
        return {
          data: {
            session: sessionUser ? { user: sessionUser } : null,
          },
          error: null,
        };
      },
      async getUser() {
        if (getUserMode === "revoked") {
          return {
            data: { user: null },
            error: {
              status: 403,
              code: "session_not_found",
              message: "Session from session_id claim in JWT does not exist",
            },
          };
        }
        if (getUserMode === "offline") {
          throw new Error("Failed to fetch");
        }
        return {
          data: { user: sessionUser },
          error: null,
        };
      },
      onAuthStateChange(cb: (event: string, session: unknown) => void) {
        authListener = cb;
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authListener = null;
              },
            },
          },
        };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        return {
          data: {
            user: {
              id: "11111111-1111-1111-1111-111111111111",
              email,
              email_confirmed_at: "2026-12-01T10:00:00.000Z",
            },
            session: {
              user: {
                id: "11111111-1111-1111-1111-111111111111",
                email,
                email_confirmed_at: "2026-12-01T10:00:00.000Z",
              },
            },
          },
          error: null,
        };
      },
      async signUp() {
        return { data: { user: null, session: null }, error: null };
      },
      async signOut(opts?: { scope?: string }) {
        signOutScopes.push(opts?.scope);
        return { error: null };
      },
      async resetPasswordForEmail(email: string) {
        resetEmailSentTo = email;
        return { data: {}, error: null };
      },
      async updateUser({
        password,
        email,
      }: {
        password?: string;
        email?: string;
      }) {
        if (password) updatedPassword = password;
        return {
          data: {
            user: {
              ...(sessionUser ?? {
                id: "11111111-1111-1111-1111-111111111111",
                email: "yashtyagi7456@gmail.com",
              }),
              ...(email ? { new_email: email } : {}),
            },
          },
          error: null,
        };
      },
      mfa: {
        async getAuthenticatorAssuranceLevel() {
          return {
            data: {
              currentLevel: currentAal,
              nextLevel: nextAal,
              currentAuthenticationMethods: [],
            },
            error: null,
          };
        },
        async listFactors() {
          return {
            data: {
              all: factors.map((f) => ({ ...f, factor_type: "totp" })),
              totp: factors
                .filter((f) => f.status === "verified")
                .map((f) => ({ ...f, factor_type: "totp" })),
              phone: [],
              webauthn: [],
            },
            error: null,
          };
        },
        async enroll({
          friendlyName,
        }: {
          factorType: string;
          friendlyName?: string;
        }) {
          const dup = factors.find((f) => f.friendly_name === friendlyName);
          if (dup) {
            return {
              data: null,
              error: {
                message: `A factor with the friendly name "${friendlyName}" for this user already exists`,
              },
            };
          }
          const factorId = `factor-${factors.length + 1}`;
          factors.push({
            id: factorId,
            friendly_name: friendlyName ?? "Phone Authenticator",
            status: "unverified",
          });
          return {
            data: {
              id: factorId,
              type: "totp",
              friendly_name: friendlyName ?? "Phone Authenticator",
              totp: {
                qr_code: "<svg><rect /></svg>",
                secret: "JBSWY3DPEHPK3PXP_TRANSIENT_ONLY",
                uri: "otpauth://totp/Yash%20OS:osbyyash@gmail.com?secret=JBSWY3DPEHPK3PXP_TRANSIENT_ONLY",
              },
            },
            error: null,
          };
        },
        async challengeAndVerify({
          factorId,
          code,
        }: {
          factorId: string;
          code: string;
        }) {
          if (code !== "654321") {
            return { data: null, error: { message: "Invalid TOTP code." } };
          }
          const f = factors.find((item) => item.id === factorId);
          if (f) f.status = "verified";
          currentAal = "aal2";
          nextAal = "aal2";
          return { data: { access_token: "aal2-jwt" }, error: null };
        },
        async unenroll({ factorId }: { factorId: string }) {
          const idx = factors.findIndex((f) => f.id === factorId);
          if (idx >= 0) factors.splice(idx, 1);
          return { data: { id: factorId }, error: null };
        },
      },
    },
    from(table: string) {
      profileQueries.push(table);
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return {
                    data: { id: "11111111-1111-1111-1111-111111111111" },
                    error: null,
                  };
                },
                then(resolve: (val: unknown) => void) {
                  resolve({ data: [], error: null });
                },
              };
            },
          };
        },
        async insert() {
          return { error: null };
        },
        update() {
          return {
            async eq() {
              return { error: null };
            },
          };
        },
      };
    },
    async rpc(fnName: string) {
      rpcCalls.push(fnName);
      if (fnName === "get_my_active_sessions") {
        return {
          data: [
            {
              session_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
              created_at: "2026-12-01T10:00:00.000Z",
              updated_at: "2026-12-01T10:15:00.000Z",
              aal: currentAal,
              user_agent:
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0",
              ip_address: "127.0.0.1",
              is_current: true,
            },
            {
              session_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
              created_at: "2026-12-01T10:05:00.000Z",
              updated_at: "2026-12-01T10:20:00.000Z",
              aal: "aal2",
              user_agent:
                "Mozilla/5.0 (Linux; Android 15; SM-S928B) SamsungBrowser/26.0 Chrome/130.0.0.0 Mobile Safari/537.36",
              ip_address: null,
              is_current: false,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;

  return {
    mockClient,
    triggerRecovery: () =>
      authListener?.("PASSWORD_RECOVERY", {
        user: sessionUser ?? {
          id: "11111111-1111-1111-1111-111111111111",
          email: "osbyyash@gmail.com",
        },
      }),
    getRpcCalls: () => rpcCalls,
    getProfileQueries: () => profileQueries,
    getSignOutScopes: () => signOutScopes,
    getResetEmail: () => resetEmailSentTo,
    getUpdatedPassword: () => updatedPassword,
  };
}

describe("Single-Owner Security, Session Policy (Option A), TOTP MFA & Recovery", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("enforces 12+ char mixed password policy and safe QR data URL conversion", () => {
    expect(validateStrongPassword("Short1Aa").valid).toBe(false);
    expect(validateStrongPassword("alllowercase123").valid).toBe(false);
    expect(validateStrongPassword("NoNumbersHereAtAll").valid).toBe(false);
    expect(validateStrongPassword("FounderVault!2026").valid).toBe(true);
    expect(formatTotpQrDataUrl("<svg />")).toBe(
      "data:image/svg+xml;utf-8,%3Csvg%20%2F%3E",
    );
  });

  it("hides public signup in single-owner mode and exposes password recovery", async () => {
    const { mockClient } = createMockSupabaseForSecurityTests();
    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={mockClient}>
          <AccountSyncPanel />
        </AuthSyncProvider>
      </OSProvider>,
    );

    expect(
      await screen.findByText(
        /Single-owner mode active: public signup is disabled/i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Create Owner Account/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Forgot password\?/i)).toBeInTheDocument();
  });

  it("never shows QR on ordinary login TOTP challenge, cleans stale unverified enrollments, and uses scope:'local' on signOut", async () => {
    const harness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "11111111-1111-1111-1111-111111111111",
        email: "osbyyash@gmail.com",
        email_confirmed_at: "2026-12-01T10:00:00.000Z",
      },
      initialAal: "aal1",
      nextAal: "aal2",
      verifiedTotpFactors: [
        {
          id: "factor-phone-1",
          friendly_name: "Personal Phone",
          status: "verified",
        },
      ],
    });

    const ctxHolder: { current?: AuthSyncContextValue } = {};
    function Probe() {
      ctxHolder.current = useAuthSync();
      return <AccountSyncPanel />;
    }

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={harness.mockClient}>
          <Probe />
        </AuthSyncProvider>
      </OSProvider>,
    );

    // Ordinary AAL1->AAL2 login challenge renders NO QR image or secret
    const challengeBox = await screen.findByTestId("mfa-aal2-challenge");
    expect(challengeBox).toBeInTheDocument();
    expect(
      screen.queryByAltText(/TOTP Authenticator QR Code/i),
    ).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("otpauth://totp/");

    // Cloud sync blocked at AAL1
    await act(async () => {
      await ctxHolder.current?.syncNow();
    });
    expect(harness.getProfileQueries()).toHaveLength(0);

    // Verify 6-digit code elevates to AAL2, shows descriptive non-Trusted labels & both device sessions
    const verifyOk = await act(async () =>
      ctxHolder.current!.verifyTotpCode("factor-phone-1", "654321"),
    );
    expect(verifyOk.ok).toBe(true);
    await waitFor(() => {
      expect(ctxHolder.current?.aalLevel).toBe("aal2");
      expect(ctxHolder.current?.activeSessions).toHaveLength(2);
    });
    expect(await screen.findByText(/Windows · Chrome/i)).toBeInTheDocument();
    expect(
      await screen.findByText(/Android · Samsung Internet/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\bTrusted\b/i)).not.toBeInTheDocument();
    // Avoid exposing IP addresses by default in Active Sessions
    expect(screen.queryByText(/127\.0\.0\.1/)).not.toBeInTheDocument();
    // Do not show nonfunctional backup enrollment CTA
    expect(
      screen.queryByRole("button", { name: /Add backup authenticator/i }),
    ).not.toBeInTheDocument();
    // Manage credentials replaces prominent Change Email / Change Password buttons
    expect(screen.getByTestId("manage-credentials-btn")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Change Email$/i }),
    ).not.toBeInTheDocument();

    // Abandoned enrollment cleanup: calling enrollTotp twice with same name succeeds cleanly
    const abandoned1 = await act(async () =>
      ctxHolder.current!.enrollTotp("Backup Vault TOTP"),
    );
    expect(abandoned1.ok).toBe(true);
    const retryEnroll = await act(async () =>
      ctxHolder.current!.enrollTotp("Backup Vault TOTP"),
    );
    expect(retryEnroll.ok).toBe(true);
    expect(JSON.stringify(localStorage)).not.toContain(
      "JBSWY3DPEHPK3PXP_TRANSIENT_ONLY",
    );

    // Scopes: revokeOtherSessions -> 'others', manual signOut -> 'local' (Option A), signOutAllDevices -> 'global'
    await act(async () => {
      await ctxHolder.current!.revokeOtherSessions();
    });
    expect(harness.getSignOutScopes()).toContain("others");

    await act(async () => {
      await ctxHolder.current!.signOut();
    });
    expect(harness.getSignOutScopes()).toContain("local");
  });

  it("clears a remotely revoked session on boot while preserving offline cached sessions", async () => {
    const revokedHarness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "11111111-1111-1111-1111-111111111111",
        email: "osbyyash@gmail.com",
      },
      initialAal: "aal2",
      nextAal: "aal2",
      getUserMode: "revoked",
    });

    const ctxRevoked: { current?: AuthSyncContextValue } = {};
    function ProbeRevoked() {
      ctxRevoked.current = useAuthSync();
      return <AccountSyncPanel />;
    }

    const r1 = render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={revokedHarness.mockClient}>
          <ProbeRevoked />
        </AuthSyncProvider>
      </OSProvider>,
    );

    await waitFor(() => {
      expect(ctxRevoked.current?.authLoading).toBe(false);
    });
    expect(ctxRevoked.current?.user).toBeNull();
    expect(ctxRevoked.current?.syncStatus).toBe("local_only");
    expect(revokedHarness.getSignOutScopes()).toContain("local");
    r1.unmount();

    // Offline network failure preserves valid cached session without forcing re-login
    const offlineHarness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "11111111-1111-1111-1111-111111111111",
        email: "osbyyash@gmail.com",
      },
      initialAal: "aal2",
      nextAal: "aal2",
      getUserMode: "offline",
    });
    const ctxOffline: { current?: AuthSyncContextValue } = {};
    function ProbeOffline() {
      ctxOffline.current = useAuthSync();
      return <AccountSyncPanel />;
    }
    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={offlineHarness.mockClient}>
          <ProbeOffline />
        </AuthSyncProvider>
      </OSProvider>,
    );
    await waitFor(() => {
      expect(ctxOffline.current?.user?.email).toBe("osbyyash@gmail.com");
      expect(ctxOffline.current?.aalLevel).toBe("aal2");
    });
  });

  it("enforces TOTP AAL2 completion during password recovery before updating password", async () => {
    const harness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "11111111-1111-1111-1111-111111111111",
        email: "osbyyash@gmail.com",
        email_confirmed_at: "2026-12-01T10:00:00.000Z",
      },
      initialAal: "aal1",
      nextAal: "aal2",
      verifiedTotpFactors: [
        {
          id: "factor-phone-1",
          friendly_name: "Personal Phone",
          status: "verified",
        },
      ],
    });

    const ctxHolder: { current?: AuthSyncContextValue } = {};
    function Probe() {
      ctxHolder.current = useAuthSync();
      return <AccountSyncPanel />;
    }

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={harness.mockClient}>
          <Probe />
        </AuthSyncProvider>
      </OSProvider>,
    );

    await waitFor(() =>
      expect(ctxHolder.current?.user?.email).toBe("osbyyash@gmail.com"),
    );

    await act(async () => {
      harness.triggerRecovery();
    });
    expect(ctxHolder.current?.passwordRecoveryPending).toBe(true);

    // Must reject password update at AAL1 while verified TOTP MFA exists
    await act(async () => {
      const blocked = await ctxHolder.current!.completePasswordUpdate(
        "RecoveredVault!2026",
      );
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("AAL2");
    });
    expect(harness.getUpdatedPassword()).toBeNull();

    // After verifying TOTP -> AAL2, password update succeeds cleanly
    await act(async () => {
      await ctxHolder.current!.verifyTotpCode("factor-phone-1", "654321");
    });
    await act(async () => {
      const allowed = await ctxHolder.current!.completePasswordUpdate(
        "RecoveredVault!2026",
      );
      expect(allowed.ok).toBe(true);
    });
    expect(harness.getUpdatedPassword()).toBe("RecoveredVault!2026");
    expect(ctxHolder.current?.passwordRecoveryPending).toBe(false);
  });

  it("gates email transition on AAL2 when MFA is enrolled and records pending newEmail without changing UUID", async () => {
    const harness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "yashtyagi7456@gmail.com",
        email_confirmed_at: "2026-12-01T11:11:52.178Z",
      },
      initialAal: "aal1",
      nextAal: "aal2",
      verifiedTotpFactors: [
        {
          id: "factor-phone-1",
          friendly_name: "Personal Phone",
          status: "verified",
        },
      ],
    });

    const ctxHolder: { current?: AuthSyncContextValue } = {};
    function Probe() {
      ctxHolder.current = useAuthSync();
      return <AccountSyncPanel />;
    }

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={harness.mockClient}>
          <Probe />
        </AuthSyncProvider>
      </OSProvider>,
    );

    await waitFor(() =>
      expect(ctxHolder.current?.user?.email).toBe("yashtyagi7456@gmail.com"),
    );

    // AAL1 cannot initiate email transition when TOTP is enrolled
    await act(async () => {
      const blocked =
        await ctxHolder.current!.requestEmailChange("osbyyash@gmail.com");
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("AAL2");
    });

    // Elevate to AAL2 and request transition -> preserves original UUID & sets newEmail pending confirmation
    await act(async () => {
      await ctxHolder.current!.verifyTotpCode("factor-phone-1", "654321");
    });
    await act(async () => {
      const initiated =
        await ctxHolder.current!.requestEmailChange("osbyyash@gmail.com");
      expect(initiated.ok).toBe(true);
    });
    expect(ctxHolder.current?.user?.id).toBe(
      "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
    );
    expect(ctxHolder.current?.user?.email).toBe("yashtyagi7456@gmail.com");
    expect(ctxHolder.current?.user?.newEmail).toBe("osbyyash@gmail.com");
  });

  it("blocks loopback Supabase URLs in production builds while allowing local dev and hosted HTTPS", () => {
    const prodLoopback = getSupabaseConfigurationStatus({
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_ANON_KEY: "anon-key",
      PROD: true,
    });
    expect(prodLoopback.configured).toBe(false);
    expect(prodLoopback.reason).toBe("blocked_loopback_in_production");

    const devLoopback = getSupabaseConfigurationStatus({
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_ANON_KEY: "anon-key",
      PROD: false,
    });
    expect(devLoopback.configured).toBe(true);
    expect(devLoopback.isLocalEndpoint).toBe(true);
    expect(devLoopback.endpointHost).toBe("127.0.0.1:54321");

    const prodHosted = getSupabaseConfigurationStatus({
      VITE_SUPABASE_URL: "https://igjfhecguvamieivzgze.supabase.co",
      VITE_SUPABASE_ANON_KEY: "hosted-anon",
      PROD: true,
    });
    expect(prodHosted.configured).toBe(true);
    expect(prodHosted.isLocalEndpoint).toBe(false);
    expect(prodHosted.endpointHost).toBe("igjfhecguvamieivzgze.supabase.co");
  });

  it("separates Security & Access (4 sections) from Profile & Identity and keeps explicit confirmation + backup before importing anonymous data in Data & Storage", async () => {
    // Seed an unlinked anonymous local workspace first
    const anonBoot = await bootstrapPersistence(null);
    await persistOSStateToPartition(anonBoot.partition!, {
      ...anonBoot.osState,
      projects: [
        {
          ...anonBoot.osState.projects[0]!,
          id: "anon-proj-1",
          name: "Anonymous Tunnel Test Project",
        },
      ],
      knowledge: [
        {
          id: "anon-k-1",
          title: "Anonymous Local Note",
          type: "Lesson",
          body: "Must not silently merge",
          tags: "security",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    });

    const harness = createMockSupabaseForSecurityTests({
      initialSessionUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "osbyyash@gmail.com",
        email_confirmed_at: "2026-12-01T11:11:52.178Z",
      },
      initialAal: "aal2",
      nextAal: "aal2",
    });

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={harness.mockClient}>
          <ProfileSettings />
          <SecurityAccessSettings />
          <DataStorageSettings />
        </AuthSyncProvider>
      </OSProvider>,
    );

    expect(
      await screen.findByTestId("section-owner-account"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("section-authenticator")).toBeInTheDocument();
    expect(screen.getByTestId("section-devices-sessions")).toBeInTheDocument();
    expect(screen.getByTestId("section-sign-out")).toBeInTheDocument();
    expect(screen.getByTestId("section-cloud-sync")).toBeInTheDocument();
    expect(screen.getByTestId("section-local-workspace")).toBeInTheDocument();

    // Anonymous import preview appears with Backup Before Import + disabled Confirm Import until checked
    const preview = await screen.findByTestId("anonymous-import-preview");
    expect(preview).toBeInTheDocument();
    expect(preview).toHaveTextContent(/Anonymous Tunnel Test Project/i);
    expect(preview).toHaveTextContent(/Anonymous Local Note/i);
    expect(
      screen.getByRole("button", { name: /Backup before import/i }),
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", {
      name: /Confirm import/i,
    });
    expect(confirmBtn).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(confirmBtn).not.toBeDisabled();

    // Keep separate dismisses the prompt cleanly
    fireEvent.click(screen.getByRole("button", { name: /Keep separate/i }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("anonymous-import-preview"),
      ).not.toBeInTheDocument();
    });
  });
});
