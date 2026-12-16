import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { fetchAdminOverviewApi, type AdminAuditLogItem } from "@/api/admin";
import { useAuthStore } from "@/store/authStore";
import { cn, formatDate } from "@/lib/utils";

function logBadge(action: string, status: string) {
  if (status === "gagal") return "bg-red-50 text-red-700 border-red-200";
  if (status === "sebagian" || status === "peringatan") {
    return "bg-gold-100 text-amber-900 border-gold-400/50";
  }
  if (action === "import_users") return "bg-sky-50 text-navy-900 border-navy-900/20";
  if (action === "reset_password") return "bg-gold-100 text-amber-900 border-gold-400/50";
  return "bg-olive-100 text-olive-700 border-olive-600/25";
}

function formatLogTime(iso: string) {
  try {
    return `${new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    })
      .format(new Date(iso))
      .replace(/\./g, ":")} WIB`;
  } catch {
    return formatDate(iso);
  }
}

export default function AdminDashboardPage() {
  const profile = useAuthStore((s) => s.profile);

  const qOverview = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: fetchAdminOverviewApi,
    staleTime: 20_000,
  });

  const data = qOverview.data;
  const kpi = data?.kpi;
  const logs: AdminAuditLogItem[] = data?.recent_logs ?? [];
  const health = data?.health;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-12">
      {/* Header & Aksi Cepat */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-xs font-medium text-muted">
            Portal Administrator VIKIE /{" "}
            <span className="font-semibold text-olive-600">Dashboard Sistem</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Halo, {profile?.nama_lengkap || "Administrator"}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Ringkasan akun mahasiswa, dosen, kelas aktif, dan status layanan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/pengguna?aksi=tambah"
            className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            <UserPlus size={14} className="text-gold-400" /> + Tambah Pengguna
          </Link>
          <Link
            to="/admin/pengguna?aksi=impor"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
          >
            <FileSpreadsheet size={14} className="text-olive-600" /> Impor CSV / Excel
          </Link>
          <Link
            to="/admin/kelas?aksi=baru"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
          >
            <Plus size={14} /> Buat Kelas Baru
          </Link>
        </div>
      </header>

      {qOverview.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-700">
          <span>
            {qOverview.error instanceof Error
              ? qOverview.error.message
              : "Gagal memuat ringkasan dashboard admin."}
          </span>
          <button
            type="button"
            onClick={() => void qOverview.refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 font-semibold text-red-700 hover:bg-red-50"
          >
            <RefreshCw size={12} /> Coba Lagi
          </button>
        </div>
      )}

      {/* 4 Kartu KPI Utama */}
      <section data-tour="admin-kpi" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/admin/pengguna?tab=mahasiswa"
          className="group rounded-2xl border border-line border-t-[3px] border-t-[#1D5EA8] bg-white p-5 shadow-sm transition hover:border-navy-900/30"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">Mahasiswa Aktif</p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF5FF] text-[#1D5EA8]">
              <GraduationCap size={22} />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-[#1D5EA8]">
            {qOverview.isLoading ? "—" : (kpi?.total_mahasiswa_aktif ?? 0)}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            Total terdaftar: {kpi?.total_mahasiswa ?? 0} mahasiswa
          </p>
        </Link>

        <Link
          to="/admin/pengguna?tab=dosen"
          className="group rounded-2xl border border-line border-t-[3px] border-t-[#047857] bg-white p-5 shadow-sm transition hover:border-navy-900/30"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">Dosen Aktif</p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#ECFDF5] text-[#047857]">
              <UserCheck size={22} />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-[#047857]">
            {qOverview.isLoading ? "—" : (kpi?.total_dosen_aktif ?? 0)}
          </p>
          <p className="mt-1.5 text-xs text-muted tabular-nums">
            Total terdaftar: {kpi?.total_dosen ?? 0} dosen
          </p>
        </Link>

        <Link
          to="/admin/kelas"
          className="group rounded-2xl border border-line border-t-[3px] border-t-[#3730A3] bg-white p-5 shadow-sm transition hover:border-navy-900/30"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">Kelas Aktif</p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF2FF] text-[#3730A3]">
              <Building2 size={22} />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-[#3730A3]">
            {qOverview.isLoading ? "—" : (kpi?.kelas_aktif ?? 0)}
          </p>
          <p className="mt-1.5 text-xs text-muted">
            T.A. {kpi?.tahun_ajaran_berjalan || "2026/2027"} · {kpi?.total_kelas ?? 0} total kelas
          </p>
        </Link>

        <Link
          to="/admin/pengguna?pw=default"
          className="group rounded-2xl border border-line border-t-[3px] border-t-[#B45309] bg-white p-5 shadow-sm transition hover:border-amber-300"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">Belum Ganti Sandi Default</p>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#FEF3C7] text-[#B45309]">
              <KeyRound size={22} />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-[#B45309]">
            {qOverview.isLoading ? "—" : (kpi?.belum_ganti_password ?? 0)}
          </p>
          <p className="mt-1.5 text-xs text-muted">
            Masih menggunakan sandi awal <code>DDMMYYYY</code>
          </p>
        </Link>
      </section>

      {/* Baris Bawah: Riwayat Impor & Aktivitas Terbaru + Status Layanan Sistem */}
      <div className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
        {/* Riwayat Impor & Aktivitas */}
        <section data-tour="admin-logs" className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-navy-900">Aktivitas Terbaru</h2>
              <p className="mt-0.5 text-xs text-muted">
                Catatan impor massal, pendaftaran akun, reset password, dan pembaruan kelas.
              </p>
            </div>
            <Link
              to="/admin/audit"
              className="inline-flex items-center gap-1 text-xs font-semibold text-navy-900 hover:underline"
            >
              Lihat Semua <ArrowRight size={12} />
            </Link>
          </div>

          {qOverview.isLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted">
              <Loader2 size={18} className="mr-2 animate-spin text-navy-900" /> Memuat aktivitas...
            </div>
          ) : logs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-muted">
              Belum ada aktivitas administratif yang tercatat.
            </div>
          ) : (
            <div className="divide-y divide-line">
              {logs.slice(0, 8).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 px-5 py-3.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          logBadge(item.action, item.status),
                        )}
                      >
                        {item.title}
                      </span>
                    </div>
                    <p className="mt-1 font-medium text-ink">{item.detail}</p>
                  </div>
                  <span className="shrink-0 tabular-nums text-[11px] text-muted">
                    {formatLogTime(item.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Status Layanan & Akses Cepat */}
        <div className="space-y-5">
          <section className="rounded-2xl border border-line bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-navy-900">
                <Activity size={15} className="text-olive-600" /> Status Layanan Sistem
              </h2>
              <button
                type="button"
                onClick={() => void qOverview.refetch()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-navy-900"
              >
                <RefreshCw size={11} className={qOverview.isFetching ? "animate-spin" : ""} /> Muat Ulang
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              {[
                health?.database,
                health?.auth_admin,
                health?.ai_evaluator,
                health?.speech_stt,
                health?.patient_tts,
              ].map((svc, i) => (
                <div
                  key={svc?.label || i}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-cream/60 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{svc?.label || "Layanan"}</p>
                    <p className="truncate text-[11px] text-muted">{svc?.detail || "Memeriksa..."}</p>
                  </div>
                  {svc?.ok ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-olive-100 px-2.5 py-0.5 text-[11px] font-semibold text-olive-700">
                      <CheckCircle2 size={11} /> Aktif
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                      <ShieldAlert size={11} /> Periksa
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-white p-5">
            <h2 className="text-sm font-bold text-navy-900">Pintasan Administrasi</h2>
            <div className="mt-3 space-y-2">
              <Link
                to="/admin/pengguna"
                className="flex items-center justify-between rounded-xl border border-line bg-cream/50 px-4 py-3 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
              >
                <span className="flex items-center gap-2">
                  <Users size={15} className="text-olive-600" /> Kelola Akun Mahasiswa &amp; Dosen
                </span>
                <ArrowRight size={14} className="text-muted" />
              </Link>
              <Link
                to="/admin/kelas"
                className="flex items-center justify-between rounded-xl border border-line bg-cream/50 px-4 py-3 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
              >
                <span className="flex items-center gap-2">
                  <Building2 size={15} className="text-navy-900" /> Plotting Dosen &amp; Anggota Kelas
                </span>
                <ArrowRight size={14} className="text-muted" />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
