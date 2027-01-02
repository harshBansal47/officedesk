import TopBar from "./TopBar";
import Today from "./Today";
import ExcelSync from "./ExcelSync";
import SheetsSync from "./SheetsSync";
import { useCallback, useEffect, useState, useRef, FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";

import Jobs from "./Jobs";
import Invoices from "./Invoices";
import Customers from "./Customers";
import Services from "./Services";
import Technicians from "./Technicians";
import Expenses from "./Expenses";
import { dirtyKeys, PageHead, useDirty } from "./ui";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LICENSE_REQUIRED, LicenseActivationScreen, useLicense } from "./license";

type Row = Record<string, any>;
const readBusinessImage = (file: File) => new Promise<string>((resolve, reject) => {
  if (!["image/png", "image/jpeg"].includes(file.type)) return reject(new Error("Choose a PNG or JPEG image."));
  if (file.size > 2 * 1024 * 1024) return reject(new Error("Image must be 2 MB or smaller."));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("Could not read that image."));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(file);
});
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
const CURRENCIES = [
  ["AED","AED - UAE Dirham"],["ARS","ARS - Argentine Peso"],["AUD","AUD - Australian Dollar"],["BDT","BDT - Bangladeshi Taka"],["BGN","BGN - Bulgarian Lev"],["BHD","BHD - Bahraini Dinar"],["BND","BND - Brunei Dollar"],["BRL","BRL - Brazilian Real"],["CAD","CAD - Canadian Dollar"],["CHF","CHF - Swiss Franc"],["CLP","CLP - Chilean Peso"],["CNY","CNY - Chinese Yuan"],["COP","COP - Colombian Peso"],["CZK","CZK - Czech Koruna"],["DKK","DKK - Danish Krone"],["EGP","EGP - Egyptian Pound"],["EUR","EUR - Euro"],["GBP","GBP - British Pound"],["GEL","GEL - Georgian Lari"],["GHS","GHS - Ghanaian Cedi"],["HKD","HKD - Hong Kong Dollar"],["HUF","HUF - Hungarian Forint"],["IDR","IDR - Indonesian Rupiah"],["ILS","ILS - Israeli Shekel"],["INR","INR - Indian Rupee"],["IQD","IQD - Iraqi Dinar"],["ISK","ISK - Icelandic Krona"],["JPY","JPY - Japanese Yen"],["JOD","JOD - Jordanian Dinar"],["KES","KES - Kenyan Shilling"],["KRW","KRW - South Korean Won"],["KWD","KWD - Kuwaiti Dinar"],["LKR","LKR - Sri Lankan Rupee"],["MAD","MAD - Moroccan Dirham"],["MXN","MXN - Mexican Peso"],["MYR","MYR - Malaysian Ringgit"],["NGN","NGN - Nigerian Naira"],["NOK","NOK - Norwegian Krone"],["NPR","NPR - Nepalese Rupee"],["NZD","NZD - New Zealand Dollar"],["OMR","OMR - Omani Rial"],["PHP","PHP - Philippine Peso"],["PKR","PKR - Pakistani Rupee"],["PLN","PLN - Polish Zloty"],["QAR","QAR - Qatari Riyal"],["RON","RON - Romanian Leu"],["RUB","RUB - Russian Ruble"],["SAR","SAR - Saudi Riyal"],["SEK","SEK - Swedish Krona"],["SGD","SGD - Singapore Dollar"],["THB","THB - Thai Baht"],["TRY","TRY - Turkish Lira"],["TWD","TWD - New Taiwan Dollar"],["UAH","UAH - Ukrainian Hryvnia"],["USD","USD - US Dollar"],["VND","VND - Vietnamese Dong"],["ZAR","ZAR - South African Rand"],
] as const;
const TABS = ["Today", "Invoices", "Jobs", "Customers", "Services", "Staff", "Expenses", "Settings"] as const;

