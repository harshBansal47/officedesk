
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

const load = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};

const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Session-only fallback
  }
};

type SyncState = "idle" | "syncing" | "success" | "error";

export default function ExcelSync({ data }: { data: unknown }) {
  const [path, setPath] = useState(() => load("excelPath"));
  const [on, setOn] = useState(() => load("excelOn") === "1");
  const [syncState, setSyncState] = useState<SyncState>("idle");
  const [status, setStatus] = useState("");
  const [lastSynced, setLastSynced] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);

  const busy = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathRef = useRef(path);

  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const sync = async (targetPath = pathRef.current) => {
    if (!targetPath || busy.current) return;

    busy.current = true;
    setSyncState("syncing");
    setStatus("Synchronizing workbook...");

    try {
      await invoke("excel_sync", { path: targetPath });

      if (!mounted.current) return;

      const time = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });

      setLastSynced(time);
      setSyncState("success");
      setStatus("All data saved successfully");
    } catch (error) {
      if (!mounted.current) return;
      setSyncState("error");
      setStatus(`Synchronization failed: ${String(error)}`);
    } finally {
      busy.current = false;
    }
  };

  // Create default workbook if no location exists.
  useEffect(() => {
    if (path) return;

    let active = true;

    const initialize = async () => {
      try {
        const defaultPath = await invoke<string>("default_excel_path");

        if (!active) return;

        setPath(defaultPath);
        pathRef.current = defaultPath;
        store("excelPath", defaultPath);

        setOn(true);
        store("excelOn", "1");

        await sync(defaultPath);
      } catch (error) {
        if (!active) return;
        setSyncState("error");
        setStatus(`Could not create workbook: ${String(error)}`);
      }
    };

    void initialize();

    return () => {
      active = false;
    };
  }, []);

  // Debounced automatic synchronization.
  useEffect(() => {
    if (!on || !path) return;

    if (timer.current) clearTimeout(timer.current);

    timer.current = setTimeout(() => {
      void sync(path);
    }, 5000);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [data, on, path]);

  const toggle = (value: boolean) => {
    setOn(value);
    store("excelOn", value ? "1" : "0");

    if (value) {
      setStatus("Automatic synchronization enabled");
      setSyncState("idle");
    } else {
      setStatus("Automatic synchronization paused");
      setSyncState("idle");
    }
  };

  const choose = async () => {
    try {
      const file = await save({
        defaultPath: "OfficeDesk.xlsx",
        filters: [{ name: "Excel Workbook", extensions: ["xlsx"] }],
      });

      if (!file) return;

      if (timer.current) clearTimeout(timer.current);

      setPath(file);
      pathRef.current = file;
      store("excelPath", file);

      setOn(true);
      store("excelOn", "1");

      await sync(file);
    } catch (error) {
      setSyncState("error");
      setStatus(`Could not select workbook: ${String(error)}`);
    }
  };

  const openFolder = async () => {
    try {
      await invoke("open_officedesk_folder");
    } catch (error) {
      setSyncState("error");
      setStatus(`Could not open folder: ${String(error)}`);
    }
  };

  const fileName = path
    ? path.split(/[\\/]/).filter(Boolean).pop()
    : "OfficeDesk.xlsx";

  const shortPath = path
    ? path.length > 55
      ? `...${path.slice(-52)}`
      : path
    : "Creating default workbook...";

  const stateLabel = {
    idle: on ? "Ready" : "Paused",
    syncing: "Syncing",
    success: "Synced",
    error: "Sync failed",
  }[syncState];

  const statusColor = {
    idle: "text-(--muted)",
    syncing: "text-blue-500",
    success: "text-green-600",
    error: "text-(--danger)",
  }[syncState];

  return (
    <section className="card mt-4 max-w-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-green-500/10 text-green-600">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              className="h-6 w-6"
              aria-hidden="true"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6M8 13h8M8 17h8" />
            </svg>
          </div>

          <div>
            <h3 className="font-semibold">Excel Backup</h3>
            <p className="text-xs text-(--muted)">
              Local business data synchronization
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
            syncState === "success"
              ? "bg-green-500/10 text-green-600"
              : syncState === "error"
                ? "bg-red-500/10 text-(--danger)"
                : syncState === "syncing"
                  ? "bg-blue-500/10 text-blue-500"
                  : "bg-(--muted)/10 text-(--muted)"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              syncState === "success"
                ? "bg-green-500"
                : syncState === "error"
                  ? "bg-red-500"
                  : syncState === "syncing"
                    ? "animate-pulse bg-blue-500"
                    : "bg-current"
            }`}
          />
          {stateLabel}
        </span>
      </div>

      {/* Automatic sync */}
      <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-(--border) p-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Automatic synchronization</p>
          <p className="mt-0.5 text-xs text-(--muted)">
            Keep your workbook updated when data changes.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Automatic synchronization"
          onClick={() => toggle(!on)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            on ? "bg-green-600" : "bg-(--muted)/40"
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
              on ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {/* Workbook location */}
      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wide text-(--muted)">
            Workbook location
          </p>

          <button
            type="button"
            className="text-xs font-medium text-blue-500 hover:underline"
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            {detailsOpen ? "Hide details" : "View details"}
          </button>
        </div>

        <div className="flex items-center gap-3 rounded-xl bg-(--muted)/5 p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-green-500/10 text-green-600">
            <span className="text-xs font-bold">XLS</span>
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {fileName}
            </p>
            <p
              className="truncate text-xs text-(--muted)"
              title={path}
            >
              {shortPath}
            </p>
          </div>

          <button
            type="button"
            className="ghost shrink-0 text-xs"
            onClick={choose}
          >
            Change
          </button>
        </div>

        {detailsOpen && (
          <div className="mt-2 rounded-lg border border-(--border) p-3">
            <p className="mb-1 text-xs text-(--muted)">Full file path</p>
            <p className="break-all text-xs">{path || "Not selected"}</p>

            <button
              type="button"
              className="ghost mt-3 text-xs"
              onClick={openFolder}
            >
              Open workbook folder
            </button>
          </div>
        )}
      </div>

      {/* Sync footer */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-(--border) pt-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-(--muted)">Last successful sync</p>
          <p className="mt-1 text-sm font-medium">
            {lastSynced || "Not synchronized yet"}
          </p>
        </div>

        <button
          type="button"
          disabled={!path || syncState === "syncing"}
          onClick={() => void sync()}
          className="inline-flex items-center justify-center gap-2"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className={`h-4 w-4 ${
              syncState === "syncing" ? "animate-spin" : ""
            }`}
            aria-hidden="true"
          >
            <path d="M20 7v5h-5M4 17v-5h5" />
            <path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" />
          </svg>
          {syncState === "syncing" ? "Syncing..." : "Sync now"}
        </button>
      </div>

      {/* Feedback */}
      {status && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-3 flex items-start gap-2 text-xs ${statusColor}`}
        >
          <span className="mt-0.5">
            {syncState === "error"
              ? "!"
              : syncState === "success"
                ? "✓"
                : "•"}
          </span>
          <span className="break-words">{status}</span>
        </div>
      )}

      {/* Privacy note */}
      <div className="mt-4 flex items-center gap-2 text-xs text-(--muted)">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          className="h-4 w-4 shrink-0"
          aria-hidden="true"
        >
          <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
        Stored locally · No internet required
      </div>
    </section>
  );
}
