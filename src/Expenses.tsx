import { usDate } from "./ui";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { Drawer, Empty, PageHead, Pager, pageOf } from "./ui";

type Row = Record<string, any>;
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;

const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });

const money = (cents: number, currency = "USD", locale = "en-US") => {
  try {
    return new Intl.NumberFormat(locale || "en-US", {
      style: "currency",
      currency: /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD",
    }).format(cents / 100);
  } catch {
    return (cents / 100).toFixed(2);
  }
};

const monthInput = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

const monthRange = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  const start = `${year}-${String(m).padStart(2, "0")}-01`;
  const endDate = new Date(year, m, 0);
  const end = `${year}-${String(m).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}`;
  return [start, end];
};

export function ExpenseDrawer({
  expense,
  categories,
  jobs,
  jobId,
  biz,
  run,
  onClose,
}: {
  expense: Row;
  categories: Row[];
  jobs: Row[];
  jobId?: number;
  biz: Row;
  run: Run;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(expense.title || "");
  const [amount, setAmount] = useState(expense.amount ? (Number(expense.amount) / 100).toFixed(2) : "");
  const [date, setDate] = useState(expense.expense_date || new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState(expense.category_id ? String(expense.category_id) : "");
  const [paymentMethod, setPaymentMethod] = useState(expense.payment_method || "Cash");
  const [vendor, setVendor] = useState(expense.vendor || "");
  const [description, setDescription] = useState(expense.description || "");
  const [associatedJob, setAssociatedJob] = useState(expense.job_id ? String(expense.job_id) : jobId ? String(jobId) : "");
  const [receiptPath, setReceiptPath] = useState(expense.receipt_path || "");
  const [attachmentName, setAttachmentName] = useState(expense.receipt_path ? String(expense.receipt_path).split("/").pop() : "");
  const [dirty, setDirty] = useState(false);

  const save = async () => {
    const cents = Math.round(Number(amount || 0) * 100);
    return run(async () => {
      if (!title.trim()) throw new Error("Enter an expense title.");
      if (!Number.isFinite(cents) || cents <= 0) throw new Error("Expense amount must be greater than zero.");
      if (!date) throw new Error("Enter an expense date.");
      if (!categoryId) throw new Error("Choose an expense category.");
      const category = categories.find((item) => Number(item.id) === Number(categoryId));
      if (!category || !category.is_active) throw new Error("Choose an active expense category.");
      if (associatedJob) {
        const validJob = jobs.find((item) => Number(item.id) === Number(associatedJob));
        if (!validJob) throw new Error("Choose a valid order.");
      }
      const params = [title.trim(), cents, date, Number(categoryId), paymentMethod, vendor.trim(), description.trim(), associatedJob ? Number(associatedJob) : null, receiptPath, new Date().toISOString()];
      if (expense.id) {
        await q("UPDATE expenses SET date=?,label=?,title=?,amount=?,expense_date=?,category_id=?,payment_method=?,vendor=?,description=?,job_id=?,receipt_path=?,updated_at=? WHERE id=?", [date, title.trim(), ...params, expense.id]);
      } else {
        await q("INSERT INTO expenses(date,label,title,amount,expense_date,category_id,payment_method,vendor,description,job_id,receipt_path,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", [date, title.trim(), title.trim(), cents, date, Number(categoryId), paymentMethod, vendor.trim(), description.trim(), associatedJob ? Number(associatedJob) : null, receiptPath, params[9], params[9]]);
      }
    }, expense.id ? "Expense updated." : "Expense added.");
  };

  const chooseReceipt = async () => {
    const file = await open({
      multiple: false,
      filters: [{ name: "Receipts", extensions: ["pdf", "png", "jpg", "jpeg"] }],
    });
    if (!file) return;
    const path = await invoke<string>("save_receipt", { source: String(file) });
    setReceiptPath(path);
    setAttachmentName(String(path).split("/").pop() || "Receipt");
    setDirty(true);
  };

  const remove = async () => {
    if (!expense.id) return;
    if (!(await ask(`Delete expense "${expense.title}"?`, { kind: "warning" }))) return;
    await run(() => q("DELETE FROM expenses WHERE id=?", [expense.id]), "Expense deleted.");
  };

  return (
    <Drawer title={expense.id ? "Edit expense" : "Add expense"} dirty={dirty} onClose={onClose} onSave={save}>
      <label>Expense title *<input required maxLength={150} className="block w-full" value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} /></label>
      <label>Amount *<input required type="number" min="0.01" step="0.01" className="block w-full" value={amount} onChange={(e) => { setAmount(e.target.value); setDirty(true); }} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Expense date *<input required type="date" className="block w-full" value={date} onChange={(e) => { setDate(e.target.value); setDirty(true); }} /></label>
        <label>Category *<select required className="block w-full" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setDirty(true); }}>
          <option value="">Choose category</option>
          {categories.filter((category) => category.is_active || String(category.id) === categoryId).map((category) => <option key={category.id} value={String(category.id)}>{category.name}{category.is_active ? "" : " (archived)"}</option>)}
        </select></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Payment method<select className="block w-full" value={paymentMethod} onChange={(e) => { setPaymentMethod(e.target.value); setDirty(true); }}>
          {["Cash", "Bank transfer", "Credit card", "Debit card", "Other"].map((method) => <option key={method}>{method}</option>)}
        </select></label>
        <label>Vendor / recipient<input maxLength={150} className="block w-full" value={vendor} onChange={(e) => { setVendor(e.target.value); setDirty(true); }} /></label>
      </div>
      <label>Associated order<select className="block w-full" value={associatedJob} onChange={(e) => { setAssociatedJob(e.target.value); setDirty(true); }}>
        <option value="">No associated order</option>
        {jobs.map((job) => <option key={job.id} value={String(job.id)}>{job.order_number || `ORD-${job.id}`} · {job.customer?.split("\n")[0] || `Order ${job.id}`}</option>)}
      </select></label>
      <label>Description / notes<textarea maxLength={2000} rows={3} className="block w-full" value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} /></label>
      <div className="rounded-(--radius) border border-(--line) p-3">
        <p className="text-sm font-semibold">Receipt attachment</p>
        {receiptPath ? <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="ghost" onClick={() => void run(() => invoke("open_receipt", { relativePath: receiptPath }), "Receipt opened.")}>Open {attachmentName}</button>
          <button type="button" className="ghost" onClick={() => { setReceiptPath(""); setAttachmentName(""); setDirty(true); }}>Remove</button>
        </div> : <button type="button" className="ghost mt-2" onClick={chooseReceipt}>Choose receipt</button>}
        <p className="mt-2 text-xs text-(--muted)">PDF, PNG or JPEG, up to 10 MB.</p>
      </div>
      {expense.id && <button type="button" className="ghost text-(--danger)" onClick={remove}>Delete expense</button>}
    </Drawer>
  );
}

