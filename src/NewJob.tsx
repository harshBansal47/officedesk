import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseTasks, ServiceDrawer } from "./Services";
import { customerSnapshot, useDirty } from "./ui";

type Row = Record<string, any>;
type Props = { customers: Row[]; services: Row[]; jobs: Row[]; biz: Row; taxRate: number; initial: string; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; onDone: () => void };
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });
const id = () => crypto.randomUUID();

export default function NewJob({ customers, services, jobs, biz, taxRate, initial, run, onDone }: Props) {
  const [custId, setCustId] = useState(initial);
  const [c, setC] = useState({ phone: "", name: "", email: "", address: "" });
  const [lines, setLines] = useState<Row[]>([]);
  const [addons, setAddons] = useState<Row[]>([]);
  const [newService, setNewService] = useState(false);
  const [serviceSearch, setServiceSearch] = useState("");
  const [showAllServices, setShowAllServices] = useState(false);
  const [favorites] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("officedesk.favoriteServices") || "[]") as string[]; } catch { return []; } });
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("officedesk.recentServices") || "[]") as string[]; } catch { return []; } });
  const [pending, setPending] = useState<number | null>(null);
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  useDirty("newjob", lines.length > 0 || !!c.phone);
  useEffect(() => { q("SELECT * FROM service_addons").then(setAddons).catch(() => setAddons([])); }, [services]);

  const chosen = customers.find((x) => String(x.id) === custId);
  const digits = c.phone.replace(/\D/g, "");
  const matches = !chosen && c.phone.trim().length >= 3 ? customers.filter((x) =>
    (digits.length >= 3 && String(x.phone ?? "").replace(/\D/g, "").includes(digits)) || x.name.toLowerCase().includes(c.phone.trim().toLowerCase())).slice(0, 5) : [];
  const last = chosen && jobs.find((j) => Number(j.customer_id) === Number(chosen.id) && (j.status || "Created") !== "Cancelled");

  const rememberService = (serviceId: number) => {
    const next = [String(serviceId), ...recent.filter((value) => value !== String(serviceId))].slice(0, 8);
    setRecent(next);
    localStorage.setItem("officedesk.recentServices", JSON.stringify(next));
  };
  const add = (s: Row) => {
    rememberService(s.id);
    setLines((old) => [...old, { key: id(), name: s.name, price: s.price, unit: s.unit, qty: 1, tasks: parseTasks(s.checklist),
      addons: addons.filter((a) => a.service_id === s.id).map((a) => ({ name: a.name, price: a.price, on: false })) }]);
  };
  // A service created from this screen is added once its details and add-ons have loaded.
  useEffect(() => {
    const s = services.find((x) => x.id === pending);
    if (s) q("SELECT * FROM service_addons").then((rows) => { setAddons(rows); setPending(null); rememberService(s.id);
      setLines((old) => [...old, { key: id(), name: s.name, price: s.price, unit: s.unit, qty: 1, tasks: parseTasks(s.checklist), addons: rows.filter((a) => a.service_id === s.id).map((a) => ({ name: a.name, price: a.price, on: false })) }]); });
  }, [pending, services]);
  const edit = (i: number, change: Row) => setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));
  const sameAsLast = () => {
    const previous = JSON.parse(last!.items) as Row[];
    setLines(previous.map((line) => ({
      key: id(), name: line.name, price: line.price, unit: line.unit || "", qty: Number(line.qty) || 1,
      addons: [], tasks: ((line.tasks ?? []) as Row[]).map((task) => ({ text: String(task.text ?? ""), on: true })),
    })));
  };

  const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price) + l.addons.reduce((n: number, a: Row) => n + (a.on ? a.price : 0), 0), 0);
  const total = sub + Math.round((sub * (taxRate || 0)) / 100);
  const filteredServices = services.filter((service) => `${service.name} ${service.description || ""}`.toLowerCase().includes(serviceSearch.trim().toLowerCase()))
    .sort((a, b) => (Number(favorites.includes(String(b.id))) - Number(favorites.includes(String(a.id)))) || (Number(recent.includes(String(b.id))) - Number(recent.includes(String(a.id)))) || a.name.localeCompare(b.name));
  const visibleServices = showAllServices || serviceSearch.trim() ? filteredServices : filteredServices.slice(0, 8);
  const money = (v: number) => {
    try { return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v / 100); }
    catch { return (v / 100).toFixed(2); }
  };

  const generate = async () => {
    setBusy(true);
    const ok = await run(async () => {
      let customer: Row | undefined = chosen;
      if (!customer) {
        if (!c.name.trim()) throw new Error("Choose a customer, or enter the new customer’s name.");
        const phone = digits.length >= 3 ? c.phone.trim() : "";
        customer = (await q("INSERT INTO customers(name,phone,email,address) VALUES(?,?,?,?) RETURNING *", [c.name.trim(), phone, c.email.trim(), c.address.trim()]))[0];
        setCustId(String(customer!.id));
      }
      const items = lines.flatMap((l) => [
        { key: id(), name: l.name, price: l.price, unit: l.unit, qty: l.qty, tasksInitialized: true,
          tasks: (l.tasks as Row[]).filter((t) => t.on && t.text.trim()).map((t) => ({ key: id(), text: t.text.trim(), state: "Pending", done: false })) },
        ...(l.addons as Row[]).filter((a) => a.on).map((a) => ({ key: id(), name: `${l.name}: ${a.name}`, price: a.price, qty: 1, tasksInitialized: true, tasks: [] })),
      ]);
      await q("INSERT INTO jobs(customer_id,customer,items,status,scheduled_at) VALUES(?,?,?,?,?)", [customer!.id, customerSnapshot(customer!), JSON.stringify(items), when ? "Scheduled" : "Created", when]);
    }, "Job created.");
    setBusy(false);
    if (ok) onDone();
  };

  return (
    <div className="split mx-auto max-w-5xl">
      <div>
      <section className="card mb-3">
        <h3 className="mb-2 font-semibold">1. Customer</h3>
        {chosen ? <div className="flex items-center gap-3"><p className="flex-1 whitespace-pre-line">{customerSnapshot(chosen)}</p><button className="ghost" onClick={() => setCustId("")}>Change</button></div> : <>
          <input autoFocus aria-label="Mobile number or name" placeholder="Mobile number (or name)" className="w-full" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} />
          {matches.map((x) => <button key={x.id} className="row" onClick={() => setCustId(String(x.id))}>{x.name}<small>{x.phone}</small></button>)}
          {c.phone.trim().length >= 3 && <div className="mt-2 flex flex-wrap gap-2">
            {(["name", "email", "address"] as const).map((k) => <input key={k} aria-label={`New customer ${k}`} placeholder={`New customer ${k}`} className="flex-1" value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} />)}
          </div>}
        </>}
        {last && <button className="ghost mt-3 w-full justify-center" onClick={sameAsLast}>
          <span className="font-semibold">Repeat last job</span><span className="ml-2 text-xs font-normal text-(--muted)">Job #{String(last.id).padStart(4, "0")} · {last.date}</span>
        </button>}
      </section>
      <section className="card mb-3">
        <h3 className="mb-2 font-semibold">2. Services</h3>
        {services.length > 5 && <input aria-label="Search services" className="mb-2 w-full" placeholder="Find a service…" value={serviceSearch} onChange={(e) => setServiceSearch(e.target.value)} />}
        <div className="flex flex-wrap gap-2">
          {visibleServices.map((s) => <button key={s.id} className="ghost" onClick={() => add(s)}>{favorites.includes(String(s.id)) ? "★ " : recent.includes(String(s.id)) ? "Recent · " : "+ "}{s.name}</button>)}
          {!visibleServices.length && <p className="text-sm text-(--muted)">No matching services.</p>}
          {!serviceSearch.trim() && filteredServices.length > 8 && <button className="ghost" onClick={() => setShowAllServices((current) => !current)}>{showAllServices ? "Show less" : `Show all ${filteredServices.length}`}</button>}
          <button onClick={() => setNewService(true)}>New service</button>
        </div>
        {lines.map((l, i) => <div key={l.key} className="mt-3 border-t border-(--line) pt-3">
          <div className="flex items-center gap-2"><strong className="flex-1">{l.name}</strong>
            {l.unit && <label>Number of {l.unit} <input type="number" min="0" step="any" className="w-24" value={l.qty || ""} onChange={(e) => edit(i, { qty: Math.max(0, Number(e.target.value)) })} /></label>}
            <span>{money(Math.round(l.qty * l.price))}</span>
            <button className="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></div>
          {(l.tasks as Row[]).map((t, n) => <label key={n} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={t.on} onChange={() => edit(i, { tasks: l.tasks.map((x: Row, j: number) => (j === n ? { ...x, on: !x.on } : x)) })} />{t.text}</label>)}
          <input aria-label="Add a task" className="mt-1" placeholder="Add a task, press Enter" onKeyDown={(e) => {
            const text = e.currentTarget.value.trim();
            if (e.key === "Enter" && text) { edit(i, { tasks: [...l.tasks, { text, on: true }] }); e.currentTarget.value = ""; }
          }} />
          {l.addons.map((a: Row, n: number) => <label key={a.name + n} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={a.on} onChange={() => edit(i, { addons: l.addons.map((x: Row, j: number) => (j === n ? { ...x, on: !x.on } : x)) })} />Add-on: {a.name} (+{money(a.price)})</label>)}
        </div>)}
      </section>
      </div>
      <aside className="card summary flex flex-col gap-3">
        <h3 className="font-semibold">Summary</h3>
        {lines.map((l) => <p key={l.key} className="flex justify-between gap-2"><span>{l.name}{l.unit ? ` × ${l.qty}` : ""}</span><span>{money(Math.round(l.qty * l.price) + l.addons.reduce((t: number, a: Row) => t + (a.on ? a.price : 0), 0))}</span></p>)}
        {!lines.length && <p className="text-(--muted)">Tap a service to start.</p>}
        <label>When (optional) <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <strong className="border-t border-(--line) pt-2 text-xl">Total {money(total)}</strong>
        <button className="cta big" disabled={busy || !lines.length || (!chosen && !c.name.trim())} onClick={generate}>Generate job</button>
      </aside>
      {newService && <ServiceDrawer service={{}} run={run} onClose={(saved) => { setNewService(false); if (saved) setPending(saved); }} />}
    </div>
  );
}
