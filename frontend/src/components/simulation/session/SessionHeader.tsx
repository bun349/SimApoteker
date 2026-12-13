import { ArrowLeft, FileText, Timer } from "lucide-react";

interface Props {
  title: string;
  modeLabel: string; // "PRAKTIKUM" | "MANDIRI"
  elapsed: string; // "02:41"
  limit?: string; // "10:00"
  isOvertime?: boolean;
  overtimePenalty?: number;
  onExit?: () => void;
  showPrescriptionButton?: boolean;
  onOpenPrescription?: () => void;
}

export function SessionHeader({
  title,
  modeLabel,
  elapsed,
  limit,
  isOvertime = false,
  overtimePenalty = 3,
  onExit,
  showPrescriptionButton,
  onOpenPrescription,
}: Props) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-5 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <ArrowLeft size={15} /> Keluar
        </button>
        <span className="hidden h-5 w-px bg-line sm:block" />
        <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
        <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-navy-900">
          {modeLabel === "PRAKTIKUM" ? "Praktikum" : "Mandiri"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {showPrescriptionButton && onOpenPrescription && (
          <button
            type="button"
            onClick={onOpenPrescription}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-navy-900/20 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-sky-100"
          >
            <FileText size={14} /> Lihat Salinan Resep
          </button>
        )}

        <div
          className={
            isOvertime
              ? "inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-sm tabular-nums text-amber-900"
              : "inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-line bg-slate-50 px-3.5 py-1.5 text-sm tabular-nums"
          }
          title={
            isOvertime
              ? overtimePenalty > 0
                ? `Melebihi batas waktu ${limit ?? "10:00"} (pengurangan -${overtimePenalty} poin pada nilai gabungan)`
                : `Melebihi batas waktu anjuran ${limit ?? "10:00"}`
              : undefined
          }
        >
          <Timer size={14} className={isOvertime ? "text-amber-700" : "text-muted"} />
          <span className={isOvertime ? "font-semibold text-amber-900" : "font-semibold text-ink"}>
            {elapsed}
          </span>
          {limit && (
            <span className={isOvertime ? "text-xs text-amber-700" : "text-xs text-muted"}>
              / {limit}
            </span>
          )}
          {isOvertime && overtimePenalty > 0 && (
            <span className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
              −{overtimePenalty} poin
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
