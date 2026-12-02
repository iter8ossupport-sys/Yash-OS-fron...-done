import { useState } from "react";
import { Cloud, CloudOff, KeyRound, LogIn } from "lucide-react";
import { toast } from "sonner";
import { useAuthSync, validateStrongPassword } from "@/lib/os/cloud";
import { Button, Input, Label } from "@/components/os/ui";
import { OwnerSecuritySection } from "./OwnerSecuritySection";

export function AccountSyncPanel() {
  const {
    isConfigured,
    cloudConfigStatus,
    publicSignupEnabled,
    user,
    authLoading,
    passwordRecoveryPending,
    signIn,
    signUp,
    sendPasswordReset,
  } = useAuthSync();

  const [mode, setMode] = useState<"signin" | "signup" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [resetSentMessage, setResetSentMessage] = useState<string | null>(null);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setResetSentMessage(null);

    if (!email.trim()) {
      setAuthError("Enter a valid email address.");
      return;
    }

    if (mode === "reset") {
      setSubmitting(true);
      try {
        const res = await sendPasswordReset(email);
        if (!res.ok) {
          setAuthError(res.error ?? "Failed to send password reset email.");
        } else {
          setResetSentMessage(
            "If this verified owner email exists, a password recovery link has been sent.",
          );
          toast.info("Password recovery email dispatched");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "signup") {
      const check = validateStrongPassword(password);
      if (!check.valid) {
        setAuthError(check.error ?? "Password does not meet requirements.");
        return;
      }
    } else if (!password) {
      setAuthError("Enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        const res = await signIn(email, password);
        if (!res.ok) {
          setAuthError(res.error ?? "Sign-in failed.");
          toast.error(res.error ?? "Sign-in failed.");
        } else {
          setPassword("");
          if (res.mfaRequired) {
            toast.info(
              "Password accepted — enter your 6-digit authenticator code",
            );
          } else {
            toast.success("Signed in to Yash OS Cloud");
          }
        }
      } else {
        const res = await signUp(email, password);
        if (!res.ok) {
          setAuthError(res.error ?? "Sign-up failed.");
          toast.error(res.error ?? "Sign-up failed.");
        } else if (res.needsEmailConfirmation) {
          toast.info("Account created — verify your email to finish sign-in.");
        } else {
          setPassword("");
          toast.success("Account created and signed in");
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!isConfigured) {
    return (
      <div className="space-y-3 rounded-2xl border border-glass-border bg-secondary/20 p-5 text-xs">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <CloudOff className="h-4 w-4 text-muted-foreground" />
          <span>Authentication Backend Not Configured</span>
        </div>
        {cloudConfigStatus.reason === "blocked_loopback_in_production" ? (
          <p role="alert" className="leading-relaxed text-destructive">
            Loopback Supabase URL ({cloudConfigStatus.endpointHost}) is blocked
            in production builds. Set hosted{" "}
            <code className="font-mono text-[11px]">VITE_SUPABASE_URL</code> and{" "}
            <code className="font-mono text-[11px]">
              VITE_SUPABASE_ANON_KEY
            </code>{" "}
            in production environment variables.
          </p>
        ) : (
          <p className="leading-relaxed text-muted-foreground">
            Running in local-only persistence mode. Set{" "}
            <code className="rounded bg-secondary/60 px-1 py-0.5 font-mono text-[11px] text-foreground">
              VITE_SUPABASE_URL
            </code>{" "}
            and{" "}
            <code className="rounded bg-secondary/60 px-1 py-0.5 font-mono text-[11px] text-foreground">
              VITE_SUPABASE_ANON_KEY
            </code>{" "}
            to enable Supabase authentication and cloud sync.
          </p>
        )}
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="rounded-2xl border border-glass-border bg-secondary/20 p-5 text-xs text-muted-foreground">
        Checking active cloud session…
      </div>
    );
  }

  if (!user && !passwordRecoveryPending) {
    return (
      <div className="space-y-4 rounded-2xl border border-glass-border bg-secondary/20 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Owner Sign-In
            </h3>
          </div>
          {cloudConfigStatus.endpointHost && (
            <span className="rounded-full border border-glass-border bg-background/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">
              {cloudConfigStatus.isLocalEndpoint
                ? `Local backend · ${cloudConfigStatus.endpointHost}`
                : `Hosted backend · ${cloudConfigStatus.endpointHost}`}
            </span>
          )}
        </div>

        <form onSubmit={handleAuthSubmit} className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {mode === "reset"
              ? "Enter your verified owner email to receive a password recovery link."
              : "Sign in with your verified owner account."}
          </p>
          <div className={mode === "reset" ? "" : "grid gap-3 sm:grid-cols-2"}>
            <div>
              <Label htmlFor="cloud-auth-email">Owner Email</Label>
              <Input
                id="cloud-auth-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="osbyyash@gmail.com"
              />
            </div>
            {mode !== "reset" && (
              <div>
                <Label htmlFor="cloud-auth-password">Password</Label>
                <Input
                  id="cloud-auth-password"
                  name="password"
                  type="password"
                  autoComplete={
                    mode === "signin" ? "current-password" : "new-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "signup"
                      ? "Min 12 chars (Aa + 0-9)"
                      : "Enter password"
                  }
                />
              </div>
            )}
          </div>
          {authError && (
            <p role="alert" className="text-xs text-destructive">
              {authError}
            </p>
          )}
          {resetSentMessage && (
            <p className="text-xs text-success">{resetSentMessage}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={submitting}
            >
              {mode === "reset" ? (
                <KeyRound className="h-4 w-4" />
              ) : (
                <LogIn className="h-4 w-4" />
              )}
              {mode === "signin"
                ? "Sign In"
                : mode === "signup"
                  ? "Create Owner Account"
                  : "Send Recovery Email"}
            </Button>

            {mode !== "reset" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setMode("reset");
                  setAuthError(null);
                  setResetSentMessage(null);
                }}
              >
                Forgot password?
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setMode("signin");
                  setAuthError(null);
                  setResetSentMessage(null);
                }}
              >
                Back to Sign In
              </Button>
            )}

            {publicSignupEnabled && mode !== "reset" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setMode(mode === "signin" ? "signup" : "signin");
                  setAuthError(null);
                }}
              >
                {mode === "signin"
                  ? "Initial setup: Create account"
                  : "Have an account? Sign in"}
              </Button>
            )}
          </div>
          {!publicSignupEnabled && mode === "signin" && (
            <p className="text-[11px] text-muted-foreground">
              Single-owner mode active: public signup is disabled.
            </p>
          )}
        </form>
      </div>
    );
  }

  return <OwnerSecuritySection />;
}
