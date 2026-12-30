import { invoke } from "@tauri-apps/api/core";
import { customerName } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; jobs: Row[]; biz: Row }; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, run, go }: Props) {
  const { biz, jobs, invoices } = data;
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
  const columns: { title: string; rows: Row[]; invoice?: boolean; next?: [string, string] }[] = [
    { title: "New", rows: byStatus("Created"), next: ["Start", "In Progress"] },
    { title: "Scheduled", rows: byStatus("Scheduled"), next: ["Start", "In Progress"] },
    { title: "In progress", rows: byStatus("In Progress"), next: ["Complete", "Completed"] },
    { title: "Ready to bill", rows: byStatus("Completed").filter((j) => !j.invoice_id) },
    { title: "Waiting for payment", rows: unpaid, invoice: true },
    { title: "Recently paid", rows: live.filter((v) => v.paid >= v.total).slice(0, 5), invoice: true },
  ];

  return <>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h2>Dashboard</h2><p className="text-(--muted)">{money(unpaid.reduce((t, v) => t + v.total - v.paid, 0))} to collect</p></div>
      <button className="big" onClick={() => go("Jobs", {})}>New job</button>
    </header>
    {!biz.name && <button className="ghost mb-3" onClick={() => go("Settings")}>Add your business name</button>}
    <FollowUps data={data} open={(open) => go("Customers", { open })} />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {columns.map((col) => <section key={col.title} className="card">
        <h3 className="mb-2 font-semibold">{col.title} ({col.rows.length})</h3>
        {col.rows.slice(0, 8).map((r) => <div key={r.id} className="mb-2 border-b border-(--line) pb-2">
          <button className="row" onClick={() => go(col.invoice ? "Invoices" : "Jobs", col.invoice ? { view: r.id } : { open: r.id })}>
            <span className="min-w-0 flex-1 truncate">{customerName(r.customer)}<small>{col.invoice ? `Invoice ${r.id}, ${money(r.total - r.paid)} due` : `Job ${r.id}${r.scheduled_at ? `, ${r.scheduled_at.replace("T", " ")}` : ""}`}</small></span>
          </button>
          {col.next && <button className="ghost mt-1" onClick={() => move(r, col.next![1])}>{col.next[0]}</button>}
        </div>)}
        {col.rows.length > 8 && <p className="text-(--muted)">and {col.rows.length - 8} more</p>}
      </section>)}
    </div>
  </>;
}