export default function App() {
  const { license, key: licenseKey, setKey: setLicenseKey, name: licenseName, setName: setLicenseName, busy: licenseBusy, msg: licenseMsg, activate } = useLicense();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Today");
  const [data, setData] = useState({
    customers: [] as Row[],
    services: [] as Row[],
    technicians: [] as Row[],
    invoices: [] as Row[],
    payments: [] as Row[],
    expenses: [] as Row[],
    expenseCategories: [] as Row[],
    biz: {} as Row,
    jobs: [] as Row[],
  });
  const [msg, setMsg] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [newSignal, setNewSignal] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [preset, setPreset] = useState<{ n: number; tab: string; cust: string; view?: number; open?: number }>({ n: 0, tab: "", cust: "" });
  const [bizDirty, setBizDirty] = useState(false);
  const [businessImages, setBusinessImages] = useState({ logo: "", signature: "" });
  useDirty("settings", bizDirty);
  useEffect(() => {
    setBusinessImages({ logo: data.biz.logo_data || "", signature: data.biz.signature_data || "" });
  }, [data.biz.logo_data, data.biz.signature_data]);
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

  const go = useCallback((next: (typeof TABS)[number], extra: { view?: number; open?: number } = {}) => {
    setTab(next);
    setPreset((p) => ({ n: p.n + 1, tab: next, cust: "", ...extra }));
  }, []);

  // After the first load, only rows that changed are read again.
  const cache = useRef<Record<string, Row[]> | null>(null);
  const loading_ = useRef(Promise.resolve());
  const load = useCallback((force = false) => {
    const next = loading_.current.catch(() => {}).then(async () => {
      try {
        setLoadError("");
        if (force) {
          await q("DELETE FROM temp.changed");
          const [customers, invoices, payments, jobs, services, technicians, expenses, expenseCategories, biz] = await Promise.all([
            q("SELECT * FROM customers ORDER BY name"),
            q("SELECT * FROM invoices ORDER BY id DESC"),
            q("SELECT * FROM payments ORDER BY date DESC,id DESC"),
            q("SELECT j.*, t.signature_data AS technician_profile_signature, i.id AS invoice_id, i.total AS invoice_total, i.paid AS invoice_paid, i.voided_at AS invoice_voided_at FROM jobs j LEFT JOIN technicians t ON t.id=j.technician_id LEFT JOIN invoices i ON i.job_id=j.id ORDER BY j.id DESC"),
            q("SELECT * FROM services ORDER BY name"),
            q("SELECT * FROM technicians ORDER BY name"),
            q("SELECT e.*, c.name AS category_name FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id ORDER BY e.expense_date DESC,e.id DESC"),
            q("SELECT * FROM expense_categories ORDER BY is_active DESC,name"),
            q("SELECT * FROM business"),
          ]);
          cache.current = { customers, invoices, payments, jobs, expenses, expenseCategories };
          setData({ customers, services, technicians, invoices, payments, expenses, expenseCategories, biz: biz[0], jobs });
          return;
        }
        const changed = await q("DELETE FROM temp.changed RETURNING tbl,id");
        const merge = async (name: string, sql: string, order: (x: Row, y: Row) => number) => {
          const old = cache.current?.[name];
          const ids = new Set(changed.filter((r) => r.tbl === name).map((r) => r.id));
          if (old && !ids.size) return old;
          if (!old) return (await q(sql)).sort(order);
          const rows = await q(`SELECT * FROM (${sql}) WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify([...ids])]);
          return old.filter((r) => !ids.has(r.id)).concat(rows).sort(order);
        };
        const newest = (x: Row, y: Row) => y.id - x.id;
        const customers = await merge("customers", "SELECT * FROM customers", (x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
        const invoices = await merge("invoices", "SELECT * FROM invoices", newest);
        const payments = await merge("payments", "SELECT * FROM payments", newest);
        const jobs = await merge("jobs", "SELECT j.*, t.signature_data AS technician_profile_signature, i.id AS invoice_id, i.total AS invoice_total, i.paid AS invoice_paid, i.voided_at AS invoice_voided_at FROM jobs j LEFT JOIN technicians t ON t.id=j.technician_id LEFT JOIN invoices i ON i.job_id=j.id", newest);
        const [services, technicians, biz] = await Promise.all([q("SELECT * FROM services ORDER BY name"), q("SELECT * FROM technicians ORDER BY name"), q("SELECT * FROM business")]);
        const expenses = await merge("expenses", "SELECT e.*, c.name AS category_name FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id", newest);
        const expenseCategories = await merge("expense_categories", "SELECT * FROM expense_categories", (x, y) => String(x.name).localeCompare(String(y.name)));
        cache.current = { customers, invoices, payments, jobs, expenses, expenseCategories };
        setData({ customers, services, technicians, invoices, payments, expenses, expenseCategories, biz: biz[0], jobs });
      } catch (e) {
        cache.current = null; // read everything again next time
        setLoadError(e instanceof Error ? e.message : String(e));
        throw e;
      }
    });
    loading_.current = next;
    return next;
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
  const refreshData = useCallback(async () => {
    if (refreshing) return;
    if (dirtyKeys.size) {
      setFailed(true);
      setMsg("Save or cancel your unsaved changes before refreshing.");
      return;
    }
    setRefreshing(true);
    setMsg("");
    setFailed(false);
    try {
      cache.current = null;
      await load(true);
      setMsg("Refreshed.");
    } catch (e) {
      setFailed(true);
      setMsg(`Could not refresh: ${e instanceof Error ? e.message : e}`);
    } finally {
      setRefreshing(false);
    }
  }, [load, refreshing]);
  useEffect(() => {
    if (license?.active) run(async () => {}).then(() => setLoading(false));
  }, [license?.active]);
  useEffect(() => {
    if (!msg || failed) return;
    const t = setTimeout(() => setMsg(""), 4000);
    return () => clearTimeout(t);
  }, [msg, failed]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "F5") {
        e.preventDefault();
        void refreshData();
        return;
      }
      if ((!e.ctrlKey && !e.metaKey) || document.querySelector("dialog[open]"))
        return;
      if (e.key === "j") {
        e.preventDefault();
        go("Jobs");
      }
      if (e.key === "k") {
        e.preventDefault();
        setTab("Customers");
        setTimeout(() => document.getElementById("search")?.focus());
      }
      if (e.key === "n") {
        e.preventDefault();
        go("Jobs");
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [refreshData]);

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
          "Replace ALL customers, services, orders, invoices and business details with this backup? Anything added since it was made will be removed. A safety copy is saved first.",
          { kind: "warning" },
        ))
      )
        throw new Error("Restore cancelled.");
      await invoke("restore", { path });
    cache.current = null;
    }, "Backup restored.");

  if (!license) {
    return <div className="p-8 text-(--muted)">Loading…</div>;
  }

  if (LICENSE_REQUIRED && !license.active) {
    return (
      <LicenseActivationScreen
        name={licenseName}
        setName={setLicenseName}
        licenseKey={licenseKey}
        setLicenseKey={setLicenseKey}
        busy={licenseBusy}
        msg={licenseMsg}
        onActivate={activate}
      />
    );
  }

  const found = data.customers.filter((c) =>
    `${c.name} ${c.phone} ${c.email}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  const groups = [
    ["Work", ["Today", "Jobs", "Invoices", "Expenses"]],
    ["Directory", ["Customers", "Services", "Staff"]],
    ["System", ["Settings"]],
  ] as const;
  const icons = {
    Today: "M3 11l9-8 9 8M5 10v11h14V10",
    Invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
    Jobs: "M4 7h16v13H4zM9 7V4h6v3M8 13l3 3 5-5",
    Customers: "M12 4a4 4 0 110 8 4 4 0 010-8zM4 21c0-8 16-8 16 0",
    Services: "M4 6h16M4 12h16M4 18h10",
    Staff: "M16 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8M20 8v6M17 11h6",
    Expenses: "M4 7h16v13H4zM8 11h8M8 15h5",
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
                </svg>{t === "Today" ? "Dashboard" : t === "Jobs" ? "Orders" : t}
              </button>
            ))}
          </div>
        ))}
        <p className="text-xs text-(--muted)">
          Ctrl/⌘+N: new order
          <br />
          Ctrl/⌘+K: find customer
        </p>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto p-5 print:overflow-visible">
        <TopBar data={data} go={go} onRefresh={() => void refreshData()} refreshing={refreshing} />
        {LICENSE_REQUIRED && license.name && <p className="no-print mb-2 text-xs text-(--muted)">Licensed to: {license.name}</p>}
        {loadError && (
          <div role="alert" className="no-print card mb-4 border-l-4 border-l-(--danger)">
            <p className="font-semibold">Could not load the latest data.</p>
            <p className="mt-1 text-sm text-(--muted)">{loadError}</p>
            <button type="button" className="mt-3" onClick={() => void refreshData()} disabled={refreshing}>
              Retry
            </button>
          </div>
        )}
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
        {tab === "Today" &&                 <Today data={data} run={run} go={go} />}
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
          <Jobs onGenerated={(open: number) => { setTab("Jobs"); setPreset((p) => ({ n: p.n + 1, tab: "Jobs", cust: "", open })); }} onBilled={(view: number) => { setTab("Invoices"); setPreset((p) => ({ n: p.n + 1, tab: "Invoices", cust: "", view })); }}
            preset={preset}
            customers={data.customers}
            services={data.services}
            technicians={data.technicians}
            jobs={data.jobs}
            expenses={data.expenses}
            expenseCategories={data.expenseCategories}
            taxRate={data.biz.tax_rate}
            biz={data.biz}
            run={run}
          />
        </div>

        <div hidden={tab !== "Customers"}>
          <Customers preset={preset}
            customers={data.customers}
            invoices={data.invoices}
            jobs={data.jobs}
            biz={data.biz}
            run={run}
            start={start}
          />
        </div>
        <div hidden={tab !== "Services"}>
          <Services services={data.services} biz={data.biz} run={run} />
        </div>

        <div hidden={tab !== "Staff"}>
          <Technicians technicians={data.technicians} jobs={data.jobs} run={run} />
        </div>
        <div hidden={tab !== "Expenses"}>
          <Expenses expenses={data.expenses} categories={data.expenseCategories} jobs={data.jobs} invoices={data.invoices} payments={data.payments} biz={data.biz} run={run} />
        </div>

        <div hidden={tab !== "Settings"}>
          <PageHead crumb="System / Settings" title="Business details" />
          <form
            key={JSON.stringify(data.biz)}
            className="card flex max-w-2xl flex-col gap-3"
            onInput={() => setBizDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              const f = Object.fromEntries(new FormData(e.currentTarget));
              run(
                () => {
                  const taxRate = Number(f.tax);
                  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100)
                    throw new Error("Tax rate must be between 0 and 100.");
                  return q("UPDATE business SET name=?, contact=?, tax_rate=?, address=?, email=?, phone=?, website=?, tax_id=?, owner_name=?, tax_name=?, currency=?, locale=?, payment_instructions=?, terms=?, logo_data=?, signature_data=?", [
                    String(f.name).trim(),
                    String(f.contact).trim(),
                    taxRate,
                    String(f.address).trim(),
                    String(f.email).trim(),
                    String(f.phone).trim(),
                    String(f.website).trim(),
                    String(f.tax_id).trim(),
                    String(f.owner_name).trim(),
                    String(f.tax_name).trim(),
                    String(f.currency).trim().toUpperCase(),
                    String(f.locale).trim(),
                    String(f.payment_instructions).trim(),
                    String(f.terms).trim(),
                    businessImages.logo,
                    businessImages.signature,
                  ]);
                },
                "Saved.",
              ).then((ok) => ok && setBizDirty(false));
            }}
          >
            <label>
              Business name
              <input
                name="name"
                className="block w-full"
                maxLength={150}
                defaultValue={data.biz.name}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Business address
              <textarea name="address" rows={3} maxLength={500} className="block w-full" defaultValue={data.biz.address} />
            </label>
            <label>
              Other contact details (optional)
              <textarea
                name="contact"
                rows={3}
                maxLength={500}
                className="block w-full"
                defaultValue={data.biz.contact}
              />
            </label>
            <label>Business email<input name="email" type="email" maxLength={254} className="block w-full" defaultValue={data.biz.email} /></label>
            <label>
              Business phone
              <input
                name="phone"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]{10}"
                maxLength={10}
                className="block w-full"
                defaultValue={data.biz.phone}
                onInput={(event) => {
                  event.currentTarget.value = event.currentTarget.value
                    .replace(/\D/g, "")
                    .slice(0, 10);
                }}
              />
            </label>
            <label>Website<input name="website" type="url" maxLength={500} className="block w-full" defaultValue={data.biz.website} placeholder="https://" /></label>
            <label>Business registration / tax ID<input name="tax_id" maxLength={50} className="block w-full" defaultValue={data.biz.tax_id} /></label>
            <label>Owner name<input name="owner_name" maxLength={100} className="block w-full" defaultValue={data.biz.owner_name} /></label>
            </div>
            <h3 className="mt-2 font-semibold">Tax and display format</h3>
            <label>Tax name<input name="tax_name" maxLength={50} className="block" defaultValue={data.biz.tax_name || "Tax"} /></label>
            <label>
              Default sales tax %
              <input
                name="tax"
                type="number"
                step="0.001"
                min="0"
                max="100"
                className="block"
                defaultValue={data.biz.tax_rate}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Currency (ISO code)
                <select name="currency" required className="block w-full" defaultValue={data.biz.currency || "USD"}>
                  {!CURRENCIES.some(([code]) => code === (data.biz.currency || "USD")) && (
                    <option value={data.biz.currency || "USD"}>{data.biz.currency || "USD"} - Other ISO currency</option>
                  )}
                  {CURRENCIES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </label>
              <label>Locale<input name="locale" maxLength={35} className="block w-full" defaultValue={data.biz.locale || "en-US"} placeholder="en-US" /></label>
            </div>
            <h3 className="mt-2 font-semibold">Invoice footer</h3>
            <label>Payment instructions / bank details<textarea name="payment_instructions" rows={3} maxLength={1000} className="block w-full" defaultValue={data.biz.payment_instructions} /></label>
            <label>Terms and conditions<textarea name="terms" rows={3} maxLength={2000} className="block w-full" defaultValue={data.biz.terms} /></label>
            <h3 className="mt-2 font-semibold">Invoice branding</h3>
            <p className="text-sm text-(--muted)">Images stay in this app’s local business database and backup. PNG or JPEG, up to 2 MB each. Transparent PNG is recommended for signatures.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-(--radius) border border-(--line) p-3">
                <label className="font-medium">Business logo<input type="file" accept="image/png,image/jpeg" className="mt-2 block w-full" onChange={async (e) => { const file = e.currentTarget.files?.[0]; if (!file) return; try { const logo = await readBusinessImage(file); setBusinessImages((current) => ({ ...current, logo })); setBizDirty(true); } catch (error) { setFailed(true); setMsg(error instanceof Error ? error.message : String(error)); } }} /></label>
                {businessImages.logo && <div className="mt-3 flex items-center gap-3"><img src={businessImages.logo} alt="Business logo preview" className="max-h-16 max-w-36 object-contain" /><button type="button" className="ghost" onClick={() => { setBusinessImages((current) => ({ ...current, logo: "" })); setBizDirty(true); }}>Remove logo</button></div>}
              </div>
              <div className="rounded-(--radius) border border-(--line) p-3">
                <label className="font-medium">Owner signature<input type="file" accept="image/png,image/jpeg" className="mt-2 block w-full" onChange={async (e) => { const file = e.currentTarget.files?.[0]; if (!file) return; try { const signature = await readBusinessImage(file); setBusinessImages((current) => ({ ...current, signature })); setBizDirty(true); } catch (error) { setFailed(true); setMsg(error instanceof Error ? error.message : String(error)); } }} /></label>
                {businessImages.signature && <div className="mt-3 flex items-center gap-3"><img src={businessImages.signature} alt="Owner signature preview" className="max-h-16 max-w-36 object-contain" /><button type="button" className="ghost" onClick={() => { setBusinessImages((current) => ({ ...current, signature: "" })); setBizDirty(true); }}>Remove signature</button></div>}
              </div>
            </div>
            <button>Save details</button>
          </form>
          <ExcelSync data={data} />
          <SheetsSync data={data} />
          <section className="card mt-4 max-w-md">
            <h3 className="font-semibold">Backup and restore</h3>
            <p className="mb-2 text-(--muted)">
              Restoring replaces every current record.
            </p>
            <div className="flex gap-2">
              <button onClick={backup}>Back up to folder</button>
              <button onClick={() => run(async () => {
                const dir = await open({ directory: true, title: "Choose a folder for the export" });
                if (!dir) throw new Error("No folder chosen.");
                await invoke("export_csv", { dir });
              }, "CSV files exported.")}>Export CSV</button>
              <button onClick={restore}>Restore a backup</button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
