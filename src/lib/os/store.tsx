import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { initialState } from "./seed";
import { syncPrioritiesWithProjects } from "./logic";
import { migrateOSState } from "./reviews/migrations";
import {
  bootstrapPersistence,
  isIndexedDBAvailable,
  persistOSStateToPartition,
  type MigrationManifest,
  type PartitionDescriptor,
} from "./persistence";
import type { OSState } from "./types";

const KEY = "yash-os-v1";
type Ctx = {
  state: OSState;
  update: (fn: (s: OSState) => OSState) => void;
  goalsOpen: boolean;
  setGoalsOpen: (v: boolean) => void;
  persistenceReady: boolean;
  storageEngine: "indexeddb" | "localstorage-fallback";
  partition: PartitionDescriptor | null;
  deviceWorkspaceId: string | null;
  migrationManifest: MigrationManifest | null;
  switchAccountPartition: (
    authUserId: string | null,
  ) => Promise<PartitionDescriptor | null>;
  replaceStateWithoutSync: (next: OSState) => void;
  onSyncMutationsQueued?: (() => void) | undefined;
  registerSyncQueuedListener: (cb: (() => void) | null) => void;
};
const OSContext = createContext<Ctx | null>(null);

export function OSProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<OSState>(() =>
    syncPrioritiesWithProjects(migrateOSState(initialState)),
  );
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [storageEngine, setStorageEngine] = useState<
    "indexeddb" | "localstorage-fallback"
  >("localstorage-fallback");
  const [partition, setPartition] = useState<PartitionDescriptor | null>(null);
  const [deviceWorkspaceId, setDeviceWorkspaceId] = useState<string | null>(
    null,
  );
  const [migrationManifest, setMigrationManifest] =
    useState<MigrationManifest | null>(null);

  const bootSeqRef = useRef(0);
  const skipNextPersistRef = useRef(false);
  const skipNextSyncEnqueueRef = useRef(false);
  const syncQueuedListenerRef = useRef<(() => void) | null>(null);

  const registerSyncQueuedListener = useCallback((cb: (() => void) | null) => {
    syncQueuedListenerRef.current = cb;
  }, []);

  const switchAccountPartition = useCallback(
    async (authUserId: string | null): Promise<PartitionDescriptor | null> => {
      if (!isIndexedDBAvailable()) return null;
      const seq = ++bootSeqRef.current;
      const boot = await bootstrapPersistence(authUserId);
      if (seq !== bootSeqRef.current) {
        return boot.partition;
      }
      skipNextPersistRef.current = true;
      setStorageEngine(boot.engine);
      setPartition(boot.partition);
      setDeviceWorkspaceId(boot.deviceWorkspaceId);
      setMigrationManifest(boot.manifest);
      setState(boot.osState);
      setHydrated(true);
      return boot.partition;
    },
    [],
  );

  const replaceStateWithoutSync = useCallback((next: OSState) => {
    skipNextSyncEnqueueRef.current = true;
    setState(syncPrioritiesWithProjects(migrateOSState(next)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const seq = ++bootSeqRef.current;
    if (isIndexedDBAvailable()) {
      bootstrapPersistence(null)
        .then((boot) => {
          if (cancelled || seq !== bootSeqRef.current) return;
          skipNextPersistRef.current = true;
          setStorageEngine(boot.engine);
          setPartition(boot.partition);
          setDeviceWorkspaceId(boot.deviceWorkspaceId);
          setMigrationManifest(boot.manifest);
          setState(boot.osState);
          setHydrated(true);
        })
        .catch(() => {
          if (cancelled || seq !== bootSeqRef.current) return;
          // Safe fallback to LocalStorage if IndexedDB fails (e.g., private browsing restriction)
          try {
            const raw = localStorage.getItem(KEY);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (
                parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
              ) {
                setState(syncPrioritiesWithProjects(migrateOSState(parsed)));
              }
            }
          } catch {
            /* ignore corrupt or inaccessible stored payload */
          } finally {
            setStorageEngine("localstorage-fallback");
            setHydrated(true);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    // Synchronous LocalStorage hydration when IndexedDB is unavailable (SSR / unit test harnesses)
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          setState(syncPrioritiesWithProjects(migrateOSState(parsed)));
        }
      }
    } catch {
      /* ignore corrupt or inaccessible stored payload */
    } finally {
      setStorageEngine("localstorage-fallback");
      setHydrated(true);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }

    if (storageEngine === "indexeddb" && partition) {
      const shouldEnqueue =
        partition.kind === "authenticated" && !skipNextSyncEnqueueRef.current;
      skipNextSyncEnqueueRef.current = false;
      void persistOSStateToPartition(partition, state, {
        enqueueSync: shouldEnqueue,
      })
        .then(({ queuedMutations }) => {
          if (queuedMutations > 0 && syncQueuedListenerRef.current) {
            syncQueuedListenerRef.current();
          }
        })
        .catch((err) => {
          console.error("[Yash OS] IndexedDB persist failed:", err);
        });
      return;
    }

    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore QuotaExceededError or disabled storage */
    }
  }, [state, hydrated, storageEngine, partition]);

  useEffect(() => {
    const apply = () => {
      const dark =
        state.theme === "dark" ||
        (state.theme === "system" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [state.theme]);

  const update = useCallback((fn: (s: OSState) => OSState) => setState(fn), []);
  return (
    <OSContext.Provider
      value={{
        state,
        update,
        goalsOpen,
        setGoalsOpen,
        persistenceReady: hydrated,
        storageEngine,
        partition,
        deviceWorkspaceId,
        migrationManifest,
        switchAccountPartition,
        replaceStateWithoutSync,
        registerSyncQueuedListener,
      }}
    >
      {children}
    </OSContext.Provider>
  );
}

export function useOS() {
  const c = useContext(OSContext);
  if (!c) throw new Error("useOS outside provider");
  return c;
}

export function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [active]);
  return now;
}

export const fmtTime = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return (
    (h ? `${h}:` : "") +
    `${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
  );
};
export const fmtMin = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
