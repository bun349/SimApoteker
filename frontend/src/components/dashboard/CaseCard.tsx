import { AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, Clock } from "lucide-react";
import { Link } from "react-router";
import type { CaseMode, PatientCase } from "@/types/simulation";
import { getDeadlineInfo } from "@/lib/deadline";
import { cn, formatCategoryLabel, formatDeadline } from "@/lib/utils";

const categoryStyle: Record<string, string> = {
  "RESEP KRONIS": "bg-sky-50 text-navy-900",
  "RESEP AKUT": "bg-gold-100 text-amber-900",
  SWAMEDIKASI: "bg-olive-100 text-olive-700",
};

export function CaseCard({
  c,
  mode = "praktikum",
  isCompleted,
}: {
  c: PatientCase;
  mode?: CaseMode;
  isCompleted?: boolean;
}) {
  const catKey = c.category?.toUpperCase() || "";
  const chipStyle = categoryStyle[catKey] || "bg-slate-100 text-slate-700";
  const mandiri = mode === "mandiri";
  const isLocked = mode === "praktikum" && Boolean(isCompleted ?? c.isPracticumCompleted);
  const canResume = !isLocked && Boolean(c.hasActiveSession);
  const deadlineInfo = !mandiri && c.deadline ? getDeadlineInfo(c.deadline) : null;
  const isOverdue = !mandiri && deadlineInfo?.urgency === "overdue";
  const isDeadlineBlocked = !isLocked && !canResume && isOverdue && !c.izinkanTerlambat;
  const isLateAllowed = !isLocked && !canResume && isOverdue && Boolean(c.izinkanTerlambat);
  const isUrgent = !isLocked && deadlineInfo?.urgency === "critical";

  return (
    <article
      className={cn(
        "group flex flex-col rounded-2xl border bg-white transition-all duration-200 hover:-translate-y-1 hover:border-slate-300 hover:shadow-md",
        isUrgent
          ? "border-red-300"
          : canResume
            ? "border-gold-400/70"
            : "border-line",
      )}
    >
      <div className="flex-1 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "rounded-md px-2.5 py-0.5 text-[11px] font-semibold",
                chipStyle,
              )}
            >
              {formatCategoryLabel(c.category) || "Praktikum"}
            </span>
            {canResume && (
              <span className="inline-flex items-center gap-1 rounded-md bg-gold-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-600" />
                Berjalan
              </span>
            )}
          </div>
        </div>

        <h4
          title={c.diagnosis}
          className="mt-3.5 line-clamp-2 min-h-[2.75em] text-base font-bold leading-snug text-ink"
        >
          {c.diagnosis}
        </h4>

        <div className="mt-4 space-y-2 border-t border-line pt-3.5 text-xs">
          {!mandiri && c.deadline && deadlineInfo && (
            isLocked ? (
              <div className="flex items-center gap-1.5 text-muted">
                <CalendarDays size={13} /> {formatDeadline(c.deadline)}
              </div>
            ) : deadlineInfo.urgency === "critical" ? (
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-700">
                <span className="inline-flex items-center gap-1.5 font-bold">
                  <AlertTriangle size={13} className="shrink-0" />
                  {deadlineInfo.remainingLabel}
                </span>
                <span className="text-[11px] font-medium text-red-600">
                  {deadlineInfo.formattedDate}
                </span>
              </div>
            ) : deadlineInfo.urgency === "warning" ? (
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Clock size={13} className="shrink-0" />
                  {deadlineInfo.remainingLabel}
                </span>
                <span className="text-[11px] text-amber-700">
                  {deadlineInfo.formattedDate}
                </span>
              </div>
            ) : deadlineInfo.urgency === "overdue" ? (
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5",
                  isLateAllowed
                    ? "border-amber-200 bg-amber-50/80 text-amber-800"
                    : "border-red-200/80 bg-red-50/70 text-red-700",
                )}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <AlertTriangle size={13} className="shrink-0" />
                  {isLateAllowed
                    ? (c.penaltiTerlambat ?? 5) > 0
                      ? `Terlambat Diizinkan (−${c.penaltiTerlambat ?? 5} poin)`
                      : "Terlambat Diizinkan"
                    : deadlineInfo.remainingLabel}
                </span>
                <span className={cn("text-[11px]", isLateAllowed ? "text-amber-700" : "text-red-600")}>
                  {deadlineInfo.formattedDate}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 font-semibold text-amber-700">
                <CalendarDays size={13} /> {deadlineInfo.formattedDate}
              </div>
            )
          )}
          <p className="line-clamp-2 leading-relaxed text-muted">
            <span className="font-semibold text-ink">Instruksi:</span> {c.focus}
          </p>
        </div>
      </div>

      <div className="p-4 pt-0">
        {isLocked ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-olive-600/20 bg-olive-100 py-2.5 text-sm font-semibold text-olive-700"
          >
            <CheckCircle2 size={15} />
            <span>Sudah Dikerjakan</span>
          </button>
        ) : isDeadlineBlocked ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 py-2.5 text-sm font-semibold text-red-700"
          >
            <Clock size={15} />
            <span>Tenggat Berakhir (Ditutup)</span>
          </button>
        ) : (
          <Link
            to={`/simulasi/${c.id}?mode=${mode}${c.tugasId ? `&tugas=${c.tugasId}` : ""}`}
            className={cn(
              "group/cta flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-all duration-200 hover:shadow-sm",
              canResume
                ? "bg-gold-400 text-navy-900 hover:brightness-95"
                : "bg-navy-900 text-white hover:bg-navy-800",
            )}
          >
            <span>
              {canResume
                ? "Lanjutkan Sesi"
                : mandiri
                  ? "Mulai Latihan"
                  : "Kerjakan Praktikum"}
            </span>
            <ArrowRight
              size={14}
              className={cn(
                "transition-transform duration-200 group-hover/cta:translate-x-1",
                canResume ? "text-navy-900" : "text-gold-400",
              )}
            />
          </Link>
        )}
      </div>
    </article>
  );
}
