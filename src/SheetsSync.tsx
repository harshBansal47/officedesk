import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

const load = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* setting lasts for this session only */ } };

const script = (key: string) => `const KEY = "${key}";
function doPost(e) {
  const data = JSON.parse(e.postData.contents);
  if (data.key !== KEY) return reply("denied");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  const book = SpreadsheetApp.getActiveSpreadsheet();
  for (const name in data.tables) {
    const rows = data.tables[name].map(r => r.map(v => typeof v === "string" && /^[=+@-]/.test(v) ? "'" + v : v));
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  }
  lock.releaseLock();
  return reply("ok");
}
function reply(text) { return ContentService.createTextOutput(text); }`;

export default function SheetsSync({ data }: { data: unknown }) {
  const [url, setUrl] = useState(() => load("sheetsUrl"));
  const [on, setOn] = useState(() => load("sheetsOn") === "1");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [key] = useState(() => {
    const k = load("sheetsKey") || crypto.randomUUID();
    store("sheetsKey", k);
    return k;
  });
  const queue = useRef(Promise.resolve());

  const sync = () => {
    if (saving) return;
    setSaving(true);
    queue.current = queue.current.then(async () => {
      setStatus("Syncing…");
      try {
        await invoke("sheets_sync", { url: url.trim(), key });
        setStatus(`Synced successfully at ${new Date().toLocaleTimeString()}`);
      } catch (e) {
        setStatus(`Not synced: ${e}`);
      }
    }).finally(() => setSaving(false));
  };

  // Runs after the app reloads its data, waiting 5 seconds so quick edits are sent together.
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(sync, 60000);
    return () => clearTimeout(t);
  }, [data, on]);

  return (
    <section className="card mt-4 max-w-2xl">
      <h3 className="font-semibold">Google Sheets sync</h3>
      <p className="mb-2 text-(--muted)">
        Sends a copy of customers, services, orders and invoices to your own sheet. Edits made in the sheet are overwritten.
      </p>
      <ol className="mb-2 list-decimal pl-5">
        <li>Create a new, empty Google Sheet, then open Extensions, Apps Script.</li>
        <li>Replace the code there with the script below and save.</li>
        <li>Choose Deploy, New deployment, Web app. Set “Execute as” to Me and “Who has access” to Anyone. Approve the permission request.</li>
        <li>Paste the web app URL here and turn on sync.</li>
      </ol>
      <textarea aria-label="Apps Script code" readOnly rows={4} className="w-full font-mono text-xs" value={script(key)} onFocus={(e) => e.target.select()} />
      <p className="mb-2 text-xs text-(--muted)">Keep this script and URL private. Click inside the box to select all, then copy.</p>
      <input aria-label="Web app URL" className="mb-2 w-full" placeholder="https://script.google.com/macros/s/…/exec" value={url} disabled={on}
        onChange={(e) => { setUrl(e.target.value); store("sheetsUrl", e.target.value); }} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={on} disabled={!url.trim()}
            onChange={(e) => { setOn(e.target.checked); store("sheetsOn", e.target.checked ? "1" : "0"); setStatus(""); }} />
          Sync to Google Sheets
        </label>
        {on && <button type="button" className="ghost" disabled={saving} onClick={sync}>{saving ? "Syncing…" : "Sync now"}</button>}
        <span role="status" className={status.startsWith("Not") ? "text-(--danger)" : "text-(--muted)"}>
          {status}
        </span>
      </div>
    </section>
  );
}
