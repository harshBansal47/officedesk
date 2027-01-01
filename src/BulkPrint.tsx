import { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BackButton, PageHead } from "./ui";

export default function BulkPrint({ title, count, run, onBack, children }: { title: string; count: number; run: (fn: () => Promise<unknown>, done?: string) => unknown; onBack: () => void; children: ReactNode }) {
  return <>
    <PageHead crumb={`Work / ${title} / Print`} title={`${count} ${title.toLowerCase()} ready to print`}>
      <BackButton onClick={onBack} />
      <button onClick={() => run(() => invoke("print_page"), "Print dialog opened.")}>Print</button>
    </PageHead>
    <div className="bulk">{children}</div>
  </>;
}
