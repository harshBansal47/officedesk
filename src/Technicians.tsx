import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { Empty, PageHead, useDirty } from "./ui";

type Row = Record<string, any>;
type Props = { technicians: Row[]; jobs: Row[]; run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean> };
const q = (sql: string, params: unknown[] = []) => invoke<Row[]>("query", { sql, params });
const readSignature = (file: File) => new Promise<string>((resolve, reject) => {
  if (!["image/png", "image/jpeg"].includes(file.type)) return reject(new Error("Choose a PNG or JPEG image."));
  if (file.size > 2 * 1024 * 1024) return reject(new Error("Signature must be 2 MB or smaller."));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("Could not read that image."));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(file);
});
const readPhoto = (file: File) => new Promise<string>((resolve, reject) => {
  if (!["image/png", "image/jpeg"].includes(file.type)) return reject(new Error("Choose a PNG or JPEG image."));
  if (file.size > 2 * 1024 * 1024) return reject(new Error("Profile photo must be 2 MB or smaller."));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error("Could not read that image."));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(file);
});

export default function Technicians({ technicians, jobs, run }: Props) {
  const [selected, setSelected] = useState<Row | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [signature, setSignature] = useState("");
  const [photo, setPhoto] = useState("");
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useDirty("staff", dirty);

  useEffect(() => {
    if (!selected) return;
    const latest = technicians.find((technician) => technician.id === selected.id);
    if (latest) {
      setSelected(latest);
      setName(latest.name || "");
      setPhone(latest.phone || "");
      setEmail(latest.email || "");
      setSignature(latest.signature_data || "");
      setPhoto(latest.photo_data || "");
    }
  }, [technicians]);

  const clear = () => { setSelected(null); setName(""); setPhone(""); setEmail(""); setSignature(""); setPhoto(""); setError(""); setDirty(false); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const cleanName = name.trim();
    if (!cleanName) { setError("Enter the staff member’s name."); return; }
    const duplicate = technicians.find((technician) => technician.id !== selected?.id && technician.name.trim().toLowerCase() === cleanName.toLowerCase());
    if (duplicate) { setError("A staff member with this name already exists."); return; }
    const cleanPhone = phone.replace(/\D/g, "");
    if (cleanPhone && cleanPhone.length !== 10) { setError("Phone number must contain exactly 10 digits."); return; }
    const phoneDuplicate = technicians.find((technician) => technician.id !== selected?.id && cleanPhone && String(technician.phone ?? "").replace(/\D/g, "") === cleanPhone);
    if (phoneDuplicate) { setError("A staff member with this phone number already exists."); return; }
    const ok = await run(() => selected?.id
      ? q("UPDATE technicians SET name=?,phone=?,email=?,signature_data=?,photo_data=? WHERE id=?", [cleanName, cleanPhone, email.trim(), signature, photo, selected.id])
      : q("INSERT INTO technicians(name,phone,email,signature_data,photo_data) VALUES(?,?,?,?,?)", [cleanName, cleanPhone, email.trim(), signature, photo]),
    selected?.id ? "Staff member updated." : "Staff member added.");
    if (ok) clear();
  };
  const remove = async (technician: Row) => {
    const assigned = jobs.filter((job) => Number(job.technician_id) === Number(technician.id));
    const active = assigned.filter((job) => !["Completed", "Cancelled"].includes(job.status || "Created")).length;
    const confirmed = await ask(`Delete ${technician.name}?${active ? ` ${active} active ${active === 1 ? "order keeps" : "orders keep"} the staff member’s name and signature snapshot. Historical orders are also preserved.` : assigned.length ? "Existing historical orders keep the staff member’s name and signature snapshot." : ""}`, { kind: "warning" });
    if (!confirmed) return;
    await run(async () => {
      await q("UPDATE jobs SET technician_signature=COALESCE(NULLIF(technician_signature,''),?) WHERE technician_id=?", [technician.signature_data || "", technician.id]);
      await q("DELETE FROM technicians WHERE id=?", [technician.id]);
      if (selected?.id === technician.id) clear();
    }, "Staff member deleted.");
  };

  return <>
    <PageHead crumb="Directory / Team" title="Staff">
      <button onClick={() => { clear(); setSelected({}); }}>Add staff</button>
    </PageHead>
    <p className="mb-4 max-w-3xl text-sm text-(--muted)">Keep staff contact details and signature here. When you assign a staff member to an order, their saved signature is used automatically—no need to upload it again on each order.</p>
    {selected && <form className="card mb-4 max-w-2xl" onSubmit={save}>
      <h3 className="mb-3 font-semibold">{selected.id ? "Edit staff member" : "New staff member"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Name *<input autoFocus maxLength={150} className="mt-1 block w-full" value={name} onChange={(event) => { setName(event.target.value); setDirty(true); }} /></label>
        <label className="text-sm">Phone <input type="tel" maxLength={20} className="mt-1 block w-full" value={phone} onChange={(event) => { setPhone(event.target.value.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10)); setDirty(true); }} /></label>
        <label className="text-sm sm:col-span-2">Email <input type="email" maxLength={254} className="mt-1 block w-full" value={email} onChange={(event) => { setEmail(event.target.value); setDirty(true); }} /></label>
      </div>
      <div className="mt-4 border-t border-(--line) pt-3">
        <label className="text-sm font-medium">Profile photo <input type="file" accept="image/png,image/jpeg" className="mt-2 block w-full" onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          try { setPhoto(await readPhoto(file)); setDirty(true); setError(""); }
          catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
          event.currentTarget.value = "";
        }} /></label>
        <p className="mt-1 text-xs text-(--muted)">PNG or JPEG, up to 2 MB.</p>
        {photo && <div className="mt-3 flex items-center gap-3"><img src={photo} alt={`${name || "Staff"} profile photo`} className="h-16 w-16 rounded-full object-cover" /><button type="button" className="ghost" onClick={() => { setPhoto(""); setDirty(true); }}>Remove photo</button></div>}
      </div>
      <div className="mt-4 border-t border-(--line) pt-3">
        <label className="text-sm font-medium">Staff signature <input type="file" accept="image/png,image/jpeg" className="mt-2 block w-full" onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          try { setSignature(await readSignature(file)); setDirty(true); setError(""); }
          catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
          event.currentTarget.value = "";
        }} /></label>
        <p className="mt-1 text-xs text-(--muted)">PNG or JPEG, up to 2 MB. A transparent PNG works best.</p>
        {signature && <div className="mt-3 flex items-center gap-3"><img src={signature} alt={`${name || "Staff"} signature preview`} className="max-h-16 max-w-40 object-contain" /><button type="button" className="ghost" onClick={() => { setSignature(""); setDirty(true); }}>Remove signature</button></div>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-(--danger)">{error}</p>}
      <div className="mt-4 flex justify-end gap-2"><button type="button" className="ghost" onClick={clear}>Cancel</button><button type="submit">Save staff member</button></div>
    </form>}
    {technicians.length ? <div className="overflow-x-auto rounded-(--radius)"><table className="w-full">
      <thead><tr><th>Photo</th><th>Name</th><th>Contact</th><th>Signature</th><th>Current workload</th><th /></tr></thead>
      <tbody>{technicians.map((technician) => {
        const assigned = jobs.filter((job) => Number(job.technician_id) === Number(technician.id));
        const active = assigned.filter((job) => !["Completed", "Cancelled"].includes(job.status || "Created"));
        const inProgress = active.filter((job) => job.status === "In Progress").length;
        const scheduled = active.filter((job) => job.status === "Scheduled").length;
        const newOrders = active.filter((job) => ["Created", ""].includes(job.status || "Created")).length;
        const completed = assigned.filter((job) => job.status === "Completed").length;
        const cancelled = assigned.filter((job) => job.status === "Cancelled").length;
        return <tr key={technician.id}>
        <td>{technician.photo_data ? <img src={technician.photo_data} alt={`${technician.name} profile`} className="h-10 w-10 rounded-full object-cover" /> : <span className="text-(--muted)">No photo</span>}</td>
        <td className="font-semibold">{technician.name}</td>
        <td>{[technician.phone, technician.email].filter(Boolean).join(" · ") || <span className="text-(--muted)">—</span>}</td>
        <td>{technician.signature_data ? <img src={technician.signature_data} alt={`${technician.name} saved signature`} className="max-h-10 max-w-28 object-contain" /> : <span className="text-(--muted)">Not added</span>}</td>
        <td>
          {active.length ? (
            <div className="text-sm">
              <p className="font-semibold">{active.length} active</p>
              <p className="text-xs text-(--muted)">
                {[inProgress ? `${inProgress} in progress` : "", scheduled ? `${scheduled} scheduled` : "", newOrders ? `${newOrders} new` : ""].filter(Boolean).join(" · ") || "Active orders"}
              </p>
              {(completed > 0 || cancelled > 0) && (
                <p className="mt-1 text-xs text-(--muted)">
                  {[completed ? `${completed} completed` : "", cancelled ? `${cancelled} cancelled` : ""].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          ) : (
            <div className="text-sm">
              <p className="text-(--muted)">No active orders</p>
              {(completed > 0 || cancelled > 0) && (
                <p className="text-xs text-(--muted)">
                  {[completed ? `${completed} completed` : "", cancelled ? `${cancelled} cancelled` : ""].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          )}
        </td>
        <td><div className="flex justify-end gap-2"><button className="ghost" onClick={() => { setSelected(technician); setName(technician.name || ""); setPhone(technician.phone || ""); setEmail(technician.email || ""); setSignature(technician.signature_data || ""); setPhoto(technician.photo_data || ""); setError(""); setDirty(false); }}>Edit</button><button className="ghost" onClick={() => void remove(technician)}>Delete</button></div></td>
        </tr>;
      })}</tbody>
    </table></div> : !selected && <Empty>No staff yet. Add your team once, then assign them to orders.</Empty>}
  </>;
}
