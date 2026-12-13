import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Calculator, CheckCircle2, Info, UserCheck, X } from "lucide-react";
import type {
  ClinicalCriterionItem,
  PactCriterionItem,
  RaporPenilaianRecord,
  RaporReviewerInfo,
} from "@/api/evaluation";
import {
  formatClinicalStatusLabel,
  formatPactStatusLabel,
  formatPlainItemReason,
} from "@/lib/raporFormatters";
import { cn } from "@/lib/utils";

export type PactToolCode = "A" | "B" | "C" | "D" | "E";

export type ScoreModalTarget =
  | "gabungan"
  | "akhir"
  | "komunikasi"
  | "konten"
  | "prosedur"
  | "ddi"
  | "kelengkapan"
  | `pact_${PactToolCode}`;

interface Props {
  target: ScoreModalTarget | null;
  onClose: () => void;
  rapor: RaporPenilaianRecord;
  reviewer?: RaporReviewerInfo | null;
  weights: { komPct: number; konPct: number };
}

const PACT_NAMES: Record<PactToolCode, string> = {
  A: "Membangun Koneksi",
  B: "Perspektif Pasien",
  C: "Respons Empatik",
  D: "Edukasi Kolaboratif",
  E: "Komunikasi Efektif",
};

const PACT_DESCRIPTIONS: Record<PactToolCode, string> = {
  A: "Nilai Aspek A dihitung dari 4 kriteria pada awal percakapan. Setiap kriteria yang terpenuhi bernilai 25 poin (maksimal 100).",
  B: "Nilai Aspek B dihitung dari rata-rata tanggapan Anda pada setiap informasi penting yang disampaikan pasien. Tiap momen memiliki 4 kriteria bernilai 25 poin.",
  C: "Nilai Aspek C dihitung dari rata-rata respons empatik Anda pada setiap momen emosi/kekhawatiran pasien. Tiap momen memiliki 4 kriteria bernilai 25 poin.",
  D: "Nilai Aspek D dihitung dari 4 kriteria saat menjelaskan terapi/obat. Setiap kriteria yang terpenuhi bernilai 25 poin (maksimal 100).",
  E: "Nilai Aspek E dihitung dari 4 kriteria kejelasan komunikasi (transisi topik, pertanyaan tidak menggiring, pertanyaan tidak bertumpuk, dan bahasa awam). Total maksimal 100 poin.",
};

const PILLAR_TITLES: Record<"prosedur" | "ddi" | "kelengkapan", string> = {
  prosedur: "Prosedur Klinis",
  ddi: "Penanganan Interaksi Obat (DDI)",
  kelengkapan: "Kelengkapan Konseling",
};

function fmtNum(val: number | null | undefined, digits = 1): string {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  const num = Number(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(digits);
}

function normalizePillarKey(rawPilar?: string, rawKategori?: string): "prosedur" | "ddi" | "kelengkapan" {
  const low = `${rawPilar || ""} ${rawKategori || ""}`.toLowerCase();
  if (low.includes("ddi") || low.includes("interaksi") || low.includes("keamanan")) return "ddi";
  if (low.includes("kelengkapan") || low.includes("edukasi") || low.includes("informasi")) {
    return "kelengkapan";
  }
  return "prosedur";
}

function resolveItemEarnedRatio(item: ClinicalCriterionItem): number | null {
  if (item.status === "diabaikan" || item.status === "tidak_dapat_dinilai") return null;
  if (typeof item.skor === "number" && Number.isFinite(item.skor)) return item.skor;
  if (item.status === "terpenuhi") return 1;
  if (item.status === "parsial") return 0.5;
  return 0;
}

function isPactTarget(target: ScoreModalTarget): target is `pact_${PactToolCode}` {
  return target.startsWith("pact_");
}

function extractTriggerTag(k: PactCriterionItem): string | null {
  const m = k.parameter?.match(/\[([^\]]+)\]\s*$/) || k.kategori?.match(/·\s*([A-Z0-9-]+)\)/i);
  return m ? m[1] : null;
}

