import { UiSelect } from "@/components/ui/UiSelect";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Loader2, Search } from "lucide-react";
import { useCaseCatalog } from "@/hooks/useCaseCatalog";
import { useDashboard } from "@/hooks/useDashboard";
import { CaseCard } from "@/components/dashboard/CaseCard";
import type { CaseMode } from "@/types/simulation";
import { cn, formatCategoryLabel } from "@/lib/utils";

export default function MandiriCatalogPage() {
  const [sp, setSp] = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const initialTab: CaseMode = sp.get("tab") === "praktikum" ? "praktikum" : "mandiri";

  const [activeTab, setActiveTab] = useState<CaseMode>(initialTab);
  const [filter, setFilter] = useState<string>("SEMUA");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const paramTab: CaseMode = sp.get("tab") === "praktikum" ? "praktikum" : "mandiri";
    setActiveTab(paramTab);
    setFilter("SEMUA");
  }, [sp]);

  // Shortcut Ctrl+K untuk fokus pencarian (selaras dengan Riwayat Simulasi)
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

  const mandiriQuery = useCaseCatalog("mandiri");
  const praktikumQuery = useCaseCatalog("praktikum");
  const { data: dashboardData } = useDashboard();
  const isClassArchived = Boolean(dashboardData?.student.isClassArchived);

  const activeQuery = activeTab === "praktikum" ? praktikumQuery : mandiriQuery;
  const rawCases = activeQuery.data ?? [];

  const filters = useMemo(() => {
    const rawCategories = rawCases.map((c) => c.category).filter(Boolean);
    return ["SEMUA", ...Array.from(new Set(rawCategories))];
  }, [rawCases]);

  const cases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawCases.filter((c) => {
      if (filter !== "SEMUA" && c.category !== filter) return false;
      if (q) {
        const hay = `${c.diagnosis} ${c.patientName} ${c.patientMeta} ${c.focus} ${c.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rawCases, filter, search]);

  const handleSelectTab = (tab: CaseMode) => {
    setActiveTab(tab);
    setFilter("SEMUA");
    setSp({ tab }, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
        <div>
          <p className="text-xs text-muted">
            <Link to="/" className="hover:underline">
              Portal Mahasiswa
            </Link>{" "}
            › <span className="font-medium text-ink">Katalog Kasus</span>
          </p>
          <h1 className="mt-1.5 font-serif text-3xl font-bold text-navy-900">
            Katalog Kasus KIE
          </h1>
          <p className="mt-1 text-sm text-muted">
            Daftar kasus latihan mandiri dan tugas praktikum untuk kelas Anda.
          </p>
        </div>
        <span
          className={cn(
            "rounded-full px-3 py-1 text-xs font-semibold",
            activeTab === "praktikum"
              ? "bg-gold-100 text-amber-900"
              : "bg-olive-100 text-olive-700",
          )}
        >
          {activeTab === "praktikum"
            ? "Praktikum Terjadwal · Penilaian Resmi"
            : "Latihan Mandiri · Tanpa Nilai Resmi"}
        </span>
      </header>

      {/* Pencarian & Filter (disamakan dengan halaman Riwayat Simulasi) */}
      <section className="space-y-3 rounded-2xl border border-line bg-white p-4 shadow-sm">
        <div data-tour="catalog-search" className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul kasus atau pasien..."
            className="w-full rounded-xl border border-line bg-[#FAFAF8] py-2.5 pl-10 pr-16 text-sm outline-none focus:border-navy-900 focus:bg-white"
          />
          <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-line bg-white px-2 py-0.5 font-mono text-[10px] text-muted">
            Ctrl+K
          </kbd>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Tab Mode */}
          <div
            data-tour="catalog-tabs"
            className="flex flex-wrap items-center gap-1 rounded-xl bg-cream p-1 text-xs font-semibold"
          >
            <button
              type="button"
              onClick={() => handleSelectTab("praktikum")}
              className={cn(
                "rounded-lg px-3 py-1.5 transition",
                activeTab === "praktikum"
                  ? "bg-gold-100 text-amber-900 shadow-sm"
                  : "text-muted hover:text-ink",
              )}
            >
              Praktikum Terjadwal ({praktikumQuery.data?.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab("mandiri")}
              className={cn(
                "rounded-lg px-3 py-1.5 transition",
                activeTab === "mandiri"
                  ? "bg-olive-100 text-olive-700 shadow-sm"
                  : "text-muted hover:text-ink",
              )}
            >
              Latihan Mandiri ({mandiriQuery.data?.length ?? 0})
            </button>
          </div>

          {/* Dropdown Kategori */}
          <div className="flex flex-wrap items-center gap-2">
            <UiSelect
              aria-label="Filter kategori kasus"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="rounded-xl border border-line bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-ink outline-none focus:border-navy-900"
            >
              {filters.map((f) => (
                <option key={f} value={f}>
                  {f === "SEMUA" ? "Semua Jenis Skenario" : formatCategoryLabel(f)}
                </option>
              ))}
            </UiSelect>
          </div>
        </div>
      </section>

      {activeQuery.isLoading && (
        <div className="flex flex-col items-center justify-center py-12 text-muted">
          <Loader2 size={26} className="animate-spin text-navy-900" />
          <p className="mt-3 text-sm">Memuat katalog kasus...</p>
        </div>
      )}

      {activeQuery.isError && (
        <div className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
          <p className="font-semibold">Gagal memuat katalog kasus.</p>
          <button
            type="button"
            className="mt-2 font-medium text-navy-900 underline"
            onClick={() => activeQuery.refetch()}
          >
            Coba muat ulang
          </button>
        </div>
      )}

      {!activeQuery.isLoading && !activeQuery.isError && cases.length === 0 && (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center text-sm text-muted">
          {activeTab === "praktikum" && isClassArchived
            ? "Kelas Anda saat ini berstatus Arsip, sehingga tugas praktikum baru dibatasi hingga Anda ditempatkan ke kelas aktif oleh Admin."
            : "Belum ada kasus yang sesuai untuk mode atau kategori ini."}
        </div>
      )}

      <div data-tour="catalog-grid" className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {cases.map((c) => (
          <CaseCard
            key={c.tugasId ?? c.id}
            c={c}
            mode={activeTab}
            isCompleted={activeTab === "praktikum" ? Boolean(c.isPracticumCompleted) : false}
          />
        ))}
      </div>
    </div>
  );
}
