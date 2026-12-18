import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileEdit,
  FileText,
  Flag,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Target,
  UserCheck,
  Wrench,
  X,
} from "lucide-react";
import {
  fetchDocumentationEvaluationApi,
  recalculateDocumentationEvaluationApi,
  submitDosenDocumentationReviewApi,
  type DocumentationEvaluationBundle,
  type StatusDokumentasi,
} from "@/api/dokumentasiEval";
import type { DocumentationRecord } from "@/api/evaluation";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { useAuthStore } from "@/store/authStore";
import { cn, formatDate } from "@/lib/utils";

const STATUS_META: Record<
  StatusDokumentasi,
  { label: string; cls: string; icon: typeof CheckCircle2 }
> = {
  belum_diisi: {
    label: "Belum Diisi",
    cls: "border border-slate-200 bg-slate-100 text-slate-700",
    icon: AlertCircle,
  },
  otomatis: {
    label: "Evaluasi Otomatis",
    cls: "border border-olive-600/25 bg-olive-100 text-olive-700",
    icon: CheckCircle2,
  },
  perlu_ditinjau_dosen: {
    label: "Perlu Ditinjau Dosen",
    cls: "border border-gold-400/60 bg-gold-100 text-amber-900",
    icon: Flag,
  },
  selesai_ditinjau: {
    label: "Selesai Ditinjau Dosen",
    cls: "border border-navy-900/20 bg-navy-900 text-white",
    icon: UserCheck,
  },
};

const DOC_FIELD_LABELS: Record<string, string> = {
  nama_pasien: "Nama Pasien / Pendamping",
  usia_pasien: "Usia / Kategori Usia",
  jenis_kelamin: "Jenis Kelamin",
  nama_dokter: "Nama Dokter",
  keluhan_diagnosa: "Keluhan Utama / Diagnosa",
  riwayat_alergi: "Riwayat Alergi Obat",
  obat_lain_penyerta: "Obat Lain / Kondisi Penyerta",
  nama_obat_dosis: "Daftar Obat, Dosis & Aturan Pakai",
  instruksi_khusus: "Instruksi Khusus & Penyimpanan",
  edukasi_tindak_lanjut: "Ringkasan Edukasi & Tindak Lanjut",
  durasi_pengisian_detik: "Durasi Pengisian",
  waktu_pengisian: "Batas Waktu Pengisian",
};

function formatDocFieldLabel(raw: string): string {
  const key = (raw || "").trim().toLowerCase();
  if (DOC_FIELD_LABELS[key]) return DOC_FIELD_LABELS[key];
  return raw ? raw.replace(/_/g, " ") : "Formulir Dokumentasi";
}

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return String(Math.round(Number(val)));
}

type DocEvalTab = "audit" | "akurasi" | "umpanBalik" | "jawaban";

interface Props {
  sessionId: string;
  isDosenView: boolean;
  compact?: boolean;
  answersModalOpen?: boolean;
  onCloseAnswersModal?: () => void;
  onHasDocumentationChange?: (exists: boolean) => void;
}

