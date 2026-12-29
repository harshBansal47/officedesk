import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Badge, Empty, Filters, PageHead, useDirty } from "./ui";

type Row = Record<string, any>;
type Props = {
  customers: Row[];
  services: Row[];
  invoices: Row[];
  biz: Row;
  loading: boolean;
  newSignal: number;
  preset: { n: number; tab: string; cust: string };
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
};
const q = (sql: string, params: unknown[] = []) =>
  invoke<Row[]>("query", { sql, params });
const money = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const status = (v: Row) =>
  v.paid >= v.total ? "Paid" : v.paid > 0 ? "Partial" : "Unpaid";

export default function Invoices({
  customers,
  services,
  invoices,
  biz,
  loading,
  newSignal,
  preset,
  run,
}: Props) {
  const [mode, setMode] = useState<"list" | "new" | number>("list");
  const [cust, setCust] = useState("");
  const [lines, setLines] = useState<Row[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (newSignal) setMode("new");
  }, [newSignal]);

  useDirty("invoice", lines.length > 0);
  useEffect(() => {
    if (preset.tab === "Invoices") {
      setCust(preset.cust);
      setMode("new");
    }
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
  const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price), 0);
  const tax = Math.round((sub * (biz.tax_rate || 0)) / 100);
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
      await q(
        "INSERT INTO invoices(customer,items,tax,total) VALUES(?,?,?,?)",
        [
          [c.name, c.phone, c.email, c.address].filter(Boolean).join("\n"),
          JSON.stringify(lines),
          tax,
          sub + tax,
        ],
      );
    }, "Invoice created.");
    if (ok) {
      setCust("");
      setLines([]);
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
          <strong>{money(view.total - view.paid)} due</strong>
          {view.paid < view.total && (
            <>
              <label className="ml-auto">
                New payment amount{" "}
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
        <article className="card max-w-2xl">
          <h2>{biz.name}</h2>
          <p className="whitespace-pre-line">{biz.contact}</p>
          <h3 className="mt-6 text-lg font-semibold">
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
            <select
              aria-label="Customer"
              autoFocus
              value={cust}
              onChange={(e) => setCust(e.target.value)}
            >
              <option value="">Choose customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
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
                      price: s.price,
                      qty: 1,
                    },
                  ]);
              }}
            >
              <option value="">Add service</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({money(s.price)})
                </option>
              ))}
            </select>
          </div>
          {lines.map((l, i) => (
            <div key={l.key} className="mb-2 flex items-center gap-2">
              <span className="flex-1">{l.name}</span>
              <input
                aria-label="Quantity"
                type="number"
                min="0"
                className="w-20"
                defaultValue={l.qty}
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
                defaultValue={l.price / 100}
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
                className="ghost"
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <p className="text-right">
            Subtotal {money(sub)}
            <br />
            Tax {money(tax)}
            <br />
            <b>Total {money(sub + tax)}</b>
          </p>
        </div>
      </>
    );

  const shown = invoices.filter(
    (v) =>
      (filter === "All" || status(v) === filter) &&
      `${v.id} ${v.customer.split("\n")[0]}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const metrics = [
    ["Total billed", money(invoices.reduce((t, v) => t + v.total, 0))],
    ["Outstanding", money(invoices.reduce((t, v) => t + v.total - v.paid, 0))],
    ["Open invoices", invoices.filter((v) => status(v) !== "Paid").length],
  ];
  return (
    <>
      <PageHead crumb="Work / Invoices" title="Invoices">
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
            options={["All", "Unpaid", "Partial", "Paid"]}
            value={filter}
            onChange={setFilter}
          />
          {shown.length ? (
            <table className="w-full">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Customer</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Total</th>
                  <th>Balance</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <button
                        className="ghost"
                        aria-label={`Open invoice ${v.id}`}
                        onClick={() => setMode(v.id)}
                      >
                        {v.id}
                      </button>
                    </td>
                    <td>{v.customer.split("\n")[0]}</td>
                    <td>{v.date}</td>
                    <td>
                      <Badge status={status(v)} />
                    </td>
                    <td>{money(v.total)}</td>
                    <td>{money(v.total - v.paid)}</td>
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
