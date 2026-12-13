import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  CheckCircle2,
  Database,
  Loader2,
  Mic,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
} from "lucide-react";
import { fetchAdminAuditApi } from "@/api/admin";
import { cn } from "@/lib/utils";

const ACTION_FILTERS = [
  { value: "semua", label: "Semua Aktivitas" },
  { value: "impor_massal", label: "Impor Massal" },
  { value: "tambah_pengguna", label: "Tambah Pengguna" },
  { value: "edit_pengguna", label: "Edit Pengguna" },
  { value: "reset_password", label: "Reset Password" },
  { value: "status_akun", label: "Status Akun" },
  { value: "kelas_plotting", label: "Kelas & Plotting" },
] as const;

const ACTION_TO_KATEGORI: Record<string, string> = {
  import_users: "impor_massal",
  create_user: "tambah_pengguna",
  update_user: "edit_pengguna",
  reset_password: "reset_password",
  toggle_status: "status_akun",
  create_class: "kelas_plotting",
  update_class: "kelas_plotting",
  archive_class: "kelas_plotting",
  restore_class: "kelas_plotting",
  delete_class: "kelas_plotting",
  plot_lecturers: "kelas_plotting",
  manage_members: "kelas_plotting",
};

function formatTimestamp(iso: string) {
  try {
    return `${new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    })
      .format(new Date(iso))
      .replace(/\./g, ":")} WIB`;
  } catch {
    return iso;
  }
}

export default function AdminAuditPage() {
  const [actionFilter, setActionFilter] = useState<string>("semua");

  const qAudit = useQuery({
    queryKey: ["admin", "audit"],
    queryFn: fetchAdminAuditApi,
    staleTime: 15_000,
  });

  const logs = qAudit.data?.logs ?? [];
  const health = qAudit.data?.health;

  const filteredLogs = useMemo(() => {
    if (actionFilter === "semua") return logs;
    return logs.filter((l) => {
      const kat = l.kategori || ACTION_TO_KATEGORI[l.action] || l.action;
      return kat === actionFilter;
    });
  }, [logs, actionFilter]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-xs font-medium text-muted">
            Portal Administrator VIKIE /{" "}
            <span className="font-semibold text-olive-600">Log Audit &amp; Pemeliharaan</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Log Audit Akses &amp; Status Layanan
          </h1>
          <p className="mt-1 text-sm text-muted">
            Lihat riwayat aktivitas admin dan cek status koneksi layanan.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void qAudit.refetch()}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
        >
          <RefreshCw size={14} className={qAudit.isFetching ? "animate-spin" : ""} /> Periksa Ulang Layanan
        </button>
      </header>

      {qAudit.isError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {qAudit.error instanceof Error ? qAudit.error.message : "Gagal memuat log audit."}
        </div>
      )}

      {/* Status Layanan Sistem */}
      <section data-tour="admin-health" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { item: health?.database, icon: Database },
          { item: health?.auth_admin, icon: ShieldCheck },
          { item: health?.ai_evaluator, icon: Sparkles },
          { item: health?.speech_stt, icon: Mic },
          { item: health?.patient_tts, icon: Volume2 },
        ].map(({ item, icon: Icon }, idx) => (
          <div key={item?.label || idx} className="rounded-2xl border border-line bg-white p-5">
            <div className="flex items-start justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-navy-900/5 text-navy-900">
                <Icon size={18} />
              </span>
              {item?.ok ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-olive-100 px-2.5 py-1 text-[11px] font-semibold text-olive-700">
                  <CheckCircle2 size={12} /> Siap Digunakan
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700">
                  <ShieldAlert size={12} /> Perlu Perhatian
                </span>
              )}
            </div>
            <p className="mt-3 text-sm font-bold text-navy-900">{item?.label || "Memeriksa..."}</p>
            <p className="mt-1 text-xs text-muted">{item?.detail || "Menghubungi server..."}</p>
          </div>
        ))}
      </section>

      {/* Log Aktivitas Admin */}
      <section data-tour="admin-audit-logs" className="overflow-hidden rounded-2xl border border-line bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-olive-600" />
            <div>
              <h2 className="text-sm font-bold text-navy-900">Log Aktivitas Administrator</h2>
              <p className="text-xs text-muted">
                Menampilkan {filteredLogs.length} catatan aktivitas terbaru.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ACTION_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setActionFilter(f.value)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                  actionFilter === f.value
                    ? "bg-navy-900 text-white"
                    : "border border-line bg-cream text-muted hover:text-ink",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {qAudit.isLoading ? (
          <div className="flex items-center justify-center py-12 text-xs text-muted">
            <Loader2 size={18} className="mr-2 animate-spin text-navy-900" /> Memuat log audit...
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-muted">
            Belum ada log aktivitas untuk kategori ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-cream text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Waktu</th>
                  <th className="px-4 py-3">Aksi</th>
                  <th className="px-4 py-3">Rincian</th>
                  <th className="px-4 py-3">Pelaksana</th>
                  <th className="px-5 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-muted">
                      {formatTimestamp(log.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-navy-900">
                      {log.title}
                    </td>
                    <td className="max-w-md px-4 py-3.5 text-ink">{log.detail}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted">
                      <p className="font-medium text-ink">{log.actor_name}</p>
                      {log.actor_email && <p className="text-[11px]">{log.actor_email}</p>}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize",
                          log.status === "gagal"
                            ? "bg-red-50 text-red-700"
                            : log.status === "sebagian" || log.status === "peringatan"
                              ? "bg-gold-100 text-amber-900"
                              : "bg-olive-100 text-olive-700",
                        )}
                      >
                        {log.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