function CategoryDrawer({ category, run, onClose }: { category: Row; run: Run; onClose: () => void }) {
  const [name, setName] = useState(category.name || "");
  const [description, setDescription] = useState(category.description || "");
  const [active, setActive] = useState(category.id ? Boolean(category.is_active) : true);
  const [dirty, setDirty] = useState(false);
  const save = async () => {
    await run(async () => {
      if (!name.trim()) throw new Error("Enter a category name.");
      if (category.id) {
        await q("UPDATE expense_categories SET name=?,description=?,is_active=?,updated_at=? WHERE id=?", [name.trim(), description.trim(), active ? 1 : 0, new Date().toISOString(), category.id]);
      } else {
        await q("INSERT INTO expense_categories(name,description,is_default,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?)", [name.trim(), description.trim(), 0, active ? 1 : 0, new Date().toISOString(), new Date().toISOString()]);
      }
    }, category.id ? "Category updated." : "Category added.");
  };
  return (
    <Drawer title={category.id ? "Edit category" : "New category"} dirty={dirty} onClose={onClose} onSave={save}>
      <label>Name *<input required maxLength={100} className="block w-full" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></label>
      <label>Description<textarea maxLength={500} rows={3} className="block w-full" value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => { setActive(e.target.checked); setDirty(true); }} />Category active</label>
    </Drawer>
  );
}

