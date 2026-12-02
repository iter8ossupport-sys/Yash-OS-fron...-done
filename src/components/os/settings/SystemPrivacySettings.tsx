import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthSync } from "@/lib/os/cloud";
import { APP_VERSION, collectStorageDiagnostics } from "@/lib/os/settings";
import { useOS } from "@/lib/os/store";
import { SettingsSectionHeader } from "./SettingsSectionHeader";

export function SystemPrivacySettings() {
  const { state, storageEngine, partition } = useOS();
  const { isConfigured, cloudConfigStatus, aalLevel, user } = useAuthSync();
  const [diagOpen, setDiagOpen] = useState(false);

  const diagnostics = collectStorageDiagnostics(state);

  return (
    <div>
      <SettingsSectionHeader
        title="System & Privacy"
        description="Application info and privacy guarantees."
      />

      <div className="divide-y divide-glass-border/50 text-xs">
        <div className="flex items-center justify-between gap-4 pb-4">
          <span className="text-sm font-medium text-foreground">
            Yash OS version
          </span>
          <span className="text-muted-foreground">v{APP_VERSION}</span>
        </div>

        <div className="space-y-1.5 py-4">
          <div className="text-sm font-medium text-foreground">
            Storage &amp; synchronization
          </div>
          {isConfigured ? (
            <p className="leading-relaxed text-muted-foreground">
              Workspace records stay scoped in partitioned browser storage and
              synchronize with{" "}
              <span className="text-foreground">
                {cloudConfigStatus.endpointHost}
              </span>{" "}
              only after password and authenticator verification (
              {user ? (aalLevel ?? "aal1").toUpperCase() : "signed out"}).
            </p>
          ) : (
            <p className="leading-relaxed text-muted-foreground">
              Running in local-only fallback mode without remote
              synchronization.
            </p>
          )}
        </div>

        <div className="space-y-1.5 py-4">
          <div className="text-sm font-medium text-foreground">
            Privacy guarantees
          </div>
          <p className="leading-relaxed text-muted-foreground">
            TOTP authenticator secrets are never written to browser storage,
            device fingerprinting is never used, and Priority 2 financial
            records stay excluded from diagnostics and knowledge graphs.
          </p>
        </div>

        {/* Secondary diagnostics tucked cleanly behind disclosure */}
        <div className="pt-4">
          <button
            type="button"
            aria-expanded={diagOpen}
            onClick={() => setDiagOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-left font-medium text-muted-foreground transition hover:text-foreground"
          >
            <span>System details</span>
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform",
                diagOpen && "rotate-180",
              )}
            />
          </button>

          {diagOpen && (
            <div className="mt-3 space-y-2 border-l border-glass-border pl-3">
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Schema version</span>
                <span className="text-foreground">
                  v{diagnostics.schemaVersion}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Storage engine</span>
                <span className="text-foreground">
                  {storageEngine === "indexeddb"
                    ? partition?.kind === "authenticated"
                      ? "IndexedDB (account)"
                      : "IndexedDB (local)"
                    : "LocalStorage fallback"}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Total local size</span>
                <span className="text-foreground">
                  ~{diagnostics.totalKb} KB
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
