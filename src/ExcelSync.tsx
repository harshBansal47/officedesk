import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

const load = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* lasts for this session only */ } };

export default function ExcelSync({ data }: { data: unknown }) {
  const [path, setPath] = useState(() => load("excelPath"));
  const [on, setOn] = useState(() => load("excelOn") === "1");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    if (path) return;
    let active = true;
    invoke<string>("default_excel_path")
      .then((defaultPath) => {
        if (!active) return;
        setPath(defaultPath);
        store("excelPath", defaultPath);
        setOn(true);
        store("excelOn", "1");
        invoke("excel_sync", { path: defaultPath })
          .then(() => setStatus(`Created and saved ${new Date().toLocaleTimeString()}`))
          .catch((error) => setStatus(`Could not create Excel file: ${error}`));
      })
      .catch((error) => setStatus(`Could not create Excel file: ${error}`));
    return () => { active = false; };
  }, []);

  const sync = () => {
    if (saving) return;
    setSaving(true);
    setStatus("Saving Excel file…");
    queue.current = queue.current.then(async () => {
      try {
        await invoke("excel_sync", { path });
        setStatus(`Saved successfully at ${new Date().toLocaleTimeString()}`);
      } catch (e) {
        setStatus(`Could not save: ${e}`);
      }
    }).finally(() => setSaving(false));
  };
  // Runs after the app reloads its data, a moment later so quick edits are saved together.
  useEffect(() => {
    if (!on || !path) return;
    const t = setTimeout(sync, 5000);
    return () => clearTimeout(t);
  }, [data, on, path]);

  const toggle = (value: boolean) => { setOn(value); store("excelOn", value ? "1" : "0"); setStatus(""); };
  const choose = async () => {
    const file = await save({ defaultPath: "OfficeDesk.xlsx", filters: [{ name: "Excel", extensions: ["xlsx"] }] });
    if (!file) return;
    setPath(file);
    store("excelPath", file);
    toggle(true);
  };

  return (
    <section className="card mt-4 max-w-2xl">
      <h3 className="font-semibold">Excel file on this computer</h3>
      <p className="mb-2 text-(--muted)">
        Keeps one .xlsx file up to date with your customers, services, orders and invoices. No internet needed. Edits made in the file are overwritten.
      </p>
      {!path && <p className="mb-2 text-xs text-(--muted)">No file selected: OfficeDesk creates and updates a default Excel file automatically.</p>}
      {path && <p className="mb-2 break-all text-xs">{path}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="ghost" onClick={async () => {
          setStatus("Opening OfficeDesk folder…");
          try { await invoke("open_officedesk_folder"); setStatus("OfficeDesk folder opened."); }
          catch (error) { setStatus(`Could not open folder: ${error}`); }
        }}>Open workbook folder</button>
        <button type="button" onClick={choose}>{path ? "Change file" : "Choose another file"}</button>
        {path && <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />Keep file updated</label>}
        {on && <button type="button" className="ghost" disabled={saving} onClick={sync}>{saving ? "Saving…" : "Save now"}</button>}
        <span role="status" className={status.startsWith("Could") ? "text-(--danger)" : "text-(--muted)"}>
          {status}
        </span>
      </div>
    </section>
  );
}
