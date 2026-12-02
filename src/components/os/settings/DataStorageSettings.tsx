import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Download,
  RotateCcw,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  applyValidatedRestore,
  buildBackupExport,
  buildFactoryResetState,
  collectStorageDiagnostics,
  validateBackupJson,
  type BackupSummary,
} from "@/lib/os/settings";
import {
  buildVerifiedPartitionExport,
  restoreVerifiedPartitionBackup,
  sha256Hex,
} from "@/lib/os/persistence";
import { useOS } from "@/lib/os/store";
import { Button, Modal } from "@/components/os/ui";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { WorkspaceSyncPanel } from "./WorkspaceSyncPanel";

interface PendingRestore {
  rawText: string;
  payload: Record<string, unknown>;
  summary: BackupSummary;
  fileName: string;
}

export function DataStorageSettings() {
  const { state, update, storageEngine, partition, replaceStateWithoutSync } =
    useOS();
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(
    null,
  );
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const rawDiagnostics = collectStorageDiagnostics(state);
  const diagnostics = hydrated
    ? rawDiagnostics
    : {
        ...rawDiagnostics,
        primaryKb: 0,
        p3Kb: 0,
        totalKb: 0,
        p3KnowledgeUnitsCount: 0,
      };

  const exportData = async () => {
    const json =
      storageEngine === "indexeddb"
        ? (await buildVerifiedPartitionExport(partition, state)).json
        : buildBackupExport(state);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = `yash-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      toast.success("Backup created");
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const readFileText = (file: File): Promise<string> => {
    if (typeof file.text === "function") {
      return file.text();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
      reader.readAsText(file);
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const rawText = await readFileText(file);
      e.target.value = "";

      try {
        const parsedObj = JSON.parse(rawText) as Record<string, unknown>;
        if (
          parsedObj &&
          typeof parsedObj === "object" &&
          parsedObj["format"] === "yash-os-verified-backup-v1" &&
          parsedObj["payload"] &&
          typeof parsedObj["checksumSha256"] === "string"
        ) {
          const actualSha = await sha256Hex(
            JSON.stringify(parsedObj["payload"]),
          );
          if (actualSha !== parsedObj["checksumSha256"]) {
            const msg = "Backup verification failed — checksum does not match.";
            setRestoreError(msg);
            toast.error(msg);
            return;
          }
        }
      } catch {
        // Fall through to validateBackupJson
      }

      const validation = validateBackupJson(rawText);
      if (!validation.valid) {
        setRestoreError(validation.error);
        toast.error(validation.error);
        return;
      }
      setRestoreError(null);
      setPendingRestore({
        rawText,
        payload: validation.value.payload,
        summary: validation.value.summary,
        fileName: file.name,
      });
    } catch {
      e.target.value = "";
      const msg = "Could not read backup file.";
      setRestoreError(msg);
      toast.error(msg);
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestore) return;
    if (storageEngine === "indexeddb" && partition) {
      const res = await restoreVerifiedPartitionBackup(
        partition,
        pendingRestore.rawText,
        state,
      );
      if (!res.ok || !res.restoredState) {
        const msg = res.error ?? "Backup verification failed after restore.";
        setRestoreError(msg);
        toast.error(msg);
        setPendingRestore(null);
        return;
      }
      replaceStateWithoutSync(res.restoredState);
      setPendingRestore(null);
      setRestoreError(null);
      toast.success("Backup restored");
      return;
    }

    const payload = pendingRestore.payload;
    update(() => applyValidatedRestore(payload));
    setPendingRestore(null);
    setRestoreError(null);
    toast.success("Backup restored");
  };

  const handleResetData = () => {
    update(() => buildFactoryResetState());
    setIsResetConfirmOpen(false);
    setRestoreError(null);
    toast.success("Workspace reset to defaults");
  };

  return (
    <div>
      <SettingsSectionHeader
        title="Data & Storage"
        description="Synchronization, local workspace imports, and backups."
      />

      <div className="divide-y divide-glass-border/50">
        {/* Cloud Sync & Local Workspace */}
        <WorkspaceSyncPanel />

        {/* Backup & Restore */}
        <section className="space-y-3 py-6">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Backup &amp; Restore
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Export a JSON snapshot or restore a previous backup. Restores are
              validated and previewed before replacing data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button onClick={exportData} variant="primary" size="sm">
              <Download className="h-4 w-4" />
              Create backup
            </Button>

            <label className="inline-flex">
              <input
                type="file"
                aria-label="Import backup file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleFileChange}
              />
              <span className="glass inline-flex h-8 cursor-pointer items-center gap-2 rounded-xl px-3 text-xs font-medium transition hover:bg-accent">
                <Upload className="h-3.5 w-3.5" />
                Restore backup
              </span>
            </label>

            <Button
              variant="danger"
              size="sm"
              onClick={() => setIsResetConfirmOpen(true)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset data
            </Button>
          </div>

          {restoreError && (
            <div
              role="alert"
              className="flex items-start gap-2 text-xs text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{restoreError}</span>
            </div>
          )}
        </section>

        {/* Secondary Expandable Storage Details */}
        <section className="pt-5">
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-left text-xs font-medium text-muted-foreground transition hover:text-foreground"
          >
            <span>Storage details</span>
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform",
                detailsOpen && "rotate-180",
              )}
            />
          </button>

          {detailsOpen && (
            <div
              data-testid="storage-details-panel"
              className="mt-3 space-y-2 border-l border-glass-border pl-3 text-xs"
            >
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Storage engine</span>
                <span className="text-foreground">
                  {storageEngine === "indexeddb"
                    ? "IndexedDB"
                    : "LocalStorage fallback"}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Primary data</span>
                <span className="text-foreground">
                  {diagnostics.primaryKb} KB ({diagnostics.projectCount}{" "}
                  projects, {diagnostics.historyDaysCount} days)
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Priority 3 store</span>
                <span className="text-foreground">
                  {diagnostics.p3Kb} KB ({diagnostics.p3KnowledgeUnitsCount}{" "}
                  units)
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Knowledge items</span>
                <span className="text-foreground">
                  {diagnostics.knowledgeItemsCount}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">
                  Combined local size
                </span>
                <span className="text-foreground">
                  {diagnostics.totalKb} KB · Schema v{diagnostics.schemaVersion}
                </span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Restore Confirmation Modal */}
      {pendingRestore && (
        <Modal
          open={Boolean(pendingRestore)}
          title="Restore backup?"
          onClose={() => setPendingRestore(null)}
          className="max-w-md"
        >
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              Validated{" "}
              <strong className="text-foreground">
                {pendingRestore.fileName}
              </strong>
              . Restoring replaces your current primary OS data with this
              snapshot:
            </p>
            <div className="space-y-1.5 border-y border-glass-border/60 py-3 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Profile</span>
                <span className="font-medium text-foreground">
                  {pendingRestore.summary.userName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Projects</span>
                <span className="font-medium text-foreground">
                  {pendingRestore.summary.projectCount}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">History days</span>
                <span className="font-medium text-foreground">
                  {pendingRestore.summary.historyCount}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Schema</span>
                <span className="font-medium text-foreground">
                  v{pendingRestore.summary.schemaVersion}
                </span>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPendingRestore(null)}
              >
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={confirmRestore}>
                Confirm restore
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Reset Confirmation Modal */}
      {isResetConfirmOpen && (
        <Modal
          open={isResetConfirmOpen}
          title="Reset workspace data?"
          onClose={() => setIsResetConfirmOpen(false)}
          className="max-w-md"
        >
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              This resets active plans, projects, curated knowledge, review
              history, and settings to defaults. Create a backup first if you
              need a copy.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsResetConfirmOpen(false)}
              >
                Cancel
              </Button>
              <Button variant="danger" size="sm" onClick={handleResetData}>
                Reset everything
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
