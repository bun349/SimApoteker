import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Flag,
  Info,
  Loader2,
  MessageSquare,
  Printer,
  RefreshCw,
  ShieldAlert,
  Target,
  UserCheck,
  Volume2,
  Wrench,
} from "lucide-react";
import {
  fetchLatestRaporApi,
  fetchSessionRaporApi,
  recalculateSessionRaporApi,
  streamSessionRaporApi,
  type RaporBundleResponse,
  type RaporPenilaianRecord,
  type StatusRapor,
} from "@/api/evaluation";
import { isClientAuthOrStateError } from "@/api/authHeaders";
import {
  ScoreBreakdownModal,
  type ScoreModalTarget,
} from "@/components/rapor/ScoreBreakdownModal";
import { TranscriptDrawer } from "@/components/rapor/TranscriptDrawer";
import { VocalChart } from "@/components/rapor/VocalChart";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { useGoBack } from "@/hooks/useGoBack";
import {
  formatClinicalStatusLabel,
  formatPactLevelLabel,
  formatPactStatusLabel,
  formatPlainItemReason,
  formatPlainReviewReason,
} from "@/lib/raporFormatters";
import { useAuthStore } from "@/store/authStore";
import { parseFokusKiePoints } from "@/lib/wizard";
import { cn, formatDate } from "@/lib/utils";

type StudentRaporTab = "klinis" | "pact" | "umpanBalik" | "vokal" | "transkrip";

interface EvalStagesState {
  init: boolean;
  clinical: boolean;
  pact: boolean;
  finalScores: boolean;
  feedback: boolean;
}

const ALL_STAGES_DONE: EvalStagesState = {
  init: true,
  clinical: true,
  pact: true,
  finalScores: true,
  feedback: true,
};

const EMPTY_STAGES: EvalStagesState = {
  init: false,
  clinical: false,
  pact: false,
  finalScores: false,
  feedback: false,
};

const STATUS_BADGE: Record<
  StatusRapor,
  { badge: string; desc: string; pillCls: string; boxCls: string; icon: typeof Flag }
> = {
  perlu_ditinjau_dosen: {
    badge: "Perlu Ditinjau Dosen",
    desc: "Nilai sementara ini akan diperiksa kembali oleh dosen penguji sebelum ditetapkan.",
    pillCls: "border border-gold-400/60 bg-gold-100 text-amber-900",
    boxCls: "border-gold-400/50 bg-gold-100/60 text-amber-950",
    icon: Flag,
  },
  otomatis: {
    badge: "Evaluasi Otomatis",
    desc: "Penilaian selesai dan seluruh syarat evaluasi telah terpenuhi.",
    pillCls: "border border-olive-600/25 bg-olive-100 text-olive-700",
    boxCls: "border-olive-600/25 bg-olive-100/60 text-olive-700",
    icon: CheckCircle2,
  },
  selesai_ditinjau: {
    badge: "Telah Ditinjau Dosen",
    desc: "Nilai akhir telah diperiksa dan ditetapkan oleh dosen penguji.",
    pillCls: "border border-navy-900/20 bg-navy-900 text-white",
    boxCls: "border-navy-900/20 bg-sky-50 text-navy-900",
    icon: UserCheck,
  },
  tidak_cukup_data: {
    badge: "Tidak Cukup Data",
    desc: "Percakapan pada sesi ini masih terlalu singkat sehingga belum dapat dinilai.",
    pillCls: "border border-amber-300 bg-amber-50 text-amber-900",
    boxCls: "border-amber-200 bg-amber-50 text-amber-900",
    icon: AlertTriangle,
  },
  tidak_dapat_dinilai: {
    badge: "Tidak Dapat Dinilai",
    desc: "Belum ada percakapan mahasiswa yang dapat dinilai pada sesi ini.",
    pillCls: "border border-red-200 bg-red-50 text-red-700",
    boxCls: "border-red-200 bg-red-50 text-red-800",
    icon: ShieldAlert,
  },
};

function pactTone(score: number | null): { bar: string; chip: string } {
  if (score === null) return { bar: "bg-slate-200", chip: "bg-slate-100 text-slate-600" };
  if (score >= 75) return { bar: "bg-olive-600", chip: "bg-olive-100 text-olive-700" };
  if (score >= 55) return { bar: "bg-gold-400", chip: "bg-gold-100 text-amber-900" };
  return { bar: "bg-red-600", chip: "bg-red-50 text-red-700" };
}

function pillarBadge(score: number | null): { label: string; cls: string; topBorder: string } {
  if (score === null) {
    return {
      label: "Tidak Berlaku",
      cls: "bg-slate-100 text-slate-600",
      topBorder: "border-t-slate-400",
    };
  }
  if (score >= 80) {
    return {
      label: "Baik",
      cls: "bg-olive-100 text-olive-700",
      topBorder: "border-t-olive-600",
    };
  }
  if (score >= 65) {
    return {
      label: "Cukup",
      cls: "bg-gold-100 text-amber-900",
      topBorder: "border-t-gold-400",
    };
  }
  return {
    label: "Perlu Perbaikan",
    cls: "bg-amber-100 text-amber-900",
    topBorder: "border-t-amber-500",
  };
}

function buildSkeletonRapor(
  sessionId: string,
  init: {
    layak_tampil_vokal: boolean;
    data_pengamatan_vokal: RaporPenilaianRecord["data_pengamatan_vokal"];
    narasi_pengamatan_vokal: string | null;
    bobot_komunikasi: number;
    bobot_konten: number;
  },
): RaporPenilaianRecord {
  return {
    id: `pending-${sessionId}`,
    id_sesi: sessionId,
    skor_tool_a: null,
    skor_tool_b: null,
    skor_tool_c: null,
    skor_tool_d: null,
    skor_tool_e: null,
    skor_komunikasi_mentah: null,
    skor_komunikasi_tampil: null,
    detail_pact: { tools: {}, kriteria: [], pelanggaran_jargon: [] },
    skor_prosedur: null,
    skor_penanganan_ddi: null,
    skor_kelengkapan: null,
    skor_konten_mentah: null,
    skor_konten_tampil: null,
    detail_butir_konten: { items: [], ringkasan_pilar: {} },
    detail_kesalahan_kritis: { items: [], jumlah_temuan: 0, jumlah_penalti_aktif: 0 },
    total_penalti_prosedur: 0,
    total_penalti_ddi: 0,
    total_penalti_kelengkapan: 0,
    nilai_gabungan_sistem_mentah: null,
    nilai_gabungan_sistem_tampil: null,
    layak_tampil_vokal: init.layak_tampil_vokal,
    data_pengamatan_vokal: init.data_pengamatan_vokal || [],
    narasi_pengamatan_vokal: init.narasi_pengamatan_vokal,
    umpan_balik_rapor: [],
    log_audit_sistem: [],
    is_overridden: false,
    nilai_resmi_akhir: null,
    metadata_evaluasi: {
      bobot_komunikasi: init.bobot_komunikasi,
      bobot_konten: init.bobot_konten,
      alasan_tinjau_dosen: [],
    },
    status_rapor: "otomatis",
  };
}

function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-slate-200/75", className)} />;
}

