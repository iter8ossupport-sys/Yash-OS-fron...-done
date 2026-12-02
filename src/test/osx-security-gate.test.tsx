import "fake-indexeddb/auto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OSProvider } from "@/lib/os/store";
import { AuthSyncProvider } from "@/lib/os/cloud";
import { OSAuthGate } from "@/components/os/auth";
import { SecurityAccessSettings } from "@/components/os/settings/SecurityAccessSettings";
import { ProfileSettings } from "@/components/os/settings/ProfileSettings";
import { SystemPrivacySettings } from "@/components/os/settings/SystemPrivacySettings";
import { Route as SettingsRoute } from "@/routes/settings";

const mockNavigate = vi.fn();
let mockPathname = "/";
let mockSearch: Record<string, unknown> = {};

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
    ...props
  }: {
    children?: ReactNode;
    className?: string;
    to?: string;
    [key: string]: unknown;
  }) => (
    <a href={to ?? "#"} className={className} {...props}>
      {children}
    </a>
  ),
  useNavigate:
    () => (opts: { to?: string; search?: Record<string, unknown> }) => {
      mockNavigate(opts);
      if (opts.to) mockPathname = opts.to;
      if (opts.search !== undefined) mockSearch = opts.search;
    },
  useRouterState: ({
    select,
  }: {
    select: (s: { location: { pathname: string } }) => unknown;
  }) => select({ location: { pathname: mockPathname } }),
  createFileRoute:
    () =>
    (config: {
      component: React.ComponentType;
      validateSearch?: (s: Record<string, unknown>) => unknown;
      head?: () => unknown;
    }) => ({
      ...config,
      useSearch: () => mockSearch,
    }),
}));

function createMockSupabaseForGate(options?: {
  initialUser?: {
    id: string;
    email: string;
    email_confirmed_at?: string;
  } | null;
  initialAal?: "aal1" | "aal2";
  nextAal?: "aal1" | "aal2";
  passwordValid?: boolean;
  totpBehavior?: "valid" | "invalid" | "expired" | "stays_aal1";
  verifiedFactors?: Array<{ id: string; friendly_name: string }>;
}) {
  let activeUser = options?.initialUser ?? null;
  let currentAal: "aal1" | "aal2" = options?.initialAal ?? "aal1";
  let nextAal: "aal1" | "aal2" =
    options?.nextAal ?? (options?.verifiedFactors?.length ? "aal2" : "aal1");
  const factors = (
    options?.verifiedFactors ?? [
      { id: "factor-phone-1", friendly_name: "Phone Authenticator" },
    ]
  ).map((f) => ({ ...f, status: "verified", factor_type: "totp" }));

  const client = {
    auth: {
      async getSession() {
        return {
          data: { session: activeUser ? { user: activeUser } : null },
          error: null,
        };
      },
      async getUser() {
        return { data: { user: activeUser }, error: null };
      },
      onAuthStateChange() {
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        if (options?.passwordValid === false) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid login credentials" },
          };
        }
        activeUser = {
          id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
          email,
          email_confirmed_at: "2026-12-02T06:53:50.644Z",
        };
        currentAal = "aal1";
        nextAal = factors.length > 0 ? "aal2" : "aal1";
        return {
          data: { user: activeUser, session: { user: activeUser } },
          error: null,
        };
      },
      async signOut() {
        activeUser = null;
        currentAal = "aal1";
        return { error: null };
      },
      async resetPasswordForEmail() {
        return { data: {}, error: null };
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
            data: { all: factors, totp: factors, phone: [], webauthn: [] },
            error: null,
          };
        },
        async challengeAndVerify({ code }: { factorId: string; code: string }) {
          const behavior = options?.totpBehavior ?? "valid";
          if (behavior === "expired") {
            return { data: null, error: { message: "TOTP code has expired." } };
          }
          if (behavior === "invalid" || code !== "654321") {
            return {
              data: null,
              error: { message: "Invalid TOTP code entered" },
            };
          }
          if (behavior === "stays_aal1") {
            currentAal = "aal1";
            return { data: { access_token: "still-aal1" }, error: null };
          }
          currentAal = "aal2";
          nextAal = "aal2";
          return { data: { access_token: "aal2-token" }, error: null };
        },
        async enroll() {
          return { data: null, error: { message: "Not needed in test" } };
        },
        async unenroll() {
          return { data: null, error: null };
        },
      },
    },
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return {
                    data: { id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447" },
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
      };
    },
    async rpc() {
      return { data: [], error: null };
    },
  } as unknown as SupabaseClient;

  return client;
}

