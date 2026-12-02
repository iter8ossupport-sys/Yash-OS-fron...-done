import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useAuthSync } from "@/lib/os/cloud";
import { OSxSecurityScreen } from "./OSxSecurityScreen";

export function OSAuthGate({ children }: { children: ReactNode }) {
  const {
    isConfigured,
    cloudConfigStatus,
    user,
    authLoading,
    aalLevel,
    passwordRecoveryPending,
  } = useAuthSync();

  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Gate strictly whenever Supabase is configured OR in production builds.
  const requiresAuthGate =
    isConfigured ||
    import.meta.env.PROD ||
    cloudConfigStatus.reason === "blocked_loopback_in_production";

  const sawUnverifiedInSessionRef = useRef(false);
  const [launchCompleted, setLaunchCompleted] = useState(false);

  const isVerifiedAal2 = Boolean(user && aalLevel === "aal2");

  useEffect(() => {
    if (!requiresAuthGate) return;
    if (!authLoading && !isVerifiedAal2) {
      sawUnverifiedInSessionRef.current = true;
      setLaunchCompleted(false);
    }
  }, [requiresAuthGate, authLoading, isVerifiedAal2]);

  const handleLaunchComplete = useCallback(() => {
    sawUnverifiedInSessionRef.current = false;
    setLaunchCompleted(true);
    if (passwordRecoveryPending) {
      void navigate({
        to: "/settings",
        search: { section: "security" },
        replace: true,
      });
      return;
    }
    if (pathname !== "/") {
      void navigate({ to: "/", replace: true });
    }
  }, [navigate, passwordRecoveryPending, pathname]);

  if (!requiresAuthGate) {
    return <>{children}</>;
  }

  // While booting session or when user is not verified at AAL2, never expose AppShell or protected routes.
  if (authLoading || !isVerifiedAal2) {
    return <OSxSecurityScreen />;
  }

  // After interactive Stage 1 -> Stage 2 -> AAL2 verification, show Stage 3 rocket launch transition once.
  if (sawUnverifiedInSessionRef.current && !launchCompleted) {
    return (
      <OSxSecurityScreen
        launchingStage3
        onCompleteLaunch={handleLaunchComplete}
      />
    );
  }

  return <>{children}</>;
}
