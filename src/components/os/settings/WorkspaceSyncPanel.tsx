import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Download,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { useAuthSync } from "@/lib/os/cloud";
import {
  buildVerifiedPartitionExport,
  type MigrationRecordCounts,
} from "@/lib/os/persistence";
import { buildBackupExport } from "@/lib/os/settings";
import { useOS } from "@/lib/os/store";
import { Button } from "@/components/os/ui";

function summarizeRecordCount(counts: MigrationRecordCounts | null): number {
  if (!counts) return 0;
  return (
    counts.projects +
    counts.projectGoals +
    counts.milestones +
    counts.projectDocuments +
    counts.dailyPlans +
    counts.tasks +
    counts.knowledgeItems +
    counts.dayRecords +
    counts.periodReviews +
    counts.p3KnowledgeUnits +
    counts.p3ActiveInquiries
  );
}

export function WorkspaceSyncPanel() {
  const { state, storageEngine, partition } = useOS();
  const {
    isConfigured,
    user,
    syncStatus,
    syncError,
    lastSyncedAt,
    pendingCount,
    failedCount,
    conflicts,
    pendingAdoption,
    anonymousSummary,
    mfaRequired,
    syncNow,
    resolveConflict,
    adoptAnonymousData,
    dismissAdoption,
  } = useAuthSync();

  const [showImportPreview, setShowImportPreview] = useState(false);
  const [importConfirmed, setImportConfirmed] = useState(false);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pendingAdoption) {
      setShowImportPreview(true);
    }
  }, [pendingAdoption]);

  const handleResolve = async (
    operationId: string,
    resolution: "keep_server" | "keep_local",
  ) => {
    const res = await resolveConflict(operationId, resolution);
    if (res.ok) {
      toast.success(
        resolution === "keep_server"
          ? "Kept cloud version"
          : "Re-applied local change",
      );
    } else {
      toast.error(res.error ?? "Failed to resolve conflict");
    }
  };

  const handleBackupBeforeImport = async () => {
    setImportError(null);
    try {
      const json =
        storageEngine === "indexeddb"
          ? (await buildVerifiedPartitionExport(partition, state)).json
          : buildBackupExport(state);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `yash-os-pre-import-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setBackupDownloaded(true);
        toast.success("Pre-import backup downloaded");
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setImportError("Could not export pre-import backup.");
    }
  };

  const handleConfirmImport = async () => {
    if (!importConfirmed) return;
    setImportError(null);
    setBusy(true);
    try {
      const res = await adoptAnonymousData();
      if (!res.ok) {
        setImportError(res.error ?? "Failed to import local workspace.");
        toast.error(res.error ?? "Failed to import local workspace.");
        return;
      }
      setShowImportPreview(false);
      setImportConfirmed(false);
      toast.success("Local workspace imported and queued for sync");
    } finally {
      setBusy(false);
    }
  };

  if (!isConfigured || !user || mfaRequired) {
    return (
      <section data-testid="section-cloud-sync" className="space-y-1.5 pb-6">
        <h3 className="text-sm font-semibold text-foreground">Cloud Sync</h3>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <CloudOff className="h-3.5 w-3.5" />
          <span>
            {!isConfigured
              ? "Offline — remote cloud sync is not configured."
              : "Locked — complete AAL2 verification in OSx Security to sync."}
          </span>
        </div>
      </section>
    );
  }

  const isOnline =
    typeof navigator === "undefined" || navigator.onLine !== false;

  const statusMeta: {
    label: string;
    tone: "success" | "warning" | "danger" | "neutral";
  } =
    syncStatus === "syncing"
      ? { label: "Syncing", tone: "neutral" }
      : !isOnline
        ? { label: "Offline", tone: "warning" }
        : conflicts.length > 0 || syncStatus === "conflict"
          ? { label: "Conflict — action needed", tone: "warning" }
          : syncStatus === "error" || failedCount > 0
            ? { label: "Failed — retry available", tone: "danger" }
            : syncStatus === "synced" && pendingCount === 0
              ? { label: "Synced", tone: "success" }
              : pendingCount > 0
                ? { label: `Pending (${pendingCount} queued)`, tone: "neutral" }
                : { label: "Ready", tone: "neutral" };

  const anonCounts =
    anonymousSummary?.counts ?? pendingAdoption?.counts ?? null;
  const anonTotalRecords = summarizeRecordCount(anonCounts);
  const hasAnonymousWorkspace = Boolean(
    anonymousSummary?.hasData || pendingAdoption,
  );

  return (
    <>
      {/* Primary: Cloud Sync */}
      <section data-testid="section-cloud-sync" className="space-y-3 pb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              Cloud Sync
            </h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-foreground">{user.email}</span>
              <span
                className={
                  statusMeta.tone === "success"
                    ? "inline-flex items-center gap-1 font-medium text-success"
                    : statusMeta.tone === "danger"
                      ? "font-medium text-destructive"
                      : statusMeta.tone === "warning"
                        ? "font-medium text-warning"
                        : "text-muted-foreground"
                }
              >
                {statusMeta.tone === "success" && (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {statusMeta.label}
              </span>
              {lastSyncedAt && (
                <span className="text-muted-foreground">
                  Last synced {new Date(lastSyncedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>

          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void syncNow()}
            disabled={syncStatus === "syncing"}
            className="shrink-0 self-start sm:self-auto"
          >
            <RefreshCw
              className={
                syncStatus === "syncing"
                  ? "h-3.5 w-3.5 animate-spin"
                  : "h-3.5 w-3.5"
              }
            />
            Sync now
          </Button>
        </div>

        {syncError && (
          <p role="alert" className="text-xs text-destructive">
            {syncError}
          </p>
        )}

        {conflicts.length > 0 && (
          <div className="space-y-2.5 border-l-2 border-warning pl-3 pt-1 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-warning">
              <AlertTriangle className="h-3.5 w-3.5" />
              {conflicts.length} sync conflict(s) require resolution
            </div>
            {conflicts.map((c) => (
              <div key={c.operationId} className="space-y-2 pt-1">
                <div className="text-foreground">
                  {c.tableName}:{" "}
                  {c.conflictContext?.message ?? "Version conflict"}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={() =>
                      void handleResolve(c.operationId, "keep_server")
                    }
                  >
                    {c.conflictContext?.kind === "UPDATE_VS_DELETED"
                      ? "Accept deletion"
                      : "Keep cloud version"}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      void handleResolve(c.operationId, "keep_local")
                    }
                  >
                    {c.conflictContext?.kind === "UPDATE_VS_DELETED"
                      ? "Recreate in cloud"
                      : "Overwrite with local"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Secondary: Local Workspace */}
      <section data-testid="section-local-workspace" className="space-y-3 py-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Local Workspace
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {hasAnonymousWorkspace
                ? `Found ${anonTotalRecords} unlinked local browser record(s) stored separately from your cloud account.`
                : "Your authenticated workspace is stored locally per account and never merged silently with unlinked browser data."}
            </p>
          </div>

          {hasAnonymousWorkspace && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() =>
                  setShowImportPreview((prev) => {
                    setImportConfirmed(false);
                    return !prev;
                  })
                }
              >
                {showImportPreview ? "Hide preview" : "Preview import"}
              </Button>
              {pendingAdoption && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    dismissAdoption();
                    setShowImportPreview(false);
                    setImportConfirmed(false);
                  }}
                >
                  Keep separate
                </Button>
              )}
            </div>
          )}
        </div>

        {hasAnonymousWorkspace && showImportPreview && (
          <div
            data-testid="anonymous-import-preview"
            className="space-y-3 border-l-2 border-primary/50 pl-3.5 text-xs"
          >
            {anonymousSummary?.projectNames &&
              anonymousSummary.projectNames.length > 0 && (
                <div className="text-muted-foreground">
                  <span className="font-medium text-foreground">Projects:</span>{" "}
                  {anonymousSummary.projectNames.join(", ")}
                </div>
              )}
            {anonymousSummary?.knowledgeTitles &&
              anonymousSummary.knowledgeTitles.length > 0 && (
                <div className="text-muted-foreground">
                  <span className="font-medium text-foreground">
                    Knowledge items:
                  </span>{" "}
                  {anonymousSummary.knowledgeTitles.join(", ")}
                </div>
              )}
            <p className="text-warning">
              Create a backup before importing if your cloud account already has
              active data.
            </p>
            <label className="flex items-start gap-2 text-foreground">
              <input
                type="checkbox"
                checked={importConfirmed}
                onChange={(e) => setImportConfirmed(e.target.checked)}
                className="mt-0.5 accent-primary"
              />
              <span>
                Import anonymous local records into{" "}
                <strong>{user.email}</strong>.
              </span>
            </label>
            {importError && (
              <p role="alert" className="text-destructive">
                {importError}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!importConfirmed || busy}
                onClick={() => void handleConfirmImport()}
              >
                Confirm import
              </Button>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => void handleBackupBeforeImport()}
              >
                <Download className="h-3.5 w-3.5" />
                {backupDownloaded ? "Backup saved" : "Backup before import"}
              </Button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