describe("OSx Security Gate & Settings Information Architecture", () => {
  beforeEach(() => {
    localStorage.clear();
    mockNavigate.mockReset();
    mockPathname = "/";
    mockSearch = {};
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  });

  it("blocks protected OS on unauthenticated access and transitions Stage 1 -> Stage 2 -> Stage 3 -> Yash OS", async () => {
    mockPathname = "/projects";
    const client = createMockSupabaseForGate({
      initialUser: null,
      totpBehavior: "valid",
    });

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={client}>
          <OSAuthGate>
            <div data-testid="protected-os-shell">Protected Yash OS Home</div>
          </OSAuthGate>
        </AuthSyncProvider>
      </OSProvider>,
    );

    // Stage 1: Email & Password at 0% — protected OS must NOT render
    expect(
      await screen.findByTestId("osx-stage-1-credentials"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("protected-os-shell")).not.toBeInTheDocument();
    expect(screen.getByTestId("osx-progress-pct")).toHaveTextContent("0%");

    // Password visibility toggle works cleanly
    const pwInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(pwInput.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: /Show password/i }));
    expect(pwInput.type).toBe("text");

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "osbyyash@gmail.com" },
    });
    fireEvent.change(pwInput, {
      target: { value: "ValidFounderPass123" },
    });
    fireEvent.click(screen.getByTestId("osx-continue-btn"));

    // Stage 2: TOTP Challenge at 50% — protected OS STILL hidden
    expect(await screen.findByTestId("osx-stage-2-totp")).toBeInTheDocument();
    expect(screen.queryByTestId("protected-os-shell")).not.toBeInTheDocument();
    expect(screen.getByTestId("osx-progress-pct")).toHaveTextContent("50%");
    expect(
      screen.queryByAltText(/TOTP Authenticator QR Code/i),
    ).not.toBeInTheDocument();

    // Enter valid 6-digit TOTP -> Stage 3 launch (100%) -> Protected OS opens on /
    fireEvent.change(screen.getByLabelText(/6-digit authenticator code/i), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByTestId("mfa-verify-challenge-btn"));

    expect(await screen.findByTestId("osx-stage-3-launch")).toBeInTheDocument();
    expect(screen.getByTestId("osx-progress-pct")).toHaveTextContent("100%");

    // Completes transition cleanly into Yash OS Home
    await waitFor(() => {
      expect(screen.getByTestId("protected-os-shell")).toBeInTheDocument();
    });
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/", replace: true });
  });

  it("keeps OS locked on password failure, invalid TOTP, expired TOTP, and AAL1-only assurance", async () => {
    // 1. Password failure keeps Stage 1 at 0%
    const badPwClient = createMockSupabaseForGate({
      initialUser: null,
      passwordValid: false,
    });
    const r1 = render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={badPwClient}>
          <OSAuthGate>
            <div data-testid="protected-os-shell">Protected</div>
          </OSAuthGate>
        </AuthSyncProvider>
      </OSProvider>,
    );
    expect(
      await screen.findByTestId("osx-stage-1-credentials"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "osbyyash@gmail.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "WrongPass12345" },
    });
    fireEvent.click(screen.getByTestId("osx-continue-btn"));
    expect(await screen.findByTestId("osx-stage1-error")).toHaveTextContent(
      /Invalid login credentials/i,
    );
    expect(screen.queryByTestId("protected-os-shell")).not.toBeInTheDocument();
    r1.unmount();

    // 2. Expired TOTP at AAL1 shows expired guidance and never unlocks
    const expiredClient = createMockSupabaseForGate({
      initialUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "osbyyash@gmail.com",
      },
      initialAal: "aal1",
      nextAal: "aal2",
      totpBehavior: "expired",
    });
    const r2 = render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={expiredClient}>
          <OSAuthGate>
            <div data-testid="protected-os-shell">Protected</div>
          </OSAuthGate>
        </AuthSyncProvider>
      </OSProvider>,
    );
    expect(await screen.findByTestId("osx-stage-2-totp")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/6-digit authenticator code/i), {
      target: { value: "111222" },
    });
    fireEvent.click(screen.getByTestId("mfa-verify-challenge-btn"));
    expect(await screen.findByTestId("osx-totp-error")).toHaveTextContent(
      /expired/i,
    );
    expect(screen.queryByTestId("protected-os-shell")).not.toBeInTheDocument();
    r2.unmount();

    // 3. AAL1 session that fails to reach AAL2 remains locked
    const staysAal1Client = createMockSupabaseForGate({
      initialUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "osbyyash@gmail.com",
      },
      initialAal: "aal1",
      nextAal: "aal2",
      totpBehavior: "stays_aal1",
    });
    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={staysAal1Client}>
          <OSAuthGate>
            <div data-testid="protected-os-shell">Protected</div>
          </OSAuthGate>
        </AuthSyncProvider>
      </OSProvider>,
    );
    expect(await screen.findByTestId("osx-stage-2-totp")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/6-digit authenticator code/i), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByTestId("mfa-verify-challenge-btn"));
    expect(await screen.findByTestId("osx-totp-error")).toHaveTextContent(
      /AAL2/i,
    );
    expect(screen.queryByTestId("protected-os-shell")).not.toBeInTheDocument();
  });

  it("opens protected OS directly when reopening with a valid persistent AAL2 session", async () => {
    const persistentClient = createMockSupabaseForGate({
      initialUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "osbyyash@gmail.com",
        email_confirmed_at: "2026-12-02T06:53:50.644Z",
      },
      initialAal: "aal2",
      nextAal: "aal2",
    });

    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={persistentClient}>
          <OSAuthGate>
            <div data-testid="protected-os-shell">Protected Yash OS Home</div>
          </OSAuthGate>
        </AuthSyncProvider>
      </OSProvider>,
    );

    expect(await screen.findByTestId("protected-os-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("osx-security-screen")).not.toBeInTheDocument();
  });

  it("renders refined Settings IA with dedicated Security & Access, clean Profile, and accurate System & Privacy", async () => {
    const client = createMockSupabaseForGate({
      initialUser: {
        id: "46f365e1-8f2b-4faf-9497-8da5a9a3b447",
        email: "osbyyash@gmail.com",
        email_confirmed_at: "2026-12-02T06:53:50.644Z",
      },
      initialAal: "aal2",
      nextAal: "aal2",
    });

    const SettingsComponent = (
      SettingsRoute as unknown as { component: React.ComponentType }
    ).component;
    render(
      <OSProvider>
        <AuthSyncProvider supabaseClientOverride={client}>
          <SettingsComponent />
          <ProfileSettings />
          <SecurityAccessSettings />
          <SystemPrivacySettings />
        </AuthSyncProvider>
      </OSProvider>,
    );

    // Settings groups & categories visible
    expect(screen.getByText("Account")).toBeInTheDocument();
    expect(screen.getByText("Preferences")).toBeInTheDocument();
    expect(screen.getByText("Data & System")).toBeInTheDocument();
    expect(screen.getAllByText("Security & Access").length).toBeGreaterThan(0);

    // Dedicated Security & Access sections + Manage credentials & confirmation flows
    expect(
      await screen.findByTestId("section-owner-account"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("section-authenticator")).toBeInTheDocument();
    expect(screen.getByTestId("section-devices-sessions")).toBeInTheDocument();
    expect(screen.getByTestId("section-sign-out")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("manage-credentials-btn"));
    expect(
      await screen.findByTestId("password-update-form"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account email" }));
    expect(await screen.findByTestId("email-change-form")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      screen.getByRole("button", { name: /Revoke other sessions/i }),
    );
    expect(
      await screen.findByText(/Revoke other sessions\?/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // System & Privacy reflects configured cloud sync accurately (no false "no cloud sync running" statement)
    expect(
      screen.queryByText(/There is no remote database/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/partitioned browser storage/i),
    ).toBeInTheDocument();
  });
});
