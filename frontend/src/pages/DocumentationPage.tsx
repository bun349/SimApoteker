import { UiSelect } from "@/components/ui/UiSelect";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Clock, FileText, Loader2, Send } from "lucide-react";
import { fetchSessionDocumentationApi } from "@/api/evaluation";
import { saveSimulationDocumentationApi } from "@/api/simulation";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { useGoBack } from "@/hooks/useGoBack";
import { loadSessionTimerSnapshot, saveSessionTimerSnapshot } from "@/lib/mandiriTimer";

const DEFAULT_MAX_DOC_SECONDS = 180; // 3 menit
const DOC_TRANSITION_GRACE_MS = 5_000; // selaras dengan DOC_TRANSITION_GRACE_SEC = 5 di backend

interface DocFormState {
  nama_pasien: string;
  usia_pasien: string;
  jenis_kelamin: string;
  nama_dokter: string;
  keluhan_diagnosa: string;
  riwayat_alergi: string;
  obat_lain_penyerta: string;
  nama_obat_dosis: string;
  instruksi_khusus: string;
  edukasi_tindak_lanjut: string;
}

const EMPTY_DOC_FORM: DocFormState = {
  nama_pasien: "",
  usia_pasien: "",
  jenis_kelamin: "",
  nama_dokter: "",
  keluhan_diagnosa: "",
  riwayat_alergi: "",
  obat_lain_penyerta: "",
  nama_obat_dosis: "",
  instruksi_khusus: "",
  edukasi_tindak_lanjut: "",
};

function loadDocDraft(sessionId: string): DocFormState {
  if (!sessionId || typeof window === "undefined") return { ...EMPTY_DOC_FORM };
  try {
    const raw = window.sessionStorage.getItem(`vikie_doc_draft_${sessionId}`);
    if (!raw) return { ...EMPTY_DOC_FORM };
    const parsed = JSON.parse(raw) as Partial<DocFormState>;
    return {
      nama_pasien: typeof parsed.nama_pasien === "string" ? parsed.nama_pasien : "",
      usia_pasien: typeof parsed.usia_pasien === "string" ? parsed.usia_pasien : "",
      jenis_kelamin: typeof parsed.jenis_kelamin === "string" ? parsed.jenis_kelamin : "",
      nama_dokter: typeof parsed.nama_dokter === "string" ? parsed.nama_dokter : "",
      keluhan_diagnosa: typeof parsed.keluhan_diagnosa === "string" ? parsed.keluhan_diagnosa : "",
      riwayat_alergi: typeof parsed.riwayat_alergi === "string" ? parsed.riwayat_alergi : "",
      obat_lain_penyerta:
        typeof parsed.obat_lain_penyerta === "string" ? parsed.obat_lain_penyerta : "",
      nama_obat_dosis: typeof parsed.nama_obat_dosis === "string" ? parsed.nama_obat_dosis : "",
      instruksi_khusus: typeof parsed.instruksi_khusus === "string" ? parsed.instruksi_khusus : "",
      edukasi_tindak_lanjut:
        typeof parsed.edukasi_tindak_lanjut === "string" ? parsed.edukasi_tindak_lanjut : "",
    };
  } catch {
    return { ...EMPTY_DOC_FORM };
  }
}

function saveDocDraft(sessionId: string, draft: DocFormState): void {
  if (!sessionId || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`vikie_doc_draft_${sessionId}`, JSON.stringify(draft));
  } catch {
    // Abaikan bila sessionStorage penuh/tidak tersedia
  }
}

