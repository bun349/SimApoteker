import { Info, MicOff } from "lucide-react";
import type { VocalDataEntry } from "@/api/evaluation";
import { formatMmSs } from "@/hooks/useSimulationSession";

interface VocalChartProps {
  layakTampil: boolean;
  data: VocalDataEntry[];
  narasi: string | null;
}

function fmtRatio(val: number | null | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return `${val.toFixed(2).replace(/\.?0+$/, "").replace(".", ",")}x`;
}

export function VocalChart({ layakTampil, data, narasi }: VocalChartProps) {
  const summary = data.find((d) => d.tipe === "ringkasan") || data[0];
  const allTurns = data.filter((d) => d.tipe === "giliran");
  const validTurns = allTurns.filter((d) => d.status_data !== "tidak_tersedia");

  const isIntraSessionMode =
    summary?.mode_pengamatan === "intra_sesi_self_baseline" ||
    typeof summary?.rata_rata_laju_suku_kata_per_detik === "number" ||
    validTurns.some((t) => typeof t.laju_bicara_sps === "number");

  if (!layakTampil) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs leading-relaxed text-ink">
          <span className="font-bold text-navy-900">Catatan Tambahan (Tidak Memengaruhi Nilai):</span>{" "}
          Bagian ini hanya menampilkan gambaran kecepatan bicara, tinggi nada, dan kekuatan suara
          Anda dibandingkan rata-rata bicara Anda sendiri selama sesi. Hasilnya tidak menambah
          maupun mengurangi nilai konseling atau dokumentasi.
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

  // Grafik SVG rasio perbandingan terhadap self-baseline 1.0x (atau mode lama untuk rapor historis)
  const width = 760;
  const height = 160;
  const padX = 40;
  const padY = 24;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const plotTurns = validTurns.length > 0 ? validTurns : allTurns;
  const pointCount = Math.max(plotTurns.length, 2);
  const xFor = (i: number) =>
    plotTurns.length <= 1 ? width / 2 : padX + (i / (pointCount - 1)) * usableW;

  const normY = (val: number | null | undefined, minV: number, maxV: number) => {
    const safe = typeof val === "number" && Number.isFinite(val) ? val : (minV + maxV) / 2;
    const ratio = Math.max(0, Math.min(1, (safe - minV) / (maxV - minV || 1)));
    return padY + (1 - ratio) * usableH;
  };

  const ratePoints = plotTurns.map((t, i) => ({
    x: xFor(i),
    y: isIntraSessionMode
      ? normY(t.rasio_laju_bicara, 0.5, 1.6)
      : normY(t.wpm, 70, 200),
    val: isIntraSessionMode ? t.rasio_laju_bicara : t.wpm,
  }));
  const pitchPoints = plotTurns.map((t, i) => ({
    x: xFor(i),
    y: isIntraSessionMode
      ? normY(t.rasio_nada, 0.5, 1.6)
      : normY(t.pitch_hz ?? t.nada_rata_rata_hz, 100, 260),
    val: isIntraSessionMode ? t.rasio_nada : (t.pitch_hz ?? t.nada_rata_rata_hz),
  }));
  const energyPoints = plotTurns.map((t, i) => ({
    x: xFor(i),
    y: isIntraSessionMode
      ? normY(t.rasio_energi, 0.5, 1.6)
      : normY(t.kekuatan_db, 40, 85),
    val: isIntraSessionMode ? t.rasio_energi : t.kekuatan_db,
  }));

  const hasPitchSeries = pitchPoints.some((p) => typeof p.val === "number");
  const hasEnergySeries = energyPoints.some((p) => typeof p.val === "number");

  const toPath = (pts: Array<{ x: number; y: number }>) =>
    pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

  const baselineY = normY(1.0, 0.5, 1.6);

  const avgSps = summary?.rata_rata_laju_suku_kata_per_detik;
  const avgPitch = summary?.rata_rata_nada_hz ?? summary?.pitch_rata_rata_hz;
  const avgEnergy = summary?.rata_rata_energi ?? summary?.stabilitas_volume_rms;
  const validCount = summary?.jumlah_giliran_valid ?? summary?.audio_turns ?? validTurns.length;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs leading-relaxed text-ink">
        <Info size={15} className="mt-0.5 shrink-0 text-navy-900" />
        <p>
          <span className="font-bold text-navy-900">Catatan Tambahan (Tidak Memengaruhi Nilai):</span>{" "}
          Grafik ini membandingkan cara bicara Anda di setiap giliran terhadap{" "}
          <b>rata-rata bicara Anda sendiri dalam sesi ini</b> ({validCount} rekaman suara yang
          jelas). Informasi ini hanya untuk refleksi dan tidak memengaruhi nilai.
        </p>
      </div>

      {/* 3 Kartu Rata-rata Sesi */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-line border-t-[3px] border-t-navy-900 bg-white p-4">
          <p className="text-[11px] font-medium text-muted">Rata-rata Kecepatan Bicara</p>
          <p className="mt-1 font-serif text-xl font-bold tabular-nums text-navy-900">
            {typeof avgSps === "number"
              ? `${avgSps.toFixed(2).replace(".", ",")} suku kata/detik`
              : summary?.wpm_rata_rata != null
                ? `${Math.round(summary.wpm_rata_rata)} kata/menit`
                : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            Dihitung dari bagian suara aktif (jeda diam tidak dihitung)
          </p>
        </div>

        <div className="rounded-xl border border-line border-t-[3px] border-t-navy-900 bg-white p-4">
          <p className="text-[11px] font-medium text-muted">Rata-rata Tinggi Nada Suara</p>
          <p className="mt-1 font-serif text-xl font-bold tabular-nums text-navy-900">
            {typeof avgPitch === "number" ? `${avgPitch.toFixed(1).replace(".", ",")} Hz` : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            Gambaran kestabilan intonasi selama sesi
          </p>
        </div>

        <div className="rounded-xl border border-line border-t-[3px] border-t-navy-900 bg-white p-4">
          <p className="text-[11px] font-medium text-muted">Rata-rata Kekuatan Suara</p>
          <p className="mt-1 font-serif text-xl font-bold tabular-nums text-navy-900">
            {typeof avgEnergy === "number"
              ? avgEnergy.toFixed(3).replace(".", ",")
              : summary?.intensitas_rata_rata_db != null
                ? `${Math.round(summary.intensitas_rata_rata_db)} dB`
                : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            {validCount} giliran terekam jelas
            {typeof summary?.validitas_asr_persen === "number"
              ? ` · Kejelasan rekaman ${summary.validitas_asr_persen.toFixed(1)}%`
              : ""}
          </p>
        </div>
      </div>

      {/* Grafik SVG Rasio Intra-Sesi */}
      {plotTurns.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-[#FAFAF8] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <span className="font-semibold text-navy-900">
              {isIntraSessionMode
                ? "Perubahan Cara Bicara per Giliran (Rata-rata Sesi = 1,0x)"
                : "Grafik Cara Bicara per Giliran"}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#172A46]" /> Kecepatan Bicara
              </span>
              {hasPitchSeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#D4A017]" /> Tinggi Nada
                </span>
              )}
              {hasEnergySeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#65A30D]" /> Kekuatan Suara
                </span>
              )}
            </div>
          </div>

          <svg viewBox={`0 0 ${width} ${height + 24}`} className="h-44 w-full min-w-[460px] print:min-w-0">
            {[0, 0.25, 0.5, 0.75, 1].map((g) => {
              const y = padY + g * usableH;
              return (
                <line
                  key={g}
                  x1={padX}
                  x2={width - padX}
                  y1={y}
                  y2={y}
                  stroke="#E5E7EB"
                  strokeDasharray="3 3"
                />
              );
            })}

            {isIntraSessionMode && (
              <g>
                <line
                  x1={padX}
                  x2={width - padX}
                  y1={baselineY}
                  y2={baselineY}
                  stroke="#94A3B8"
                  strokeWidth="1.2"
                  strokeDasharray="5 4"
                />
                <text x={6} y={baselineY + 3} fill="#64748B" fontSize="9.5" fontWeight="600">
                  1,0x
                </text>
              </g>
            )}

            {plotTurns.length > 1 ? (
              <>
                <path d={toPath(ratePoints)} fill="none" stroke="#172A46" strokeWidth="2.2" />
                {hasPitchSeries && (
                  <path d={toPath(pitchPoints)} fill="none" stroke="#D4A017" strokeWidth="2" />
                )}
                {hasEnergySeries && (
                  <path d={toPath(energyPoints)} fill="none" stroke="#65A30D" strokeWidth="2" />
                )}
              </>
            ) : null}

            {ratePoints.map((p, idx) => (
              <circle key={`r-${idx}`} cx={p.x} cy={p.y} r="3.5" fill="#172A46" />
            ))}
            {hasPitchSeries &&
              pitchPoints.map((p, idx) =>
                typeof p.val === "number" ? (
                  <circle key={`p-${idx}`} cx={p.x} cy={p.y} r="3" fill="#D4A017" />
                ) : null,
              )}
            {hasEnergySeries &&
              energyPoints.map((p, idx) =>
                typeof p.val === "number" ? (
                  <circle key={`e-${idx}`} cx={p.x} cy={p.y} r="3" fill="#65A30D" />
                ) : null,
              )}

            {plotTurns.map((t, idx) => {
              const step = plotTurns.length > 14 ? 3 : plotTurns.length > 8 ? 2 : 1;
              if (idx % step !== 0 && idx !== plotTurns.length - 1) return null;
              const code = t.kode_giliran || `MHS-${String(idx + 1).padStart(2, "0")}`;
              const dense = plotTurns.length > 5;
              const label = dense
                ? code
                : `${code} (${t.rentang_waktu || formatMmSs(t.waktu_mulai_detik || 0)})`;
              return (
                <text
                  key={`${t.kode_giliran}-${idx}`}
                  x={xFor(idx)}
                  y={height + 14}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize={dense ? "9" : "10"}
                >
                  {label}
                </text>
              );
            })}
          </svg>
        </div>
      )}

      {/* Ringkasan Observasional Per Giliran */}
      {allTurns.length > 0 && isIntraSessionMode && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-navy-900">
            Rincian Pengamatan Per Giliran
          </p>
          <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white print:overflow-visible">
            {allTurns.map((t, idx) => {
              const isValid = t.status_data !== "tidak_tersedia";
              return (
                <div key={`${t.kode_giliran || idx}-${idx}`} className="p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-navy-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                        {t.kode_giliran || `MHS-${String(idx + 1).padStart(2, "0")}`}
                      </span>
                      <span className="font-mono text-[11px] text-muted">
                        {t.rentang_waktu || formatMmSs(t.waktu_mulai_detik || 0)}
                      </span>
                    </div>
                    {isValid ? (
                      <div className="flex flex-wrap items-center gap-2 tabular-nums">
                        {typeof t.laju_bicara_sps === "number" && (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-navy-900">
                            Kecepatan {t.laju_bicara_sps.toFixed(2).replace(".", ",")} suku
                            kata/detik ({fmtRatio(t.rasio_laju_bicara)})
                          </span>
                        )}
                        {typeof t.nada_rata_rata_hz === "number" && (
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            Nada {t.nada_rata_rata_hz.toFixed(1).replace(".", ",")} Hz (
                            {fmtRatio(t.rasio_nada)})
                          </span>
                        )}
                        {typeof t.energi_rata_rata === "number" && (
                          <span className="rounded-md bg-lime-50 px-2 py-0.5 text-[11px] font-medium text-lime-900">
                            Kekuatan {t.energi_rata_rata.toFixed(3).replace(".", ",")} (
                            {fmtRatio(t.rasio_energi)})
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-muted">
                        Data vokal tidak tersedia
                      </span>
                    )}
                  </div>
                  {t.kutipan && (
                    <p className="mt-1.5 italic text-ink/90">&ldquo;{t.kutipan}&rdquo;</p>
                  )}
                  {(t.catatan || t.alasan_status) && (
                    <p className="mt-1 text-[11px] text-muted">
                      {t.catatan || t.alasan_status}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {narasi && (
        <div className="rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-ink">
          <p className="font-semibold text-navy-900">Ringkasan Pengamatan Vokal</p>
          <p className="mt-1 text-muted">{narasi}</p>
        </div>
      )}
    </div>
  );
}
