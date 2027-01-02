import { Component, ErrorInfo, ReactNode, useEffect, useRef, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";

export const PageHead = ({
  crumb,
  title,
  children,
}: {
  crumb: string;
  title: string;
  children?: ReactNode;
}) => (
  <header className="no-print mb-4 flex items-center justify-between gap-3">
    <div>
      <p className="text-xs text-(--muted)">{crumb}</p>
      <h2>{title}</h2>
    </div>
    <div className="flex gap-2">{children}</div>
  </header>
);
export const BackButton = ({ onClick, label = "Back" }: { onClick: () => void; label?: string }) => (
  <button type="button" className="ghost inline-flex items-center gap-1.5" onClick={onClick} aria-label={label}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 12H5M11 18l-6-6 6-6" />
    </svg>
    <span>{label}</span>
  </button>
);
export const Badge = ({ status }: { status: string }) => (
  <span
    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${["Paid", "Billed", "Completed"].includes(status) ? "bg-emerald-100 text-emerald-900" : ["Partial", "Partially paid", "In Progress"].includes(status) ? "bg-amber-100 text-amber-900" : ["Overdue", "Cancelled"].includes(status) ? "bg-rose-100 text-rose-900" : status === "Scheduled" ? "bg-sky-100 text-sky-900" : "bg-slate-200 text-slate-800"}`}
  >
    {status === "Created" ? "New" : status}
  </span>
);
export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="card text-center text-(--muted)">{children}</div>
);
export const customerSnapshot = (c: Record<string, any>) =>
  [["Name", c.name], ["Company", c.company], ["Address", c.address], ["Email", c.email], ["Phone", c.phone]]
    .filter(([, value]) => String(value ?? "").trim())
    .map(([label, value]) => `${label}: ${String(value).trim()}`)
    .join("\n");
export const customerName = (snapshot: string) => {
  const first = String(snapshot ?? "").split("\n")[0] ?? "";
  return first.replace(/^Name:\s*/i, "");
};
export const orderNumber = (row: Record<string, any>) =>
  row?.order_number || `ORD-${String(row?.date || "").replaceAll("-", "").slice(0, 8) || "00000000"}-${String(row?.id || 0).padStart(4, "0")}`;
export const invoiceNumber = (row: Record<string, any>) =>
  row?.invoice_number || `INV-${String(row?.date || "").replaceAll("-", "").slice(0, 8) || "00000000"}-${String(row?.id || 0).padStart(4, "0")}`;
export const orderStatusUpdate = (row: Record<string, any>, status: string, now = new Date().toISOString()) => ({
  sql: "UPDATE jobs SET status=?,actual_started_at=CASE WHEN ? IN ('In Progress','Completed') THEN COALESCE(NULLIF(actual_started_at,''),?) ELSE actual_started_at END,completed_at=CASE WHEN ?='Completed' THEN COALESCE(NULLIF(completed_at,''),?) ELSE '' END WHERE id=?",
  params: [status, status, now, status, now, row.id],
});
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("OfficeDesk render error", error, info);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="grid min-h-screen place-items-center bg-(--canvas) p-6">
        <div className="card max-w-md text-center">
          <h2>OfficeDesk needs to reload</h2>
          <p className="mt-2 text-sm text-(--muted)">{this.state.error}</p>
          <button className="mt-4" onClick={() => location.reload()}>Reload app</button>
        </div>
      </main>
    );
  }
}
export const customerFields = (snapshot: string) => {
  const fields: Record<string, string> = {};
  let labeled = false;
  for (const line of String(snapshot ?? "").split("\n")) {
    const match = line.match(/^(Name|Company|Address|Email|Phone):\s*(.*)$/i);
    if (match) {
      fields[match[1].toLowerCase()] = match[2].trim();
      labeled = true;
    }
  }
  if (!labeled) {
    const [name = "", ...details] = String(snapshot ?? "").split("\n");
    fields.name = name;
    fields.details = details.filter(Boolean).join(" · ");
  }
  return fields;
};
export function CustomerPicker({
  customers,
  value,
  onChange,
}: {
  customers: Record<string, any>[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = customers.find((c) => String(c.id) === value);
  const matches = customers
    .filter((c) =>
      `${c.name} ${c.company ?? ""} ${c.phone ?? ""} ${c.email ?? ""}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .slice(0, 8);
  const recent = [...customers]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 6);
  const options = query.trim() ? matches : recent;
  return (
    <div className="relative min-w-64 flex-1">
      {selected ? (
        <div className="flex min-h-9 items-center justify-between gap-2 rounded-(--radius) border border-(--line) bg-(--surface) px-3">
          <span className="truncate">
            <strong>{selected.name}</strong>
            {selected.phone ? <span className="ml-2 text-(--muted)">{selected.phone}</span> : null}
          </span>
          <button type="button" className="ghost shrink-0" onClick={() => { onChange(""); setQuery(""); }}>Change</button>
        </div>
      ) : (
        <>
          <input
            aria-label="Find customer"
            className="w-full"
            placeholder="Find customer by name, phone, or email…"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          />
          {open && (
            <div className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-(--radius) border border-(--line) bg-(--surface) p-1 shadow-lg">
              <p className="px-3 py-1 text-xs font-semibold uppercase tracking-wide text-(--muted)">
                {query.trim() ? "Matching customers" : "Recently added"}
              </p>
              {options.length ? options.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="flex h-auto w-full flex-col items-start bg-transparent px-3 py-2 text-left text-(--ink) hover:bg-(--brand-soft)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { onChange(String(c.id)); setQuery(""); setOpen(false); }}
                >
                  <span className="font-semibold">{c.name}</span>
                  <span className="text-xs text-(--muted)">{[c.company, c.phone, c.email].filter(Boolean).join(" · ")}</span>
                </button>
              )) : <p className="px-3 py-2 text-sm text-(--muted)">{query.trim() ? "No customers found." : "No customers added yet."}</p>}
              {query.trim() && customers.length > matches.length && matches.length === 8 && <p className="px-3 py-1 text-xs text-(--muted)">Keep typing to narrow the results.</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
export const Filters = (p: {
  search: string;
  onSearch: (v: string) => void;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) => (
  <div className="mb-3 flex flex-wrap gap-2">
    <input
      aria-label="Search by customer or number"
      placeholder="Search customer or number"
      className="w-64"
      value={p.search}
      onChange={(e) => p.onSearch(e.target.value)}
    />
    {p.options.map((o) => (
      <button
        key={o}
        aria-pressed={p.value === o}
        className={p.value === o ? "" : "ghost"}
        onClick={() => p.onChange(o)}
      >
        {o}
      </button>
    ))}
  </div>
);

export const dirtyKeys = new Set<string>();
export function useDirty(key: string, dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    dirtyKeys.add(key);
    return () => {
      dirtyKeys.delete(key);
    };
  }, [key, dirty]);
}
export function Drawer({
  title,
  dirty,
  onClose,
  onSave,
  children,
}: {
  title: string;
  dirty: boolean;
  onClose: () => void;
  onSave: () => Promise<unknown>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  useDirty(title, dirty);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  const close = async () => {
    if (
      !saving &&
      (!dirty || (await ask("Discard unsaved changes?", { kind: "warning" })))
    )
      onClose();
  };
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className="no-print m-0 ml-auto h-full max-h-full w-96 border-l border-(--line) bg-(--surface) p-5"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            await onSave();
          } finally {
            setSaving(false);
          }
        }}
        className="flex flex-col gap-3"
      >
        <h2>{title}</h2>
        {children}
        <div className="flex justify-end gap-2">
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          <button disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </dialog>
  );
}

export const pageOf = <T,>(list: T[], page: number) => {
  const p = Math.min(page, Math.max(0, Math.ceil(list.length / 50) - 1));
  return list.slice(p * 50, (p + 1) * 50);
};
export function Pager({ total, page, setPage }: { total: number; page: number; setPage: (p: number) => void }) {
  const pages = Math.ceil(total / 50);
  const p = Math.min(page, pages - 1);
  if (pages < 2) return null;
  return <div className="no-print mt-3 flex items-center justify-end gap-2">
    <button type="button" className="ghost" disabled={p === 0} onClick={() => setPage(p - 1)}>Previous</button>
    <span>Page {p + 1} of {pages}</span>
    <button type="button" className="ghost" disabled={p + 1 >= pages} onClick={() => setPage(p + 1)}>Next</button>
  </div>;
}

/** Shows a stored YYYY-MM-DD date (with optional time) the US way. Stored values are unchanged. */
export const usDate = (value: unknown) => String(value ?? "").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$2/$3/$1").replace("T", " ");