export default function RaporPage() {
  const { sessionId: paramSessionId } = useParams();
  const [sp] = useSearchParams();
  const goBack = useGoBack("/riwayat");
  const profile = useAuthStore((s) => s.profile);

  const requestedSessionId = paramSessionId || sp.get("sesi") || "";

  const [bundle, setBundle] = useState<RaporBundleResponse | null>(null);
  const [stages, setStages] = useState<EvalStagesState>(EMPTY_STAGES);
  const [initialLoading, setInitialLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reevalError, setReevalError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StudentRaporTab>("klinis");
  const [scoreModalTarget, setScoreModalTarget] = useState<ScoreModalTarget | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);

  const [klinisOnlyIssues, setKlinisOnlyIssues] = useState(false);
  const [pactOnlyIssues, setPactOnlyIssues] = useState(false);

  const printResetTimerRef = useRef<number | null>(null);

  // Sinkronkan mode cetak agar seluruh tab & grafik vokal ter-render penuh sebelum dialog cetak terbuka
  useEffect(() => {
    const onBeforePrint = () => setIsPrinting(true);
    const onAfterPrint = () => {
      if (printResetTimerRef.current !== null) {
        window.clearTimeout(printResetTimerRef.current);
        printResetTimerRef.current = null;
      }
      setIsPrinting(false);
    };
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      if (printResetTimerRef.current !== null) {
        window.clearTimeout(printResetTimerRef.current);
      }
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  const handlePrintAllTabs = useCallback(() => {
    setScoreModalTarget(null);
    setIsPrinting(true);
    // Beri jeda singkat agar seluruh tab (termasuk grafik Pengamatan Vokal) selesai mengukur & render
    window.setTimeout(() => {
      window.print();
      if (printResetTimerRef.current !== null) {
        window.clearTimeout(printResetTimerRef.current);
      }
      printResetTimerRef.current = window.setTimeout(() => {
        setIsPrinting(false);
        printResetTimerRef.current = null;
      }, 3000);
    }, 220);
  }, []);

  const abortRef = useRef<AbortController | null>(null);

  const runProgressiveStream = useCallback(
    async (sid: string, options?: { force?: boolean }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setError(null);
      setReevalError(null);
      if (options?.force) {
        setStages((prev) => ({
          init: prev.init,
          clinical: false,
          pact: false,
          finalScores: false,
          feedback: false,
        }));
        setActiveTab("klinis");
      } else {
        setInitialLoading(true);
        setStages(EMPTY_STAGES);
        setActiveTab("klinis");
      }

      try {
        const completed = await streamSessionRaporApi(
          sid,
          {
            onInit: (payload) => {
              setBundle({
                rapor: buildSkeletonRapor(payload.session.id || sid, payload.init),
                session: payload.session,
                scenario: payload.scenario,
                student: payload.student,
                reviewer: payload.reviewer,
                transcript: payload.transcript,
                has_documentation: payload.has_documentation,
                documentation: payload.documentation,
              });
              setStages({
                init: true,
                clinical: false,
                pact: false,
                finalScores: false,
                feedback: false,
              });
              setInitialLoading(false);
            },
            onClinical: (clin) => {
              setBundle((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  rapor: {
                    ...prev.rapor,
                    skor_prosedur: clin.skor_prosedur,
                    skor_penanganan_ddi: clin.skor_penanganan_ddi,
                    skor_kelengkapan: clin.skor_kelengkapan,
                    skor_konten_mentah: clin.skor_konten_mentah,
                    skor_konten_tampil: clin.skor_konten_tampil,
                    detail_butir_konten: clin.detail_butir_konten,
                    detail_kesalahan_kritis: clin.detail_kesalahan_kritis,
                    total_penalti_prosedur: clin.total_penalti_prosedur,
                    total_penalti_ddi: clin.total_penalti_ddi,
                    total_penalti_kelengkapan: clin.total_penalti_kelengkapan,
                  },
                };
              });
              setStages((prev) => ({ ...prev, clinical: true }));
            },
            onPact: (pact) => {
              setBundle((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  rapor: {
                    ...prev.rapor,
                    skor_tool_a: pact.skor_tool_a,
                    skor_tool_b: pact.skor_tool_b,
                    skor_tool_c: pact.skor_tool_c,
                    skor_tool_d: pact.skor_tool_d,
                    skor_tool_e: pact.skor_tool_e,
                    skor_komunikasi_mentah: pact.skor_komunikasi_mentah,
                    skor_komunikasi_tampil: pact.skor_komunikasi_tampil,
                    detail_pact: pact.detail_pact,
                  },
                };
              });
              setStages((prev) => ({ ...prev, pact: true }));
            },
            onFinalScores: (fin) => {
              setBundle((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  rapor: {
                    ...prev.rapor,
                    nilai_gabungan_sistem_mentah: fin.nilai_gabungan_sistem_mentah,
                    nilai_gabungan_sistem_tampil: fin.nilai_gabungan_sistem_tampil,
                    nilai_resmi_akhir: fin.nilai_resmi_akhir,
                    status_rapor: fin.status_rapor,
                    metadata_evaluasi: {
                      ...(prev.rapor.metadata_evaluasi || {}),
                      alasan_tinjau_dosen: fin.alasan_tinjau_dosen,
                      peringatan_belajar: fin.peringatan_belajar,
                      ...(fin.penalti_waktu_simulasi !== undefined
                        ? { penalti_waktu_simulasi: fin.penalti_waktu_simulasi }
                        : {}),
                      ...(fin.penalti_keterlambatan_tenggat !== undefined
                        ? { penalti_keterlambatan_tenggat: fin.penalti_keterlambatan_tenggat }
                        : {}),
                      ...(fin.batas_waktu_simulasi_detik !== undefined
                        ? { batas_waktu_simulasi_detik: fin.batas_waktu_simulasi_detik }
                        : {}),
                    },
                  },
                };
              });
              setStages((prev) => ({ ...prev, finalScores: true }));
            },
            onComplete: (finalBundle) => {
              setBundle(finalBundle);
              setStages(ALL_STAGES_DONE);
              setInitialLoading(false);
            },
          },
          { force: options?.force, signal: controller.signal },
        );

        if (!completed && !controller.signal.aborted) {
          const fallback = options?.force
            ? await recalculateSessionRaporApi(sid)
            : await fetchSessionRaporApi(sid, { autoEvaluate: true });
          if (controller.signal.aborted) return;
          setBundle(fallback);
          setStages(ALL_STAGES_DONE);
          setInitialLoading(false);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const setErrMsg = (msg: string) => {
          if (options?.force) {
            setReevalError(msg);
            setStages(ALL_STAGES_DONE);
          } else {
            setError(msg);
          }
          setInitialLoading(false);
        };
        if (isClientAuthOrStateError(err)) {
          setErrMsg(err instanceof Error ? err.message : "Gagal memuat rapor evaluasi.");
          return;
        }
        // Fallback otomatis ke endpoint standar bila SSE tidak tersedia
        try {
          const fallback = options?.force
            ? await recalculateSessionRaporApi(sid)
            : await fetchSessionRaporApi(sid, { autoEvaluate: true });
          if (controller.signal.aborted) return;
          setBundle(fallback);
          setStages(ALL_STAGES_DONE);
          setInitialLoading(false);
        } catch (fallbackErr) {
          if (controller.signal.aborted) return;
          setErrMsg(
            fallbackErr instanceof Error
              ? fallbackErr.message
              : err instanceof Error
                ? err.message
                : "Gagal memuat rapor evaluasi.",
          );
        }
      }
    },
    [],
  );

  const loadRapor = useCallback(async () => {
    if (requestedSessionId) {
      await runProgressiveStream(requestedSessionId, { force: false });
      return;
    }
    if (profile?.id) {
      setInitialLoading(true);
      setError(null);
      try {
        const res = await fetchLatestRaporApi(profile.id);
        setBundle(res);
        setStages(ALL_STAGES_DONE);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Gagal memuat rapor evaluasi.");
      } finally {
        setInitialLoading(false);
      }
      return;
    }
    setError("ID sesi tidak ditemukan. Silakan buka rapor dari riwayat simulasi.");
    setInitialLoading(false);
  }, [requestedSessionId, profile?.id, runProgressiveStream]);

  useEffect(() => {
    void loadRapor();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadRapor]);

  const isEvaluating = stages.init && !stages.feedback;

  const handleRecalculate = async () => {
    const sid = bundle?.session.id || requestedSessionId;
    if (!sid || isEvaluating) return;
    await runProgressiveStream(sid, { force: true });
  };

  const weights = useMemo(() => {
    const meta = (bundle?.rapor.metadata_evaluasi || {}) as Record<string, unknown>;
    const rawKom = Number(meta.bobot_komunikasi ?? bundle?.scenario.bobot_komunikasi ?? 0.2);
    const rawKon = Number(meta.bobot_konten ?? bundle?.scenario.bobot_konten ?? 0.8);
    const wKom = rawKom > 1 ? rawKom / 100 : rawKom;
    const wKon = rawKon > 1 ? rawKon / 100 : rawKon;
    const total = wKom + wKon || 1;
    return {
      komPct: Math.round((wKom / total) * 100),
      konPct: Math.round((wKon / total) * 100),
    };
  }, [bundle]);

  if (initialLoading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center text-muted">
        <Loader2 size={32} className="animate-spin text-navy-900" />
        <p className="mt-4 text-sm font-semibold text-navy-900">
          Menyiapkan Rapor KIE...
        </p>
        <p className="mt-1 text-xs text-muted">
          Mengambil data sesi, transkrip percakapan, dan pengamatan vokal.
        </p>
      </div>
    );
  }

  if (error || !bundle) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-red-200 bg-white p-8 text-center">
        <ShieldAlert size={34} className="mx-auto text-red-600" />
        <h2 className="mt-3 text-lg font-bold text-navy-900">
          Rapor Evaluasi Belum Dapat Dimuat
        </h2>
        <p className="mt-1.5 text-sm text-muted">
          {error || "Data rapor untuk sesi ini tidak ditemukan."}
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => void loadRapor()}
            className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
          >
            Coba Muat Ulang
          </button>
          <button
            type="button"
            onClick={() => goBack()}
            className="rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-navy-900 hover:bg-slate-50"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  const { rapor, session, scenario, reviewer, transcript, has_documentation } = bundle;
  const sessionId = session.id;
  const sessionCode = session.kode_sesi || `SES-${sessionId.slice(0, 8).toUpperCase()}`;
  const isPracticum = (session.mode || "mandiri").toLowerCase() === "praktikum";
  const isReviewedByDosen = Boolean(rapor.is_overridden) || rapor.status_rapor === "selesai_ditinjau";
  const statusInfo = STATUS_BADGE[rapor.status_rapor] || STATUS_BADGE.otomatis;
  const StatusIcon = statusInfo.icon;

  const sysFinal = rapor.nilai_gabungan_sistem_tampil;
  const sysFinalRaw = rapor.nilai_gabungan_sistem_mentah;
  const finalScore = rapor.nilai_resmi_akhir ?? sysFinal;

  const kkItems = rapor.detail_kesalahan_kritis?.items || [];
  const clinicalItems = rapor.detail_butir_konten?.items || [];
  const visibleClinicalItems =
    klinisOnlyIssues && !isPrinting
      ? clinicalItems.filter((c) => c.status !== "terpenuhi" && c.status !== "diabaikan")
      : clinicalItems;

  const pactCriteria = rapor.detail_pact?.kriteria || [];
  const visiblePactCriteria =
    pactOnlyIssues && !isPrinting
      ? pactCriteria.filter((k) => k.status !== "terpenuhi")
      : pactCriteria;

  const pactToolsMap = rapor.detail_pact?.tools || {};
  const pactToolsList = (["A", "B", "C", "D", "E"] as const).map((k) => {
    const scoreMap: Record<string, number | null> = {
      A: rapor.skor_tool_a,
      B: rapor.skor_tool_b,
      C: rapor.skor_tool_c,
      D: rapor.skor_tool_d,
      E: rapor.skor_tool_e,
    };
    const existing = pactToolsMap[k];
    const fallbackNames: Record<string, string> = {
      A: "Membangun Koneksi",
      B: "Perspektif Pasien",
      C: "Respons Empatik",
      D: "Edukasi Kolaboratif",
      E: "Komunikasi Efektif",
    };
    const rawVal = existing?.skor ?? scoreMap[k];
    const val = typeof rawVal === "number" ? rawVal : rawVal != null ? Number(rawVal) : null;
    return {
      kode: k,
      nama: existing?.nama || fallbackNames[k],
      skor: val,
      skorTampil: val !== null ? Math.round(val) : null,
      labelLevel: formatPactLevelLabel(existing?.label_level, val),
      alasan: formatPlainItemReason(existing?.alasan) || "Belum ada catatan untuk aspek ini.",
      kutipan: existing?.kutipan || "",
      bukti: existing?.bukti_giliran || [],
    };
  });

  const ringkasanPilar = rapor.detail_butir_konten?.ringkasan_pilar || {};
  const vocalSummary =
    rapor.data_pengamatan_vokal?.find((v) => v.tipe === "ringkasan") ||
    rapor.data_pengamatan_vokal?.[0];

  const meta = (rapor.metadata_evaluasi || {}) as Record<string, unknown>;
  const alasanTinjauRaw = Array.isArray(meta.alasan_tinjau_dosen)
    ? (meta.alasan_tinjau_dosen as string[])
    : session.alasan_tinjau_dosen || [];
  const alasanTinjauPlain = alasanTinjauRaw
    .map((r) => formatPlainReviewReason(r))
    .filter(Boolean);

  const fbKuat = rapor.umpan_balik_rapor?.find((f) => f.kategori === "kekuatan_utama");
  const fbPerbaikan = rapor.umpan_balik_rapor?.find((f) => f.kategori === "area_perbaikan");
  const fbSaran = rapor.umpan_balik_rapor?.find((f) => f.kategori === "saran_praktik");

  const durationSec = session.durasi_aktif_detik || 0;
  const studentTurnTotal =
    session.jumlah_giliran_mahasiswa ??
    transcript.filter((t) => t.pembicara.toLowerCase() === "mahasiswa").length;

  const tabs: Array<{ key: StudentRaporTab; label: string; count?: number; loading?: boolean }> = [
    {
      key: "klinis",
      label: "Konten Klinis",
      count: stages.clinical && kkItems.length > 0 ? kkItems.length : undefined,
      loading: !stages.clinical,
    },
    { key: "pact", label: "Komunikasi", loading: !stages.pact },
    { key: "umpanBalik", label: "Umpan Balik", loading: !stages.feedback },
    { key: "vokal", label: "Pengamatan Vokal", loading: false },
    { key: "transkrip", label: "Transkrip", loading: false },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-14">
      {/* ================================================================
          BAGIAN A: HEADER & RINGKASAN NILAI
         ================================================================ */}
      <header className="space-y-4 border-b border-line pb-5">
        <div className="print:hidden">
          <button
            type="button"
            onClick={() => goBack()}
            className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream"
          >
            <ArrowLeft size={15} /> Kembali
          </button>
        </div>

        {/* Judul, Skenario & Badge Status (Tahap 1 instan, badge menunggu Tahap 3) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">
                Rapor Evaluasi KIE
              </h1>
              {stages.finalScores ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
                    statusInfo.pillCls,
                  )}
                >
                  <StatusIcon size={13} /> {statusInfo.badge}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-slate-100 px-3 py-1 text-xs font-medium text-muted">
                  <Loader2 size={12} className="animate-spin" /> Menghitung status sesi...
                </span>
              )}
            </div>

            <Link
              data-tour="rapor-doc-btn"
              to={`/dokumentasi/penilaian?sesi=${encodeURIComponent(sessionId)}`}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-navy-800 print:hidden"
            >
              <ClipboardCheck size={14} /> Penilaian Dokumentasi
            </Link>
          </div>

          <p className="text-base font-bold text-ink sm:text-lg">
            {scenario.judul || "Skenario KIE"}
          </p>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-0.5 text-sm text-muted">
            <span>{isPracticum ? "Praktikum terjadwal" : "Latihan mandiri"}</span>
            <span>{scenario.kode_skenario || "—"}</span>
            <span className="inline-flex items-center gap-1.5">
              <Calendar size={14} />
              {formatDate(session.waktu_selesai || session.waktu_mulai || new Date().toISOString())}
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <MessageSquare size={14} /> {studentTurnTotal} giliran
            </span>
          </div>

          {/* Identitas Mahasiswa & Kode Sesi (tampil otomatis saat Cetak / Unduh PDF) */}
          <div className="hidden flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-ink print:flex">
            <span>
              <b>Mahasiswa:</b>{" "}
              {bundle.student?.nama_lengkap || profile?.nama_lengkap || "—"}
              {(bundle.student?.nomor_induk || profile?.nomor_induk)
                ? ` (${bundle.student?.nomor_induk || profile?.nomor_induk})`
                : ""}
            </span>
            {sessionCode && (
              <span>
                <b>Kode Sesi:</b> {sessionCode}
              </span>
            )}
          </div>

          {/* Ringkasan Status Tinjauan Dosen & Dokumentasi khusus Cetak / PDF */}
          <div className="mt-2 hidden grid-cols-2 gap-3 rounded-xl border border-line bg-slate-50/70 p-3 text-xs print:grid">
            <div>
              <p className="font-bold text-navy-900">Status Tinjauan: {statusInfo.badge}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                {alasanTinjauPlain[0] || statusInfo.desc}
              </p>
            </div>
            <div>
              <p className="font-bold text-navy-900">
                Dokumentasi: {has_documentation ? "Tersimpan" : "Belum Diisi"}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">
                Dokumentasi Konseling · Rekaman suara terbaca:{" "}
                {typeof vocalSummary?.validitas_asr_persen === "number"
                  ? `${vocalSummary.validitas_asr_persen.toFixed(1)}%`
                  : rapor.layak_tampil_vokal
                    ? "100%"
                    : "—"}
              </p>
            </div>
          </div>
        </div>

        {reevalError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 print:hidden"
          >
            <span>Evaluasi ulang gagal: {reevalError}</span>
            <button
              type="button"
              onClick={() => setReevalError(null)}
              className="font-semibold underline"
            >
              Tutup
            </button>
          </div>
        )}

        {/* 2 Kartu Nilai Besar (Tanpa label kategori & bisa diklik untuk melihat asal nilai) */}
        <div data-tour="rapor-summary" className="grid gap-4 md:grid-cols-2">
          {/* Nilai Gabungan Sistem */}
          <div
            role={stages.finalScores ? "button" : undefined}
            tabIndex={stages.finalScores ? 0 : undefined}
            onClick={() => stages.finalScores && setScoreModalTarget("gabungan")}
            onKeyDown={(e) => {
              if (stages.finalScores && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setScoreModalTarget("gabungan");
              }
            }}
            className={cn(
              "flex h-full flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-5 transition",
              stages.finalScores &&
                "cursor-pointer hover:border-navy-900/35 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20",
            )}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="flex min-h-5 items-center text-xs font-semibold text-muted">
                    Nilai Gabungan Sistem
                  </p>
                  {stages.finalScores ? (
                    <div className="mt-1.5 flex min-h-9 items-baseline gap-2">
                      <span className="text-3xl font-bold tabular-nums text-navy-900">
                        {sysFinal ?? "—"}
                      </span>
                      <span className="text-xs text-muted">/ 100</span>
                      {sysFinalRaw != null && (
                        <span className="text-xs tabular-nums text-muted">
                          ({Number(sysFinalRaw).toFixed(2)})
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="mt-1.5 flex min-h-9 items-center gap-2">
                      <SkeletonBlock className="h-9 w-20" />
                      <SkeletonBlock className="h-4 w-24" />
                    </div>
                  )}
                </div>

                {stages.finalScores && (
                  <span className="inline-flex min-h-5 items-center gap-1 text-[11px] font-medium text-muted print:hidden">
                    <Info size={13} /> Rincian
                  </span>
                )}
              </div>

              {stages.finalScores &&
                (() => {
                  const meta = (rapor.metadata_evaluasi || {}) as Record<string, unknown>;
                  const overtimePen = Number(meta.penalti_waktu_simulasi ?? 0);
                  const latePen = Number(meta.penalti_keterlambatan_tenggat ?? 0);
                  if (overtimePen <= 0 && latePen <= 0) return null;
                  return (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {overtimePen > 0 && (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          Lebih waktu simulasi: −{Math.round(overtimePen)} poin
                        </span>
                      )}
                      {latePen > 0 && (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          Terlambat tenggat: −{Math.round(latePen)} poin
                        </span>
                      )}
                    </div>
                  );
                })()}
            </div>

            <div className="mt-auto pt-3">
              <div className="flex min-h-8 flex-wrap items-center gap-3 border-t border-line pt-3 text-xs text-muted tabular-nums">
              <button
                type="button"
                disabled={!stages.pact}
                onClick={(e) => {
                  e.stopPropagation();
                  if (stages.pact) setScoreModalTarget("komunikasi");
                }}
                className={cn(
                  "-ml-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-left transition",
                  stages.pact
                    ? "hover:bg-slate-100 hover:text-navy-900"
                    : "cursor-default",
                )}
              >
                <span>Komunikasi ({weights.komPct}%):</span>
                {stages.pact ? (
                  <b className="text-ink">{rapor.skor_komunikasi_tampil ?? "—"}</b>
                ) : (
                  <SkeletonBlock className="inline-block h-4 w-8" />
                )}
              </button>

              <button
                type="button"
                disabled={!stages.clinical}
                onClick={(e) => {
                  e.stopPropagation();
                  if (stages.clinical) setScoreModalTarget("konten");
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-left transition",
                  stages.clinical
                    ? "hover:bg-slate-100 hover:text-navy-900"
                    : "cursor-default",
                )}
              >
                <span>Konten Klinis ({weights.konPct}%):</span>
                {stages.clinical ? (
                  <b className="text-ink">{rapor.skor_konten_tampil ?? "—"}</b>
                ) : (
                  <SkeletonBlock className="inline-block h-4 w-8" />
                )}
              </button>
              </div>
            </div>
          </div>

          {/* Nilai Akhir (Tanpa label kategori predikat; bisa diklik untuk penjelasan asal nilai) */}
          <div
            role={stages.finalScores ? "button" : undefined}
            tabIndex={stages.finalScores ? 0 : undefined}
            onClick={() => stages.finalScores && setScoreModalTarget("akhir")}
            onKeyDown={(e) => {
              if (stages.finalScores && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setScoreModalTarget("akhir");
              }
            }}
            className={cn(
              "flex h-full flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-sky-50/70 p-5 text-ink transition",
              stages.finalScores &&
                "cursor-pointer hover:border-navy-900/35 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-navy-900/20",
            )}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="flex min-h-5 items-center text-xs font-bold text-navy-900">
                    {isReviewedByDosen ? "Nilai Resmi Akhir" : "Nilai Resmi Akhir"}
                  </p>
                  {stages.finalScores ? (
                    <div className="mt-3 flex min-h-9 items-baseline gap-2">
                      <span className="text-5xl font-bold leading-none tabular-nums text-navy-900">
                        {finalScore ?? "—"}
                      </span>
                      <span className="text-xs text-muted">/ 100</span>
                    </div>
                  ) : (
                    <div className="mt-3 flex min-h-9 items-center gap-2">
                      <SkeletonBlock className="h-11 w-20" />
                      <SkeletonBlock className="h-4 w-28" />
                    </div>
                  )}
                </div>

                {stages.finalScores && (
                  <span className="text-xs font-medium text-muted underline underline-offset-2 print:hidden">
                    Rincian
                  </span>
                )}
              </div>
            </div>

            <div className="mt-auto pt-3">
              <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
                {stages.finalScores ? (
                  <>
                    <span>
                      {isReviewedByDosen && rapor.waktu_ditinjau ? (
                        <span className="inline-flex items-center gap-1">
                          <UserCheck size={12} className="text-navy-900" />
                          {reviewer?.nama_lengkap || "Dosen Penguji"} ·{" "}
                          {formatDate(rapor.waktu_ditinjau)}
                        </span>
                      ) : (
                        "Nilai final yang dipakai"
                      )}
                    </span>
                  </>
                ) : (
                  <SkeletonBlock className="h-4 w-48" />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Komentar Dosen Penguji */}
        {stages.finalScores && isReviewedByDosen && rapor.komentar_dosen_untuk_mahasiswa && (
          <div className="rounded-2xl border border-navy-900/20 bg-sky-50/70 px-5 py-4 text-xs">
            <p className="flex items-center gap-1.5 font-bold text-navy-900">
              <UserCheck size={15} className="text-olive-600" />
              Komentar Dosen Penguji
              {reviewer?.nama_lengkap ? ` (${reviewer.nama_lengkap})` : ""}
            </p>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">
              {rapor.komentar_dosen_untuk_mahasiswa}
            </p>
          </div>
        )}
      </header>

      {/* ================================================================
          GRID UTAMA: KONTEN TAB (KIRI) + SIDEBAR STATUS & AKSI (KANAN)
         ================================================================ */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px] print:block">
        <section
          data-tour="rapor-tab-panel"
          className="min-w-0 space-y-4 print:space-y-6"
        >
          <div
            data-tour="rapor-tabs"
            className="grid grid-cols-2 gap-1.5 rounded-2xl border border-line bg-white p-1.5 sm:grid-cols-5 print:hidden"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-tour-tab={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    "inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold whitespace-nowrap transition",
                    active
                      ? "bg-navy-900 text-white"
                      : "text-muted hover:bg-slate-100 hover:text-ink",
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.loading && (
                    <Loader2
                      size={11}
                      className={cn("animate-spin", active ? "text-white/80" : "text-muted")}
                    />
                  )}
                  {!tab.loading && typeof tab.count === "number" && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                        active
                          ? "bg-white/20 text-white"
                          : tab.key === "klinis" && kkItems.length > 0
                            ? "bg-red-100 text-red-700"
                            : "bg-slate-100 text-muted",
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* TAB 1: KONTEN KLINIS & KESALAHAN KRITIS */}
          <div className={cn(!isPrinting && activeTab !== "klinis" && "hidden print:block")}>
            <h2 className="mb-3 hidden border-b border-line pb-1.5 text-base font-bold text-navy-900 print:block">
              1. Konten Klinis
            </h2>
            {!stages.clinical ? (
              <div className="space-y-4">
                <div className="rounded-2xl border border-line bg-white p-5">
                  <div className="flex items-center justify-between">
                    <SkeletonBlock className="h-4 w-44" />
                    <SkeletonBlock className="h-5 w-24 rounded-full" />
                  </div>
                  <SkeletonBlock className="mt-3 h-3 w-4/5" />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="rounded-2xl border border-line bg-white p-4">
                      <SkeletonBlock className="h-3.5 w-28" />
                      <SkeletonBlock className="mt-3 h-8 w-16" />
                      <SkeletonBlock className="mt-3 h-3 w-full" />
                    </div>
                  ))}
                </div>
                <div className="rounded-2xl border border-line bg-white p-5 space-y-3">
                  <SkeletonBlock className="h-4 w-56" />
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="space-y-2 border-t border-line pt-3">
                      <SkeletonBlock className="h-3.5 w-3/4" />
                      <SkeletonBlock className="h-3 w-1/2" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Kesalahan Kritis */}
                <div
                  className={cn(
                    "rounded-2xl border p-5",
                    kkItems.length > 0
                      ? "border-red-200 bg-white"
                      : "border-olive-600/25 bg-olive-100/40",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-navy-900">
                      Kesalahan Kritis ({kkItems.length} temuan)
                    </h2>
                    {kkItems.length === 0 ? (
                      <span className="rounded-full bg-olive-100 px-2.5 py-0.5 text-[11px] font-semibold text-olive-700">
                        Aman · 0 temuan
                      </span>
                    ) : (
                      <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                        Terdeteksi
                      </span>
                    )}
                  </div>

                  {kkItems.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">
                      Tidak ditemukan kesalahan keamanan obat yang membahayakan pasien pada
                      percakapan Anda. Tidak ada pengurangan nilai dari kesalahan kritis.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {kkItems.map((kk, idx) => (
                        <div
                          key={`${kk.id}-${idx}`}
                          className={cn(
                            "rounded-xl border p-4 text-xs",
                            kk.dikoreksi
                              ? "border-gold-400/50 bg-gold-100/40"
                              : "border-red-200 bg-red-50/50",
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "rounded px-2 py-0.5 font-mono text-[11px] font-bold",
                                  kk.dikoreksi
                                    ? "bg-gold-100 text-amber-900"
                                    : "bg-red-100 text-red-700",
                                )}
                              >
                                {kk.id}
                              </span>
                              <h3 className="text-sm font-semibold text-ink">{kk.judul}</h3>
                            </div>

                            <span
                              className={cn(
                                "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                                kk.dikoreksi
                                  ? "bg-olive-100 text-olive-700"
                                  : "bg-red-100 text-red-700",
                              )}
                            >
                              {kk.dikoreksi
                                ? kk.status_koreksi || "Berhasil Diralat"
                                : `Pengurangan -${kk.penalti_diterapkan} poin`}
                            </span>
                          </div>

                          {kk.deskripsi && (
                            <p className="mt-2 leading-relaxed text-muted">
                              {formatPlainItemReason(kk.deskripsi)}
                            </p>
                          )}

                          {kk.kutipan && (
                            <div className="mt-2.5 rounded-lg border border-line bg-white px-3.5 py-2.5">
                              <p className="italic text-ink">&ldquo;{kk.kutipan}&rdquo;</p>
                              <p className="mt-1 text-[11px] text-muted">
                                Giliran {kk.kode_giliran_terjadi || "-"}
                                {kk.waktu_detik != null ? ` · ${formatMmSs(kk.waktu_detik)}` : ""}
                                {kk.status_koreksi ? (
                                  <span
                                    className={cn(
                                      "ml-1.5 font-medium",
                                      kk.dikoreksi ? "text-olive-700" : "text-red-700",
                                    )}
                                  >
                                    · {kk.status_koreksi}
                                  </span>
                                ) : null}
                              </p>
                            </div>
                          )}

                          {kk.catatan_algoritma && (
                            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-white/80 px-3 py-2 text-muted">
                              <span>{formatPlainItemReason(kk.catatan_algoritma)}</span>
                              <span
                                className={cn(
                                  "shrink-0 font-semibold",
                                  Number(kk.penalti_diterapkan || 0) > 0
                                    ? "text-red-700"
                                    : "text-ink",
                                )}
                              >
                                {Number(kk.penalti_diterapkan || 0) > 0
                                  ? `-${Math.round(Number(kk.penalti_diterapkan))} poin dikurangi`
                                  : "0 poin dikurangi"}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {isReviewedByDosen && rapor.skor_konten_dosen != null && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-navy-900/20 bg-sky-50/70 px-4 py-2.5 text-xs">
                    <span className="font-semibold text-navy-900">
                      Penyesuaian Skor Konten Klinis oleh Dosen Penguji
                    </span>
                    <span className="rounded-lg bg-navy-900 px-2.5 py-1 font-bold tabular-nums text-white">
                      {Math.round(Number(rapor.skor_konten_dosen))} / 100
                    </span>
                  </div>
                )}

                {/* 3 Pilar Konten Klinis (Bisa diklik untuk lihat asal perhitungan) */}
                <div className="grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      {
                        key: "prosedur" as const,
                        title: "Prosedur Klinis",
                        score: rapor.skor_prosedur,
                        penalty: rapor.total_penalti_prosedur,
                        summary: ringkasanPilar.prosedur,
                      },
                      {
                        key: "ddi" as const,
                        title: "Penanganan Interaksi Obat (DDI)",
                        score: rapor.skor_penanganan_ddi,
                        penalty: rapor.total_penalti_ddi,
                        summary: ringkasanPilar.ddi,
                      },
                      {
                        key: "kelengkapan" as const,
                        title: "Kelengkapan Konseling",
                        score: rapor.skor_kelengkapan,
                        penalty: rapor.total_penalti_kelengkapan,
                        summary: ringkasanPilar.kelengkapan,
                      },
                    ] as const
                  ).map((p) => {
                    const badge = pillarBadge(p.score);
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => setScoreModalTarget(p.key)}
                        className={cn(
                          "flex flex-col justify-between rounded-2xl border border-line border-t-[3px] bg-white p-4 text-left transition hover:border-navy-900/35 hover:shadow-sm",
                          badge.topBorder,
                        )}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-xs font-semibold text-muted">{p.title}</h3>
                            <span
                              className={cn(
                                "rounded px-2 py-0.5 text-[10px] font-bold",
                                badge.cls,
                              )}
                            >
                              {badge.label}
                            </span>
                          </div>

                          <div className="mt-1.5 flex items-baseline gap-1">
                            <span className="text-2xl font-bold tabular-nums text-navy-900">
                              {p.score !== null ? Math.round(Number(p.score)) : "—"}
                            </span>
                            {p.score !== null && <span className="text-xs text-muted">/ 100</span>}
                          </div>

                          {p.score === null ? (
                            <p className="mt-2 text-[11px] leading-relaxed text-muted">
                              {p.key === "ddi"
                                ? "Kasus ini tidak memiliki poin interaksi obat, sehingga penilaian difokuskan pada bagian lainnya."
                                : "Tidak ada poin penilaian yang berlaku pada bagian ini."}
                            </p>
                          ) : Number(p.penalty || 0) > 0 ? (
                            <p className="mt-2 text-[11px] font-semibold text-red-700">
                              Pengurangan nilai: -{Number(p.penalty)} poin
                            </p>
                          ) : (
                            <p className="mt-2 text-[11px] text-muted">Tidak ada pengurangan nilai.</p>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-line pt-2 text-[11px] text-muted tabular-nums">
                          <span>
                            {p.summary && typeof p.summary.total === "number" && p.summary.total > 0
                              ? `${p.summary.terpenuhi ?? 0}/${p.summary.total} poin terpenuhi`
                              : "Lihat rincian"}
                          </span>
                          <Info size={12} className="shrink-0 opacity-70 print:hidden" />
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Rincian Kriteria Konten Klinis */}
                <div className="overflow-hidden rounded-2xl border border-line bg-white print:overflow-visible">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
                    <h2 className="text-sm font-bold text-navy-900">
                      Rincian Poin Konten Klinis ({clinicalItems.length})
                    </h2>
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold print:hidden">
                      <button
                        type="button"
                        onClick={() => setKlinisOnlyIssues(false)}
                        className={cn(
                          "rounded-md px-2.5 py-1 transition",
                          !klinisOnlyIssues
                            ? "bg-navy-900 text-white"
                            : "text-muted hover:text-ink",
                        )}
                      >
                        Semua
                      </button>
                      <button
                        type="button"
                        onClick={() => setKlinisOnlyIssues(true)}
                        className={cn(
                          "rounded-md px-2.5 py-1 transition",
                          klinisOnlyIssues
                            ? "bg-navy-900 text-white"
                            : "text-muted hover:text-ink",
                        )}
                      >
                        Perlu Perbaikan
                      </button>
                    </div>
                  </div>

                  {clinicalItems.length === 0 ? (
                    <p className="px-5 py-8 text-center text-xs text-muted">
                      Belum ada poin konten klinis tercatat.
                    </p>
                  ) : (
                    <div className="divide-y divide-line">
                      {klinisOnlyIssues && visibleClinicalItems.length === 0 && (
                        <p className="px-5 py-8 text-center text-xs text-muted print:hidden">
                          Seluruh poin konten klinis sudah terpenuhi.
                        </p>
                      )}
                      {clinicalItems.map((item, idx) => {
                        const hiddenByFilter =
                          klinisOnlyIssues &&
                          !isPrinting &&
                          (item.status === "terpenuhi" || item.status === "diabaikan");
                        const plainReason = formatPlainItemReason(item.alasan, {
                          status: item.status,
                          kutipanDitolak: item.kutipan_ditolak,
                        });
                        return (
                          <div
                            key={`${item.kode}-${idx}`}
                            className={cn("px-5 py-3.5 text-xs", hiddenByFilter && "hidden print:block")}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-900">
                                    {item.kode}
                                  </span>
                                  <span className="font-semibold text-ink">{item.parameter}</span>
                                  <span className="text-[11px] text-muted">
                                    ·{" "}
                                    {item.pilar === "ddi"
                                      ? "Interaksi Obat"
                                      : item.pilar === "kelengkapan"
                                        ? "Edukasi"
                                        : "Prosedur"}
                                  </span>
                                </div>

                                {item.kutipan_ditolak ? (
                                  <p className="mt-1.5 text-amber-900">
                                    {plainReason}
                                  </p>
                                ) : item.kutipan ? (
                                  <p className="mt-1.5 italic text-muted">
                                    &ldquo;{item.kutipan}&rdquo;
                                    {item.kode_giliran && (
                                      <span className="ml-1.5 not-italic font-mono text-[10px]">
                                        [{item.kode_giliran}
                                        {item.waktu_detik != null
                                          ? ` · ${formatMmSs(item.waktu_detik)}`
                                          : ""}
                                        ]
                                      </span>
                                    )}
                                  </p>
                                ) : (
                                  plainReason && <p className="mt-1 text-muted">{plainReason}</p>
                                )}
                              </div>

                              <span
                                className={cn(
                                  "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                                  item.status === "terpenuhi"
                                    ? "bg-olive-100 text-olive-700"
                                    : item.status === "parsial" ||
                                        item.status === "ambigu_kritis" ||
                                        item.status === "rentang_asr"
                                      ? "bg-gold-100 text-amber-900"
                                      : item.status === "diabaikan" ||
                                          item.status === "tidak_dapat_dinilai"
                                        ? "bg-slate-100 text-slate-600"
                                        : "bg-red-50 text-red-700",
                                )}
                              >
                                {formatClinicalStatusLabel(item.status)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* TAB 2: KOMUNIKASI (PaCT) */}
          <div
            className={cn(
              !isPrinting && activeTab !== "pact" && "hidden print:block",
              "print:break-before-page",
            )}
          >
            <h2 className="mb-3 hidden border-b border-line pb-1.5 text-base font-bold text-navy-900 print:block">
              2. Komunikasi
            </h2>
            {!stages.pact ? (
              <div className="space-y-4 rounded-2xl border border-line bg-white p-5">
                <div className="flex items-center justify-between border-b border-line pb-4">
                  <SkeletonBlock className="h-4 w-32" />
                  <SkeletonBlock className="h-8 w-36 rounded-xl" />
                </div>
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="rounded-xl border border-line bg-cream/40 p-4 space-y-2">
                    <div className="flex justify-between">
                      <SkeletonBlock className="h-3.5 w-44" />
                      <SkeletonBlock className="h-4 w-16" />
                    </div>
                    <SkeletonBlock className="h-2 w-full rounded-full" />
                    <SkeletonBlock className="h-3 w-2/3" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-4 rounded-2xl border border-line bg-white p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                    <h2 className="text-sm font-bold text-navy-900">Komunikasi</h2>
                    <div className="flex flex-wrap items-center gap-2 text-right">
                      <button
                        type="button"
                        onClick={() => setScoreModalTarget("komunikasi")}
                        className="inline-flex items-baseline gap-1.5 rounded-xl border border-line bg-cream/70 px-3 py-1.5 transition hover:border-navy-900/35"
                      >
                        <span className="text-[11px] font-medium text-muted">
                          Rata-rata komunikasi
                        </span>
                        <span className="text-base font-bold tabular-nums text-navy-900">
                          {rapor.skor_komunikasi_tampil ?? "—"}
                        </span>
                        <span className="text-xs font-medium text-muted">/ 100</span>
                        <Info size={12} className="ml-0.5 self-center text-muted" />
                      </button>
                      {rapor.skor_komunikasi_dosen != null && (
                        <div className="inline-flex items-baseline gap-1.5 rounded-xl border border-navy-900/15 bg-navy-900/5 px-3 py-1.5">
                          <span className="text-[11px] font-medium text-muted">
                            Penyesuaian dosen
                          </span>
                          <span className="text-base font-bold tabular-nums text-navy-900">
                            {Math.round(Number(rapor.skor_komunikasi_dosen))}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    {pactToolsList.map((tool) => {
                      const tone = pactTone(tool.skor);
                      return (
                        <button
                          key={tool.kode}
                          type="button"
                          onClick={() => setScoreModalTarget(`pact_${tool.kode}`)}
                          className="block w-full rounded-xl border border-line bg-cream/50 p-4 text-left transition hover:border-navy-900/35 hover:bg-cream/80 hover:shadow-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-ink">
                              <span className="mr-1.5 font-mono font-bold text-navy-900">
                                Aspek {tool.kode}
                              </span>
                              {tool.nama}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold tabular-nums text-navy-900">
                                {tool.skorTampil ?? "—"}
                              </span>
                              <span
                                className={cn(
                                  "rounded px-2 py-0.5 text-[10px] font-semibold",
                                  tone.chip,
                                )}
                              >
                                {tool.labelLevel}
                              </span>
                              <Info size={13} className="text-muted/75" />
                            </div>
                          </div>

                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                            <div
                              className={cn("h-full rounded-full transition-all", tone.bar)}
                              style={{ width: `${Math.max(0, Math.min(100, tool.skor ?? 0))}%` }}
                            />
                          </div>

                          <p className="mt-2 text-xs leading-relaxed text-muted">{tool.alasan}</p>
                        </button>
                      );
                    })}
                  </div>

                  {(rapor.detail_pact?.pelanggaran_jargon || []).length > 0 && (
                    <div className="rounded-xl border border-gold-400/50 bg-gold-100/60 p-4 text-xs">
                      <p className="font-semibold text-amber-900">
                        Catatan Penggunaan Istilah Medis
                      </p>
                      <ul className="mt-2 space-y-1 text-amber-950">
                        {rapor.detail_pact.pelanggaran_jargon!.map((j, i) => (
                          <li key={`${j.istilah}-${i}`}>
                            Istilah <b>{j.istilah}</b> sebaiknya dijelaskan dengan bahasa sehari-hari
                            {j.padanan_diharapkan?.length
                              ? ` (mis. ${j.padanan_diharapkan.join(", ")})`
                              : ""}
                            {j.kode_giliran ? ` · [${j.kode_giliran}]` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Rincian Kriteria Komunikasi */}
                {pactCriteria.length > 0 && (
                  <div className="overflow-hidden rounded-2xl border border-line bg-white print:overflow-visible">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
                      <h3 className="text-sm font-bold text-navy-900">
                        Rincian Kriteria Komunikasi ({pactCriteria.length})
                      </h3>
                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold print:hidden">
                        <button
                          type="button"
                          onClick={() => setPactOnlyIssues(false)}
                          className={cn(
                            "rounded-md px-2.5 py-1 transition",
                            !pactOnlyIssues
                              ? "bg-navy-900 text-white"
                              : "text-muted hover:text-ink",
                          )}
                        >
                          Semua
                        </button>
                        <button
                          type="button"
                          onClick={() => setPactOnlyIssues(true)}
                          className={cn(
                            "rounded-md px-2.5 py-1 transition",
                            pactOnlyIssues
                              ? "bg-navy-900 text-white"
                              : "text-muted hover:text-ink",
                          )}
                        >
                          Perlu Perbaikan
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-line">
                      {pactOnlyIssues && visiblePactCriteria.length === 0 && (
                        <p className="px-5 py-8 text-center text-xs text-muted print:hidden">
                          Seluruh kriteria komunikasi sudah terpenuhi.
                        </p>
                      )}
                      {pactCriteria.map((k, idx) => {
                        const hiddenByFilter =
                          pactOnlyIssues && !isPrinting && k.status === "terpenuhi";
                        const plainReason = formatPlainItemReason(k.alasan, {
                          status: k.status,
                          kutipanDitolak: k.kutipan_ditolak,
                        });
                        return (
                          <div
                            key={`${k.kode}-${idx}`}
                            className={cn("px-5 py-3.5 text-xs", hiddenByFilter && "hidden print:block")}
                          >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-navy-900">
                                      {k.kode}
                                    </span>
                                    <span className="font-semibold text-ink">{k.parameter}</span>
                                    <span className="text-[11px] text-muted">· Aspek {k.pilar}</span>
                                  </div>
                                  {k.kutipan_ditolak ? (
                                    <p className="mt-1.5 text-amber-900">
                                      {plainReason || "Belum ditemukan bukti yang jelas pada percakapan."}
                                    </p>
                                  ) : k.kutipan ? (
                                    <p className="mt-1.5 italic text-muted">
                                      &ldquo;{k.kutipan}&rdquo;
                                      {k.kode_giliran && (
                                        <span className="ml-1.5 not-italic font-mono text-[10px]">
                                          [{k.kode_giliran}
                                          {k.waktu_detik != null
                                            ? ` · ${formatMmSs(k.waktu_detik)}`
                                            : ""}
                                          ]
                                        </span>
                                      )}
                                    </p>
                                  ) : (
                                    plainReason && <p className="mt-1 text-muted">{plainReason}</p>
                                  )}
                                </div>

                                <span
                                  className={cn(
                                    "shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums",
                                    k.status === "terpenuhi"
                                      ? "bg-olive-100 text-olive-700"
                                      : k.status === "parsial"
                                        ? "bg-gold-100 text-amber-900"
                                        : "bg-red-50 text-red-700",
                                  )}
                                >
                                  {formatPactStatusLabel(k.status)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* TAB 3: UMPAN BALIK KUALITATIF (Tahap 4) */}
          <div
            className={cn(
              !isPrinting && activeTab !== "umpanBalik" && "hidden print:block",
              "print:break-before-page",
            )}
          >
            <h2 className="mb-3 hidden border-b border-line pb-1.5 text-base font-bold text-navy-900 print:block">
              3. Umpan Balik Kualitatif
            </h2>
            {!stages.feedback ? (
              <div className="space-y-4 rounded-2xl border border-line bg-white p-5">
                <div className="space-y-2 border-b border-line pb-3">
                  <SkeletonBlock className="h-4 w-44" />
                  <SkeletonBlock className="h-3 w-72" />
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="space-y-2.5 rounded-xl border border-line bg-cream/40 p-4">
                      <SkeletonBlock className="h-3.5 w-32" />
                      <SkeletonBlock className="h-3 w-full" />
                      <SkeletonBlock className="h-3 w-5/6" />
                      <SkeletonBlock className="h-3 w-2/3" />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-2xl border border-line bg-white p-5">
                <div className="border-b border-line pb-3">
                  <h2 className="text-sm font-bold text-navy-900">Umpan Balik Kualitatif</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Rangkuman kekuatan utama, area perbaikan, dan fokus latihan untuk sesi berikutnya.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div className="flex flex-col justify-between rounded-xl border border-olive-600/25 bg-olive-100/40 p-4">
                    <div>
                      <h3 className="flex items-center gap-2 text-xs font-bold text-olive-700">
                        <CheckCircle2 size={15} />
                        {fbKuat?.judul || "Yang Sudah Baik"}
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-ink">
                        {formatPlainItemReason(fbKuat?.ringkasan) ||
                          "Sikap komunikasi dasar sudah terjaga dengan baik."}
                      </p>
                      {fbKuat?.kutipan && (
                        <div className="mt-3 rounded-lg border border-olive-600/20 bg-white p-3 text-xs italic text-ink">
                          &ldquo;{fbKuat.kutipan}&rdquo;
                          {fbKuat.kode_giliran && (
                            <p className="mt-1 not-italic font-mono text-[10px] text-muted">
                              {fbKuat.kode_giliran}
                              {fbKuat.waktu_detik != null
                                ? ` · ${formatMmSs(fbKuat.waktu_detik)}`
                                : ""}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="mt-4 text-[11px] font-semibold text-olive-700">
                      ✓ {fbKuat?.tag || "Sikap profesional terjaga"}
                    </p>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-gold-400/50 bg-gold-100/50 p-4">
                    <div>
                      <h3 className="flex items-center gap-2 text-xs font-bold text-amber-900">
                        <Wrench size={14} />
                        {fbPerbaikan?.judul || "Perlu Ditingkatkan"}
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-ink">
                        {formatPlainItemReason(fbPerbaikan?.ringkasan) ||
                          "Perhatikan kelengkapan penggalian riwayat dan verifikasi pemahaman pasien."}
                      </p>
                      {fbPerbaikan?.kutipan && (
                        <div className="mt-3 rounded-lg border border-gold-400/40 bg-white p-3 text-xs italic text-ink">
                          &ldquo;{fbPerbaikan.kutipan}&rdquo;
                          {fbPerbaikan.kode_giliran && (
                            <p className="mt-1 not-italic font-mono text-[10px] text-muted">
                              {fbPerbaikan.kode_giliran}
                              {fbPerbaikan.waktu_detik != null
                                ? ` · ${formatMmSs(fbPerbaikan.waktu_detik)}`
                                : ""}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="mt-4 text-[11px] font-semibold text-amber-900">
                      ! {fbPerbaikan?.tag || "Disiplin alur KIE"}
                    </p>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-line bg-cream/70 p-4">
                    <div>
                      <h3 className="flex items-center gap-2 text-xs font-bold text-navy-900">
                        <Target size={14} />
                        {fbSaran?.judul || "Fokus Latihan Berikut"}
                      </h3>
                      <ol className="mt-2.5 space-y-2 text-xs leading-relaxed text-ink">
                        {(fbSaran?.poin || []).length > 0 ? (
                          fbSaran!.poin!.map((p, idx) => (
                            <li key={idx}>
                              <span className="font-semibold text-navy-900">
                                {idx + 1}. {p.judul}:
                              </span>{" "}
                              {formatPlainItemReason(p.deskripsi)}
                            </li>
                          ))
                        ) : (
                          <li className="text-muted">Belum ada rencana latihan spesifik.</li>
                        )}
                      </ol>
                    </div>
                    <p className="mt-4 text-[11px] font-semibold text-navy-800">
                      ▣ {fbSaran?.tag || "Rencana latihan berikutnya"}
                    </p>
                  </div>
                </div>

                {(() => {
                  const hideFokus =
                    rapor.status_rapor === "tidak_cukup_data" ||
                    rapor.status_rapor === "tidak_dapat_dinilai" ||
                    session.status_evaluasi === "tidak_cukup_data" ||
                    session.status_evaluasi === "tidak_dapat_dinilai";
                  if (hideFokus) return null;
                  const fokusPoints = parseFokusKiePoints(scenario?.fokus_kie);
                  if (fokusPoints.length === 0) return null;
                  return (
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
                      <h3 className="flex items-center gap-2 text-xs font-bold text-navy-900">
                        <ClipboardCheck size={15} className="text-navy-800" />
                        Fokus KIE Kasus (Kompetensi Klinis Inti)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Poin kompetensi klinis inti yang diharapkan tercapai pada skenario ini sebagai bahan refleksi pasca-sesi.
                      </p>
                      <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-ink">
                        {fokusPoints.map((pt, idx) => (
                          <li key={idx}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* TAB 4: PENGAMATAN VOKAL (Tersedia Instan di Tahap 1) */}
          <div
            className={cn(
              !isPrinting && activeTab !== "vokal" && "hidden print:block",
              "print:break-before-page",
            )}
          >
            <h2 className="mb-3 hidden border-b border-line pb-1.5 text-base font-bold text-navy-900 print:block">
              4. Pengamatan Vokal
            </h2>
            <div className="rounded-2xl border border-line bg-white p-5">
              <div className="mb-4 flex items-center gap-2 border-b border-line pb-3">
                <Volume2 size={16} className="text-navy-900" />
                <div>
                  <h2 className="text-sm font-bold text-navy-900">
                    Pengamatan Vokal (Catatan Tambahan · Tidak Memengaruhi Nilai)
                  </h2>
                  <p className="text-xs text-muted">
                    Ringkasan kecepatan bicara, intonasi nada, dan volume suara Anda selama sesi
                    berlangsung.
                  </p>
                </div>
              </div>
              <VocalChart
                layakTampil={rapor.layak_tampil_vokal}
                data={rapor.data_pengamatan_vokal || []}
                narasi={rapor.narasi_pengamatan_vokal}
              />
            </div>
          </div>

          {/* TAB 5: TRANSKRIP */}
          <div className={cn(activeTab !== "transkrip" && "hidden", "print:hidden")}>
            <TranscriptDrawer
              open
              inline
              onClose={() => {}}
              sessionCode={sessionCode}
              durationSec={durationSec}
              transcript={transcript}
              clinicalItems={clinicalItems}
              pactCriteria={pactCriteria}
              criticalErrors={kkItems}
              studentSpeakerLabel="Anda"
            />
          </div>
        </section>

        {/* KANAN: STICKY SIDEBAR STATUS SESI */}
        <aside
          data-tour="rapor-status-actions"
          className="space-y-4 lg:sticky lg:top-20 print:hidden"
        >
          <div className="rounded-2xl border border-line bg-white p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Status Sesi
            </p>
            <div className="mt-3 space-y-2.5">
              {stages.finalScores ? (
                <div className={cn("rounded-xl border px-3 py-2.5 text-xs", statusInfo.boxCls)}>
                  <p className="font-bold">{statusInfo.badge}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed opacity-90">
                    {alasanTinjauPlain[0] || statusInfo.desc}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 rounded-xl border border-line bg-slate-50 px-3 py-3">
                  <SkeletonBlock className="h-3.5 w-32" />
                  <SkeletonBlock className="h-3 w-full" />
                  <SkeletonBlock className="h-3 w-4/5" />
                </div>
              )}

              {/* Kartu Audio Memadai — langsung tampil di Tahap 1 */}
              <div className="rounded-xl border border-line bg-cream/60 px-3 py-2.5 text-xs">
                <p className="flex items-center gap-1.5 font-semibold text-navy-900">
                  <Volume2 size={13} />
                  {rapor.layak_tampil_vokal ? "Audio Memadai" : "Audio Terbatas"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Rekaman suara terbaca:{" "}
                  {typeof vocalSummary?.validitas_asr_persen === "number"
                    ? `${vocalSummary.validitas_asr_persen.toFixed(1)}%`
                    : rapor.layak_tampil_vokal
                      ? "100%"
                      : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-cream/60 px-3 py-2.5 text-xs">
                <p className="flex items-center gap-1.5 font-semibold text-navy-900">
                  <ClipboardCheck size={13} />
                  {has_documentation ? "Dokumentasi Tersimpan" : "Dokumentasi Belum Diisi"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Dokumentasi Konseling Permenkes 73/2016
                </p>
              </div>
            </div>
          </div>

          {/* Tombol Aksi di bawah Status Sesi */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={isEvaluating}
              onClick={handlePrintAllTabs}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-xs font-semibold text-ink shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Printer size={14} /> Unduh PDF
            </button>

            {!isReviewedByDosen && !isPracticum && (
              <button
                type="button"
                disabled={isEvaluating}
                onClick={handleRecalculate}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-xs font-semibold text-muted shadow-sm transition hover:bg-slate-50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-75"
              >
                {isEvaluating ? (
                  <Loader2 size={14} className="animate-spin text-navy-900" />
                ) : (
                  <RefreshCw size={14} />
                )}
                {isEvaluating ? "Mengevaluasi..." : "Evaluasi Ulang"}
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Modal Penjelasan Asal Perhitungan Nilai */}
      <ScoreBreakdownModal
        target={scoreModalTarget}
        onClose={() => setScoreModalTarget(null)}
        rapor={rapor}
        reviewer={reviewer}
        weights={weights}
      />
    </div>
  );
}
