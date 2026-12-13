import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AlertTriangle, ArrowRight, Clock, Loader2, X } from "lucide-react";
import { useDashboard } from "@/hooks/useDashboard";
import { ModeCards } from "@/components/dashboard/ModeCards";
import { CaseCard } from "@/components/dashboard/CaseCard";
import { HistoryTable } from "@/components/dashboard/HistoryTable";
import { getUpcomingDeadlines } from "@/lib/deadline";
import { cn } from "@/lib/utils";
import type { CaseMode } from "@/types/simulation";

const MAX_DASHBOARD_CASES = 3;
const DASHBOARD_MODE_STORAGE_KEY = "vikie_dashboard_mode";

function readInitialMode(paramMode: string | null): { mode: CaseMode; explicit: boolean } {
  if (paramMode === "mandiri" || paramMode === "praktikum") {
    return { mode: paramMode, explicit: true };
  }
  if (typeof window !== "undefined") {
    const saved = window.sessionStorage.getItem(DASHBOARD_MODE_STORAGE_KEY);
    if (saved === "mandiri" || saved === "praktikum") {
      return { mode: saved, explicit: true };
    }
  }
  return { mode: "praktikum", explicit: false };
}

export default function DashboardPage() {
  const [sp, setSp] = useSearchParams();
  const { data, isLoading, isError, refetch } = useDashboard();
  const initial = readInitialMode(sp.get("mode"));
  const [selectedMode, setSelectedMode] = useState<CaseMode>(initial.mode);
  const [initializedMode, setInitializedMode] = useState(initial.explicit);
  const [dismissedBanner, setDismissedBanner] = useState(false);

  const paramMode = sp.get("mode");
  useEffect(() => {
    if (paramMode === "mandiri" || paramMode === "praktikum") {
      setSelectedMode(paramMode);
      setInitializedMode(true);
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(DASHBOARD_MODE_STORAGE_KEY, paramMode);
      }
    }
  }, [paramMode]);

  const handleSelectMode = (mode: CaseMode) => {
    setSelectedMode(mode);
    setInitializedMode(true);
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(DASHBOARD_MODE_STORAGE_KEY, mode);
    }
    const next = new URLSearchParams(sp);
    next.set("mode", mode);
    setSp(next, { replace: true });
  };

  const upcomingDeadlines = useMemo(() => {
    if (!data) return [];
    return getUpcomingDeadlines(data.cases, data.completedPracticumIds ?? [], 72);
  }, [data]);
  const hasCriticalDeadline = upcomingDeadlines.some((u) => u.info.urgency === "critical");

  // Pilih mode awal otomatis hanya jika belum ada pilihan mode di URL/sessionStorage
  useEffect(() => {
    if (!data || initializedMode) return;
    const hasPraktikum = data.cases.some((c) => c.modes.includes("praktikum"));
    const nextMode: CaseMode = hasPraktikum ? "praktikum" : "mandiri";
    setSelectedMode(nextMode);
    setInitializedMode(true);
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(DASHBOARD_MODE_STORAGE_KEY, nextMode);
    }
  }, [data, initializedMode]);

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center text-muted">
        <Loader2 size={28} className="animate-spin text-navy-900" />
        <p className="mt-3 text-sm">Memuat dashboard...</p>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-red-200 bg-white p-6 text-sm text-red-700">
        <p className="font-semibold">Gagal memuat data dashboard.</p>
        <button
          type="button"
          className="mt-2 font-medium text-navy-900 underline"
          onClick={() => refetch()}
        >
          Coba muat ulang
        </button>
      </div>
    );
  }

  const { student, cases, history, historyTotal, completedPracticumIds = [] } = data;
  const praktikumCases = cases.filter((c) => c.modes.includes("praktikum"));
  const mandiriCases = cases.filter((c) => c.modes.includes("mandiri"));
  const completedPracticumSet = new Set<string>(completedPracticumIds);

  const activeCases = selectedMode === "praktikum" ? praktikumCases : mandiriCases;
  const displayedCases = activeCases.slice(0, MAX_DASHBOARD_CASES);
  const firstName = student.name.split(",")[0].split(" ").slice(0, 2).join(" ");
  const pactPercent =
    student.avgPact != null ? Math.max(0, Math.min(100, student.avgPact)) : 0;
  const kontenPercent =
    student.avgKontenKlinis != null ? Math.max(0, Math.min(100, student.avgKontenKlinis)) : 0;
  const dokPercent =
    student.avgDokumentasi != null ? Math.max(0, Math.min(100, student.avgDokumentasi)) : 0;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 pb-8">
      <header className="flex flex-col gap-5 border-b border-line pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-olive-600">
            <span>
              TA {student.academicYear} · {student.block}
            </span>
            {student.isClassArchived && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                Kelas Diarsipkan
              </span>
            )}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-navy-900 sm:text-3xl">
            Halo, {firstName}
          </h1>
        </div>

        <div data-tour="mhs-dashboard-stats" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="min-w-[124px] rounded-xl border border-line bg-white px-4 py-3">
            <div className="text-xs font-medium text-muted">Total Sesi</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-ink">
              {student.totalSessions}{" "}
              <span className="text-xs font-normal text-muted">selesai</span>
            </div>
            <p className="mt-1.5 text-[11px] text-muted">Simulasi tuntas</p>
          </div>

          <div className="min-w-[136px] rounded-xl border border-line bg-white px-4 py-3">
            <div className="text-xs font-medium text-muted">Komunikasi</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-ink">
              {student.avgPact != null ? student.avgPact.toFixed(1) : "—"}{" "}
              <span className="text-xs font-normal text-muted">/ 100</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-olive-600 transition-all"
                style={{ width: `${pactPercent}%` }}
              />
            </div>
          </div>

          <div className="min-w-[136px] rounded-xl border border-line bg-white px-4 py-3">
            <div className="text-xs font-medium text-muted">Konten Klinis</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-ink">
              {student.avgKontenKlinis != null ? student.avgKontenKlinis.toFixed(1) : "—"}{" "}
              <span className="text-xs font-normal text-muted">/ 100</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-navy-900 transition-all"
                style={{ width: `${kontenPercent}%` }}
              />
            </div>
          </div>

          <div className="min-w-[136px] rounded-xl border border-line bg-white px-4 py-3">
            <div className="text-xs font-medium text-muted">Dokumentasi</div>
            <div className="mt-0.5 text-2xl font-bold tabular-nums text-ink">
              {student.avgDokumentasi != null ? student.avgDokumentasi.toFixed(1) : "—"}{" "}
              <span className="text-xs font-normal text-muted">/ 100</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-gold-400 transition-all"
                style={{ width: `${dokPercent}%` }}
              />
            </div>
          </div>
        </div>
      </header>

      {student.isClassArchived && (
        <div
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-xs leading-relaxed text-amber-900"
        >
          <p className="font-semibold">Kelas Anda saat ini berstatus Arsip.</p>
          <p className="mt-0.5">
            Anda tetap bisa mengakses{" "}
            <Link to="/riwayat" className="font-semibold underline">
              Riwayat Simulasi &amp; Rapor
            </Link>{" "}
            serta Latihan Mandiri, tetapi tidak dapat mengerjakan praktikum baru sampai ditempatkan
            ke kelas aktif oleh Admin.
          </p>
        </div>
      )}

      {!dismissedBanner && upcomingDeadlines.length > 0 && (
        <section
          role="status"
          className={cn(
            "rounded-2xl border px-5 py-4 text-xs",
            hasCriticalDeadline
              ? "border-red-200 bg-red-50/90 text-red-900"
              : "border-amber-200 bg-amber-50/90 text-amber-900",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {hasCriticalDeadline ? (
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-600" />
              ) : (
                <Clock size={16} className="mt-0.5 shrink-0 text-amber-700" />
              )}
              <div>
                <p className="text-sm font-bold">
                  {hasCriticalDeadline
                    ? "Ada tugas praktikum yang berakhir kurang dari 24 jam"
                    : `${upcomingDeadlines.length} tugas praktikum mendekati tenggat`}
                </p>
                <p className="mt-0.5 opacity-85">
                  Segera selesaikan sebelum batas waktu berakhir.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDismissedBanner(true)}
              aria-label="Tutup peringatan tenggat"
              className="rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100"
            >
              <X size={15} />
            </button>
          </div>

          <ul className="mt-3 space-y-1.5">
            {upcomingDeadlines.slice(0, 3).map(({ caseItem, info }) => {
              const isCritical = info.urgency === "critical";
              const href = `/simulasi/${caseItem.id}?mode=praktikum${
                caseItem.tugasId ? `&tugas=${caseItem.tugasId}` : ""
              }`;
              return (
                <li
                  key={caseItem.tugasId ?? caseItem.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3.5 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-ink">{caseItem.diagnosis}</span>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[11px] font-bold",
                        isCritical
                          ? "bg-red-100 text-red-700"
                          : "bg-amber-100 text-amber-800",
                      )}
                    >
                      {info.remainingLabel}
                    </span>
                    <span className="text-[11px] text-muted">({info.formattedDate})</span>
                  </div>
                  <Link
                    to={href}
                    className={cn(
                      "inline-flex items-center gap-1 font-semibold hover:underline",
                      isCritical ? "text-red-700" : "text-navy-900",
                    )}
                  >
                    {caseItem.hasActiveSession ? "Lanjutkan" : "Kerjakan"} <ArrowRight size={12} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div data-tour="mhs-mode-cards">
        <ModeCards
          student={student}
          selectedMode={selectedMode}
          onSelectMode={handleSelectMode}
        />
      </div>

      {/* Daftar 3 Skenario Terbaru sesuai mode yang sedang dipilih */}
      <section id="daftar-skenario" data-tour="mhs-case-list" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-navy-900">
              {selectedMode === "praktikum"
                ? "Tugas Praktikum Terjadwal"
                : "Skenario Latihan Mandiri Terbaru"}
            </h2>
            <p className="text-xs text-muted">
              {selectedMode === "praktikum"
                ? "Kerjakan tugas praktikum sebelum batas waktu dari dosen."
                : "Pilih kasus untuk latihan konseling secara mandiri."}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-muted">
              Menampilkan {displayedCases.length} dari {activeCases.length} kasus
            </span>
            <Link
              to={`/simulasi?tab=${selectedMode}`}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
            >
              Kasus Lainnya <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {displayedCases.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {displayedCases.map((c) => (
              <CaseCard
                key={c.tugasId ?? c.id}
                c={c}
                mode={selectedMode}
                isCompleted={
                  selectedMode === "praktikum" &&
                  (Boolean(c.isPracticumCompleted) || completedPracticumSet.has(c.id))
                }
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center">
            <p className="text-sm text-muted">
              {selectedMode === "praktikum"
                ? student.isClassArchived
                  ? "Kelas Anda sedang diarsipkan. Akses tugas praktikum baru dibatasi sampai Anda ditempatkan ke kelas aktif."
                  : "Belum ada tugas praktikum aktif."
                : "Belum ada kasus latihan mandiri."}
            </p>
          </div>
        )}
      </section>

      <div data-tour="mhs-history-table">
        <HistoryTable rows={history} total={historyTotal} />
      </div>
    </div>
  );
}
