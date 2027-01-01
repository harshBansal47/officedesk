import { pageOf, Pager } from "./ui";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge, customerName, orderNumber, orderStatusUpdate } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; payments: Row[]; expenses: Row[]; jobs: Row[]; technicians: Row[]; biz: Row }; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings" | "Expenses", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, run, go }: Props) {
  const { biz, jobs, invoices, payments, expenses, customers, technicians } = data;
  const [stage, setStage] = useState("New");
  const [picking, setPicking] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [page, setPage] = useState(0);
  const [staffFilter, setStaffFilter] = useState("");
  const money = (v: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v / 100); }
    catch { return (v / 100).toFixed(2); }
  };
  const move = (j: Row, status: string) => {
    const update = orderStatusUpdate(j, status);
    return run(() => invoke("query", update), `Order ${j.id} moved to ${status}.`);
  };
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
  // Customers whose latest job is more than 60 days old.
  const cutoff = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const latest = new Map<number, string>();
  for (const j of jobs) if (!latest.has(j.customer_id) || j.date > latest.get(j.customer_id)!) latest.set(j.customer_id, j.date);
  const winBack = customers.filter((c) => latest.has(c.id) && latest.get(c.id)! < cutoff).slice(0, 4);
  const visibleJobs = staffFilter
    ? jobs.filter((job) => String(job.technician_id) === staffFilter)
    : jobs;
  const capacity = staffFilter
    ? visibleJobs.filter((job) => ["Created", "Scheduled", "In Progress"].includes(job.status || "Created")).length
    : visibleJobs.filter((job) => ["Created", "Scheduled", "In Progress"].includes(job.status || "Created")).length;
  const monthPrefix = todayKey.slice(0, 7);
  const paymentsThisMonth = (payments || []).filter((payment) => String(payment.date || "").startsWith(monthPrefix)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const expensesThisMonth = (expenses || []).filter((expense) => String(expense.expense_date || "").startsWith(monthPrefix)).reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const outstanding = (invoices || []).filter((invoice) => !invoice.voided_at).reduce((sum, invoice) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paid || 0)), 0);

  return <div className="mx-auto max-w-5xl">
    <section className="hero">
      <div><h2>{biz.name || "Welcome"}</h2><p>{stages[0].rows.length + stages[1].rows.length + stages[2].rows.length} open orders</p></div>
      <button className="cta big" onClick={() => go("Jobs")}>Create an order</button>
    </section>
    <div className="my-4 grid grid-cols-3 gap-3">
      {([["Customers", "Customers", customers.length], ["Services", "Services", data.services.length], ["Invoices", "Invoices", invoices.length]] as const).map(([label, tab, value]) =>
        <button key={label} className="tile" onClick={() => go(tab)}><strong>{value}</strong><span>{label}</span></button>)}
    </div>
    <section className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <button className="tile" onClick={() => go("Invoices")}><strong>{money(paymentsThisMonth)}</strong><span>Payments received this month</span></button>
      <button className="tile" onClick={() => go("Expenses")}><strong>{money(expensesThisMonth)}</strong><span>Expenses this month</span></button>
      <button className="tile" onClick={() => go("Expenses")}><strong>{money(paymentsThisMonth - expensesThisMonth)}</strong><span>Estimated cash movement</span></button>
      <button className="tile" onClick={() => go("Invoices")}><strong>{money(outstanding)}</strong><span>Outstanding invoices</span></button>
    </section>
    <section className="mb-4 grid gap-3 sm:grid-cols-3">
      <button className="tile" onClick={() => go("Jobs")}><strong>{completedToday}</strong><span>Orders completed today</span></button>
    </section>
    {!biz.name && <button className="ghost mb-3" onClick={() => go("Settings")}>Add your business name</button>}
    <FollowUps data={data} open={(open) => go("Customers", { open })} />
    {(dueToday.length > 0 || overdue.length > 0) && <section className="my-4 grid gap-3 sm:grid-cols-2">
      {dueToday.length > 0 && <button className="tile border-sky-200 bg-sky-50" onClick={() => { setStage("Scheduled"); setShowAll(false); }}><strong>{dueToday.length} due today</strong><span>Open today’s scheduled orders</span></button>}
      {overdue.length > 0 && <button className="tile border-rose-200 bg-rose-50" onClick={() => { setStage("Scheduled"); setShowAll(false); }}><strong>{overdue.length} overdue</strong><span>Scheduled before today · open order queue</span></button>}
    </section>}
    <h3 className="section-title">Your orders</h3>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <select aria-label="Filter dashboard by staff" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)}>
        <option value="">All staff</option>
        {technicians.map((person) => <option key={person.id} value={String(person.id)}>{person.name}</option>)}
      </select>
      <span className="text-xs text-(--muted)">
        {capacity} active {capacity === 1 ? "order" : "orders"} scheduled or in progress
      </span>
    </div>
    <div className="mb-3 flex flex-wrap gap-2">
      {stages.map((s) => <button key={s.title} aria-pressed={stage === s.title} className={`pill ${stage === s.title ? "" : "ghost"}`} onClick={() => { setStage(s.title); setShowAll(false); }}>{s.title} · {s.rows.length}</button>)}
    </div>
    <section className="card">
      {pageOf(current.rows.filter((job) => !staffFilter || String(job.technician_id) === staffFilter), page).map((r) => <div key={r.id} className="border-b border-(--line)">
        <button className="row" aria-expanded={picking === r.id} onClick={() => setPicking(picking === r.id ? null : r.id)}>
          <span className="avatar">{customerName(r.customer).slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate">{customerName(r.customer)}<small>{orderNumber(r)}{r.scheduled_at ? ` · ${r.scheduled_at.replace("T", " ")}` : ""}{r.assigned_technician ? ` · ${r.assigned_technician}` : ""}</small></span><Badge status={r.status || "Created"} />
        </button>
        {picking === r.id && <div className="flex flex-wrap gap-2 py-2">
          {r.status !== "In Progress" && r.status !== "Completed" && r.status !== "Cancelled" && <button className="pill" onClick={() => { setPicking(null); move(r, "In Progress"); }}>Start order</button>}
          {r.status === "In Progress" && <button className="pill" onClick={() => { setPicking(null); move(r, "Completed"); }}>Complete order</button>}
          <button className="pill ghost" onClick={() => go("Jobs", { open: r.id })}>View order</button>
          {r.invoice_id && <button className="pill ghost" onClick={() => go("Invoices", { view: r.invoice_id })}>Invoice</button>}
        </div>}
      </div>)}
      {!current.rows.length && <p className="text-(--muted)">Nothing in this stage.</p>}
      <Pager total={current.rows.length} page={page} setPage={setPage} />
    </section>
    {winBack.length > 0 && <>
      <h3 className="section-title">Invite them back</h3>
      <div className="grid grid-cols-2 gap-3">{winBack.map((c) => <button key={c.id} className="tile" onClick={() => go("Customers", { open: c.id })}><strong>{c.name}</strong><span>No new order in 60 days</span></button>)}</div>
    </>}
  </div>;
}
