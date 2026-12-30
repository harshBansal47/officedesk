import { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PageHead } from "./ui";

export default function BulkPrint({ title, count, run, onBack, children }: { title: string; count: number; run: (fn: () => Promise<unknown>) => unknown; onBack: () => void; children: ReactNode }) {
  return <>
    <PageHead crumb={`Work / ${title} / Print`} title={`${count} ${title.toLowerCase()} ready to print`}>
      <button className="ghost" onClick={onBack}>Back</button>
      <button onClick={() => run(() => invoke("print_page"))}>Print</button>
    </PageHead>
    <div className="bulk">{children}</div>
  </>;
}