export default function Expenses({ expenses, categories, jobs, invoices, payments, biz, run }: { expenses: Row[]; categories: Row[]; jobs: Row[]; invoices: Row[]; payments: Row[]; biz: Row; run: Run }) {
  const [tab, setTab] = useState("Overview");
  const [month, setMonth] = useState(monthInput());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [vendorFilter, setVendorFilter] = useState("");
  const [sort, setSort] = useState("date");
  const [page, setPage] = useState(0);
  const [editingExpense, setEditingExpense] = useState<Row | null>(null);
  const [editingCategory, setEditingCategory] = useState<Row | null>(null);

  const currency = biz.currency || "USD";
  const locale = biz.locale || "en-US";
  const [start, end] = monthRange(month);
  const monthExpenses = expenses.filter((expense) => expense.expense_date >= start && expense.expense_date <= end);
  const previous = (() => {
    const [year, m] = month.split("-").map(Number);
    return monthInput(new Date(year, m - 2, 1));
  })();
  const [previousStart, previousEnd] = monthRange(previous);
  const previousExpenses = expenses.filter((expense) => expense.expense_date >= previousStart && expense.expense_date <= previousEnd);
  const currentTotal = monthExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const previousTotal = previousExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const change = previousTotal > 0 ? ((currentTotal - previousTotal) / previousTotal) * 100 : currentTotal > 0 ? 100 : 0;

  const categoryTotals = useMemo<Array<Row & { total: number }>>(
    () => categories.map((category) => ({
      ...category,
      total: monthExpenses.filter((expense) => Number(expense.category_id) === Number(category.id)).reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
    })).filter((category) => category.total > 0).sort((a, b) => b.total - a.total),
    [categories, monthExpenses],
  );
  const highestCategory = categoryTotals[0] || null;
  const monthlyTotals = useMemo(() => {
    const [year, m] = month.split("-").map(Number);
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(year, m - 1 - (5 - index), 1);
      const key = monthInput(date);
      const [rangeStart, rangeEnd] = monthRange(key);
      return {
        key,
        label: date.toLocaleDateString(locale, { month: "short" }),
        total: expenses.filter((expense) => expense.expense_date >= rangeStart && expense.expense_date <= rangeEnd).reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
      };
    });
  }, [month, expenses, locale]);
  const averageMonthly = monthlyTotals.reduce((sum, item) => sum + item.total, 0) / (monthlyTotals.length || 1);

  const filtered = expenses.filter((expense) => {
    const matchesSearch = `${expense.title} ${expense.vendor}`.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = !categoryFilter || String(expense.category_id) === categoryFilter;
    const matchesPayment = !paymentFilter || expense.payment_method === paymentFilter;
    const matchesVendor = !vendorFilter || String(expense.vendor || "").toLowerCase().includes(vendorFilter.toLowerCase());
    const matchesFrom = !from || expense.expense_date >= from;
    const matchesTo = !to || expense.expense_date <= to;
    return matchesSearch && matchesCategory && matchesPayment && matchesVendor && matchesFrom && matchesTo;
  }).sort((a, b) => sort === "amount" ? Number(b.amount) - Number(a.amount) : String(b.expense_date).localeCompare(String(a.expense_date)));

  const exportExpenses = async () => {
    const dir = await open({ directory: true, title: "Choose expense export folder" });
    if (!dir) return;
    await run(() => invoke("export_expenses_csv", { dir: String(dir), from: from || "0000-00-00", to: to || "9999-12-31" }), "Expense CSV exported.");
  };

  const exportReportPdf = async () => {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "pt", format: [226.772, 841.89], orientation: "portrait" });
    let y = 28;
    pdf.setFont("helvetica", "bold").setFontSize(13).text("OfficeDesk Expense Report", 28, y);
    y += 20;
    pdf.setFont("helvetica", "normal").setFontSize(9);
    pdf.text(`Period: ${start} to ${end}`, 28, y); y += 16;
    pdf.text(`Total expenses: ${money(currentTotal, currency, locale)}`, 28, y); y += 16;
    pdf.text(`Previous month: ${money(previousTotal, currency, locale)}`, 28, y); y += 16;
    pdf.text(`Highest category: ${highestCategory?.name || "None"}`, 28, y); y += 20;
    pdf.setFont("helvetica", "bold").text("Expenses by category", 28, y); y += 14;
    pdf.setFont("helvetica", "normal");
    categoryTotals.forEach((category) => {
      if (y > 820) { pdf.addPage([226.772, 841.89], "portrait"); y = 28; }
      pdf.text(`${category.name}: ${money(category.total, currency, locale)}`, 28, y); y += 13;
    });
    await run(() => invoke("save_pdf", { name: `Expense-Report-${month}.pdf`, data: Array.from(new Uint8Array(pdf.output("arraybuffer"))) }), "Expense report PDF saved.");
  };

  const maxTrend = Math.max(...monthlyTotals.map((item) => item.total), 1);

  return (
    <>
      <PageHead crumb="Work / Expenses" title="Expenses">
        <button onClick={() => setEditingExpense({})}>Add expense</button>
      </PageHead>
      <div className="mb-4 flex flex-wrap gap-2">
        {["Overview", "All Expenses", "Categories", "Reports"].map((item) => (
          <button key={item} type="button" className={tab === item ? "" : "ghost"} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>

      {tab === "Overview" && (
        <div>
          <div className="mb-4 flex items-center gap-3"><label className="text-sm">Reporting month<input type="month" className="ml-2" value={month} onChange={(e) => setMonth(e.target.value)} /></label></div>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card"><p className="text-xs text-(--muted)">This month</p><strong className="text-xl">{money(currentTotal, currency, locale)}</strong></div>
            <div className="card"><p className="text-xs text-(--muted)">Last month</p><strong className="text-xl">{money(previousTotal, currency, locale)}</strong></div>
            <div className="card"><p className="text-xs text-(--muted)">Monthly change</p><strong className="text-xl">{currentTotal === 0 && previousTotal === 0 ? "0%" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`}</strong></div>
            <div className="card"><p className="text-xs text-(--muted)">Highest category</p><strong className="text-base">{highestCategory?.name || "None"}</strong></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <h3 className="mb-3 font-semibold">Monthly expense trend</h3>
              <div className="flex h-40 items-end gap-2">
                {monthlyTotals.map((item) => <div key={item.key} className="flex flex-1 flex-col items-center justify-end gap-1">
                  <div className="w-full rounded-t bg-(--brand)" style={{ height: `${item.total > 0 ? Math.max(4, (item.total / maxTrend) * 120) : 0}px` }} title={money(item.total, currency, locale)} />
                  <span className="text-[10px] text-(--muted)">{item.label}</span>
                </div>)}
              </div>
              <p className="mt-3 text-xs text-(--muted)">Average: {money(Math.round(averageMonthly), currency, locale)} / month</p>
            </div>
            <div className="card">
              <h3 className="mb-3 font-semibold">Expense breakdown</h3>
              {categoryTotals.length ? categoryTotals.map((category) => <button type="button" key={category.id} className="row" onClick={() => { setCategoryFilter(String(category.id)); setTab("All Expenses"); }}>
                <span className="flex-1">{category.name}</span><strong>{money(category.total, currency, locale)}</strong>
              </button>) : <p className="text-sm text-(--muted)">No expenses in this month.</p>}
            </div>
          </div>
          <div className="card mt-4">
            <h3 className="mb-2 font-semibold">Recent expenses</h3>
            {monthExpenses.length ? monthExpenses.slice(0, 8).map((expense) => <button type="button" key={expense.id} className="row" onClick={() => setEditingExpense(expense)}>
              <span className="flex-1">{expense.title}<small>{expense.category_name || "Uncategorized"} · {usDate(expense.expense_date)}{expense.vendor ? ` · ${expense.vendor}` : ""}</small></span>
              <strong>{money(expense.amount, currency, locale)}</strong>
            </button>) : <p className="text-sm text-(--muted)">No expenses recorded yet.</p>}
          </div>
        </div>
      )}

      {tab === "All Expenses" && (
        <div>
          <div className="mb-3 flex flex-wrap gap-2">
            <input aria-label="Search expenses" placeholder="Search title or vendor" className="w-64" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            <select aria-label="Filter category" value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setPage(0); }}>
              <option value="">All categories</option>
              {categories.map((category) => <option key={category.id} value={String(category.id)}>{category.name}{category.is_active ? "" : " (archived)"}</option>)}
            </select>
            <select aria-label="Filter payment method" value={paymentFilter} onChange={(e) => { setPaymentFilter(e.target.value); setPage(0); }}>
              <option value="">All methods</option>
              {["Cash", "Bank transfer", "Credit card", "Debit card", "Other"].map((method) => <option key={method}>{method}</option>)}
            </select>
            <input aria-label="Filter vendor" placeholder="Vendor" value={vendorFilter} onChange={(e) => { setVendorFilter(e.target.value); setPage(0); }} />
            <input aria-label="From date" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} />
            <input aria-label="To date" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} />
            <select aria-label="Sort expenses" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="date">Newest date</option>
              <option value="amount">Highest amount</option>
            </select>
            <button type="button" className="ghost" onClick={exportExpenses}>Export CSV</button>
          </div>
          {filtered.length ? <div className="card">{pageOf(filtered, page).map((expense) => <button type="button" key={expense.id} className="row" onClick={() => setEditingExpense(expense)}>
            <span className="flex-1">{expense.title}<small>{expense.category_name || "Uncategorized"} · {usDate(expense.expense_date)}{expense.vendor ? ` · ${expense.vendor}` : ""}{expense.job_id ? ` · Order ${expense.job_id}` : ""}</small></span>
            <strong>{money(expense.amount, currency, locale)}</strong>
          </button>)}</div> : <Empty>No expenses match these filters.</Empty>}
          <Pager total={filtered.length} page={page} setPage={setPage} />
        </div>
      )}

      {tab === "Categories" && (
        <div>
          <PageHead crumb="Expenses / Categories" title="Expense categories">
            <button onClick={() => setEditingCategory({})}>New category</button>
          </PageHead>
          {categories.length ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{categories.map((category) => {
            const total = expenses.filter((expense) => Number(expense.category_id) === Number(category.id)).reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
            return <button type="button" key={category.id} className="tile text-left" onClick={() => setEditingCategory(category)}>
              <span className="flex w-full items-center justify-between gap-2"><strong>{category.name}</strong>{category.is_active ? null : <small>Archived</small>}</span>
              {category.description && <span className="text-sm text-(--muted)">{category.description}</span>}
              <strong className="mt-2">{money(total, currency, locale)} total</strong>
            </button>;
          })}</div> : <Empty>No categories configured.</Empty>}
        </div>
      )}

      {tab === "Reports" && (
        <div>
          <div className="mb-4 flex flex-wrap gap-3">
            <label className="text-sm">From<input type="date" className="ml-2" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-sm">To<input type="date" className="ml-2" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button type="button" className="ghost" onClick={exportExpenses}>Export expense CSV</button>
            <button type="button" onClick={exportReportPdf}>Export PDF report</button>
          </div>
          <FinancialReport expenses={expenses} categories={categories} payments={payments} invoices={invoices} from={from || start} to={to || end} currency={currency} locale={locale} />
        </div>
      )}

      {editingExpense && <ExpenseDrawer expense={editingExpense} categories={categories} jobs={jobs} biz={biz} run={run} onClose={() => { setEditingExpense(null); }} />}
      {editingCategory && <CategoryDrawer category={editingCategory} run={run} onClose={() => setEditingCategory(null)} />}
    </>
  );
}

function FinancialReport({ expenses, categories, payments, invoices, from, to, currency, locale }: { expenses: Row[]; categories: Row[]; payments: Row[]; invoices: Row[]; from: string; to: string; currency: string; locale: string }) {
  const expenseRows = expenses.filter((expense) => expense.expense_date >= from && expense.expense_date <= to);
  const paymentRows = payments.filter((payment) => String(payment.date || "") >= from && String(payment.date || "") <= to);
  const invoiceRows = invoices.filter((invoice) => !invoice.voided_at && String(invoice.date || "") >= from && String(invoice.date || "") <= to);
  const invoiced = invoiceRows.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  const received = paymentRows.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const outstanding = invoiceRows.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paid || 0)), 0);
  const expenseTotal = expenseRows.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const cashMovement = received - expenseTotal;
  const operatingResult = invoiced - expenseTotal;
  const breakdown = categories.map((category) => ({
    name: category.name,
    total: expenseRows.filter((expense) => Number(expense.category_id) === Number(category.id)).reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
  })).filter((item) => item.total > 0).sort((a, b) => b.total - a.total);
  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card"><p className="text-xs text-(--muted)">Invoiced revenue</p><strong>{money(invoiced, currency, locale)}</strong></div>
        <div className="card"><p className="text-xs text-(--muted)">Payments received</p><strong>{money(received, currency, locale)}</strong></div>
        <div className="card"><p className="text-xs text-(--muted)">Outstanding invoices</p><strong>{money(outstanding, currency, locale)}</strong></div>
        <div className="card"><p className="text-xs text-(--muted)">Recorded expenses</p><strong>{money(expenseTotal, currency, locale)}</strong></div>
      </div>
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <div className="card"><p className="text-xs text-(--muted)">Estimated cash movement</p><strong className="text-xl">{money(cashMovement, currency, locale)}</strong><p className="mt-2 text-xs text-(--muted)">Payments received minus recorded expenses. Not accounting profit.</p></div>
        <div className="card"><p className="text-xs text-(--muted)">Estimated operating result</p><strong className="text-xl">{money(operatingResult, currency, locale)}</strong><p className="mt-2 text-xs text-(--muted)">Invoiced revenue minus recorded expenses. Available data, not formal accounting or tax reporting.</p></div>
      </div>
      <div className="card">
        <h3 className="mb-3 font-semibold">Expense breakdown</h3>
        {breakdown.length ? breakdown.map((item) => <div key={item.name} className="row"><span className="flex-1">{item.name}</span><strong>{money(item.total, currency, locale)}</strong></div>) : <p className="text-sm text-(--muted)">No expenses in this period.</p>}
      </div>
    </div>
  );
}
