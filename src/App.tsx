import { useCallback, useEffect, useState, FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";

import Jobs from "./Jobs";
import Invoices from "./Invoices";
import Customers from "./Customers";
import Services from "./Services";
import { dirtyKeys, PageHead, useDirty } from "./ui";
import { getCurrentWindow } from "@tauri-apps/api/window";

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
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [newSignal, setNewSignal] = useState(0);

  const [preset, setPreset] = useState({ n: 0, tab: "", cust: "" });
  const [bizDirty, setBizDirty] = useState(false);
  useDirty("settings", bizDirty);
  useEffect(() => {
    const off = getCurrentWindow().onCloseRequested(async (e) => {
      if (
        dirtyKeys.size &&
        !(await ask("Close and lose unsaved changes or drafts?", {
          kind: "warning",
        }))
      )
        e.preventDefault();
    });
    return () => {
      off.then((f) => f());
    };
  }, []);
  const start = (tab: "Invoices" | "Jobs", cust: string) => {
    setTab(tab);
    setPreset({ n: preset.n + 1, tab, cust });
  };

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
      setFailed(false);
      await fn();
      await load();
      setMsg(done);
      return true;
    } catch (e) {
      setFailed(true);
      setMsg(`Could not complete that: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  };
  useEffect(() => {
    run(async () => {}).then(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!msg || failed) return;
    const t = setTimeout(() => setMsg(""), 4000);
    return () => clearTimeout(t);
  }, [msg, failed]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((!e.ctrlKey && !e.metaKey) || document.querySelector("dialog[open]"))
        return;
      if (e.key === "k") {
        e.preventDefault();
        setTab("Customers");
        setTimeout(() => document.getElementById("search")?.focus());
      }
      if (e.key === "n") {
        e.preventDefault();
        setTab("Invoices");
        setNewSignal((n) => n + 1);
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
          "Replace ALL customers, services, jobs, invoices and business details with this backup? Anything added since it was made will be removed. A safety copy is saved first.",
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

  const groups = [
    ["Work", ["Invoices", "Jobs"]],
    ["Directory", ["Customers", "Services"]],
    ["System", ["Settings"]],
  ] as const;
  const icons = {
    Invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
    Jobs: "M4 7h16v13H4zM9 7V4h6v3M8 13l3 3 5-5",
    Customers: "M12 4a4 4 0 110 8 4 4 0 010-8zM4 21c0-8 16-8 16 0",
    Services: "M4 6h16M4 12h16M4 18h10",
    Settings: "M4 8h10M18 8h2M4 16h2M10 16h10M16 6v4M8 14v4",
  };

  return (
    <div className="flex h-screen print:h-auto">
      <nav
        aria-label="Main"
        className="no-print w-48 shrink-0 overflow-y-auto border-r border-(--line) bg-(--surface) p-3"
      >
        <p className="mb-4 truncate text-base font-bold text-(--brand)">
          {data.biz.name || "OfficeDesk"}
        </p>
        {groups.map(([label, items]) => (
          <div key={label} className="mb-3">
            <p className="mb-1 text-xs text-(--muted)">{label}</p>
            {items.map((t) => (
              <button
                key={t}
                className="nav"
                aria-current={tab === t ? "page" : undefined}
                onClick={() => setTab(t)}
              >
                <svg
                  aria-hidden
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d={icons[t]} />
                </svg>
                {t}
              </button>
            ))}
          </div>
        ))}
        <p className="text-xs text-(--muted)">
          Ctrl/⌘+N: new invoice
          <br />
          Ctrl/⌘+K: find customer
        </p>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto p-5 print:overflow-visible">
        {msg && (
          <div
            role={failed ? "alert" : "status"}
            className={`no-print card fixed right-4 bottom-4 z-10 max-w-sm border-l-4 ${failed ? "border-l-(--danger)" : "border-l-(--brand)"}`}
          >
            {msg}{" "}
            <button className="ghost ml-2" onClick={() => setMsg("")}>
              Dismiss
            </button>
          </div>
        )}
        <div hidden={tab !== "Invoices"}>
          <Invoices
            customers={data.customers}
            services={data.services}
            invoices={data.invoices}
            biz={data.biz}
            loading={loading}
            newSignal={newSignal}
            preset={preset}
            run={run}
          />
        </div>

        <div hidden={tab !== "Jobs"}>
          <Jobs
            preset={preset}
            customers={data.customers}
            services={data.services}
            jobs={data.jobs}
            taxRate={data.biz.tax_rate}
            run={run}
          />
        </div>

        <div hidden={tab !== "Customers"}>
          <Customers
            customers={data.customers}
            invoices={data.invoices}
            jobs={data.jobs}
            run={run}
            start={start}
          />
        </div>
        <div hidden={tab !== "Services"}>
          <Services services={data.services} run={run} />
        </div>

        <div hidden={tab !== "Settings"}>
          <PageHead crumb="System / Settings" title="Business details" />
          <form
            key={JSON.stringify(data.biz)}
            className="card flex max-w-md flex-col gap-2"
            onInput={() => setBizDirty(true)}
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
              ).then((ok) => ok && setBizDirty(false));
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
            <h3 className="mt-2 font-semibold">Tax</h3>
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
          <section className="card mt-4 max-w-md">
            <h3 className="font-semibold">Backup and restore</h3>
            <p className="mb-2 text-(--muted)">
              Restoring replaces every current record.
            </p>
            <div className="flex gap-2">
              <button onClick={backup}>Back up to folder</button>
              <button onClick={restore}>Restore a backup</button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
