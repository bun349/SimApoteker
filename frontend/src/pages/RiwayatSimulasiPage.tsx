import { UiSelect } from "@/components/ui/UiSelect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  Flag,
  Loader2,
  MessageSquare,
  Play,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  fetchStudentHistoryApi,
  type SessionStatusEnum,
  type StudentHistoryItem,
  type StudentHistoryResponse,
} from "@/api/evaluation";
import { useAuthStore } from "@/store/authStore";
import { HoverTooltip } from "@/components/ui/HoverTooltip";
import { cn } from "@/lib/utils";

type ModeFilter = "semua" | "praktikum" | "mandiri";

const PAGE_SIZE = 6;

const JENIS_LABEL: Record<string, string> = {
  swamedikasi: "Swamedikasi",
  resep_akut: "Resep Akut",
  resep_kronis: "Resep Kronis",
};

const JENIS_BADGE_STYLE: Record<string, string> = {
  swamedikasi: "bg-olive-100 text-olive-700",
  resep_akut: "bg-gold-100 text-amber-900",
  resep_kronis: "bg-sky-50 text-navy-900",
};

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

function getStatusBadge(item: StudentHistoryItem): {
  label: string;
  description: string;
  cls: string;
  icon: typeof CheckCircle2;
} {
  const hasMissedFlag = item.penanda_khusus?.includes("ada_penilaian_terlewat");

  switch (item.status_evaluasi) {
    case "perlu_ditinjau_dosen":
      return {
        label: "Perlu Ditinjau",
        description:
          "Sesi ini menunggu pemeriksaan dan validasi nilai akhir oleh dosen penguji (misalnya tugas praktikum atau ada temuan klinis yang perlu ditinjau).",
        cls: "bg-gold-100 text-amber-900 border border-amber-200",
        icon: Flag,
      };
    case "selesai_ditinjau":
      return {
        label: "Selesai Ditinjau",
        description:
          "Hasil evaluasi dan nilai akhir pada sesi ini sudah ditinjau serta divalidasi secara resmi oleh dosen penguji.",
        cls: "bg-lime-100 text-lime-800 border border-lime-200",
        icon: CheckCircle2,
      };
    case "tidak_cukup_data":
      return {
        label: "Data Belum Cukup",
        description:
          "Percakapan terlalu singkat atau giliran bicara belum mencukupi sehingga sistem belum dapat melakukan penilaian menyeluruh.",
        cls: "bg-amber-100 text-amber-900 border border-amber-200",
        icon: AlertTriangle,
      };
    case "tidak_dapat_dinilai":
      return {
        label: "Belum Dinilai",
        description:
          "Sesi tidak dapat dinilai otomatis karena belum memenuhi syarat evaluasi (misalnya tidak ada giliran komunikasi valid atau diakhiri terlalu awal).",
        cls: "bg-red-50 text-red-700 border border-red-200",
        icon: ShieldAlert,
      };
    case "berjalan":
      return {
        label: "Sedang Berjalan",
        description:
          "Sesi simulasi belum diselesaikan. Klik tombol Lanjutkan untuk kembali meneruskan konseling.",
        cls: "bg-sky-100 text-navy-800 border border-sky-200",
        icon: Clock,
      };
    case "selesai_otomatis":
    default:
      if (hasMissedFlag) {
        return {
          label: "Belum Lengkap",
          description:
            "Sesi dinilai otomatis oleh sistem, namun masih ada poin penting konseling atau komponen evaluasi yang terlewat. Buka rapor untuk melihat rinciannya.",
          cls: "bg-amber-100 text-amber-900 border border-amber-200",
          icon: AlertTriangle,
        };
      }
      return {
        label: "Selesai Lengkap",
        description:
          "Evaluasi otomatis oleh sistem telah selesai secara lengkap dan rapor hasil konseling sudah siap dilihat.",
        cls: "bg-lime-100 text-lime-800 border border-lime-200",
        icon: CheckCircle2,
      };
  }
}

