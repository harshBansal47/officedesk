import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge, customerName } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; jobs: Row[]; biz: Row }; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, run, go }: Props) {
  const { biz, jobs, invoices, customers } = data;
  const [stage, setStage] = useState("New");
  const [picking, setPicking] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [collectedToday, setCollectedToday] = useState(0);
  useEffect(() => {
    invoke<Row[]>("query", { sql: "SELECT COALESCE(SUM(amount),0) AS amount FROM payments WHERE date(date)=date('now','localtime')", params: [] })
      .then((rows) => setCollectedToday(Number(rows[0]?.amount || 0)))
      .catch(() => setCollectedToday(0));
  }, [data.invoices]);
  const money = (v: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v / 100); }
    catch { return (v / 100).toFixed(2); }
  };
  const move = (j: Row, status: string) => run(() => invoke("query", {
    sql: "UPDATE jobs SET status=?,actual_started_at=CASE WHEN ?='In Progress' THEN COALESCE(NULLIF(actual_started_at,''),?) ELSE actual_started_at END,completed_at=CASE WHEN ?='Completed' THEN COALESCE(NULLIF(completed_at,''),?) ELSE completed_at END WHERE id=?",
    params: [status, status, new Date().toISOString(), status, new Date().toISOString(), j.id],
  }), `Job ${j.id} moved to ${status}.`);
  const byStatus = (st: string) => jobs.filter((j) => (j.status || "Created") === st);
  const stages = ([["New", "Created"], ["Scheduled", "Scheduled"], ["In progress", "In Progress"], ["Done", "Completed"], ["Cancelled", "Cancelled"]] as const)
    .map(([title, status]) => ({ title, status, rows: byStatus(status) }));
  const current = stages.find((st) => st.title === stage)!;
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const actionable = jobs.filter((job) => !["Completed", "Cancelled"].includes(job.status || "Created"));
  const dueToday = actionable.filter((job) => job.scheduled_at?.slice(0, 10) === todayKey);
  const overdue = actionable.filter((job) => Boolean(job.scheduled_at) && job.scheduled_at.slice(0, 10) < todayKey);
  const localToday = today.toLocaleDateString();
  const completedToday = jobs.filter((job) => job.status === "Completed" && job.completed_at && new Date(job.completed_at).toLocaleDateString() === localToday).length;
  const outstanding = invoices.filter((invoice) => !invoice.voided_at).reduce((sum, invoice) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paid || 0)), 0);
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
    <section className="mb-4 grid gap-3 sm:grid-cols-3">
      <button className="tile" onClick={() => go("Jobs")}><strong>{completedToday}</strong><span>Jobs completed today</span></button>
      <button className="tile" onClick={() => go("Invoices")}><strong>{money(collectedToday)}</strong><span>Payments collected today</span></button>
      <button className="tile" onClick={() => go("Invoices")}><strong>{money(outstanding)}</strong><span>Outstanding invoice balance</span></button>
    </section>
    {!biz.name && <button className="ghost mb-3" onClick={() => go("Settings")}>Add your business name</button>}
    <FollowUps data={data} open={(open) => go("Customers", { open })} />
    {(dueToday.length > 0 || overdue.length > 0) && <section className="my-4 grid gap-3 sm:grid-cols-2">
      {dueToday.length > 0 && <button className="tile border-sky-200 bg-sky-50" onClick={() => { setStage("Scheduled"); setShowAll(false); }}><strong>{dueToday.length} due today</strong><span>Open today’s scheduled jobs</span></button>}
      {overdue.length > 0 && <button className="tile border-rose-200 bg-rose-50" onClick={() => { setStage("Scheduled"); setShowAll(false); }}><strong>{overdue.length} overdue</strong><span>Scheduled before today · open job queue</span></button>}
    </section>}
    <h3 className="section-title">Your work</h3>
    <div className="mb-3 flex flex-wrap gap-2">
      {stages.map((s) => <button key={s.title} aria-pressed={stage === s.title} className={`pill ${stage === s.title ? "" : "ghost"}`} onClick={() => { setStage(s.title); setShowAll(false); }}>{s.title} · {s.rows.length}</button>)}
    </div>
    <section className="card">
      {(showAll ? current.rows : current.rows.slice(0, 20)).map((r) => <div key={r.id} className="border-b border-(--line)">
        <button className="row" aria-expanded={picking === r.id} onClick={() => setPicking(picking === r.id ? null : r.id)}>
          <span className="avatar">{customerName(r.customer).slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate">{customerName(r.customer)}<small>Job {r.id}{r.scheduled_at ? ` · ${r.scheduled_at.replace("T", " ")}` : ""}{r.assigned_technician ? ` · ${r.assigned_technician}` : ""}</small></span><Badge status={r.status || "Created"} />
        </button>
        {picking === r.id && <div className="flex flex-wrap gap-2 py-2">
          {r.status !== "In Progress" && r.status !== "Completed" && r.status !== "Cancelled" && <button className="pill" onClick={() => { setPicking(null); move(r, "In Progress"); }}>Start job</button>}
          {r.status === "In Progress" && <button className="pill" onClick={() => { setPicking(null); move(r, "Completed"); }}>Complete job</button>}
          <button className="pill ghost" onClick={() => go("Jobs", { open: r.id })}>Open job</button>
          {r.invoice_id && <button className="pill ghost" onClick={() => go("Invoices", { view: r.invoice_id })}>{r.invoice_voided_at ? "View voided invoice" : Number(r.invoice_total || 0) <= Number(r.invoice_paid || 0) ? "View paid invoice" : `Record payment · ${money(Math.max(0, Number(r.invoice_total || 0) - Number(r.invoice_paid || 0)))}`}</button>}
          <details className="relative"><summary className="pill ghost cursor-pointer list-none">More statuses</summary><div className="absolute left-0 z-10 mt-1 flex min-w-40 flex-col rounded border border-(--line) bg-white p-1 shadow">{stages.filter((st) => st.status !== (r.status || "Created")).map((st) => <button key={st.status} className="ghost" onClick={() => { setPicking(null); move(r, st.status); }}>{st.title}</button>)}</div></details>
        </div>}
      </div>)}
      {!current.rows.length && <p className="text-(--muted)">Nothing in this stage.</p>}
      {current.rows.length > 20 && <button className="ghost mt-3" onClick={() => setShowAll((value) => !value)}>{showAll ? "Show fewer" : `Show all ${current.rows.length} jobs`}</button>}
    </section>
    {winBack.length > 0 && <>
      <h3 className="section-title">Invite them back</h3>
      <div className="grid grid-cols-2 gap-3">{winBack.map((c) => <button key={c.id} className="tile" onClick={() => go("Customers", { open: c.id })}><strong>{c.name}</strong><span>No new job in 60 days</span></button>)}</div>
    </>}
  </div>;
}
