import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { customerName, Drawer, Empty, PageHead } from "./ui";

type Row = Record<string, any>;
type Props = {
  customers: Row[];
  invoices: Row[];
  jobs: Row[];
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  start: (tab: "Invoices" | "Jobs", cust: string) => void;
};
const FIELDS = ["name", "company", "phone", "email", "address"] as const;

export default function Customers({
  customers,
  invoices,
  jobs,
  run,
  start,
}: Props) {
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<Row | null>(null);
  const [dirty, setDirty] = useState(false);
  const c = customers.find((x) => x.id === openId);
  const unique = c && customers.filter((x) => x.name === c.name).length === 1;
  const related = (rows: Row[]) =>
    unique ? rows.filter((r) => customerName(r.customer) === c.name) : [];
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
              sql: "UPDATE customers SET name=?,company=?,phone=?,email=?,address=? WHERE id=?",
              params: [...values, form!.id],
            }
          : {
              sql: "INSERT INTO customers(name,company,phone,email,address) VALUES(?,?,?,?,?)",
              params: values,
            },
      );
    }, "Customer saved.");
    if (ok) setForm(null);
  };
  const shown = customers.filter((x) =>
    `${x.name} ${x.company} ${x.phone} ${x.email} ${x.address}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const pageSize = 50;
  const pageCount = Math.ceil(shown.length / pageSize);
  const pageRows = shown.slice(page * pageSize, (page + 1) * pageSize);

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
            {[c.company, c.phone, c.email, c.address].filter(Boolean).join(" · ") ||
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
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
          />
          <p className="mb-2 text-sm text-(--muted)">
            {shown.length ? `Showing ${page * pageSize + 1}–${Math.min((page + 1) * pageSize, shown.length)} of ${shown.length} customers` : `${customers.length} customers total`}
          </p>
          {pageRows.length ? (
            <div className="overflow-x-auto rounded-(--radius)">
            <table className="w-full">
              <thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Address</th><th /></tr></thead>
              <tbody>
                {pageRows.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <button className="ghost" onClick={() => setOpenId(x.id)}>{x.name}</button>
                    </td>
                    <td>{x.phone}</td>
                    <td>{x.email}</td>
                    <td>{x.address}</td>
                    <td><button className="ghost" onClick={() => start("Jobs", String(x.id))}>New job</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : (
            <Empty>
              {customers.length
                ? "No customers match this search."
                : "No customers yet. Choose New customer to add one."}
            </Empty>
          )}
          {pageCount > 1 && <div className="mt-3 flex items-center justify-end gap-2">
            <button className="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
            <span className="text-sm text-(--muted)">Page {page + 1} of {pageCount}</span>
            <button className="ghost" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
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
                {f === "company" ? "Company" : f}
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
