import BulkPrint from "./BulkPrint";
import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Badge, customerFields, customerName, customerSnapshot, CustomerPicker, Empty, Filters, PageHead, useDirty } from "./ui";

type Row = Record<string, any>;
type Props = {
  only?: number;
  customers: Row[];
  services: Row[];
  invoices: Row[];
  biz: Row;
  loading: boolean;
  newSignal: number;
  preset: { n: number; tab: string; cust: string; view?: number };
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
};
const q = (sql: string, params: unknown[] = []) =>
  invoke<Row[]>("query", { sql, params });
const money = (c: number, currency = "USD", locale = "en-US") => {
  try {
    return new Intl.NumberFormat(locale || "en-US", { style: "currency", currency: /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD" }).format(c / 100);
  } catch {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
  }
};
const status = (v: Row) => {
  if (v.voided_at) return "Void";
  if (v.paid >= v.total) return "Paid";
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (v.due_date && v.due_date < today) return "Overdue";
  return v.paid > 0 ? "Partially paid" : "Unpaid";
};

function Payments({ id, paid }: { id: number; paid: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { q("SELECT id,date,amount FROM payments WHERE invoice_id=? ORDER BY id", [id]).then(setRows).catch(() => setRows([])); }, [id, paid]);
  return rows.length ? <p className="order-last w-full text-xs text-(--muted)">Payments: {rows.map((r) => `${r.date}: ${(r.amount / 100).toFixed(2)}`).join(" · ")}</p> : null;
}

export default function Invoices({ only,
  customers,
  services,
  invoices,
  biz,
  loading,
  newSignal,
  preset,
  run,
}: Props) {
  const [mode, setMode] = useState<"list" | "new" | number>(only ?? "list");
  const [bulk, setBulk] = useState(false);
  const [cust, setCust] = useState("");
  const [lines, setLines] = useState<Row[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [saving, setSaving] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [discountInput, setDiscountInput] = useState("0");
  const [extraInput, setExtraInput] = useState("0");
  const [extraLabel, setExtraLabel] = useState("");
  const [includeSignature, setIncludeSignature] = useState(false);
  useEffect(() => {
    if (biz.signature_data) setIncludeSignature(true);
  }, [biz.signature_data]);
  useEffect(() => {
    if (newSignal) setMode("new");
  }, [newSignal]);

  useDirty("invoice", lines.length > 0);
  useEffect(() => {
    if (preset.tab !== "Invoices") return;
    if (preset.view) { setMode(preset.view); return; }
    if (preset.cust) setCust(preset.cust);
    setMode("new");
  }, [preset]);
  const discard = async () => {
    if (
      !lines.length ||
      (await ask("Discard this invoice draft?", { kind: "warning" }))
    ) {
      setLines([]);
      setCust("");
      setMode("list");
    }
  };
  const view = invoices.find((v) => v.id === mode);
  const viewItems: Row[] = view ? JSON.parse(view.items) : [];
  const viewCurrency = view?.currency || biz.currency || "USD";
  const viewLocale = view?.locale || biz.locale || "en-US";
  const viewSubtotal = viewItems.reduce((sum, item) => sum + Math.round(item.qty * item.price), 0);
  const viewDiscount = Number(view?.discount || 0);
  const viewExtra = Number(view?.extra_charge || 0);
  const viewTaxParts = viewItems.map((item, index) => {
    if (index === viewItems.length - 1) return Number(view?.tax || 0) - viewItems.slice(0, index).reduce((sum, prior) => sum + Math.round(Number(view?.tax || 0) * Math.round(prior.qty * prior.price) / Math.max(1, viewSubtotal)), 0);
    return Math.round(Number(view?.tax || 0) * Math.round(item.qty * item.price) / Math.max(1, viewSubtotal));
  });
  const billTo = view ? customerFields(view.customer) : {};
  const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price), 0);
  const discount = Math.min(sub, Math.max(0, Math.round(Number(discountInput || 0) * 100)));
  const extraCharge = Math.max(0, Math.round(Number(extraInput || 0) * 100));
  const taxable = Math.max(0, sub - discount);
  const tax = Math.round((taxable * (biz.tax_rate || 0)) / 100);
  const total = taxable + tax + extraCharge;
  const edit = (i: number, change: Row) =>
    setLines(lines.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const once = async (fn: () => Promise<unknown>, done: string) => {
    setSaving(true);
    const ok = await run(fn, done);
    setSaving(false);
    return ok;
  };
  const create = async () => {
    const ok = await once(async () => {
      const c = customers.find((c) => String(c.id) === cust);
      if (!c || !lines.length)
        throw new Error("Choose a customer and add at least one service.");
      const requestedDiscount = Math.round(Number(discountInput || 0) * 100);
      const charge = Math.round(Number(extraInput || 0) * 100);
      if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0 || requestedDiscount > sub)
        throw new Error("Discount must be between 0 and the invoice subtotal.");
      if (!Number.isFinite(charge) || charge < 0)
        throw new Error("Additional charges must be 0 or more.");
      await q(
        "INSERT INTO invoices(customer_id,customer,items,tax,total,due_date,payment_terms,tax_name,tax_rate,discount,extra_charge,extra_charge_label,currency,locale,payment_instructions,terms,show_signature) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          c.id,
          customerSnapshot(c),
          JSON.stringify(lines),
          tax,
          total,
          dueDate,
          paymentTerms.trim(),
          biz.tax_name || "Tax",
          biz.tax_rate || 0,
          requestedDiscount,
          charge,
          extraLabel.trim(),
          biz.currency || "USD",
          biz.locale || "en-US",
          biz.payment_instructions || "",
          biz.terms || "",
          includeSignature ? 1 : 0,
        ],
      );
    }, "Invoice created.");
    if (ok) {
      setCust("");
      setLines([]);
      setDueDate("");
      setPaymentTerms("");
      setDiscountInput("0");
      setExtraInput("0");
      setExtraLabel("");
      setIncludeSignature(Boolean(biz.signature_data));
      setSearch("");
      setFilter("All");
      setMode("list");
    }
  };

  if (view)
    return (
      <>
        <PageHead crumb="Invoices / Detail" title={`Invoice ${view.id}`}>
          <button className="ghost" onClick={() => setMode("list")}>
            Back
          </button>
          <button onClick={() => run(() => invoke("print_page"))}>
            Print or save PDF
          </button>
        </PageHead>
        <form
          key={view.paid}
          className="no-print card mb-4 flex flex-wrap items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const amount = Math.round(
              Number(new FormData(e.currentTarget).get("amount")) * 100,
            );
            once(async () => {
              const done = await q(
                "UPDATE invoices SET paid=paid+? WHERE id=? AND ?>0 AND paid+?<=total RETURNING id",
                [amount, view.id, amount, amount],
              );
              if (!done.length)
                throw new Error(
                  "Enter an amount above 0 and no more than the balance.",
                );
            }, "Payment added.");
          }}
        >
          <Badge status={status(view)} />
          {!view.voided_at && view.paid === 0 && <button type="button" className="ghost" onClick={async () => {
            if (await ask("Void this invoice? It stays on record and cannot be reopened. A linked job can then be billed again."))
              once(() => q("UPDATE invoices SET voided_at=datetime('now','localtime'), job_id=NULL WHERE id=? AND paid=0", [view.id]), "Invoice voided.");
          }}>Void invoice</button>}
          <Payments id={view.id} paid={view.paid} />
          <strong>{money(view.total - view.paid, viewCurrency, viewLocale)} due</strong>
          {biz.signature_data && <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(view.show_signature)} onChange={(e) => run(() => q("UPDATE invoices SET show_signature=? WHERE id=?", [e.target.checked ? 1 : 0, view.id]), "Invoice signature preference saved.")} />Show authorized signature</label>}
          {!view.voided_at && view.paid < view.total && (
            <>
              <button type="button" disabled={saving} onClick={async () => {
                if (await ask(`Record the full balance of ${money(view.total - view.paid, viewCurrency, viewLocale)} as paid?`))
                  once(() => q("UPDATE invoices SET paid=total WHERE id=?", [view.id]), "Marked as paid.");
              }}>Mark paid</button>
              <label className="ml-auto">
                New payment amount ({viewCurrency}){" "}
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  max={(view.total - view.paid) / 100}
                  step="0.01"
                  required
                  className="w-28"
                />
              </label>
              <button disabled={saving}>Add payment</button>
            </>
          )}
          <p className="w-full text-xs text-(--muted)">
            Adds to the paid total. Individual payments are not kept as a
            history.
          </p>
        </form>
        <article className="invoice-paper card mx-auto w-full max-w-4xl bg-white text-slate-900">{view.voided_at && <p className="text-3xl font-bold">VOID</p>}
          <header className="mb-7 flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
            <div className="flex min-w-0 items-start gap-4">
              {biz.logo_data && <img src={biz.logo_data} alt={`${biz.name || "Business"} logo`} className="max-h-20 max-w-28 shrink-0 object-contain" />}
              <div className="min-w-0">
                <h2 className="break-words text-2xl font-bold">{biz.name || "Your business"}</h2>
                {[biz.address, biz.email, biz.phone, biz.website, biz.tax_id ? `Tax ID: ${biz.tax_id}` : ""].filter(Boolean).length
                  ? <div className="mt-2 space-y-0.5 break-words text-sm text-slate-600">
                      {biz.address && <p className="whitespace-pre-line">{biz.address}</p>}
                      {biz.email && <p>{biz.email}</p>}
                      {biz.phone && <p>{biz.phone}</p>}
                      {biz.website && <p>{biz.website}</p>}
                      {biz.tax_id && <p>Tax ID: {biz.tax_id}</p>}
                    </div>
                  : biz.contact && <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{biz.contact}</p>}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Invoice</p>
              <h2 className="mt-1 text-3xl font-bold tracking-tight">#{String(view.id).padStart(4, "0")}</h2>
              <div className="mt-2"><Badge status={status(view)} /></div>
            </div>
          </header>
          <div className="mb-7 grid gap-6 border-b border-slate-200 pb-6 sm:grid-cols-2">
            <section>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Bill to</p>
              {billTo.name && <p className="mt-2 break-words font-semibold">{billTo.name}</p>}
              {billTo.company && <p className="break-words">{billTo.company}</p>}
              {billTo.address && <p className="whitespace-pre-line break-words">{billTo.address}</p>}
              {billTo.email && <p className="break-words">{billTo.email}</p>}
              {billTo.phone && <p>{billTo.phone}</p>}
              {billTo.details && <p className="break-words">{billTo.details}</p>}
            </section>
            <section className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Invoice details</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:ml-auto sm:max-w-xs">
                <dt className="text-slate-500">Invoice number</dt><dd className="font-medium">#{String(view.id).padStart(4, "0")}</dd>
                <dt className="text-slate-500">Issue date</dt><dd>{view.date}</dd>
                {view.due_date && <><dt className="text-slate-500">Due date</dt><dd>{view.due_date}</dd></>}
                {view.payment_terms && <><dt className="text-slate-500">Payment terms</dt><dd className="break-words">{view.payment_terms}</dd></>}
              </dl>
            </section>
          </div>
          <div className="overflow-x-auto">
            <table className="invoice-items w-full min-w-[560px] border-0">
              <thead><tr className="border-b border-slate-300 bg-slate-50"><th className="py-3 text-slate-600">Description</th><th className="py-3 text-right text-slate-600">Qty</th><th className="py-3 text-right text-slate-600">Unit price</th><th className="py-3 text-right text-slate-600">Tax</th><th className="py-3 text-right text-slate-600">Line total</th></tr></thead>
              <tbody>
                {viewItems.map((l, index) => (
                  <tr key={l.key} className="border-b border-slate-100">
                    <td className="py-3"><p className="font-medium">{l.name}</p>{l.description && <p className="mt-0.5 whitespace-pre-line text-xs text-slate-500">{l.description}</p>}</td>
                    <td className="py-3 text-right tabular-nums">{l.qty}</td>
                    <td className="py-3 text-right tabular-nums">{money(l.price, viewCurrency, viewLocale)}</td>
                    <td className="py-3 text-right tabular-nums">{money(viewTaxParts[index] || 0, viewCurrency, viewLocale)}</td>
                    <td className="py-3 text-right font-medium tabular-nums">{money(Math.round(l.qty * l.price), viewCurrency, viewLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <section className="ml-auto mt-5 w-full max-w-sm space-y-1.5 text-sm">
            <p className="flex justify-between gap-4"><span className="text-slate-600">Subtotal</span><span className="tabular-nums">{money(viewSubtotal, viewCurrency, viewLocale)}</span></p>
            {viewDiscount > 0 && <p className="flex justify-between gap-4"><span className="text-slate-600">Discount</span><span className="tabular-nums">−{money(viewDiscount, viewCurrency, viewLocale)}</span></p>}
            {Number(view.tax) > 0 && <p className="flex justify-between gap-4"><span className="text-slate-600">{view.tax_name || "Tax"}{Number(view.tax_rate) > 0 ? ` (${Number(view.tax_rate)}%)` : ""}</span><span className="tabular-nums">{money(view.tax, viewCurrency, viewLocale)}</span></p>}
            {viewExtra > 0 && <p className="flex justify-between gap-4"><span className="text-slate-600">{view.extra_charge_label || "Additional charges"}</span><span className="tabular-nums">{money(viewExtra, viewCurrency, viewLocale)}</span></p>}
            <p className="flex justify-between gap-4 border-t border-slate-300 pt-2 text-lg font-bold"><span>Total</span><span className="tabular-nums">{money(view.total, viewCurrency, viewLocale)}</span></p>
            {Number(view.paid) > 0 && <p className="flex justify-between gap-4"><span className="text-slate-600">Amount paid</span><span className="tabular-nums">{money(view.paid, viewCurrency, viewLocale)}</span></p>}
            <p className="flex justify-between gap-4 font-semibold"><span>Balance due</span><span className="tabular-nums">{money(view.total - view.paid, viewCurrency, viewLocale)}</span></p>
          </section>
          <footer className="mt-10 grid gap-7 border-t border-slate-200 pt-5 sm:grid-cols-[1fr_auto]">
            <div className="space-y-3 text-sm">
              <p className="font-medium">Thank you for your business.</p>
              {view.payment_instructions && <p className="whitespace-pre-line"><strong>Payment instructions</strong><br />{view.payment_instructions}</p>}
              {view.terms && <p className="whitespace-pre-line text-xs text-slate-600"><strong>Terms and conditions</strong><br />{view.terms}</p>}
            </div>
            {biz.signature_data && view.show_signature && <div className="min-w-44 self-end text-center sm:ml-8"><img src={biz.signature_data} alt="Authorized signature" className="mx-auto mb-1 max-h-20 max-w-48 object-contain" /><div className="border-t border-slate-400 pt-1 text-xs text-slate-500">Authorized Signature</div><p className="mt-1 text-sm font-medium">{biz.owner_name || biz.name}</p></div>}
          </footer>
        </article>
      </>
    );

  if (mode === "new")
    return (
      <>
        <PageHead crumb="Invoices / New" title="New invoice">
          <button className="ghost" onClick={() => setMode("list")}>
            Back (keeps draft)
          </button>
          <button className="ghost" onClick={discard}>
            Discard
          </button>
          <button disabled={saving} onClick={create}>
            {saving ? "Creating…" : "Create invoice"}
          </button>
        </PageHead>
        <div className="card max-w-3xl">
          <div className="mb-3 flex flex-wrap gap-2">
            <CustomerPicker customers={customers} value={cust} onChange={setCust} />
            <select
              aria-label="Add service"
              value=""
              onChange={(e) => {
                const s = services.find((s) => String(s.id) === e.target.value);
                if (s)
                  setLines([
                    ...lines,
                    {
                      key: crypto.randomUUID(),
                      name: s.name,
                      description: s.description || "",
                      price: s.price,
                      qty: 1,
                    },
                  ]);
              }}
            >
              <option value="">Add service</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({money(s.price, biz.currency || "USD", biz.locale || "en-US")})
                </option>
              ))}
            </select>
          </div>
          <div className="mb-5 grid gap-3 border-b border-(--line) pb-4 sm:grid-cols-2">
            <label>Due date<input type="date" className="ml-2" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
            <label>Payment terms<input className="ml-2" placeholder="e.g. Due on receipt" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} /></label>
          </div>
          {lines.map((l, i) => (
            <div key={l.key} className="mb-2 grid grid-cols-[minmax(0,1fr)_5rem_7rem_auto] items-center gap-2">
              <span className="min-w-0">{l.name}</span>
              <input
                aria-label="Quantity"
                type="number"
                min="0"
                className="w-20"
                value={l.qty}
                onChange={(e) =>
                  edit(i, { qty: Math.max(0, Number(e.target.value)) })
                }
              />
              <input
                aria-label="Price"
                type="number"
                min="0"
                step="0.01"
                className="w-28"
                value={l.price / 100}
                onChange={(e) =>
                  edit(i, {
                    price: Math.max(
                      0,
                      Math.round(Number(e.target.value) * 100),
                    ),
                  })
                }
              />
              <button
                type="button"
                className="ghost"
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="mt-5 grid gap-3 border-t border-(--line) pt-4 sm:grid-cols-2">
            <label>Discount amount<input type="number" min="0" max={sub / 100} step="0.01" className="ml-2 w-32" value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} /></label>
            <label>Additional charge<input type="number" min="0" step="0.01" className="ml-2 w-32" value={extraInput} onChange={(e) => setExtraInput(e.target.value)} /></label>
            {extraCharge > 0 && <label className="sm:col-start-2">Charge description<input className="ml-2" value={extraLabel} onChange={(e) => setExtraLabel(e.target.value)} placeholder="e.g. Materials" /></label>}
          </div>
          <div className="ml-auto mt-5 w-full max-w-sm space-y-1.5 text-right text-sm">
            <p className="flex justify-between"><span>Subtotal</span><span>{money(sub, biz.currency || "USD", biz.locale || "en-US")}</span></p>
            {discount > 0 && <p className="flex justify-between"><span>Discount</span><span>−{money(discount, biz.currency || "USD", biz.locale || "en-US")}</span></p>}
            {tax > 0 && <p className="flex justify-between"><span>{biz.tax_name || "Tax"}{biz.tax_rate ? ` (${biz.tax_rate}%)` : ""}</span><span>{money(tax, biz.currency || "USD", biz.locale || "en-US")}</span></p>}
            {extraCharge > 0 && <p className="flex justify-between"><span>{extraLabel || "Additional charges"}</span><span>{money(extraCharge, biz.currency || "USD", biz.locale || "en-US")}</span></p>}
            <p className="flex justify-between border-t border-(--line) pt-2 text-lg font-bold"><span>Total</span><span>{money(total, biz.currency || "USD", biz.locale || "en-US")}</span></p>
          </div>
          {biz.signature_data && <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={includeSignature} onChange={(e) => setIncludeSignature(e.target.checked)} />Include authorized signature on this invoice</label>}
        </div>
      </>
    );

  const live = invoices.filter((v) => !v.voided_at);
  const shown = invoices.filter(
    (v) =>
      (filter === "All" || status(v) === filter) &&
      `${v.id} ${customerName(v.customer)}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const metrics = [
    ["Total billed", money(live.reduce((t, v) => t + v.total, 0), biz.currency || "USD", biz.locale || "en-US")],
    ["Outstanding", money(live.reduce((t, v) => t + v.total - v.paid, 0), biz.currency || "USD", biz.locale || "en-US")],
    ["Open invoices", live.filter((v) => status(v) !== "Paid").length],
  ];
  const printable = shown.filter((v) => !v.voided_at);
  if (bulk)
    return (
      <BulkPrint title="Invoices" count={printable.length} run={run} onBack={() => setBulk(false)}>
        {printable.map((d) => <div key={d.id} className="sheet"><Invoices only={d.id} customers={customers} services={services} invoices={invoices} biz={biz} loading={false} newSignal={0} preset={{ n: 0, tab: "", cust: "" }} run={run} /></div>)}
      </BulkPrint>
    );

  return (
    <>
      <PageHead crumb="Work / Invoices" title="Invoices">
        {printable.length > 0 && <button className="ghost" onClick={() => setBulk(true)}>Print all ({printable.length})</button>}
        <button onClick={() => setMode("new")}>
          {lines.length ? "Resume draft" : "New invoice"}
        </button>
      </PageHead>
      {loading ? (
        <div className="card animate-pulse">Loading invoices…</div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            {metrics.map(([label, value]) => (
              <div key={label} className="card">
                <p className="text-xs text-(--muted)">{label}</p>
                <p className="text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <Filters
            search={search}
            onSearch={setSearch}
            options={["All", "Unpaid", "Partially paid", "Overdue", "Paid"]}
            value={filter}
            onChange={setFilter}
          />
          {shown.length ? (
            <table className="w-full">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Customer</th>
                  <th>Issued</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th>Total</th>
                  <th>Balance</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => (
                  <tr
                    key={v.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open invoice ${v.id}`}
                    className="cursor-pointer hover:bg-(--canvas) focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                    onClick={() => setMode(v.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setMode(v.id);
                      }
                    }}
                  >
                    <td>
                      <span className="font-semibold">#{String(v.id).padStart(4, "0")}</span>
                    </td>
                    <td>{customerName(v.customer)}</td>
                    <td>{v.date}</td>
                    <td>{v.due_date || "—"}</td>
                    <td>
                      <Badge status={status(v)} />
                    </td>
                    <td>{money(v.total, v.currency || biz.currency || "USD", v.locale || biz.locale || "en-US")}</td>
                    <td>{money(v.total - v.paid, v.currency || biz.currency || "USD", v.locale || biz.locale || "en-US")}</td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="ghost inline-flex items-center gap-1"
                        aria-label={`Open invoice ${v.id}`}
                        title="Open invoice"
                        onClick={(e) => { e.stopPropagation(); setMode(v.id); }}
                      >
                        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M14 3h7v7M21 3l-9 9" />
                          <path d="M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6" />
                        </svg>
                        <span className="hidden sm:inline">Open</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>
              {invoices.length
                ? "No invoices match this search."
                : "No invoices yet. Add a customer and a service, then choose New invoice."}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
