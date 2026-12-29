import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Badge, Empty, Filters, PageHead, useDirty } from "./ui";
import { invoke } from "@tauri-apps/api/core";

type Row = Record<string, any>;
type Props = {
  customers: Row[];
  services: Row[];
  jobs: Row[];
  taxRate: number;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  preset: { n: number; tab: string; cust: string };
};
const q = (sql: string, params: unknown[] = []) =>
  invoke<Row[]>("query", { sql, params });
const id = () => crypto.randomUUID();

export default function Jobs({
  customers,
  services,
  jobs,
  taxRate,
  run,
  preset,
}: Props) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [cust, setCust] = useState("");
  const [picked, setPicked] = useState<Row[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  useDirty("job", picked.length > 0);
  useEffect(() => {
    if (preset.tab === "Jobs") {
      setCust(preset.cust);
      setCreating(true);
      setOpenId(null);
    }
  }, [preset]);
  const once = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    await run(fn, done);
    setBusy(false);
  };
  const job = jobs.find((j) => j.id === openId);
  const items: Row[] = job ? JSON.parse(job.items) : [];
  const save = (next: Row[]) =>
    once(() =>
      q("UPDATE jobs SET items=? WHERE id=?", [JSON.stringify(next), job!.id]),
    );
  const setItem = (i: number, change: Row) =>
    save(items.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const progress = (list: Row[]) => {
    const tasks = list.flatMap((i) => i.tasks as Row[]);
    return tasks.length
      ? `${tasks.filter((t) => t.done).length} of ${tasks.length} done`
      : "No tasks";
  };

  const create = () =>
    once(async () => {
      const c = customers.find((c) => String(c.id) === cust);
      if (!c || !picked.length)
        throw new Error("Choose a customer and add at least one service.");
      const lines = picked.map((s) => ({
        key: id(),
        name: s.name,
        price: s.price,
        qty: 1,
        tasks: String(s.checklist)
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean)
          .map((text) => ({ key: id(), text, done: false })),
      }));
      const [row] = await q(
        "INSERT INTO jobs(customer,items) VALUES(?,?) RETURNING id",
        [
          [c.name, c.phone, c.email, c.address].filter(Boolean).join("\n"),
          JSON.stringify(lines),
        ],
      );
      setPicked([]);
      setCust("");
      setCreating(false);
      setOpenId(row.id);
    }, "Job created.");

  const bill = () =>
    once(async () => {
      if (
        !(await ask(
          "Create an invoice from this job? Quantity and price will be locked.",
        ))
      )
        return;
      const lines = items.map(({ tasks, ...line }) => line);
      const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price), 0);
      const tax = Math.round((sub * taxRate) / 100);
      await q(
        "INSERT INTO invoices(customer,items,tax,total,job_id) VALUES(?,?,?,?,?)",
        [job!.customer, JSON.stringify(lines), tax, sub + tax, job!.id],
      );
    });

  if (job)
    return (
      <>
        <div className="no-print mb-4 flex gap-2">
          <button onClick={() => setOpenId(null)}>Back</button>
          <button onClick={() => run(() => invoke("print_page"))}>
            Print job sheet
          </button>
          {job.invoice_id ? (
            <span className="p-2">Billed on invoice {job.invoice_id}</span>
          ) : (
            <button disabled={busy} onClick={bill}>
              {busy ? "Working…" : "Create invoice"}
            </button>
          )}
        </div>
        <h2 className="text-2xl">
          Job {job.id}, {job.date}
        </h2>
        <p className="my-2 whitespace-pre-line">{job.customer}</p>
        <p className="mb-4">{progress(items)}</p>
        {job.invoice_id && (
          <p className="no-print card mb-3">
            Billed: quantity and price are locked. The checklist can still be
            updated.
          </p>
        )}
        {items.map((item, i) => (
          <section key={item.key} className="mb-5 max-w-xl">
            <h3 className="text-lg font-semibold">{item.name}</h3>
            {job.invoice_id && (
              <p className="text-(--muted)">
                {item.qty} × ${(item.price / 100).toFixed(2)}
              </p>
            )}
            {!job.invoice_id && (
              <div className="no-print my-1 flex gap-2">
                Qty{" "}
                <input
                  key={`q${item.qty}`}
                  type="number"
                  min="0"
                  className="w-20"
                  defaultValue={item.qty}
                  onBlur={(e) =>
                    Number(e.target.value) >= 0 &&
                    Number(e.target.value) !== item.qty &&
                    setItem(i, { qty: Number(e.target.value) })
                  }
                />
                Price{" "}
                <input
                  key={`p${item.price}`}
                  type="number"
                  min="0"
                  step="0.01"
                  className="w-28"
                  defaultValue={item.price / 100}
                  onBlur={(e) => {
                    const price = Math.round(Number(e.target.value) * 100);
                    if (e.target.value && price >= 0 && price !== item.price)
                      setItem(i, { price });
                  }}
                />
              </div>
            )}
            {(item.tasks as Row[]).map((t) => (
              <div key={t.key} className="flex items-center gap-2 py-1">
                <label
                  className="flex items-center"
                  aria-label={`Done: ${t.text}`}
                >
                  <input
                    type="checkbox"
                    checked={t.done}
                    onChange={() =>
                      setItem(i, {
                        tasks: item.tasks.map((x: Row) =>
                          x.key === t.key ? { ...x, done: !x.done } : x,
                        ),
                      })
                    }
                  />
                </label>
                <input
                  aria-label="Task"
                  key={t.text}
                  className="min-w-0 flex-1"
                  defaultValue={t.text}
                  onBlur={(e) => {
                    const text = e.target.value.trim();
                    if (text && text !== t.text)
                      setItem(i, {
                        tasks: item.tasks.map((x: Row) =>
                          x.key === t.key ? { ...x, text } : x,
                        ),
                      });
                  }}
                />
                <button
                  className="no-print"
                  onClick={() =>
                    setItem(i, {
                      tasks: item.tasks.filter((x: Row) => x.key !== t.key),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <form
              className="no-print mt-1 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const text = String(
                  new FormData(e.currentTarget).get("task"),
                ).trim();
                e.currentTarget.reset();
                if (text)
                  setItem(i, {
                    tasks: [...item.tasks, { key: id(), text, done: false }],
                  });
              }}
            >
              <input name="task" placeholder="Extra task for this job" />
              <button>Add task</button>
            </form>
          </section>
        ))}
      </>
    );

  const shown = jobs.filter(
    (j) =>
      (filter === "All" ||
        (j.invoice_id ? "Billed" : "Not billed") === filter) &&
      `${j.id} ${j.customer.split("\n")[0]}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );

  return (
    <>
      <PageHead crumb="Work / Jobs" title={creating ? "New job" : "Jobs"}>
        <button
          className={creating ? "ghost" : ""}
          onClick={() => setCreating(!creating)}
        >
          {creating
            ? "Back (keeps draft)"
            : picked.length
              ? "Resume draft"
              : "New job"}
        </button>
      </PageHead>
      {creating ? (
        <div className="card max-w-3xl">
          <div className="mb-2 flex flex-wrap gap-2">
            <select value={cust} onChange={(e) => setCust(e.target.value)}>
              <option value="">Choose customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value=""
              onChange={(e) => {
                const s = services.find((s) => String(s.id) === e.target.value);
                if (s) setPicked([...picked, s]);
              }}
            >
              <option value="">Add service</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button onClick={create}>Create job</button>
          </div>
          {picked.map((s, i) => (
            <p key={i} className="mb-1">
              {s.name}{" "}
              <button
                onClick={() => setPicked(picked.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </p>
          ))}
        </div>
      ) : (
        <>
          <Filters
            search={search}
            onSearch={setSearch}
            options={["All", "Not billed", "Billed"]}
            value={filter}
            onChange={setFilter}
          />
          <table className="w-full">
            <tbody>
              {shown.map((j) => (
                <tr key={j.id}>
                  <td>Job {j.id}</td>
                  <td>{j.date}</td>
                  <td>{j.customer.split("\n")[0]}</td>
                  <td>{progress(JSON.parse(j.items))}</td>
                  <td>
                    <Badge status={j.invoice_id ? "Billed" : "Not billed"} />
                  </td>
                  <td>
                    <button onClick={() => setOpenId(j.id)}>Open</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && (
            <Empty>
              {jobs.length
                ? "No jobs match this search."
                : "No jobs yet. Add checklists under Services, then choose New job."}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
