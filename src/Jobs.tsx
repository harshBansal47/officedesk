import { pageOf, Pager } from "./ui";
import SharePdf from "./SharePdf";
import NewJob from "./NewJob";
import BulkPrint from "./BulkPrint";
import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { BackButton, Badge, customerFields, customerName, customerSnapshot, CustomerPicker, Empty, Filters, invoiceNumber, orderNumber, orderStatusUpdate, PageHead, useDirty } from "./ui";
import { ExpenseDrawer } from "./Expenses";
import { invoke } from "@tauri-apps/api/core";

type Row = Record<string, any>;
type Props = {
  onGenerated: (jobId: number) => void;
  only?: number;
  customers: Row[];
  services: Row[];
  technicians: Row[];
  jobs: Row[];
  expenses: Row[];
  expenseCategories: Row[];
  taxRate: number;
  biz: Row;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  preset: { n: number; tab: string; cust: string; open?: number };
  onBilled: (invoiceId: number) => void;
};
const q = (sql: string, params: unknown[] = []) =>
  invoke<Row[]>("query", { sql, params });
const id = () => crypto.randomUUID();
const DEFAULT_TASKS = [
  "Confirm scope and protect surrounding areas",
  "Complete service and inspect the result",
  "Clean work area and review with customer",
];
const tasksForService = (checklist: unknown) => {
  const tasks = String(checklist ?? "").split("\n").map((t) => t.trim()).filter(Boolean);
  return tasks.length ? tasks : DEFAULT_TASKS;
};
const readJobImage = (file: File) => new Promise<string>((resolve, reject) => {
  if (!["image/png", "image/jpeg"].includes(file.type)) return reject(new Error("Choose a PNG or JPEG image."));
  if (file.size > 3 * 1024 * 1024) return reject(new Error("Each job photo or signature must be 3 MB or smaller."));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("Could not read that image."));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(file);
});
const localTime = (value?: string) => value ? new Date(value).toLocaleString() : "—";
const taskState = (task: Row) => task.state || (task.done ? "Completed" : "Pending");
const formatMoney = (cents: number, currency = "USD", locale = "en-US") => {
  try { return new Intl.NumberFormat(locale || "en-US", { style: "currency", currency: /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD" }).format(cents / 100); }
  catch { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100); }
};

export default function Jobs({ onGenerated, only,
  customers,
  services,
  technicians,
  jobs,
  expenses,
  expenseCategories,
  taxRate,
  biz,
  run,
  preset,
  onBilled,
}: Props) {
  const [openId, setOpenId] = useState<number | null>(only ?? null);
  const [bulk, setBulk] = useState(false);
  const [cust, setCust] = useState("");
  const [picked, setPicked] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [staffFilter, setStaffFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [calendarMode, setCalendarMode] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [editingExpense, setEditingExpense] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdJobId, setCreatedJobId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<Row[]>([]);
  const [photoLabel, setPhotoLabel] = useState("Before");
  const [photoBusy, setPhotoBusy] = useState(false);
  useDirty("job", picked.length > 0);
  useEffect(() => {
    if (preset.tab === "Jobs") {
      if (preset.cust) setCust(preset.cust);
      setCreating(!preset.open);
      setOpenId(preset.open ?? null);
    }
  }, [preset]);
  useEffect(() => {
    try {
      const draft = JSON.parse(localStorage.getItem("officedesk.newOrderDraft") || "null");
      setPicked(draft && ((draft.lines?.length > 0) || draft.customer?.phone || draft.customer?.name) ? [{}] : []);
    } catch {
      setPicked([]);
    }
  }, [creating]);
  const once = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    await run(fn, done);
    setBusy(false);
  };
  const job = jobs.find((j) => j.id === openId);
  useEffect(() => {
    if (!openId) { setPhotos([]); return; }
    q("SELECT id,label,image_data,created_at FROM job_photos WHERE job_id=? ORDER BY id", [openId]).then(setPhotos).catch(() => setPhotos([]));
  }, [openId, jobs]);
  const items: Row[] = job ? (JSON.parse(job.items) as Row[]).map((item) => ({
    ...item,
    tasks: Array.isArray(item.tasks) && (item.tasks.length || item.tasksInitialized)
      ? item.tasks
      : tasksForService("").map((text, i) => ({ key: `default-${i}`, text, done: false })),
  })) : [];
  const save = (next: Row[]) =>
    once(() =>
      q("UPDATE jobs SET items=? WHERE id=?", [JSON.stringify(next), job!.id]),
    );
  const setItem = (i: number, change: Row) =>
    save(items.map((x, j) => (j === i ? { ...x, ...change, tasksInitialized: true } : x)));
  const progress = (list: Row[]) => {
    const tasks = list.flatMap((i) =>
      Array.isArray(i.tasks) && (i.tasks.length || i.tasksInitialized)
        ? i.tasks as Row[]
        : DEFAULT_TASKS.map((text) => ({ text, done: false })),
    );
    return tasks.length
      ? `${tasks.filter((t) => t.done).length} of ${tasks.length} done`
      : "No tasks";
  };

  const repeat = () =>
    once(async () => {
      const lines = items.map((item) => ({
        ...item, key: id(), tasksInitialized: true,
        tasks: (item.tasks as Row[]).map((task) => ({ key: id(), text: task.text, state: "Pending", done: false })),
      }));
      const [row] = await q("INSERT INTO jobs(customer_id,customer,items) VALUES(?,?,?) RETURNING id", [job!.customer_id, job!.customer, JSON.stringify(lines)]);
      setOpenId(row.id);
    }, "New order created from the last one.");
  const generateInvoice = () =>
    once(async () => {
      if (job!.invoice_id) throw new Error("This order already has an invoice.");
      const sub = items.reduce((sum, item) => sum + Math.round(Number(item.qty || 0) * Number(item.price || 0)), 0);
      const tax = Math.round((sub * (biz.tax_rate || 0)) / 100);
      const total = sub + tax;
      const [invoice] = await q(
        "INSERT INTO invoices(customer_id,customer,items,tax,total,tax_name,tax_rate,currency,locale,payment_instructions,terms,show_signature) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
        [job!.customer_id, job!.customer, JSON.stringify(items), tax, total, biz.tax_name || "Tax", biz.tax_rate || 0, biz.currency || "USD", biz.locale || "en-US", biz.payment_instructions || "", biz.terms || "", biz.signature_data ? 1 : 0],
      );
      onBilled(Number(invoice.id));
    }, "Invoice generated.");
  const markAll = () =>
    save(items.map((item) => ({
      ...item, tasksInitialized: true,
      tasks: (item.tasks as Row[]).map((task) =>
        taskState(task) === "Pending" ? { ...task, state: "Completed", done: true, completedAt: new Date().toISOString() } : task),
    })));
  const saveJobField = (field: string, value: unknown, done = "Order details saved.") =>
    run(() => q(`UPDATE jobs SET ${field}=? WHERE id=?`, [value, job!.id]), done);
  const setJobStatus = (next: string) => {
    if (next === "Cancelled") {
      return ask(`Cancel ${orderNumber(job!)}?`, { kind: "warning" }).then((confirmed) => {
        if (!confirmed) return false;
        const update = orderStatusUpdate(job!, next);
        return run(() => invoke("query", update), "Order cancelled.");
      });
    }
    const update = orderStatusUpdate(job!, next);
    return run(() => invoke("query", update), "Order status updated.");
  };
  const setListedJobStatus = (listedJob: Row, next: "In Progress" | "Completed" | "Cancelled") => {
    if (next === "Cancelled") {
      return ask(`Cancel order ${orderNumber(listedJob)}?`, { kind: "warning" }).then((confirmed) =>
        confirmed ? run(() => invoke("query", orderStatusUpdate(listedJob, next)), `Order ${listedJob.id} cancelled.`) : false,
      );
    }
    const update = orderStatusUpdate(listedJob, next);
    return run(() => invoke("query", update), `Order ${listedJob.id} moved to ${next}.`);
  };
  const uploadJobPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setPhotoBusy(true);
    try {
      for (const file of Array.from(files)) {
        const image = await readJobImage(file);
        await q("INSERT INTO job_photos(job_id,label,image_data) VALUES(?,?,?)", [job!.id, photoLabel, image]);
      }
      const next = await q("SELECT id,label,image_data,created_at FROM job_photos WHERE job_id=? ORDER BY id", [job!.id]);
      setPhotos(next);
    } catch (error) {
      await run(() => Promise.reject(error));
    } finally {
      setPhotoBusy(false);
    }
  };
  const uploadCustomerSignature = async (file?: File) => {
    if (!file) return;
    try {
      const image = await readJobImage(file);
      await run(() => q("UPDATE jobs SET customer_signature=?,customer_signed_at=? WHERE id=?", [image, new Date().toISOString(), job!.id]), "Customer signature saved.");
    } catch (error) {
      await run(() => Promise.reject(error));
    }
  };
  const tasksInJob = items.flatMap((item) => item.tasks as Row[]);
  const completedTasks = tasksInJob.filter((task) => taskState(task) === "Completed").length;
  const jobExpenses = (expenses || []).filter((expense) => Number(expense.job_id) === Number(job?.id));
  const directExpenseTotal = jobExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const invoiceRevenue = job?.invoice_id ? Number(job.invoice_total || 0) : 0;
  const estimatedContribution = invoiceRevenue - directExpenseTotal;
  const reportFields = [
    ["work_performed", "Work notes"],
    ["observations", "Observations and findings"],
    ["materials_used", "Materials / parts used"],
    ["additional_work", "Additional work required"],
    ["recommendations", "Recommendations for customer"],
  ] as const;
  const hasReportContent = reportFields.some(([field]) => String(job?.[field] ?? "").trim());
  const jobCustomer = job ? customerFields(job.customer) : {};
  const technicianSignature = job?.technician_profile_signature || job?.technician_signature || "";
  const saveCustomerName = (value: string) => saveJobField("customer_signature_name", value);
  const setApproval = (approved: boolean) => {
    if (approved && (!job!.customer_signature || !job!.customer_signature_name.trim())) {
      return run(() => Promise.reject(new Error("Add the customer’s name and signature before recording approval.")));
    }
    return run(() => q("UPDATE jobs SET customer_approved=?,customer_signed_at=? WHERE id=?", [approved ? 1 : 0, approved ? (job!.customer_signed_at || new Date().toISOString()) : "", job!.id]), "Customer approval updated.");
  };
  const remindToRebook = () => run(async () => {
    const text = `Check in about repeat service for ${orderNumber(job!)}`;
    const exists = await q("SELECT id FROM notes WHERE customer_id=? AND text=? AND done=0 AND due>=date('now','localtime') LIMIT 1", [job!.customer_id, text]);
    if (!exists.length) await q("INSERT INTO notes(customer_id,text,due) VALUES(?,?,date('now','localtime','+30 days'))", [job!.customer_id, text]);
  }, "30-day rebooking reminder added to Today.");

  if (job)
    return (
      <>
        {createdJobId === job.id && <section className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <div className="min-w-0 flex-1"><p className="font-semibold">{orderNumber(job)} created</p><p className="text-sm">{job.invoice_id ? "An invoice is available." : "Your order is ready."} Choose a next step or continue editing the order details.</p></div>
          {job.invoice_id && <button className="ghost" onClick={() => onBilled(job.invoice_id)}>Open invoice</button>}
          <button className="ghost" onClick={() => { setCreatedJobId(null); setOpenId(null); }}>Close</button>
        </section>}
        <div className="no-print mb-4 flex gap-2">
          <BackButton onClick={() => setOpenId(null)} />
          <SharePdf kind="job" id={job.id} run={run} />
          <button onClick={() => run(() => invoke("print_page"), "Print dialog opened.")}>
            Print order details
          </button>
          {job.invoice_id && <button className="ghost" onClick={() => onBilled(job.invoice_id)}>View invoice</button>}
          {!job.invoice_id && <button className="ghost" onClick={generateInvoice}>Generate invoice</button>}
          <button className="ghost" disabled={busy} onClick={repeat}>Repeat order</button>
          {tasksInJob.some((x) => taskState(x) === "Pending") && <button className="ghost" disabled={busy} onClick={markAll}>Mark all done</button>}
          {["Created", "Scheduled", "In Progress", "Completed", "Cancelled"].map((st) => <button key={st} disabled={busy} className={`pill ${(job.status || "Created") === st ? "" : "ghost"}`}
            onClick={() => void setJobStatus(st)}>{st === "Created" ? "New" : st === "Completed" ? "Done" : st}</button>)}
        </div>
        <article className="work-order work-order-print mx-auto w-full max-w-[210mm] overflow-visible rounded-2xl border border-slate-200 bg-white px-5 py-6 text-slate-900 shadow-sm sm:px-8 sm:py-8 print:w-[210mm] print:max-w-none print:rounded-none print:border-0 print:px-[12mm] print:py-[10mm] print:shadow-none">
          {/* Document heading */}
          <header className="mb-6 border-b-2 border-slate-900 pb-5">
            <div className="flex flex-col justify-between gap-5 sm:flex-row">
              <div className="flex min-w-0 items-start gap-4">
                {biz.logo_data && (
                  <img
                    src={biz.logo_data}
                    alt={`${biz.name || "Business"} logo`}
                    className="max-h-16 max-w-24 shrink-0 object-contain"
                  />
                )}
                <div className="min-w-0">
                  <h1 className="break-words text-xl font-bold tracking-tight sm:text-2xl">
                    {biz.name || "Your business"}
                  </h1>
                  <div className="mt-2 space-y-0.5 break-words whitespace-pre-line text-xs leading-5 text-slate-600">
                    {biz.address && <p>{biz.address}</p>}
                    {biz.phone && <p>{biz.phone}</p>}
                    {biz.email && <p>{biz.email}</p>}
                    {biz.website && <p>{biz.website}</p>}
                    {!biz.address && !biz.phone && !biz.email && !biz.website && biz.contact && <p>{biz.contact}</p>}
                  </div>
                </div>
              </div>

              <div className="shrink-0 sm:min-w-52 sm:text-right">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                  Order details
                </p>
                <h2 className="mt-1 text-3xl font-extrabold tracking-tight">
                  {orderNumber(job)}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
                  <Badge status={job.status || "Created"} />
                  <select
                    className="no-print rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                    aria-label="Order status"
                    value={job.status || "Created"}
                    onChange={(e) => setJobStatus(e.target.value)}
                  >
                    {["Created", "Scheduled", "In Progress", "Completed", "Cancelled"].map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                  <span className="hidden text-xs font-semibold print:inline">{job.status || "Created"}</span>
                </div>
                <p className="mt-2 text-xs text-slate-500">Created {job.date || "—"}</p>
              </div>
            </div>
          </header>

          {/* Customer and scheduling information */}
          <div className="mb-6 grid gap-4 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-200 p-4">
              <h3 className="mb-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Customer
              </h3>
              <p className="text-base font-bold">{jobCustomer.name || "Customer not specified"}</p>
              {jobCustomer.company && <p className="mt-0.5 text-sm text-slate-700">{jobCustomer.company}</p>}
              <div className="mt-2 space-y-1 break-words whitespace-pre-line text-xs leading-5 text-slate-600">
                {jobCustomer.address && <p>{jobCustomer.address}</p>}
                {jobCustomer.phone && <p>{jobCustomer.phone}</p>}
                {jobCustomer.email && <p>{jobCustomer.email}</p>}
                {jobCustomer.details && <p>{jobCustomer.details}</p>}
              </div>
            </section>

            {/* Job expenses */}
            <section className="mb-6">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3 border-b border-slate-300 pb-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">Expenses</p>
                  <h3 className="mt-0.5 text-base font-bold">Order expenses</h3>
                </div>
                <button type="button" className="ghost" onClick={() => setEditingExpense({})}>Add expense</button>
              </div>
              {jobExpenses.length ? <div className="divide-y divide-slate-100">
                {jobExpenses.map((expense) => <button type="button" key={expense.id} className="flex w-full items-center gap-3 py-2 text-left" onClick={() => setEditingExpense(expense)}>
                  <span className="flex-1"><strong className="text-sm">{expense.title}</strong><small className="block text-xs text-(--muted)">{expense.category_name || "Uncategorized"} · {expense.expense_date}{expense.vendor ? ` · ${expense.vendor}` : ""}</small></span>
                  <strong className="text-sm">{formatMoney(expense.amount, biz.currency || "USD", biz.locale || "en-US")}</strong>
                </button>)}
              </div> : <p className="text-sm text-(--muted)">No expenses recorded for this order.</p>}
              <div className="mt-3 grid gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3">
                <p>Invoice value: <strong>{formatMoney(invoiceRevenue, biz.currency || "USD", biz.locale || "en-US")}</strong></p>
                <p>Direct expenses: <strong>{formatMoney(directExpenseTotal, biz.currency || "USD", biz.locale || "en-US")}</strong></p>
                <p>Estimated contribution: <strong>{formatMoney(estimatedContribution, biz.currency || "USD", biz.locale || "en-US")}</strong></p>
              </div>
              <p className="mt-2 text-[10px] text-(--muted)">Invoice value minus direct order expenses. Payments and outstanding amounts are shown separately on the invoice.</p>
            </section>

            <section className="rounded-xl border border-slate-200 p-4">
              <h3 className="mb-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Order information
              </h3>
              <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 text-xs">
                <dt className="text-slate-500">Order number</dt>
                <dd className="font-semibold">#{String(job.id).padStart(4, "0")}</dd>
                {job.assigned_technician && <><dt className="text-slate-500 print:hidden">Assigned staff</dt>
                <dd className="hidden font-medium print:block">{job.assigned_technician}</dd></>}
                <dt className="text-slate-500 no-print">Assigned staff</dt>
                <dd className="no-print min-w-0">
                  <select
                    aria-label="Assigned staff"
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                    value={job.technician_id ? String(job.technician_id) : job.assigned_technician ? "legacy" : ""}
                    onChange={(event) => {
                      const tech = technicians.find((person) => String(person.id) === event.target.value);
                      const technicianId = tech?.id ?? null;
                      const name = tech?.name ?? "";
                      void run(
                        () => q(
                          "UPDATE jobs SET technician_id=?,assigned_technician=?,technician_signature=CASE WHEN technician_id IS ? THEN technician_signature ELSE '' END WHERE id=?",
                          [technicianId, name, technicianId, job.id],
                        ),
                        "Staff assignment saved.",
                      );
                    }}
                  >
                    <option value="">Unassigned</option>
                    {!job.technician_id && job.assigned_technician && (
                      <option value="legacy">{job.assigned_technician} · not in team</option>
                    )}
                    {technicians.map((person) => (
                      <option key={person.id} value={String(person.id)}>{person.name}</option>
                    ))}
                  </select>
                </dd>
                <dt className="text-slate-500 no-print">Scheduled</dt>
                <dd className="no-print">
                  <input
                    type="datetime-local"
                    aria-label="Scheduled date and time"
                    className="no-print w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
                    defaultValue={job.scheduled_at || ""}
                    onBlur={(e) => e.target.value !== job.scheduled_at && saveJobField("scheduled_at", e.target.value)}
                  />
                </dd>
                {job.scheduled_at && <>
                  <dt className="hidden text-slate-500 print:block">Scheduled</dt>
                  <dd className="hidden font-medium print:block">{job.scheduled_at.replace("T", " ")}</dd>
                </>}
                {job.actual_started_at && <>
                  <dt className="text-slate-500">Started</dt>
                  <dd className="font-medium">{localTime(job.actual_started_at)}</dd>
                </>}
                {job.completed_at && <>
                  <dt className="text-slate-500">Completed</dt>
                  <dd className="font-medium">{localTime(job.completed_at)}</dd>
                </>}
                {job.invoice_id && <>
                  <dt className="text-slate-500">Invoice</dt>
                  <dd className="font-semibold">#{String(job.invoice_id).padStart(4, "0")}</dd>
                </>}
              </dl>
            </section>
          </div>

          {/* Scope of work */}
          <section className="mb-6">
            <div className="mb-3 flex items-end justify-between gap-3 border-b border-slate-300 pb-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">01 / Scope</p>
                <h3 className="mt-0.5 text-base font-bold">Work description</h3>
              </div>
              <p className="text-[10px] text-slate-500">{items.length} service{items.length === 1 ? "" : "s"}</p>
            </div>
            <div className="divide-y divide-slate-100">
              {items.map((item, i) => (
                <div key={item.key} className="work-description-item break-inside-avoid py-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold">{item.name}</h4>
                      {item.description && (
                        <p className="mt-1 whitespace-pre-line text-xs leading-5 text-slate-600">{item.description}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="text-slate-500">Quantity</p>
                      <p className="font-bold">{item.qty}</p>
                      {job.invoice_id && (
                        <p className="mt-1 font-semibold text-slate-800">
                          {formatMoney(item.price, biz.currency || "USD", biz.locale || "en-US")}
                        </p>
                      )}
                    </div>
                  </div>
                  {!job.invoice_id && (
                    <div className="no-print mt-3 flex flex-wrap gap-3 text-xs">
                      <label className="flex items-center gap-2">
                        <span className="font-medium text-slate-500">Qty</span>
                        <input
                          key={`q${item.qty}`}
                          type="number"
                          min="0"
                          className="w-20 rounded-md border border-slate-300 px-2 py-1"
                          defaultValue={item.qty}
                          onBlur={(e) => Number(e.target.value) >= 0 && Number(e.target.value) !== item.qty && setItem(i, { qty: Number(e.target.value) })}
                        />
                      </label>
                      <label className="flex items-center gap-2">
                        <span className="font-medium text-slate-500">Unit price</span>
                        <input
                          key={`p${item.price}`}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-28 rounded-md border border-slate-300 px-2 py-1"
                          defaultValue={item.price / 100}
                          onBlur={(e) => {
                            const price = Math.round(Number(e.target.value) * 100);
                            if (e.target.value && price >= 0 && price !== item.price) setItem(i, { price });
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Execution checklist */}
          {tasksInJob.length > 0 && <section className="mb-6">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-slate-300 pb-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">02 / Execution</p>
                <h3 className="mt-0.5 text-base font-bold">Work completion checklist</h3>
              </div>
              <p className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
                {completedTasks} of {tasksInJob.length} completed
              </p>
            </div>
            {items.map((item, i) => (
              <div key={`tasks-${item.key}`} className="mb-4 break-inside-avoid last:mb-0">
                <h4 className="mb-1 text-xs font-bold text-slate-800">{item.name}</h4>
                <div className="divide-y divide-slate-100">
                  {(item.tasks as Row[]).map((task) => {
                    const state = taskState(task);
                    return (
                      <div
                        key={task.key}
                        className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-xs ${
                          state === "Completed" ? "text-emerald-800" : state === "Skipped" ? "text-slate-400" : "text-slate-700"
                        }`}
                      >
                        <span className="w-20 shrink-0 text-[9px] font-bold uppercase tracking-wider">{state}</span>
                        <span className={`min-w-0 flex-1 ${state === "Skipped" ? "line-through" : ""}`}>{task.text}</span>
                        {state === "Completed" && task.completedAt && (
                          <span className="text-[10px] text-slate-500">{localTime(task.completedAt)}</span>
                        )}
                        <select
                          className="no-print rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                          aria-label={`Task state: ${task.text}`}
                          value={state}
                          onChange={(e) => {
                            const next = e.target.value;
                            const completedAt = next === "Completed" ? (task.completedAt || new Date().toISOString()) : "";
                            setItem(i, {
                              tasks: item.tasks.map((t: Row) =>
                                t.key === task.key ? { ...t, state: next, done: next === "Completed", completedAt } : t,
                              ),
                            });
                          }}
                        >
                          <option>Pending</option>
                          <option>Completed</option>
                          <option>Skipped</option>
                        </select>
                        <button
                          type="button"
                          className="no-print rounded-md px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          onClick={() => setItem(i, { tasks: item.tasks.filter((t: Row) => t.key !== task.key) })}
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>
                <form
                  className="no-print mt-2 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const text = String(new FormData(form).get("task")).trim();
                    form.reset();
                    if (text) setItem(i, { tasks: [...item.tasks, { key: id(), text, state: "Pending", done: false }] });
                  }}
                >
                  <input
                    name="task"
                    placeholder="Add a checklist item"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50">Add</button>
                </form>
              </div>
            ))}
          </section>}

          {/* Notes and findings */}
          <section className={hasReportContent ? "mb-6" : "no-print mb-6"}>
            <div className="mb-3 border-b border-slate-300 pb-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">03 / Report</p>
              <h3 className="mt-0.5 text-base font-bold">Service report and notes</h3>
            </div>
            <label className="no-print block text-xs font-semibold text-slate-700">
              Work notes
              <span className="ml-1 font-normal text-slate-400">(optional)</span>
              <textarea
                className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-xs"
                rows={3}
                placeholder="Briefly note the work completed or anything the office should know…"
                defaultValue={job.work_performed}
                onBlur={(e) => e.target.value !== (job.work_performed || "") && saveJobField("work_performed", e.target.value)}
              />
            </label>
            {([["work_performed", "Work notes"], ["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).some(([field]) => job[field]) && (
              <div className="hidden space-y-2 print:block">
                {([["work_performed", "Work notes"], ["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).map(([field, label]) =>
                  job[field] ? (
                    <p key={field} className="break-words whitespace-pre-line text-xs leading-5">
                      <strong>{label}:</strong> {job[field]}
                    </p>
                  ) : null,
                )}
              </div>
            )}
            <details className="no-print mt-3 rounded-xl border border-slate-200 p-3">
              <summary className="cursor-pointer text-xs font-semibold">Add observations, materials and recommendations</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {([["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).map(([field, label]) => (
                  <label key={field} className="text-xs font-semibold">
                    {label}
                    <textarea
                      className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal"
                      rows={2}
                      defaultValue={job[field]}
                      onBlur={(e) => e.target.value !== (job[field] || "") && saveJobField(field, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            </details>
          </section>

          {/* Photos */}
          <details className="no-print mb-5 rounded-xl border border-slate-200 p-3">
            <summary className="cursor-pointer text-xs font-semibold">Order photos (optional)</summary>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select
                aria-label="Photo label"
                value={photoLabel}
                onChange={(e) => setPhotoLabel(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
              >
                <option>Before</option>
                <option>After</option>
              </select>
              <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">
                {photoBusy ? "Adding…" : "Choose photos"}
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  multiple
                  className="hidden"
                  disabled={photoBusy}
                  onChange={(e) => {
                    void uploadJobPhotos(e.currentTarget.files);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              <span className="text-[10px] text-slate-500">PNG/JPEG, up to 3 MB each.</span>
            </div>
          </details>
          {photos.length > 0 && (
            <section className="work-order-print-hidden mb-6 break-inside-avoid">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Order photographs</h3>
              <div className="grid grid-cols-2 gap-3">
                {photos.map((photo) => (
                  <figure key={photo.id} className="break-inside-avoid rounded-lg border border-slate-200 p-2">
                    <img src={photo.image_data} alt={`${photo.label} job photo`} className="mx-auto max-h-48 w-full object-contain" />
                    <figcaption className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span>{photo.label}</span>
                      <span className="no-print">{new Date(photo.created_at).toLocaleDateString()}</span>
                      <button
                        type="button"
                        className="no-print font-semibold text-rose-600"
                        onClick={async () => {
                          const ok = await run(() => q("DELETE FROM job_photos WHERE id=?", [photo.id]), "Photo removed.");
                          if (ok) setPhotos(photos.filter((p) => p.id !== photo.id));
                        }}
                      >
                        Remove
                      </button>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}

          {/* Completion and billing summary */}
          <section className="work-order-print-hidden mb-6 rounded-xl bg-slate-50 p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">Completion summary</h3>
              <span className="text-xs font-semibold">{job.status || "Created"}</span>
            </div>
            <div className="grid gap-x-5 gap-y-2 text-xs sm:grid-cols-2">
              <p>Checklist: <strong>{completedTasks} completed / {tasksInJob.length} total</strong></p>
              <p>Completion time: <strong>{job.completed_at ? localTime(job.completed_at) : "Not completed"}</strong></p>
              <p>Staff: <strong>{job.assigned_technician || "Unassigned"}</strong></p>
              <p>Customer approval: <strong>{job.customer_approved ? `Approved by ${job.customer_signature_name} · ${localTime(job.customer_signed_at)}` : "Not recorded"}</strong></p>
              <p>Related invoice: <strong>{job.invoice_id ? `Invoice available` : "Not generated"}</strong></p>
            </div>
            {job.status === "Completed" && job.customer_id && (
              <button className="no-print mt-3 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold" onClick={remindToRebook}>
                Set a 30-day rebooking reminder
              </button>
            )}
          </section>

          {/* Signatures */}
          <details className="no-print mb-5 rounded-xl border border-slate-200 p-3">
            <summary className="cursor-pointer text-xs font-semibold">Signatures and customer approval</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <div>
                {biz.signature_data && (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={Boolean(job.show_owner_signature)}
                      onChange={(e) => saveJobField("show_owner_signature", e.target.checked ? 1 : 0, "Signature preference saved.")}
                    />
                    Include business signature
                  </label>
                )}
                <p className="mt-2 text-[10px] text-slate-500">
                  {biz.signature_data ? "Uses the signature saved in Business Details." : "No business signature uploaded."}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold">Staff signature</p>
                {technicianSignature && <img src={technicianSignature} alt={`${job.assigned_technician || "Staff"} signature`} className="my-2 max-h-16 max-w-40 object-contain" />}
                <p className="mt-1 text-[10px] text-slate-500">
                  {job.assigned_technician ? (technicianSignature ? "Saved with this staff member’s profile." : "No signature saved for this staff member.") : "Assign a staff member to use their saved signature."}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold">Customer approval</p>
                {job.customer_signature && <img src={job.customer_signature} alt="Customer signature" className="my-2 max-h-16 max-w-40 object-contain" />}
                <label className="mt-2 block text-xs">
                  Customer name
                  <input
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-2"
                    defaultValue={job.customer_signature_name}
                    onBlur={(e) => e.target.value !== job.customer_signature_name && saveCustomerName(e.target.value)}
                  />
                </label>
                <input
                  className="mt-2 block w-full text-xs"
                  type="file"
                  accept="image/png,image/jpeg"
                  aria-label="Upload customer signature"
                  onChange={(e) => {
                    void uploadCustomerSignature(e.currentTarget.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
                <label className="mt-2 flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(job.customer_approved)}
                    disabled={!job.customer_approved && job.status !== "Completed"}
                    onChange={(e) => setApproval(e.target.checked)}
                  />
                  Customer approves completed work
                </label>
                {job.status !== "Completed" && !job.customer_approved && (
                  <p className="mt-1 text-[10px] text-slate-500">Mark the order completed before recording approval.</p>
                )}
              </div>
            </div>
          </details>

          <section className="job-signature-print mb-6 grid gap-5 border-t border-slate-300 pt-5 sm:grid-cols-3">
            {biz.signature_data && job.show_owner_signature && (
              <div className="text-center">
                <img src={biz.signature_data} alt="Authorized business representative" className="mx-auto max-h-14 max-w-40 object-contain" />
                <p className="mt-2 border-t border-slate-400 pt-2 text-[10px] font-semibold text-slate-600">Authorized representative</p>
                <p className="mt-1 text-xs">{biz.owner_name || biz.name}</p>
              </div>
            )}
            <div>
              <p className="text-xs font-semibold">Staff signature</p>
              {technicianSignature && <img src={technicianSignature} alt={`${job.assigned_technician || "Staff"} signature`} className="my-2 max-h-14 max-w-40 object-contain" />}
              <p className="mt-8 border-t border-slate-400 pt-2 text-[10px] text-slate-500">{job.assigned_technician || "Staff name / signature"}</p>
            </div>
            <div>
              <p className="text-xs font-semibold">Customer approval</p>
              {job.customer_signature && <img src={job.customer_signature} alt="Customer signature" className="my-2 max-h-14 max-w-40 object-contain" />}
              <p className="mt-8 border-t border-slate-400 pt-2 text-[10px] text-slate-500">{job.customer_signature_name || "Customer name / signature"}</p>
              <p className="mt-1 text-[10px] text-slate-500">
                {job.customer_approved ? `Approved ${localTime(job.customer_signed_at)}` : "Approval not recorded"}
              </p>
            </div>
          </section>

          <footer className="work-order-footer flex flex-col justify-between gap-3 border-t-2 border-slate-900 pt-4 sm:flex-row">
            <div className="min-w-0">
              <p className="text-xs font-bold">Thank you for choosing {biz.name || "our business"}.</p>
              {biz.terms && <p className="mt-1 whitespace-pre-line text-[10px] leading-4 text-slate-500">{biz.terms}</p>}
            </div>
            <p className="break-words text-[10px] text-slate-500 sm:text-right">
              {[biz.phone, biz.email, biz.website].filter(Boolean).join(" · ")}
            </p>
          </footer>
        </article>
        {editingExpense && <ExpenseDrawer expense={editingExpense} categories={expenseCategories} jobs={jobs} jobId={job.id} biz={biz} run={run} onClose={() => setEditingExpense(null)} />}
      </>
    );

  const shown = jobs.filter(
    (j) =>
      (filter === "All" || (j.status || "Created") === filter) &&
      (!staffFilter || String(j.technician_id) === staffFilter) &&
      (!dateFrom || String(j.scheduled_at || j.date).slice(0, 10) >= dateFrom) &&
      (!dateTo || String(j.scheduled_at || j.date).slice(0, 10) <= dateTo) &&
      `${orderNumber(j)} ${j.id} ${customerName(j.customer)} ${j.assigned_technician || ""}`
        .toLowerCase().includes(search.toLowerCase()),
  );
  const calendarDate = new Date(`${calendarMonth}-01T00:00:00`);
  const calendarYear = calendarDate.getFullYear();
  const calendarMonthIndex = calendarDate.getMonth();
  const calendarStart = new Date(calendarYear, calendarMonthIndex, 1).getDay();
  const calendarDays = new Date(calendarYear, calendarMonthIndex + 1, 0).getDate();
  const calendarOrders = shown.filter((job) => job.scheduled_at?.slice(0, 7) === calendarMonth);

  if (bulk)
    return (
      <BulkPrint title="Orders" count={Math.min(shown.length, 200)} run={run} onBack={() => setBulk(false)}>
        {shown.slice(0, 200).map((d) => <div key={d.id} className="sheet"><Jobs onGenerated={onGenerated} only={d.id} customers={customers} services={services} technicians={technicians} jobs={jobs} expenses={expenses} expenseCategories={expenseCategories} taxRate={taxRate} biz={biz} onBilled={onBilled} preset={{ n: 0, tab: "", cust: "" }} run={run} /></div>)}
      </BulkPrint>
    );

  return (
    <>
      <PageHead crumb="Work / Orders" title={creating ? "New order" : "Orders"}>
        {shown.length > 0 && <button className="ghost" onClick={() => setBulk(true)}>Print all ({shown.length})</button>}
        <button
          className={creating ? "ghost" : ""}
          onClick={() => setCreating(!creating)}
        >
          {creating
            ? "Cancel"
            : picked.length
              ? "Resume draft"
              : "New order"}
        </button>
      </PageHead>
      {creating ? (
        <NewJob key={cust} initial={cust} customers={customers} services={services} jobs={jobs} biz={biz} taxRate={taxRate} run={run}
          onDone={(jobId) => { setCreating(false); setCust(""); setOpenId(jobId); setCreatedJobId(jobId); onGenerated(jobId); }} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <input aria-label="Search orders" placeholder="Search number, customer or staff" className="w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select aria-label="Filter by status" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {["All", "Created", "Scheduled", "In Progress", "Completed", "Cancelled"].map((status) => <option key={status}>{status}</option>)}
            </select>
            <select aria-label="Filter by staff" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)}>
              <option value="">All staff</option>
              {technicians.map((person) => <option key={person.id} value={String(person.id)}>{person.name}</option>)}
            </select>
            <label className="text-xs text-(--muted)">From<input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label>
            <label className="text-xs text-(--muted)">To<input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label>
            <button type="button" className={calendarMode ? "" : "ghost"} onClick={() => setCalendarMode((current) => !current)}>{calendarMode ? "List view" : "Calendar"}</button>
          </div>
          {calendarMode ? (
            <div className="card">
              <div className="mb-3 flex items-center justify-between">
                <button type="button" className="ghost" onClick={() => {
                  const next = new Date(calendarYear, calendarMonthIndex - 1, 1);
                  setCalendarMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
                }}>Previous</button>
                <h3 className="font-semibold">{calendarDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3>
                <button type="button" className="ghost" onClick={() => {
                  const next = new Date(calendarYear, calendarMonthIndex + 1, 1);
                  setCalendarMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
                }}>Next</button>
              </div>
              <div className="grid grid-cols-7 border-l border-t border-(--line)">
                {["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day) => <div key={day} className="border-b border-r border-(--line) p-2 text-xs font-semibold text-(--muted)">{day}</div>)}
                {Array.from({ length: calendarStart }, (_, i) => <div key={`blank-${i}`} className="min-h-24 border-b border-r border-(--line) bg-(--canvas)" />)}
                {Array.from({ length: calendarDays }, (_, i) => {
                  const day = i + 1;
                  const key = `${calendarMonth}-${String(day).padStart(2, "0")}`;
                  const dayOrders = calendarOrders.filter((job) => job.scheduled_at?.slice(0, 10) === key);
                  return (
                    <div key={key} className="min-h-24 border-b border-r border-(--line) p-1.5">
                      <p className="text-xs text-(--muted)">{day}</p>
                      {dayOrders.map((job) => <button type="button" key={job.id} className="mt-1 block min-h-0 w-full truncate rounded bg-(--brand-soft) px-1 py-1 text-left text-[10px] text-(--brand)" onClick={() => setOpenId(job.id)}>{orderNumber(job)} · {customerName(job.customer)}</button>)}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
          <table className="w-full">
            <thead><tr><th>Order</th><th>Created</th><th>Customer</th><th>Staff</th><th>Status</th><th>Scheduled</th><th>Checklist</th><th /></tr></thead>
            <tbody>
              {pageOf(shown, page).map((j) => (
                <tr
                  key={j.id}
                  className="cursor-pointer"
                  onClick={() => setOpenId(j.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setOpenId(j.id);
                    }
                  }}
                  tabIndex={0}
                >
                  <td>{orderNumber(j)}</td>
                  <td>{j.date}</td>
                  <td>{customerName(j.customer)}</td>
                  <td>{j.assigned_technician || "—"}</td>
                  <td><Badge status={j.status || "Created"} /></td>
                  <td>{j.scheduled_at ? j.scheduled_at.replace("T", " ") : "—"}</td>
                  <td>{progress(JSON.parse(j.items))}</td>
                  <td>
                    <div className="flex justify-end gap-1" onClick={(event) => event.stopPropagation()}>
                      {j.status !== "In Progress" && j.status !== "Completed" && j.status !== "Cancelled" && (
                        <button
                          type="button"
                          className="ghost px-2"
                          title="Start order"
                          aria-label={`Start order ${j.id}`}
                          onClick={() => void setListedJobStatus(j, "In Progress")}
                        >
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 5l11 7-11 7z" /></svg>
                        </button>
                      )}
                      {j.status === "In Progress" && (
                        <button
                          type="button"
                          className="ghost px-2"
                          title="Complete order"
                          aria-label={`Complete order ${j.id}`}
                          onClick={() => void setListedJobStatus(j, "Completed")}
                        >
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 6L9 17l-5-5" /></svg>
                        </button>
                      )}
                      {j.status !== "Cancelled" && j.status !== "Completed" && (
                        <button
                          type="button"
                          className="ghost px-2 text-(--danger)"
                          title="Cancel order"
                          aria-label={`Cancel order ${j.id}`}
                          onClick={() => void setListedJobStatus(j, "Cancelled")}
                        >
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                        </button>
                      )}
                      <button onClick={() => setOpenId(j.id)}>Open</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
            <Pager total={shown.length} page={page} setPage={setPage} />
          {!shown.length && (
            <Empty>
              {jobs.length
                ? "No orders match this search."
                : "No orders yet. Choose New order to create an order with a starter checklist."}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
