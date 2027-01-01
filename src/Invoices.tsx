import { pageOf, Pager } from "./ui";
import SharePdf from "./SharePdf";
import BulkPrint from "./BulkPrint";
import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { BackButton, Badge, customerFields, customerName, customerSnapshot, CustomerPicker, Empty, Filters, invoiceNumber, PageHead, useDirty } from "./ui";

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
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [saving, setSaving] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [discountInput, setDiscountInput] = useState("0");
  const [extraInput, setExtraInput] = useState("");
  const [extraLabel, setExtraLabel] = useState("");
  const [includeSignature, setIncludeSignature] = useState(false);
  useEffect(() => {
    if (biz.signature_data) setIncludeSignature(true);
  }, [biz.signature_data]);

  useDirty("invoice", lines.length > 0);
  useEffect(() => {
    if (preset.tab === "Invoices") setMode(preset.view ?? "list");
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
      setExtraInput("");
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
        <PageHead crumb="Invoices / Detail" title={invoiceNumber(view)}>
          <BackButton onClick={() => setMode("list")} />
          <SharePdf kind="invoice" id={view.id} run={run} />
          <button onClick={() => run(() => invoke("print_page"), "Print dialog opened.")}>
            Print or save PDF
          </button>
        </PageHead>
        <article className="invoice-paper mx-auto min-h-[297mm] w-full max-w-[210mm] bg-white px-5 py-6 text-slate-900 shadow-sm sm:px-8 sm:py-9 print:min-h-[297mm] print:w-[210mm] print:max-w-none print:rounded-none print:px-[12mm] print:py-[11mm] print:shadow-none">
          {view.voided_at && (
            <div className="mb-5 border-2 border-red-700 px-4 py-2 text-center text-xl font-extrabold uppercase tracking-[0.2em] text-red-700">
              Cancelled invoice
            </div>
          )}

          {/* Business identity and invoice number */}
          <header className="mb-7 flex flex-col justify-between gap-5 border-b-2 border-slate-900 pb-5 sm:flex-row">
            <div className="flex min-w-0 items-start gap-4">
              {biz.logo_data && (
                <img
                  src={biz.logo_data}
                  alt={`${biz.name || "Business"} logo`}
                  className="max-h-16 max-w-24 shrink-0 object-contain"
                />
              )}
              <div className="min-w-0">
                <h1 className="break-words text-xl font-extrabold tracking-tight sm:text-2xl">
                  {biz.name || "Your business"}
                </h1>
                <div className="mt-2 space-y-0.5 break-words whitespace-pre-line text-xs leading-5 text-slate-600">
                  {biz.address && <p>{biz.address}</p>}
                  {biz.email && <p>{biz.email}</p>}
                  {biz.phone && <p>{biz.phone}</p>}
                  {biz.website && <p>{biz.website}</p>}
                  {biz.tax_id && <p>Tax ID: {biz.tax_id}</p>}
                  {!biz.address && !biz.email && !biz.phone && !biz.website && !biz.tax_id && biz.contact && <p>{biz.contact}</p>}
                </div>
              </div>
            </div>

            <div className="shrink-0 sm:min-w-48 sm:text-right">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Invoice
              </p>
              <h2 className="mt-1 text-3xl font-extrabold tracking-tight">
                {invoiceNumber(view)}
              </h2>
              <div className="mt-2 inline-flex rounded-full border border-slate-300 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                {status(view)}
              </div>
            </div>
          </header>

          {/* Billing and invoice metadata */}
          <section className="mb-7 grid gap-5 border-b border-slate-200 pb-6 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Bill to
              </p>
              {billTo.name && <p className="break-words text-base font-bold">{billTo.name}</p>}
              {billTo.company && <p className="mt-0.5 break-words text-sm font-medium text-slate-700">{billTo.company}</p>}
              <div className="mt-2 space-y-1 break-words whitespace-pre-line text-xs leading-5 text-slate-600">
                {billTo.address && <p>{billTo.address}</p>}
                {billTo.email && <p>{billTo.email}</p>}
                {billTo.phone && <p>{billTo.phone}</p>}
                {billTo.details && <p>{billTo.details}</p>}
              </div>
            </div>

            <div className="min-w-0 sm:text-right">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Invoice details
              </p>
              <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs sm:ml-auto sm:max-w-xs sm:grid-cols-[auto_auto]">
                <dt className="text-slate-500">Invoice number</dt>
                <dd className="font-semibold">#{String(view.id).padStart(4, "0")}</dd>
                <dt className="text-slate-500">Issue date</dt>
                <dd className="font-medium">{view.date || "—"}</dd>
                {view.due_date && <>
                  <dt className="text-slate-500">Due date</dt>
                  <dd className="font-medium">{view.due_date}</dd>
                </>}
                {view.payment_terms && <>
                  <dt className="text-slate-500">Payment terms</dt>
                  <dd className="break-words font-medium">{view.payment_terms}</dd>
                </>}
              </dl>
            </div>
          </section>

          {/* Invoice line items */}
          <section className="mb-6">
            <div className="mb-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Invoice breakdown
              </p>
              <h3 className="mt-0.5 text-base font-bold">Services and charges</h3>
            </div>
            <table className="invoice-items w-full table-fixed border-collapse text-xs">
              <colgroup>
                <col className="w-[58%]" />
                <col className="w-[14%]" />
                <col className="w-[28%]" />
              </colgroup>
              <thead>
                <tr className="border-y border-slate-300 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600">
                  <th className="px-2 py-3 text-left font-bold">Description</th>
                  <th className="px-2 py-3 text-right font-bold">Qty</th>
                  <th className="px-2 py-3 text-right font-bold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {viewItems.map((l) => (
                  <tr key={l.key} className="break-inside-avoid border-b border-slate-200 align-top">
                    <td className="break-words px-2 py-3">
                      <p className="font-semibold text-slate-900">{l.name}</p>
                      {l.description && (
                        <p className="mt-1 whitespace-pre-line text-[10px] leading-4 text-slate-500">
                          {l.description}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{l.qty}</td>
                    <td className="px-2 py-3 text-right font-semibold tabular-nums">
                      {money(Math.round(l.qty * l.price), viewCurrency, viewLocale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Totals */}
          <section className="ml-auto mb-8 w-full max-w-sm space-y-2 text-xs">
            <p className="flex justify-between gap-4">
              <span className="text-slate-500">Subtotal</span>
              <span className="font-medium tabular-nums">{money(viewSubtotal, viewCurrency, viewLocale)}</span>
            </p>
            {viewDiscount > 0 && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">Discount</span>
                <span className="font-medium tabular-nums">−{money(viewDiscount, viewCurrency, viewLocale)}</span>
              </p>
            )}
            {Number(view.tax) > 0 && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">
                  {view.tax_name || "Tax"}{Number(view.tax_rate) > 0 ? ` (${Number(view.tax_rate)}%)` : ""}
                </span>
                <span className="font-medium tabular-nums">{money(view.tax, viewCurrency, viewLocale)}</span>
              </p>
            )}
            {viewExtra > 0 && (
              <p className="flex justify-between gap-4">
                <span className="text-slate-500">{view.extra_charge_label || "Additional charges"}</span>
                <span className="font-medium tabular-nums">{money(viewExtra, viewCurrency, viewLocale)}</span>
              </p>
            )}
            <div className="mt-2 flex justify-between gap-4 border-t-2 border-slate-900 pt-3 text-base font-extrabold">
              <span>Total due</span>
              <span className="tabular-nums">{money(view.total, viewCurrency, viewLocale)}</span>
            </div>
            {Number(view.paid) > 0 && (
              <p className="flex justify-between gap-4 text-slate-500">
                <span>Amount paid</span>
                <span className="tabular-nums">{money(view.paid, viewCurrency, viewLocale)}</span>
              </p>
            )}
            {Number(view.total) - Number(view.paid || 0) > 0 && Number(view.paid) > 0 && (
              <p className="flex justify-between gap-4 font-bold text-slate-800">
                <span>Balance due</span>
                <span className="tabular-nums">{money(Number(view.total) - Number(view.paid || 0), viewCurrency, viewLocale)}</span>
              </p>
            )}
          </section>

          {/* Payment history */}
          {Number(view.paid) > 0 && (
            <section className="mb-7 break-inside-avoid border-t border-slate-200 pt-4">
              <h3 className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                Payment history
              </h3>
              <Payments id={view.id} paid={view.paid} />
            </section>
          )}

          {/* Payment instructions and terms */}
          <footer className="mt-10 grid break-inside-avoid gap-7 border-t border-slate-300 pt-5 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0 space-y-3 text-xs leading-5">
              <p className="font-bold">Thank you for your business.</p>
              {view.payment_instructions && (
                <p className="whitespace-pre-line break-words">
                  <strong className="block text-[10px] uppercase tracking-wider text-slate-500">Payment instructions</strong>
                  {view.payment_instructions}
                </p>
              )}
              {view.terms && (
                <p className="whitespace-pre-line break-words text-[10px] text-slate-500">
                  <strong className="mb-1 block uppercase tracking-wider">Terms and conditions</strong>
                  {view.terms}
                </p>
              )}
            </div>

            {biz.signature_data && view.show_signature && (
              <div className="min-w-44 self-end text-center sm:ml-8">
                <img
                  src={biz.signature_data}
                  alt="Authorized signature"
                  className="mx-auto mb-2 max-h-16 max-w-44 object-contain"
                />
                <div className="border-t border-slate-400 pt-2 text-[10px] text-slate-500">
                  Authorized signature
                </div>
                <p className="mt-1 text-xs font-semibold">{biz.owner_name || biz.name}</p>
              </div>
            )}
          </footer>

          <div className="mt-8 border-t border-slate-100 pt-3 text-center text-[9px] text-slate-400">
            {biz.name || "Your business"}{biz.website ? ` · ${biz.website}` : ""}
          </div>
        </article>
      </>
    );

  if (mode === "new")
    return (
      <>
        <PageHead crumb="Invoices / New" title="New invoice">
          <BackButton onClick={() => setMode("list")} label="Back (keeps draft)" />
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
            <label>Additional charge<input type="number" min="0" step="0.01" className="ml-2 w-32" value={extraInput} onChange={(e) => setExtraInput(e.target.value)} onBlur={(e) => { if (!e.target.value) setExtraInput(""); }} /></label>
            <label className="sm:col-start-2">Charge description<input className="ml-2" maxLength={100} value={extraLabel} onChange={(e) => setExtraLabel(e.target.value)} placeholder="e.g. Materials" /></label>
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
  const shown = invoices.filter((v) => `${v.id} ${v.customer}`.toLowerCase().includes(search.toLowerCase()));
  const printable = shown.filter((v) => !v.voided_at);
  if (bulk)
    return (
      <BulkPrint title="Invoices" count={Math.min(printable.length, 200)} run={run} onBack={() => setBulk(false)}>
        {printable.slice(0, 200).map((d) => <div key={d.id} className="sheet"><Invoices only={d.id} customers={customers} services={services} invoices={invoices} biz={biz} loading={false} newSignal={0} preset={{ n: 0, tab: "", cust: "" }} run={run} /></div>)}
      </BulkPrint>
    );
  return <>
    <PageHead crumb="Work / Invoices" title="Invoices">
      {printable.length > 0 && <button className="ghost" onClick={() => setBulk(true)}>Print all ({printable.length})</button>}
    </PageHead>
    <p className="mb-3 text-(--muted)">Invoices are created automatically with each job.</p>
    <input aria-label="Search invoices" placeholder="Search customer, phone or number" className="mb-3 w-72" value={search} onChange={(e) => setSearch(e.target.value)} />
    {shown.length ? <div className="card">{pageOf(shown, page).map((v) => <button key={v.id} className="row" onClick={() => setMode(v.id)}>
      <span className="flex-1">{customerName(v.customer)}<small>{invoiceNumber(v)}, {v.date}{v.voided_at ? ", cancelled" : ""}</small></span>
      <span>{money(v.total, v.currency || biz.currency || "USD", v.locale || biz.locale || "en-US")}</span></button>)}</div>
      : <Empty>{invoices.length ? "No invoices match." : "No invoices yet. Create an order and its invoice appears here."}</Empty>}
    <Pager total={shown.length} page={page} setPage={setPage} />
  </>;
}
