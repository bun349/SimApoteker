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
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/80 bg-white px-5 py-3.5 shadow-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <ArrowLeft size={15} /> Keluar
        </button>
        <span className="hidden h-5 w-px bg-line sm:block" />
        <h1 className="truncate text-base font-bold text-ink sm:text-lg">{title}</h1>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-navy-900">
          {modeLabel === "PRAKTIKUM" ? "Praktikum" : "Mandiri"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {showPrescriptionButton && onOpenPrescription && (
          <button
            type="button"
            onClick={onOpenPrescription}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-navy-900/20 bg-sky-50 px-3.5 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-sky-100"
          >
            <FileText size={14} /> Lihat Salinan Resep
          </button>
        )}

        <div
          className={
            isOvertime
              ? "inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-4 py-1.5 text-sm tabular-nums text-amber-900"
              : "inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-sky-200/80 bg-sky-50 px-4 py-1.5 text-sm tabular-nums dark:border-[#263852] dark:bg-[#162338]"
          }
          title={
            isOvertime
              ? overtimePenalty > 0
                ? `Melebihi batas waktu ${limit ?? "10:00"} (pengurangan -${overtimePenalty} poin pada nilai gabungan)`
                : `Melebihi batas waktu anjuran ${limit ?? "10:00"}`
              : undefined
          }
        >
          <Timer
            size={15}
            className={isOvertime ? "text-amber-700" : "text-navy-900 dark:text-gold-400"}
          />
          <span
            className={
              isOvertime
                ? "font-bold text-amber-900"
                : "font-bold text-navy-900 dark:text-slate-100"
            }
          >
            {elapsed}
          </span>
          {limit && (
            <span
              className={
                isOvertime
                  ? "text-xs font-medium text-amber-700"
                  : "text-xs font-medium text-muted dark:text-slate-400"
              }
            >
              /{limit}
            </span>
          )}
          {isOvertime && overtimePenalty > 0 && (
            <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
              −{overtimePenalty} poin
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
