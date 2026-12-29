import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Drawer, Empty, PageHead } from "./ui";

type Row = Record<string, any>;
type Props = {
  customers: Row[];
  invoices: Row[];
  jobs: Row[];
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  start: (tab: "Invoices" | "Jobs", cust: string) => void;
};
const FIELDS = ["name", "phone", "email", "address"] as const;

export default function Customers({
  customers,
  invoices,
  jobs,
  run,
  start,
}: Props) {
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [form, setForm] = useState<Row | null>(null);
  const [dirty, setDirty] = useState(false);
  const c = customers.find((x) => x.id === openId);
  const unique = c && customers.filter((x) => x.name === c.name).length === 1;
  const related = (rows: Row[]) =>
    unique ? rows.filter((r) => r.customer.split("\n")[0] === c.name) : [];
  const edit = (row: Row) => {
    setDirty(false);
    setForm(row);
  };
  const save = async () => {
    const values = FIELDS.map((f) => String(form![f] ?? "").trim());
    const ok = await run(() => {
      if (!values[0])
        return Promise.reject(new Error("Enter a customer name."));
      return invoke(
        "query",
        form!.id
          ? {
              sql: "UPDATE customers SET name=?,phone=?,email=?,address=? WHERE id=?",
              params: [...values, form!.id],
            }
          : {
              sql: "INSERT INTO customers(name,phone,email,address) VALUES(?,?,?,?)",
              params: values,
            },
      );
    }, "Customer saved.");
    if (ok) setForm(null);
  };
  const shown = customers.filter((x) =>
    `${x.name} ${x.phone} ${x.email}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <>
      {c ? (
        <>
          <PageHead crumb="Directory / Customers / Profile" title={c.name}>
            <button className="ghost" onClick={() => setOpenId(null)}>
              Back
            </button>
            <button className="ghost" onClick={() => edit(c)}>
              Edit
            </button>
            <button
              className="ghost"
              onClick={() => start("Jobs", String(c.id))}
            >
              New job
            </button>
            <button onClick={() => start("Invoices", String(c.id))}>
              New invoice
            </button>
          </PageHead>
          <div className="card mb-3">
            {[c.phone, c.email, c.address].filter(Boolean).join(" · ") ||
              "No contact details yet."}
          </div>
          <div className="card">
            <h3 className="font-semibold">Invoices and jobs</h3>
            <p className="mb-2 text-xs text-(--muted)">
              {unique
                ? "Matched by name. Records saved under an earlier name are not listed."
                : "Another customer has this name, so records cannot be matched safely."}
            </p>
            {related(invoices).map((v) => (
              <p key={`i${v.id}`}>
                Invoice {v.id}, {v.date}: $
                {((v.total - v.paid) / 100).toFixed(2)} due
              </p>
            ))}
            {related(jobs).map((j) => (
              <p key={`j${j.id}`}>
                Job {j.id}, {j.date}: {j.invoice_id ? "billed" : "not billed"}
              </p>
            ))}
            {unique && !related(invoices).length && !related(jobs).length && (
              <p>Nothing recorded yet.</p>
            )}
          </div>
        </>
      ) : (
        <>
          <PageHead crumb="Directory / Customers" title="Customers">
            <button onClick={() => edit({})}>New customer</button>
          </PageHead>
          <input
            id="search"
            aria-label="Search customers"
            className="mb-3 w-64"
            placeholder="Search customers"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {shown.length ? (
            <table className="w-full">
              <tbody>
                {shown.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <button className="ghost" onClick={() => setOpenId(x.id)}>
                        {x.name}
                      </button>
                    </td>
                    <td>{x.phone}</td>
                    <td>{x.email}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>
              {customers.length
                ? "No customers match this search."
                : "No customers yet. Choose New customer to add one."}
            </Empty>
          )}
        </>
      )}
      {form && (
        <Drawer
          title={form.id ? "Edit customer" : "New customer"}
          dirty={dirty}
          onClose={() => setForm(null)}
          onSave={save}
        >
          {FIELDS.map((f) => (
            <label key={f} className="capitalize">
              {f}
              <input
                className="block w-full"
                required={f === "name"}
                type={f === "email" ? "email" : "text"}
                value={form[f] ?? ""}
                onChange={(e) => {
                  setDirty(true);
                  setForm({ ...form, [f]: e.target.value });
                }}
              />
            </label>
          ))}
        </Drawer>
      )}
    </>
  );
}
