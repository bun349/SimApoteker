import { UiSelect } from "@/components/ui/UiSelect";
import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Pencil,
  Power,
  RotateCcw,
  Search,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import {
  createAdminUserApi,
  downloadDosenTemplateCsv,
  downloadMahasiswaTemplateCsv,
  fetchAdminUsersApi,
  importAdminUsersApi,
  resetAdminUserPasswordApi,
  toggleAdminUserStatusApi,
  updateAdminUserApi,
  type AdminImportResult,
  type AdminManagedRole,
  type AdminUserItem,
} from "@/api/admin";
import { isUnpadEmail } from "@/api/auth";
import { cn } from "@/lib/utils";

function dobPreviewPassword(isoDate: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  return `${m[3]}${m[2]}${m[1]}`;
}

export default function AdminUsersPage() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();

  const initialTab = sp.get("tab") === "dosen" ? "dosen" : "mahasiswa";
  const [activeTab, setActiveTab] = useState<AdminManagedRole>(initialTab);
  const [kelasFilter, setKelasFilter] = useState<string>("semua");
  const [activeFilter, setActiveFilter] = useState<string>("semua");
  const [pwFilter, setPwFilter] = useState<string>(sp.get("pw") || "semua");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminUserItem | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUserItem | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Create form state
  const [cRole, setCRole] = useState<AdminManagedRole>(initialTab);
  const [cNama, setCNama] = useState("");
  const [cInduk, setCInduk] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cKelas, setCKelas] = useState("");
  const [cDob, setCDob] = useState("");
  const [cSaving, setCSaving] = useState(false);
  const [cErr, setCErr] = useState<string | null>(null);

  // Edit form state
  const [eNama, setENama] = useState("");
  const [eInduk, setEInduk] = useState("");
  const [eEmail, setEEmail] = useState("");
  const [eKelas, setEKelas] = useState("");
  const [eDob, setEDob] = useState("");
  const [eSaving, setESaving] = useState(false);
  const [eErr, setEErr] = useState<string | null>(null);

  // Reset password modal state
  const [rDob, setRDob] = useState("");
  const [rSaving, setRSaving] = useState(false);
  const [rErr, setRErr] = useState<string | null>(null);

  // Import modal state
  const [impRole, setImpRole] = useState<AdminManagedRole>(initialTab);
  const [impFile, setImpFile] = useState<File | null>(null);
  const [impPreview, setImpPreview] = useState<AdminImportResult | null>(null);
  const [impFinal, setImpFinal] = useState<AdminImportResult | null>(null);
  const [impLoading, setImpLoading] = useState(false);
  const [impErr, setImpErr] = useState<string | null>(null);
  const [impDragging, setImpDragging] = useState(false);

  // Action busy row id
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput), 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const paramTab = sp.get("tab");
  const paramPw = sp.get("pw");
  useEffect(() => {
    if (paramTab === "dosen" || paramTab === "mahasiswa") {
      setActiveTab(paramTab);
      setKelasFilter("semua");
    }
    if (paramPw === "default" || paramPw === "diubah" || paramPw === "semua") {
      setPwFilter(paramPw);
    }
  }, [paramTab, paramPw]);

  // Buka modal otomatis jika diakses via tombol aksi cepat Dashboard Admin
  useEffect(() => {
    const aksi = sp.get("aksi");
    if (aksi === "tambah") {
      setCRole(activeTab);
      setCNama("");
      setCInduk("");
      setCEmail("");
      setCKelas("");
      setCDob("");
      setCErr(null);
      setShowCreateModal(true);
      const next = new URLSearchParams(sp);
      next.delete("aksi");
      setSp(next, { replace: true });
    } else if (aksi === "impor") {
      setImpRole(activeTab);
      setImpFile(null);
      setImpPreview(null);
      setImpFinal(null);
      setImpErr(null);
      setShowImportModal(true);
      const next = new URLSearchParams(sp);
      next.delete("aksi");
      setSp(next, { replace: true });
    }
  }, [sp, setSp, activeTab]);

  const qUsers = useQuery({
    queryKey: [
      "admin",
      "users",
      activeTab,
      activeTab === "mahasiswa" ? kelasFilter : "semua",
      activeFilter,
      pwFilter,
      debouncedSearch,
    ],
    queryFn: () =>
      fetchAdminUsersApi({
        role: activeTab,
        idKelas: activeTab === "mahasiswa" ? kelasFilter : undefined,
        isActive: activeFilter,
        passwordStatus: pwFilter,
        search: debouncedSearch,
      }),
    placeholderData: (prev) => prev,
  });

  const users = qUsers.data?.items ?? [];
  const classes = qUsers.data?.classes ?? [];

  const invalidateAdmin = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "users"] }),
      qc.invalidateQueries({ queryKey: ["admin", "overview"] }),
      qc.invalidateQueries({ queryKey: ["admin", "classes"] }),
      qc.invalidateQueries({ queryKey: ["admin", "audit"] }),
    ]);
  };

  const openCreateModal = () => {
    setCRole(activeTab);
    setCNama("");
    setCInduk("");
    setCEmail("");
    setCKelas("");
    setCDob("");
    setCErr(null);
    setShowCreateModal(true);
  };

  const openImportModal = () => {
    setImpRole(activeTab);
    setImpFile(null);
    setImpPreview(null);
    setImpFinal(null);
    setImpErr(null);
    setShowImportModal(true);
  };

  const openEditModal = (u: AdminUserItem) => {
    setEditTarget(u);
    setENama(u.nama_lengkap);
    setEInduk(u.nomor_induk);
    setEEmail(u.email);
    setEKelas(u.id_kelas || "");
    setEDob(u.tanggal_lahir || "");
    setEErr(null);
  };

  const openResetModal = (u: AdminUserItem) => {
    setResetTarget(u);
    setRDob(u.tanggal_lahir || "");
    setRErr(null);
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCErr(null);
    if (!cNama.trim() || !cInduk.trim() || !cEmail.trim() || !cDob.trim()) {
      setCErr("Nama lengkap, NPM/NIP, email, dan tanggal lahir wajib diisi.");
      return;
    }
    if (!isUnpadEmail(cEmail)) {
      setCErr(
        "Email mahasiswa dan dosen wajib menggunakan domain @mail.unpad.ac.id (bukan @unpad.ac.id).",
      );
      return;
    }
    setCSaving(true);
    try {
      await createAdminUserApi({
        role: cRole,
        nama_lengkap: cNama.trim(),
        nomor_induk: cInduk.trim(),
        email: cEmail.trim().toLowerCase(),
        tanggal_lahir: cDob.trim(),
        id_kelas: cRole === "mahasiswa" && cKelas ? cKelas : null,
      });
      await invalidateAdmin();
      setShowCreateModal(false);
      setActiveTab(cRole);
      setToast({
        type: "ok",
        msg: `Akun ${cNama.trim()} berhasil dibuat dengan kata sandi default DDMMYYYY.`,
      });
    } catch (err) {
      setCErr(err instanceof Error ? err.message : "Gagal mendaftarkan pengguna.");
    } finally {
      setCSaving(false);
    }
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEErr(null);
    if (!isUnpadEmail(eEmail)) {
      setEErr(
        "Email mahasiswa dan dosen wajib menggunakan domain @mail.unpad.ac.id (bukan @unpad.ac.id).",
      );
      return;
    }
    setESaving(true);
    try {
      await updateAdminUserApi(editTarget.id, {
        nama_lengkap: eNama.trim(),
        nomor_induk: eInduk.trim(),
        email: eEmail.trim().toLowerCase(),
        tanggal_lahir: eDob.trim() || null,
        id_kelas: editTarget.peran === "mahasiswa" ? eKelas || null : null,
        update_kelas: editTarget.peran === "mahasiswa",
      });
      await invalidateAdmin();
      setEditTarget(null);
      setToast({ type: "ok", msg: `Data ${eNama.trim()} berhasil diperbarui.` });
    } catch (err) {
      setEErr(err instanceof Error ? err.message : "Gagal memperbarui data pengguna.");
    } finally {
      setESaving(false);
    }
  };

  const handleResetConfirm = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setRErr(null);
    if (!rDob.trim()) {
      setRErr("Tanggal lahir wajib diisi untuk membentuk kata sandi DDMMYYYY.");
      return;
    }
    setRSaving(true);
    try {
      await resetAdminUserPasswordApi(resetTarget.id, rDob.trim());
      await invalidateAdmin();
      const targetName = resetTarget.nama_lengkap;
      setResetTarget(null);
      setToast({
        type: "ok",
        msg: `Kata sandi ${targetName} berhasil direset ke tanggal lahir (DDMMYYYY).`,
      });
    } catch (err) {
      setRErr(err instanceof Error ? err.message : "Gagal mereset kata sandi.");
    } finally {
      setRSaving(false);
    }
  };

  const handleToggleActive = async (u: AdminUserItem) => {
    const nextActive = !u.is_active;
    const confirmed = window.confirm(
      nextActive
        ? `Aktifkan kembali akses akun ${u.nama_lengkap} (${u.nomor_induk})?`
        : `Nonaktifkan akun ${u.nama_lengkap} (${u.nomor_induk})? Pengguna tidak akan bisa login, namun riwayat simulasi dan nilai tetap aman.`,
    );
    if (!confirmed) return;

    setTogglingId(u.id);
    try {
      await toggleAdminUserStatusApi(u.id, nextActive);
      await invalidateAdmin();
      setToast({
        type: "ok",
        msg: `Akun ${u.nama_lengkap} kini ${nextActive ? "Aktif" : "Nonaktif"}.`,
      });
    } catch (err) {
      setToast({
        type: "err",
        msg: err instanceof Error ? err.message : "Gagal mengubah status akun.",
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleRunPreview = async (file: File, role: AdminManagedRole) => {
    setImpErr(null);
    setImpFinal(null);
    setImpPreview(null);
    setImpLoading(true);
    try {
      const res = await importAdminUsersApi({ file, role, dryRun: true });
      setImpPreview(res);
    } catch (err) {
      setImpErr(err instanceof Error ? err.message : "Gagal memvalidasi file impor.");
    } finally {
      setImpLoading(false);
    }
  };

  const handleSelectImportFile = (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!["csv", "xlsx", "txt"].includes(ext)) {
      setImpErr("Format file tidak didukung. Gunakan file .csv, .xlsx, atau .txt.");
      return;
    }
    setImpFile(file);
    void handleRunPreview(file, impRole);
  };

  const handleImportDragEnter = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setImpDragging(true);
  };

  const handleImportDragOver = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!impDragging) setImpDragging(true);
  };

  const handleImportDragLeave = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setImpDragging(false);
    }
  };

  const handleImportDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setImpDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleSelectImportFile(f);
  };

  const handleExecuteImport = async () => {
    if (!impFile) return;
    setImpErr(null);
    setImpLoading(true);
    try {
      const res = await importAdminUsersApi({ file: impFile, role: impRole, dryRun: false });
      setImpFinal(res);
      await invalidateAdmin();
      setActiveTab(impRole);
    } catch (err) {
      setImpErr(err instanceof Error ? err.message : "Gagal mengimpor data pengguna.");
    } finally {
      setImpLoading(false);
    }
  };

  const hasFilters =
    (activeTab === "mahasiswa" && kelasFilter !== "semua") ||
    activeFilter !== "semua" ||
    pwFilter !== "semua" ||
    searchInput.trim().length > 0;

  const sampleClassCode = useMemo(() => {
    const activeCls = classes.find((k) =>
      k.status ? k.status !== "arsip" : k.is_active !== false,
    );
    return activeCls?.kode_kelas || "A2026";
  }, [classes]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-xs font-medium text-muted">
            Portal Administrator VIKIE /{" "}
            <span className="font-semibold text-olive-600">Manajemen Pengguna</span>
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Manajemen Akun Mahasiswa &amp; Dosen
          </h1>
          <p className="mt-1 text-sm text-muted">
            Tambah akun satuan atau impor CSV/Excel. Password awal otomatis tanggal lahir{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-navy-900">
              DDMMYYYY
            </code>
            .
          </p>
        </div>

        <div data-tour="admin-users-actions" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openImportModal}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
          >
            <FileSpreadsheet size={14} className="text-olive-600" /> Impor CSV / Excel
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            <UserPlus size={14} className="text-gold-400" /> + Tambah Manual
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
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Tabs Mahasiswa | Dosen */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-line bg-white p-1">
          {(["mahasiswa", "dosen"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
                setKelasFilter("semua");
              }}
              className={cn(
                "rounded-lg px-5 py-2 text-xs font-semibold transition",
                activeTab === tab
                  ? "bg-navy-900 text-white"
                  : "text-muted hover:text-ink",
              )}
            >
              {tab === "mahasiswa" ? "Mahasiswa" : "Dosen"}
            </button>
          ))}
        </div>

        <span className="text-xs font-medium text-muted tabular-nums">
          Menampilkan <b className="text-navy-900">{users.length}</b> akun {activeTab}
        </span>
      </div>

      {/* Filter Bar */}
      <section data-tour="admin-users-filter" className="rounded-2xl border border-line bg-white p-4">
        <div
          className={cn(
            "grid gap-3",
            activeTab === "mahasiswa"
              ? "md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_0.9fr_1fr]"
              : "md:grid-cols-3",
          )}
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Cari Pengguna</label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={
                  activeTab === "mahasiswa"
                    ? "Nama, NPM, atau email..."
                    : "Nama, NIP/NIDN, atau email..."
                }
                className="w-full rounded-xl border border-line bg-cream py-2.5 pl-10 pr-3.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
              />
            </div>
          </div>

          {activeTab === "mahasiswa" && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted">Kelas</label>
              <UiSelect
                value={kelasFilter}
                onChange={(e) => setKelasFilter(e.target.value)}
                className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
              >
                <option value="semua">Semua Kelas</option>
                <option value="tanpa_kelas">Belum Masuk Kelas</option>
                {classes.map((k) => {
                  const isArchived = k.status ? k.status === "arsip" : k.is_active === false;
                  return (
                    <option key={k.id} value={k.id}>
                      {k.nama_kelas} ({k.kode_kelas})
                      {isArchived ? " · Arsip" : ""}
                    </option>
                  );
                })}
              </UiSelect>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Status Akun</label>
            <UiSelect
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
            >
              <option value="semua">Semua Status</option>
              <option value="aktif">Aktif</option>
              <option value="nonaktif">Nonaktif</option>
            </UiSelect>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Status Password</label>
            <UiSelect
              value={pwFilter}
              onChange={(e) => setPwFilter(e.target.value)}
              className="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm font-medium text-ink outline-none focus:border-navy-900 focus:bg-white"
            >
              <option value="semua">Semua</option>
              <option value="default">Default (Belum Diubah)</option>
              <option value="diubah">Sudah Diubah</option>
            </UiSelect>
          </div>
        </div>

        {hasFilters && (
          <div className="mt-3 flex justify-end border-t border-line pt-2.5">
            <button
              type="button"
              onClick={() => {
                setKelasFilter("semua");
                setActiveFilter("semua");
                setPwFilter("semua");
                setSearchInput("");
                setDebouncedSearch("");
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-navy-900 hover:underline"
            >
              <RotateCcw size={12} /> Reset Filter
            </button>
          </div>
        )}
      </section>

      {qUsers.isError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {qUsers.error instanceof Error ? qUsers.error.message : "Gagal memuat daftar pengguna."}
        </div>
      )}

      {/* Tabel Pengguna */}
      <section data-tour="admin-users-table" className="overflow-hidden rounded-2xl border border-line bg-white">
        {qUsers.isLoading ? (
          <div className="flex items-center justify-center py-14 text-xs text-muted">
            <Loader2 size={20} className="mr-2 animate-spin text-navy-900" /> Memuat daftar akun...
          </div>
        ) : users.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-ink">Belum ada akun yang sesuai filter.</p>
            <p className="mt-1 text-xs text-muted">
              {pwFilter === "default"
                ? `Tidak ada akun ${activeTab} yang masih memakai sandi default. Anda juga dapat memeriksa tab ${activeTab === "mahasiswa" ? "Dosen" : "Mahasiswa"}.`
                : "Tambahkan akun secara manual atau gunakan fitur Impor CSV / Excel."}
            </p>
            {pwFilter === "default" && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab(activeTab === "mahasiswa" ? "dosen" : "mahasiswa");
                  setKelasFilter("semua");
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-line bg-cream px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-100"
              >
                Periksa Tab {activeTab === "mahasiswa" ? "Dosen" : "Mahasiswa"}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-cream text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3.5">Identitas</th>
                  <th className="px-4 py-3.5">
                    {activeTab === "mahasiswa" ? "Kelas" : "Kelas Diampu"}
                  </th>
                  <th className="px-4 py-3.5">Tgl. Lahir</th>
                  <th className="px-4 py-3.5">Password</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((u) => (
                  <tr
                    key={u.id}
                    className={cn("transition hover:bg-slate-50/70", !u.is_active && "opacity-65")}
                  >
                    <td className="min-w-[230px] px-5 py-3.5">
                      <p className="text-sm font-semibold text-ink">{u.nama_lengkap}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-navy-900">{u.nomor_induk}</p>
                      <p className="text-[11px] text-muted">{u.email}</p>
                    </td>

                    <td className="px-4 py-3.5">
                      {u.peran === "mahasiswa" ? (
                        u.nama_kelas ? (
                          <span className="inline-flex rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-ink">
                            {u.nama_kelas}
                            {u.kode_kelas ? ` (${u.kode_kelas})` : ""}
                          </span>
                        ) : (
                          <span className="italic text-muted">Belum ditempatkan</span>
                        )
                      ) : u.kelas_diampu.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {u.kelas_diampu.map((k) => (
                            <span
                              key={k.id}
                              className="inline-flex items-center rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-ink"
                            >
                              {k.kode_kelas || k.nama_kelas}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="italic text-muted">Belum diplot</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5 font-mono text-muted">
                      {u.tanggal_lahir || "—"}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5">
                      {u.must_change_password ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-gold-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                          <KeyRound size={10} /> Default
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-olive-100 px-2.5 py-0.5 text-[11px] font-semibold text-olive-700">
                          <CheckCircle2 size={10} /> Sudah Diubah
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                          u.is_active
                            ? "bg-olive-100 text-olive-700"
                            : "bg-slate-200 text-slate-600",
                        )}
                      >
                        {u.is_active ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          title="Edit data pengguna"
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-navy-900 transition hover:bg-slate-50"
                        >
                          <Pencil size={12} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openResetModal(u)}
                          title="Reset password ke DDMMYYYY"
                          className="inline-flex items-center gap-1 rounded-lg border border-gold-400/50 bg-gold-100/60 px-2.5 py-1.5 text-[11px] font-semibold text-amber-950 transition hover:bg-gold-100"
                        >
                          <KeyRound size={12} /> Reset Sandi
                        </button>
                        <button
                          type="button"
                          disabled={togglingId === u.id}
                          onClick={() => void handleToggleActive(u)}
                          title={u.is_active ? "Nonaktifkan akun" : "Aktifkan akun"}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50",
                            u.is_active
                              ? "border-red-200 bg-white text-red-700 hover:bg-red-50"
                              : "border-olive-600/30 bg-olive-100/60 text-olive-700 hover:bg-olive-100",
                          )}
                        >
                          {togglingId === u.id ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <Power size={12} />
                          )}
                          {u.is_active ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ================================================================
          MODAL 1: TAMBAH PENGGUNA MANUAL
         ================================================================ */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">Tambah Pengguna Manual</h2>
                <p className="text-xs text-muted">
                  Kata sandi awal dibuat otomatis dari tanggal lahir (<code>DDMMYYYY</code>).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100 hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 p-6">
              <div className="grid grid-cols-2 gap-2">
                {(["mahasiswa", "dosen"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCRole(r)}
                    className={cn(
                      "rounded-xl border py-2 text-xs font-semibold transition",
                      cRole === r
                        ? "border-navy-900 bg-navy-900 text-white"
                        : "border-line bg-cream text-muted hover:text-ink",
                    )}
                  >
                    {r === "mahasiswa" ? "Mahasiswa" : "Dosen"}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  value={cNama}
                  onChange={(e) => setCNama(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    {cRole === "mahasiswa" ? "NPM *" : "NIP / NIDN *"}
                  </label>
                  <input
                    type="text"
                    required
                    value={cInduk}
                    onChange={(e) => setCInduk(e.target.value)}
                    placeholder={cRole === "mahasiswa" ? "260110220001" : "198504122015042001"}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">Tanggal Lahir *</label>
                  <input
                    type="date"
                    required
                    value={cDob}
                    onChange={(e) => setCDob(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">Email Institusi *</label>
                <input
                  type="email"
                  required
                  value={cEmail}
                  onChange={(e) => setCEmail(e.target.value)}
                  placeholder="nama@mail.unpad.ac.id"
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
                <p className="mt-1 text-[11px] text-muted">
                  Wajib berakhiran <code>@mail.unpad.ac.id</code> (bukan <code>@unpad.ac.id</code>).
                </p>
              </div>

              {cRole === "mahasiswa" && (
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Kelas Praktikum (Opsional)
                  </label>
                  <UiSelect
                    value={cKelas}
                    onChange={(e) => setCKelas(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  >
                    <option value="">— Belum ditempatkan —</option>
                    {classes
                      .filter((k) =>
                        k.status ? k.status !== "arsip" : k.is_active !== false,
                      )
                      .map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.nama_kelas} ({k.kode_kelas})
                        </option>
                      ))}
                  </UiSelect>
                </div>
              )}

              {dobPreviewPassword(cDob) && (
                <div className="rounded-xl border border-olive-600/25 bg-olive-100/50 px-3.5 py-2.5 text-xs text-olive-700">
                  Kata sandi awal otomatis:{" "}
                  <strong className="font-mono">{dobPreviewPassword(cDob)}</strong> (wajib diganti
                  saat login pertama).
                </div>
              )}

              {cErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {cErr}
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
                  disabled={cSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {cSaving && <Loader2 size={13} className="animate-spin" />}
                  Simpan &amp; Buat Akun
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL 2: EDIT PENGGUNA
         ================================================================ */}
      {editTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-navy-900">
                Edit Data {editTarget.peran === "mahasiswa" ? "Mahasiswa" : "Dosen"}
              </h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4 p-6">
              <div>
                <label className="block text-xs font-semibold text-ink">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  value={eNama}
                  onChange={(e) => setENama(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    {editTarget.peran === "mahasiswa" ? "NPM" : "NIP / NIDN"}
                  </label>
                  <input
                    type="text"
                    required
                    value={eInduk}
                    onChange={(e) => setEInduk(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">Tanggal Lahir</label>
                  <input
                    type="date"
                    value={eDob}
                    onChange={(e) => setEDob(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">Email</label>
                <input
                  type="email"
                  required
                  value={eEmail}
                  onChange={(e) => setEEmail(e.target.value)}
                  placeholder="nama@mail.unpad.ac.id"
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
                <p className="mt-1 text-[11px] text-muted">
                  Wajib berakhiran <code>@mail.unpad.ac.id</code> (bukan <code>@unpad.ac.id</code>).
                </p>
              </div>

              {editTarget.peran === "mahasiswa" && (
                <div>
                  <label className="block text-xs font-semibold text-ink">Pindahkan Kelas</label>
                  <UiSelect
                    value={eKelas}
                    onChange={(e) => setEKelas(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                  >
                    <option value="">— Tanpa Kelas —</option>
                    {classes
                      .filter((k) => {
                        const isActive = k.status ? k.status !== "arsip" : k.is_active !== false;
                        return isActive || k.id === eKelas;
                      })
                      .map((k) => {
                        const isArchived = k.status ? k.status === "arsip" : k.is_active === false;
                        return (
                          <option key={k.id} value={k.id}>
                            {k.nama_kelas} ({k.kode_kelas})
                            {isArchived ? " · Arsip" : ""}
                          </option>
                        );
                      })}
                  </UiSelect>
                </div>
              )}

              {eErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {eErr}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={eSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {eSaving && <Loader2 size={13} className="animate-spin" />}
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL 3: RESET PASSWORD KE TANGGAL LAHIR (DDMMYYYY)
         ================================================================ */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-navy-900">Reset Password ke Tanggal Lahir</h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleResetConfirm} className="space-y-4 p-6">
              <div className="rounded-xl border border-line bg-cream px-4 py-3 text-xs">
                <p className="font-bold text-navy-900">{resetTarget.nama_lengkap}</p>
                <p className="text-muted">
                  {resetTarget.nomor_induk} · {resetTarget.email}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Tanggal Lahir Acuan *
                </label>
                <input
                  type="date"
                  required
                  value={rDob}
                  onChange={(e) => setRDob(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 text-sm text-ink outline-none focus:border-navy-900 focus:bg-white"
                />
                {dobPreviewPassword(rDob) && (
                  <p className="mt-1.5 text-xs text-muted">
                    Kata sandi baru yang disetel:{" "}
                    <strong className="font-mono text-navy-900">{dobPreviewPassword(rDob)}</strong>{" "}
                    (pengguna wajib mengganti kata sandi saat login berikutnya).
                  </p>
                )}
              </div>

              {rErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {rErr}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={rSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {rSaving && <Loader2 size={13} className="animate-spin" />}
                  Reset ke DDMMYYYY
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL 4: IMPOR MASSAL CSV / EXCEL + PRATINJAU VALIDASI
         ================================================================ */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/45 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Impor Massal Pengguna (CSV / Excel)
                </h2>
                <p className="text-xs text-muted">
                  Format <code>tanggal_lahir</code> pakai <code>YYYY-MM-DD</code> — password awal
                  otomatis jadi <code>DDMMYYYY</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              {/* Pilih Role & Download Template */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-cream/70 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-ink">Jenis Impor:</span>
                  {(["mahasiswa", "dosen"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setImpRole(r);
                        setImpPreview(null);
                        setImpFinal(null);
                        if (impFile) void handleRunPreview(impFile, r);
                      }}
                      className={cn(
                        "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                        impRole === r
                          ? "bg-navy-900 text-white"
                          : "border border-line bg-white text-muted hover:text-ink",
                      )}
                    >
                      {r === "mahasiswa" ? "Mahasiswa" : "Dosen"}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadMahasiswaTemplateCsv(sampleClassCode)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                  >
                    <Download size={12} /> Template Mahasiswa
                  </button>
                  <button
                    type="button"
                    onClick={downloadDosenTemplateCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                  >
                    <Download size={12} /> Template Dosen
                  </button>
                </div>
              </div>

              {/* Upload File (Klik atau Drag & Drop) */}
              <label
                onDragEnter={handleImportDragEnter}
                onDragOver={handleImportDragOver}
                onDragLeave={handleImportDragLeave}
                onDrop={handleImportDrop}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition",
                  impDragging
                    ? "border-navy-900 bg-sky-50/80 ring-2 ring-navy-900/15"
                    : "border-line bg-cream/50 hover:border-navy-900/40 hover:bg-cream",
                )}
              >
                <Upload
                  size={22}
                  className={cn("transition", impDragging ? "scale-110 text-navy-900" : "text-navy-900")}
                />
                <p className="mt-2 text-xs font-semibold text-navy-900">
                  {impDragging
                    ? "Lepaskan file di sini untuk pratinjau validasi"
                    : impFile
                      ? impFile.name
                      : "Tarik & lepaskan file .csv atau .xlsx ke sini, atau klik untuk memilih"}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  Kolom{" "}
                  {impRole === "mahasiswa"
                    ? "nama_lengkap, npm, email, kode_kelas (wajib kode kelas, mis. A2026), tanggal_lahir"
                    : "nama_lengkap, nip_nidn, email, tanggal_lahir"}
                </p>
                <input
                  type="file"
                  accept=".csv,.xlsx,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleSelectImportFile(f);
                    e.currentTarget.value = "";
                  }}
                />
              </label>

              {impLoading && (
                <div className="flex items-center justify-center py-6 text-xs text-muted">
                  <Loader2 size={18} className="mr-2 animate-spin text-navy-900" />
                  Memproses file impor...
                </div>
              )}

              {impErr && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                  {impErr}
                </div>
              )}

              {/* Laporan Hasil Impor Akhir */}
              {impFinal && (
                <div
                  className={cn(
                    "space-y-3 rounded-2xl border p-4 text-xs",
                    impFinal.berhasil === 0 && impFinal.gagal > 0
                      ? "border-red-200 bg-red-50/70"
                      : impFinal.gagal > 0
                        ? "border-amber-200 bg-amber-50/70"
                        : "border-olive-600/30 bg-olive-100/40",
                  )}
                >
                  <p className="flex items-center gap-1.5 text-sm font-bold text-navy-900">
                    {impFinal.berhasil === 0 && impFinal.gagal > 0 ? (
                      <>
                        <AlertCircle size={16} className="text-red-600" /> Impor Gagal
                      </>
                    ) : impFinal.gagal > 0 ? (
                      <>
                        <AlertCircle size={16} className="text-amber-700" /> Impor Selesai Sebagian
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={16} className="text-olive-600" /> Ringkasan Impor Selesai
                      </>
                    )}
                  </p>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl bg-white p-3">
                      <p className="text-[11px] text-muted">Total Baris</p>
                      <p className="mt-0.5 text-xl font-bold tabular-nums text-navy-900">
                        {impFinal.total_baris}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white p-3">
                      <p className="text-[11px] text-olive-700">Berhasil</p>
                      <p className="mt-0.5 text-xl font-bold tabular-nums text-olive-700">
                        {impFinal.berhasil}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white p-3">
                      <p className="text-[11px] text-red-700">Gagal</p>
                      <p className="mt-0.5 text-xl font-bold tabular-nums text-red-700">
                        {impFinal.gagal}
                      </p>
                    </div>
                  </div>

                  {impFinal.detail_gagal.length > 0 && (
                    <div className="max-h-44 overflow-y-auto rounded-xl border border-red-200 bg-white p-3">
                      <p className="mb-1.5 font-semibold text-red-700">Detail Baris Gagal:</p>
                      <ul className="space-y-1 text-[11px] text-ink">
                        {impFinal.detail_gagal.map((f, idx) => (
                          <li key={idx}>
                            <span className="font-mono font-bold text-red-700">Baris {f.baris}</span>{" "}
                            ({f.email}): {f.alasan}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Pratinjau Validasi Sebelum Simpan */}
              {!impFinal && impPreview && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-slate-50 px-4 py-3 text-xs">
                    <span className="font-semibold text-navy-900">
                      Hasil Pratinjau Validasi: {impPreview.total_baris} baris
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="font-semibold text-olive-700">
                        {impPreview.berhasil} siap diimpor
                      </span>
                      <span className="font-semibold text-red-700">
                        {impPreview.gagal} perlu diperbaiki
                      </span>
                    </div>
                  </div>

                  <div className="max-h-60 overflow-auto rounded-xl border border-line">
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 border-b border-line bg-cream font-semibold text-muted">
                        <tr>
                          <th className="px-3 py-2">Baris</th>
                          <th className="px-3 py-2">Nama</th>
                          <th className="px-3 py-2">
                            {impRole === "mahasiswa" ? "NPM" : "NIP/NIDN"}
                          </th>
                          <th className="px-3 py-2">Email</th>
                          {impRole === "mahasiswa" && <th className="px-3 py-2">Kode Kelas</th>}
                          <th className="px-3 py-2">Tgl. Lahir</th>
                          <th className="px-3 py-2">Validasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {(impPreview.preview_rows || []).map((r) => (
                          <tr
                            key={r.baris}
                            className={r.valid ? "bg-white" : "bg-red-50/50"}
                          >
                            <td className="px-3 py-2 font-mono text-muted">{r.baris}</td>
                            <td className="px-3 py-2 font-medium text-ink">{r.nama_lengkap || "—"}</td>
                            <td className="px-3 py-2 font-mono">{r.nomor_induk || "—"}</td>
                            <td className="px-3 py-2">{r.email || "—"}</td>
                            {impRole === "mahasiswa" && <td className="px-3 py-2">{r.kelas}</td>}
                            <td className="px-3 py-2 font-mono">{r.tanggal_lahir || "—"}</td>
                            <td className="px-3 py-2">
                              {r.valid ? (
                                <span className="font-semibold text-olive-700">Valid</span>
                              ) : (
                                <span className="font-semibold text-red-700">{r.alasan}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line bg-cream/60 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-slate-50"
              >
                {impFinal ? "Tutup" : "Batal"}
              </button>
              {!impFinal && impPreview && impPreview.berhasil > 0 && (
                <button
                  type="button"
                  disabled={impLoading}
                  onClick={() => void handleExecuteImport()}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {impLoading && <Loader2 size={13} className="animate-spin" />}
                  Impor {impPreview.berhasil} Akun Valid
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
