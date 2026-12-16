import { AlertTriangle, ArrowRight, CheckCircle2, Flag, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import type { EvaluationStatus, SimulationHistory } from "@/types/simulation";
import { HoverTooltip } from "@/components/ui/HoverTooltip";
import { cn, formatCategoryLabel } from "@/lib/utils";

function formatWibDateParts(iso?: string | null): { date: string; time: string } {
  if (!iso) return { date: "—", time: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "—", time: "" };
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(d);
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(d);
  return { date: datePart, time: `${timePart.replace(".", ":")} WIB` };
}

const statusMeta: Record<
  EvaluationStatus,
  { label: string; description: string; cls: string; icon: typeof Flag }
> = {
  pending_review: {
    label: "Perlu Ditinjau",
    description:
      "Sesi ini menunggu peninjauan dan validasi nilai akhir dari dosen penguji.",
    cls: "bg-amber-50 text-amber-800 border border-amber-200",
    icon: Flag,
  },
  reviewed: {
    label: "Selesai Lengkap",
    description:
      "Evaluasi sesi sudah selesai dinilai dan rapor hasil konseling sudah tersedia.",
    cls: "bg-emerald-50 text-emerald-800 border border-emerald-200",
    icon: CheckCircle2,
  },
  graded: {
    label: "Belum Lengkap",
    description:
      "Terdapat catatan atau poin penting pada sesi ini yang perlu diperhatikan. Buka rapor untuk melihat detailnya.",
    cls: "bg-amber-50 text-amber-900 border border-amber-200",
    icon: AlertTriangle,
  },
  insufficient_data: {
    label: "Data Belum Cukup",
    description:
      "Percakapan terlalu singkat atau giliran bicara belum mencukupi sehingga sistem belum dapat melakukan penilaian menyeluruh.",
    cls: "bg-amber-100 text-amber-900 border border-amber-200",
    icon: AlertTriangle,
  },
  ungradable: {
    label: "Belum Dinilai",
    description:
      "Sesi tidak dapat dinilai otomatis karena belum memiliki giliran komunikasi valid.",
    cls: "bg-red-50 text-red-700 border border-red-200",
    icon: ShieldAlert,
  },
};

const categoryStyle: Record<string, string> = {
  "RESEP KRONIS": "bg-sky-50 text-navy-900",
  "RESEP AKUT": "bg-gold-100 text-amber-900",
  SWAMEDIKASI: "bg-olive-100 text-olive-700",
};

export function HistoryTable({ rows, total }: { rows: SimulationHistory[]; total: number }) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-navy-900">Riwayat Simulasi Terakhir</h2>
          <p className="text-xs text-muted">
            Tinjau hasil sesi simulasi konseling terakhir yang sudah selesai.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-muted">
            Menampilkan {rows.length} dari {total} sesi
          </span>
          <Link
            to="/riwayat"
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
          >
            Lihat Semua <ArrowRight size={13} />
          </Link>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">

      {rows.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-muted">
          Belum ada riwayat sesi yang selesai.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-[#FAFAF8] text-[10px] font-bold uppercase tracking-wider text-muted">
              <tr>
                <th className="px-5 py-3.5 text-left">Waktu Sesi</th>
                <th className="px-5 py-3.5 text-left">Skenario</th>
                <th className="px-5 py-3.5 text-center">Kategori</th>
                <th className="px-5 py-3.5 text-center">Mode Sesi</th>
                <th className="px-5 py-3.5 text-center">Status Evaluasi</th>
                <th className="px-5 py-3.5 text-center">Nilai</th>
                <th className="px-5 py-3.5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => {
                const s = statusMeta[r.status];
                const isPracticum = r.mode === "Praktikum";
                const dt = formatWibDateParts(r.takenAt);
                return (
                  <tr key={r.id} className="transition hover:bg-cream/40">
                    <td className="whitespace-nowrap px-5 py-4 text-xs">
                      <div className="font-semibold text-ink">{dt.date}</div>
                      {dt.time && <div className="mt-0.5 text-[11px] text-muted">{dt.time}</div>}
                    </td>

                    <td className="min-w-[220px] px-5 py-4">
                      <div className="font-serif text-sm font-bold leading-snug text-navy-900">
                        {r.title}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-center">
                      <span
                        className={cn(
                          "inline-flex w-[112px] items-center justify-center rounded-md px-2.5 py-1 text-[11px] font-semibold",
                          categoryStyle[r.category?.toUpperCase() || ""] ||
                            "bg-slate-100 text-slate-700",
                        )}
                      >
                        {formatCategoryLabel(r.category)}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-center">
                      <span
                        className={cn(
                          "inline-flex w-[156px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold",
                          isPracticum
                            ? "bg-sky-100 text-navy-900"
                            : "bg-slate-100 text-slate-700",
                        )}
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            isPracticum ? "bg-navy-900" : "bg-slate-500",
                          )}
                        />
                        {isPracticum ? "Praktikum Terjadwal" : "Latihan Mandiri"}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-center">
                      <HoverTooltip title={s.label} content={s.description}>
                        <span
                          className={cn(
                            "inline-flex w-[156px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold",
                            s.cls,
                          )}
                        >
                          <s.icon size={12} className="shrink-0" /> {s.label}
                        </span>
                      </HoverTooltip>
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-center tabular-nums">
                      {r.score == null ? (
                        <span className="text-sm font-semibold text-muted">—</span>
                      ) : (
                        <span className="font-serif text-base font-bold text-navy-900">
                          {Number.isInteger(r.score) ? r.score : Number(r.score.toFixed(1))}
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-center">
                      <Link
                        to={`/rapor?sesi=${encodeURIComponent(r.id)}`}
                        className="inline-flex w-[132px] items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-cream"
                      >
                        Buka Rapor <ArrowRight size={13} />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </section>
  );
}
