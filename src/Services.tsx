import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Drawer, Empty, PageHead } from "./ui";

type Row = Record<string, any>;
type Props = {
  services: Row[];
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
};
const tasksOf = (s: Row) =>
  String(s.checklist ?? "")
    .split("\n")
    .filter(Boolean);

export default function Services({ services, run }: Props) {
  const [form, setForm] = useState<{
    id?: number;
    name: string;
    price: string;
    tasks: string[];
  } | null>(null);
  const [dirty, setDirty] = useState(false);
  const open = (s?: Row) => {
    setDirty(false);
    setForm(
      s
        ? {
            id: s.id,
            name: s.name,
            price: (s.price / 100).toFixed(2),
            tasks: tasksOf(s),
          }
        : { name: "", price: "", tasks: [] },
    );
  };
  const change = (c: Partial<NonNullable<typeof form>>) => {
    setDirty(true);
    setForm({ ...form!, ...c });
  };
  const save = async () => {
    const f = form!;
    const ok = await run(async () => {
      if (!f.name.trim()) throw new Error("Enter a service name.");
      const values = [
        f.name.trim(),
        Math.round(Number(f.price) * 100),
        f.tasks
          .map((t) => t.trim())
          .filter(Boolean)
          .join("\n"),
      ];
      await invoke(
        "query",
        f.id
          ? {
              sql: "UPDATE services SET name=?,price=?,checklist=? WHERE id=?",
              params: [...values, f.id],
            }
          : {
              sql: "INSERT INTO services(name,price,checklist) VALUES(?,?,?)",
              params: values,
            },
      );
    }, "Service saved.");
    if (ok) setForm(null);
  };
  return (
    <>
      <PageHead crumb="Directory / Services" title="Services">
        <button onClick={() => open()}>New service</button>
      </PageHead>
      {services.length ? (
        <table className="w-full">
          <thead>
            <tr>
              <th>Service</th>
              <th>Price</th>
              <th>Checklist</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>${(s.price / 100).toFixed(2)}</td>
                <td>{tasksOf(s).length} tasks</td>
                <td>
                  <button className="ghost" onClick={() => open(s)}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>
          No services yet. Choose New service to add one with its price.
        </Empty>
      )}
      {form && (
        <Drawer
          title={form.id ? "Edit service" : "New service"}
          dirty={dirty}
          onClose={() => setForm(null)}
          onSave={save}
        >
          <label>
            Name
            <input
              className="block w-full"
              required
              value={form.name}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label>
            Price (USD)
            <input
              className="block w-full"
              required
              type="number"
              min="0"
              step="0.01"
              value={form.price}
              onChange={(e) => change({ price: e.target.value })}
            />
          </label>
          <p className="font-semibold">Checklist ({form.tasks.length} tasks)</p>
          <p className="text-xs text-(--muted)">
            Changes apply to new jobs only. Existing jobs keep their own copy.
          </p>
          {form.tasks.map((t, i) => (
            <div key={i} className="flex gap-2">
              <input
                aria-label={`Task ${i + 1}`}
                className="min-w-0 flex-1"
                value={t}
                onChange={(e) =>
                  change({
                    tasks: form.tasks.map((x, j) =>
                      j === i ? e.target.value : x,
                    ),
                  })
                }
              />
              <button
                type="button"
                className="ghost"
                onClick={() =>
                  change({ tasks: form.tasks.filter((_, j) => j !== i) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="ghost"
            onClick={() => change({ tasks: [...form.tasks, ""] })}
          >
            Add task
          </button>
        </Drawer>
      )}
    </>
  );
}
