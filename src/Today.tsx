import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { customerName } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; jobs: Row[]; biz: Row }; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings" | "Money", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, run, go }: Props) {
  const { biz, jobs, invoices, customers } = data;
  const [stage, setStage] = useState("New");
  const money = (v: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v / 100); }
    catch { return (v / 100).toFixed(2); }
  };
  const move = (j: Row, status: string) => run(() => invoke("query", {
    sql: "UPDATE jobs SET status=?, completed_at=CASE WHEN ?='Completed' THEN ? ELSE completed_at END WHERE id=?",
    params: [status, status, new Date().toISOString(), j.id],
  }), `Job ${j.id} moved to ${status}.`);
  const live = invoices.filter((v) => !v.voided_at);
  const unpaid = live.filter((v) => v.paid < v.total);
  const byStatus = (s: string) => jobs.filter((j) => (j.status || "Created") === s);
  const stages: { title: string; rows: Row[]; invoice?: boolean; next?: [string, string] }[] = [
    { title: "New", rows: byStatus("Created"), next: ["Start", "In Progress"] },
    { title: "Scheduled", rows: byStatus("Scheduled"), next: ["Start", "In Progress"] },
    { title: "In progress", rows: byStatus("In Progress"), next: ["Complete", "Completed"] },
    { title: "Ready to bill", rows: byStatus("Completed").filter((j) => !j.invoice_id) },
    { title: "To collect", rows: unpaid, invoice: true },
    { title: "Paid", rows: live.filter((v) => v.paid >= v.total), invoice: true },
  ];
  const current = stages.find((s) => s.title === stage)!;
  // Customers whose latest job is more than 60 days old.
  const cutoff = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const winBack = customers.filter((c) => {
    const theirs = jobs.filter((j) => j.customer_id === c.id);
    return theirs.length > 0 && theirs.every((j) => j.date < cutoff);
  }).slice(0, 4);

  return <div className="mx-auto max-w-5xl">
    <section className="hero">
      <div><h2>{biz.name || "Welcome"}</h2><p>{money(unpaid.reduce((t, v) => t + v.total - v.paid, 0))} waiting to be collected</p></div>
      <button className="cta big" onClick={() => go("Jobs")}>Create a job</button>
    </section>
    <div className="my-4 grid grid-cols-4 gap-3">
      {([["Customers", "Customers", customers.length], ["Services", "Services", data.services.length], ["Invoices", "Invoices", live.length], ["Money", "Money", "In & out"]] as const).map(([label, tab, value]) =>
        <button key={label} className="tile" onClick={() => go(tab)}><strong>{value}</strong><span>{label}</span></button>)}
    </div>
    {!biz.name && <button className="ghost mb-3" onClick={() => go("Settings")}>Add your business name</button>}
    <FollowUps data={data} open={(open) => go("Customers", { open })} />
    <h3 className="section-title">Your work</h3>
    <div className="mb-3 flex flex-wrap gap-2">
      {stages.map((s) => <button key={s.title} aria-pressed={stage === s.title} className={`pill ${stage === s.title ? "" : "ghost"}`} onClick={() => setStage(s.title)}>{s.title} · {s.rows.length}</button>)}
    </div>
    <section className="card">
      {current.rows.slice(0, 10).map((r) => <div key={r.id} className="flex items-center gap-2">
        <button className="row" onClick={() => go(current.invoice ? "Invoices" : "Jobs", current.invoice ? { view: r.id } : { open: r.id })}>
          <span className="avatar">{customerName(r.customer).slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate">{customerName(r.customer)}<small>{current.invoice ? `Invoice ${r.id}, ${money(r.total - r.paid)} due` : `Job ${r.id}${r.scheduled_at ? `, ${r.scheduled_at.replace("T", " ")}` : ""}`}</small></span>
        </button>
        {current.next && <button className="pill" onClick={() => move(r, current.next![1])}>{current.next[0]}</button>}
      </div>)}
      {!current.rows.length && <p className="text-(--muted)">Nothing in this stage.</p>}
      {current.rows.length > 10 && <p className="text-(--muted)">and {current.rows.length - 10} more</p>}
    </section>
    {winBack.length > 0 && <>
      <h3 className="section-title">Invite them back</h3>
      <div className="grid grid-cols-2 gap-3">{winBack.map((c) => <button key={c.id} className="tile" onClick={() => go("Customers", { open: c.id })}><strong>{c.name}</strong><span>No new job in 60 days</span></button>)}</div>
    </>}
  </div>;
}
