import { UiSelect } from "@/components/ui/UiSelect";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Archive,
  Building2,
  Calendar,
  CheckCircle2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  createAdminClassApi,
  deleteAdminClassApi,
  fetchAdminClassesApi,
  plotAdminClassLecturersApi,
  toggleAdminClassStatusApi,
  updateAdminClassApi,
  updateAdminClassMembersApi,
  type AdminClassItem,
} from "@/api/admin";
import { cn } from "@/lib/utils";

/** Format otomatis kode kelas: [Kelas][Tahun], contoh "Kelas A" + "2026/2027" -> "A2026". */
function generateClassCode(namaKelas: string, tahunAjaran: string): string {
  const cleanNama = namaKelas.trim();
  const cleanTa = tahunAjaran.trim();
  if (!cleanNama) return "";

  const yearMatch = cleanTa.match(/\b(\d{4})\b/);
  const yearPart = yearMatch ? yearMatch[1] : String(new Date().getFullYear());

  const kelasMatch = cleanNama.match(/\bkelas\s+([a-z0-9]{1,6})\b/i);
  let classPart = "";
  if (kelasMatch) {
    classPart = kelasMatch[1].toUpperCase();
  } else {
    const tokens = cleanNama.match(/[a-z0-9]+/gi) ?? [];
    if (tokens.length > 0 && tokens[tokens.length - 1].length <= 4) {
      classPart = tokens[tokens.length - 1].toUpperCase();
    } else {
      classPart = cleanNama.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
    }
  }

  classPart = (classPart || "KLS").slice(0, Math.max(1, 20 - yearPart.length));
  return `${classPart}${yearPart}`;
}

