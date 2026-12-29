import { useCallback, useEffect, useState, FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";

import Jobs from "./Jobs";

type Row = Record<string, any>;
const q = (sql: string, params: unknown[] = []) =>
  invoke<Row[]>("query", { sql, params });
const money = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const cents = (v: unknown) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0)
    throw new Error("Enter an amount of 0 or more.");
  return Math.round(n * 100);
};
const TABS = ["Invoices", "Jobs", "Customers", "Services", "Settings"] as const;

export default function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Invoices");
  const [data, setData] = useState({
    customers: [] as Row[],
    services: [] as Row[],
    invoices: [] as Row[],
    biz: {} as Row,
    jobs: [] as Row[],
  });
  const [msg, setMsg] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<Row | null>(null);
  const [cust, setCust] = useState("");
  const [lines, setLines] = useState<Row[]>([]);

  const load = useCallback(async () => {
    const [customers, services, invoices, biz, jobs] = await Promise.all([
      q("SELECT * FROM customers ORDER BY name"),
      q("SELECT * FROM services ORDER BY name"),
      q("SELECT * FROM invoices ORDER BY id DESC"),
      q("SELECT * FROM business"),
      q(
        "SELECT j.*, i.id AS invoice_id FROM jobs j LEFT JOIN invoices i ON i.job_id=j.id ORDER BY j.id DESC",
      ),
    ]);
    setData({ customers, services, invoices, biz: biz[0], jobs });
  }, []);
  const run = async (fn: () => Promise<unknown>, done = "") => {
    try {
      setMsg("");
      await fn();
      await load();
      setMsg(done);
    } catch (e) {
      setMsg(`Could not complete that: ${e instanceof Error ? e.message : e}`);
    }
  };
  useEffect(() => {
    run(async () => {});
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key === "k") {
        e.preventDefault();
        setTab("Customers");
        setView(null);
        setTimeout(() => document.getElementById("search")?.focus());
      }
      if (e.key === "n") {
        e.preventDefault();
        setTab("Invoices");
        setView(null);
        setTimeout(() => document.getElementById("cust")?.focus());
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const submit =
    (fn: (f: Record<string, string>) => Promise<unknown>) =>
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;
      run(async () => {
        await fn(
          Object.fromEntries(new FormData(form)) as Record<string, string>,
        );
        form.reset();
      }, "Saved.");
    };

  const [editing, setEditing] = useState<Row | null>(null);

  const createInvoice = () =>
    run(async () => {
      const c = data.customers.find((c) => String(c.id) === cust);
      if (!c || !lines.length)
        throw new Error("Choose a customer and add at least one service.");
      const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price), 0);
      const tax = Math.round((sub * data.biz.tax_rate) / 100);
      await q(
        "INSERT INTO invoices(customer,items,tax,total) VALUES(?,?,?,?)",
        [
          [c.name, c.phone, c.email, c.address].filter(Boolean).join("\n"),
          JSON.stringify(lines),
          tax,
          sub + tax,
        ],
      );
      setLines([]);
      setCust("");
    }, "Invoice created.");

  const backup = () =>
    run(async () => {
      const dir = await open({
        directory: true,
        title: "Choose a backup folder",
      });
      if (dir) await invoke("backup", { dir });
      else throw new Error("No folder chosen.");
    }, "Backup saved.");
  const restore = () =>
    run(async () => {
      const path = await open({
        filters: [{ name: "Backup", extensions: ["db"] }],
      });
      if (!path) throw new Error("No file chosen.");
      if (
        !(await ask(
          "Replace all current records with this backup? A safety copy is made first.",
          { kind: "warning" },
        ))
      )
        throw new Error("Restore cancelled.");
      await invoke("restore", { path });
    }, "Backup restored.");

  const found = data.customers.filter((c) =>
    `${c.name} ${c.phone} ${c.email}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <div className="flex min-h-screen">
      <nav className="no-print w-44 shrink-0 bg-[#173f35] p-3 text-white">
        <h1 className="mb-4 text-lg font-semibold">
          {data.biz.name || "OfficeDesk"}
        </h1>
        {TABS.map((t) => (
          <button
            key={t}
            className={`block w-full text-left ${tab === t ? "!bg-white !text-[#173f35]" : ""}`}
            onClick={() => {
              setTab(t);
              setView(null);
              setMsg("");
            }}
          >
            {t}
          </button>
        ))}
        <p className="mt-6 text-xs">
          Ctrl or ⌘ + N: new invoice
          <br />
          Ctrl or ⌘ + K: find customer
        </p>
      </nav>
      <main className="flex-1 p-6">
        {msg && (
          <p
            role="status"
            className="no-print mb-3 border-l-4 border-[#c88a12] bg-amber-50 p-2"
          >
            {msg}
          </p>
        )}

        {tab === "Invoices" && !view && (
          <>
            <h2 className="mb-3 text-2xl">New invoice</h2>
            <div className="mb-2 flex gap-2">
              <select
                id="cust"
                value={cust}
                onChange={(e) => setCust(e.target.value)}
              >
                <option value="">Choose customer</option>
                {data.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value=""
                onChange={(e) => {
                  const s = data.services.find(
                    (s) => String(s.id) === e.target.value,
                  );
                  if (s)
                    setLines([
                      ...lines,
                      {
                        key: crypto.randomUUID(),
                        name: s.name,
                        price: s.price,
                        qty: 1,
                      },
                    ]);
                }}
              >
                <option value="">Add service</option>
                {data.services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({money(s.price)})
                  </option>
                ))}
              </select>
              <button onClick={createInvoice}>Create invoice</button>
            </div>
            {lines.map((l, i) => (
              <div key={l.key} className="mb-1 flex items-center gap-2">
                <span className="w-56">{l.name}</span>
                Qty{" "}
                <input
                  type="number"
                  min="0"
                  className="w-20"
                  defaultValue={l.qty}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) =>
                        j === i
                          ? { ...x, qty: Math.max(0, Number(e.target.value)) }
                          : x,
                      ),
                    )
                  }
                />
                Price{" "}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="w-28"
                  defaultValue={l.price / 100}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              price: Math.max(
                                0,
                                Math.round(Number(e.target.value) * 100),
                              ),
                            }
                          : x,
                      ),
                    )
                  }
                />
                <button
                  onClick={() => setLines(lines.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </div>
            ))}
            <table className="mt-6 w-full">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Total</th>
                  <th>Balance</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((v) => (
                  <tr key={v.id}>
                    <td>{v.id}</td>
                    <td>{v.date}</td>
                    <td>{v.customer.split("\n")[0]}</td>
                    <td>{money(v.total)}</td>
                    <td>{money(v.total - v.paid)}</td>
                    <td>
                      <button onClick={() => setView(v)}>Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.invoices.length && (
              <p className="mt-3">
                No invoices yet. Add a customer and a service, then create one
                here.
              </p>
            )}
          </>
        )}

        {tab === "Invoices" && view && (
          <>
            <div className="no-print mb-6 flex gap-2">
              <button onClick={() => setView(null)}>Back</button>
              <button onClick={() => run(() => invoke("print_page"))}>
                Print or save as PDF
              </button>
              <form
                className="flex gap-2"
                onSubmit={submit(async (f) => {
                  await q("UPDATE invoices SET paid=? WHERE id=?", [
                    cents(f.paid),
                    view.id,
                  ]);
                  setView({ ...view, paid: cents(f.paid) });
                })}
              >
                <input
                  name="paid"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Total paid to date"
                  required
                />
                <button>Record payment</button>
              </form>
            </div>
            <article className="max-w-2xl">
              <h2 className="text-2xl font-semibold">{data.biz.name}</h2>
              <p className="whitespace-pre-line">{data.biz.contact}</p>
              <h3 className="mt-6 text-xl">
                Invoice {view.id}, {view.date}
              </h3>
              <p className="my-3 whitespace-pre-line">{view.customer}</p>
              <table className="w-full">
                <tbody>
                  {(JSON.parse(view.items) as Row[]).map((l) => (
                    <tr key={l.key}>
                      <td>{l.name}</td>
                      <td>
                        {l.qty} × {money(l.price)}
                      </td>
                      <td>{money(Math.round(l.qty * l.price))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-right">
                Tax {money(view.tax)}
                <br />
                <b>Total {money(view.total)}</b>
                <br />
                Paid {money(view.paid)}
                <br />
                Balance due {money(view.total - view.paid)}
              </p>
            </article>
          </>
        )}

        {tab === "Jobs" && (
          <Jobs
            customers={data.customers}
            services={data.services}
            jobs={data.jobs}
            taxRate={data.biz.tax_rate}
            run={run}
          />
        )}

        {tab === "Customers" && (
          <>
            <h2 className="mb-3 text-2xl">Customers</h2>
            <form
              className="mb-4 flex flex-wrap gap-2"
              onSubmit={submit((f) =>
                q(
                  "INSERT INTO customers(name,phone,email,address) VALUES(?,?,?,?)",
                  [f.name, f.phone, f.email, f.address],
                ),
              )}
            >
              <input name="name" placeholder="Name" required />
              <input name="phone" placeholder="Phone" />
              <input name="email" type="email" placeholder="Email" />
              <input name="address" placeholder="Address" />
              <button>Add customer</button>
            </form>
            <input
              id="search"
              className="mb-2 w-80"
              placeholder="Search customers"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <table className="w-full">
              <tbody>
                {found.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.phone}</td>
                    <td>{c.email}</td>
                    <td>{c.address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {tab === "Services" && (
          <>
            <h2 className="mb-3 text-2xl">Services</h2>
            <form
              className="mb-4 flex gap-2"
              onSubmit={submit(async (f) =>
                q("INSERT INTO services(name,price) VALUES(?,?)", [
                  f.name,
                  cents(f.price),
                ]),
              )}
            >
              <input name="name" placeholder="Service name" required />
              <input
                name="price"
                type="number"
                step="0.01"
                min="0"
                placeholder="Price"
                required
              />
              <button>Add service</button>
            </form>
            <table>
              <tbody>
                {data.services.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>
                      ${" "}
                      <input
                        key={s.price}
                        aria-label={`Price for ${s.name}`}
                        type="number"
                        step="0.01"
                        min="0"
                        defaultValue={(s.price / 100).toFixed(2)}
                        onBlur={(e) =>
                          cents(e.target.value) !== s.price &&
                          run(
                            () =>
                              q("UPDATE services SET price=? WHERE id=?", [
                                cents(e.target.value),
                                s.id,
                              ]),
                            "Price updated.",
                          )
                        }
                      />
                    </td>
                    <td>
                      <button onClick={() => setEditing(s)}>Checklist</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {editing && (
              <form
                key={editing.id}
                className="mt-4 max-w-md"
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = new FormData(e.currentTarget).get("list");
                  run(async () => {
                    await q("UPDATE services SET checklist=? WHERE id=?", [
                      text,
                      editing.id,
                    ]);
                    setEditing(null);
                  }, "Checklist saved.");
                }}
              >
                <label>
                  Checklist for {editing.name}, one task per line
                  <textarea
                    name="list"
                    rows={8}
                    className="block w-full"
                    defaultValue={editing.checklist}
                  />
                </label>
                <button>Save checklist</button>
              </form>
            )}
          </>
        )}

        {tab === "Settings" && (
          <>
            <h2 className="mb-3 text-2xl">Business details</h2>
            <form
              key={JSON.stringify(data.biz)}
              className="flex max-w-md flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const f = Object.fromEntries(new FormData(e.currentTarget));
                run(
                  () =>
                    q("UPDATE business SET name=?, contact=?, tax_rate=?", [
                      f.name,
                      f.contact,
                      Number(f.tax),
                    ]),
                  "Saved.",
                );
              }}
            >
              <label>
                Business name
                <input
                  name="name"
                  className="block w-full"
                  defaultValue={data.biz.name}
                />
              </label>
              <label>
                Address, phone, email
                <textarea
                  name="contact"
                  rows={3}
                  className="block w-full"
                  defaultValue={data.biz.contact}
                />
              </label>
              <label>
                Sales tax %
                <input
                  name="tax"
                  type="number"
                  step="0.001"
                  min="0"
                  className="block"
                  defaultValue={data.biz.tax_rate}
                />
              </label>
              <button>Save details</button>
            </form>
            <h2 className="mt-8 mb-3 text-2xl">Your data</h2>
            <div className="flex gap-2">
              <button onClick={backup}>Back up to folder</button>
              <button onClick={restore}>Restore a backup</button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
