import { Badge, customerName } from "./ui";
import { FollowUps } from "./CRM";

type Row = Record<string, any>;
type Props = { data: { customers: Row[]; services: Row[]; invoices: Row[]; jobs: Row[]; biz: Row }; go: (tab: "Invoices" | "Jobs" | "Customers" | "Services" | "Settings", extra?: { view?: number; open?: number }) => void };

export default function Today({ data, go }: Props) {
  const { biz, jobs, invoices, customers, services } = data;
  const money = (cents: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(cents / 100); }
    catch { return `$${(cents / 100).toFixed(2)}`; }
  };
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const open = jobs.filter((j) => !["Completed", "Cancelled"].includes(j.status))
    .sort((a, b) => (a.scheduled_at || "9999").localeCompare(b.scheduled_at || "9999"));
  const toBill = jobs.filter((j) => j.status === "Completed" && !j.invoice_id);
  const unpaid = invoices.filter((v) => !v.voided_at && v.paid < v.total)
    .sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
  const setup = ([
    ["Add your business name", !biz.name, "Settings"],
    ["Add your first service", !services.length, "Services"],
    ["Add your first customer", !customers.length, "Customers"],
  ] as const).filter((s) => s[1]);

  const list = (title: string, empty: string, rows: Row[], line: (r: Row) => [string, string, string], click: (r: Row) => void) => (
    <section className="card">
      <h3 className="mb-2 font-semibold">{title} ({rows.length})</h3>
      {rows.slice(0, 6).map((r) => {
        const [main, detail, status] = line(r);
        return <button key={r.id} className="row" onClick={() => click(r)}>
          <span className="min-w-0 flex-1 truncate">{main}<small>{detail}</small></span><Badge status={status} />
        </button>;
      })}
      {!rows.length && <p className="text-(--muted)">{empty}</p>}
      {rows.length > 6 && <p className="text-(--muted)">and {rows.length - 6} more</p>}
    </section>
  );
  const jobLine = (j: Row): [string, string, string] => [customerName(j.customer), j.scheduled_at ? j.scheduled_at.replace("T", " ") : `Job ${j.id}, not scheduled`, j.status || "Created"];

  return (
    <div className="mx-auto max-w-5xl">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div><h2>Today</h2><p className="text-(--muted)">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p></div>
        <div className="flex gap-2"><button className="big ghost" onClick={() => go("Invoices")}>New invoice</button><button className="big" onClick={() => go("Jobs")}>New job</button></div>
      </header>
      {setup.length > 0 && <section className="card mb-4"><h3 className="mb-2 font-semibold">Get set up</h3>
        {setup.map(([label, , tab]) => <button key={label} className="ghost mr-2 mb-2" onClick={() => go(tab)}>{label}</button>)}</section>}
      <div className="mb-4 card flex items-baseline justify-between"><span>Money to collect</span><strong className="text-2xl">{money(unpaid.reduce((t, v) => t + v.total - v.paid, 0))}</strong></div>
      <FollowUps data={data} open={(id) => go("Customers", { open: id })} />
      <div className="grid gap-4 lg:grid-cols-2">
        {list("Jobs to do", "No open jobs.", open, jobLine, (j) => go("Jobs", { open: j.id }))}
        {list("Waiting for payment", "Nothing to collect.", unpaid, (v) => [customerName(v.customer), `${money(v.total - v.paid)} due${v.due_date ? ` by ${v.due_date}` : ""}`, v.due_date && v.due_date < today ? "Overdue" : v.paid > 0 ? "Partial" : "Unpaid"], (v) => go("Invoices", { view: v.id }))}
        {toBill.length > 0 && list("Finished, not billed", "", toBill, jobLine, (j) => go("Jobs", { open: j.id }))}
      </div>
    </div>
  );
}
