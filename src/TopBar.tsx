import { useState } from "react";
import { customerName, invoiceNumber, orderNumber } from "./ui";

type Row = Record<string, any>;
type Props = {
  data: { customers: Row[]; jobs: Row[]; invoices: Row[] };
  go: (tab: "Customers" | "Jobs" | "Invoices", extra?: { view?: number; open?: number }) => void;
  onRefresh: () => void;
  refreshing: boolean;
};

export default function TopBar({ data, go, onRefresh, refreshing }: Props) {
  const [text, setText] = useState("");
  const t = text.trim().toLowerCase();
  const hit = (s: string) => s.toLowerCase().includes(t);
  const results = t ? [
    ...data.customers.filter((c) => hit(`${c.name} ${c.phone}`) || (/^[\d\s()+.-]{3,}$/.test(t) && String(c.phone ?? "").replace(/\D/g, "").includes(t.replace(/\D/g, "")))).slice(0, 4).map((c) => ({ key: `c${c.id}`, label: c.name, type: "Customer", open: () => go("Customers", { open: c.id }) })),
    ...data.jobs.filter((j) => hit(`${orderNumber(j)} order ${j.id} ${customerName(j.customer)}`)).slice(0, 4).map((j) => ({ key: `j${j.id}`, label: `${orderNumber(j)}, ${customerName(j.customer)}`, type: "Order", open: () => go("Jobs", { open: j.id }) })),
    ...data.invoices.filter((v) => hit(`${invoiceNumber(v)} invoice ${v.id} ${customerName(v.customer)}`)).slice(0, 4).map((v) => ({ key: `i${v.id}`, label: `${invoiceNumber(v)}, ${customerName(v.customer)}`, type: "Invoice", open: () => go("Invoices", { view: v.id }) })),
  ] : [];
  return (
    <div className="topbar no-print">
      <div className="relative flex-1">
        <input aria-label="Search everything" className="pill w-full" placeholder="Search customers, phone numbers, orders or invoices" value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setText("")} />
        {t && <div className="card absolute top-full right-0 left-0 z-20 mt-1">
          {results.map((r) => <button key={r.key} className="row" onClick={() => { setText(""); r.open(); }}><span className="flex-1">{r.label}</span><small>{r.type}</small></button>)}
          {!results.length && <p>No matches.</p>}
        </div>}
      </div>
      <button type="button" className="ghost" onClick={onRefresh} disabled={refreshing}>
        {refreshing ? "Refreshing…" : "Refresh"}
      </button>
      <button className="cta" onClick={() => go("Jobs")}>+ New order</button>
    </div>
  );
}
