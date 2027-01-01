import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseTasks, ServiceDrawer } from "./Services";
import { customerSnapshot, useDirty } from "./ui";

type Row = Record<string, any>;
type Props = { customers: Row[]; services: Row[]; jobs: Row[]; biz: Row; taxRate: number; initial: string; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; onDone: (jobId: number) => void };
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });
const id = () => crypto.randomUUID();

export default function NewJob({ customers, services, jobs, biz, taxRate, initial, run, onDone }: Props) {
  const draftKey = "officedesk.newOrderDraft";
  const savedDraft = (() => {
    try { return JSON.parse(localStorage.getItem(draftKey) || "null") as Row | null; }
    catch { return null; }
  })();
  const [custId, setCustId] = useState(initial || savedDraft?.custId || "");
  const [c, setC] = useState(savedDraft?.customer || { phone: "", name: "", email: "", address: "" });
  const [customerFocused, setCustomerFocused] = useState(false);
  const [lines, setLines] = useState<Row[]>(savedDraft?.lines || []);
  const [addons, setAddons] = useState<Row[]>([]);
  const [newService, setNewService] = useState(false);
  const [serviceSearch, setServiceSearch] = useState("");
  const [servicePickerOpen, setServicePickerOpen] = useState(false);
  const [showAllServices, setShowAllServices] = useState(false);
  const [favorites] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("officedesk.favoriteServices") || "[]") as string[]; } catch { return []; } });
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("officedesk.recentServices") || "[]") as string[]; } catch { return []; } });
  const [pending, setPending] = useState<number | null>(null);
  const [when, setWhen] = useState(savedDraft?.when || "");
  const [busy, setBusy] = useState(false);
  useDirty("newjob", lines.length > 0 || !!c.phone);
  useEffect(() => {
    let current = true;
    q("SELECT * FROM service_addons").then((rows) => { if (current) setAddons(rows); }).catch(() => { if (current) setAddons([]); });
    return () => { current = false; };
  }, [services]);
  useEffect(() => {
    if (lines.length || c.phone || c.name || c.email || c.address || custId || when) {
      localStorage.setItem(draftKey, JSON.stringify({ custId, customer: c, lines, when }));
    } else {
      localStorage.removeItem(draftKey);
    }
  }, [custId, c, lines, when]);
  useEffect(() => {
    setLines((current) => current.map((line) => {
      const service = services.find((candidate) => String(candidate.id) === String(line.serviceId));
      if (!service) return line;
      const currentTasks = (Array.isArray(line.tasks) ? line.tasks : []) as Row[];
      const refreshedTasks = parseTasks(service.checklist).map((task) => {
        const previous = currentTasks.find((entry) => String(entry.text).trim() === task.text.trim());
        return { text: task.text, on: previous ? Boolean(previous.on) : task.on };
      });
      const existingAddons = (Array.isArray(line.addons) ? line.addons : []) as Row[];
      const refreshedAddons: Row[] = addons.filter((addon) => String(addon.service_id) === String(service.id)).map((addon) => {
        const previous = existingAddons.find((entry) => !entry.custom && entry.name === addon.name);
        return { name: addon.name, price: previous?.priceOverridden ? previous.price : addon.price,
          catalogPrice: addon.price, priceOverridden: Boolean(previous?.priceOverridden), qty: Number(previous?.qty) || 1, on: Boolean(previous?.on) };
      });
      refreshedAddons.push(...existingAddons.filter((entry) => entry.custom));
      return { ...line, name: service.name, unit: service.unit || "", price: line.priceOverridden ? line.price : service.price,
        tasks: line.tasksEdited ? currentTasks : refreshedTasks, addons: refreshedAddons };
    }));
  }, [services, addons]);

  const chosen = customers.find((x) => String(x.id) === custId);
  const digits = c.phone.replace(/\D/g, "");
  const query = c.phone.trim().toLowerCase();
  const matches = !chosen && query.length >= 2 ? customers.filter((x) =>
    (digits.length >= 3 && String(x.phone ?? "").replace(/\D/g, "").includes(digits)) || `${x.name} ${x.company || ""} ${x.email || ""}`.toLowerCase().includes(query)).slice(0, 6) : [];
  const recentCustomers = [...customers].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 6);
  const customerOptions = query.length >= 2 ? matches : recentCustomers;
  const last = chosen && jobs.find((j) => Number(j.customer_id) === Number(chosen.id) && (j.status || "Created") !== "Cancelled");

  const rememberService = (serviceId: number) => {
    const next = [String(serviceId), ...recent.filter((value) => value !== String(serviceId))].slice(0, 8);
    setRecent(next);
    localStorage.setItem("officedesk.recentServices", JSON.stringify(next));
  };
  const add = (s: Row) => {
    if (lines.some((line) => String(line.serviceId) === String(s.id))) {
      setServicePickerOpen(false);
      return;
    }
    rememberService(s.id);
    setLines((old) => [...old, { key: id(), serviceId: s.id, priceOverridden: false, tasksEdited: false, name: s.name, price: s.price, unit: s.unit, qty: 1, tasks: parseTasks(s.checklist),
      addons: addons.filter((a) => String(a.service_id) === String(s.id)).map((a) => ({ name: a.name, price: a.price, catalogPrice: a.price, priceOverridden: false, qty: 1, on: false })) }]);
    setServicePickerOpen(false);
  };
  // A service created from this screen is added once its details and add-ons have loaded.
  useEffect(() => {
    const s = services.find((x) => x.id === pending);
    if (s) q("SELECT * FROM service_addons").then((rows) => { setAddons(rows); setPending(null); rememberService(s.id);
      setLines((old) => [...old, { key: id(), serviceId: s.id, priceOverridden: false, tasksEdited: false, name: s.name, price: s.price, unit: s.unit, qty: 1, tasks: parseTasks(s.checklist), addons: rows.filter((a) => String(a.service_id) === String(s.id)).map((a) => ({ name: a.name, price: a.price, catalogPrice: a.price, priceOverridden: false, qty: 1, on: false })) }]); setServicePickerOpen(false); });
  }, [pending, services]);
  const edit = (i: number, change: Row) => setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));
  // Reuses last time's work at today's prices. Anything no longer in the catalogue keeps its old price.
  const sameAsLast = () => {
    const previous = JSON.parse(last!.items) as Row[];
    const next: Row[] = [];
    for (const line of previous) {
      const parent = !line.serviceId && next.find((p) => String(line.name).startsWith(`${p.name}: `));
      if (parent) {
        const name = String(line.name).slice(parent.name.length + 2);
        const qty = Number(line.qty) || 1;
        const listed = parent.addons.find((a: Row) => a.name === name);
        if (listed) Object.assign(listed, { on: true, qty });
        else parent.addons.push({ name, custom: true, price: line.price, catalogPrice: line.price, priceOverridden: true, qty, on: true });
        continue;
      }
      const service = services.find((s) => String(s.id) === String(line.serviceId));
      next.push({
        key: id(), serviceId: line.serviceId, priceOverridden: !service, tasksEdited: true,
        name: service?.name ?? line.name, price: service ? service.price : line.price, lastPrice: line.price,
        unit: (service ? service.unit : line.unit) || "", qty: Number(line.qty) || 1,
        addons: addons.filter((a) => service && String(a.service_id) === String(service.id)).map((a) => ({ name: a.name, price: a.price, catalogPrice: a.price, priceOverridden: false, qty: 1, on: false })),
        tasks: ((line.tasks ?? []) as Row[]).map((task) => ({ text: String(task.text ?? ""), on: true })),
      });
    }
    setLines(next);
  };

  const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price) + l.addons.reduce((n: number, a: Row) => n + (a.on ? a.price * (Number(a.qty) || 1) : 0), 0), 0);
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
    let createdId = 0;
    const ok = await run(async () => {
      let customer: Row | undefined = chosen;
      if (!customer) {
        if (!c.name.trim()) throw new Error("Choose a customer, or enter the new customer’s name.");
        const phone = digits.length >= 3 ? c.phone.trim() : "";
        if (phone && digits.length !== 10) throw new Error("Phone number must contain exactly 10 digits.");
        const normalizedPhone = phone.replace(/\D/g, "");
        const email = c.email.trim().toLowerCase();
        const duplicate = customers.find((existing) =>
          (normalizedPhone.length >= 7 && String(existing.phone ?? "").replace(/\D/g, "") === normalizedPhone) ||
          (email && String(existing.email ?? "").trim().toLowerCase() === email));
        if (duplicate) {
          customer = duplicate;
          setCustId(String(duplicate.id));
        } else {
          customer = (await q("INSERT INTO customers(name,phone,email,address) VALUES(?,?,?,?) RETURNING *", [c.name.trim(), phone, email, c.address.trim()]))[0];
          setCustId(String(customer!.id));
        }
      }
      const items = lines.flatMap((l) => [
        { key: id(), serviceId: l.serviceId, name: l.name, price: l.price, unit: l.unit, qty: l.qty, tasksInitialized: true,
          tasks: (l.tasks as Row[]).filter((t) => t.on && t.text.trim()).map((t) => ({ key: id(), text: t.text.trim(), state: "Pending", done: false })) },
        ...(l.addons as Row[]).filter((a) => a.on && String(a.name).trim()).map((a) => ({ key: id(), name: `${l.name}: ${a.name}`, price: a.price, qty: Number(a.qty) || 1, tasksInitialized: true, tasks: [] })),
      ]);
      const [created] = await q("INSERT INTO jobs(customer_id,customer,items,status,scheduled_at) VALUES(?,?,?,?,?) RETURNING id", [customer!.id, customerSnapshot(customer!), JSON.stringify(items), when ? "Scheduled" : "Created", when]);
      createdId = Number(created.id);
    }, "Order created.");
    setBusy(false);
    if (ok && createdId) {
      localStorage.removeItem(draftKey);
      onDone(createdId);
    }
  };

  return (
    <div className="split mx-auto max-w-5xl">
      <div>
      <section className="card mb-3">
        <h3 className="mb-2 font-semibold">1. Customer</h3>
        {chosen ? <div className="flex items-center gap-3"><p className="flex-1 whitespace-pre-line">{customerSnapshot(chosen)}</p><button className="ghost" onClick={() => { setCustId(""); setCustomerFocused(true); }}>Change</button></div> : <>
          <input autoFocus aria-label="Phone, customer, company or email" placeholder="Phone, customer, company or email" className="w-full" value={c.phone} onFocus={() => setCustomerFocused(true)} onChange={(e) => setC({ ...c, phone: e.target.value })} onBlur={() => setTimeout(() => setCustomerFocused(false), 120)} />
          {customerFocused && customerOptions.length > 0 && <div className="mt-1 rounded border border-(--line) p-1">
            <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-(--muted)">{query.length >= 2 ? "Matching customers" : "Recently added"}</p>
            {customerOptions.map((x) => <button key={x.id} type="button" className="row" onMouseDown={(event) => event.preventDefault()} onClick={() => { setCustId(String(x.id)); setCustomerFocused(false); }}>{x.name}<small>{[x.company, x.phone, x.email].filter(Boolean).join(" · ")}</small></button>)}
          </div>}
          {!chosen && query.length >= 2 && customerFocused && !matches.length && <p className="mt-1 text-xs text-(--muted)">No match yet. Add the customer details below to create a new customer.</p>}
          {c.phone.trim().length >= 3 && <div className="mt-2 flex flex-wrap gap-2">
            {(["name", "email", "address"] as const).map((k) => <input key={k} aria-label={`New customer ${k}`} placeholder={`New customer ${k}`} className="flex-1" maxLength={k === "name" ? 150 : k === "email" ? 254 : 500} value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} />)}
          </div>}
        </>}
        {last && <button className="ghost mt-3 w-full justify-center" onClick={sameAsLast}>
          <span className="font-semibold">Repeat last order</span><span className="ml-2 text-xs font-normal text-(--muted)">Order #{String(last.id).padStart(4, "0")} · {last.date}</span>
        </button>}
      </section>
      <section className="card mb-3">
        <h3 className="mb-2 font-semibold">2. Services</h3>
        {(!lines.length || servicePickerOpen) ? <>
          {lines.length > 0 && <p className="mb-2 text-sm text-(--muted)">Choose another service. Services already in this order are marked Added; change their quantity below instead of adding duplicate rows.</p>}
          {services.length > 5 && <input aria-label="Search services" className="mb-2 w-full" placeholder="Find a service…" value={serviceSearch} onChange={(e) => setServiceSearch(e.target.value)} />}
          <div className="flex flex-wrap gap-2">
            {visibleServices.map((s) => {
              const alreadyAdded = lines.some((line) => String(line.serviceId) === String(s.id));
              return <button key={s.id} className="ghost" disabled={alreadyAdded} onClick={() => add(s)}>{alreadyAdded ? "✓ Added · " : favorites.includes(String(s.id)) ? "★ " : recent.includes(String(s.id)) ? "Recent · " : "+ "}{s.name} · {money(s.price)}{s.unit ? ` / ${s.unit}` : " fixed"}</button>;
            })}
            {!visibleServices.length && <p className="text-sm text-(--muted)">No matching services.</p>}
            {!serviceSearch.trim() && filteredServices.length > 8 && <button className="ghost" onClick={() => setShowAllServices((current) => !current)}>{showAllServices ? "Show less" : `Show all ${filteredServices.length}`}</button>}
            <button onClick={() => setNewService(true)}>New service</button>
            {lines.length > 0 && <button className="ghost" onClick={() => setServicePickerOpen(false)}>Done choosing</button>}
          </div>
        </> : <button className="ghost" onClick={() => setServicePickerOpen(true)}>+ Add another service</button>}
        {lines.map((l, i) => <div key={l.key} className="mt-3 border-t border-(--line) pt-3">
          <div className="flex items-center gap-2"><strong className="flex-1">{l.name}</strong>
            <label>{l.unit ? `Number of ${l.unit}` : "Qty"} <input aria-label={`Quantity for ${l.name}`} type="number" min="0" step={l.unit ? "any" : "1"} className="w-20" value={l.qty || ""} onChange={(e) => edit(i, { qty: Math.max(0, Number(e.target.value)) })} /></label>
            <span>{money(Math.round(l.qty * l.price))}</span>
            <button className="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></div>
          <label className="mt-2 flex items-center gap-2 text-sm text-(--muted)">{l.unit ? `Price per ${l.unit}` : "Price per service"}
            <input key={`price-${l.price}`} aria-label={`${l.unit ? `Price per ${l.unit}` : "Price per service"} for ${l.name}`} type="number" min="0" step="0.01" className="w-28 text-(--ink)" defaultValue={(l.price / 100).toFixed(2)} onBlur={(event) => {
              const amount = Number(event.currentTarget.value);
              if (Number.isFinite(amount) && amount >= 0) {
                const nextPrice = Math.round(amount * 100);
                const catalogPrice = Number(services.find((service) => String(service.id) === String(l.serviceId))?.price ?? l.price);
                edit(i, { price: nextPrice, priceOverridden: nextPrice !== catalogPrice });
              }
              else event.currentTarget.value = (l.price / 100).toFixed(2);
            }} />
            <span className="text-xs">{l.unit ? "per unit" : "for this order"}</span>
          </label>
          <details className="mt-2 rounded border border-(--line) px-2 py-1.5">
            <summary className="cursor-pointer text-sm font-medium">Checklist · {(l.tasks as Row[]).filter((task) => task.on).length} selected <span className="font-normal text-(--muted)">(optional edits)</span></summary>
            <div className="mt-2 border-t border-(--line) pt-2">
              {(l.tasks as Row[]).map((t, n) => <label key={n} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={t.on} onChange={() => edit(i, { tasksEdited: true, tasks: l.tasks.map((x: Row, j: number) => (j === n ? { ...x, on: !x.on } : x)) })} />{t.text}</label>)}
              <input aria-label={`Add a task for ${l.name}`} className="mt-2 w-full" placeholder="Add a special task if needed, then press Enter" onKeyDown={(e) => {
                const text = e.currentTarget.value.trim();
                if (e.key === "Enter" && text) { e.preventDefault(); edit(i, { tasksEdited: true, tasks: [...l.tasks, { text, on: true }] }); e.currentTarget.value = ""; }
              }} />
            </div>
          </details>
          {l.addons.map((a: Row, n: number) => <div key={n} className="mt-2 rounded border border-(--line) p-2">
            {a.custom ? <label className="block text-sm">One-off charge<input aria-label={`One-off charge name for ${l.name}`} className="mt-1 w-full" value={a.name} onChange={(event) => edit(i, { addons: l.addons.map((x: Row, j: number) => j === n ? { ...x, name: event.target.value } : x) })} /></label>
              : <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={a.on} onChange={() => edit(i, { addons: l.addons.map((x: Row, j: number) => j === n ? { ...x, on: !x.on } : x) })} />Add-on: {a.name} · {money(a.price)} each</label>}
            {a.on && <div className="mt-2 flex flex-wrap items-center gap-2 pl-5">
              <label className="text-xs text-(--muted)">Qty<input aria-label={`Quantity of ${a.name}`} type="number" min="1" step="1" className="ml-1 w-16" value={a.qty || 1} onChange={(event) => edit(i, { addons: l.addons.map((x: Row, j: number) => j === n ? { ...x, qty: Math.max(1, Math.floor(Number(event.target.value) || 1)) } : x) })} /></label>
              <label className="text-xs text-(--muted)">Price each<input key={`addon-price-${a.price}`} aria-label={`Price per ${a.name}`} type="number" min="0" step="0.01" className="ml-1 w-24" defaultValue={(Number(a.price) / 100).toFixed(2)} onBlur={(event) => {
                const amount = Number(event.currentTarget.value);
                if (Number.isFinite(amount) && amount >= 0) {
                  const nextPrice = Math.round(amount * 100);
                  const catalogPrice = Number(a.catalogPrice ?? a.price);
                  edit(i, { addons: l.addons.map((x: Row, j: number) => j === n ? { ...x, price: nextPrice, priceOverridden: nextPrice !== catalogPrice } : x) });
                } else event.currentTarget.value = (Number(a.price) / 100).toFixed(2);
              }} /></label>
              {a.custom && <button type="button" className="ghost" onClick={() => edit(i, { addons: l.addons.filter((_: Row, j: number) => j !== n) })}>Remove</button>}
            </div>}
          </div>)}
          <button type="button" className="ghost mt-2" onClick={() => edit(i, { addons: [...l.addons, { name: "Additional charge", custom: true, price: 0, catalogPrice: 0, priceOverridden: true, qty: 1, on: true }] })}>+ Add one-off charge</button>
        </div>)}
      </section>
      </div>
      <aside className="card summary flex flex-col gap-3">
        <h3 className="font-semibold">Review order</h3>
        {lines.map((l) => <p key={l.key} className="flex justify-between gap-2"><span>{l.name} × {l.qty}</span><span>{money(Math.round(l.qty * l.price) + l.addons.reduce((t: number, a: Row) => t + (a.on ? a.price * (Number(a.qty) || 1) : 0), 0))}</span></p>)}
        {!lines.length && <p className="text-(--muted)">Choose a service to start.</p>}
        {lines.map((l, i) => l.lastPrice !== undefined && l.lastPrice !== l.price && <p key={`last-${l.key}`} className="rounded bg-amber-50 p-2 text-xs">
          {l.name}: now {money(l.price)}, last time {money(l.lastPrice)}. <button type="button" className="ghost" onClick={() => edit(i, { price: l.lastPrice, priceOverridden: true })}>Use last price</button>
        </p>)}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-(--line) pt-3 text-sm">
          <dt className="text-(--muted)">Customer</dt><dd className="text-right font-medium">{chosen?.name || c.name.trim() || (c.phone.trim() ? "New customer" : "Choose customer")}</dd>
          <dt className="text-(--muted)">Services</dt><dd className="text-right">{lines.length}</dd>
          <dt className="text-(--muted)">Checklist</dt><dd className="text-right">{lines.reduce((count, line) => count + line.tasks.filter((task: Row) => task.on && task.text.trim()).length, 0)} tasks</dd>
          <dt className="text-(--muted)">Schedule</dt><dd className="text-right">{when ? when.replace("T", " ") : "Not scheduled"}</dd>
        </dl>
        <label>When (optional) <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <div className="border-t border-(--line) pt-2 text-sm"><p className="flex justify-between"><span>Subtotal</span><span>{money(sub)}</span></p>{taxRate > 0 && <p className="mt-1 flex justify-between text-(--muted)"><span>{biz.tax_name || "Tax"} ({taxRate}%)</span><span>{money(total - sub)}</span></p>}</div>
        <p className="text-xs text-(--muted)">Generate an invoice from the order details when needed.</p>
        <div className="summary-actions">
        <strong className="text-xl">Total {money(total)}</strong>
        <button className="cta big" disabled={busy || !lines.length || lines.some((l) => !(l.qty > 0)) || (!chosen && !c.name.trim())} onClick={generate}>{busy ? "Creating…" : "Create order"}</button>
        </div>
      </aside>
      {newService && <ServiceDrawer service={{}} run={run} onClose={(saved) => { setNewService(false); if (saved) setPending(saved); }} />}
    </div>
  );
}
