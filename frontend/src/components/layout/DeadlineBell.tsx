import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowRight, Bell, CheckCircle2, Clock } from "lucide-react";
import { useDashboard } from "@/hooks/useDashboard";
import { getUpcomingDeadlines } from "@/lib/deadline";
import { cn } from "@/lib/utils";

export function DeadlineBell() {
  const { data } = useDashboard(true);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const upcoming = useMemo(() => {
    if (!data) return [];
    return getUpcomingDeadlines(data.cases, data.completedPracticumIds ?? [], 72);
  }, [data]);

  const hasCritical = upcoming.some((u) => u.info.urgency === "critical");

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Pengingat tenggat praktikum"
        aria-expanded={open}
        title="Pengingat Tenggat Praktikum"
        className={cn(
          "relative grid h-10 w-10 place-items-center rounded-xl transition",
          open
            ? "bg-slate-100 text-navy-900"
            : "text-muted hover:bg-slate-100 hover:text-ink",
        )}
      >
        <Bell size={22} />
        {upcoming.length > 0 && (
          <span
            className={cn(
              "absolute right-0.5 top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-[10px] font-bold text-white",
              hasCritical ? "bg-red-600" : "bg-amber-600",
            )}
          >
            {upcoming.length > 9 ? "9+" : upcoming.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Daftar tugas mendekati tenggat"
          className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-line bg-white shadow-xl sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-line bg-slate-50/70 px-4 py-3">
            <div>
              <p className="text-xs font-bold text-navy-900">Pengingat Tenggat Praktikum</p>
              <p className="text-[11px] text-muted">Tugas belum dikerjakan dalam 3 hari ke depan</p>
            </div>
            {upcoming.length > 0 && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-bold",
                  hasCritical
                    ? "bg-red-100 text-red-700"
                    : "bg-amber-100 text-amber-800",
                )}
              >
                {upcoming.length} tugas
              </span>
            )}
          </div>

          {upcoming.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
              <CheckCircle2 size={22} className="text-olive-600" />
              <p className="text-xs font-semibold text-ink">Tidak ada tenggat mendesak</p>
              <p className="text-[11px] text-muted">
                Semua tugas praktikum dalam 3 hari ke depan sudah aman.
              </p>
            </div>
          ) : (
            <ul className="max-h-80 divide-y divide-line overflow-y-auto">
              {upcoming.map(({ caseItem, info }) => {
                const isCritical = info.urgency === "critical";
                const href = `/simulasi/${caseItem.id}?mode=praktikum${
                  caseItem.tugasId ? `&tugas=${caseItem.tugasId}` : ""
                }`;
                return (
                  <li key={caseItem.tugasId ?? caseItem.id}>
                    <Link
                      to={href}
                      onClick={() => setOpen(false)}
                      className="flex items-start justify-between gap-3 px-4 py-3 transition hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-ink">
                          {caseItem.diagnosis}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold",
                              isCritical
                                ? "bg-red-50 text-red-700"
                                : "bg-amber-50 text-amber-800",
                            )}
                          >
                            {isCritical ? <AlertTriangle size={11} /> : <Clock size={11} />}
                            {info.remainingLabel}
                          </span>
                          <span className="text-muted">{info.formattedDate}</span>
                        </div>
                      </div>
                      <ArrowRight size={14} className="mt-1 shrink-0 text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="border-t border-line bg-slate-50/50 px-4 py-2.5 text-right">
            <Link
              to="/simulasi?tab=praktikum"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-navy-900 hover:underline"
            >
              Lihat Semua Tugas Praktikum →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
