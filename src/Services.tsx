import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { Drawer, Empty, PageHead } from "./ui";

type Row = Record<string, any>;
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });
export const PRICING: Record<string, string> = { fixed: "Fixed price", item: "Price per item", area: "Price per area" };
export const parseTasks = (checklist: unknown) =>
  String(checklist ?? "").split("\n").filter(Boolean).map((t) => ({ text: t.replace(/^\?/, ""), on: !t.startsWith("?") }));

export function ServiceDrawer({ service, run, onClose }: { service: Row; run: Run; onClose: (savedId?: number) => void }) {
  const [f, setF] = useState({
    name: service.name ?? "", description: service.description ?? "", materials: service.materials ?? "",
    price: service.id ? (service.price / 100).toFixed(2) : "", pricing: service.pricing ?? "fixed", unit: service.unit ?? "",
    tasks: parseTasks(service.checklist), addons: [] as { name: string; price: string }[],
  });
  const [dirty, setDirty] = useState(false);
  const change = (c: Partial<typeof f>) => { setDirty(true); setF((old) => ({ ...old, ...c })); };
  useEffect(() => {
    if (service.id) q("SELECT name,price FROM service_addons WHERE service_id=?", [service.id])
      .then((rows) => setF((old) => ({ ...old, addons: rows.map((r) => ({ name: r.name, price: (r.price / 100).toFixed(2) })) })));
  }, []);
  const save = async () => {
    let id = service.id as number | undefined;
    const ok = await run(async () => {
      if (!f.name.trim()) throw new Error("Enter a service name.");
      const values = [f.name.trim(), f.description, f.materials, Math.round(Number(f.price) * 100), f.pricing,
        f.pricing === "fixed" ? "" : f.unit.trim() || (f.pricing === "area" ? "sq ft" : "item"),
        f.tasks.filter((t) => t.text.trim()).map((t) => (t.on ? "" : "?") + t.text.trim()).join("\n")];
      if (id) await q("UPDATE services SET name=?,description=?,materials=?,price=?,pricing=?,unit=?,checklist=? WHERE id=?", [...values, id]);
      else id = (await q("INSERT INTO services(name,description,materials,price,pricing,unit,checklist) VALUES(?,?,?,?,?,?,?) RETURNING id", values))[0].id;
      await q("DELETE FROM service_addons WHERE service_id=?", [id]);
      const addons = f.addons.filter((a) => a.name.trim()).map((a) => ({ name: a.name.trim(), price: Math.round(Number(a.price) * 100) }));
      await q("INSERT INTO service_addons(service_id,name,price) SELECT ?, json_extract(value,'$.name'), json_extract(value,'$.price') FROM json_each(?)", [id, JSON.stringify(addons)]);
    }, "Service saved.");
    if (ok) onClose(id);
  };
  const row = <T,>(list: T[], i: number, c: Partial<T>) => list.map((x, j) => (j === i ? { ...x, ...c } : x));
  return (
    <Drawer title={service.id ? "Edit service" : "New service"} dirty={dirty} onClose={() => onClose()} onSave={save}>
      <label>Name<input className="block w-full" required maxLength={150} value={f.name} onChange={(e) => change({ name: e.target.value })} /></label>
      <label>How is it priced?<select className="block w-full" value={f.pricing} onChange={(e) => change({ pricing: e.target.value })}>
        {Object.entries(PRICING).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {f.pricing !== "fixed" && <label>Unit<input className="block w-full" placeholder={f.pricing === "area" ? "sq ft" : "window"} value={f.unit} onChange={(e) => change({ unit: e.target.value })} /></label>}
      <label>{f.pricing === "fixed" ? "Price" : "Price per unit"}<input className="block w-full" required type="number" min="0" step="0.01" value={f.price} onChange={(e) => change({ price: e.target.value })} /></label>
      <p className="font-semibold">Tasks (ticked ones are pre-selected)</p>
      {f.tasks.map((t, i) => <div key={i} className="flex items-center gap-2">
        <input type="checkbox" aria-label="Selected by default" checked={t.on} onChange={(e) => change({ tasks: row(f.tasks, i, { on: e.target.checked }) })} />
        <input aria-label="Task" className="min-w-0 flex-1" value={t.text} onChange={(e) => change({ tasks: row(f.tasks, i, { text: e.target.value }) })} />
        <button type="button" className="ghost" onClick={() => change({ tasks: f.tasks.filter((_, j) => j !== i) })}>✕</button>
      </div>)}
      <button type="button" className="ghost" onClick={() => change({ tasks: [...f.tasks, { text: "", on: true }] })}>Add task</button>
      <p className="font-semibold">Add-ons (optional extras)</p>
      {f.addons.map((a, i) => <div key={i} className="flex gap-2">
        <input aria-label="Add-on name" className="min-w-0 flex-1" value={a.name} onChange={(e) => change({ addons: row(f.addons, i, { name: e.target.value }) })} />
        <input aria-label="Add-on price" type="number" min="0" step="0.01" className="w-24" value={a.price} onChange={(e) => change({ addons: row(f.addons, i, { price: e.target.value }) })} />
        <button type="button" className="ghost" onClick={() => change({ addons: f.addons.filter((_, j) => j !== i) })}>✕</button>
      </div>)}
      <button type="button" className="ghost" onClick={() => change({ addons: [...f.addons, { name: "", price: "" }] })}>Add add-on</button>
    </Drawer>
  );
}

export default function Services({ services, biz, run }: { services: Row[]; biz: Row; run: Run }) {
  const [editing, setEditing] = useState<Row | null>(null);
  const [search, setSearch] = useState("");
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("officedesk.favoriteServices") || "[]") as string[]; }
    catch { return []; }
  });
  const toggleFavorite = (id: number) => {
    const key = String(id);
    const next = favorites.includes(key) ? favorites.filter((value) => value !== key) : [...favorites, key];
    setFavorites(next);
    localStorage.setItem("officedesk.favoriteServices", JSON.stringify(next));
  };
  const shown = services.filter((service) => `${service.name} ${service.description || ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const ordered = [...shown].sort((a, b) => Number(favorites.includes(String(b.id))) - Number(favorites.includes(String(a.id))) || a.name.localeCompare(b.name));
  const formatPrice = (cents: number) => {
    try {
      return new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(cents / 100);
    } catch {
      return (cents / 100).toFixed(2);
    }
  };
  return <>
    <PageHead crumb="Directory / Services" title="Services"><button onClick={() => setEditing({})}>New service</button></PageHead>
    {services.length > 0 && <input aria-label="Search services" className="mb-3 w-full max-w-md" placeholder="Find a service…" value={search} onChange={(event) => setSearch(event.target.value)} />}
    {ordered.length ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{ordered.map((s) => <article
      key={s.id}
      className="tile flex cursor-pointer flex-col items-stretch text-left"
      tabIndex={0}
      onClick={() => setEditing(s)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          setEditing(s);
        }
      }}
    >
      <div className="flex items-start gap-2"><button className="min-h-0 flex-1 bg-transparent p-0 text-left text-(--ink)" onClick={() => setEditing(s)}><strong>{s.name}</strong></button><button type="button" className="ghost min-h-8 px-2" aria-label={favorites.includes(String(s.id)) ? `Remove ${s.name} from favorites` : `Add ${s.name} to favorites`} aria-pressed={favorites.includes(String(s.id))} onClick={(event) => { event.stopPropagation(); toggleFavorite(s.id); }}>{favorites.includes(String(s.id)) ? "★" : "☆"}</button></div>
      <button className="mt-2 min-h-0 bg-transparent p-0 text-left font-normal text-(--muted)" onClick={() => setEditing(s)}><span>{formatPrice(s.price)}{s.unit ? ` per ${s.unit}` : ""}</span><span className="block">{parseTasks(s.checklist).length} {parseTasks(s.checklist).length === 1 ? "task" : "tasks"} · tap to edit</span></button>
      <button type="button" className="ghost mt-2 self-start" onClick={async (event) => {
        event.stopPropagation();
        if (!(await ask(`Delete ${s.name}?`, { kind: "warning" }))) return;
        await run(async () => {
          await q("DELETE FROM service_addons WHERE service_id=?", [s.id]);
          await q("DELETE FROM services WHERE id=?", [s.id]);
        }, "Service deleted.");
      }}>Delete</button>
    </article>)}</div>
      : services.length ? <Empty>No services match “{search}”.</Empty> : <Empty>No services yet. Choose New service.</Empty>}
    {editing && <ServiceDrawer service={editing} run={run} onClose={() => setEditing(null)} />}
  </>;
}