export function DocumentationEvaluationPanel({
  sessionId,
  isDosenView,
  compact = false,
  answersModalOpen,
  onCloseAnswersModal,
  onHasDocumentationChange,
}: Props) {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();

  const [bundle, setBundle] = useState<DocumentationEvaluationBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [recalculating, setRecalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [internalAnswersOpen, setInternalAnswersOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DocEvalTab>("audit");
  const [scoreModal, setScoreModal] = useState<
    "sistem" | "resmi" | "kelengkapan" | "akurasi" | "konsistensi" | null
  >(null);

  const isControlledModal = typeof answersModalOpen === "boolean";
  const isAnswersOpen = isControlledModal ? answersModalOpen : internalAnswersOpen;
  const closeAnswersModal = useCallback(() => {
    if (isControlledModal) {
      onCloseAnswersModal?.();
    } else {
      setInternalAnswersOpen(false);
    }
  }, [isControlledModal, onCloseAnswersModal]);

  // State Override Dosen
  const [skorKelengkapanInput, setSkorKelengkapanInput] = useState("");
  const [skorAkurasiInput, setSkorAkurasiInput] = useState("");
  const [skorKonsistensiInput, setSkorKonsistensiInput] = useState("");
  const [nilaiInput, setNilaiInput] = useState("");
  const [catatanInput, setCatatanInput] = useState("");
  const [alasanInput, setAlasanInput] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const hydrateReviewForm = useCallback((res: DocumentationEvaluationBundle) => {
    const ev = res.evaluation;
    if (!ev) return;
    const base = ev.nilai_resmi_dokumentasi ?? ev.skor_dokumentasi_tampil;
    const kBase = ev.skor_kelengkapan_dosen ?? ev.skor_kelengkapan;
    const aBase = ev.skor_akurasi_dosen ?? ev.skor_akurasi_klinis;
    const cBase = ev.skor_konsistensi_dosen ?? ev.skor_konsistensi_transkrip;
    setSkorKelengkapanInput(kBase != null ? String(Math.round(Number(kBase))) : "");
    setSkorAkurasiInput(aBase != null ? String(Math.round(Number(aBase))) : "");
    setSkorKonsistensiInput(cBase != null ? String(Math.round(Number(cBase))) : "");
    setNilaiInput(base != null ? String(Math.round(Number(base))) : "");
    setCatatanInput(ev.komentar_dosen_dokumentasi || "");
    setAlasanInput("");
  }, []);

  const handlePillarChange = (
    pillar: "k" | "a" | "c",
    val: string,
  ) => {
    const nextK = pillar === "k" ? val : skorKelengkapanInput;
    const nextA = pillar === "a" ? val : skorAkurasiInput;
    const nextC = pillar === "c" ? val : skorKonsistensiInput;
    if (pillar === "k") setSkorKelengkapanInput(val);
    if (pillar === "a") setSkorAkurasiInput(val);
    if (pillar === "c") setSkorKonsistensiInput(val);

    const kNum = Number(nextK);
    const aNum = Number(nextA);
    const cNum = Number(nextC);
    if (
      nextK.trim() !== "" &&
      nextA.trim() !== "" &&
      nextC.trim() !== "" &&
      Number.isFinite(kNum) &&
      Number.isFinite(aNum) &&
      Number.isFinite(cNum)
    ) {
      const metaObj = (bundle?.evaluation?.metadata_evaluasi || {}) as Record<string, unknown>;
      const overtimePen = Number(metaObj.penalti_waktu_dokumentasi ?? 0);
      const validOvertimePen = Number.isFinite(overtimePen) && overtimePen > 0 ? overtimePen : 0;
      const weighted = Math.max(
        0,
        Math.min(100, Math.round(0.35 * kNum + 0.35 * aNum + 0.3 * cNum - validOvertimePen)),
      );
      setNilaiInput(String(weighted));
    }
  };

  const loadData = useCallback(async () => {
    if (!sessionId) {
      setLoading(false);
      onHasDocumentationChange?.(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchDocumentationEvaluationApi(sessionId, { autoEvaluate: true });
      setBundle(res);
      onHasDocumentationChange?.(Boolean(res.documentation));
      hydrateReviewForm(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat penilaian dokumentasi.");
    } finally {
      setLoading(false);
    }
  }, [sessionId, hydrateReviewForm, onHasDocumentationChange]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!isAnswersOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAnswersModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAnswersOpen, closeAnswersModal]);

  const handleRecalculate = async () => {
    if (!sessionId || recalculating) return;
    setRecalculating(true);
    setError(null);
    try {
      const updated = await recalculateDocumentationEvaluationApi(sessionId);
      setBundle(updated);
      onHasDocumentationChange?.(Boolean(updated.documentation));
      hydrateReviewForm(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengevaluasi ulang dokumentasi.");
    } finally {
      setRecalculating(false);
    }
  };

  const handleSubmitDosenOverride = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile?.id || !sessionId || savingReview) return;
    setSaveErr(null);
    setSaveMsg(null);

    const parsed = Number(nilaiInput);
    if (nilaiInput.trim() === "" || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setSaveErr("Nilai resmi dokumentasi harus antara 0 sampai 100.");
      return;
    }

    const parseOptionalPillar = (
      raw: string,
      label: string,
    ): { value: number | null; error?: string } => {
      if (raw.trim() === "") return { value: null };
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return { value: null, error: `${label} harus berupa angka antara 0 sampai 100.` };
      }
      return { value: Number(n.toFixed(2)) };
    };

    const kParsed = parseOptionalPillar(skorKelengkapanInput, "Skor Kelengkapan");
    if (kParsed.error) return setSaveErr(kParsed.error);
    const aParsed = parseOptionalPillar(skorAkurasiInput, "Skor Akurasi Klinis");
    if (aParsed.error) return setSaveErr(aParsed.error);
    const cParsed = parseOptionalPillar(skorKonsistensiInput, "Skor Konsistensi Transkrip");
    if (cParsed.error) return setSaveErr(cParsed.error);

    setSavingReview(true);
    try {
      await submitDosenDocumentationReviewApi({
        sessionId,
        idDosen: profile.id,
        authUserId: profile.auth_user_id,
        namaDosen: profile.nama_lengkap,
        skorKelengkapanDosen: kParsed.value,
        skorAkurasiDosen: aParsed.value,
        skorKonsistensiDosen: cParsed.value,
        nilaiResmiDokumentasi: Math.round(parsed),
        komentarDosenDokumentasi: catatanInput,
        alasanPerubahan: alasanInput,
      });
      await loadData();
      void qc.invalidateQueries({ queryKey: ["dosen", "antrean"] });
      void qc.invalidateQueries({ queryKey: ["dosen", "rekap"] });
      void qc.invalidateQueries({ queryKey: ["dosen", "dashboard"] });
      setSaveMsg("Nilai resmi dokumentasi dan catatan dosen berhasil disimpan.");
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : "Gagal menyimpan tinjauan dokumentasi.");
    } finally {
      setSavingReview(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-muted">
        <Loader2 size={26} className="animate-spin text-navy-900" />
        <p className="mt-3 text-xs font-medium">
          Menyiapkan hasil penilaian dokumentasi...
        </p>
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="rounded-2xl border border-red-200 bg-white p-8 text-center">
        <AlertCircle size={30} className="mx-auto text-red-600" />
        <h3 className="mt-3 text-base font-bold text-navy-900">
          Penilaian Dokumentasi Tidak Dapat Dimuat
        </h3>
        <p className="mt-1.5 text-xs text-muted">{error}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
        >
          <RefreshCw size={13} /> Coba Muat Ulang
        </button>
      </div>
    );
  }

  const doc = bundle?.documentation ?? null;
  const ev = bundle?.evaluation ?? null;
  const reviewer = bundle?.reviewer ?? null;

  if (!doc) {
    const sessStatus = String(bundle?.session?.status_evaluasi || "").toLowerCase();
    const canFillDoc =
      !isDosenView &&
      sessStatus !== "berjalan" &&
      sessStatus !== "tidak_cukup_data" &&
      sessStatus !== "tidak_dapat_dinilai";
    return (
      <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center">
        <AlertCircle size={30} className="mx-auto text-amber-600" />
        <h3 className="mt-3 text-base font-bold text-navy-900">
          Dokumentasi Belum Diisi
        </h3>
        <p className="mt-1 text-xs text-muted">
          {isDosenView
            ? "Mahasiswa belum mengisi formulir dokumentasi untuk sesi ini."
            : sessStatus === "berjalan"
              ? "Selesaikan sesi simulasi terlebih dahulu sebelum mengisi formulir dokumentasi."
              : sessStatus === "tidak_cukup_data" || sessStatus === "tidak_dapat_dinilai"
                ? "Sesi ini belum memiliki data percakapan yang cukup untuk dinilai dokumentasinya."
                : "Lengkapi formulir dokumentasi konseling untuk melihat hasil penilaiannya."}
        </p>
        {canFillDoc && (
          <Link
            to={`/dokumentasi?sesi=${encodeURIComponent(sessionId)}`}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-navy-800"
          >
            <FileEdit size={14} /> Mulai Isi Dokumentasi
          </Link>
        )}
      </div>
    );
  }

  const statusKey: StatusDokumentasi = ev?.status_penilaian ?? "otomatis";
  const stMeta = STATUS_META[statusKey] || STATUS_META.otomatis;
  const StIcon = stMeta.icon;

  const sysScore = ev?.skor_dokumentasi_tampil ?? null;
  const sysRaw = ev?.skor_dokumentasi_mentah ?? null;
  const officialScore = ev?.nilai_resmi_dokumentasi ?? sysScore;
  const isReviewed = Boolean(ev?.is_overridden) || statusKey === "selesai_ditinjau";
  const totalPenalti = Number(ev?.total_penalti ?? 0);
  const penaltiMinor = Number(ev?.total_penalti_minor ?? 0);
  const penaltiKlinis = Number(ev?.total_penalti_klinis ?? 0);
  const penaltiFabrikasi = Number(ev?.total_penalti_fabrikasi ?? 0);

  const detailKelengkapan = ev?.detail_kelengkapan ?? [];
  const detailAkurasi = ev?.detail_akurasi_klinis ?? [];
  const detailFabrikasi = ev?.detail_konsistensi_fabrikasi ?? [];
  const umpanBalik = ev?.umpan_balik_dokumentasi ?? {};

  const hasSevereFinding = detailFabrikasi.some(
    (f) => f.jenis === "fabrikasi" || f.jenis === "kesalahan_klinis" || f.tingkat === "berat",
  );

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {bundle?.persisted === false && (
        <div className="rounded-xl border border-gold-400/60 bg-gold-100/70 px-4 py-3 text-xs text-amber-950">
          Hasil penilaian berhasil dihitung sementara, namun penyimpanan permanen belum aktif di
          server. Hubungi administrator apabila pesan ini terus muncul.
        </div>
      )}

      {/* Header Ringkas tanpa kotak, seragam dengan Rapor Evaluasi KIE */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">
              Rapor Dokumentasi Konseling
            </h1>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
                stMeta.cls,
              )}
            >
              <StIcon size={13} /> {stMeta.label}
            </span>
          </div>

          <div data-tour="doc-eval-actions" className="flex flex-wrap items-center gap-2 print:hidden">
            {!isDosenView &&
              String(bundle?.session?.mode || "").toLowerCase() === "mandiri" &&
              !isReviewed && (
                <Link
                  to={`/dokumentasi?sesi=${encodeURIComponent(sessionId)}&edit=1`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-navy-900/25 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-sky-100"
                >
                  <FileText size={13} /> Ubah Dokumentasi
                </Link>
              )}
            {!isDosenView &&
              String(bundle?.session?.mode || "").toLowerCase() !== "praktikum" &&
              !isReviewed && (
              <button
                type="button"
                disabled={recalculating}
                onClick={() => void handleRecalculate()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {recalculating ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                {recalculating ? "Mengevaluasi..." : "Evaluasi Ulang"}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-0.5 text-sm text-muted">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Clock size={14} /> Durasi pengisian {formatMmSs(doc.durasi_pengisian_detik || 0)}
          </span>
          <span>
            {(() => {
              const meta = (ev?.metadata_evaluasi || {}) as Record<string, unknown>;
              const limitActive =
                meta.batas_waktu_dokumentasi_aktif !== undefined
                  ? meta.batas_waktu_dokumentasi_aktif !== false
                  : meta.batas_waktu_aktif !== false;
              const limitSec = Number(meta.batas_waktu_dokumentasi_detik ?? 180) || 180;
              const limitLbl = formatMmSs(limitSec);
              if (!limitActive) return "Tanpa batas waktu (latihan mandiri)";
              const isOver =
                Boolean(doc.waktu_habis) || Number(doc.durasi_pengisian_detik || 0) > limitSec;
              if (!isOver) return "Selesai dalam batas waktu";
              const docPen = Number(meta.penalti_waktu_dokumentasi ?? 0);
              return docPen > 0
                ? `Melebihi batas ${limitLbl} (−${Math.round(docPen)} poin)`
                : `Melebihi batas ${limitLbl} (tanpa pengurangan)`;
            })()}
          </span>
        </div>
      </header>

      {/* Kartu Perbandingan Nilai Sistem vs Nilai Resmi + 3 Pilar */}
      <div data-tour="doc-eval-summary" className="grid gap-4 md:grid-cols-2">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setScoreModal("sistem")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setScoreModal("sistem");
            }
          }}
          className="flex h-full cursor-pointer flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-5 transition hover:border-navy-900/35 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="flex min-h-5 items-center text-xs font-semibold text-muted">
                  Nilai Dokumentasi Sistem
                </p>
                <div className="mt-1.5 flex min-h-9 items-baseline gap-2">
                  <span className="text-3xl font-bold tabular-nums text-navy-900">
                    {sysScore ?? "—"}
                  </span>
                  <span className="text-xs text-muted">/ 100</span>
                  {sysRaw != null && (
                    <span className="text-xs tabular-nums text-muted">
                      ({Number(sysRaw).toFixed(2)})
                    </span>
                  )}
                </div>
              </div>
              <span className="inline-flex min-h-5 shrink-0 items-center gap-1 text-[11px] font-medium text-muted print:hidden">
                <Info size={13} /> Rincian
              </span>
            </div>
          </div>
          <div className="mt-auto pt-3">
            <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-xs text-muted tabular-nums">
              <span>
                Kelengkapan (35%): <b className="text-ink">{fmtNum(ev?.skor_kelengkapan)}</b>
              </span>
              <span>
                Akurasi (35%): <b className="text-ink">{fmtNum(ev?.skor_akurasi_klinis)}</b>
              </span>
              <span>
                Konsistensi (30%):{" "}
                <b className="text-ink">{fmtNum(ev?.skor_konsistensi_transkrip)}</b>
              </span>
            </div>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setScoreModal("resmi")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setScoreModal("resmi");
            }
          }}
          className="flex h-full cursor-pointer flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-sky-50/70 p-5 text-ink transition hover:border-navy-900/35 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20"
        >
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="flex min-h-5 items-center text-xs font-bold text-navy-900">
                  Nilai Resmi Dokumentasi
                </p>
                <div className="mt-3 flex min-h-9 items-baseline gap-2">
                  <span className="text-5xl font-bold leading-none tabular-nums text-navy-900">
                    {officialScore ?? "—"}
                  </span>
                  <span className="text-xs text-muted">/ 100</span>
                </div>
              </div>
              <span className="shrink-0 text-xs font-medium text-muted underline underline-offset-2 print:hidden">
                Rincian
              </span>
            </div>
          </div>
          <div className="mt-auto pt-3">
            <div className="flex min-h-8 items-center border-t border-line pt-3 text-xs text-muted">
              {isReviewed && ev?.waktu_ditinjau
                ? `Ditinjau oleh ${reviewer?.nama_lengkap || "Dosen Penguji"} · ${formatDate(ev.waktu_ditinjau)}`
                : "Dinilai terpisah dari nilai konseling lisan."}
            </div>
          </div>
        </div>
      </div>

      {/* 3 Pilar Penilaian */}
      <div data-tour="doc-eval-pillars" className="grid gap-3 sm:grid-cols-3">
        {[
          {
            key: "kelengkapan" as const,
            label: "Kelengkapan (35%)",
            desc: "Keterisian kolom wajib dokumentasi konseling",
            score: ev?.skor_kelengkapan,
            dosenScore: ev?.skor_kelengkapan_dosen,
            topBorder: "border-t-navy-900",
          },
          {
            key: "akurasi" as const,
            label: "Akurasi Klinis (35%)",
            desc: "Ketepatan terapi sesuai kunci skenario",
            score: ev?.skor_akurasi_klinis,
            dosenScore: ev?.skor_akurasi_dosen,
            topBorder: "border-t-olive-600",
          },
          {
            key: "konsistensi" as const,
            label: "Konsistensi Transkrip (30%)",
            desc: "Kesesuaian catatan formulir dengan percakapan",
            score: ev?.skor_konsistensi_transkrip,
            dosenScore: ev?.skor_konsistensi_dosen,
            topBorder: "border-t-gold-400",
          },
        ].map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setScoreModal(p.key)}
            className={cn(
              "flex flex-col justify-between rounded-2xl border border-line border-t-[3px] bg-white p-4 text-left transition hover:border-navy-900/35 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20",
              p.topBorder,
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-navy-900">{p.label}</p>
                <div className="flex items-center gap-1.5">
                  {isReviewed && p.dosenScore != null && (
                    <span className="rounded bg-gold-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 tabular-nums">
                      Dosen: {fmtNum(p.dosenScore)}
                    </span>
                  )}
                  <Info size={13} className="shrink-0 text-muted/80 print:hidden" />
                </div>
              </div>
              <p className="mt-1.5 text-2xl font-bold tabular-nums text-navy-900">
                {fmtNum(p.score)}
                <span className="ml-1 text-xs font-normal text-muted">/ 100</span>
              </p>
              <p className="mt-1 text-[11px] text-muted">{p.desc}</p>
            </div>
          </button>
        ))}
      </div>

      {/* Catatan Dosen Dokumentasi (untuk mahasiswa & dosen) */}
      {isReviewed && ev?.komentar_dosen_dokumentasi && (
        <div className="rounded-2xl border border-navy-900/20 bg-sky-50/70 px-5 py-4 text-xs">
          <p className="flex items-center gap-1.5 font-bold text-navy-900">
            <UserCheck size={14} className="text-olive-600" />
            Catatan Dosen Penguji
            {reviewer?.nama_lengkap ? ` (${reviewer.nama_lengkap})` : ""}
          </p>
          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">
            {ev.komentar_dosen_dokumentasi}
          </p>
        </div>
      )}

      {/* GRID UTAMA: KONTEN TAB (KIRI) + FORM TINJAUAN DOSEN (KANAN, KHUSUS DOSEN MODE PRAKTIKUM) */}
      <div
        className={cn(
          isDosenView && String(bundle?.session?.mode || "praktikum").toLowerCase() === "praktikum"
            ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_390px] print:block"
            : "space-y-4",
        )}
      >
      <div data-tour="doc-eval-tab-panel" className="min-w-0 space-y-4">
      {/* Navigasi Tab Sub-Bagian Penilaian Dokumentasi */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-line bg-white p-1.5 print:hidden">
        {(
          [
            {
              key: "audit" as const,
              label: "Kesesuaian Catatan",
              icon: ShieldAlert,
              badge: detailFabrikasi.length,
              badgeTone:
                detailFabrikasi.length === 0
                  ? "neutral"
                  : hasSevereFinding
                    ? "danger"
                    : "warn",
            },
            {
              key: "akurasi" as const,
              label: "Akurasi Klinis",
              icon: ClipboardCheck,
              badge: detailAkurasi.length,
              badgeTone: "neutral",
            },
            {
              key: "umpanBalik" as const,
              label: "Umpan Balik",
              icon: Target,
              badge: null,
              badgeTone: "neutral",
            },
            {
              key: "jawaban" as const,
              label: "Jawaban Dokumentasi",
              icon: FileText,
              badge: detailKelengkapan.length,
              badgeTone: "neutral",
            },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              data-tour-doc-tab={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition",
                active
                  ? "bg-navy-900 text-white"
                  : "text-muted hover:bg-slate-100 hover:text-ink",
              )}
            >
              <span>{tab.label}</span>
              {tab.badge !== null && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                    active
                      ? "bg-white/20 text-white"
                      : tab.badgeTone === "danger"
                        ? "bg-red-100 text-red-700"
                        : tab.badgeTone === "warn"
                          ? "bg-gold-100 text-amber-900"
                          : "bg-slate-100 text-slate-600",
                  )}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Audit Anti-Fabrikasi & Penalti (detail_konsistensi_fabrikasi) */}
      <div className={cn(activeTab !== "audit" && "hidden print:block")}>
      <section
        className={cn(
          "rounded-2xl border p-5",
          hasSevereFinding
            ? "border-red-200 bg-white"
            : detailFabrikasi.length > 0
              ? "border-gold-400/50 bg-white"
              : "border-olive-600/25 bg-olive-100/40",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-navy-900">
            Kesesuaian Catatan dengan Percakapan ({detailFabrikasi.length} temuan)
          </h3>
          {detailFabrikasi.length === 0 ? (
            <span className="rounded-full bg-olive-100 px-2.5 py-0.5 text-[11px] font-semibold text-olive-700">
              Konsisten · 0 temuan
            </span>
          ) : hasSevereFinding ? (
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
              Perlu Tinjauan Dosen
            </span>
          ) : (
            <span className="rounded-full bg-gold-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
              Kelalaian Minor
            </span>
          )}
        </div>

        {detailFabrikasi.length === 0 ? (
          <p className="mt-2 text-xs text-muted">
            Tidak ditemukan ketidaksesuaian catatan maupun kesalahan klinis tertulis terhadap
            transkrip percakapan.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {detailFabrikasi.map((f, idx) => {
              const isFab = f.jenis === "fabrikasi";
              const isClin = f.jenis === "kesalahan_klinis";
              return (
                <div
                  key={`${f.jenis}-${f.field_terkait}-${idx}`}
                  className={cn(
                    "rounded-xl border p-4 text-xs",
                    isFab || isClin
                      ? "border-red-200 bg-red-50/45"
                      : "border-gold-400/50 bg-gold-100/45",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase",
                          isFab || isClin
                            ? "bg-red-100 text-red-700"
                            : "bg-gold-100 text-amber-900",
                        )}
                      >
                        {isFab ? (
                          <>
                            <ShieldAlert size={11} /> Tidak Sesuai Percakapan
                          </>
                        ) : isClin ? (
                          <>
                            <AlertTriangle size={11} /> Kesalahan Klinis Tertulis
                          </>
                        ) : (
                          "Kelalaian Minor"
                        )}
                      </span>
                      <span className="rounded bg-white px-2 py-0.5 text-[10px] font-medium text-muted">
                        {formatDocFieldLabel(f.field_terkait)}
                      </span>
                    </div>
                    <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-700 tabular-nums">
                      -{f.penalti} poin
                    </span>
                  </div>

                  <p className="mt-2 font-medium text-ink">
                    Klaim di formulir: <span className="italic">&ldquo;{f.klaim_di_form}&rdquo;</span>
                  </p>
                  <p className="mt-1 leading-relaxed text-muted">{f.alasan}</p>
                  <p className="mt-1.5 font-mono text-[10px] text-muted">
                    Bukti transkrip:{" "}
                    {f.kode_giliran || f.bukti_transkrip
                      ? `${f.kode_giliran ? `[${f.kode_giliran}] ` : ""}${f.bukti_transkrip || ""}`
                      : "Tidak ditemukan di transkrip"}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </div>

      {/* TAB 2: Akurasi Klinis vs Kunci Skenario (detail_akurasi_klinis) */}
      <div className={cn(activeTab !== "akurasi" && "hidden print:block")}>
        {detailAkurasi.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-line bg-white print:overflow-visible">
          <div className="border-b border-line px-5 py-3.5">
            <h3 className="text-sm font-bold text-navy-900">
              Akurasi Klinis vs. Kunci Skenario ({detailAkurasi.length} aspek)
            </h3>
          </div>
          <div className="divide-y divide-line">
            {detailAkurasi.map((item, idx) => (
              <div key={`${item.kode}-${idx}`} className="px-5 py-3.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-900">
                      {item.kode}
                    </span>
                    <span className="font-semibold text-ink">{item.aspek}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {item.penalti > 0 && (
                      <span className="rounded bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 tabular-nums">
                        -{item.penalti}
                      </span>
                    )}
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                        item.status === "akurat"
                          ? "bg-olive-100 text-olive-700"
                          : item.status === "parsial"
                            ? "bg-gold-100 text-amber-900"
                            : item.status === "keliru"
                              ? "bg-red-100 text-red-700"
                              : "bg-slate-100 text-slate-600",
                      )}
                    >
                      {item.status === "akurat"
                        ? "Akurat"
                        : item.status === "parsial"
                          ? "Parsial"
                          : item.status === "keliru"
                            ? "Keliru"
                            : "Tidak Ditulis"}
                    </span>
                  </div>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-cream/60 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase text-muted">Isian Mahasiswa</p>
                    <p className="mt-0.5 text-ink">{item.isi_mahasiswa}</p>
                  </div>
                  <div className="rounded-lg border border-line bg-white px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase text-muted">Kunci Skenario</p>
                    <p className="mt-0.5 text-muted">{item.kunci_skenario}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
        ) : (
          <section className="rounded-2xl border border-line bg-white p-6 text-center text-xs text-muted">
            Belum ada rincian perbandingan akurasi klinis untuk sesi ini.
          </section>
        )}
      </div>

      {/* TAB 4: Jawaban Dokumentasi Mahasiswa (Formulir 5 & 7) */}
      <div className={cn(activeTab !== "jawaban" && "hidden print:block")}>
        <section className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-navy-900">
              <FileText size={18} />
            </span>
            <div>
              <h3 className="text-sm font-bold text-navy-900">
                Jawaban Dokumentasi Mahasiswa
              </h3>
              <p className="mt-0.5 text-[11px] text-muted">
                Tersimpan · Durasi pengisian {formatMmSs(doc.durasi_pengisian_detik || 0)} ·{" "}
                {(ev?.metadata_evaluasi as Record<string, unknown> | undefined)
                  ?.batas_waktu_dokumentasi_aktif === false
                  ? "Tanpa batas waktu"
                  : doc.waktu_habis
                    ? "Disimpan melewati batas waktu"
                    : "Disimpan dalam batas waktu"}{" "}
                · Hanya baca
              </p>
            </div>
          </div>

          <div className="divide-y divide-line">
            {detailKelengkapan.map((item) => {
              const val = String(doc[item.field as keyof DocumentationRecord] ?? "").trim();
              return (
                <div
                  key={item.field}
                  className="flex flex-col gap-2 px-5 py-3.5 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-navy-900">{item.label}</p>
                    <p
                      className={cn(
                        "mt-1 whitespace-pre-wrap text-sm",
                        val ? "text-ink" : "italic text-muted",
                      )}
                    >
                      {val || "Belum diisi"}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">{item.catatan}</p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 self-start rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                      item.status === "lengkap"
                        ? "bg-olive-100 text-olive-700"
                        : item.status === "kurang_jelas"
                          ? "bg-gold-100 text-amber-900"
                          : item.status === "opsional"
                            ? "bg-slate-100 text-slate-600"
                            : "bg-red-50 text-red-700",
                    )}
                  >
                    {item.status === "lengkap"
                      ? "Lengkap"
                      : item.status === "kurang_jelas"
                        ? "Kurang Jelas"
                        : item.status === "opsional"
                          ? "Opsional"
                          : "Kosong"}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Modal Asal Perhitungan Nilai Dokumentasi */}
      {scoreModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/45 p-4 backdrop-blur-[2px] print:hidden"
          onClick={() => setScoreModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-skor-doc-title"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-sky-50 text-navy-900">
                  <Info size={16} />
                </span>
                <h3 id="modal-skor-doc-title" className="text-sm font-bold text-navy-900">
                  {scoreModal === "sistem"
                    ? "Asal Perhitungan Nilai Dokumentasi Sistem"
                    : scoreModal === "resmi"
                      ? "Asal Perhitungan Nilai Resmi Dokumentasi"
                      : scoreModal === "kelengkapan"
                        ? "Asal Nilai Kelengkapan (35%)"
                        : scoreModal === "akurasi"
                          ? "Asal Nilai Akurasi Klinis (35%)"
                          : "Asal Nilai Konsistensi Transkrip (30%)"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setScoreModal(null)}
                aria-label="Tutup rincian nilai"
                className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-navy-900"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-4 p-5 text-xs">
              {scoreModal === "sistem" ? (
                <>
                  <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-4 tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Kelengkapan (35%)</span>
                      <span className="font-semibold text-ink">{fmtNum(ev?.skor_kelengkapan)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Akurasi Klinis (35%)</span>
                      <span className="font-semibold text-ink">{fmtNum(ev?.skor_akurasi_klinis)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Konsistensi Transkrip (30%)</span>
                      <span className="font-semibold text-ink">
                        {fmtNum(ev?.skor_konsistensi_transkrip)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-line pt-2">
                      <span className="text-muted">Total Pengurangan (Penalti)</span>
                      <span
                        className={cn(
                          "font-semibold",
                          totalPenalti > 0 ? "text-red-700" : "text-olive-700",
                        )}
                      >
                        {totalPenalti > 0 ? `−${Math.round(totalPenalti)} poin` : "0 poin"}
                      </span>
                    </div>
                    {totalPenalti > 0 && (
                      <p className="text-[11px] text-red-700">
                        Rincian: Kelalaian minor −{Math.round(penaltiMinor)} · Kesalahan klinis −
                        {Math.round(penaltiKlinis)} · Ketidaksesuaian transkrip −
                        {Math.round(penaltiFabrikasi)}
                      </p>
                    )}
                    <div className="flex items-center justify-between border-t border-line pt-2 font-bold text-navy-900">
                      <span>Nilai Dokumentasi Sistem</span>
                      <span>
                        {sysScore ?? "—"} / 100
                        {sysRaw != null ? ` (${Number(sysRaw).toFixed(2)})` : ""}
                      </span>
                    </div>
                  </div>
                  <p className="leading-relaxed text-muted">
                    Rumus: <b>35% Kelengkapan + 35% Akurasi Klinis + 30% Konsistensi Transkrip − Penalti</b>, dibatasi pada rentang 0–100.
                  </p>
                </>
              ) : scoreModal === "resmi" ? (
                <>
                  <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-4 tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Basis Penetapan</span>
                      <span className="font-semibold text-ink">
                        {isReviewed ? "Diverifikasi Dosen Penguji" : "Mengikuti Nilai Sistem"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-line pt-2 font-bold text-navy-900">
                      <span>Nilai Resmi Dokumentasi</span>
                      <span>{officialScore ?? "—"} / 100</span>
                    </div>
                  </div>
                  <p className="leading-relaxed text-muted">
                    {isReviewed && ev?.waktu_ditinjau
                      ? `Nilai ini telah diverifikasi oleh ${reviewer?.nama_lengkap || "Dosen Penguji"} pada ${formatDate(ev.waktu_ditinjau)}.`
                      : "Belum ada penyesuaian dari dosen penguji, sehingga nilai resmi saat ini mengikuti Nilai Dokumentasi Sistem. Nilai dokumentasi dinilai terpisah dari nilai konseling lisan."}
                  </p>
                </>
              ) : scoreModal === "kelengkapan" ? (
                (() => {
                  const requiredItems = detailKelengkapan.filter((d) => d.status !== "opsional");
                  const lengkap = requiredItems.filter((d) => d.status === "lengkap").length;
                  const kurang = requiredItems.filter((d) => d.status === "kurang_jelas").length;
                  const kosong = requiredItems.filter((d) => d.status === "kosong").length;
                  return (
                    <>
                      <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-4 tabular-nums">
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Kolom wajib lengkap (bobot 1,0)</span>
                          <span className="font-semibold text-olive-700">{lengkap} kolom</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Kolom terlalu singkat (bobot 0,5)</span>
                          <span className="font-semibold text-amber-800">{kurang} kolom</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Kolom kosong / placeholder (bobot 0)</span>
                          <span className="font-semibold text-red-700">{kosong} kolom</span>
                        </div>
                        <div className="flex items-center justify-between border-t border-line pt-2 font-bold text-navy-900">
                          <span>Skor Kelengkapan</span>
                          <span>{fmtNum(ev?.skor_kelengkapan)} / 100</span>
                        </div>
                      </div>
                      <p className="leading-relaxed text-muted">
                        Dihitung secara deterministik dari rasio keterisian seluruh kolom wajib:{" "}
                        <b>((Lengkap + 0,5 × Kurang Jelas) / {requiredItems.length || 9}) × 100</b>.
                        Kontribusi terhadap nilai dokumentasi sebesar <b>35%</b>.
                      </p>
                    </>
                  );
                })()
              ) : scoreModal === "akurasi" ? (
                (() => {
                  const sesuai = detailAkurasi.filter((d) => d.status === "akurat").length;
                  const sebagian = detailAkurasi.filter((d) => d.status === "parsial").length;
                  const keliru = detailAkurasi.filter(
                    (d) => d.status === "keliru" || d.status === "tidak_ditulis",
                  ).length;
                  return (
                    <>
                      <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-4 tabular-nums">
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Poin klinis sesuai</span>
                          <span className="font-semibold text-olive-700">{sesuai} poin</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Poin klinis sebagian</span>
                          <span className="font-semibold text-amber-800">{sebagian} poin</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Poin klinis tidak sesuai</span>
                          <span className="font-semibold text-red-700">{keliru} poin</span>
                        </div>
                        <div className="flex items-center justify-between border-t border-line pt-2 font-bold text-navy-900">
                          <span>Skor Akurasi Klinis</span>
                          <span>{fmtNum(ev?.skor_akurasi_klinis)} / 100</span>
                        </div>
                      </div>
                      <p className="leading-relaxed text-muted">
                        Menilai ketepatan terapi, dosis, aturan pakai, dan edukasi yang ditulis pada
                        formulir dibandingkan dengan kunci klinis skenario. Kontribusi terhadap nilai
                        dokumentasi sebesar <b>35%</b>.
                      </p>
                    </>
                  );
                })()
              ) : (
                <>
                  <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-4 tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Total temuan ketidaksesuaian</span>
                      <span
                        className={cn(
                          "font-semibold",
                          detailFabrikasi.length > 0 ? "text-red-700" : "text-olive-700",
                        )}
                      >
                        {detailFabrikasi.length} temuan
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">Penalti ketidaksesuaian transkrip</span>
                      <span className="font-semibold text-ink">
                        {penaltiFabrikasi > 0 ? `−${Math.round(penaltiFabrikasi)} poin` : "0 poin"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-line pt-2 font-bold text-navy-900">
                      <span>Skor Konsistensi Transkrip</span>
                      <span>{fmtNum(ev?.skor_konsistensi_transkrip)} / 100</span>
                    </div>
                  </div>
                  <p className="leading-relaxed text-muted">
                    Audit Anti-Fabrikasi membandingkan catatan di formulir dengan transkrip
                    percakapan yang benar-benar terjadi. Informasi yang ditulis tanpa pernah
                    ditanyakan/disampaikan akan menurunkan skor ini. Kontribusi sebesar <b>30%</b>.
                  </p>
                </>
              )}
            </div>

            <div className="flex justify-end border-t border-line bg-cream/60 px-5 py-3">
              <button
                type="button"
                onClick={() => setScoreModal(null)}
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-navy-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Read-Only Jawaban Dokumentasi Mahasiswa (opsional bila dibuka dari kontrol luar) */}
      {isAnswersOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/45 p-4 backdrop-blur-[2px] print:hidden"
          onClick={closeAnswersModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-jawaban-dokumentasi-title"
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-navy-900">
                  <FileText size={18} />
                </span>
                <div>
                  <h3
                    id="modal-jawaban-dokumentasi-title"
                    className="text-sm font-bold text-navy-900"
                  >
                    Jawaban Dokumentasi Mahasiswa
                  </h3>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Tersimpan · Durasi pengisian {formatMmSs(doc.durasi_pengisian_detik || 0)} ·{" "}
                    {(ev?.metadata_evaluasi as Record<string, unknown> | undefined)
                      ?.batas_waktu_dokumentasi_aktif === false
                      ? "Tanpa batas waktu"
                      : doc.waktu_habis
                        ? "Disimpan melewati batas waktu"
                        : "Disimpan dalam batas waktu"}{" "}
                    · Hanya baca
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAnswersModal}
                aria-label="Tutup jendela jawaban dokumentasi"
                className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-navy-900"
              >
                <X size={16} />
              </button>
            </div>

            <div className="divide-y divide-line overflow-y-auto">
              {detailKelengkapan.map((item) => {
                const val = String(doc[item.field as keyof DocumentationRecord] ?? "").trim();
                return (
                  <div
                    key={item.field}
                    className="flex flex-col gap-2 px-5 py-3.5 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-navy-900">{item.label}</p>
                      <p
                        className={cn(
                          "mt-1 whitespace-pre-wrap text-sm",
                          val ? "text-ink" : "italic text-muted",
                        )}
                      >
                        {val || "Belum diisi"}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">{item.catatan}</p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 self-start rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                        item.status === "lengkap"
                          ? "bg-olive-100 text-olive-700"
                          : item.status === "kurang_jelas"
                            ? "bg-gold-100 text-amber-900"
                            : item.status === "opsional"
                              ? "bg-slate-100 text-slate-600"
                              : "bg-red-50 text-red-700",
                      )}
                    >
                      {item.status === "lengkap"
                        ? "Lengkap"
                        : item.status === "kurang_jelas"
                          ? "Kurang Jelas"
                          : item.status === "opsional"
                            ? "Opsional"
                            : "Kosong"}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end border-t border-line bg-cream/60 px-5 py-3">
              <button
                type="button"
                onClick={closeAnswersModal}
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-navy-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Umpan Balik Dokumentasi (umpan_balik_dokumentasi) */}
      <div className={cn(activeTab !== "umpanBalik" && "hidden print:block")}>
        {umpanBalik.yang_sudah_baik?.length ||
        umpanBalik.perlu_dilengkapi?.length ||
        umpanBalik.saran_perbaikan?.length ? (
        <section className="rounded-2xl border border-line bg-white p-5">
          <h3 className="text-sm font-bold text-navy-900">Umpan Balik Dokumentasi</h3>
          <div className={cn("mt-3 grid gap-3", compact ? "sm:grid-cols-3" : "md:grid-cols-3")}>
            <div className="rounded-xl border border-olive-600/25 bg-olive-100/40 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-bold text-olive-700">
                <CheckCircle2 size={14} /> Yang Sudah Baik
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-ink">
                {(umpanBalik.yang_sudah_baik || []).map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-gold-400/50 bg-gold-100/45 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-bold text-amber-900">
                <Wrench size={13} /> Perlu Dilengkapi
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-ink">
                {(umpanBalik.perlu_dilengkapi || []).length > 0 ? (
                  umpanBalik.perlu_dilengkapi!.map((t, i) => <li key={i}>{t}</li>)
                ) : (
                  <li className="list-none -ml-4 text-muted">Tidak ada kekurangan utama.</li>
                )}
              </ul>
            </div>

            <div className="rounded-xl border border-line bg-cream/70 p-4 text-xs">
              <p className="flex items-center gap-1.5 font-bold text-navy-900">
                <Target size={13} /> Saran Perbaikan
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-ink">
                {(umpanBalik.saran_perbaikan || []).map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
        ) : (
          <section className="rounded-2xl border border-line bg-white p-6 text-center text-xs text-muted">
            Belum ada umpan balik dokumentasi untuk sesi ini.
          </section>
        )}
      </div>
      </div>

      {/* PANEL KANAN: Form Tinjauan & Override Nilai Dokumentasi Khusus Dosen (Hanya untuk Mode Praktikum) */}
      {isDosenView &&
        String(bundle?.session?.mode || "praktikum").toLowerCase() === "praktikum" && (
        <aside
          data-tour="doc-eval-dosen-form"
          className="rounded-2xl border border-line bg-white p-5 lg:sticky lg:top-20 print:hidden"
        >
          <div className="flex items-start justify-between gap-2 border-b border-line pb-3.5">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-olive-600">
                Form Tinjauan Dosen
              </p>
              <h2 className="mt-0.5 text-base font-bold text-navy-900">
                {statusKey === "selesai_ditinjau"
                  ? "Ubah Nilai & Catatan"
                  : statusKey === "otomatis"
                    ? "Ubah Nilai Sistem"
                    : "Tetapkan Nilai Resmi"}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setSkorKelengkapanInput(
                  ev?.skor_kelengkapan != null ? String(Math.round(Number(ev.skor_kelengkapan))) : "",
                );
                setSkorAkurasiInput(
                  ev?.skor_akurasi_klinis != null ? String(Math.round(Number(ev.skor_akurasi_klinis))) : "",
                );
                setSkorKonsistensiInput(
                  ev?.skor_konsistensi_transkrip != null
                    ? String(Math.round(Number(ev.skor_konsistensi_transkrip)))
                    : "",
                );
                setNilaiInput(sysScore != null ? String(sysScore) : "");
                setAlasanInput("");
                setSaveErr(null);
                setSaveMsg(null);
              }}
              title="Kembalikan input ke nilai awal sistem"
              className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[11px] font-medium text-muted hover:bg-slate-50 hover:text-ink"
            >
              <RotateCcw size={11} /> Sistem
            </button>
          </div>

          <form onSubmit={handleSubmitDosenOverride} className="mt-4 space-y-4">
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Kelengkapan
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={skorKelengkapanInput}
                  onChange={(e) => handlePillarChange("k", e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream px-2.5 py-2 text-sm font-semibold tabular-nums text-ink outline-none transition focus:border-navy-900 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Akurasi
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={skorAkurasiInput}
                  onChange={(e) => handlePillarChange("a", e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream px-2.5 py-2 text-sm font-semibold tabular-nums text-ink outline-none transition focus:border-navy-900 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Konsistensi
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={skorKonsistensiInput}
                  onChange={(e) => handlePillarChange("c", e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream px-2.5 py-2 text-sm font-semibold tabular-nums text-ink outline-none transition focus:border-navy-900 focus:bg-white"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Nilai Resmi Akhir (0–100) <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={nilaiInput}
                  onChange={(e) => setNilaiInput(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-navy-900/30 bg-cream px-3 py-2 text-base font-bold tabular-nums text-navy-900 outline-none transition focus:border-navy-900 focus:bg-white"
                />
                <p className="mt-1 text-[11px] leading-snug text-muted">
                  Otomatis dari 35% Kelengkapan + 35% Akurasi + 30% Konsistensi dikurangi penalti bila ada; dapat diubah langsung.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Alasan Perubahan <span className="font-normal text-muted">(Opsional)</span>
                </label>
                <input
                  type="text"
                  value={alasanInput}
                  onChange={(e) => setAlasanInput(e.target.value)}
                  placeholder="Contoh: Dosis sebenarnya sudah sesuai dengan transkrip MHS-05"
                  className="mt-1.5 w-full rounded-xl border border-line bg-cream px-3 py-2 text-xs text-ink outline-none transition focus:border-navy-900 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">
                Komentar Dosen untuk Mahasiswa
              </label>
              <textarea
                rows={3}
                value={catatanInput}
                onChange={(e) => setCatatanInput(e.target.value)}
                placeholder="Tulis catatan atau umpan balik khusus terkait dokumentasi..."
                className="mt-1.5 w-full rounded-xl border border-line bg-cream px-3 py-2 text-xs text-ink outline-none transition focus:border-navy-900 focus:bg-white"
              />
            </div>

            {saveErr && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {saveErr}
              </div>
            )}
            {saveMsg && (
              <div className="rounded-xl border border-olive-600/25 bg-olive-100 px-3 py-2 text-xs font-medium text-olive-700">
                {saveMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={savingReview}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800 disabled:opacity-60"
            >
              {savingReview ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              {statusKey === "selesai_ditinjau"
                ? "Perbarui Nilai Resmi Dokumentasi"
                : "Simpan & Tetapkan Nilai Resmi"}
            </button>
          </form>
        </aside>
      )}
      </div>
    </div>
  );
}
