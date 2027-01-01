import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Row = Record<string, any>;
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
const FIELDS = ["name", "phone", "email", "address"] as const;
const HINTS = { name: /^(full ?|customer |display )?name$|^customer$|first name|given name/i, phone: /phone|mobile|cell/i, email: /e-?mail/i, address: /address|street/i };

function parseCsv(text: string) {
  const rows: string[][] = [[""]];
  let quoted = false;
  const clean = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const row = rows[rows.length - 1];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { row[row.length - 1] += '"'; i++; }
      else if (ch === '"') quoted = false;
      else row[row.length - 1] += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") row.push("");
    else if (ch === "\n") rows.push([""]);
    else if (ch !== "\r") row[row.length - 1] += ch;
  }
  return rows.filter((r) => r.some((v) => v.trim()));
}

export default function ImportCustomers({ customers, run }: { customers: Row[]; run: Run }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const phoneKey = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  const emailKey = (v: unknown) => String(v ?? "").trim().toLowerCase();

  const read = async (file?: File) => {
    if (!file) return;
    const parsed = parseCsv(await file.text());
    setRows(parsed);
    setMap(Object.fromEntries(FIELDS.map((f) => [f, parsed[0]?.findIndex((h) => HINTS[f].test(h.trim())) ?? -1])));
  };

  const phones = new Set(customers.map((c) => phoneKey(c.phone)).filter(Boolean));
  const emails = new Set(customers.map((c) => emailKey(c.email)).filter(Boolean));
  const names = new Set(customers.map((c) => emailKey(c.name)));
  const fresh: Row[] = [];
  const invalid: Row[] = [];
  for (const row of rows.slice(1)) {
    const value = (f: string) => (row[map[f]] ?? "").trim();
    const c = { name: value("name"), phone: value("phone"), email: value("email"), address: value("address") };
    // "First Name" and "Last Name" columns are joined.
    const last = rows[0].findIndex((h) => /last name|family name|surname/i.test(h));
    if (last >= 0 && last !== map.name && /first|given/i.test(rows[0][map.name] ?? "")) c.name = `${c.name} ${(row[last] ?? "").trim()}`.trim();
    const p = phoneKey(c.phone), e = emailKey(c.email);
    if (!c.name || (p && p.length !== 10) || (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) {
      invalid.push({ ...c, reason: !c.name ? "Missing name" : p && p.length !== 10 ? "Phone must have 10 digits" : "Invalid email" });
      continue;
    }
    if ((p && phones.has(p)) || (e && emails.has(e)) || (!p && !e && names.has(emailKey(c.name)))) continue;
    if (p) phones.add(p);
    if (e) emails.add(e);
    names.add(emailKey(c.name));
    fresh.push(c);
  }

  const save = async () => {
    setBusy(true);
    const ok = await run(async () => {
      await invoke("safety_copy");
      await invoke("query", { sql: "INSERT INTO customers(name,phone,email,address) SELECT json_extract(value,'$.name'),json_extract(value,'$.phone'),json_extract(value,'$.email'),json_extract(value,'$.address') FROM json_each(?)", params: [JSON.stringify(fresh)] });
    }, `${fresh.length} customers imported.`);
    setBusy(false);
    if (ok) setRows([]);
  };

  return (
    <div className="card mb-3">
      <label className="flex flex-wrap items-center gap-2">Import customers from a CSV file
        <input type="file" accept=".csv,text/csv" onChange={(e) => { read(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {rows.length > 0 && <>
        <div className="my-2 flex flex-wrap gap-3">
          {FIELDS.map((f) => <label key={f} className="capitalize">{f} <select value={map[f]} onChange={(e) => setMap({ ...map, [f]: Number(e.target.value) })}>
            <option value={-1}>Not in file</option>{rows[0].map((h, i) => <option key={i} value={i}>{h}</option>)}</select></label>)}
        </div>
        <p>{fresh.length} new, {rows.length - 1 - fresh.length - invalid.length} duplicate or no-name rows skipped, {invalid.length} invalid rows skipped.</p>
        {fresh.slice(0, 5).map((c, i) => <p key={i} className="text-(--muted)">{[c.name, c.phone, c.email, c.address].filter(Boolean).join(" · ")}</p>)}
        {invalid.slice(0, 5).map((c, i) => <p key={`invalid-${i}`} className="text-sm text-(--danger)">{c.reason}: {[c.name, c.phone, c.email].filter(Boolean).join(" · ") || "Blank row"}</p>)}
        <div className="mt-2 flex gap-2">
          <button disabled={busy || !fresh.length} onClick={save}>{busy ? "Importing…" : `Import ${fresh.length}`}</button>
          <button className="ghost" onClick={() => setRows([])}>Cancel</button>
        </div>
      </>}
    </div>
  );
}
