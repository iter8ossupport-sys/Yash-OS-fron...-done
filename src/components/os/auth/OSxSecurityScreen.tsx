import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Rocket,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  useAuthSync,
  validateStrongPassword,
  type TotpEnrollmentPayload,
} from "@/lib/os/cloud";
import { Button, Glass, Input, Label } from "@/components/os/ui";
import { OSxRocketTrack, type SecurityStage } from "./OSxRocketTrack";

function classifyTotpError(rawError: string | undefined): {
  kind: "expired" | "invalid";
  message: string;
} {
  const raw = rawError ?? "Verification failed.";
  if (/expired|timed?\s*out/i.test(raw)) {
    return {
      kind: "expired",
      message:
        "This 6-digit code has expired. Wait for the next code in your authenticator app and try again.",
    };
  }
  if (/invalid|mismatch|incorrect|unrecognized|not valid/i.test(raw)) {
    return {
      kind: "invalid",
      message:
        "That authenticator code was not accepted. Check your authenticator app and enter the current 6-digit code.",
    };
  }
  return { kind: "invalid", message: raw };
}

export function OSxSecurityScreen({
  launchingStage3 = false,
  onCompleteLaunch,
}: {
  launchingStage3?: boolean;
  onCompleteLaunch?: () => void;
}) {
  const {
    isConfigured,
    cloudConfigStatus,
    publicSignupEnabled,
    user,
    authLoading,
    aalLevel,
    mfaFactors,
    signIn,
    signUp,
    signOut,
    enrollTotp,
    verifyTotpCode,
    sendPasswordReset,
  } = useAuthSync();

  const [stage1Mode, setStage1Mode] = useState<"signin" | "signup" | "reset">(
    "signin",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [stage1Error, setStage1Error] = useState<string | null>(null);
  const [resetSentMessage, setResetSentMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [totpCode, setTotpCode] = useState("");
  const [selectedFactorId, setSelectedFactorId] = useState("");
  const [totpError, setTotpError] = useState<{
    kind: "expired" | "invalid";
    message: string;
  } | null>(null);
  const [verifyingTotp, setVerifyingTotp] = useState(false);

  // One-time inline TOTP enrollment only if an authenticated AAL1 user has zero verified factors
  const [pendingEnrollment, setPendingEnrollment] =
    useState<TotpEnrollmentPayload | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [enrolling, setEnrolling] = useState(false);

  const totpInputRef = useRef<HTMLInputElement | null>(null);

  const verifiedFactors = mfaFactors.filter((f) => f.status === "verified");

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

  const isStage3 = Boolean(launchingStage3 && user && aalLevel === "aal2");
  const isStage2 = Boolean(!isStage3 && user && aalLevel !== "aal2");
  const activeStage: SecurityStage = isStage3 ? 3 : isStage2 ? 2 : 1;
  const progress: 0 | 50 | 100 =
    activeStage === 3 ? 100 : activeStage === 2 ? 50 : 0;

  useEffect(() => {
    if (isStage2 && verifiedFactors.length > 0) {
      totpInputRef.current?.focus();
    }
  }, [isStage2, verifiedFactors.length]);

  useEffect(() => {
    if (!isStage3 || !onCompleteLaunch) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(onCompleteLaunch, reduced ? 180 : 1200);
    return () => window.clearTimeout(timer);
  }, [isStage3, onCompleteLaunch]);

  const handleStage1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStage1Error(null);
    setResetSentMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setStage1Error("Enter a valid email address.");
      return;
    }

    if (stage1Mode === "reset") {
      setSubmitting(true);
      try {
        const res = await sendPasswordReset(trimmedEmail);
        if (!res.ok) {
          setStage1Error(res.error ?? "Unable to send recovery email.");
        } else {
          setResetSentMessage(
            "If this verified owner email exists, a recovery link has been sent.",
          );
          toast.info("Password recovery email dispatched");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (stage1Mode === "signup") {
      const pwCheck = validateStrongPassword(password);
      if (!pwCheck.valid) {
        setStage1Error(pwCheck.error ?? "Password does not meet policy.");
        return;
      }
    } else if (!password) {
      setStage1Error("Enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      if (stage1Mode === "signin") {
        const res = await signIn(trimmedEmail, password);
        if (!res.ok) {
          setStage1Error(res.error ?? "Invalid email or password.");
          return;
        }
        setPassword("");
        setTotpCode("");
        setTotpError(null);
      } else {
        const res = await signUp(trimmedEmail, password);
        if (!res.ok) {
          setStage1Error(res.error ?? "Unable to create owner account.");
          return;
        }
        if (res.needsEmailConfirmation) {
          setStage1Error(
            "Account created. Email confirmation alone does not grant OS access—confirm your email, then sign in with password and TOTP.",
          );
          return;
        }
        setPassword("");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStage2Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpError(null);

    const factorId = selectedFactorId || verifiedFactors[0]?.id;
    if (!factorId) {
      setTotpError({
        kind: "invalid",
        message: "No verified TOTP authenticator factor is available.",
      });
      return;
    }
    if (!/^\d{6}$/.test(totpCode)) {
      setTotpError({
        kind: "invalid",
        message: "Enter the full 6-digit code from your authenticator app.",
      });
      return;
    }

    setVerifyingTotp(true);
    try {
      const res = await verifyTotpCode(factorId, totpCode);
      if (!res.ok) {
        setTotpError(classifyTotpError(res.error));
        return;
      }
      setTotpCode("");
      setTotpError(null);
    } finally {
      setVerifyingTotp(false);
    }
  };

  const handleStartInlineEnrollment = async () => {
    setTotpError(null);
    setEnrolling(true);
    try {
      const res = await enrollTotp("Phone Authenticator");
      if (!res.ok || !res.enrollment) {
        setTotpError({
          kind: "invalid",
          message: res.error ?? "Could not start authenticator setup.",
        });
        return;
      }
      setPendingEnrollment(res.enrollment);
      setEnrollCode("");
    } finally {
      setEnrolling(false);
    }
  };

  const handleConfirmInlineEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnrollment) return;
    setTotpError(null);
    if (!/^\d{6}$/.test(enrollCode)) {
      setTotpError({
        kind: "invalid",
        message: "Enter the 6-digit code from your authenticator app.",
      });
      return;
    }
    setVerifyingTotp(true);
    try {
      const res = await verifyTotpCode(pendingEnrollment.factorId, enrollCode);
      if (!res.ok) {
        setTotpError(classifyTotpError(res.error));
        return;
      }
      setPendingEnrollment(null);
      setEnrollCode("");
    } finally {
      setVerifyingTotp(false);
    }
  };

  const configBlocked = !isConfigured && !authLoading;

  return (
    <div
      data-testid="osx-security-screen"
      className="relative flex min-h-screen w-full items-center justify-center overflow-x-hidden bg-background px-4 py-6 sm:px-6 sm:py-10"
    >
      <div className="atmosphere" />

      <div className="relative z-10 w-full max-w-4xl">
        <div className="grid gap-5 lg:grid-cols-[310px_minmax(0,1fr)] lg:items-stretch">
          {/* Left: Rocket progress visualization (compact bar on mobile, vertical track on desktop) */}
          <OSxRocketTrack
            stage={activeStage}
            progress={progress}
            checkingSession={authLoading}
          />

          {/* Right: Authentication Panel */}
          <Glass
            strong
            className="flex flex-col justify-center rounded-3xl p-5 sm:p-8"
          >
            {authLoading ? (
              <div
                data-testid="osx-checking-session"
                className="flex flex-col items-center justify-center space-y-3 py-10 text-center"
              >
                <Loader2 className="h-8 w-8 animate-spin text-primary motion-reduce:animate-none" />
                <h1 className="font-display text-xl font-semibold text-foreground">
                  Checking OSx Security session
                </h1>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Verifying saved credentials and authenticator assurance before
                  unlocking Yash OS.
                </p>
              </div>
            ) : configBlocked ? (
              <div
                data-testid="osx-config-error"
                role="alert"
                className="space-y-4 py-4"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-destructive/30 bg-destructive/15 text-destructive">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="font-display text-xl font-semibold text-foreground">
                    Authentication backend unavailable
                  </h1>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {cloudConfigStatus.reason ===
                    "blocked_loopback_in_production"
                      ? `Loopback Supabase URL (${cloudConfigStatus.endpointHost}) is blocked in production builds. Configure your hosted VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.`
                      : "Set hosted VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY environment variables to unlock Yash OS."}
                  </p>
                </div>
              </div>
            ) : isStage3 ? (
              <div
                data-testid="osx-stage-3-launch"
                className="space-y-5 py-6 text-center sm:py-8"
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan/40 bg-cyan/15 text-cyan">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-cyan">
                    AAL2 Verified · 100%
                  </div>
                  <h1 className="font-display text-2xl font-semibold text-foreground sm:text-3xl">
                    Launching Yash OS
                  </h1>
                  <p className="mx-auto max-w-sm text-sm text-muted-foreground">
                    Identity and authenticator checks succeeded. Opening your
                    workspace now.
                  </p>
                </div>
                {onCompleteLaunch && (
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    onClick={onCompleteLaunch}
                    className="h-11 w-full sm:w-auto"
                    data-testid="osx-enter-os-btn"
                  >
                    <Rocket className="h-4 w-4" />
                    Open Yash OS
                  </Button>
                )}
              </div>
            ) : isStage2 ? (
              <div data-testid="osx-stage-2-totp" className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Step 2 of 2 · Authenticator
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setTotpCode("");
                      setTotpError(null);
                      void signOut();
                    }}
                    className="h-9 px-2.5 text-xs"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Use another account
                  </Button>
                </div>

                <div>
                  <h1 className="font-display text-2xl font-semibold text-foreground">
                    Enter authenticator code
                  </h1>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    Signed in as{" "}
                    <span className="font-medium text-foreground">
                      {user?.email}
                    </span>
                    . Enter the 6-digit code from your authenticator app to
                    reach AAL2 and unlock Yash OS.
                  </p>
                </div>

                {verifiedFactors.length > 0 ? (
                  <form
                    onSubmit={handleStage2Submit}
                    className="space-y-4"
                    data-testid="mfa-aal2-challenge"
                  >
                    {verifiedFactors.length > 1 && (
                      <div>
                        <Label htmlFor="osx-mfa-factor">Authenticator</Label>
                        <select
                          id="osx-mfa-factor"
                          value={selectedFactorId}
                          onChange={(e) => setSelectedFactorId(e.target.value)}
                          className="h-11 w-full rounded-xl border border-input bg-secondary/60 px-3 text-base text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:text-sm"
                        >
                          {verifiedFactors.map((f) => (
                            <option
                              key={f.id}
                              value={f.id}
                              className="bg-popover"
                            >
                              {f.friendlyName}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <Label htmlFor="osx-totp-code">
                        6-digit authenticator code
                      </Label>
                      <input
                        ref={totpInputRef}
                        id="osx-totp-code"
                        name="totpChallengeCode"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={totpCode}
                        onChange={(e) => {
                          const digitsOnly = e.target.value
                            .replace(/\D/g, "")
                            .slice(0, 6);
                          setTotpCode(digitsOnly);
                          if (totpError) setTotpError(null);
                        }}
                        placeholder="000000"
                        aria-invalid={Boolean(totpError)}
                        aria-describedby="osx-totp-hint"
                        className="h-12 w-full rounded-xl border border-input bg-secondary/60 px-3 py-2 text-center font-mono text-lg tracking-[0.4em] tabular-nums text-foreground placeholder:text-muted-foreground/70 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30 dark:border-white/10 dark:bg-[#0b1220]/70"
                      />
                      <p
                        id="osx-totp-hint"
                        className="mt-1.5 text-xs text-muted-foreground"
                      >
                        Codes refresh every 30 seconds in your authenticator
                        app.
                      </p>
                    </div>

                    {totpError && (
                      <div
                        role="alert"
                        data-testid="osx-totp-error"
                        className="flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive"
                      >
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="space-y-1">
                          <div>{totpError.message}</div>
                          {totpError.kind === "expired" && (
                            <button
                              type="button"
                              onClick={() => {
                                setTotpCode("");
                                setTotpError(null);
                                totpInputRef.current?.focus();
                              }}
                              className="font-semibold underline underline-offset-2"
                            >
                              Clear and enter new code
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      disabled={verifyingTotp}
                      className="h-11 w-full"
                      data-testid="mfa-verify-challenge-btn"
                    >
                      {verifyingTotp ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                          Verifying code…
                        </>
                      ) : (
                        <>
                          Verify &amp; Launch Yash OS
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </Button>
                  </form>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-foreground">
                      Your session is authenticated at AAL1, but TOTP
                      verification (AAL2) is required before opening Yash OS.
                    </div>
                    {!pendingEnrollment ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="lg"
                        disabled={enrolling}
                        onClick={() => void handleStartInlineEnrollment()}
                        className="h-11 w-full"
                      >
                        {enrolling
                          ? "Preparing authenticator…"
                          : "Set Up Authenticator to Continue"}
                      </Button>
                    ) : (
                      <form
                        onSubmit={handleConfirmInlineEnrollment}
                        className="space-y-3"
                        data-testid="totp-enroll-panel"
                      >
                        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-glass-border bg-secondary/30 p-3">
                          <img
                            src={pendingEnrollment.qrCodeDataUrl}
                            alt="TOTP Authenticator QR Code"
                            width={128}
                            height={128}
                            className="rounded-lg border border-glass-border bg-white p-1.5"
                          />
                          <div className="min-w-[180px] flex-1 space-y-1.5 text-xs">
                            <div className="font-medium text-foreground">
                              Scan with Aegis, Ente Auth, or Google
                              Authenticator
                            </div>
                            <div className="flex items-center gap-1.5">
                              <code className="flex-1 truncate rounded bg-background/60 px-2 py-1 font-mono text-[11px]">
                                {pendingEnrollment.secret}
                              </code>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label="Copy setup key"
                                onClick={() => {
                                  void navigator.clipboard
                                    ?.writeText(pendingEnrollment.secret)
                                    .then(() => toast.info("Setup key copied"));
                                }}
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        </div>

                        <div>
                          <Label htmlFor="osx-enroll-totp-code">
                            Enter 6-digit code to activate
                          </Label>
                          <Input
                            id="osx-enroll-totp-code"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={enrollCode}
                            onChange={(e) => {
                              setEnrollCode(
                                e.target.value.replace(/\D/g, "").slice(0, 6),
                              );
                              if (totpError) setTotpError(null);
                            }}
                            placeholder="000000"
                            className="h-12 text-center font-mono text-lg tracking-[0.4em] tabular-nums"
                          />
                        </div>

                        {totpError && (
                          <p role="alert" className="text-xs text-destructive">
                            {totpError.message}
                          </p>
                        )}

                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          disabled={verifyingTotp}
                          className="h-11 w-full"
                        >
                          {verifyingTotp
                            ? "Verifying…"
                            : "Activate Authenticator & Continue"}
                        </Button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div data-testid="osx-stage-1-credentials" className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                    <KeyRound className="h-3.5 w-3.5" />
                    {stage1Mode === "reset"
                      ? "Account Recovery"
                      : "Step 1 of 2 · Sign In"}
                  </span>
                  {!publicSignupEnabled && (
                    <span className="text-[11px] text-muted-foreground">
                      Single-owner access
                    </span>
                  )}
                </div>

                <div>
                  <h1 className="font-display text-2xl font-semibold text-foreground">
                    {stage1Mode === "reset"
                      ? "Reset owner password"
                      : stage1Mode === "signup"
                        ? "Create owner account"
                        : "Sign in to Yash OS"}
                  </h1>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {stage1Mode === "reset"
                      ? "Enter your verified owner email to receive a password recovery link."
                      : "Authenticate with your owner email and password, then confirm with your authenticator."}
                  </p>
                </div>

                <form
                  onSubmit={handleStage1Submit}
                  className="space-y-4"
                  noValidate
                >
                  <div>
                    <Label htmlFor="osx-login-email">Email</Label>
                    <Input
                      id="osx-login-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (stage1Error) setStage1Error(null);
                      }}
                      placeholder="osbyyash@gmail.com"
                      className="h-11 text-base sm:text-sm"
                    />
                  </div>

                  {stage1Mode !== "reset" && (
                    <div>
                      <Label htmlFor="osx-login-password">Password</Label>
                      <div className="relative">
                        <Input
                          id="osx-login-password"
                          name="password"
                          type={showPassword ? "text" : "password"}
                          autoComplete={
                            stage1Mode === "signin"
                              ? "current-password"
                              : "new-password"
                          }
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (stage1Error) setStage1Error(null);
                          }}
                          placeholder={
                            stage1Mode === "signup"
                              ? "Min 12 characters (Aa + 0-9)"
                              : "Enter your password"
                          }
                          className="h-11 pr-11 text-base sm:text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={
                            showPassword ? "Hide password" : "Show password"
                          }
                          aria-pressed={showPassword}
                          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {stage1Error && (
                    <div
                      role="alert"
                      data-testid="osx-stage1-error"
                      className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{stage1Error}</span>
                    </div>
                  )}

                  {resetSentMessage && (
                    <div
                      role="status"
                      className="rounded-xl border border-success/40 bg-success/10 p-3 text-xs leading-relaxed text-success"
                    >
                      {resetSentMessage}
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    disabled={submitting}
                    className="h-11 w-full"
                    data-testid="osx-continue-btn"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                        {stage1Mode === "reset"
                          ? "Sending recovery email…"
                          : "Verifying credentials…"}
                      </>
                    ) : stage1Mode === "reset" ? (
                      "Send Recovery Email"
                    ) : stage1Mode === "signup" ? (
                      "Create Owner Account"
                    ) : (
                      <>
                        Continue
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    {stage1Mode !== "reset" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setStage1Mode("reset");
                          setStage1Error(null);
                          setResetSentMessage(null);
                        }}
                        className="py-1 text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
                      >
                        Forgot password?
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setStage1Mode("signin");
                          setStage1Error(null);
                          setResetSentMessage(null);
                        }}
                        className="py-1 text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
                      >
                        Back to Sign In
                      </button>
                    )}

                    {publicSignupEnabled && stage1Mode !== "reset" && (
                      <button
                        type="button"
                        onClick={() => {
                          setStage1Mode(
                            stage1Mode === "signin" ? "signup" : "signin",
                          );
                          setStage1Error(null);
                        }}
                        className="py-1 text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
                      >
                        {stage1Mode === "signin"
                          ? "Initial setup: Create account"
                          : "Have an account? Sign in"}
                      </button>
                    )}
                  </div>
                </form>
              </div>
            )}
          </Glass>
        </div>
      </div>
    </div>
  );
}
