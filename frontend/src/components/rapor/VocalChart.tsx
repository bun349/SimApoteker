import { useState } from "react";
import { Info, MicOff, X } from "lucide-react";
import type { VocalDataEntry } from "@/api/evaluation";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { cn } from "@/lib/utils";

interface VocalChartProps {
  layakTampil: boolean;
  data: VocalDataEntry[];
  narasi: string | null;
}

type VocalMetricKey = "kecepatan" | "nada" | "kekuatan";

const METRIC_META: Record<
  VocalMetricKey,
  {
    label: string;
    subtitle: string;
    getValue: (t: VocalDataEntry) => number | null;
    formatValue: (v: number, t: VocalDataEntry) => string;
  }
> = {
  kecepatan: {
    label: "Kecepatan",
    subtitle: "Kecepatan bicara (suku kata/detik). Pilih batang untuk melihat transkrip giliran.",
    getValue: (t) =>
      typeof t.laju_bicara_sps === "number" && Number.isFinite(t.laju_bicara_sps)
        ? t.laju_bicara_sps
        : typeof t.wpm === "number" && Number.isFinite(t.wpm)
          ? t.wpm
          : null,
    formatValue: (v, t) =>
      typeof t.laju_bicara_sps === "number"
        ? `${v.toFixed(2).replace(".", ",")} suku kata/detik`
        : `${Math.round(v)} kata/menit`,
  },
  nada: {
    label: "Nada",
    subtitle: "Tinggi nada suara (Hz). Pilih batang untuk melihat transkrip giliran.",
    getValue: (t) => {
      const val = t.nada_rata_rata_hz ?? t.pitch_hz;
      return typeof val === "number" && Number.isFinite(val) ? val : null;
    },
    formatValue: (v) => `${v.toFixed(1).replace(".", ",")} Hz`,
  },
  kekuatan: {
    label: "Kekuatan",
    subtitle: "Kekuatan suara (RMS). Pilih batang untuk melihat transkrip giliran.",
    getValue: (t) => {
      const val = t.energi_rata_rata ?? t.kekuatan_db;
      return typeof val === "number" && Number.isFinite(val) ? val : null;
    },
    formatValue: (v, t) =>
      typeof t.energi_rata_rata === "number"
        ? `${v.toFixed(3).replace(".", ",")} RMS`
        : `${Math.round(v)} dB`,
  },
};

