import { pageOf, Pager } from "./ui";
import SharePdf from "./SharePdf";
import NewJob from "./NewJob";
import BulkPrint from "./BulkPrint";
import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { BackButton, Badge, customerFields, customerName, customerSnapshot, CustomerPicker, Empty, Filters, PageHead, useDirty } from "./ui";
import { invoke } from "@tauri-apps/api/core";

type Row = Record<string, any>;
type Props = {
  onGenerated: (jobId: number) => void;
  only?: number;
  customers: Row[];
  services: Row[];
  technicians: Row[];
  jobs: Row[];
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
    }, "New job created from the last one.");
  const markAll = () =>
    save(items.map((item) => ({
      ...item, tasksInitialized: true,
      tasks: (item.tasks as Row[]).map((task) =>
        taskState(task) === "Pending" ? { ...task, state: "Completed", done: true, completedAt: new Date().toISOString() } : task),
    })));
  const saveJobField = (field: string, value: unknown, done = "Job details saved.") =>
    run(() => q(`UPDATE jobs SET ${field}=? WHERE id=?`, [value, job!.id]), done);
  const setJobStatus = (next: string) => {
    const started = next === "In Progress" && !job!.actual_started_at ? new Date().toISOString() : job!.actual_started_at;
    const completed = next === "Completed" ? (job!.completed_at || new Date().toISOString()) : next === "In Progress" ? "" : job!.completed_at;
    return run(() => q("UPDATE jobs SET status=?,actual_started_at=?,completed_at=? WHERE id=?", [next, started, completed, job!.id]), "Job status updated.");
  };
  const setListedJobStatus = (listedJob: Row, next: "In Progress" | "Completed" | "Cancelled") =>
    run(() => q(
      "UPDATE jobs SET status=?,actual_started_at=CASE WHEN ?='In Progress' THEN COALESCE(NULLIF(actual_started_at,''),?) ELSE actual_started_at END,completed_at=CASE WHEN ?='Completed' THEN COALESCE(NULLIF(completed_at,''),?) ELSE completed_at END WHERE id=?",
      [next, next, new Date().toISOString(), next, new Date().toISOString(), listedJob.id],
    ), `Job ${listedJob.id} moved to ${next}.`);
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
  const jobCustomer = job ? customerFields(job.customer) : {};
  const technicianSignature = job?.technician_profile_signature || job?.technician_signature || "";
  const invoiceBalance = job ? Math.max(0, Number(job.invoice_total || 0) - Number(job.invoice_paid || 0)) : 0;
  const invoiceStatus = job?.invoice_voided_at ? "Voided" : invoiceBalance === 0 ? "Paid" : Number(job?.invoice_paid || 0) > 0 ? "Partially paid" : "Unpaid";
  const saveCustomerName = (value: string) => saveJobField("customer_signature_name", value);
  const setApproval = (approved: boolean) => {
    if (approved && (!job!.customer_signature || !job!.customer_signature_name.trim())) {
      return run(() => Promise.reject(new Error("Add the customer’s name and signature before recording approval.")));
    }
    return run(() => q("UPDATE jobs SET customer_approved=?,customer_signed_at=? WHERE id=?", [approved ? 1 : 0, approved ? (job!.customer_signed_at || new Date().toISOString()) : "", job!.id]), "Customer approval updated.");
  };
  const remindToRebook = () => run(async () => {
    const text = `Check in about repeat service for Job #${String(job!.id).padStart(4, "0")}`;
    const exists = await q("SELECT id FROM notes WHERE customer_id=? AND text=? AND done=0 AND due>=date('now','localtime') LIMIT 1", [job!.customer_id, text]);
    if (!exists.length) await q("INSERT INTO notes(customer_id,text,due) VALUES(?,?,date('now','localtime','+30 days'))", [job!.customer_id, text]);
  }, "30-day rebooking reminder added to Today.");

  if (job)
    return (
      <>
        {createdJobId === job.id && <section className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <div className="min-w-0 flex-1"><p className="font-semibold">Job #{String(job.id).padStart(4, "0")} created</p><p className="text-sm">{job.invoice_id ? `Invoice #${String(job.invoice_id).padStart(4, "0")} is ready.` : "Your job is ready."} Choose a next step or continue editing the work order.</p></div>
          {job.invoice_id && <button className="ghost" onClick={() => onBilled(job.invoice_id)}>Open invoice / payment</button>}
          <button className="ghost" onClick={() => { setCreatedJobId(null); setOpenId(null); }}>Close</button>
        </section>}
        <div className="no-print mb-4 flex gap-2">
          <BackButton onClick={() => setOpenId(null)} />
          <SharePdf kind="job" id={job.id} run={run} />
          <button onClick={() => run(() => invoke("print_page"))}>
            Print job sheet
          </button>
          {job.invoice_id && <button className="ghost" onClick={() => onBilled(job.invoice_id)}>{invoiceBalance > 0 ? `Record payment · ${formatMoney(invoiceBalance, biz.currency || "USD", biz.locale || "en-US")}` : `View ${invoiceStatus.toLowerCase()} invoice`}</button>}
          <button className="ghost" disabled={busy} onClick={repeat}>Repeat job</button>
          {tasksInJob.some((x) => taskState(x) === "Pending") && <button className="ghost" disabled={busy} onClick={markAll}>Mark all done</button>}
          {["Created", "Scheduled", "In Progress", "Completed", "Cancelled"].map((st) => <button key={st} disabled={busy} className={`pill ${(job.status || "Created") === st ? "" : "ghost"}`}
            onClick={() => once(() => q("UPDATE jobs SET status=?, completed_at=CASE WHEN ?='Completed' THEN ? ELSE completed_at END WHERE id=?", [st, st, new Date().toISOString(), job.id]), `Marked ${st}.`)}>{st === "Created" ? "New" : st === "Completed" ? "Done" : st}</button>)}
        </div>
        <article className="work-order card mx-auto w-full max-w-4xl bg-white text-slate-900">
          <header className="mb-6 flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row">
            <div className="flex min-w-0 items-start gap-4">
              {biz.logo_data && <img src={biz.logo_data} alt={`${biz.name || "Business"} logo`} className="max-h-16 max-w-24 shrink-0 object-contain" />}
              <div className="min-w-0"><h2 className="break-words text-xl font-bold">{biz.name || "Your business"}</h2>
                {[biz.address, biz.phone, biz.email, biz.website].filter(Boolean).length ? <div className="mt-1 space-y-0.5 break-words whitespace-pre-line text-sm text-slate-600">{biz.address && <p>{biz.address}</p>}{biz.phone && <p>{biz.phone}</p>}{biz.email && <p>{biz.email}</p>}{biz.website && <p>{biz.website}</p>}</div> : biz.contact && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{biz.contact}</p>}
              </div>
            </div>
            <div className="shrink-0 sm:text-right"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Service work order</p><h2 className="text-3xl font-bold tracking-tight">Job #{String(job.id).padStart(4, "0")}</h2><div className="mt-2 flex items-center gap-2 sm:justify-end"><Badge status={job.status || "Created"} /><select className="no-print" aria-label="Job status" value={job.status || "Created"} onChange={(e) => setJobStatus(e.target.value)}>{["Created", "Scheduled", "In Progress", "Completed", "Cancelled"].map((status) => <option key={status}>{status}</option>)}</select><span className="hidden print:inline">{job.status || "Created"}</span></div></div>
          </header>
          <div className="mb-6 grid gap-6 border-b border-slate-200 pb-5 sm:grid-cols-2">
            <section><h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Customer</h3>{jobCustomer.name && <p className="mt-2 font-semibold">{jobCustomer.name}</p>}{jobCustomer.company && <p>{jobCustomer.company}</p>}{jobCustomer.address && <p className="whitespace-pre-line">{jobCustomer.address}</p>}{jobCustomer.phone && <p>{jobCustomer.phone}</p>}{jobCustomer.email && <p className="break-words">{jobCustomer.email}</p>}{jobCustomer.details && <p>{jobCustomer.details}</p>}</section>
            <section><h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Job details</h3><dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm"><dt className="text-slate-500">Job number</dt><dd>#{String(job.id).padStart(4, "0")}</dd><dt className="text-slate-500">Created</dt><dd>{job.date}</dd><dt className="text-slate-500">Staff</dt><dd className="no-print"><select aria-label="Assigned staff" className="w-full" value={job.technician_id ? String(job.technician_id) : job.assigned_technician ? "legacy" : ""} onChange={(event) => { const tech = technicians.find((person) => String(person.id) === event.target.value); const id = tech?.id ?? null; const name = tech?.name ?? ""; void run(() => q("UPDATE jobs SET technician_id=?,assigned_technician=?,technician_signature=CASE WHEN technician_id IS ? THEN technician_signature ELSE '' END WHERE id=?", [id, name, id, job.id]), "Staff assignment saved."); }}><option value="">Unassigned</option>{!job.technician_id && job.assigned_technician && <option value="legacy">{job.assigned_technician} · not in team</option>}{technicians.map((person) => <option key={person.id} value={String(person.id)}>{person.name}</option>)}</select></dd><dd className="hidden print:block">{job.assigned_technician || "—"}</dd><dt className="no-print text-slate-500">Scheduled</dt><dd className="no-print"><input type="datetime-local" aria-label="Scheduled date and time" className="w-full" defaultValue={job.scheduled_at || ""} onBlur={(e) => e.target.value !== job.scheduled_at && saveJobField("scheduled_at", e.target.value)} /></dd>{job.scheduled_at && <><dt className="hidden text-slate-500 print:block">Scheduled</dt><dd className="hidden print:block">{job.scheduled_at.replace("T", " ")}</dd></>}{job.actual_started_at && <><dt className="text-slate-500">Started</dt><dd>{localTime(job.actual_started_at)}</dd></>}{job.completed_at && <><dt className="text-slate-500">Completed</dt><dd>{localTime(job.completed_at)}</dd></>}{job.invoice_id && <><dt className="text-slate-500">Invoice</dt><dd>#{String(job.invoice_id).padStart(4, "0")}</dd></>}</dl></section>
          </div>
          <section className="mb-6"><h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Work description</h3>
            {items.map((item, i) => <div key={item.key} className="break-inside-avoid border-b border-slate-100 py-3 last:border-0"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 flex-1"><h4 className="font-semibold">{item.name}</h4>{item.description && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{item.description}</p>}{item.materials && <p className="mt-1 whitespace-pre-line text-sm"><strong>Materials required:</strong> {item.materials}</p>}</div><p className="shrink-0 text-sm">Qty <strong>{item.qty}</strong>{job.invoice_id && <><br /><span className="text-slate-600">{formatMoney(item.price, biz.currency || "USD", biz.locale || "en-US")} / unit</span></>}</p></div>{!job.invoice_id && <div className="no-print mt-2 flex gap-2 text-sm"><label>Qty <input key={`q${item.qty}`} type="number" min="0" className="w-20" defaultValue={item.qty} onBlur={(e) => Number(e.target.value) >= 0 && Number(e.target.value) !== item.qty && setItem(i, { qty: Number(e.target.value) })} /></label><label>Unit price <input key={`p${item.price}`} type="number" min="0" step="0.01" className="w-28" defaultValue={item.price / 100} onBlur={(e) => { const price = Math.round(Number(e.target.value) * 100); if (e.target.value && price >= 0 && price !== item.price) setItem(i, { price }); }} /></label></div>}</div>)}
          </section>
          <section className="mb-6"><div className="mb-2 flex items-center justify-between gap-3"><h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Work execution checklist</h3><span className="text-sm font-medium">{completedTasks} / {tasksInJob.length} completed</span></div>
            {items.map((item, i) => <div key={`tasks-${item.key}`} className="mb-3 break-inside-avoid"><h4 className="mb-1 text-sm font-semibold">{item.name}</h4>{(item.tasks as Row[]).map((task) => { const state = taskState(task); return <div key={task.key} className={`flex items-start gap-3 border-b border-slate-100 py-2 ${state === "Completed" ? "text-emerald-800" : state === "Skipped" ? "text-slate-400" : "text-slate-800"}`}><span className="min-w-24 text-xs font-semibold uppercase">{state}</span><span className={`min-w-0 flex-1 ${state === "Skipped" ? "line-through" : ""}`}>{task.text}</span>{state === "Completed" && task.completedAt && <span className="text-xs text-slate-500">{localTime(task.completedAt)}</span>}<select className="no-print" aria-label={`Task state: ${task.text}`} value={state} onChange={(e) => { const next = e.target.value; const completedAt = next === "Completed" ? (task.completedAt || new Date().toISOString()) : ""; setItem(i, { tasks: item.tasks.map((t: Row) => t.key === task.key ? { ...t, state: next, done: next === "Completed", completedAt } : t) }); }}><option>Pending</option><option>Completed</option><option>Skipped</option></select><button type="button" className="no-print ghost" onClick={() => setItem(i, { tasks: item.tasks.filter((t: Row) => t.key !== task.key) })}>Remove</button></div>; })}<form className="no-print mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const text = String(new FormData(e.currentTarget).get("task")).trim(); e.currentTarget.reset(); if (text) setItem(i, { tasks: [...item.tasks, { key: id(), text, state: "Pending", done: false }] }); }}><input name="task" placeholder="Add a task" /><button>Add task</button></form></div>)}
          </section>
          <section className="no-print mb-4"><label className="block text-sm font-semibold">Work notes <span className="font-normal text-(--muted)">(optional)</span><textarea className="mt-1 block w-full" rows={3} placeholder="Briefly note the work completed or anything the office should know…" defaultValue={job.work_performed} onBlur={(e) => e.target.value !== (job.work_performed || "") && saveJobField("work_performed", e.target.value)} /></label></section>
          <details className="no-print mb-5 rounded border border-slate-200 p-3"><summary className="cursor-pointer font-medium">More details (optional)</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">{([["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).map(([field, label]) => <label key={field} className="text-sm">{label}<textarea className="mt-1 block w-full" rows={2} defaultValue={job[field]} onBlur={(e) => e.target.value !== (job[field] || "") && saveJobField(field, e.target.value)} /></label>)}</div></details>
          {([["work_performed", "Work notes"], ["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).some(([field]) => job[field]) && <section className="mb-6 hidden print:block"><h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Staff notes</h3>{([["work_performed", "Work notes"], ["observations", "Observations and findings"], ["materials_used", "Materials / parts used"], ["additional_work", "Additional work required"], ["recommendations", "Recommendations for customer"]] as const).map(([field, label]) => job[field] && <p key={field} className="mb-2 break-words whitespace-pre-line text-sm"><strong>{label}:</strong> {job[field]}</p>)}</section>}
          <details className="no-print mb-4 rounded border border-slate-200 p-3"><summary className="cursor-pointer font-medium">Add photos (optional)</summary><div className="mt-3 flex flex-wrap items-center gap-2"><select aria-label="Photo label" value={photoLabel} onChange={(e) => setPhotoLabel(e.target.value)}><option>Before</option><option>After</option></select><label className="ghost inline-flex cursor-pointer items-center px-3 font-semibold">{photoBusy ? "Adding…" : "Choose photos"}<input type="file" accept="image/png,image/jpeg" multiple className="hidden" disabled={photoBusy} onChange={(e) => { void uploadJobPhotos(e.currentTarget.files); e.currentTarget.value = ""; }} /></label><span className="text-xs text-(--muted)">PNG/JPEG, up to 3 MB each.</span></div></details>
          {photos.length > 0 && <section className="mb-6 break-inside-avoid"><h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Job photographs</h3><div className="grid grid-cols-2 gap-3">{photos.map((photo) => <figure key={photo.id} className="break-inside-avoid border border-slate-200 p-2"><img src={photo.image_data} alt={`${photo.label} job photo`} className="mx-auto max-h-56 w-full object-contain" /><figcaption className="mt-1 flex justify-between text-xs text-slate-600"><span>{photo.label}</span><span className="no-print">{new Date(photo.created_at).toLocaleDateString()}</span><button type="button" className="no-print ghost" onClick={async () => { const ok = await run(() => q("DELETE FROM job_photos WHERE id=?", [photo.id]), "Photo removed."); if (ok) setPhotos(photos.filter((p) => p.id !== photo.id)); }}>Remove</button></figcaption></figure>)}</div></section>}
          <section className="mb-6 border-t border-slate-200 pt-4"><h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Completion summary</h3><div className="grid gap-2 text-sm sm:grid-cols-2"><p>Job status: <strong>{job.status || "Created"}</strong></p><p>Checklist: <strong>{completedTasks} completed / {tasksInJob.length} total</strong></p><p>Completion time: <strong>{job.completed_at ? localTime(job.completed_at) : "Not completed"}</strong></p><p>Staff: <strong>{job.assigned_technician || "Unassigned"}</strong></p><p>Customer approval: <strong>{job.customer_approved ? `Approved by ${job.customer_signature_name} · ${localTime(job.customer_signed_at)}` : "Not recorded"}</strong></p><p>Related invoice: <strong>{job.invoice_id ? `#${String(job.invoice_id).padStart(4, "0")} · ${job.invoice_paid >= job.invoice_total ? "Paid" : job.invoice_paid > 0 ? "Partially paid" : "Unpaid"}` : "Not billed"}</strong></p></div>{job.status === "Completed" && job.customer_id && <button className="ghost no-print mt-3" onClick={remindToRebook}>Set a 30-day rebooking reminder</button>}</section>
          <details className="no-print mb-5 rounded border border-slate-200 p-3"><summary className="cursor-pointer font-medium">Signatures and customer approval (optional)</summary><div className="mt-3 grid gap-4 sm:grid-cols-3"><div>{biz.signature_data && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(job.show_owner_signature)} onChange={(e) => saveJobField("show_owner_signature", e.target.checked ? 1 : 0, "Signature preference saved.")} />Include business signature</label>}<p className="mt-2 text-xs text-slate-500">{biz.signature_data ? "Uses the signature saved in Business Details." : "No business signature uploaded."}</p></div><div><p className="text-sm font-semibold">Staff signature</p>{technicianSignature && <img src={technicianSignature} alt={`${job.assigned_technician || "Staff"} signature`} className="my-2 max-h-16 max-w-40 object-contain" />}<p className="mt-1 text-xs text-slate-500">{job.assigned_technician ? (technicianSignature ? "Saved with this staff member’s profile." : "No signature saved for this staff member.") : "Assign a staff member to use their saved signature."}</p></div><div><p className="text-sm font-semibold">Customer approval</p>{job.customer_signature && <img src={job.customer_signature} alt="Customer signature" className="my-2 max-h-16 max-w-40 object-contain" />}<label className="mt-2 block text-sm">Customer name<input className="mt-1 block w-full" defaultValue={job.customer_signature_name} onBlur={(e) => e.target.value !== job.customer_signature_name && saveCustomerName(e.target.value)} /></label><input className="mt-2" type="file" accept="image/png,image/jpeg" aria-label="Upload customer signature" onChange={(e) => { void uploadCustomerSignature(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} /><label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(job.customer_approved)} disabled={!job.customer_approved && job.status !== "Completed"} onChange={(e) => setApproval(e.target.checked)} />Customer approves completed work</label>{job.status !== "Completed" && !job.customer_approved && <p className="mt-1 text-xs text-slate-500">Mark the job completed before recording approval.</p>}</div></div></details>
          <section className="mb-6 grid gap-6 border-t border-slate-200 pt-4 sm:grid-cols-3">{biz.signature_data && job.show_owner_signature && <div className="text-center">{<img src={biz.signature_data} alt="Authorized business representative" className="mx-auto max-h-16 max-w-40 object-contain" />}<p className="mt-2 border-t border-slate-400 pt-1 text-xs text-slate-500">Authorized Business Representative</p><p className="text-sm">{biz.owner_name || biz.name}</p></div>}<div><p className="text-sm font-semibold">Staff signature</p>{technicianSignature && <img src={technicianSignature} alt={`${job.assigned_technician || "Staff"} signature`} className="my-2 max-h-16 max-w-40 object-contain" />}<p className="mt-8 border-t border-slate-400 pt-1 text-xs text-slate-500">{job.assigned_technician || "Staff"}</p></div><div><p className="text-sm font-semibold">Customer approval</p>{job.customer_signature && <img src={job.customer_signature} alt="Customer signature" className="my-2 max-h-16 max-w-40 object-contain" />}<p className="mt-8 border-t border-slate-400 pt-1 text-xs text-slate-500">{job.customer_signature_name || "Customer name / signature"}</p><p className="mt-1 text-xs text-slate-500">{job.customer_approved ? `Approved ${localTime(job.customer_signed_at)}` : "Approval not recorded"}</p></div></section>
          <footer className="grid gap-4 border-t border-slate-200 pt-4 text-sm sm:grid-cols-[1fr_auto]"><div><p className="font-medium">Thank you for choosing {biz.name || "our business"}.</p>{biz.terms && <p className="mt-1 whitespace-pre-line text-xs text-slate-500">{biz.terms}</p>}</div>{[biz.phone, biz.email, biz.website].some(Boolean) && <p className="text-xs text-slate-500">{[biz.phone, biz.email, biz.website].filter(Boolean).join(" · ")}</p>}</footer>
        </article>
      </>
    );

  const shown = jobs.filter(
    (j) =>
      (filter === "All" || (j.status || "Created") === filter) &&
        `${j.id} ${customerName(j.customer)}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );

  if (bulk)
    return (
      <BulkPrint title="Jobs" count={Math.min(shown.length, 200)} run={run} onBack={() => setBulk(false)}>
        {shown.slice(0, 200).map((d) => <div key={d.id} className="sheet"><Jobs onGenerated={onGenerated} only={d.id} customers={customers} services={services} technicians={technicians} jobs={jobs} taxRate={taxRate} biz={biz} onBilled={onBilled} preset={{ n: 0, tab: "", cust: "" }} run={run} /></div>)}
      </BulkPrint>
    );

  return (
    <>
      <PageHead crumb="Work / Jobs" title={creating ? "New job" : "Jobs"}>
        {shown.length > 0 && <button className="ghost" onClick={() => setBulk(true)}>Print all ({shown.length})</button>}
        <button
          className={creating ? "ghost" : ""}
          onClick={() => setCreating(!creating)}
        >
          {creating
            ? "Cancel"
            : picked.length
              ? "Resume draft"
              : "New job"}
        </button>
      </PageHead>
      {creating ? (
        <NewJob key={cust} initial={cust} customers={customers} services={services} jobs={jobs} biz={biz} taxRate={taxRate} run={run}
          onDone={(jobId) => { setCreating(false); setCust(""); setOpenId(jobId); setCreatedJobId(jobId); onGenerated(jobId); }} />
      ) : (
        <>
          <Filters
            search={search}
            onSearch={setSearch}
            options={["All", "Created", "Scheduled", "In Progress", "Completed", "Cancelled"]}
            value={filter}
            onChange={setFilter}
          />
          <table className="w-full">
            <thead><tr><th>Job</th><th>Created</th><th>Customer</th><th>Status</th><th>Scheduled</th><th>Checklist</th><th /></tr></thead>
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
                  <td>Job {j.id}</td>
                  <td>{j.date}</td>
                  <td>{customerName(j.customer)}</td>
                  <td><Badge status={j.status || "Created"} /></td>
                  <td>{j.scheduled_at ? j.scheduled_at.replace("T", " ") : "—"}</td>
                  <td>{progress(JSON.parse(j.items))}</td>
                  <td>
                    <div className="flex justify-end gap-1" onClick={(event) => event.stopPropagation()}>
                      {j.status !== "In Progress" && j.status !== "Completed" && j.status !== "Cancelled" && (
                        <button
                          type="button"
                          className="ghost px-2"
                          title="Start job"
                          aria-label={`Start job ${j.id}`}
                          onClick={() => void setListedJobStatus(j, "In Progress")}
                        >
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 5l11 7-11 7z" /></svg>
                        </button>
                      )}
                      {j.status === "In Progress" && (
                        <button
                          type="button"
                          className="ghost px-2"
                          title="Complete job"
                          aria-label={`Complete job ${j.id}`}
                          onClick={() => void setListedJobStatus(j, "Completed")}
                        >
                          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 6L9 17l-5-5" /></svg>
                        </button>
                      )}
                      {j.status !== "Cancelled" && j.status !== "Completed" && (
                        <button
                          type="button"
                          className="ghost px-2 text-(--danger)"
                          title="Cancel job"
                          aria-label={`Cancel job ${j.id}`}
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
            <Pager total={shown.length} page={page} setPage={setPage} />
          {!shown.length && (
            <Empty>
              {jobs.length
                ? "No jobs match this search."
                : "No jobs yet. Choose New job to create a work order with a starter checklist."}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
