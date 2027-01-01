import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

const load = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* lasts for this session only */ } };

export default function ExcelSync({ data }: { data: unknown }) {
  const [path, setPath] = useState(() => load("excelPath"));
  const [on, setOn] = useState(() => load("excelOn") === "1");
  const [status, setStatus] = useState("");
  const queue = useRef(Promise.resolve());

  const sync = () => {
    queue.current = queue.current.then(async () => {
      try {
        await invoke("excel_sync", { path });
        setStatus(`Last saved ${new Date().toLocaleTimeString()}`);
      } catch (e) {
        setStatus(`Not saved: ${e}`);
      }
    });
  };
  // Runs after the app reloads its data, a moment later so quick edits are saved together.
  useEffect(() => {
    if (!on || !path) return;
    const t = setTimeout(sync, 60000);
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
        Keeps one .xlsx file up to date with your customers, services, jobs and invoices. No internet needed. Edits made in the file are overwritten.
      </p>
      {path && <p className="mb-2 break-all text-xs">{path}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={choose}>{path ? "Change file" : "Choose where to save"}</button>
        {path && <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />Keep file updated</label>}
        {on && <button type="button" className="ghost" onClick={sync}>Save now</button>}
        <span role="status">{status}</span>
      </div>
    </section>
  );
}
