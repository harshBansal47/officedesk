import { invoke } from "@tauri-apps/api/core";
import { FormEvent, useEffect, useState } from "react";

// Set to true to require one-time offline license activation before using the app.
export const LICENSE_REQUIRED = false;

export type License = { active: boolean; key?: string; name?: string; activated_at?: string };

export function useLicense() {
  const [license, setLicense] = useState<License | null>(LICENSE_REQUIRED ? null : { active: true });
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!LICENSE_REQUIRED) return;
    invoke<License>("license_status")
      .then((v) => setLicense(v))
      .catch(() => setLicense({ active: false }));
  }, []);

  const activate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const v = await invoke<License>("activate_license", { key, name });
      setLicense(v);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return { license, key, setKey, name, setName, busy, msg, activate };
}

export function LicenseActivationScreen(props: {
  name: string;
  setName: (v: string) => void;
  licenseKey: string;
  setLicenseKey: (v: string) => void;
  busy: boolean;
  msg: string;
  onActivate: (e: FormEvent<HTMLFormElement>) => void;
}) {
  const { name, setName, licenseKey, setLicenseKey, busy, msg, onActivate } = props;
  return (
    <div className="min-h-screen bg-(--bg) p-6 text-(--ink)">
      <div className="mx-auto max-w-lg card p-6">
        <h1 className="text-2xl font-semibold">Activate OfficeDesk</h1>
        <p className="mt-2 text-sm text-(--muted)">
          Enter the license key you received with your purchase. This is a one-time offline activation and will be saved on this computer.
        </p>
        <form className="mt-5 space-y-3" onSubmit={onActivate}>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Licensed to (business or person name)</span>
            <input className="w-full" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Services" autoFocus />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">License key</span>
            <input className="w-full font-mono" value={licenseKey} onChange={(e) => setLicenseKey(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" />
          </label>
          {msg && <p className="text-sm text-red-700">{msg}</p>}
          <button type="submit" disabled={busy}>{busy ? "Activating…" : "Activate"}</button>
        </form>
        <p className="mt-5 text-xs text-(--muted)">
          License is provided under your purchase agreement. Keep your key private. For help, contact your seller.
        </p>
      </div>
    </div>
  );
}
