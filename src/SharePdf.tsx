import { usDate } from "./ui";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { invoiceNumber, orderNumber } from "./ui";

type Row = Record<string, any>;
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });

async function build(kind: "invoice" | "job", id: number) {
  const { jsPDF } = await import("jspdf");
  const [biz] = await q("SELECT * FROM business");
  const [doc] = await q(kind === "invoice" ? "SELECT * FROM invoices WHERE id=?" : "SELECT * FROM jobs WHERE id=?", [id]);
  const pdf = new jsPDF({ unit: "pt", format: [226.772,841.89], orientation: "portrait" });
  let y = 56;
  const line = (text: string, size = 11, bold = false, right = "") => {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
    for (const part of pdf.splitTextToSize(text || " ", right ? 135 : 170) as string[]) {
      if (y > 820) { pdf.addPage([226.772,841.89], "portrait"); y = 28; }
      pdf.text(part, 28, y);
      if (right) { pdf.text(right, 198, y, { align: "right" }); right = ""; }
      y += size * 1.5;
    }
  };
  const money = (cents: number) => {
    try { return new Intl.NumberFormat(doc.locale || biz.locale || "en-US", { style: "currency", currency: doc.currency || biz.currency || "USD" }).format(cents / 100); }
    catch { return (cents / 100).toFixed(2); }
  };
  line(biz.name, 18, true);
  for (const text of [biz.contact, biz.address, biz.phone, biz.email]) if (text) line(text);
  y += 14;
  line(`${kind === "invoice" ? invoiceNumber(doc) : orderNumber(doc)}${doc.voided_at ? " (CANCELLED)" : ""}`, 15, true);
  line(`Date: ${usDate(doc.date)}`);
  if (kind === "job") {
    line(`Status: ${!doc.status || doc.status === "Created" ? "New" : doc.status}`);
    if (doc.scheduled_at) line(`Scheduled: ${usDate(doc.scheduled_at)}`);
    if (doc.assigned_technician) line(`Staff: ${doc.assigned_technician}`);
  }
  y += 8;
  line(doc.customer);
  y += 12;
  for (const item of JSON.parse(doc.items) as Row[]) {
    line(`${item.name}  (${item.qty}${item.unit ? ` ${item.unit}` : ""})`, 11, true, kind === "invoice" ? money(Math.round(item.qty * item.price)) : "");
    if (kind === "job") for (const task of (item.tasks ?? []) as Row[]) line(`[${task.done ? "x" : "  "}] ${task.text}`);
  }
  y += 12;
  if (kind === "invoice") {
    if (doc.discount) line("Discount", 11, false, `-${money(doc.discount)}`);
    if (doc.extra_charge) line(doc.extra_charge_label || "Extra charge", 11, false, money(doc.extra_charge));
    if (doc.tax) line(doc.tax_name || "Tax", 11, false, money(doc.tax));
    line("Total", 14, true, money(doc.total));
    for (const text of [doc.payment_instructions, doc.terms]) if (text) line(text, 9);
  } else {
    for (const text of [doc.work_performed, doc.observations, doc.recommendations]) if (text) line(text);
  }
  const name = String(doc.customer).split("\n")[0].replace(/^Name:\s*/, "").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40);
  return { name: `${kind === "invoice" ? invoiceNumber(doc) : orderNumber(doc)}-${name}.pdf`, data: Array.from(new Uint8Array(pdf.output("arraybuffer"))) };
}

export default function SharePdf({ kind, id, run }: { kind: "invoice" | "job"; id: number; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className="ghost" disabled={busy} onClick={async () => {
    setBusy(true);
    await run(async () => invoke("save_pdf", await build(kind, id)), "PDF saved in Documents, OfficeDesk. Attach it to your email or text.");
    setBusy(false);
  }}>{busy ? "Saving…" : "Share PDF"}</button>;
}
