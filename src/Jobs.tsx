import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Row = Record<string, any>;
type Props = {
  customers: Row[];
  services: Row[];
  jobs: Row[];
  taxRate: number;
  run: (fn: () => Promise<unknown>, done?: string) => void;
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
}: Props) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [cust, setCust] = useState("");
  const [picked, setPicked] = useState<Row[]>([]);
  const job = jobs.find((j) => j.id === openId);
  const items: Row[] = job ? JSON.parse(job.items) : [];
  const save = (next: Row[]) =>
    run(() =>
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
    run(async () => {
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
      setOpenId(row.id);
    }, "Job created.");

  const bill = () =>
    run(async () => {
      const lines = items.map(({ tasks, ...line }) => line);
      const sub = lines.reduce((t, l) => t + Math.round(l.qty * l.price), 0);
      const tax = Math.round((sub * taxRate) / 100);
      await q(
        "INSERT INTO invoices(customer,items,tax,total,job_id) VALUES(?,?,?,?,?)",
        [job!.customer, JSON.stringify(lines), tax, sub + tax, job!.id],
      );
    }, "Invoice created. Open the Invoices screen to print it.");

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
            <button onClick={bill}>Create invoice</button>
          )}
        </div>
        <h2 className="text-2xl">
          Job {job.id}, {job.date}
        </h2>
        <p className="my-2 whitespace-pre-line">{job.customer}</p>
        <p className="mb-4">{progress(items)}</p>
        {items.map((item, i) => (
          <section key={item.key} className="mb-5 max-w-xl">
            <h3 className="text-lg font-semibold">{item.name}</h3>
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
                <label className="flex flex-1 items-center gap-2">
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
                  {t.text}
                </label>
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

  return (
    <>
      <h2 className="mb-3 text-2xl">New job</h2>
      <div className="mb-2 flex gap-2">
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
          <button onClick={() => setPicked(picked.filter((_, j) => j !== i))}>
            Remove
          </button>
        </p>
      ))}
      <table className="mt-6 w-full">
        <tbody>
          {jobs.map((j) => (
            <tr key={j.id}>
              <td>Job {j.id}</td>
              <td>{j.date}</td>
              <td>{j.customer.split("\n")[0]}</td>
              <td>{progress(JSON.parse(j.items))}</td>
              <td>{j.invoice_id ? "Billed" : "Not billed"}</td>
              <td>
                <button onClick={() => setOpenId(j.id)}>Open</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!jobs.length && (
        <p className="mt-3">
          No jobs yet. Add checklists under Services, then create a job here.
        </p>
      )}
    </>
  );
}
