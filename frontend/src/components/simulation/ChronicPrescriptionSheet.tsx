import { Hospital } from "lucide-react";
import type { ChronicPrescription } from "@/types/simulation";
import { cleanSigna } from "@/lib/utils";

export function ChronicPrescriptionSheet({ rx }: { rx: ChronicPrescription }) {
  return (
    <div className="rounded-xl border-2 border-dashed border-line bg-white p-5">
      <div className="flex gap-3">
        <Hospital size={20} className="mt-0.5 shrink-0 text-lime-700" />
        <div className="min-w-0 text-sm">
          <h4 className="font-bold uppercase leading-snug text-navy-900">{rx.facility}</h4>
          {rx.doctor && <p className="mt-1 text-xs font-semibold text-amber-700">{rx.doctor}</p>}
          <p className="mt-3 text-xs text-muted">
            No. Resep: <b className="font-mono text-ink">{rx.rxNumber}</b>
          </p>
          <p className="text-xs text-muted">Tgl Resep: {rx.date}</p>
        </div>
      </div>

      <hr className="my-4 border-line" />

      <ul className="space-y-3">
        {rx.items.map((it, idx) => {
          const signa = cleanSigna(it.signa, it.drug);
          return (
            <li key={`${it.drug}-${idx}`} className="rounded-lg border border-line bg-white p-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-serif text-xl font-bold italic text-navy-800">R/</span>
                <span className="text-sm font-medium text-ink">{it.drug}</span>
                {it.qty && (
                  <span className="rounded bg-sky-100 px-2 py-0.5 font-mono text-[11px] text-navy-800">
                    No. {it.qty}
                  </span>
                )}
              </div>

              {signa && (
                <p className="mt-1.5 pl-7 text-xs text-muted">
                  Signa: <span className="font-mono italic text-navy-900">{signa}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}