export default function RiwayatSimulasiPage() {
  const profile = useAuthStore((s) => s.profile);
  const searchRef = useRef<HTMLInputElement>(null);

  const [data, setData] = useState<StudentHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<ModeFilter>("semua");
  const [jenisFilter, setJenisFilter] = useState<string>("semua");
  const [statusFilter, setStatusFilter] = useState<string>("semua");
  const [page, setPage] = useState(1);

  const loadHistory = useCallback(async () => {
    if (!profile?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStudentHistoryApi(profile.id);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat riwayat simulasi.");
    } finally {
      setLoading(false);
    }
  }, [profile?.id]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Shortcut Ctrl+K untuk fokus pencarian
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const allItems = data?.items ?? [];

  const modeCounts = useMemo(() => {
    return {
      semua: allItems.length,
      praktikum: allItems.filter((i) => i.mode === "praktikum").length,
      mandiri: allItems.filter((i) => i.mode === "mandiri").length,
    };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (modeFilter !== "semua" && item.mode !== modeFilter) return false;
      if (jenisFilter !== "semua" && (item.scenario.jenis || "").toLowerCase() !== jenisFilter) {
        return false;
      }
      if (statusFilter !== "semua" && item.status_evaluasi !== (statusFilter as SessionStatusEnum)) {
        return false;
      }
      if (q) {
        const hay = [
          item.kode_sesi,
          item.scenario.judul,
          item.scenario.kode_skenario,
          item.scenario.nama_pasien,
          item.scenario.patient_meta,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, modeFilter, jenisFilter, statusFilter, query]);

  // Reset halaman ke 1 saat filter berubah
  useEffect(() => {
    setPage(1);
  }, [modeFilter, jenisFilter, statusFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const pageItems = filteredItems.slice(startIndex, startIndex + PAGE_SIZE);

  const summary = data?.summary ?? {
    total_sessions: 0,
    total_all: 0,
    mandiri_count: 0,
    praktikum_count: 0,
    avg_official_score: null,
    avg_ddi_detection: null,
    avg_dokumentasi: null,
    avg_duration_sec: 0,
  };

  const dimensionAverages = useMemo(() => {
    const completedValid = allItems.filter(
      (it) =>
        it.status_evaluasi !== "berjalan" &&
        it.status_evaluasi !== "tidak_cukup_data" &&
        it.status_evaluasi !== "tidak_dapat_dinilai",
    );
    const pactScores: number[] = [];
    const kontenScores: number[] = [];
    const docScores: number[] = [];
    for (const it of completedValid) {
      const kom = it.rapor?.skor_komunikasi_dosen ?? it.rapor?.skor_komunikasi_tampil;
      if (typeof kom === "number" && Number.isFinite(kom)) pactScores.push(kom);
      const kon = it.rapor?.skor_konten_dosen ?? it.rapor?.skor_konten_tampil;
      if (typeof kon === "number" && Number.isFinite(kon)) kontenScores.push(kon);
      if (typeof it.dokumentasi_score === "number" && Number.isFinite(it.dokumentasi_score)) {
        docScores.push(it.dokumentasi_score);
      }
    }
    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    const avgPact = avg(pactScores);
    const avgKonten = avg(kontenScores);
    const avgDok =
      typeof summary.avg_dokumentasi === "number" ? summary.avg_dokumentasi : avg(docScores);
    return {
      avgPact,
      avgKonten,
      avgDok,
      pactPercent: avgPact != null ? Math.max(0, Math.min(100, avgPact)) : 0,
      kontenPercent: avgKonten != null ? Math.max(0, Math.min(100, avgKonten)) : 0,
      dokPercent: avgDok != null ? Math.max(0, Math.min(100, avgDok)) : 0,
    };
  }, [allItems, summary.avg_dokumentasi]);

  if (loading) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center text-muted">
        <Loader2 size={32} className="animate-spin text-gold-400" />
        <p className="mt-4 text-sm font-medium">Memuat Riwayat Simulasi KIE...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <header className="border-b border-line pb-5">
        <p className="text-xs text-muted">
          <Link to="/" className="hover:underline">
            Portal Mahasiswa
          </Link>{" "}
          › <span className="font-medium text-ink">Riwayat Simulasi</span>
        </p>
        <h1 className="mt-1.5 font-serif text-3xl font-bold text-navy-900">
          Riwayat Simulasi KIE
        </h1>
        <p className="mt-1 text-sm text-muted">
          Daftar semua sesi latihan mandiri dan praktikum yang sudah Anda selesaikan.
        </p>
      </header>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="font-bold underline hover:text-red-900"
          >
            Muat Ulang
          </button>
        </div>
      )}

      {/* 4 Kartu Ringkasan Dimensi (dipindah dari Dashboard) */}
      <div data-tour="riwayat-summary" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#1D5EA8] bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
              Total Sesi
            </p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF5FF] text-[#1D5EA8]">
              <ClipboardList size={22} />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-serif text-3xl font-bold tabular-nums text-[#1D5EA8]">
              {summary.total_sessions}
            </span>
            <span className="text-xs text-muted">selesai</span>
          </div>
          <p className="mt-2.5 text-xs text-muted">Simulasi tuntas</p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#047857] bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
              Komunikasi
            </p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#ECFDF5] text-[#047857]">
              <MessageSquare size={22} />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-serif text-3xl font-bold tabular-nums text-[#047857]">
              {dimensionAverages.avgPact !== null ? dimensionAverages.avgPact.toFixed(1) : "—"}
            </span>
            <span className="text-xs text-muted">/ 100</span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#047857] transition-all"
              style={{ width: `${dimensionAverages.pactPercent}%` }}
            />
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#3730A3] bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
              Konten Klinis
            </p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF2FF] text-[#3730A3]">
              <BookOpen size={22} />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-serif text-3xl font-bold tabular-nums text-[#3730A3]">
              {dimensionAverages.avgKonten !== null ? dimensionAverages.avgKonten.toFixed(1) : "—"}
            </span>
            <span className="text-xs text-muted">/ 100</span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#3730A3] transition-all"
              style={{ width: `${dimensionAverages.kontenPercent}%` }}
            />
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#B45309] bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
              Dokumentasi
            </p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
              <FileText size={22} />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-serif text-3xl font-bold tabular-nums text-[#B45309]">
              {dimensionAverages.avgDok !== null ? dimensionAverages.avgDok.toFixed(1) : "—"}
            </span>
            <span className="text-xs text-muted">/ 100</span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#B45309] transition-all"
              style={{ width: `${dimensionAverages.dokPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Pencarian & Filter */}
      <section data-tour="riwayat-filter" className="rounded-2xl border border-line bg-white p-4 shadow-sm space-y-3">
        <div className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama skenario..."
            className="w-full rounded-xl border border-line bg-[#FAFAF8] py-2.5 pl-10 pr-16 text-sm outline-none focus:border-navy-900 focus:bg-white"
          />
          <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line bg-white px-2 py-0.5 font-mono text-[10px] text-muted">
            Ctrl+K
          </kbd>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Tab Mode */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-cream p-1 text-xs font-semibold">
            {(
              [
                { id: "semua", label: `Semua Mode (${modeCounts.semua})` },
                { id: "praktikum", label: `Praktikum Terjadwal (${modeCounts.praktikum})` },
                { id: "mandiri", label: `Latihan Mandiri (${modeCounts.mandiri})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModeFilter(tab.id)}
                className={cn(
                  "rounded-lg px-3 py-1.5 transition",
                  modeFilter === tab.id
                    ? "bg-white text-navy-900 shadow-sm"
                    : "text-muted hover:text-ink",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Dropdown Jenis & Status */}
          <div className="flex flex-wrap items-center gap-2">
            <UiSelect
              value={jenisFilter}
              onChange={(e) => setJenisFilter(e.target.value)}
              className="rounded-xl border border-line bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-ink outline-none focus:border-navy-900"
            >
              <option value="semua">Semua Jenis Skenario</option>
              <option value="swamedikasi">Swamedikasi</option>
              <option value="resep_akut">Resep Akut</option>
              <option value="resep_kronis">Resep Kronis</option>
            </UiSelect>

            <UiSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-line bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-ink outline-none focus:border-navy-900"
            >
              <option value="semua">Semua Status Evaluasi</option>
              <option value="selesai_otomatis">Selesai Otomatis</option>
              <option value="perlu_ditinjau_dosen">Perlu Ditinjau Dosen</option>
              <option value="selesai_ditinjau">Selesai Ditinjau</option>
              <option value="tidak_cukup_data">Tidak Cukup Data</option>
              <option value="tidak_dapat_dinilai">Tidak Dapat Dinilai</option>
              <option value="berjalan">Sedang Berjalan</option>
            </UiSelect>
          </div>
        </div>
      </section>

      {/* Tabel Riwayat Sesi */}
      <section data-tour="riwayat-list" className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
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
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <p className="font-serif text-base font-semibold text-navy-900">
                      {allItems.length === 0
                        ? "Belum ada riwayat simulasi tersimpan."
                        : "Tidak ada sesi yang sesuai dengan filter pencarian."}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {allItems.length === 0
                        ? "Selesaikan sesi latihan mandiri atau tugas praktikum agar muncul di daftar ini."
                        : "Coba ubah kata kunci pencarian atau pilih filter lainnya."}
                    </p>
                  </td>
                </tr>
              ) : (
                pageItems.map((item) => {
                  const badge = getStatusBadge(item);
                  const BadgeIcon = badge.icon;
                  const isPracticum = item.mode === "praktikum";
                  const jenisLabel = JENIS_LABEL[item.scenario.jenis] || "KIE";
                  const score =
                    item.rapor?.nilai_resmi_akhir ?? item.rapor?.nilai_gabungan_sistem_tampil ?? null;
                  const dt = formatWibDateParts(item.waktu_selesai || item.waktu_mulai);

                  return (
                    <tr key={item.id} className="transition hover:bg-cream/40">
                      <td className="whitespace-nowrap px-5 py-4 text-xs">
                        <div className="font-semibold text-ink">{dt.date}</div>
                        {dt.time && <div className="mt-0.5 text-[11px] text-muted">{dt.time}</div>}
                      </td>

                      <td className="min-w-[220px] px-5 py-4">
                        <div className="font-serif text-sm font-bold leading-snug text-navy-900">
                          {item.scenario.judul}
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-5 py-4 text-center">
                        <span
                          className={cn(
                            "inline-flex w-[112px] items-center justify-center rounded-md px-2.5 py-1 text-[11px] font-semibold",
                            JENIS_BADGE_STYLE[item.scenario.jenis] ??
                              "bg-slate-100 text-slate-700",
                          )}
                        >
                          {jenisLabel}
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
                        <HoverTooltip title={badge.label} content={badge.description}>
                          <span
                            className={cn(
                              "inline-flex w-[156px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold",
                              badge.cls,
                            )}
                          >
                            <BadgeIcon size={12} className="shrink-0" /> {badge.label}
                          </span>
                        </HoverTooltip>
                      </td>

                      <td className="whitespace-nowrap px-5 py-4 text-center tabular-nums">
                        {item.status_evaluasi === "berjalan" ||
                        item.status_evaluasi === "tidak_cukup_data" ||
                        item.status_evaluasi === "tidak_dapat_dinilai" ||
                        score === null ? (
                          <span className="text-sm font-semibold text-muted">—</span>
                        ) : (
                          <span className="font-serif text-base font-bold text-navy-900">
                            {Number.isInteger(score) ? score : Number(score.toFixed(1))}
                          </span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-5 py-4 text-center">
                        {item.status_evaluasi === "berjalan" ? (
                          <Link
                            to={`/simulasi/${item.id_skenario}?mode=${item.mode}`}
                            className="inline-flex w-[132px] items-center justify-center gap-1.5 rounded-xl bg-navy-900 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-navy-800"
                          >
                            Lanjutkan <Play size={12} />
                          </Link>
                        ) : (
                          <Link
                            to={`/rapor?sesi=${encodeURIComponent(item.id)}`}
                            className="inline-flex w-[132px] items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-cream"
                          >
                            Buka Rapor <ArrowRight size={13} />
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-[#FAFAF8] px-5 py-3.5 text-xs text-muted">
          <span>
            Menampilkan{" "}
            <b className="text-ink">
              {filteredItems.length === 0 ? 0 : startIndex + 1}–
              {Math.min(startIndex + PAGE_SIZE, filteredItems.length)}
            </b>{" "}
            dari <b className="text-ink">{filteredItems.length}</b> total sesi simulasi
          </span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-cream disabled:opacity-40"
              aria-label="Halaman sebelumnya"
            >
              <ChevronLeft size={14} />
            </button>

            {Array.from({ length: totalPages }, (_, idx) => idx + 1)
              .slice(Math.max(0, safePage - 3), Math.min(totalPages, safePage + 2))
              .map((pNum) => (
                <button
                  key={pNum}
                  type="button"
                  onClick={() => setPage(pNum)}
                  className={cn(
                    "grid h-8 w-8 place-items-center rounded-lg text-xs font-bold transition",
                    pNum === safePage
                      ? "bg-navy-900 text-white"
                      : "border border-line bg-white text-ink hover:bg-cream",
                  )}
                >
                  {pNum}
                </button>
              ))}

            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-cream disabled:opacity-40"
              aria-label="Halaman berikutnya"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