export function ScoreBreakdownModal({
  target,
  onClose,
  rapor,
  reviewer,
  weights,
}: Props) {
  useEffect(() => {
    if (!target) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [target, onClose]);

  if (!target || typeof document === "undefined") return null;

  const isReviewedByDosen =
    Boolean(rapor.is_overridden) || rapor.status_rapor === "selesai_ditinjau";
  const komScore = rapor.skor_komunikasi_mentah ?? rapor.skor_komunikasi_tampil;
  const konScore = rapor.skor_konten_mentah ?? rapor.skor_konten_tampil;
  const komContrib =
    komScore != null ? (Number(komScore) * weights.komPct) / 100 : null;
  const konContrib =
    konScore != null ? (Number(konScore) * weights.konPct) / 100 : null;

  const sysFinal = rapor.nilai_gabungan_sistem_tampil;
  const sysFinalRaw = rapor.nilai_gabungan_sistem_mentah;
  const officialFinal = rapor.nilai_resmi_akhir ?? sysFinal;
  const metaEval = (rapor.metadata_evaluasi || {}) as Record<string, unknown>;
  const overtimePenalty = Number(metaEval.penalti_waktu_simulasi ?? 0);
  const latePenalty = Number(metaEval.penalti_keterlambatan_tenggat ?? 0);
  const simLimitSec = Number(metaEval.batas_waktu_simulasi_detik ?? 600) || 600;
  const simLimitMin = Math.max(1, Math.round(simLimitSec / 60));

  const pactToolsMap = rapor.detail_pact?.tools || {};
  const pactCriteria = rapor.detail_pact?.kriteria || [];
  const pactRows = (["A", "B", "C", "D", "E"] as const).map((code) => {
    const fallbackMap: Record<PactToolCode, number | null> = {
      A: rapor.skor_tool_a,
      B: rapor.skor_tool_b,
      C: rapor.skor_tool_c,
      D: rapor.skor_tool_d,
      E: rapor.skor_tool_e,
    };
    const raw = pactToolsMap[code]?.skor ?? fallbackMap[code];
    const score = raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
    return {
      code,
      nama: pactToolsMap[code]?.nama || PACT_NAMES[code],
      score,
      detail: pactToolsMap[code],
    };
  });
  const activePactRows = pactRows.filter((r) => r.score !== null);

  const ringkasanPilar = rapor.detail_butir_konten?.ringkasan_pilar || {};
  const clinicalItems = rapor.detail_butir_konten?.items || [];

  const pillarConfigs = [
    {
      key: "prosedur" as const,
      title: PILLAR_TITLES.prosedur,
      score: rapor.skor_prosedur,
      penalty: Number(rapor.total_penalti_prosedur || 0),
      summary: ringkasanPilar.prosedur,
    },
    {
      key: "ddi" as const,
      title: PILLAR_TITLES.ddi,
      score: rapor.skor_penanganan_ddi,
      penalty: Number(rapor.total_penalti_ddi || 0),
      summary: ringkasanPilar.ddi,
    },
    {
      key: "kelengkapan" as const,
      title: PILLAR_TITLES.kelengkapan,
      score: rapor.skor_kelengkapan,
      penalty: Number(rapor.total_penalti_kelengkapan || 0),
      summary: ringkasanPilar.kelengkapan,
    },
  ].map((p) => {
    const items = clinicalItems.filter(
      (it) => normalizePillarKey(it.pilar, it.kategori) === p.key,
    );
    const activeItems = items.filter(
      (it) => it.status !== "diabaikan" && it.status !== "tidak_dapat_dinilai",
    );
    const totalBobot = activeItems.reduce((acc, it) => acc + Number(it.bobot ?? 1), 0);
    const earnedBobot = activeItems.reduce((acc, it) => {
      const ratio = resolveItemEarnedRatio(it);
      return acc + (ratio ?? 0) * Number(it.bobot ?? 1);
    }, 0);
    return { ...p, items, activeItems, totalBobot, earnedBobot };
  });

  const activePillars = pillarConfigs.filter((p) => p.score !== null);
  const totalAllPillarBobot = activePillars.reduce((acc, p) => acc + p.totalBobot, 0);
  const kkItems = rapor.detail_kesalahan_kritis?.items || [];
  const activeFatalItems = kkItems.filter(
    (kk) =>
      !kk.dikoreksi &&
      (Number(kk.penalti_diterapkan || 0) >= 100 ||
        String(kk.kategori || "").toLowerCase().includes("global")),
  );
  const hasFatalClinicalPenalty =
    activeFatalItems.length > 0 ||
    (rapor.skor_konten_tampil === 0 && activePillars.some((p) => Number(p.score ?? 0) > 0));
  const isUnratedStatus =
    rapor.status_rapor === "tidak_dapat_dinilai" || rapor.status_rapor === "tidak_cukup_data";

  let modalTitle = "Rincian Perhitungan Nilai";
  if (target === "gabungan") modalTitle = "Asal Perhitungan Nilai Gabungan Sistem";
  else if (target === "akhir") modalTitle = "Asal Perhitungan Nilai Akhir";
  else if (target === "komunikasi") modalTitle = "Asal Perhitungan Nilai Komunikasi";
  else if (target === "konten") modalTitle = "Asal Perhitungan Nilai Konten Klinis";
  else if (isPactTarget(target)) {
    const code = target.slice(5) as PactToolCode;
    modalTitle = `Asal Nilai Aspek ${code} · ${PACT_NAMES[code]}`;
  } else {
    modalTitle = `Asal Perhitungan ${PILLAR_TITLES[target]}`;
  }

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="score-breakdown-title"
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-navy-900/50 p-4 backdrop-blur-[1px] print:hidden"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex min-w-0 items-center gap-2 text-navy-900">
            <Calculator size={17} className="shrink-0" />
            <h2 id="score-breakdown-title" className="truncate text-sm font-bold sm:text-base">
              {modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup rincian perhitungan"
            className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* 1. NILAI GABUNGAN / NILAI AKHIR */}
          {(target === "gabungan" || target === "akhir") && (
            <>
              <p className="leading-relaxed text-muted">
                Nilai gabungan dihitung dengan menggabungkan skor <b>Komunikasi</b> (bobot{" "}
                <b>{weights.komPct}%</b>) dan skor <b>Konten Klinis</b> (bobot{" "}
                <b>{weights.konPct}%</b>).
              </p>

              <div className="space-y-2 rounded-xl border border-line bg-cream/60 p-4 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink">
                    Komunikasi ({fmtNum(komScore)} × {weights.komPct}%)
                  </span>
                  <span className="font-semibold text-navy-900">
                    {komContrib != null ? komContrib.toFixed(2) : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink">
                    Konten Klinis ({fmtNum(konScore)} × {weights.konPct}%)
                  </span>
                  <span className="font-semibold text-navy-900">
                    {konContrib != null ? konContrib.toFixed(2) : "—"}
                  </span>
                </div>
                {overtimePenalty > 0 && (
                  <div className="flex items-center justify-between gap-2 text-amber-800">
                    <span>Pengurangan waktu simulasi (&gt; {simLimitMin} menit)</span>
                    <span className="font-semibold">−{Math.round(overtimePenalty)} poin</span>
                  </div>
                )}
                {latePenalty > 0 && (
                  <div className="flex items-center justify-between gap-2 text-amber-800">
                    <span>Pengurangan keterlambatan tenggat praktikum</span>
                    <span className="font-semibold">−{Math.round(latePenalty)} poin</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5 text-sm font-bold text-navy-900">
                  <span>Nilai Gabungan Sistem</span>
                  <span>
                    {sysFinal ?? "—"} / 100
                    {sysFinalRaw != null && (
                      <span className="ml-1.5 text-[11px] font-normal text-muted">
                        (dari {Number(sysFinalRaw).toFixed(2)})
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {target === "akhir" && (
                <div
                  className={cn(
                    "rounded-xl border p-4",
                    isReviewedByDosen
                      ? "border-navy-900/20 bg-sky-50 text-navy-900"
                      : rapor.status_rapor === "perlu_ditinjau_dosen"
                        ? "border-gold-400/50 bg-gold-100/50 text-amber-950"
                        : "border-olive-600/25 bg-olive-100/40 text-olive-900",
                  )}
                >
                  {isReviewedByDosen ? (
                    <div className="space-y-1.5">
                      <p className="flex items-center gap-1.5 font-bold">
                        <UserCheck size={14} /> Ditetapkan oleh Dosen Penguji
                      </p>
                      <p className="leading-relaxed">
                        Nilai akhir sebesar <b>{officialFinal ?? "—"} / 100</b> telah diperiksa dan
                        ditetapkan oleh <b>{reviewer?.nama_lengkap || "Dosen Penguji"}</b>.
                        {sysFinal != null && officialFinal != null && officialFinal !== sysFinal
                          ? ` Terdapat penyesuaian ${officialFinal - sysFinal > 0 ? `+${officialFinal - sysFinal}` : officialFinal - sysFinal} poin dari nilai sistem.`
                          : " Nilai akhir sesuai dengan hasil perhitungan sistem."}
                      </p>
                      {(rapor.skor_komunikasi_dosen != null || rapor.skor_konten_dosen != null) && (
                        <p className="text-[11px] leading-relaxed">
                          Penyesuaian dimensi dosen:{" "}
                          {rapor.skor_komunikasi_dosen != null
                            ? `Komunikasi ${Math.round(Number(rapor.skor_komunikasi_dosen))}/100`
                            : null}
                          {rapor.skor_komunikasi_dosen != null && rapor.skor_konten_dosen != null
                            ? " · "
                            : null}
                          {rapor.skor_konten_dosen != null
                            ? `Konten Klinis ${Math.round(Number(rapor.skor_konten_dosen))}/100`
                            : null}
                        </p>
                      )}
                    </div>
                  ) : isUnratedStatus ? (
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5 font-bold">
                        <Info size={14} /> Nilai Akhir Belum Dapat Dihitung
                      </p>
                      <p className="leading-relaxed">
                        {rapor.status_rapor === "tidak_cukup_data"
                          ? "Percakapan pada sesi ini masih terlalu singkat sehingga sistem belum dapat menghitung nilai gabungan secara sahih."
                          : "Sesi ini belum memiliki data percakapan yang mencukupi untuk dihitung nilai akhirnya."}
                      </p>
                    </div>
                  ) : rapor.status_rapor === "perlu_ditinjau_dosen" ? (
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5 font-bold">
                        <Info size={14} /> Nilai Sementara (Menunggu Pemeriksaan Dosen)
                      </p>
                      <p className="leading-relaxed">
                        Saat ini nilai akhir masih mengikuti Nilai Gabungan Sistem (
                        {officialFinal ?? "—"}/100) dan dapat disesuaikan setelah dosen penguji
                        memeriksa sesi Anda.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5 font-bold">
                        <CheckCircle2 size={14} /> Mengikuti Nilai Gabungan Sistem
                      </p>
                      <p className="leading-relaxed">
                        Nilai akhir sebesar <b>{officialFinal ?? "—"} / 100</b> diambil langsung
                        dari hasil perhitungan gabungan Komunikasi dan Konten Klinis.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* 2. RATA-RATA KOMUNIKASI */}
          {target === "komunikasi" && (
            <>
              <p className="leading-relaxed text-muted">
                Skor Komunikasi diperoleh dari <b>rata-rata</b> aspek komunikasi yang dinilai pada
                sesi ini, lalu dikalikan bobot <b>{weights.komPct}%</b> ke Nilai Gabungan.
              </p>

              <div className="space-y-2 rounded-xl border border-line bg-cream/60 p-4 tabular-nums">
                {pactRows.map((row) => (
                  <div key={row.code} className="flex items-center justify-between gap-2">
                    <span className="text-ink">
                      Aspek {row.code} · {row.nama}
                    </span>
                    <span
                      className={cn(
                        "font-semibold",
                        row.score !== null ? "text-navy-900" : "text-muted",
                      )}
                    >
                      {row.score !== null ? Math.round(row.score) : "Tidak dinilai"}
                    </span>
                  </div>
                ))}

                <div className="space-y-1 border-t border-line pt-2.5">
                  {activePactRows.length > 0 && (
                    <p className="text-[11px] text-muted">
                      Perhitungan: ({activePactRows.map((r) => fmtNum(r.score, 0)).join(" + ")}) ÷{" "}
                      {activePactRows.length} ={" "}
                      <b className="text-ink">{fmtNum(komScore, 2)}</b>
                    </p>
                  )}
                  <div className="flex items-center justify-between text-sm font-bold text-navy-900">
                    <span>Skor Komunikasi</span>
                    <span>{rapor.skor_komunikasi_tampil ?? "—"} / 100</span>
                  </div>
                  {komContrib != null && (
                    <p className="text-[11px] text-muted">
                      Kontribusi ke Nilai Gabungan: {fmtNum(komScore)} × {weights.komPct}% ={" "}
                      <b className="text-ink">{komContrib.toFixed(2)}</b> poin.
                    </p>
                  )}
                </div>
              </div>
            </>
          )}

          {/* 3. RINCIAN PER ASPEK KOMUNIKASI (A - E) */}
          {isPactTarget(target) && (() => {
            const code = target.slice(5) as PactToolCode;
            const row = pactRows.find((r) => r.code === code)!;
            const toolCriteria = pactCriteria.filter(
              (k) => String(k.pilar || "").trim().toUpperCase() === code,
            );
            const rawDetail = (row.detail || {}) as Record<string, unknown>;
            const hasContraPenalty =
              Boolean(rawDetail.kontraproduktif) ||
              String(rawDetail.catatan || "").toLowerCase().includes("kontraproduktif");

            const rawPactObj = (rapor.detail_pact || {}) as Record<string, unknown>;
            const rawMoments =
              code === "B"
                ? rawPactObj.kejadian_tool_b
                : code === "C"
                  ? rawPactObj.kejadian_tool_c
                  : null;
            const momentMetaMap = new Map<
              string,
              { skor: number | null; kontraproduktif: boolean }
            >();
            if (Array.isArray(rawMoments)) {
              for (const ev of rawMoments) {
                if (!ev || typeof ev !== "object") continue;
                const rec = ev as Record<string, unknown>;
                const k = String(rec.kode_pemicu || "").trim().toUpperCase();
                if (!k) continue;
                const sNum = Number(rec.skor);
                momentMetaMap.set(k, {
                  skor: Number.isFinite(sNum) ? sNum : null,
                  kontraproduktif: Boolean(rec.kontraproduktif),
                });
              }
            }

            // Kelompokkan per momen pemicu untuk Aspek B & C bila ada tag [IK-xx] / [CUE-xx]
            const grouped = new Map<string, PactCriterionItem[]>();
            for (const k of toolCriteria) {
              const tag = (code === "B" || code === "C") ? extractTriggerTag(k) : null;
              const groupKey = tag || "__default__";
              const list = grouped.get(groupKey) || [];
              list.push(k);
              grouped.set(groupKey, list);
            }
            const isMultiMoment =
              (code === "B" || code === "C") &&
              grouped.size > 0 &&
              !(grouped.size === 1 && grouped.has("__default__"));

            const momentScores: Array<{
              label: string;
              score: number;
              kontraproduktif: boolean;
            }> = [];
            const momentScoreByKey = new Map<
              string,
              { score: number; kontraproduktif: boolean }
            >();
            if (isMultiMoment) {
              grouped.forEach((items, key) => {
                const sumPts = items.reduce((acc, it) => acc + Number(it.skor_poin || 0), 0);
                const meta = momentMetaMap.get(key.trim().toUpperCase());
                const contra = Boolean(meta?.kontraproduktif);
                const netScore =
                  meta?.skor != null
                    ? meta.skor
                    : Math.max(0, Math.min(100, sumPts - (contra ? 25 : 0)));
                momentScores.push({ label: key, score: netScore, kontraproduktif: contra });
                momentScoreByKey.set(key, { score: netScore, kontraproduktif: contra });
              });
            }

            const totalPointsEarned = toolCriteria.reduce(
              (acc, it) => acc + Number(it.skor_poin || 0),
              0,
            );
            const totalPointsMax = toolCriteria.reduce(
              (acc, it) => acc + Number(it.maks_poin || 0),
              0,
            );

            return (
              <>
                <p className="leading-relaxed text-muted">{PACT_DESCRIPTIONS[code]}</p>

                {row.score === null ? (
                  <div className="rounded-xl border border-line bg-cream/60 p-4 text-muted">
                    {formatPlainItemReason(row.detail?.alasan) ||
                      "Aspek ini belum dapat dinilai pada sesi ini, sehingga tidak mengurangi rata-rata nilai Komunikasi."}
                  </div>
                ) : (
                  <>
                    {toolCriteria.length > 0 ? (
                      <div className="space-y-3">
                        {Array.from(grouped.entries()).map(([groupKey, items]) => {
                          const mInfo = momentScoreByKey.get(groupKey);
                          const fallbackSum = items.reduce(
                            (acc, it) => acc + Number(it.skor_poin || 0),
                            0,
                          );
                          const displaySubtotal = mInfo ? mInfo.score : fallbackSum;
                          return (
                          <div
                            key={groupKey}
                            className="overflow-hidden rounded-xl border border-line bg-white"
                          >
                            {isMultiMoment && (
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-cream/70 px-3.5 py-2 text-[11px] font-semibold text-navy-900">
                                <span>Momen {groupKey}</span>
                                <span className="flex items-center gap-2 tabular-nums">
                                  {mInfo?.kontraproduktif && (
                                    <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                                      Sikap kurang tepat -25
                                    </span>
                                  )}
                                  <span>Subtotal: {fmtNum(displaySubtotal, 0)} / 100</span>
                                </span>
                              </div>
                            )}
                            <div className="divide-y divide-line">
                              {items.map((k, idx) => {
                                const cleanParam = k.parameter.replace(/\s*\[[^\]]+\]\s*$/, "");
                                const pts = Number(k.skor_poin || 0);
                                const maxPts = Number(k.maks_poin || 25);
                                return (
                                  <div
                                    key={`${k.kode}-${idx}`}
                                    className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium text-ink">
                                        <span className="mr-1.5 font-mono text-[10px] font-bold text-navy-900">
                                          {k.kode}
                                        </span>
                                        {cleanParam}
                                      </p>
                                      {k.kutipan && !k.kutipan_ditolak ? (
                                        <p className="mt-0.5 italic text-[11px] text-muted">
                                          &ldquo;{k.kutipan}&rdquo;
                                          {k.kode_giliran ? ` [${k.kode_giliran}]` : ""}
                                        </p>
                                      ) : (
                                        <p className="mt-0.5 text-[11px] text-muted">
                                          {formatPlainItemReason(k.alasan, {
                                            status: k.status,
                                            kutipanDitolak: k.kutipan_ditolak,
                                          })}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                                      <span
                                        className={cn(
                                          "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                          k.status === "terpenuhi"
                                            ? "bg-olive-100 text-olive-700"
                                            : k.status === "parsial"
                                              ? "bg-gold-100 text-amber-900"
                                              : "bg-red-50 text-red-700",
                                        )}
                                      >
                                        {formatPactStatusLabel(k.status)}
                                      </span>
                                      <span className="text-[11px] font-bold text-navy-900">
                                        +{fmtNum(pts, 0)} / {fmtNum(maxPts, 0)}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-line bg-cream/60 p-4 text-muted">
                        {formatPlainItemReason(row.detail?.alasan) ||
                          "Rincian per kriteria belum tersedia untuk aspek ini."}
                      </div>
                    )}

                    <div className="space-y-1.5 rounded-xl border border-line bg-cream/60 p-4 tabular-nums">
                      {isMultiMoment && momentScores.length > 0 ? (
                        <div className="flex items-center justify-between gap-2 text-muted">
                          <span>Rata-rata {momentScores.length} momen</span>
                          <span className="font-semibold text-ink">
                            ({momentScores.map((m) => fmtNum(m.score, 0)).join(" + ")}) ÷{" "}
                            {momentScores.length}
                          </span>
                        </div>
                      ) : toolCriteria.length > 0 ? (
                        <div className="flex items-center justify-between gap-2 text-muted">
                          <span>Total poin kriteria terpenuhi</span>
                          <span className="font-semibold text-ink">
                            {fmtNum(totalPointsEarned, 0)} / {fmtNum(totalPointsMax, 0)}
                          </span>
                        </div>
                      ) : null}

                      {hasContraPenalty && !isMultiMoment && (
                        <div className="flex items-center justify-between gap-2 text-red-700">
                          <span>Pengurangan sikap kurang tepat</span>
                          <span className="font-semibold">-25</span>
                        </div>
                      )}

                      {code === "E" &&
                        Array.isArray(rapor.detail_pact?.pelanggaran_jargon) &&
                        rapor.detail_pact.pelanggaran_jargon.length > 0 && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                            Terdapat <b>{rapor.detail_pact.pelanggaran_jargon.length}</b> istilah medis
                            yang belum dijelaskan dengan bahasa awam (memengaruhi kriteria E-4).
                          </div>
                        )}

                      <div className="flex items-center justify-between border-t border-line pt-2 text-sm font-bold text-navy-900">
                        <span>Skor Akhir Aspek {code}</span>
                        <span>{Math.round(row.score)} / 100</span>
                      </div>
                    </div>
                  </>
                )}
              </>
            );
          })()}

          {/* 4. TOTAL KONTEN KLINIS */}
          {target === "konten" && (
            <>
              <p className="leading-relaxed text-muted">
                Skor Konten Klinis dihitung dari gabungan nilai tiap bagian klinis berdasarkan total
                bobot poinnya, dikurangi penalti bila ada kesalahan kritis yang belum diralat, lalu
                dikalikan bobot <b>{weights.konPct}%</b> ke Nilai Gabungan.
              </p>

              <div className="space-y-2.5 rounded-xl border border-line bg-cream/60 p-4 tabular-nums">
                {pillarConfigs.map((p) => (
                  <div key={p.key} className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-ink">{p.title}</p>
                      <p className="text-[11px] text-muted">
                        {p.score === null
                          ? "Tidak berlaku pada kasus ini"
                          : `${p.summary?.terpenuhi ?? p.activeItems.filter((i) => i.status === "terpenuhi").length}/${p.summary?.total ?? p.activeItems.length} poin terpenuhi` +
                            (p.totalBobot > 0 ? ` · total bobot ${fmtNum(p.totalBobot, 0)}` : "") +
                            (p.penalty > 0 ? ` · pengurangan -${p.penalty}` : "")}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "font-bold",
                        p.score !== null ? "text-navy-900" : "text-muted",
                      )}
                    >
                      {p.score !== null ? `${Math.round(Number(p.score))}` : "—"}
                    </span>
                  </div>
                ))}

                <div className="space-y-1 border-t border-line pt-2.5">
                  {hasFatalClinicalPenalty ? (
                    <div className="mb-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] leading-relaxed text-red-800">
                      <p className="font-semibold">
                        Kesalahan Fatal (−100% Konten Klinis)
                      </p>
                      <p className="mt-0.5">
                        {activeFatalItems.length > 0
                          ? `Terdeteksi ${activeFatalItems.map((k) => `${k.id} (${k.judul})`).join(", ")} yang belum diralat, sehingga total Skor Konten Klinis menjadi 0 (skor Komunikasi tetap dihitung sesuai bobotnya).`
                          : "Terdapat temuan kesalahan fatal sehingga total Skor Konten Klinis menjadi 0 (skor Komunikasi tetap dihitung sesuai bobotnya)."}
                      </p>
                    </div>
                  ) : (
                    activePillars.length > 0 &&
                    totalAllPillarBobot > 0 && (
                      <p className="text-[11px] text-muted">
                        Rata-rata tertimbang bobot ({fmtNum(totalAllPillarBobot, 0)} total bobot):{" "}
                        <b className="text-ink">{fmtNum(konScore, 2)}</b>
                      </p>
                    )
                  )}
                  <div className="flex items-center justify-between text-sm font-bold text-navy-900">
                    <span>Total Skor Konten Klinis</span>
                    <span>{rapor.skor_konten_tampil ?? "—"} / 100</span>
                  </div>
                  {isReviewedByDosen && rapor.skor_konten_dosen != null && (
                    <div className="flex items-center justify-between text-xs font-semibold text-navy-800">
                      <span>Penyesuaian Konten Klinis (Dosen)</span>
                      <span>{Math.round(Number(rapor.skor_konten_dosen))} / 100</span>
                    </div>
                  )}
                  {konContrib != null && (
                    <p className="text-[11px] text-muted">
                      Kontribusi ke Nilai Gabungan: {fmtNum(konScore)} × {weights.konPct}% ={" "}
                      <b className="text-ink">{konContrib.toFixed(2)}</b> poin.
                    </p>
                  )}
                </div>
              </div>
            </>
          )}

          {/* 5. RINCIAN PER PILAR KONTEN KLINIS */}
          {(target === "prosedur" || target === "ddi" || target === "kelengkapan") && (() => {
            const cfg = pillarConfigs.find((p) => p.key === target)!;
            const computedBase =
              cfg.summary?.skor_dasar ??
              (cfg.totalBobot > 0 ? (cfg.earnedBobot / cfg.totalBobot) * 100 : null);

            return (
              <>
                <p className="leading-relaxed text-muted">
                  Nilai <b>{cfg.title}</b> dihitung dari persentase bobot poin yang berhasil Anda
                  sampaikan pada bagian ini
                  {cfg.penalty > 0
                    ? `, lalu dikurangi pengurangan nilai kesalahan kritis sebesar ${cfg.penalty} poin.`
                    : "."}
                </p>

                {cfg.score === null ? (
                  <div className="rounded-xl border border-line bg-cream/60 p-4 text-muted">
                    Bagian ini tidak memiliki poin penilaian pada skenario ini, sehingga penilaian
                    difokuskan ke bagian klinis lainnya.
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-line rounded-xl border border-line bg-white">
                      {cfg.items.length === 0 ? (
                        <p className="p-4 text-muted">Tidak ada rincian poin pada bagian ini.</p>
                      ) : (
                        cfg.items.map((it, idx) => {
                          const bobot = Number(it.bobot ?? 1);
                          const ratio = resolveItemEarnedRatio(it);
                          const earned = ratio !== null ? ratio * bobot : null;
                          return (
                            <div
                              key={`${it.kode}-${idx}`}
                              className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-ink">
                                  <span className="mr-1.5 font-mono text-[10px] font-bold text-navy-900">
                                    {it.kode}
                                  </span>
                                  {it.parameter}
                                </p>
                                <p className="mt-0.5 text-[10px] text-muted">
                                  Bobot poin: {fmtNum(bobot, 0)}
                                </p>
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                                <span
                                  className={cn(
                                    "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                    it.status === "terpenuhi"
                                      ? "bg-olive-100 text-olive-700"
                                      : it.status === "parsial" ||
                                          it.status === "ambigu_kritis" ||
                                          it.status === "rentang_asr"
                                        ? "bg-gold-100 text-amber-900"
                                        : it.status === "diabaikan" ||
                                            it.status === "tidak_dapat_dinilai"
                                          ? "bg-slate-100 text-slate-600"
                                          : "bg-red-50 text-red-700",
                                  )}
                                >
                                  {formatClinicalStatusLabel(it.status)}
                                </span>
                                {earned !== null && (
                                  <span className="text-[11px] font-bold text-navy-900">
                                    {fmtNum(earned, 1)} / {fmtNum(bobot, 0)}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="space-y-1.5 rounded-xl border border-line bg-cream/60 p-4 tabular-nums">
                      {cfg.totalBobot > 0 && (
                        <div className="flex items-center justify-between gap-2 text-muted">
                          <span>Bobot tercapai</span>
                          <span className="font-semibold text-ink">
                            ({fmtNum(cfg.earnedBobot, 1)} ÷ {fmtNum(cfg.totalBobot, 0)}) × 100
                          </span>
                        </div>
                      )}
                      {computedBase != null && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Nilai dasar bagian ini</span>
                          <span className="font-semibold text-ink">{fmtNum(computedBase)}</span>
                        </div>
                      )}
                      {cfg.penalty > 0 && (
                        <div className="flex items-center justify-between text-red-700">
                          <span>Pengurangan kesalahan kritis</span>
                          <span className="font-semibold">-{cfg.penalty}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t border-line pt-2 text-sm font-bold text-navy-900">
                        <span>Skor Akhir {cfg.title}</span>
                        <span>{Math.round(Number(cfg.score))} / 100</span>
                      </div>
                    </div>
                  </>
                )}
              </>
            );
          })()}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-line px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
