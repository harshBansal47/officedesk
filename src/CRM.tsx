import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Empty, PageHead } from "./ui";

type Row = Record<string, any>;
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });

export function Notes({ id, run }: { id: number; run: Run }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [text, setText] = useState("");
  const load = () => q("SELECT * FROM notes WHERE customer_id=? ORDER BY id DESC", [id]).then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); setText(""); }, [id]);
  const add = async (when: string) => {
    if (!text.trim()) return;
    const ok = await run(() => q("INSERT INTO notes(customer_id,text,due) VALUES(?,?,CASE WHEN ?='' THEN '' ELSE date('now','localtime',?) END)", [id, text.trim(), when, when]), when ? "Reminder set." : "Note saved.");
    if (ok) { setText(""); load(); }
  };
  return (
    <section className="card mt-3">
      <h3 className="mb-2 font-semibold">Notes and follow-ups</h3>
      <input aria-label="New note" className="mb-2 w-full" placeholder="What happened, or what to do next?" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mb-2 flex flex-wrap gap-2">
        <button onClick={() => add("")}>Save note</button>
        {[["Tomorrow", "+1 day"], ["Next week", "+7 days"], ["Next month", "+1 month"]].map(([label, when]) => <button key={label} className="ghost" onClick={() => add(when)}>Remind: {label}</button>)}
      </div>
      {rows.map((r) => <p key={r.id} className="border-b border-(--line) py-2">
        {r.text} <span className="text-xs text-(--muted)">{r.date}{r.due ? `, follow up ${r.due}${r.done ? " (done)" : ""}` : ""}</span>
        {r.due && !r.done ? <button className="ghost ml-2" onClick={async () => { if (await run(() => q("UPDATE notes SET done=1 WHERE id=?", [r.id]), "Follow-up done.")) load(); }}>Done</button> : null}
      </p>)}
    </section>
  );
}

export function FollowUps({ data, open }: { data: unknown; open: (customerId: number) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { q("SELECT n.id,n.text,n.due,n.customer_id,c.name FROM notes n JOIN customers c ON c.id=n.customer_id WHERE n.done=0 AND n.due<>'' AND n.due<=date('now','localtime') ORDER BY n.due").then(setRows).catch(() => setRows([])); }, [data]);
  if (!rows.length) return null;
  return <section className="card mb-4"><h3 className="mb-2 font-semibold">Follow up today ({rows.length})</h3>
    {rows.map((r) => <button key={r.id} className="row" onClick={() => open(r.customer_id)}><span className="flex-1">{r.name}<small>{r.text}, due {r.due}</small></span></button>)}
  </section>;
}

