import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { customerName } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; jobs: Row[]; biz: Row }; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, run, go }: Props) {
  const { biz, jobs, invoices, customers } = data;
  const [stage, setStage] = useState("New");
  const [picking, setPicking] = useState<number | null>(null);
  const money = (v: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v / 100); }
    catch { return (v / 100).toFixed(2); }
  };
  const move = (j: Row, status: string) => run(() => invoke("query", {
    sql: "UPDATE jobs SET status=?, completed_at=CASE WHEN ?='Completed' THEN ? ELSE completed_at END WHERE id=?",
    params: [status, status, new Date().toISOString(), j.id],
  }), `Job ${j.id} moved to ${status}.`);
  const byStatus = (st: string) => jobs.filter((j) => (j.status || "Created") === st);
  const stages = ([["New", "Created"], ["Scheduled", "Scheduled"], ["In progress", "In Progress"], ["Done", "Completed"], ["Cancelled", "Cancelled"]] as const)
    .map(([title, status]) => ({ title, status, rows: byStatus(status) }));
  const current = stages.find((st) => st.title === stage)!;
  // Customers whose latest job is more than 60 days old.
  const cutoff = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const winBack = customers.filter((c) => {
    const theirs = jobs.filter((j) => j.customer_id === c.id);
    return theirs.length > 0 && theirs.every((j) => j.date < cutoff);
  }).slice(0, 4);

  return <div className="mx-auto max-w-5xl">
    <section className="hero">
      <div><h2>{biz.name || "Welcome"}</h2><p>{stages[0].rows.length + stages[1].rows.length + stages[2].rows.length} open jobs</p></div>
      <button className="cta big" onClick={() => go("Jobs")}>Create a job</button>
    </section>
    <div className="my-4 grid grid-cols-3 gap-3">
      {([["Customers", "Customers", customers.length], ["Services", "Services", data.services.length], ["Invoices", "Invoices", invoices.length]] as const).map(([label, tab, value]) =>
        <button key={label} className="tile" onClick={() => go(tab)}><strong>{value}</strong><span>{label}</span></button>)}
    </div>
    {!biz.name && <button className="ghost mb-3" onClick={() => go("Settings")}>Add your business name</button>}
    <FollowUps data={data} open={(open) => go("Customers", { open })} />
    <h3 className="section-title">Your work</h3>
    <div className="mb-3 flex flex-wrap gap-2">
      {stages.map((s) => <button key={s.title} aria-pressed={stage === s.title} className={`pill ${stage === s.title ? "" : "ghost"}`} onClick={() => setStage(s.title)}>{s.title} · {s.rows.length}</button>)}
    </div>
    <section className="card">
      {current.rows.slice(0, 20).map((r) => <div key={r.id} className="border-b border-(--line)">
        <button className="row" aria-expanded={picking === r.id} onClick={() => setPicking(picking === r.id ? null : r.id)}>
          <span className="avatar">{customerName(r.customer).slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate">{customerName(r.customer)}<small>Job {r.id}{r.scheduled_at ? `, ${r.scheduled_at.replace("T", " ")}` : ""}</small></span>
        </button>
        {picking === r.id && <div className="flex flex-wrap gap-2 py-2">
          {stages.filter((st) => st.status !== current.status).map((st) => <button key={st.status} className="pill" onClick={() => { setPicking(null); move(r, st.status); }}>{st.title}</button>)}
          <button className="pill ghost" onClick={() => go("Jobs", { open: r.id })}>Open job</button>
        </div>}
      </div>)}
      {!current.rows.length && <p className="text-(--muted)">Nothing in this stage.</p>}
      {current.rows.length > 20 && <p className="text-(--muted)">and {current.rows.length - 20} more</p>}
    </section>
    {winBack.length > 0 && <>
      <h3 className="section-title">Invite them back</h3>
      <div className="grid grid-cols-2 gap-3">{winBack.map((c) => <button key={c.id} className="tile" onClick={() => go("Customers", { open: c.id })}><strong>{c.name}</strong><span>No new job in 60 days</span></button>)}</div>
    </>}
  </div>;
}