function clearDocStorage(sessionId: string): void {
  try {
    window.sessionStorage.removeItem(`vikie_doc_started_at_${sessionId}`);
    window.sessionStorage.removeItem(`vikie_doc_draft_${sessionId}`);
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

function hasSubstantiveContent(f: DocFormState): boolean {
  const values = Object.values(f);
  return values.some((raw) => {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (!clean) return false;
    return !/^[-._]+$/.test(clean);
  });
}

function getOrInitDocStartedAt(sessionId: string, serverAnchorMs?: number | null): number {
  const key = `vikie_doc_started_at_${sessionId}`;
  try {
    const existing = window.sessionStorage.getItem(key);
    const parsed = existing ? Number(existing) : NaN;
    const baseLocal = Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
    const effective =
      typeof serverAnchorMs === "number" && Number.isFinite(serverAnchorMs) && serverAnchorMs > 0
        ? Math.min(baseLocal, serverAnchorMs)
        : baseLocal;
    window.sessionStorage.setItem(key, String(effective));
    return effective;
  } catch {
    return typeof serverAnchorMs === "number" && Number.isFinite(serverAnchorMs) && serverAnchorMs > 0
      ? Math.min(Date.now(), serverAnchorMs)
      : Date.now();
  }
}

export default function DocumentationPage() {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const goBack = useGoBack("/simulasi");
  const sessionId = sp.get("sesi") ?? "";

  const initialSnap = useMemo(
    () => (sessionId ? loadSessionTimerSnapshot(sessionId) : null),
    [sessionId],
  );
  const [serverTimer, setServerTimer] = useState<{
    batasWaktuAktif: boolean;
    maksDurasiDokumentasiMenit: number;
    penaltiOvertimeDokumentasi: number;
  } | null>(null);

  const batasWaktuAktif = serverTimer
    ? serverTimer.batasWaktuAktif
    : initialSnap
      ? initialSnap.batasWaktuAktif
      : true;
  const maxDocMinutes =
    serverTimer?.maksDurasiDokumentasiMenit ?? initialSnap?.maksDurasiDokumentasiMenit ?? 3;
  const maxDocSeconds = Math.max(60, maxDocMinutes * 60 || DEFAULT_MAX_DOC_SECONDS);
  const docPenaltyPoints = batasWaktuAktif
    ? (serverTimer?.penaltiOvertimeDokumentasi ?? initialSnap?.penaltiOvertimeDokumentasi ?? 3)
    : 0;

  const [checkingExisting, setCheckingExisting] = useState(Boolean(sessionId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorIsUngradable, setLoadErrorIsUngradable] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [serverDocAnchorMs, setServerDocAnchorMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeForms, setActiveForms] = useState<("Formulir 5" | "Formulir 7")[]>([
    "Formulir 5",
    "Formulir 7",
  ]);
  const isEditMandiri = sp.get("edit") === "1";

  // Ambil status dokumentasi & konfigurasi timer resmi dari server (tahan tab baru / sessionStorage kosong)
  useEffect(() => {
    if (!sessionId) {
      setCheckingExisting(false);
      return;
    }
    let cancelled = false;
    setCheckingExisting(true);
    setLoadError(null);
    setLoadErrorIsUngradable(false);
    void fetchSessionDocumentationApi(sessionId)
      .then((res) => {
        if (cancelled) return;
        const sessStatus = String(res.session?.status_evaluasi || "").toLowerCase();
        const sessMode = String(res.session?.mode || "").toLowerCase();
        if (
          sessStatus === "tidak_cukup_data" ||
          sessStatus === "tidak cukup data" ||
          sessStatus === "tidak_dapat_dinilai" ||
          sessStatus === "tidak dapat dinilai"
        ) {
          setLoadErrorIsUngradable(true);
          setLoadError(
            "Sesi ini berstatus tidak cukup data atau tidak dapat dinilai sehingga tidak memerlukan pengisian formulir dokumentasi.",
          );
          setCheckingExisting(false);
          return;
        }
        if (res.documentation_config) {
          if (
            res.documentation_config.wajib_dokumentasi === false &&
            res.documentation_config.formulir_dokumentasi.length === 0 &&
            !res.documentation
          ) {
            navigate(`/rapor?sesi=${encodeURIComponent(sessionId)}`, { replace: true });
            return;
          }
          if (res.documentation_config.formulir_dokumentasi.length > 0) {
            setActiveForms(res.documentation_config.formulir_dokumentasi);
          }
        }
        if (res.documentation) {
          // Mode Praktikum terkunci 1x kirim; Mode Mandiri boleh edit ulang saat dibuka dengan ?edit=1
          if (sessMode === "mandiri" && isEditMandiri) {
            const doc = res.documentation;
            setForm({
              nama_pasien: String(doc.nama_pasien || ""),
              usia_pasien: String(doc.usia_pasien || ""),
              jenis_kelamin: String(doc.jenis_kelamin || ""),
              nama_dokter: String(doc.nama_dokter || ""),
              keluhan_diagnosa: String(doc.keluhan_diagnosa || ""),
              riwayat_alergi: String(doc.riwayat_alergi || ""),
              obat_lain_penyerta: String(doc.obat_lain_penyerta || ""),
              nama_obat_dosis: String(doc.nama_obat_dosis || ""),
              instruksi_khusus: String(doc.instruksi_khusus || ""),
              edukasi_tindak_lanjut: String(doc.edukasi_tindak_lanjut || ""),
            });
          } else {
            navigate(`/dokumentasi/penilaian?sesi=${encodeURIComponent(sessionId)}`, {
              replace: true,
            });
            return;
          }
        }
        if (sessStatus === "berjalan") {
          setLoadError(
            "Sesi simulasi masih berjalan. Selesaikan percakapan terlebih dahulu sebelum mengisi formulir dokumentasi.",
          );
          setCheckingExisting(false);
          return;
        }
        // Timer dokumentasi Praktikum mulai dihitung sejak halaman dokumentasi pertama kali dibuka di server
        const openedAtRaw = res.timer_config?.dokumentasi_dibuka_at;
        if (sessMode === "praktikum") {
          const anchorSource = openedAtRaw || res.session?.waktu_selesai;
          if (anchorSource) {
            const anchorMs = Date.parse(String(anchorSource));
            if (Number.isFinite(anchorMs) && anchorMs > 0) {
              setServerDocAnchorMs(anchorMs + DOC_TRANSITION_GRACE_MS);
            }
          }
        }
        if (res.timer_config) {
          const cfg = {
            batasWaktuAktif: res.timer_config.batas_waktu_aktif !== false,
            maksDurasiDokumentasiMenit: Math.max(
              1,
              Math.round(Number(res.timer_config.maks_durasi_dokumentasi_menit) || 3),
            ),
            penaltiOvertimeDokumentasi: Math.max(
              0,
              Number(res.timer_config.penalti_overtime_dokumentasi ?? 3),
            ),
          };
          setServerTimer(cfg);
          saveSessionTimerSnapshot(sessionId, {
            batasWaktuAktif: cfg.batasWaktuAktif,
            maksDurasiSimulasiMenit: initialSnap?.maksDurasiSimulasiMenit ?? 10,
            maksDurasiDokumentasiMenit: cfg.maksDurasiDokumentasiMenit,
            penaltiOvertimeSimulasi: initialSnap?.penaltiOvertimeSimulasi ?? 3,
            penaltiOvertimeDokumentasi: cfg.penaltiOvertimeDokumentasi,
          });
        }
        setCheckingExisting(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : "Gagal memeriksa status formulir dokumentasi. Periksa koneksi Anda dan coba muat ulang.",
        );
        setCheckingExisting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, navigate, initialSnap, isEditMandiri, reloadKey]);

  const [form, setForm] = useState<DocFormState>(() => loadDocDraft(sessionId));

  useEffect(() => {
    setForm(loadDocDraft(sessionId));
  }, [sessionId]);

  const formRef = useRef(form);
  const elapsedRef = useRef(elapsedSec);
  const submittedRef = useRef(false);

  useEffect(() => {
    formRef.current = form;
    if (sessionId) saveDocDraft(sessionId, form);
  }, [form, sessionId]);

  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  const submitDocumentation = useCallback(async () => {
    if (!sessionId || submittedRef.current) return;
    if (!hasSubstantiveContent(formRef.current)) {
      setError("Harap isi minimal satu kolom dokumentasi sebelum menyimpan.");
      return;
    }

    submittedRef.current = true;
    setIsSubmitting(true);
    setError(null);

    const durasi = Math.max(0, Math.round(elapsedRef.current));
    const isOvertimeSubmit = batasWaktuAktif && durasi > maxDocSeconds;

    try {
      const jenisFormulir: "Formulir 5" | "Formulir 7" = activeForms.includes("Formulir 7")
        ? "Formulir 7"
        : "Formulir 5";
      await saveSimulationDocumentationApi(sessionId, {
        ...formRef.current,
        jenis_formulir: jenisFormulir,
        durasi_pengisian_detik: durasi,
        waktu_habis: isOvertimeSubmit,
      });
      clearDocStorage(sessionId);
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["catalog"] });
      navigate(`/rapor?sesi=${encodeURIComponent(sessionId)}`, { replace: true });
    } catch (err) {
      submittedRef.current = false;
      setIsSubmitting(false);
      setError(err instanceof Error ? err.message : "Gagal menyimpan dokumentasi.");
    }
  }, [sessionId, navigate, qc, batasWaktuAktif, maxDocSeconds, activeForms]);

  // Timer tahan-refresh berbasis timestamp sessionStorage + pengaman waktu server (praktikum)
  useEffect(() => {
    if (!sessionId || checkingExisting) return;
    const startedAt = getOrInitDocStartedAt(sessionId, serverDocAnchorMs);
    const syncElapsed = () => {
      const secs = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      setElapsedSec(secs);
    };
    syncElapsed();
    const timer = window.setInterval(syncElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [sessionId, checkingExisting, serverDocAnchorMs]);

  const remainingSec = Math.max(0, maxDocSeconds - elapsedSec);
  const isOvertime = batasWaktuAktif && elapsedSec > maxDocSeconds;
  const overtimeSec = Math.max(0, elapsedSec - maxDocSeconds);
  const limitLabel = formatMmSs(maxDocSeconds);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitDocumentation();
  };

  const updateField = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  if (!sessionId) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-line bg-white p-6 text-center shadow-sm">
        <p className="text-sm text-muted">ID sesi tidak ditemukan.</p>
        <button
          type="button"
          onClick={() => goBack()}
          className="mt-4 rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white"
        >
          Kembali
        </button>
      </div>
    );
  }

  if (checkingExisting) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center justify-center rounded-2xl border border-line bg-white py-12 text-muted shadow-sm">
        <Loader2 size={24} className="animate-spin text-navy-900" />
        <p className="mt-3 text-xs font-medium">Memeriksa status dokumentasi sesi...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto mt-8 max-w-xl rounded-2xl border border-red-200 bg-white p-7 text-center shadow-sm">
        <AlertTriangle size={28} className="mx-auto text-red-600" />
        <h2 className="mt-3 font-serif text-lg font-bold text-navy-900">
          Formulir Dokumentasi Tidak Dapat Dibuka
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">{loadError}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          {loadErrorIsUngradable && sessionId ? (
            <button
              type="button"
              onClick={() => navigate(`/rapor?sesi=${encodeURIComponent(sessionId)}`, { replace: true })}
              className="rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800"
            >
              Lihat Rapor Sesi
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white hover:bg-navy-800"
            >
              Coba Muat Ulang
            </button>
          )}
          <button
            type="button"
            onClick={() => goBack()}
            className="rounded-xl border border-line bg-white px-5 py-2 text-xs font-semibold text-navy-900 hover:bg-slate-50"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-10">
      {/* Header & Timer */}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-white px-6 py-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-50 text-navy-900">
            <FileText size={20} />
          </span>
          <div>
            <h1 className="font-serif text-lg font-bold text-navy-900">
              Dokumentasi Konseling
            </h1>
            <p className="text-xs text-muted">
              Catat hasil konseling sesuai standar Permenkes 73/2016.
            </p>
          </div>
        </div>

        <div
          data-tour="doc-timer"
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 font-mono text-sm font-bold ${
            !batasWaktuAktif
              ? "border-line bg-slate-50 text-navy-900"
              : isOvertime
                ? "border-red-200 bg-red-50 text-red-700"
                : remainingSec <= 30
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          <Clock size={16} />
          <span>
            {!batasWaktuAktif
              ? `Durasi: ${formatMmSs(elapsedSec)}`
              : isOvertime
                ? `Lewat ${limitLabel} (+${formatMmSs(overtimeSec)})`
                : `Sisa Waktu: ${formatMmSs(remainingSec)}`}
          </span>
        </div>
      </header>

      {isOvertime && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
        >
          Waktu pengisian telah melewati batas {maxDocMinutes} menit. Anda tetap dapat melengkapi
          formulir dan menyimpannya
          {docPenaltyPoints > 0 ? (
            <>
              {" "}
              (pengurangan nilai dokumentasi sebesar <b>−{docPenaltyPoints} poin</b>).
            </>
          ) : (
            " tanpa pengurangan poin."
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      )}

      <form data-tour="doc-form" onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-muted">Formulir aktif:</span>
          {activeForms.includes("Formulir 5") && (
            <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-navy-900 ring-1 ring-inset ring-sky-200">
              Formulir 5 (Catatan Pengobatan Pasien)
            </span>
          )}
          {activeForms.includes("Formulir 7") && (
            <span className="rounded-full bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 ring-1 ring-inset ring-amber-200">
              Formulir 7 (Dokumentasi Konseling)
            </span>
          )}
        </div>

        {/* Blok 1: Identitas Pasien & Dokter */}
        <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-serif text-sm font-bold text-navy-900">
            1. Identitas Pasien &amp; Dokter
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Nama Pasien / Pendamping
              </label>
              <input
                type="text"
                value={form.nama_pasien}
                onChange={(e) => updateField("nama_pasien", e.target.value)}
                placeholder="Contoh: Ibu Ratna (Ibu Kevin)"
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Usia / Kategori Usia
              </label>
              <input
                type="text"
                value={form.usia_pasien}
                onChange={(e) => updateField("usia_pasien", e.target.value)}
                placeholder="Contoh: Anak / Dewasa"
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Jenis Kelamin
              </label>
              <UiSelect
                value={form.jenis_kelamin}
                onChange={(e) => updateField("jenis_kelamin", e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm outline-none focus:border-navy-900"
              >
                <option value="">Pilih...</option>
                <option value="Laki-laki">Laki-laki</option>
                <option value="Perempuan">Perempuan</option>
              </UiSelect>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Nama Dokter <span className="font-normal text-muted">(Opsional)</span>
              </label>
              <input
                type="text"
                value={form.nama_dokter}
                onChange={(e) => updateField("nama_dokter", e.target.value)}
                placeholder='Isi nama dokter, atau "-" / "Swamedikasi" jika tanpa resep'
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
          </div>
        </section>

        {/* Blok 2: Asesmen & Keluhan (Formulir 7) */}
        {activeForms.includes("Formulir 7") && (
        <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-serif text-sm font-bold text-navy-900">
            2. Asesmen &amp; Keluhan
          </h2>
          <div className="flex flex-col gap-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Keluhan Utama / Diagnosa
              </label>
              <textarea
                rows={2}
                value={form.keluhan_diagnosa}
                onChange={(e) => updateField("keluhan_diagnosa", e.target.value)}
                placeholder="Ringkas keluhan utama atau diagnosa yang disampaikan pasien..."
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-navy-900">
                  Riwayat Alergi Obat
                </label>
                <input
                  type="text"
                  value={form.riwayat_alergi}
                  onChange={(e) => updateField("riwayat_alergi", e.target.value)}
                  placeholder="Contoh: Tidak ada / Alergi penisilin"
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-navy-900">
                  Obat Lain / Kondisi Penyerta
                </label>
                <input
                  type="text"
                  value={form.obat_lain_penyerta}
                  onChange={(e) => updateField("obat_lain_penyerta", e.target.value)}
                  placeholder="Contoh: Paracetamol sirup / Tidak ada"
                  className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
                />
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Blok 3: Terapi & Rekomendasi Obat (Formulir 5) */}
        {activeForms.includes("Formulir 5") && (
        <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-serif text-sm font-bold text-navy-900">
            3. Terapi &amp; Rekomendasi Obat
          </h2>
          <div className="flex flex-col gap-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Nama Obat, Dosis &amp; Aturan Pakai
              </label>
              <textarea
                rows={2}
                value={form.nama_obat_dosis}
                onChange={(e) => updateField("nama_obat_dosis", e.target.value)}
                placeholder="Contoh: Amoxicillin Sirup Kering 125 mg/5 mL, 3x sehari 1 sendok takar (5 mL), dihabiskan..."
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-900">
                Instruksi Khusus &amp; Penyimpanan
              </label>
              <textarea
                rows={2}
                value={form.instruksi_khusus}
                onChange={(e) => updateField("instruksi_khusus", e.target.value)}
                placeholder="Contoh: Larutkan serbuk dengan air matang sampai batas tanda, kocok sebelum diminum..."
                className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
              />
            </div>
          </div>
        </section>
        )}

        {/* Blok 4: Edukasi & Tindak Lanjut (Formulir 7) */}
        {activeForms.includes("Formulir 7") && (
        <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-serif text-sm font-bold text-navy-900">
            4. Edukasi &amp; Rencana Tindak Lanjut
          </h2>
          <textarea
            rows={3}
            value={form.edukasi_tindak_lanjut}
            onChange={(e) => updateField("edukasi_tindak_lanjut", e.target.value)}
            placeholder="Catat efek samping yang perlu diwaspadai, tanda bahaya, dan kapan pasien harus segera periksa ke dokter..."
            className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-navy-900"
          />
        </section>
        )}

        <div className="flex justify-end">
          <button
            data-tour="doc-submit"
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-6 py-3 text-sm font-bold text-white transition hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send size={16} />
            {isSubmitting ? "Menyimpan Dokumentasi..." : "Simpan & Lanjut ke Rapor"}
          </button>
        </div>
      </form>
    </div>
  );
}