export function VocalChart({ layakTampil, data, narasi }: VocalChartProps) {
  const [activeMetric, setActiveMetric] = useState<VocalMetricKey>("kekuatan");
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const summary = data.find((d) => d.tipe === "ringkasan") || data[0];
  const allTurns = data.filter((d) => d.tipe === "giliran");

  if (!layakTampil) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs leading-relaxed text-ink">
          <Info size={15} className="mt-0.5 shrink-0 text-navy-900" />
          <p>
            <span className="font-bold text-navy-900">Catatan Tambahan (Tidak Memengaruhi Nilai):</span>{" "}
            Bagian ini menampilkan gambaran kecepatan bicara, tinggi nada, dan kekuatan suara pada
            setiap giliran tuturan. Hasilnya bersifat observasional dan tidak memengaruhi nilai.
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-[#FAFAF8] px-6 py-8 text-center">
          <div className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-muted">
            <MicOff size={18} />
          </div>
          <p className="mt-3 text-sm font-semibold text-navy-900">
            Pengamatan Vokal Belum Tersedia
          </p>
          <p className="mt-1 max-w-lg text-xs leading-relaxed text-muted">
            {summary?.catatan_kelayakan ||
              narasi ||
              "Belum terdapat giliran audio mahasiswa yang memenuhi syarat durasi bicara aktif pada sesi ini."}
          </p>
          {typeof summary?.validitas_asr_persen === "number" && (
            <span className="mt-3 rounded-full border border-line bg-white px-3 py-1 text-[11px] font-medium text-muted">
              Validitas Transkrip: {summary.validitas_asr_persen.toFixed(1)}% · Giliran Audio Valid:{" "}
              {summary.jumlah_giliran_valid ?? summary.audio_turns ?? 0}
            </span>
          )}
        </div>
      </div>
    );
  }

  const metric = METRIC_META[activeMetric];
  const measuredValues = allTurns
    .map((t) => (t.status_data === "tidak_tersedia" ? null : metric.getValue(t)))
    .filter((v): v is number => v !== null);

  const minVal = measuredValues.length > 0 ? Math.min(...measuredValues) : 0;
  const maxVal = measuredValues.length > 0 ? Math.max(...measuredValues) : 1;
  const span = maxVal - minVal;

  const heightPercent = (val: number) => {
    if (span <= 1e-6) return 62;
    const ratio = (val - minVal) / span;
    return Math.round(22 + ratio * 74);
  };

  const selectedTurn = selectedIdx !== null ? allTurns[selectedIdx] : null;
  const selectedVal =
    selectedTurn && selectedTurn.status_data !== "tidak_tersedia"
      ? metric.getValue(selectedTurn)
      : null;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs leading-relaxed text-ink">
        <Info size={15} className="mt-0.5 shrink-0 text-navy-900" />
        <p>
          <span className="font-bold text-navy-900">Catatan Tambahan (Tidak Memengaruhi Nilai):</span>{" "}
          Grafik ini menampilkan profil kecepatan bicara, tinggi nada, dan kekuatan suara pada tiap
          giliran tuturan sebagai bahan refleksi komunikasi.
        </p>
      </div>

      {/* Kartu Grafik Batang Per Giliran */}
      <div className="rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-navy-900">
              Hasil Pengukuran Vokal Mahasiswa per Giliran
            </h4>
            <p className="mt-0.5 text-xs text-muted">{metric.subtitle}</p>
          </div>

          <div
            role="tablist"
            aria-label="Pilih parameter vokal"
            className="inline-flex items-center rounded-lg border border-line bg-slate-50 p-0.5"
          >
            {(["kecepatan", "nada", "kekuatan"] as VocalMetricKey[]).map((key) => {
              const active = activeMetric === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveMetric(key)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-semibold transition",
                    active
                      ? "bg-navy-900 text-white shadow-xs"
                      : "text-muted hover:text-navy-900",
                  )}
                >
                  {METRIC_META[key].label}
                </button>
              );
            })}
          </div>
        </div>

        {allTurns.length > 0 ? (
          <div className="mt-5 overflow-x-auto pb-1">
            <div className="relative flex min-w-full w-max items-end justify-start gap-2.5 rounded-xl border border-line/70 bg-slate-50/70 px-4 pb-3 pt-6">
              {/* Garis bantu horizontal halus */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 bottom-9 top-6 flex flex-col justify-between"
              >
                <div className="border-t border-dashed border-slate-200/90" />
                <div className="border-t border-dashed border-slate-200/90" />
                <div className="border-t border-dashed border-slate-200/90" />
                <div className="border-t border-slate-200" />
              </div>

              {allTurns.map((t, idx) => {
                const isValid = t.status_data !== "tidak_tersedia";
                const val = isValid ? metric.getValue(t) : null;
                const hasVal = val !== null;
                const isSelected = selectedIdx === idx;
                const code = t.kode_giliran || `MHS-${String(idx + 1).padStart(2, "0")}`;
                const barH = hasVal ? heightPercent(val) : 14;

                return (
                  <button
                    key={`${code}-${idx}`}
                    type="button"
                    onClick={() => setSelectedIdx((prev) => (prev === idx ? null : idx))}
                    title={
                      hasVal
                        ? `${code}: ${metric.formatValue(val, t)}`
                        : `${code}: Tidak terukur`
                    }
                    className={cn(
                      "group relative z-10 flex min-w-[2.75rem] max-w-[4.25rem] flex-1 flex-col items-center gap-2 rounded-lg py-1 transition focus:outline-none",
                      isSelected ? "bg-sky-100/75" : "hover:bg-slate-200/50",
                    )}
                  >
                    <div className="flex h-36 w-full items-end justify-center">
                      {hasVal ? (
                        <div
                          style={{ height: `${barH}%` }}
                          className={cn(
                            "w-4 rounded-full transition-all duration-200 sm:w-5",
                            isSelected
                              ? "bg-navy-900 ring-2 ring-gold-400 ring-offset-2 ring-offset-slate-50"
                              : "bg-navy-900/90 group-hover:bg-navy-900",
                          )}
                        />
                      ) : (
                        <div
                          style={{ height: `${barH}%` }}
                          className="w-4 rounded-full border border-dashed border-slate-300 bg-slate-200/60 sm:w-5"
                        />
                      )}
                    </div>
                    <span
                      className={cn(
                        "font-mono text-[10px] font-semibold tracking-tight",
                        isSelected ? "text-navy-900" : "text-muted",
                      )}
                    >
                      {code}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-line bg-slate-50 px-4 py-6 text-center text-xs text-muted">
            Belum ada data giliran tuturan yang terekam.
          </p>
        )}

        {/* Legenda */}
        <div className="mt-3.5 flex flex-wrap items-center gap-5 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-navy-900" />
            Tuturan mahasiswa (terukur)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-dashed border-slate-400 bg-slate-200/70" />
            Tidak terukur
          </span>
        </div>

        {/* Panel Transkrip Giliran Terpilih */}
        {selectedTurn && (
          <div className="mt-4 rounded-xl border border-navy-900/15 bg-sky-50/50 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-navy-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                  {selectedTurn.kode_giliran || `MHS-${String((selectedIdx ?? 0) + 1).padStart(2, "0")}`}
                </span>
                <span className="font-mono text-[11px] text-muted">
                  {selectedTurn.rentang_waktu || formatMmSs(selectedTurn.waktu_mulai_detik || 0)}
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 font-semibold tabular-nums text-navy-900 ring-1 ring-inset ring-line">
                  {selectedVal !== null
                    ? `${metric.label}: ${metric.formatValue(selectedVal, selectedTurn)}`
                    : "Tidak terukur"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIdx(null)}
                aria-label="Tutup detail giliran"
                className="rounded-md p-1 text-muted transition hover:bg-white hover:text-ink"
              >
                <X size={14} />
              </button>
            </div>
            {selectedTurn.kutipan ? (
              <p className="mt-2 leading-relaxed text-ink">
                &ldquo;{selectedTurn.kutipan}&rdquo;
              </p>
            ) : (
              <p className="mt-2 italic text-muted">Transkrip kutipan tidak tersedia untuk giliran ini.</p>
            )}
          </div>
        )}
      </div>

      {narasi && (
        <div className="rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-ink">
          <p className="font-semibold text-navy-900">Ringkasan Pengamatan Vokal</p>
          <p className="mt-1 text-muted">{narasi}</p>
        </div>
      )}
    </div>
  );
}
