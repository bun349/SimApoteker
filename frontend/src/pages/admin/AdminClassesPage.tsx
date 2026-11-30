import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Search,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  createAdminClassApi,
  fetchAdminClassesApi,
  plotAdminClassLecturersApi,
  updateAdminClassApi,
  updateAdminClassMembersApi,
  type AdminClassItem,
} from "@/api/admin";
import { cn } from "@/lib/utils";

export default function AdminClassesPage() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();

  const [yearFilter, setYearFilter] = useState("semua");
  const [statusFilter, setStatusFilter] = useState("semua");
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Create / Edit class modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminClassItem | null>(null);
  const [fNama, setFNama] = useState("");
  const [fKode, setFKode] = useState("");
  const [fTahun, setFTahun] = useState("2026/2027");
  const [fActive, setFActive] = useState(true);
  const [fInitialDosen, setFInitialDosen] = useState("");
  const [fSaving, setFSaving] = useState(false);
  const [fErr, setFErr] = useState<string | null>(null);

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

  useEffect(() => {
    if (sp.get("aksi") === "baru") {
      setShowCreateModal(true);
      const next = new URLSearchParams(sp);
      next.delete("aksi");
      setSp(next, { replace: true });
    }
  }, [sp, setSp]);

  const qClasses = useQuery({
    queryKey: ["admin", "classes"],
    queryFn: fetchAdminClassesApi,
  });

  const classes = qClasses.data?.items ?? [];
  const years = qClasses.data?.tahun_ajaran_list ?? [];
  const dosenOptions = qClasses.data?.dosen_options ?? [];
  const mhsOptions = qClasses.data?.mahasiswa_options ?? [];

  const activePeriod = years[0] || "2026/2027";

  const filteredClasses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classes.filter((c) => {
      if (yearFilter !== "semua" && c.tahun_ajaran !== yearFilter) return false;
      if (statusFilter === "aktif" && !c.is_active) return false;
      if (statusFilter === "nonaktif" && c.is_active) return false;
      if (q) {
        const hay = `${c.nama_kelas} ${c.kode_kelas} ${c.tahun_ajaran}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classes, yearFilter, statusFilter, search]);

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
    setFKode("");
    setFTahun(activePeriod);
    setFActive(true);
    setFInitialDosen("");
    setFErr(null);
    setShowCreateModal(true);
  };

  const openEdit = (c: AdminClassItem) => {
    setEditTarget(c);
    setFNama(c.nama_kelas);
    setFKode(c.kode_kelas);
    setFTahun(c.tahun_ajaran);
    setFActive(c.is_active);
    setFErr(null);
    setShowCreateModal(true);
  };

  const handleSaveClass = async (e: FormEvent) => {
    e.preventDefault();
    setFErr(null);
    if (!fNama.trim() || !fKode.trim()) {
      setFErr("Nama kelas dan kode kelas wajib diisi.");
      return;
    }
    setFSaving(true);
    try {
      if (editTarget) {
        await updateAdminClassApi(editTarget.id, {
          nama_kelas: fNama.trim(),
          kode_kelas: fKode.trim().toUpperCase(),
          tahun_ajaran: fTahun.trim() || "2026/2027",
          is_active: fActive,
        });
        setToast({ type: "ok", msg: `Kelas ${fNama.trim()} berhasil diperbarui.` });
      } else {
        await createAdminClassApi({
          nama_kelas: fNama.trim(),
          kode_kelas: fKode.trim().toUpperCase(),
          tahun_ajaran: fTahun.trim() || "2026/2027",
          is_active: fActive,
          lecturers: fInitialDosen ? [{ id_dosen: fInitialDosen, peran: "dosen" }] : [],
        });
        setToast({ type: "ok", msg: `Kelas ${fNama.trim()} berhasil dibuat.` });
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
            <span className="font-semibold text-olive-600">Tahun Ajaran, Blok &amp; Kelas</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Manajemen Kelas &amp; Plotting Dosen
          </h1>
          <p className="mt-1 text-sm text-muted">
            Kelola struktur kelas per tahun ajaran, tetapkan dosen pengampu, dan atur keanggotaan
            mahasiswa secara massal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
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
            <label className="mb-1.5 block text-xs font-semibold text-muted">Cari Kelas / Blok</label>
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
            <select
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
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Status Kelas</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
            >
              <option value="semua">Semua Status</option>
              <option value="aktif">Aktif</option>
              <option value="nonaktif">Nonaktif / Arsip</option>
            </select>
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
        <div className="grid gap-4 md:grid-cols-2">
          {filteredClasses.map((c) => (
            <article
              key={c.id}
              className={cn(
                "flex flex-col justify-between rounded-2xl border border-line bg-white p-5 transition",
                !c.is_active && "opacity-70",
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
                          c.is_active
                            ? "bg-olive-100 text-olive-700"
                            : "bg-slate-200 text-slate-600",
                        )}
                      >
                        {c.is_active ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <h2 className="mt-2 text-base font-bold text-navy-900">{c.nama_kelas}</h2>
                  </div>

                  <button
                    type="button"
                    onClick={() => openEdit(c)}
                    title="Edit informasi kelas"
                    className="rounded-lg border border-line p-2 text-muted transition hover:bg-slate-50 hover:text-navy-900"
                  >
                    <Pencil size={14} />
                  </button>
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
          ))}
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
                {editTarget ? "Edit Informasi Kelas" : "Buat Kelas / Blok Baru"}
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
                <label className="block text-xs font-semibold text-ink">Nama Kelas / Blok *</label>
                <input
                  type="text"
                  required
                  value={fNama}
                  onChange={(e) => setFNama(e.target.value)}
                  placeholder="Contoh: Blok Farmasi Komunitas — Kelas A"
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink">Kode Kelas *</label>
                  <input
                    type="text"
                    required
                    value={fKode}
                    onChange={(e) => setFKode(e.target.value.toUpperCase())}
                    placeholder="KLS-A"
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 font-mono text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">Tahun Ajaran *</label>
                  <input
                    type="text"
                    required
                    value={fTahun}
                    onChange={(e) => setFTahun(e.target.value)}
                    placeholder="2026/2027 Ganjil"
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
              </div>

              {!editTarget && (
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Dosen Awal (Opsional)
                  </label>
                  <select
                    value={fInitialDosen}
                    onChange={(e) => setFInitialDosen(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  >
                    <option value="">— Diplot nanti —</option>
                    {dosenOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nama_lengkap} ({d.nomor_induk})
                      </option>
                    ))}
                  </select>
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
                        <p className="font-semibold text-ink">{d.nama_lengkap}</p>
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
                          <p className="font-semibold text-ink">{m.nama_lengkap}</p>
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
    </div>
  );
}