export default function AdminClassesPage() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();

  const [yearFilter, setYearFilter] = useState("semua");
  const [statusFilter, setStatusFilter] = useState("aktif");
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminClassItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  // Create / Edit class modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminClassItem | null>(null);
  const [fNama, setFNama] = useState("");
  const [fTahun, setFTahun] = useState("2026/2027");
  const [fKode, setFKode] = useState("");
  const [fKodeCustom, setFKodeCustom] = useState(false);
  const [fActive, setFActive] = useState(true);
  const [fInitialDosen, setFInitialDosen] = useState("");
  const [fSaving, setFSaving] = useState(false);
  const [fErr, setFErr] = useState<string | null>(null);

  const autoKodeKelas = useMemo(
    () => generateClassCode(fNama, fTahun) || (editTarget?.kode_kelas ?? ""),
    [fNama, fTahun, editTarget],
  );
  const effectiveKodeKelas = (fKodeCustom ? fKode : autoKodeKelas).trim().toUpperCase();

  // Plotting dosen modal
  const [plotTarget, setPlotTarget] = useState<AdminClassItem | null>(null);
  const [plotIds, setPlotIds] = useState<string[]>([]);
  const [plotSaving, setPlotSaving] = useState(false);
  const [plotErr, setPlotErr] = useState<string | null>(null);

  // Anggota kelas modal
  const [membersTarget, setMembersTarget] = useState<AdminClassItem | null>(null);
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(new Set());
  const [memberSearch, setMemberSearch] = useState("");
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [membersSaving, setMembersSaving] = useState(false);
  const [membersErr, setMembersErr] = useState<string | null>(null);

  const qClasses = useQuery({
    queryKey: ["admin", "classes"],
    queryFn: fetchAdminClassesApi,
  });

  const classes = qClasses.data?.items ?? [];
  const years = qClasses.data?.tahun_ajaran_list ?? [];
  const dosenOptions = qClasses.data?.dosen_options ?? [];
  const mhsOptions = qClasses.data?.mahasiswa_options ?? [];

  const activePeriod = years[0] || "2026/2027";

  useEffect(() => {
    if (sp.get("aksi") === "baru") {
      setEditTarget(null);
      setFNama("");
      setFTahun(activePeriod);
      setFKode("");
      setFKodeCustom(false);
      setFActive(true);
      setFInitialDosen("");
      setFErr(null);
      setShowCreateModal(true);
      const next = new URLSearchParams(sp);
      next.delete("aksi");
      setSp(next, { replace: true });
    }
  }, [sp, setSp, activePeriod]);

  const isClassActive = (c: AdminClassItem) => (c.status ? c.status === "aktif" : c.is_active);

  const statusCounts = useMemo(() => {
    const aktif = classes.filter(isClassActive).length;
    const arsip = classes.length - aktif;
    return { semua: classes.length, aktif, arsip };
  }, [classes]);

  const filteredClasses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classes.filter((c) => {
      const act = isClassActive(c);
      if (yearFilter !== "semua" && c.tahun_ajaran !== yearFilter) return false;
      if (statusFilter === "aktif" && !act) return false;
      if (statusFilter === "arsip" && act) return false;
      if (q) {
        const hay = `${c.nama_kelas} ${c.kode_kelas} ${c.tahun_ajaran}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classes, yearFilter, statusFilter, search]);

  const handleToggleArchive = async (c: AdminClassItem) => {
    const currentlyActive = isClassActive(c);
    const nextStatus = currentlyActive ? "arsip" : "aktif";
    if (
      currentlyActive &&
      !window.confirm(
        `Arsipkan kelas ${c.nama_kelas} (${c.kode_kelas})?\n\nAkun mahasiswa tetap aktif untuk melihat riwayat rapor dan dokumentasi lama, tetapi tidak dapat mengerjakan praktikum baru di kelas ini sampai dipindahkan ke kelas aktif.`,
      )
    ) {
      return;
    }
    setStatusBusyId(c.id);
    setToast(null);
    try {
      await toggleAdminClassStatusApi(c.id, nextStatus);
      await invalidateAll();
      setToast({
        type: "ok",
        msg:
          nextStatus === "arsip"
            ? `Kelas ${c.nama_kelas} (${c.kode_kelas}) dipindahkan ke Arsip.`
            : `Kelas ${c.nama_kelas} (${c.kode_kelas}) dipulihkan menjadi Aktif.`,
      });
    } catch (err) {
      setToast({
        type: "err",
        msg: err instanceof Error ? err.message : "Gagal mengubah status kelas.",
      });
    } finally {
      setStatusBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteErr(null);
    setDeleteBusy(true);
    try {
      await deleteAdminClassApi(deleteTarget.id);
      await invalidateAll();
      setToast({
        type: "ok",
        msg: `Kelas kosong ${deleteTarget.nama_kelas} (${deleteTarget.kode_kelas}) berhasil dihapus.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      setDeleteErr(err instanceof Error ? err.message : "Gagal menghapus kelas.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const invalidateAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "classes"] }),
      qc.invalidateQueries({ queryKey: ["admin", "users"] }),
      qc.invalidateQueries({ queryKey: ["admin", "overview"] }),
      qc.invalidateQueries({ queryKey: ["admin", "audit"] }),
    ]);
  };

  const openCreate = () => {
    setEditTarget(null);
    setFNama("");
    setFTahun(activePeriod);
    setFKode("");
    setFKodeCustom(false);
    setFActive(true);
    setFInitialDosen("");
    setFErr(null);
    setShowCreateModal(true);
  };

  const openEdit = (c: AdminClassItem) => {
    setEditTarget(c);
    setFNama(c.nama_kelas);
    setFTahun(c.tahun_ajaran);
    setFKode(c.kode_kelas || "");
    const suggested = generateClassCode(c.nama_kelas, c.tahun_ajaran);
    setFKodeCustom(Boolean(c.kode_kelas && c.kode_kelas !== suggested));
    setFActive(c.is_active);
    setFErr(null);
    setShowCreateModal(true);
  };

  const handleSaveClass = async (e: FormEvent) => {
    e.preventDefault();
    setFErr(null);
    if (!fNama.trim() || !effectiveKodeKelas) {
      setFErr("Nama kelas, tahun ajaran, dan kode kelas wajib diisi.");
      return;
    }
    setFSaving(true);
    try {
      if (editTarget) {
        await updateAdminClassApi(editTarget.id, {
          nama_kelas: fNama.trim(),
          kode_kelas: effectiveKodeKelas,
          tahun_ajaran: fTahun.trim() || "2026/2027",
          is_active: fActive,
          status: fActive ? "aktif" : "arsip",
        });
        setToast({
          type: "ok",
          msg: `Kelas ${fNama.trim()} (${effectiveKodeKelas}) berhasil diperbarui.`,
        });
      } else {
        await createAdminClassApi({
          nama_kelas: fNama.trim(),
          kode_kelas: effectiveKodeKelas,
          tahun_ajaran: fTahun.trim() || "2026/2027",
          is_active: fActive,
          status: fActive ? "aktif" : "arsip",
          lecturers: fInitialDosen ? [{ id_dosen: fInitialDosen, peran: "dosen" }] : [],
        });
        setToast({
          type: "ok",
          msg: `Kelas ${fNama.trim()} (${effectiveKodeKelas}) berhasil dibuat.`,
        });
      }
      await invalidateAll();
      setShowCreateModal(false);
    } catch (err) {
      setFErr(err instanceof Error ? err.message : "Gagal menyimpan data kelas.");
    } finally {
      setFSaving(false);
    }
  };

  const openPlotModal = (c: AdminClassItem) => {
    setPlotTarget(c);
    setPlotIds(c.lecturers.map((l) => l.id_dosen));
    setPlotErr(null);
  };

  const togglePlotLecturer = (dosenId: string) => {
    setPlotIds((prev) =>
      prev.includes(dosenId) ? prev.filter((id) => id !== dosenId) : [...prev, dosenId],
    );
  };

  const handleSavePlot = async () => {
    if (!plotTarget) return;
    setPlotErr(null);
    setPlotSaving(true);
    try {
      await plotAdminClassLecturersApi(
        plotTarget.id,
        plotIds.map((id_dosen) => ({ id_dosen, peran: "dosen" })),
      );
      await invalidateAll();
      setToast({
        type: "ok",
        msg: `Plotting dosen untuk ${plotTarget.nama_kelas} berhasil disimpan.`,
      });
      setPlotTarget(null);
    } catch (err) {
      setPlotErr(err instanceof Error ? err.message : "Gagal menyimpan plotting dosen.");
    } finally {
      setPlotSaving(false);
    }
  };

  const openMembersModal = (c: AdminClassItem) => {
    setMembersTarget(c);
    setSelectedMembers(new Set(c.member_ids));
    setMemberSearch("");
    setOnlyUnassigned(false);
    setMembersErr(null);
  };

  const filteredMhsForModal = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return mhsOptions.filter((m) => {
      if (onlyUnassigned && m.id_kelas && m.id_kelas !== membersTarget?.id) return false;
      if (q) {
        const hay = `${m.nama_lengkap} ${m.nomor_induk} ${m.email}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mhsOptions, memberSearch, onlyUnassigned, membersTarget]);

  const classNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of classes) map.set(c.id, `${c.nama_kelas} (${c.kode_kelas})`);
    return map;
  }, [classes]);

  const handleSaveMembers = async () => {
    if (!membersTarget) return;
    setMembersErr(null);
    setMembersSaving(true);
    try {
      await updateAdminClassMembersApi(membersTarget.id, Array.from(selectedMembers));
      await invalidateAll();
      setToast({
        type: "ok",
        msg: `Anggota kelas ${membersTarget.nama_kelas} (${selectedMembers.size} mahasiswa) berhasil diperbarui.`,
      });
      setMembersTarget(null);
    } catch (err) {
      setMembersErr(err instanceof Error ? err.message : "Gagal memperbarui anggota kelas.");
    } finally {
      setMembersSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-xs font-medium text-muted">
            Portal Administrator VIKIE /{" "}
            <span className="font-semibold text-olive-600">Kelas &amp; Tahun Ajaran</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Manajemen Kelas &amp; Plotting Dosen
          </h1>
          <p className="mt-1 text-sm text-muted">
            Kelola kelas per tahun ajaran, atur dosen pengampu, dan masukkan mahasiswa ke kelas.
          </p>
        </div>

        <div data-tour="admin-classes-actions" className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-olive-600/25 bg-olive-100/70 px-3.5 py-2 text-xs font-semibold text-olive-700">
            <Calendar size={14} /> T.A. Aktif: {activePeriod}
          </span>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            <Plus size={14} className="text-gold-400" /> Buat Kelas Baru
          </button>
        </div>
      </header>

      {toast && (
        <div
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs",
            toast.type === "ok"
              ? "border-olive-600/25 bg-olive-100/70 text-olive-700"
              : "border-red-200 bg-red-50 text-red-700",
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {toast.type === "ok" ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
            {toast.msg}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <section className="rounded-2xl border border-line bg-white p-4">
        <div className="grid gap-3 md:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Cari Kelas</label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nama kelas atau kode kelas..."
                className="w-full rounded-xl border border-line bg-cream py-2.5 pl-10 pr-3.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Tahun Ajaran</label>
            <UiSelect
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
            >
              <option value="semua">Semua Tahun Ajaran</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  T.A. {y}
                </option>
              ))}
            </UiSelect>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Status Kelas</label>
            <UiSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
            >
              <option value="aktif">Aktif ({statusCounts.aktif})</option>
              <option value="arsip">Arsip ({statusCounts.arsip})</option>
              <option value="semua">Semua Status ({statusCounts.semua})</option>
            </UiSelect>
          </div>
        </div>
      </section>

      {qClasses.isError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {qClasses.error instanceof Error ? qClasses.error.message : "Gagal memuat data kelas."}
        </div>
      )}

      {/* Daftar Kelas */}
      {qClasses.isLoading ? (
        <div className="flex items-center justify-center py-14 text-xs text-muted">
          <Loader2 size={20} className="mr-2 animate-spin text-navy-900" /> Memuat daftar kelas...
        </div>
      ) : filteredClasses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center">
          <Building2 size={28} className="mx-auto text-muted" />
          <p className="mt-3 text-sm font-semibold text-ink">Belum ada kelas pada filter ini.</p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
          >
            <Plus size={14} /> Buat Kelas Pertama
          </button>
        </div>
      ) : (
        <div data-tour="admin-classes-grid" className="grid gap-4 md:grid-cols-2">
          {filteredClasses.map((c) => {
            const active = isClassActive(c);
            const canDelete =
              typeof c.can_delete === "boolean"
                ? c.can_delete
                : c.member_count === 0 && c.lecturers.length === 0 && (c.tugas_count ?? 0) === 0;
            const busyStatus = statusBusyId === c.id;
            return (
            <article
              key={c.id}
              className={cn(
                "flex flex-col justify-between rounded-2xl border border-line bg-white p-5 transition",
                !active && "opacity-75",
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-navy-900 px-2 py-0.5 font-mono text-[11px] font-bold text-gold-400">
                        {c.kode_kelas}
                      </span>
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-muted">
                        T.A. {c.tahun_ajaran}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                          active
                            ? "bg-olive-100 text-olive-700"
                            : "bg-amber-100 text-amber-800",
                        )}
                      >
                        {active ? "Aktif" : "Arsip"}
                      </span>
                    </div>
                    <h2 className="mt-2 text-base font-bold text-navy-900">{c.nama_kelas}</h2>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      title="Edit kelas"
                      className="rounded-lg border border-line p-2 text-muted transition hover:bg-slate-50 hover:text-navy-900"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={busyStatus}
                      onClick={() => void handleToggleArchive(c)}
                      title={active ? "Arsipkan kelas" : "Pulihkan ke Aktif"}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50",
                        active
                          ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                          : "border-olive-600/30 bg-olive-100/70 text-olive-700 hover:bg-olive-100",
                      )}
                    >
                      {busyStatus ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : active ? (
                        <Archive size={12} />
                      ) : (
                        <RotateCcw size={12} />
                      )}
                      {active ? "Arsipkan" : "Pulihkan"}
                    </button>
                    <button
                      type="button"
                      disabled={!canDelete}
                      onClick={() => {
                        setDeleteErr(null);
                        setDeleteTarget(c);
                      }}
                      title={
                        canDelete
                          ? "Hapus permanen (kelas masih kosong)"
                          : "Tidak dapat dihapus karena masih memiliki mahasiswa, dosen, atau tugas praktikum. Gunakan Arsipkan."
                      }
                      className={cn(
                        "rounded-lg border p-2 transition",
                        canDelete
                          ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                          : "cursor-not-allowed border-line bg-slate-50 text-slate-300",
                      )}
                    >
                      {canDelete ? <Trash2 size={14} /> : <Lock size={14} />}
                    </button>
                  </div>
                </div>

                {/* Dosen Kelas */}
                <div className="mt-4 rounded-xl border border-line bg-cream/60 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Dosen ({c.lecturers.length})
                  </p>
                  {c.lecturers.length === 0 ? (
                    <p className="mt-1.5 text-xs italic text-muted">
                      Belum ada dosen yang diplot ke kelas ini.
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {c.lecturers.map((l) => (
                        <span
                          key={l.id_dosen}
                          className="inline-flex items-center rounded-lg border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink"
                        >
                          {l.nama_lengkap}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-900 tabular-nums">
                  <Users size={14} className="text-olive-600" /> {c.member_count} Mahasiswa
                </span>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openPlotModal(c)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
                  >
                    <UserCheck size={13} className="text-olive-600" /> Plotting Dosen
                  </button>
                  <button
                    type="button"
                    onClick={() => openMembersModal(c)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-navy-800"
                  >
                    <Users size={13} className="text-gold-400" /> Anggota Kelas
                  </button>
                </div>
              </div>
            </article>
            );
          })}
        </div>
      )}

      {/* ================================================================
          MODAL 1: BUAT / EDIT KELAS
         ================================================================ */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-navy-900">
                {editTarget ? "Edit Informasi Kelas" : "Buat Kelas Baru"}
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveClass} className="space-y-4 p-6">
              <div>
                <label className="block text-xs font-semibold text-ink">Nama Kelas *</label>
                <input
                  type="text"
                  required
                  value={fNama}
                  onChange={(e) => setFNama(e.target.value)}
                  placeholder="Contoh: Kelas A"
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink">Tahun Ajaran *</label>
                  <input
                    type="text"
                    required
                    value={fTahun}
                    onChange={(e) => setFTahun(e.target.value)}
                    placeholder="2026/2027"
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Kode Kelas <span className="font-normal text-muted">(Dapat diubah)</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={fKodeCustom ? fKode : autoKodeKelas}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 20);
                      setFKode(val);
                      setFKodeCustom(true);
                    }}
                    placeholder="A2026"
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 font-mono text-sm font-bold text-navy-900 outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
              </div>
              <p className="-mt-2 text-[11px] text-muted">
                Kode kelas disarankan otomatis (<span className="font-mono font-semibold text-ink">{autoKodeKelas || "A2026"}</span>), namun dapat diubah manual bila terjadi bentrok kode.
              </p>

              {!editTarget && (
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Dosen Awal (Opsional)
                  </label>
                  <UiSelect
                    value={fInitialDosen}
                    onChange={(e) => setFInitialDosen(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  >
                    <option value="">— Diplot nanti —</option>
                    {dosenOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nama_lengkap} ({d.nomor_induk})
                        {d.is_active === false ? " · Nonaktif" : ""}
                      </option>
                    ))}
                  </UiSelect>
                </div>
              )}

              <label className="flex items-center gap-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={fActive}
                  onChange={(e) => setFActive(e.target.checked)}
                  className="h-4 w-4 rounded border-line accent-navy-900"
                />
                Kelas aktif pada periode berjalan
              </label>

              {fErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {fErr}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={fSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {fSaving && <Loader2 size={13} className="animate-spin" />}
                  {editTarget ? "Simpan Perubahan" : "Buat Kelas"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL 2: PLOTTING DOSEN KE KELAS
         ================================================================ */}
      {plotTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">Plotting Dosen</h2>
                <p className="text-xs text-muted">
                  {plotTarget.nama_kelas} ({plotTarget.kode_kelas})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlotTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-6">
              {dosenOptions.length === 0 ? (
                <p className="text-xs text-muted">Belum ada akun dosen terdaftar.</p>
              ) : (
                dosenOptions.map((d) => {
                  const checked = plotIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-xs transition",
                        checked ? "border-navy-900/30 bg-sky-50/50" : "border-line bg-white",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePlotLecturer(d.id)}
                        className="h-4 w-4 rounded accent-navy-900"
                      />
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                          <span>{d.nama_lengkap}</span>
                          {d.is_active === false && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              Nonaktif
                            </span>
                          )}
                        </p>
                        <p className="truncate text-[11px] text-muted">
                          {d.nomor_induk} · {d.email}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}

              {plotErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {plotErr}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-cream/60 px-6 py-4">
              <span className="text-xs font-medium text-muted tabular-nums">
                {plotIds.length} dosen dipilih
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPlotTarget(null)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={plotSaving}
                  onClick={() => void handleSavePlot()}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {plotSaving && <Loader2 size={13} className="animate-spin" />}
                  Simpan Plotting
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL 3: MANAJEMEN ANGGOTA KELAS MASSAL
         ================================================================ */}
      {membersTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">Kelola Anggota Kelas</h2>
                <p className="text-xs text-muted">
                  {membersTarget.nama_kelas} ({membersTarget.kode_kelas}) · Pilih mahasiswa yang
                  dimasukkan atau dipindahkan ke kelas ini.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMembersTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="border-b border-line bg-cream/60 px-6 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Cari nama atau NPM mahasiswa..."
                    className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs text-ink outline-none focus:border-navy-900"
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={onlyUnassigned}
                    onChange={(e) => setOnlyUnassigned(e.target.checked)}
                    className="h-3.5 w-3.5 accent-navy-900"
                  />
                  Hanya yang belum punya kelas / kelas ini
                </label>
              </div>
            </div>

            <div className="flex-1 divide-y divide-line overflow-y-auto px-6">
              {filteredMhsForModal.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted">
                  Tidak ada mahasiswa yang cocok.
                </p>
              ) : (
                filteredMhsForModal.map((m) => {
                  const checked = selectedMembers.has(m.id);
                  const otherClass =
                    m.id_kelas && m.id_kelas !== membersTarget.id
                      ? classNameMap.get(m.id_kelas) || "Kelas Lain"
                      : null;
                  return (
                    <label
                      key={m.id}
                      className="flex cursor-pointer items-center justify-between gap-3 py-3 text-xs hover:bg-slate-50/50"
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setSelectedMembers((prev) => {
                              const next = new Set(prev);
                              if (next.has(m.id)) next.delete(m.id);
                              else next.add(m.id);
                              return next;
                            });
                          }}
                          className="h-4 w-4 rounded accent-navy-900"
                        />
                        <div>
                          <p className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                            <span>{m.nama_lengkap}</span>
                            {m.is_active === false && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                Nonaktif
                              </span>
                            )}
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            {m.nomor_induk} · {m.email}
                          </p>
                        </div>
                      </div>

                      {otherClass && (
                        <span className="shrink-0 rounded-md bg-gold-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          Saat ini: {otherClass}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>

            {membersErr && (
              <div className="mx-6 mb-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
                {membersErr}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-line bg-cream/60 px-6 py-4">
              <span className="text-xs font-semibold text-navy-900 tabular-nums">
                {selectedMembers.size} mahasiswa terpilih
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMembersTarget(null)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={membersSaving}
                  onClick={() => void handleSaveMembers()}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {membersSaving && <Loader2 size={13} className="animate-spin" />}
                  Simpan Anggota Kelas
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ================================================================
          MODAL 4: KONFIRMASI HAPUS KELAS KOSONG
         ================================================================ */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-red-700">Hapus Kelas Kosong?</h2>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-4 p-6 text-sm text-muted">
              <p>
                Kelas <b className="text-ink">{deleteTarget.nama_kelas}</b> (
                <span className="font-mono font-semibold text-navy-900">
                  {deleteTarget.kode_kelas}
                </span>
                ) belum memiliki mahasiswa, dosen, maupun tugas praktikum sehingga aman dihapus
                permanen.
              </p>
              {deleteErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {deleteErr}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {deleteBusy && <Loader2 size={13} className="animate-spin" />}
                  Ya, Hapus Permanen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
