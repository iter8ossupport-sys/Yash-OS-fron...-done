import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { useAuthSync, type TotpEnrollmentPayload } from "@/lib/os/cloud";
import { Button, Input, Label, Modal } from "@/components/os/ui";

function describeSessionAgent(userAgent: string | null): {
  label: string;
  isMobile: boolean;
} {
  if (!userAgent) {
    return { label: "Browser session", isMobile: false };
  }
  const ua = userAgent.toLowerCase();
  const os = ua.includes("android")
    ? "Android"
    : ua.includes("iphone") || ua.includes("ipad")
      ? "iOS"
      : ua.includes("windows")
        ? "Windows"
        : ua.includes("mac os") || ua.includes("macintosh")
          ? "macOS"
          : ua.includes("linux")
            ? "Linux"
            : "Desktop";
  const browser = ua.includes("edg/")
    ? "Edge"
    : ua.includes("samsungbrowser")
      ? "Samsung Internet"
      : ua.includes("chrome/") || ua.includes("crios/")
        ? "Chrome"
        : ua.includes("firefox/")
          ? "Firefox"
          : ua.includes("safari/")
            ? "Safari"
            : "Browser";
  return {
    label: `${os} · ${browser}`,
    isMobile:
      ua.includes("android") || ua.includes("mobile") || ua.includes("iphone"),
  };
}

function formatLastActive(
  updatedAt: string | null,
  createdAt: string | null,
): string {
  const raw = updatedAt ?? createdAt;
  if (!raw) return "Unknown";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString();
}

