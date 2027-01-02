import { usDate } from "./ui";
import ImportCustomers from "./ImportCustomers";
import { useEffect, useState } from "react";
import { Notes } from "./CRM";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { BackButton, customerName, Drawer, Empty, invoiceNumber, orderNumber, PageHead } from "./ui";

type Row = Record<string, any>;
type Props = {
  preset: { n: number; tab: string; open?: number };
  customers: Row[];
  invoices: Row[];
  jobs: Row[];
  biz: Row;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  start: (tab: "Invoices" | "Jobs", cust: string) => void;
};
const FIELDS = ["name", "company", "phone", "email", "address"] as const;

export default function Customers({ preset,
  customers,
  invoices,
  jobs,
  biz,
  run,
  start,
}: Props) {
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  useEffect(() => { if (preset.tab === "Customers" && preset.open) setOpenId(preset.open); }, [preset]);
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<Row | null>(null);
  const [dirty, setDirty] = useState(false);
  const c = customers.find((x) => x.id === openId);
  const related = (rows: Row[]) => rows.filter((r) => r.customer_id === c?.id);
  const edit = (row: Row) => {
    setDirty(false);
    setForm(row);
  };
  const save = async () => {
    const values = FIELDS.map((f) => String(form![f] ?? "").trim());
    const ok = await run(() => {
      if (!values[0])
        return Promise.reject(new Error("Enter a customer name."));
      if (values[0].length > 150) return Promise.reject(new Error("Customer name is too long."));
      const phone = values[2].replace(/\D/g, "");
      if (phone && phone.length !== 10) return Promise.reject(new Error("Phone number must contain exactly 10 digits."));
      const duplicate = customers.find((customer) =>
        customer.id !== form!.id &&
        ((phone && String(customer.phone ?? "").replace(/\D/g, "") === phone) ||
         (values[3].trim() && String(customer.email ?? "").trim().toLowerCase() === values[3].trim().toLowerCase())),
      );
      if (duplicate) return Promise.reject(new Error("A customer with this phone or email already exists."));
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
            <BackButton onClick={() => setOpenId(null)} />
            <button className="ghost" onClick={() => edit(c)}>
              Edit
            </button>
            <button
              className="ghost"
              onClick={() => start("Jobs", String(c.id))}
            >
              New order
            </button>
            <button className="ghost text-(--danger)" onClick={async () => {
              if (!(await ask(`Delete ${c.name}? Existing orders and invoices will be preserved.`, { kind: "warning" }))) return;
              await run(async () => {
                await invoke("query", { sql: "UPDATE jobs SET customer_id=NULL WHERE customer_id=?", params: [c.id] });
                await invoke("query", { sql: "UPDATE invoices SET customer_id=NULL WHERE customer_id=?", params: [c.id] });
                await invoke("query", { sql: "DELETE FROM customers WHERE id=?", params: [c.id] });
              }, "Customer deleted.");
              setOpenId(null);
            }}>Delete</button>
          </PageHead>
          <div className="card mb-3">
            {[c.company, c.phone, c.email, c.address].filter(Boolean).join(" · ") ||
              "No contact details yet."}
          </div>
          <div className="card">
            <h3 className="font-semibold">History</h3>
            {related(invoices).filter((v) => !v.voided_at).map((v) => (
              <p key={`i${v.id}`}>
                  {invoiceNumber(v)}, {usDate(v.date)}: {new Intl.NumberFormat(biz.locale || "en-US", { style: "currency", currency: biz.currency || "USD" }).format(v.total / 100)}
              </p>
            ))}
            {related(jobs).map((j) => (
              <p key={`j${j.id}`}>
                {orderNumber(j)}, {usDate(j.date)}: {j.status === "Completed" ? "Done" : !j.status || j.status === "Created" ? "New" : j.status}
              </p>
            ))}
            {!related(invoices).length && !related(jobs).length && (
              <p>Nothing recorded yet.</p>
            )}
          </div>
          <Notes id={c.id} run={run} />
        </>
      ) : (
        <>
          <PageHead crumb="Directory / Customers" title="Customers">
            <button onClick={() => edit({})}>New customer</button>
          </PageHead>
          <details className="mb-3">
            <summary className="cursor-pointer text-(--muted)">Import customers from CSV</summary>
            <ImportCustomers customers={customers} run={run} />
          </details>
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
                  <tr
                    key={x.id}
                    className="cursor-pointer"
                    tabIndex={0}
                    onClick={() => setOpenId(x.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setOpenId(x.id);
                      }
                    }}
                  >
                    <td>
                      <button className="ghost" onClick={() => setOpenId(x.id)}>{x.name}</button>
                    </td>
                    <td>{x.phone}</td>
                    <td>{x.email}</td>
                    <td>{x.address}</td>
                    <td onClick={(event) => event.stopPropagation()}><button className="ghost" onClick={() => start("Jobs", String(x.id))}>New order</button></td>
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
          {FIELDS.filter((f) => f !== "company").map((f) => (
            <label key={f} className="capitalize">
              {f}
              <input
                className="block w-full"
                required={f === "name"}
                type={f === "email" ? "email" : f === "phone" ? "tel" : "text"}
                maxLength={f === "phone" ? 20 : f === "name" ? 150 : f === "email" ? 254 : f === "address" ? 500 : 150}
                value={form[f] ?? ""}
                onChange={(e) => {
                  setDirty(true);
                  setForm({
                    ...form,
                    [f]: f === "phone"
                      ? e.target.value.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10)
                      : e.target.value,
                  });
                }}
              />
            </label>
          ))}
        </Drawer>
      )}
    </>
  );
}
