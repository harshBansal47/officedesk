import { ReactNode, useEffect, useRef, useState } from "react";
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
export const Badge = ({ status }: { status: string }) => (
  <span
    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${["Paid", "Billed"].includes(status) ? "bg-emerald-100 text-emerald-900" : status === "Partial" ? "bg-amber-100 text-amber-900" : "bg-slate-200 text-slate-800"}`}
  >
    {status}
  </span>
);
export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="card text-center text-(--muted)">{children}</div>
);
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
    if (dirty) dirtyKeys.add(key);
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
          await onSave();
          setSaving(false);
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