export function OwnerSecuritySection() {
  const {
    user,
    aalLevel,
    mfaFactors,
    mfaRequired,
    passwordRecoveryPending,
    activeSessions,
    sessionsLoading,
    signOut,
    enrollTotp,
    verifyTotpCode,
    unenrollMfaFactor,
    completePasswordUpdate,
    requestEmailChange,
    refreshSecurityState,
    revokeOtherSessions,
    signOutAllDevices,
  } = useAuthSync();

  // Credentials modal state (password + email inside Manage credentials)
  const [credentialsOpen, setCredentialsOpen] = useState(
    passwordRecoveryPending,
  );
  const [credentialTab, setCredentialTab] = useState<"password" | "email">(
    "password",
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [nextEmailInput, setNextEmailInput] = useState("");
  const [emailChangeError, setEmailChangeError] = useState<string | null>(null);
  const [emailChangeSent, setEmailChangeSent] = useState<string | null>(null);

  // Authenticator verification, enrollment, replacement, removal
  const [verifyFactorId, setVerifyFactorId] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [pendingEnrollment, setPendingEnrollment] = useState<{
    payload: TotpEnrollmentPayload;
    replacingFactorId: string | null;
    label: string;
  } | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [removeTarget, setRemoveTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  // Inline AAL2 challenge fallback when rendered standalone at AAL1
  const [challengeCode, setChallengeCode] = useState("");
  const [selectedFactorId, setSelectedFactorId] = useState("");

  // Session destructive confirmations
  const [sessionConfirm, setSessionConfirm] = useState<
    "revoke_others" | "sign_out_all" | null
  >(null);

  const [busy, setBusy] = useState(false);

  const verifiedFactors = mfaFactors.filter((f) => f.status === "verified");

  useEffect(() => {
    if (passwordRecoveryPending) {
      setCredentialsOpen(true);
      setCredentialTab("password");
    }
  }, [passwordRecoveryPending]);

  useEffect(() => {
    if (verifiedFactors.length > 0 && !selectedFactorId) {
      setSelectedFactorId(verifiedFactors[0]!.id);
    }
  }, [verifiedFactors, selectedFactorId]);

  useEffect(() => {
    return () => {
      setPendingEnrollment(null);
      setEnrollCode("");
    };
  }, []);

  if (!user) return null;

  const currentSessions = activeSessions.filter((s) => s.isCurrent);
  const otherSessions = activeSessions.filter((s) => !s.isCurrent);

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    if (mfaRequired) {
      setPasswordError(
        "Verify your 6-digit authenticator code (AAL2) before updating your password.",
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await completePasswordUpdate(newPassword);
      if (!res.ok) {
        setPasswordError(res.error ?? "Password update failed.");
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setCredentialsOpen(false);
      toast.success("Password updated");
    } finally {
      setBusy(false);
    }
  };

  const handleEmailChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailChangeError(null);
    setEmailChangeSent(null);
    setBusy(true);
    try {
      const res = await requestEmailChange(nextEmailInput);
      if (!res.ok) {
        setEmailChangeError(res.error ?? "Failed to update email.");
        return;
      }
      setEmailChangeSent(
        `Confirmation links sent for ${nextEmailInput.trim()}.`,
      );
      setNextEmailInput("");
      setCredentialsOpen(false);
      toast.info("Email change confirmation links sent");
    } finally {
      setBusy(false);
    }
  };

  const handleChallengeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const factorId = selectedFactorId || verifiedFactors[0]?.id;
    if (!factorId) {
      setMfaError("No verified authenticator factor found.");
      return;
    }
    setMfaError(null);
    setBusy(true);
    try {
      const res = await verifyTotpCode(factorId, challengeCode);
      if (!res.ok) {
        setMfaError(res.error ?? "Verification failed.");
        return;
      }
      setChallengeCode("");
      toast.success("Session verified (AAL2)");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCheckSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyFactorId) return;
    setMfaError(null);
    setBusy(true);
    try {
      const res = await verifyTotpCode(verifyFactorId, verifyCode);
      if (!res.ok) {
        setMfaError(res.error ?? "Authenticator code did not verify.");
        return;
      }
      setVerifyCode("");
      setVerifyFactorId(null);
      toast.success("Authenticator verified");
    } finally {
      setBusy(false);
    }
  };

  const handleStartEnrollment = async (replacingFactorId: string | null) => {
    setMfaError(null);
    setBusy(true);
    try {
      const label = replacingFactorId
        ? `Phone Authenticator (${new Date().toISOString().slice(0, 10)})`
        : "Phone Authenticator";
      const res = await enrollTotp(label);
      if (!res.ok || !res.enrollment) {
        setMfaError(res.error ?? "Could not start authenticator setup.");
        toast.error(res.error ?? "Could not start authenticator setup.");
        return;
      }
      setPendingEnrollment({
        payload: res.enrollment,
        replacingFactorId,
        label,
      });
      setEnrollCode("");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnrollment) return;
    setMfaError(null);
    setBusy(true);
    try {
      const res = await verifyTotpCode(
        pendingEnrollment.payload.factorId,
        enrollCode,
      );
      if (!res.ok) {
        setMfaError(res.error ?? "Invalid verification code.");
        return;
      }
      if (pendingEnrollment.replacingFactorId) {
        await unenrollMfaFactor(pendingEnrollment.replacingFactorId);
      }
      setPendingEnrollment(null);
      setEnrollCode("");
      toast.success(
        pendingEnrollment.replacingFactorId
          ? "Authenticator replaced and verified"
          : "Authenticator enabled and verified",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRemoveFactor = async () => {
    if (!removeTarget) return;
    setMfaError(null);
    setBusy(true);
    try {
      const res = await unenrollMfaFactor(removeTarget.id);
      if (!res.ok) {
        setMfaError(res.error ?? "Failed to remove authenticator.");
        toast.error(res.error ?? "Failed to remove authenticator.");
        return;
      }
      toast.info(`Removed ${removeTarget.name}`);
      setRemoveTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSessionAction = async () => {
    if (!sessionConfirm) return;
    setBusy(true);
    try {
      if (sessionConfirm === "revoke_others") {
        const res = await revokeOtherSessions();
        if (res.ok) {
          toast.success("Other sessions revoked");
        } else {
          toast.error(res.error ?? "Failed to revoke other sessions");
        }
      } else {
        const res = await signOutAllDevices();
        if (res.ok) {
          toast.info("Signed out of all sessions");
        } else {
          toast.error(res.error ?? "Failed global sign-out");
        }
      }
      setSessionConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  if (mfaRequired) {
    return (
      <form
        onSubmit={handleChallengeSubmit}
        className="space-y-4 text-xs"
        data-testid="mfa-aal2-challenge"
      >
        <div className="flex items-center gap-2 font-medium text-warning">
          <ShieldAlert className="h-4 w-4" />
          <span>Authenticator verification required (AAL2)</span>
        </div>
        <p className="text-muted-foreground">
          Enter the 6-digit code from your authenticator app to unlock Security
          &amp; Access.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[160px] flex-1 sm:max-w-xs">
            <Label htmlFor="mfa-challenge-code">6-digit code</Label>
            <Input
              id="mfa-challenge-code"
              name="totpChallengeCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={challengeCode}
              onChange={(e) => setChallengeCode(e.target.value)}
              placeholder="000000"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={busy}
            data-testid="mfa-verify-challenge-btn"
          >
            Verify
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
        </div>
        {mfaError && (
          <p role="alert" className="text-xs text-destructive">
            {mfaError}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="divide-y divide-glass-border/50">
      {/* 3.1 Account credentials */}
      <section data-testid="section-owner-account" className="space-y-3 pb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Account credentials
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground">
              <span className="font-medium">{user.email}</span>
              <span
                className={
                  user.emailConfirmedAt
                    ? "text-xs font-medium text-success"
                    : "text-xs font-medium text-warning"
                }
              >
                {user.emailConfirmedAt ? "Verified" : "Unverified"}
              </span>
              {aalLevel && (
                <span className="text-xs text-muted-foreground">
                  {aalLevel.toUpperCase()} verified
                </span>
              )}
            </div>
          </div>

          <Button
            type="button"
            variant="glass"
            size="sm"
            onClick={() => {
              setPasswordError(null);
              setEmailChangeError(null);
              setCredentialTab("password");
              setCredentialsOpen(true);
            }}
            data-testid="manage-credentials-btn"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Manage credentials
          </Button>
        </div>

        {(user.newEmail || emailChangeSent) && (
          <p className="text-xs text-primary">
            {user.newEmail
              ? `Pending email change to ${user.newEmail}. Confirm your verification email to finish.`
              : emailChangeSent}
          </p>
        )}
      </section>

      {/* 3.2 Authenticator */}
      <section data-testid="section-authenticator" className="space-y-3 py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              Authenticator
            </h3>
            <div className="flex items-center gap-2 text-xs">
              {verifiedFactors.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  TOTP enabled
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  TOTP not enrolled
                </span>
              )}
            </div>
          </div>

          {verifiedFactors.length === 0 && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void handleStartEnrollment(null)}
              data-testid="enroll-totp-btn"
            >
              Enable authenticator
            </Button>
          )}
        </div>

        {verifiedFactors.length > 0 && (
          <div className="space-y-2 pt-1">
            {verifiedFactors.map((f) => (
              <div key={f.id} className="space-y-2.5">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-sm text-foreground">
                    <Smartphone className="h-4 w-4 text-muted-foreground" />
                    <span>{f.friendlyName}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setMfaError(null);
                        setVerifyCode("");
                        setVerifyFactorId(
                          verifyFactorId === f.id ? null : f.id,
                        );
                      }}
                    >
                      Verify
                    </Button>
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleStartEnrollment(f.id)}
                    >
                      Replace
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        setRemoveTarget({ id: f.id, name: f.friendlyName })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>

                {verifyFactorId === f.id && (
                  <form
                    onSubmit={handleVerifyCheckSubmit}
                    className="flex flex-wrap items-end gap-2 pt-1"
                  >
                    <div className="min-w-[160px] flex-1 sm:max-w-xs">
                      <Label htmlFor={`verify-check-${f.id}`}>
                        Test 6-digit code
                      </Label>
                      <Input
                        id={`verify-check-${f.id}`}
                        inputMode="numeric"
                        maxLength={6}
                        value={verifyCode}
                        onChange={(e) =>
                          setVerifyCode(
                            e.target.value.replace(/\D/g, "").slice(0, 6),
                          )
                        }
                        placeholder="000000"
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={busy}
                    >
                      Check code
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setVerifyFactorId(null);
                        setVerifyCode("");
                      }}
                    >
                      Cancel
                    </Button>
                  </form>
                )}
              </div>
            ))}
          </div>
        )}

        {mfaError && !pendingEnrollment && (
          <p role="alert" className="text-xs text-destructive">
            {mfaError}
          </p>
        )}
      </section>

      {/* 3.3 Active sessions */}
      <section
        data-testid="section-devices-sessions"
        className="space-y-4 py-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Active Sessions
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Each signed-in browser authenticates independently.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={sessionsLoading || busy}
            onClick={() => void refreshSecurityState()}
          >
            <RefreshCw
              className={
                sessionsLoading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
              }
            />
            Refresh sessions
          </Button>
        </div>

        {activeSessions.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No active session records returned.
          </p>
        ) : (
          <div className="space-y-4">
            {currentSessions.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  Current session
                </div>
                {currentSessions.map((s) => {
                  const desc = describeSessionAgent(s.userAgent);
                  return (
                    <div
                      key={s.sessionId}
                      className="flex flex-col gap-1 border-l-2 border-primary pl-3 py-0.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-2 text-sm text-foreground">
                        {desc.isMobile ? (
                          <Smartphone className="h-4 w-4 text-primary" />
                        ) : (
                          <Laptop className="h-4 w-4 text-primary" />
                        )}
                        <span className="font-medium">{desc.label}</span>
                        <span className="text-xs text-primary">
                          Current device
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                        {s.aal && <span>{s.aal.toUpperCase()}</span>}
                        <span>
                          Last active:{" "}
                          {formatLastActive(s.updatedAt, s.createdAt)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {otherSessions.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  Other sessions ({otherSessions.length})
                </div>
                <div className="space-y-2.5">
                  {otherSessions.map((s) => {
                    const desc = describeSessionAgent(s.userAgent);
                    return (
                      <div
                        key={s.sessionId}
                        className="flex flex-col gap-1 border-l-2 border-glass-border pl-3 py-0.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex items-center gap-2 text-sm text-foreground">
                          {desc.isMobile ? (
                            <Smartphone className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <Laptop className="h-4 w-4 text-muted-foreground" />
                          )}
                          <span>{desc.label}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                          {s.aal && <span>{s.aal.toUpperCase()}</span>}
                          <span>
                            Last active:{" "}
                            {formatLastActive(s.updatedAt, s.createdAt)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="glass"
            size="sm"
            disabled={busy}
            onClick={() => setSessionConfirm("revoke_others")}
          >
            Revoke other sessions
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => setSessionConfirm("sign_out_all")}
          >
            Sign out all sessions
          </Button>
        </div>
      </section>

      {/* 3.4 Sign out this device */}
      <section
        data-testid="section-sign-out"
        className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Sign out this device
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Sign out from this device only. Other sessions remain active.
          </p>
        </div>
        <Button
          type="button"
          variant="glass"
          size="sm"
          onClick={() => {
            void signOut().then(() => toast.info("Signed out of this device"));
          }}
          data-testid="sign-out-current-device-btn"
          className="shrink-0 self-start sm:self-auto"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out this device
        </Button>
      </section>

      {/* Focused Modal: Manage credentials (Password & Email) */}
      <Modal
        open={credentialsOpen}
        title="Manage credentials"
        onClose={() => {
          if (!passwordRecoveryPending) setCredentialsOpen(false);
        }}
        className="max-w-md"
      >
        <div className="space-y-4">
          {!passwordRecoveryPending && (
            <div className="flex gap-2 border-b border-glass-border pb-3">
              <Button
                type="button"
                variant={credentialTab === "password" ? "primary" : "ghost"}
                size="sm"
                onClick={() => setCredentialTab("password")}
              >
                Password
              </Button>
              <Button
                type="button"
                variant={credentialTab === "email" ? "primary" : "ghost"}
                size="sm"
                onClick={() => setCredentialTab("email")}
              >
                Account email
              </Button>
            </div>
          )}

          {credentialTab === "password" || passwordRecoveryPending ? (
            <form
              onSubmit={handlePasswordUpdate}
              className="space-y-3"
              data-testid="password-update-form"
            >
              <p className="text-xs text-muted-foreground">
                Minimum 12 characters with lowercase, uppercase, and a number.
              </p>
              <div>
                <Label htmlFor="owner-new-password">New password</Label>
                <Input
                  id="owner-new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 12 chars (Aa + 0-9)"
                />
              </div>
              <div>
                <Label htmlFor="owner-confirm-password">Confirm password</Label>
                <Input
                  id="owner-confirm-password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                />
              </div>
              {passwordError && (
                <p role="alert" className="text-xs text-destructive">
                  {passwordError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                {!passwordRecoveryPending && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCredentialsOpen(false)}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                >
                  Save password
                </Button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleEmailChangeSubmit}
              className="space-y-3"
              data-testid="email-change-form"
            >
              <p className="text-xs text-muted-foreground">
                Current email:{" "}
                <strong className="text-foreground">{user.email}</strong>.
                Changing email sends confirmation links while preserving your
                account data.
              </p>
              <div>
                <Label htmlFor="owner-next-email">New email address</Label>
                <Input
                  id="owner-next-email"
                  name="nextEmail"
                  type="email"
                  value={nextEmailInput}
                  onChange={(e) => setNextEmailInput(e.target.value)}
                  placeholder="osbyyash@gmail.com"
                />
              </div>
              {emailChangeError && (
                <p role="alert" className="text-xs text-destructive">
                  {emailChangeError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCredentialsOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                >
                  Send confirmation links
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>

      {/* Focused Modal: Authenticator Enrollment / Replacement */}
      <Modal
        open={Boolean(pendingEnrollment)}
        title={
          pendingEnrollment?.replacingFactorId
            ? "Replace authenticator"
            : "Enable authenticator"
        }
        onClose={() => {
          setPendingEnrollment(null);
          setEnrollCode("");
          setMfaError(null);
        }}
        className="max-w-md"
      >
        {pendingEnrollment && (
          <form
            onSubmit={handleConfirmEnrollment}
            className="space-y-4"
            data-testid="totp-enroll-panel"
          >
            <p className="text-xs text-muted-foreground leading-relaxed">
              Scan this QR code in your authenticator app once. Setup secrets
              are never saved to browser storage.
            </p>
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <img
                src={pendingEnrollment.payload.qrCodeDataUrl}
                alt="TOTP Authenticator QR Code"
                width={136}
                height={136}
                className="rounded-lg border border-glass-border bg-white p-1.5"
              />
              <div className="w-full flex-1 space-y-1.5 text-xs">
                <div className="text-muted-foreground">Setup key</div>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded bg-secondary/60 px-2 py-1 font-mono text-[11px]">
                    {pendingEnrollment.payload.secret}
                  </code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Copy setup key"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(pendingEnrollment.payload.secret)
                        .then(() =>
                          toast.info("Setup key copied for offline backup"),
                        );
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
            <div>
              <Label htmlFor="totp-verify-enroll-code">
                Enter 6-digit code to confirm
              </Label>
              <Input
                id="totp-verify-enroll-code"
                name="totpVerifyEnrollCode"
                inputMode="numeric"
                maxLength={6}
                value={enrollCode}
                onChange={(e) =>
                  setEnrollCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="000000"
              />
            </div>
            {mfaError && (
              <p role="alert" className="text-xs text-destructive">
                {mfaError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPendingEnrollment(null);
                  setEnrollCode("");
                  setMfaError(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
                {pendingEnrollment.replacingFactorId
                  ? "Verify & replace"
                  : "Verify & enable"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Confirmation Modal: Remove Authenticator */}
      <Modal
        open={Boolean(removeTarget)}
        title="Remove authenticator?"
        onClose={() => setRemoveTarget(null)}
        className="max-w-md"
      >
        {removeTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 text-xs leading-relaxed text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <p>
                {verifiedFactors.length === 1
                  ? `Removing "${removeTarget.name}" disables your only TOTP factor until you enroll a replacement.`
                  : `Remove "${removeTarget.name}" from your account?`}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRemoveTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void handleConfirmRemoveFactor()}
              >
                Remove authenticator
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirmation Modal: Session Revocation */}
      <Modal
        open={Boolean(sessionConfirm)}
        title={
          sessionConfirm === "sign_out_all"
            ? "Sign out all sessions?"
            : "Revoke other sessions?"
        }
        onClose={() => setSessionConfirm(null)}
        className="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {sessionConfirm === "sign_out_all"
              ? "Every active browser and device—including this one—will be signed out immediately."
              : "All other active browser sessions will be terminated. Your current session on this device stays signed in."}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSessionConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={sessionConfirm === "sign_out_all" ? "danger" : "primary"}
              size="sm"
              disabled={busy}
              onClick={() => void handleConfirmSessionAction()}
            >
              {sessionConfirm === "sign_out_all"
                ? "Sign out all sessions"
                : "Revoke other sessions"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
