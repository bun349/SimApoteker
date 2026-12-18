import { UiSelect } from "@/components/ui/UiSelect";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import {
  Archive,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import {
  DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
  DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
  DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
  DEFAULT_PENALTI_OVERTIME_SIMULASI,
  DEFAULT_PENALTI_TERLAMBAT,
  createTugas,
  deleteTugas,
  fetchDaftarTugas,
  fetchKelasDosen,
  fetchSkenarioPraktikum,
  updateDeadlineTugas,
  updateStatusTugas,
  type StatusTugas,
  type TugasPraktikum,
} from "@/api/penugasan";
import { cn, parseWibDatetimeLocal } from "@/lib/utils";

type StatusTab = "semua" | "Aktif" | "Selesai" | "Diarsipkan";

function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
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
  return `${datePart}, ${timePart.replace(".", ":")}`;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "00";
  const hh = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`;
}

function parseClampedInt(raw: string, fallback: number, min: number, max: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeDigitInput(raw: string): string {
  return raw.replace(/[^\d]/g, "").slice(0, 3);
}

export default function PenugasanPage() {
  const profile = useAuthStore((s) => s.profile);
  const ownerId = profile?.id;
  const qc = useQueryClient();

  const [statusTab, setStatusTab] = useState<StatusTab>("semua");
  const [search, setSearch] = useState("");
  const [kelasFilter, setKelasFilter] = useState<string>("semua");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  // Modal buat tugas baru
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id_skenario: string;
    id_kelas: string;
    deadline: string;
    izinkan_terlambat: boolean;
    penalti_terlambat: string;
    maks_durasi_simulasi_menit: string;
    maks_durasi_dokumentasi_menit: string;
    penalti_overtime_simulasi: string;
    penalti_overtime_dokumentasi: string;
    status: StatusTugas;
  }>({
    id_skenario: "",
    id_kelas: "",
    deadline: "",
    izinkan_terlambat: false,
    penalti_terlambat: String(DEFAULT_PENALTI_TERLAMBAT),
    maks_durasi_simulasi_menit: String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT),
    maks_durasi_dokumentasi_menit: String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
    penalti_overtime_simulasi: String(DEFAULT_PENALTI_OVERTIME_SIMULASI),
    penalti_overtime_dokumentasi: String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
    status: "Aktif",
  });

  // Modal edit deadline, kebijakan keterlambatan, batas durasi, & penalti
  const [editingTask, setEditingTask] = useState<TugasPraktikum | null>(null);
  const [editDeadlineVal, setEditDeadlineVal] = useState("");
  const [editAllowLate, setEditAllowLate] = useState(false);
  const [editLatePenalty, setEditLatePenalty] = useState(String(DEFAULT_PENALTI_TERLAMBAT));
  const [editSimDuration, setEditSimDuration] = useState(
    String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT),
  );
  const [editDocDuration, setEditDocDuration] = useState(
    String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
  );
  const [editSimPenalty, setEditSimPenalty] = useState(
    String(DEFAULT_PENALTI_OVERTIME_SIMULASI),
  );
  const [editDocPenalty, setEditDocPenalty] = useState(
    String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
  );
  const [editError, setEditError] = useState<string | null>(null);

  // Modal konfirmasi hapus tugas
  const [deletingTask, setDeletingTask] = useState<TugasPraktikum | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Tutup dropdown aksi (⋮) saat klik di luar atau tekan Escape
  useEffect(() => {
    if (!openMenuId) return;
    const handlePointer = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", handlePointer);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      window.removeEventListener("keydown", handleKey);
    };
  }, [openMenuId]);

  // --- QUERIES ---
  const qTugas = useQuery({
    queryKey: ["penugasan", "list", ownerId],
    queryFn: () => fetchDaftarTugas(ownerId!),
    enabled: !!ownerId,
  });

  const qKelas = useQuery({
    queryKey: ["kelas", "dropdown", ownerId],
    queryFn: () => fetchKelasDosen(ownerId!),
    enabled: !!ownerId,
  });

  const qSkenario = useQuery({
    queryKey: ["skenario", "dropdown", ownerId],
    queryFn: () => fetchSkenarioPraktikum(ownerId!),
    enabled: isCreateOpen && !!ownerId,
  });

  // --- MUTATIONS ---
  const mutCreate = useMutation({
    mutationFn: async () => {
      if (!ownerId) throw new Error("Sesi login dosen tidak valid.");
      await createTugas(ownerId, {
        id_skenario: form.id_skenario,
        id_kelas: form.id_kelas,
        deadline: form.deadline,
        izinkan_terlambat: form.izinkan_terlambat,
        penalti_terlambat: parseClampedInt(
          form.penalti_terlambat,
          DEFAULT_PENALTI_TERLAMBAT,
          0,
          50,
        ),
        maks_durasi_simulasi_menit: parseClampedInt(
          form.maks_durasi_simulasi_menit,
          DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
          1,
          60,
        ),
        maks_durasi_dokumentasi_menit: parseClampedInt(
          form.maks_durasi_dokumentasi_menit,
          DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
          1,
          30,
        ),
        penalti_overtime_simulasi: parseClampedInt(
          form.penalti_overtime_simulasi,
          DEFAULT_PENALTI_OVERTIME_SIMULASI,
          0,
          20,
        ),
        penalti_overtime_dokumentasi: parseClampedInt(
          form.penalti_overtime_dokumentasi,
          DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
          0,
          20,
        ),
        status: form.status,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["penugasan"] });
      setIsCreateOpen(false);
      setCreateError(null);
      setForm({
        id_skenario: "",
        id_kelas: "",
        deadline: "",
        izinkan_terlambat: false,
        penalti_terlambat: String(DEFAULT_PENALTI_TERLAMBAT),
        maks_durasi_simulasi_menit: String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT),
        maks_durasi_dokumentasi_menit: String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
        penalti_overtime_simulasi: String(DEFAULT_PENALTI_OVERTIME_SIMULASI),
        penalti_overtime_dokumentasi: String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
        status: "Aktif",
      });
    },
    onError: (err: unknown) => {
      setCreateError(err instanceof Error ? err.message : "Gagal membuat tugas praktikum.");
    },
  });

  const mutStatus = useMutation({
    mutationFn: async (vars: { id: string; status: StatusTugas }) => {
      if (!ownerId) throw new Error("Sesi tidak valid.");
      await updateStatusTugas(vars.id, ownerId, vars.status);
    },
    onSuccess: () => {
      setStatusError(null);
      setOpenMenuId(null);
      void qc.invalidateQueries({ queryKey: ["penugasan"] });
    },
    onError: (err: unknown) => {
      setOpenMenuId(null);
      setStatusError(err instanceof Error ? err.message : "Gagal mengubah status tugas.");
    },
  });

  const mutDeadline = useMutation({
    mutationFn: async (vars: {
      id: string;
      deadline: string;
      izinkan_terlambat: boolean;
      penalti_terlambat: number;
      maks_durasi_simulasi_menit: number;
      maks_durasi_dokumentasi_menit: number;
      penalti_overtime_simulasi: number;
      penalti_overtime_dokumentasi: number;
    }) => {
      if (!ownerId) throw new Error("Sesi tidak valid.");
      await updateDeadlineTugas(vars.id, ownerId, vars.deadline, vars.izinkan_terlambat, {
        penalti_terlambat: vars.penalti_terlambat,
        maks_durasi_simulasi_menit: vars.maks_durasi_simulasi_menit,
        maks_durasi_dokumentasi_menit: vars.maks_durasi_dokumentasi_menit,
        penalti_overtime_simulasi: vars.penalti_overtime_simulasi,
        penalti_overtime_dokumentasi: vars.penalti_overtime_dokumentasi,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["penugasan"] });
      setEditingTask(null);
      setEditDeadlineVal("");
      setEditAllowLate(false);
      setEditLatePenalty(String(DEFAULT_PENALTI_TERLAMBAT));
      setEditSimDuration(String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT));
      setEditDocDuration(String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT));
      setEditSimPenalty(String(DEFAULT_PENALTI_OVERTIME_SIMULASI));
      setEditDocPenalty(String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI));
      setEditError(null);
    },
    onError: (err: unknown) => {
      setEditError(err instanceof Error ? err.message : "Gagal memperbarui deadline.");
    },
  });

  const mutDelete = useMutation({
    mutationFn: async (id: string) => {
      if (!profile?.id) throw new Error("Sesi login dosen tidak valid.");
      await deleteTugas(id, profile.id);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["penugasan"] });
      setDeletingTask(null);
      setDeleteError(null);
    },
    onError: (err: unknown) => {
      setDeleteError(err instanceof Error ? err.message : "Gagal menghapus tugas praktikum.");
    },
  });

  const allTasks = qTugas.data ?? [];
  const visibleTasks = useMemo(
    () => allTasks.filter((t) => t.status !== "Diarsipkan"),
    [allTasks],
  );
  const archivedTasks = useMemo(
    () => allTasks.filter((t) => t.status === "Diarsipkan"),
    [allTasks],
  );

  // Ringkasan KPI 3 kartu atas
  const counts = useMemo(() => {
    const aktif = visibleTasks.filter((t) => t.status === "Aktif").length;
    const selesai = visibleTasks.filter((t) => t.status === "Selesai").length;
    const perluDitinjau = visibleTasks.reduce(
      (sum, t) => sum + (t.progress.perluDitinjau > 0 ? t.progress.perluDitinjau : 0),
      0,
    );
    return {
      semua: visibleTasks.length,
      aktif,
      selesai,
      diarsipkan: archivedTasks.length,
      perluDitinjau,
    };
  }, [visibleTasks, archivedTasks]);

  const classOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const k of qKelas.data ?? []) {
      map.set(k.id, k.nama_kelas);
    }
    for (const t of allTasks) {
      if (t.kelas?.id && !map.has(t.kelas.id)) {
        map.set(t.kelas.id, t.kelas.nama_kelas);
      }
    }
    return Array.from(map.entries()).map(([id, nama_kelas]) => ({ id, nama_kelas }));
  }, [qKelas.data, allTasks]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const baseList = statusTab === "Diarsipkan" ? archivedTasks : visibleTasks;
    return baseList.filter((t) => {
      if (statusTab !== "semua" && t.status !== statusTab) return false;
      if (kelasFilter !== "semua" && t.id_kelas !== kelasFilter) return false;
      if (q) {
        const hay = [
          t.skenario.judul,
          t.skenario.kode_skenario,
          t.skenario.versi,
          t.kelas.nama_kelas,
          t.kelas.kode_kelas || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleTasks, archivedTasks, statusTab, kelasFilter, search]);

  // Kelompokkan daftar berdasarkan status
  const groupedSections = useMemo(() => {
    const aktifList = filteredTasks.filter((t) => t.status === "Aktif");
    const selesaiList = filteredTasks.filter((t) => t.status === "Selesai");
    const arsipList = filteredTasks.filter((t) => t.status === "Diarsipkan");
    const groups: Array<{
      key: "Aktif" | "Selesai" | "Diarsipkan";
      label: string;
      dotCls: string;
      items: TugasPraktikum[];
    }> = [];

    if (aktifList.length > 0) {
      groups.push({
        key: "Aktif",
        label: `Aktif · ${aktifList.length}`,
        dotCls: "bg-olive-600",
        items: aktifList,
      });
    }
    if (selesaiList.length > 0) {
      groups.push({
        key: "Selesai",
        label: `Selesai · ${selesaiList.length}`,
        dotCls: "bg-slate-400",
        items: selesaiList,
      });
    }
    if (arsipList.length > 0) {
      groups.push({
        key: "Diarsipkan",
        label: `Diarsipkan · ${arsipList.length}`,
        dotCls: "bg-amber-400",
        items: arsipList,
      });
    }
    return groups;
  }, [filteredTasks]);

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!form.id_skenario || !form.id_kelas || !form.deadline) {
      setCreateError("Harap pilih skenario, kelas tujuan, dan batas waktu pengerjaan.");
      return;
    }
    mutCreate.mutate();
  };

  const openEditDeadline = (task: TugasPraktikum) => {
    setOpenMenuId(null);
    setEditingTask(task);
    setEditDeadlineVal(toDatetimeLocalValue(task.deadline));
    setEditAllowLate(Boolean(task.izinkan_terlambat));
    setEditLatePenalty(String(task.penalti_terlambat ?? DEFAULT_PENALTI_TERLAMBAT));
    setEditSimDuration(
      String(task.maks_durasi_simulasi_menit ?? DEFAULT_MAKS_DURASI_SIMULASI_MENIT),
    );
    setEditDocDuration(
      String(task.maks_durasi_dokumentasi_menit ?? DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
    );
    setEditSimPenalty(
      String(task.penalti_overtime_simulasi ?? DEFAULT_PENALTI_OVERTIME_SIMULASI),
    );
    setEditDocPenalty(
      String(task.penalti_overtime_dokumentasi ?? DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
    );
    setEditError(null);
  };

  const handleSaveDeadline = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTask || !editDeadlineVal) {
      setEditError("Batas waktu tidak boleh kosong.");
      return;
    }
    mutDeadline.mutate({
      id: editingTask.id,
      deadline: editDeadlineVal,
      izinkan_terlambat: editAllowLate,
      penalti_terlambat: parseClampedInt(
        editLatePenalty,
        DEFAULT_PENALTI_TERLAMBAT,
        0,
        50,
      ),
      maks_durasi_simulasi_menit: parseClampedInt(
        editSimDuration,
        DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
        1,
        60,
      ),
      maks_durasi_dokumentasi_menit: parseClampedInt(
        editDocDuration,
        DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
        1,
        30,
      ),
      penalti_overtime_simulasi: parseClampedInt(
        editSimPenalty,
        DEFAULT_PENALTI_OVERTIME_SIMULASI,
        0,
        20,
      ),
      penalti_overtime_dokumentasi: parseClampedInt(
        editDocPenalty,
        DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
        0,
        20,
      ),
    });
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 pb-12">
      {/* 1. Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted">
            Portal Dosen UNPAD /{" "}
            <span className="font-semibold text-olive-600">Distribusi Tugas</span>
          </p>
          <h1 className="mt-1 text-2xl font-bold text-navy-900 sm:text-3xl">
            Penugasan Praktikum
          </h1>
          <p className="mt-1 text-sm text-muted">
            Jadwalkan skenario ke kelas dan pantau progres pengerjaan.
          </p>
        </div>

        <button
          data-tour="penugasan-header"
          type="button"
          onClick={() => {
            setCreateError(null);
            setIsCreateOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800"
        >
          <Plus size={16} className="text-gold-400" /> Buat Tugas Baru
        </button>
      </header>

      {/* 2. Tiga Kartu KPI Ringkas */}
      <div data-tour="penugasan-kpi" className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#1D5EA8] bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-muted">Tugas aktif</p>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF5FF] text-[#1D5EA8]">
                <CalendarClock size={22} />
              </span>
            </div>
            <p className="mt-1.5 text-3xl font-bold tabular-nums text-[#1D5EA8]">
              {counts.aktif}
            </p>
          </div>
          <p className="mt-2.5 text-xs text-muted">Penugasan praktikum sedang berjalan</p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-[#FDE68A] bg-[#FEF5D4] p-5 shadow-sm">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-navy-900">Perlu ditinjau</p>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-[#B45309] shadow-xs">
                <ClipboardCheck size={22} />
              </span>
            </div>
            <p className="mt-1.5 text-3xl font-bold tabular-nums text-[#B45309]">
              {counts.perluDitinjau}
            </p>
          </div>
          <p className="mt-2.5 text-xs text-amber-900/80">
            Sesi mahasiswa menunggu validasi dosen
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-[#047857] bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium text-muted">Tugas selesai</p>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#ECFDF5] text-[#047857]">
                <CheckCircle2 size={22} />
              </span>
            </div>
            <p className="mt-1.5 text-3xl font-bold tabular-nums text-[#047857]">
              {counts.selesai}
            </p>
          </div>
          <p className="mt-2.5 text-xs text-muted">Penugasan praktikum telah berakhir</p>
        </div>
      </div>

      {/* 3. Bar Filter & Pencarian */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div data-tour="penugasan-tabs" className="flex flex-wrap items-center gap-3">
          {/* Tab Status Segmented Utama */}
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 text-xs font-medium">
            {(
              [
                { id: "semua", label: "Semua", count: counts.semua },
                { id: "Aktif", label: "Aktif", count: counts.aktif },
                { id: "Selesai", label: "Selesai", count: counts.selesai },
              ] as const
            ).map((tab) => {
              const active = statusTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusTab(tab.id)}
                  className={cn(
                    "rounded-lg px-3.5 py-1.5 transition",
                    active
                      ? "bg-slate-900 font-semibold text-white shadow-xs"
                      : "text-muted hover:text-ink",
                  )}
                >
                  {tab.label}{" "}
                  <span
                    className={cn(
                      "ml-0.5 tabular-nums",
                      active ? "text-slate-300" : "opacity-75",
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Tab Arsip Terpisah */}
          <button
            type="button"
            onClick={() => setStatusTab("Diarsipkan")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition",
              statusTab === "Diarsipkan"
                ? "border-slate-900 bg-slate-900 font-semibold text-white"
                : "border-line bg-white text-muted hover:bg-slate-50 hover:text-ink",
            )}
          >
            <Archive size={13} />
            Arsip{" "}
            <span
              className={cn(
                "tabular-nums",
                statusTab === "Diarsipkan" ? "text-slate-300" : "opacity-75",
              )}
            >
              {counts.diarsipkan}
            </span>
          </button>
        </div>

        {/* Pencarian & Filter Kelas */}
        <div data-tour="penugasan-search" className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[230px] sm:w-64">
            <Search
              size={14}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari judul atau kode skenario"
              className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-xs text-ink outline-none placeholder:text-muted/70 focus:border-navy-900"
            />
          </div>

          <UiSelect
            value={kelasFilter}
            onChange={(e) => setKelasFilter(e.target.value)}
            aria-label="Filter kelas"
            className="rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-medium text-ink outline-none focus:border-navy-900"
          >
            <option value="semua">Semua kelas</option>
            {classOptions.map((k) => (
              <option key={k.id} value={k.id}>
                {k.nama_kelas}
              </option>
            ))}
          </UiSelect>
        </div>
      </div>

      {statusError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
        >
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="rounded p-0.5 text-red-700 hover:bg-red-100"
            aria-label="Tutup pesan galat"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 4. Daftar Penugasan Terkelompok */}
      <section data-tour="penugasan-list" className="rounded-2xl border border-line bg-white">
        {/* Header Kolom */}
        <div className="hidden grid-cols-[minmax(0,1.9fr)_minmax(150px,0.9fr)_minmax(150px,0.8fr)_128px] items-center gap-4 border-y border-slate-200 bg-slate-50 px-6 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:grid">
          <span>Skenario</span>
          <span>Batas Waktu</span>
          <span>Progres</span>
          <span className="text-center">Aksi</span>
        </div>

        {qTugas.isLoading ? (
          <div className="flex flex-col items-center justify-center py-14 text-muted">
            <Loader2 size={24} className="animate-spin text-navy-900" />
            <p className="mt-3 text-xs">Memuat penugasan praktikum...</p>
          </div>
        ) : qTugas.isError ? (
          <div className="p-8 text-center text-sm text-red-700">
            <p className="font-semibold">Gagal memuat daftar penugasan.</p>
            <button
              type="button"
              onClick={() => qTugas.refetch()}
              className="mt-2 text-xs font-medium text-navy-900 underline"
            >
              Coba muat ulang
            </button>
          </div>
        ) : groupedSections.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-ink">
              {statusTab === "Diarsipkan"
                ? archivedTasks.length === 0
                  ? "Belum ada tugas praktikum yang diarsipkan."
                  : "Tidak ada tugas arsip yang cocok dengan filter."
                : visibleTasks.length === 0
                  ? "Belum ada tugas praktikum yang dibagikan."
                  : "Tidak ada tugas yang cocok dengan filter."}
            </p>
            <p className="mt-1 text-xs text-muted">
              {statusTab === "Diarsipkan"
                ? "Tugas yang Anda arsipkan akan tampil di tab ini dan dapat dipulihkan atau dihapus kapan saja."
                : visibleTasks.length === 0
                  ? "Klik + Buat Tugas Baru untuk menjadwalkan skenario ke kelas."
                  : "Ubah pencarian atau pilihan filter untuk melihat tugas lainnya."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {groupedSections.map((group) => (
              <div key={group.key}>
                {/* Bar Judul Grup (hanya tampil saat tab Semua aktif) */}
                {statusTab === "semua" && (
                  <div className="flex items-center gap-2 border-b border-line bg-emerald-50/50 px-6 py-2.5 text-xs font-semibold text-ink">
                    <span className={cn("h-2 w-2 rounded-full", group.dotCls)} />
                    <span>{group.label}</span>
                  </div>
                )}

                {/* Baris Item */}
                <div className="divide-y divide-line">
                  {group.items.map((t) => {
                    const isActive = t.status === "Aktif";
                    const isScenarioArchived = t.skenario.status_rilis === "arsip";
                    const isPastDeadline =
                      isActive && new Date(t.deadline).getTime() < Date.now();
                    const needsReview = t.progress.perluDitinjau > 0;
                    const hasSubmissions = t.progress.totalSesi > 0 || t.progress.selesai > 0;
                    const pct =
                      t.progress.totalMahasiswa > 0
                        ? Math.min(
                            100,
                            Math.round((t.progress.selesai / t.progress.totalMahasiswa) * 100),
                          )
                        : 0;
                    const menuOpen = openMenuId === t.id;

                    return (
                      <div
                        key={t.id}
                        className="grid grid-cols-1 items-center gap-4 px-6 py-4 transition hover:bg-slate-50/60 md:grid-cols-[minmax(0,1.9fr)_minmax(150px,0.9fr)_minmax(150px,0.8fr)_128px]"
                      >
                        {/* Kolom 1: Skenario */}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">
                            {t.skenario.judul}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <span>
                              {t.skenario.kode_skenario} · {t.kelas.nama_kelas}
                            </span>
                            <span aria-hidden="true">·</span>
                            {(() => {
                              const j = (t.skenario.jenis || "").toLowerCase();
                              const badge = j.includes("kronis")
                                ? { label: "Kronis", cls: "bg-blue-50 text-blue-700" }
                                : j.includes("akut")
                                  ? { label: "Akut", cls: "bg-rose-50 text-rose-700" }
                                  : {
                                      label: "Swamedikasi",
                                      cls: "bg-amber-50 text-amber-700",
                                    };
                              return (
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                    badge.cls,
                                  )}
                                >
                                  {badge.label}
                                </span>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Kolom 2: Batas Waktu */}
                        <div className="text-xs tabular-nums">
                          <p
                            className={cn(
                              "font-medium",
                              isActive ? "text-ink" : "text-muted",
                            )}
                          >
                            {formatShortDateTime(t.deadline)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {t.izinkan_terlambat
                              ? t.penalti_terlambat > 0
                                ? `Boleh terlambat (−${t.penalti_terlambat} poin)`
                                : "Boleh terlambat (tanpa penalti)"
                              : "Ditutup saat tenggat"}
                          </p>
                          {isPastDeadline && (
                            <p className="mt-0.5 font-medium text-amber-700">
                              {t.izinkan_terlambat
                                ? "Lewat tenggat · masih dibuka"
                                : "Lewat tenggat · ditutup"}
                            </p>
                          )}
                        </div>

                        {/* Kolom 3: Progres */}
                        <div>
                          <p className="text-xs tabular-nums text-muted">
                            <span className="font-semibold text-ink">
                              {t.progress.selesai}/{t.progress.totalMahasiswa}
                            </span>{" "}
                            selesai
                          </p>
                          <div className="mt-2 h-1.5 w-full max-w-[140px] overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-olive-600 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        {/* Kolom 4: Aksi */}
                        <div className="flex items-center justify-end gap-2">
                          {needsReview ? (
                            <Link
                              to={`/dosen/antrean?tugas=${encodeURIComponent(t.id)}`}
                              className="inline-flex min-w-[72px] items-center justify-center rounded-lg bg-gold-400 px-3.5 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-gold-500"
                            >
                              Tinjau
                            </Link>
                          ) : (
                            <Link
                              to={`/dosen/rekap?tugas=${encodeURIComponent(t.id)}`}
                              className="inline-flex min-w-[72px] items-center justify-center rounded-lg border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-slate-50"
                            >
                              Rekap
                            </Link>
                          )}

                          {/* Menu Overflow ⋮ */}
                          <div
                            className="relative"
                            ref={menuOpen ? menuContainerRef : undefined}
                          >
                            <button
                              type="button"
                              aria-label="Aksi lainnya"
                              aria-expanded={menuOpen}
                              onClick={() => setOpenMenuId(menuOpen ? null : t.id)}
                              className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
                            >
                              <MoreVertical size={15} />
                            </button>

                            {menuOpen && (
                              <div className="absolute right-0 top-9 z-30 w-48 rounded-xl border border-line bg-white p-1.5 shadow-lg">
                                {needsReview && (
                                  <Link
                                    to={`/dosen/rekap?tugas=${encodeURIComponent(t.id)}`}
                                    onClick={() => setOpenMenuId(null)}
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                  >
                                    <BarChart3 size={13} className="text-muted" />
                                    Lihat Rekap Tugas
                                  </Link>
                                )}

                                <button
                                  type="button"
                                  onClick={() => openEditDeadline(t)}
                                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                >
                                  <Pencil size={13} className="text-muted" />
                                  Edit Deadline
                                </button>

                                {t.status === "Diarsipkan" ? (
                                  isScenarioArchived ? (
                                    <div
                                      title="Pulihkan skenario ini dari Bank Kasus terlebih dahulu jika ingin mengaktifkan penugasannya kembali."
                                      className="flex w-full cursor-not-allowed items-start gap-2 rounded-lg px-3 py-2 text-xs text-muted/80"
                                    >
                                      <Lock size={13} className="mt-0.5 shrink-0" />
                                      <div className="leading-tight">
                                        <p className="font-medium">Pulihkan ke Aktif</p>
                                        <p className="mt-0.5 text-[10px]">
                                          Pulihkan skenario di Bank Kasus dulu
                                        </p>
                                      </div>
                                    </div>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        disabled={mutStatus.isPending}
                                        onClick={() =>
                                          mutStatus.mutate({ id: t.id, status: "Aktif" })
                                        }
                                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                      >
                                        <RotateCcw size={13} className="text-olive-600" />
                                        Pulihkan ke Aktif
                                      </button>
                                      <button
                                        type="button"
                                        disabled={mutStatus.isPending}
                                        onClick={() =>
                                          mutStatus.mutate({ id: t.id, status: "Selesai" })
                                        }
                                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                      >
                                        <CheckCircle2 size={13} className="text-muted" />
                                        Pindah ke Selesai
                                      </button>
                                    </>
                                  )
                                ) : isActive ? (
                                  <button
                                    type="button"
                                    disabled={mutStatus.isPending}
                                    onClick={() =>
                                      mutStatus.mutate({ id: t.id, status: "Selesai" })
                                    }
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                  >
                                    <CheckCircle2 size={13} className="text-muted" />
                                    Tutup Sesi (Selesai)
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={mutStatus.isPending}
                                    onClick={() =>
                                      mutStatus.mutate({ id: t.id, status: "Aktif" })
                                    }
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                                  >
                                    <RotateCcw size={13} className="text-muted" />
                                    Aktifkan Kembali
                                  </button>
                                )}

                                <div className="my-1 border-t border-line" />

                                {t.status !== "Diarsipkan" && (
                                  <button
                                    type="button"
                                    disabled={mutStatus.isPending}
                                    onClick={() =>
                                      mutStatus.mutate({ id: t.id, status: "Diarsipkan" })
                                    }
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-50"
                                  >
                                    <Archive size={13} />
                                    Arsipkan Tugas
                                  </button>
                                )}

                                {hasSubmissions ? (
                                  <div
                                    title="Tugas sudah memiliki sesi/riwayat nilai mahasiswa sehingga tidak dapat dihapus permanen. Gunakan Arsipkan Tugas."
                                    className="flex w-full cursor-not-allowed items-start gap-2 rounded-lg px-3 py-2 text-xs text-muted/80"
                                  >
                                    <Lock size={13} className="mt-0.5 shrink-0" />
                                    <div className="leading-tight">
                                      <p className="font-medium">Hapus Permanen</p>
                                      <p className="mt-0.5 text-[10px]">
                                        Terkunci ({t.progress.totalSesi} sesi mahasiswa)
                                      </p>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setDeleteError(null);
                                      setDeletingTask(t);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                                  >
                                    <Trash2 size={13} />
                                    Hapus Permanen
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* MODAL BUAT TUGAS BARU */}
      {isCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-tugas-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="create-tugas-title" className="text-lg font-bold text-navy-900">
                  Buat Tugas Praktikum Baru
                </h3>
                <p className="mt-1 text-xs text-muted">
                  Mahasiswa di kelas tujuan akan melihat kasus ini di dasbor mereka sesuai status
                  yang dipilih.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-slate-100 hover:text-ink"
                aria-label="Tutup modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Skenario Praktikum
                </label>
                <UiSelect
                  required
                  value={form.id_skenario}
                  onChange={(e) => setForm({ ...form, id_skenario: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                >
                  <option value="" disabled>
                    {qSkenario.isLoading
                      ? "Memuat daftar skenario..."
                      : "-- Pilih Skenario Praktikum (Diterbitkan) --"}
                  </option>
                  {qSkenario.data?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.kode_skenario} · {s.judul} (v{s.versi})
                    </option>
                  ))}
                </UiSelect>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-ink">Kelas Tujuan</label>
                  <UiSelect
                    required
                    value={form.id_kelas}
                    onChange={(e) => setForm({ ...form, id_kelas: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                  >
                    <option value="" disabled>
                      -- Pilih Kelas --
                    </option>
                    {qKelas.data?.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.nama_kelas}
                      </option>
                    ))}
                  </UiSelect>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink">Status Awal</label>
                  <UiSelect
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as StatusTugas })
                    }
                    className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                  >
                    <option value="Aktif">Aktif (Langsung Dibuka)</option>
                    <option value="Selesai">Selesai (Ditutup)</option>
                  </UiSelect>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Batas Waktu (Deadline) Pengerjaan (WIB)
                </label>
                <input
                  type="datetime-local"
                  required
                  value={form.deadline}
                  onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                />
                {form.deadline &&
                  Number.isFinite(parseWibDatetimeLocal(form.deadline)) &&
                  parseWibDatetimeLocal(form.deadline) <= Date.now() && (
                    <p className="mt-1.5 text-xs font-medium text-amber-800">
                      Perhatian: Tenggat yang dipilih sudah lewat dari waktu saat ini.
                      {form.izinkan_terlambat
                        ? " Mahasiswa tetap dapat mengerjakan dengan status terlambat."
                        : " Mahasiswa tidak akan bisa memulai kecuali opsi Izinkan Terlambat diaktifkan."}
                    </p>
                  )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Kebijakan Setelah Tenggat
                </label>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, izinkan_terlambat: false })}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left text-xs transition",
                      !form.izinkan_terlambat
                        ? "border-navy-900 bg-navy-900/5 font-semibold text-navy-900"
                        : "border-line bg-white text-muted hover:bg-slate-50",
                    )}
                  >
                    <p className="font-semibold text-ink">Blokir Setelah Tenggat</p>
                    <p className="mt-0.5 text-[11px] font-normal text-muted">
                      Mahasiswa tidak dapat memulai jika melewati tenggat.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, izinkan_terlambat: true })}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left text-xs transition",
                      form.izinkan_terlambat
                        ? "border-navy-900 bg-navy-900/5 font-semibold text-navy-900"
                        : "border-line bg-white text-muted hover:bg-slate-50",
                    )}
                  >
                    <p className="font-semibold text-ink">Izinkan Terlambat</p>
                    <p className="mt-0.5 text-[11px] font-normal text-muted">
                      Mahasiswa tetap boleh mengerjakan meski lewat tenggat.
                    </p>
                  </button>
                </div>

                {form.izinkan_terlambat && (
                  <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                    <label className="block text-xs font-semibold text-amber-950">
                      Pengurangan Nilai Keterlambatan Tenggat (poin)
                    </label>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={form.penalti_terlambat}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            penalti_terlambat: sanitizeDigitInput(e.target.value),
                          })
                        }
                        onBlur={() =>
                          setForm((prev) => ({
                            ...prev,
                            penalti_terlambat: String(
                              parseClampedInt(
                                prev.penalti_terlambat,
                                DEFAULT_PENALTI_TERLAMBAT,
                                0,
                                50,
                              ),
                            ),
                          }))
                        }
                        className="w-24 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                      />
                      <span className="text-[11px] text-amber-900">
                        Default rekomendasi: <b>−{DEFAULT_PENALTI_TERLAMBAT} poin</b> (isi 0 jika
                        tanpa pengurangan). Dihitung jika mulai melewati tenggat.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-line bg-slate-50/70 p-3.5">
                <p className="text-xs font-semibold text-ink">
                  Batas Durasi &amp; Pengurangan Nilai Lebih Waktu
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Tentukan batas waktu sesi simulasi (1–60 menit) dan dokumentasi (1–30 menit),
                  serta pengurangan nilai jika melebihi batas (0–20 poin).
                </p>
                <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Simulasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.maks_durasi_simulasi_menit}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          maks_durasi_simulasi_menit: sanitizeDigitInput(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setForm((prev) => ({
                          ...prev,
                          maks_durasi_simulasi_menit: String(
                            parseClampedInt(
                              prev.maks_durasi_simulasi_menit,
                              DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
                              1,
                              60,
                            ),
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Lebih Durasi Simulasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.penalti_overtime_simulasi}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          penalti_overtime_simulasi: sanitizeDigitInput(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setForm((prev) => ({
                          ...prev,
                          penalti_overtime_simulasi: String(
                            parseClampedInt(
                              prev.penalti_overtime_simulasi,
                              DEFAULT_PENALTI_OVERTIME_SIMULASI,
                              0,
                              20,
                            ),
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Dokumentasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.maks_durasi_dokumentasi_menit}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          maks_durasi_dokumentasi_menit: sanitizeDigitInput(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setForm((prev) => ({
                          ...prev,
                          maks_durasi_dokumentasi_menit: String(
                            parseClampedInt(
                              prev.maks_durasi_dokumentasi_menit,
                              DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
                              1,
                              30,
                            ),
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Lebih Durasi Dokumentasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.penalti_overtime_dokumentasi}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          penalti_overtime_dokumentasi: sanitizeDigitInput(e.target.value),
                        })
                      }
                      onBlur={() =>
                        setForm((prev) => ({
                          ...prev,
                          penalti_overtime_dokumentasi: String(
                            parseClampedInt(
                              prev.penalti_overtime_dokumentasi,
                              DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
                              0,
                              20,
                            ),
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                </div>
              </div>

              {createError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-muted transition hover:bg-slate-50 hover:text-ink"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={mutCreate.isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50"
                >
                  {mutCreate.isPending ? "Menyimpan..." : "Simpan & Distribusikan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDIT DEADLINE */}
      {editingTask && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-deadline-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-gold-100 text-amber-900">
                  <CalendarClock size={18} />
                </span>
                <div>
                  <h3 id="edit-deadline-title" className="text-base font-bold text-navy-900">
                    Ubah Batas Waktu Tugas
                  </h3>
                  <p className="text-xs text-muted">
                    {editingTask.skenario.kode_skenario} · {editingTask.kelas.nama_kelas}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="rounded-lg p-1 text-muted hover:bg-slate-100 hover:text-ink"
                aria-label="Tutup modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveDeadline} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Batas Waktu (Deadline) Baru (WIB)
                </label>
                <input
                  type="datetime-local"
                  required
                  value={editDeadlineVal}
                  onChange={(e) => setEditDeadlineVal(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                />
                {editDeadlineVal &&
                  Number.isFinite(parseWibDatetimeLocal(editDeadlineVal)) &&
                  parseWibDatetimeLocal(editDeadlineVal) <= Date.now() && (
                    <p className="mt-1.5 text-xs font-medium text-amber-800">
                      Perhatian: Tenggat baru sudah lewat dari waktu saat ini.
                      {editAllowLate
                        ? " Mahasiswa tetap dapat mengerjakan dengan status terlambat."
                        : " Mahasiswa tidak akan bisa memulai sesi baru kecuali opsi Izinkan Terlambat diaktifkan."}
                    </p>
                  )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Kebijakan Setelah Tenggat
                </label>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setEditAllowLate(false)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-xs transition",
                      !editAllowLate
                        ? "border-navy-900 bg-navy-900/5 font-semibold text-navy-900"
                        : "border-line bg-white text-muted hover:bg-slate-50",
                    )}
                  >
                    <p className="font-semibold text-ink">Blokir Setelah Tenggat</p>
                    <p className="mt-0.5 text-[11px] font-normal text-muted">
                      Ditutup otomatis saat tenggat lewat.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditAllowLate(true)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-xs transition",
                      editAllowLate
                        ? "border-navy-900 bg-navy-900/5 font-semibold text-navy-900"
                        : "border-line bg-white text-muted hover:bg-slate-50",
                    )}
                  >
                    <p className="font-semibold text-ink">Izinkan Terlambat</p>
                    <p className="mt-0.5 text-[11px] font-normal text-muted">
                      Tetap boleh dikerjakan lewat tenggat.
                    </p>
                  </button>
                </div>

                {editAllowLate && (
                  <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                    <label className="block text-xs font-semibold text-amber-950">
                      Pengurangan Nilai Keterlambatan Tenggat (poin)
                    </label>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={editLatePenalty}
                        onChange={(e) => setEditLatePenalty(sanitizeDigitInput(e.target.value))}
                        onBlur={() =>
                          setEditLatePenalty(
                            String(
                              parseClampedInt(editLatePenalty, DEFAULT_PENALTI_TERLAMBAT, 0, 50),
                            ),
                          )
                        }
                        className="w-24 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                      />
                      <span className="text-[11px] text-amber-900">
                        Default: <b>−{DEFAULT_PENALTI_TERLAMBAT} poin</b> (0 = tanpa penalti).
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-line bg-slate-50/70 p-3.5">
                <p className="text-xs font-semibold text-ink">
                  Batas Durasi &amp; Pengurangan Nilai Lebih Waktu
                </p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Simulasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editSimDuration}
                      onChange={(e) => setEditSimDuration(sanitizeDigitInput(e.target.value))}
                      onBlur={() =>
                        setEditSimDuration(
                          String(
                            parseClampedInt(
                              editSimDuration,
                              DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
                              1,
                              60,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Simulasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editSimPenalty}
                      onChange={(e) => setEditSimPenalty(sanitizeDigitInput(e.target.value))}
                      onBlur={() =>
                        setEditSimPenalty(
                          String(
                            parseClampedInt(
                              editSimPenalty,
                              DEFAULT_PENALTI_OVERTIME_SIMULASI,
                              0,
                              20,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Dokumentasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editDocDuration}
                      onChange={(e) => setEditDocDuration(sanitizeDigitInput(e.target.value))}
                      onBlur={() =>
                        setEditDocDuration(
                          String(
                            parseClampedInt(
                              editDocDuration,
                              DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
                              1,
                              30,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Dokumentasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editDocPenalty}
                      onChange={(e) => setEditDocPenalty(sanitizeDigitInput(e.target.value))}
                      onBlur={() =>
                        setEditDocPenalty(
                          String(
                            parseClampedInt(
                              editDocPenalty,
                              DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
                              0,
                              20,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                </div>
              </div>

              {editError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {editError}
                </div>
              )}

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-muted hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={mutDeadline.isPending}
                  className="rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50"
                >
                  {mutDeadline.isPending ? "Menyimpan..." : "Simpan Perubahan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI HAPUS TUGAS */}
      {deletingTask && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tugas-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-red-50 text-red-700">
                  <Trash2 size={18} />
                </span>
                <div>
                  <h3 id="delete-tugas-title" className="text-base font-bold text-navy-900">
                    Hapus Tugas Praktikum?
                  </h3>
                  <p className="text-xs text-muted">
                    Tindakan ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeletingTask(null)}
                className="rounded-lg p-1 text-muted hover:bg-slate-100 hover:text-ink"
                aria-label="Tutup modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs">
              <p className="font-bold text-ink">{deletingTask.skenario.judul}</p>
              <p className="mt-0.5 text-muted">
                {deletingTask.skenario.kode_skenario} · v{deletingTask.skenario.versi} ·{" "}
                {deletingTask.kelas.nama_kelas}
              </p>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-muted">
              Belum ada mahasiswa yang memulai simulasi pada tugas ini, sehingga penugasan dapat
              dihapus secara bersih dari database.
            </p>

            {deleteError && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {deleteError}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5 border-t border-line pt-4">
              <button
                type="button"
                disabled={mutDelete.isPending}
                onClick={() => setDeletingTask(null)}
                className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-muted hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={mutDelete.isPending}
                onClick={() => mutDelete.mutate(deletingTask.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                {mutDelete.isPending && <Loader2 size={13} className="animate-spin" />}
                {mutDelete.isPending ? "Menghapus..." : "Hapus Permanen"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
