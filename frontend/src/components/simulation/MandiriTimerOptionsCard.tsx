import { useEffect, useRef, useState } from "react";
import { Clock, SlidersHorizontal } from "lucide-react";
import {
  loadMandiriTimerConfig,
  saveMandiriTimerConfig,
  type MandiriTimerConfig,
} from "@/lib/mandiriTimer";
import { cn } from "@/lib/utils";

interface Props {
  skenarioId: string;
  locked?: boolean;
}

export function MandiriTimerOptionsCard({ skenarioId, locked = false }: Props) {
  const [config, setConfig] = useState<MandiriTimerConfig>(() => loadMandiriTimerConfig(skenarioId));
  const [simMinText, setSimMinText] = useState(() => String(config.maks_durasi_simulasi_menit));
  const [docMinText, setDocMinText] = useState(() => String(config.maks_durasi_dokumentasi_menit));
  const [simPenText, setSimPenText] = useState(() => String(config.penalti_overtime_simulasi));
  const [docPenText, setDocPenText] = useState(() => String(config.penalti_overtime_dokumentasi));
  const loadedForIdRef = useRef<string>(skenarioId);

  // Sinkronkan ulang saat skenarioId berubah tanpa menimpa pengaturan skenario baru dengan state lama
  useEffect(() => {
    if (loadedForIdRef.current === skenarioId) return;
    const loaded = loadMandiriTimerConfig(skenarioId);
    loadedForIdRef.current = skenarioId;
    setConfig(loaded);
    setSimMinText(String(loaded.maks_durasi_simulasi_menit));
    setDocMinText(String(loaded.maks_durasi_dokumentasi_menit));
    setSimPenText(String(loaded.penalti_overtime_simulasi));
    setDocPenText(String(loaded.penalti_overtime_dokumentasi));
  }, [skenarioId]);

  useEffect(() => {
    if (loadedForIdRef.current !== skenarioId) return;
    saveMandiriTimerConfig(skenarioId, config);
  }, [skenarioId, config]);

  const updateNumberField = (
    raw: string,
    setter: (v: string) => void,
    field: keyof Pick<
      MandiriTimerConfig,
      | "maks_durasi_simulasi_menit"
      | "maks_durasi_dokumentasi_menit"
      | "penalti_overtime_simulasi"
      | "penalti_overtime_dokumentasi"
    >,
    min: number,
    max: number,
  ) => {
    setter(raw);
    if (raw.trim() === "") return;
    const n = Number(raw);
    if (Number.isFinite(n)) {
      setConfig((prev) => ({
        ...prev,
        [field]: Math.max(min, Math.min(max, Math.round(n))),
      }));
    }
  };

  return (
    <section className="rounded-2xl border border-line border-t-[3px] border-t-olive-600 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-olive-600 text-white">
            <SlidersHorizontal size={16} />
          </span>
          <div>
            <h3 className="text-sm font-bold text-navy-900">Pengaturan Waktu Latihan</h3>
            <p className="text-[11px] text-muted">
              Atur batas waktu &amp; pengurangan poin sesuai target latihan Anda.
            </p>
          </div>
        </div>
      </div>

      {/* Toggle Batas Waktu */}
      {locked && (
        <p className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-medium text-sky-900">
          Pengaturan waktu mengikuti sesi latihan yang sedang berjalan dan tidak dapat diubah sebelum sesi selesai.
        </p>
      )}
      <div className={cn("mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-cream/60 px-3.5 py-2.5", locked && "opacity-65")}>
        <div className="text-xs">
          <p className="font-semibold text-ink">Aktifkan Batas Waktu</p>
          <p className="text-[11px] text-muted">
            {config.batas_waktu_aktif
              ? "Timer menampilkan target maksimal waktu."
              : "Tanpa batas waktu (timer hanya menghitung maju)."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Aktifkan batas waktu latihan"
          disabled={locked}
          aria-checked={config.batas_waktu_aktif}
          onClick={() =>
            setConfig((prev) => ({ ...prev, batas_waktu_aktif: !prev.batas_waktu_aktif }))
          }
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed",
            config.batas_waktu_aktif ? "bg-navy-900" : "bg-slate-300",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all",
              config.batas_waktu_aktif ? "left-[22px]" : "left-0.5",
            )}
          />
        </button>
      </div>

      {config.batas_waktu_aktif && (
        <div className={cn("mt-3.5 space-y-3.5", locked && "opacity-65")}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mandiri-sim-min" className="flex items-center gap-1 text-[11px] font-semibold text-ink">
                <Clock size={11} className="text-muted" /> Simulasi (menit)
              </label>
              <input
                id="mandiri-sim-min"
                type="number"
                disabled={locked}
                min={1}
                max={60}
                value={simMinText}
                onChange={(e) =>
                  updateNumberField(
                    e.target.value,
                    setSimMinText,
                    "maks_durasi_simulasi_menit",
                    1,
                    60,
                  )
                }
                onBlur={() => setSimMinText(String(config.maks_durasi_simulasi_menit))}
                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900 disabled:cursor-not-allowed disabled:bg-slate-100"
              />
            </div>
            <div>
              <label htmlFor="mandiri-doc-min" className="flex items-center gap-1 text-[11px] font-semibold text-ink">
                <Clock size={11} className="text-muted" /> Dokumentasi (menit)
              </label>
              <input
                id="mandiri-doc-min"
                type="number"
                disabled={locked}
                min={1}
                max={30}
                value={docMinText}
                onChange={(e) =>
                  updateNumberField(
                    e.target.value,
                    setDocMinText,
                    "maks_durasi_dokumentasi_menit",
                    1,
                    30,
                  )
                }
                onBlur={() => setDocMinText(String(config.maks_durasi_dokumentasi_menit))}
                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900 disabled:cursor-not-allowed disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs">
              <p className="font-semibold text-ink">Pengurangan Poin Jika Lewat Waktu</p>
              <p className="text-[11px] text-muted">
                {config.penalti_aktif
                  ? "Skor latihan dikurangi bila melebihi target waktu."
                  : "Hanya pengingat warna tanpa mengurangi skor."}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Aktifkan pengurangan poin jika lewat waktu"
              disabled={locked}
              aria-checked={config.penalti_aktif}
              onClick={() =>
                setConfig((prev) => ({ ...prev, penalti_aktif: !prev.penalti_aktif }))
              }
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full transition disabled:cursor-not-allowed",
                config.penalti_aktif ? "bg-amber-600" : "bg-slate-300",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all",
                  config.penalti_aktif ? "left-[22px]" : "left-0.5",
                )}
              />
            </button>
          </div>

          {config.penalti_aktif && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <div>
                <label htmlFor="mandiri-sim-pen" className="block text-[11px] font-semibold text-amber-950">
                  Penalti Simulasi (poin)
                </label>
                <input
                  id="mandiri-sim-pen"
                  type="number"
                  disabled={locked}
                  min={0}
                  max={20}
                  value={simPenText}
                  onChange={(e) =>
                    updateNumberField(
                      e.target.value,
                      setSimPenText,
                      "penalti_overtime_simulasi",
                      0,
                      20,
                    )
                  }
                  onBlur={() => setSimPenText(String(config.penalti_overtime_simulasi))}
                  className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900 disabled:cursor-not-allowed disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="mandiri-doc-pen" className="block text-[11px] font-semibold text-amber-950">
                  Penalti Dok. (poin)
                </label>
                <input
                  id="mandiri-doc-pen"
                  type="number"
                  disabled={locked}
                  min={0}
                  max={20}
                  value={docPenText}
                  onChange={(e) =>
                    updateNumberField(
                      e.target.value,
                      setDocPenText,
                      "penalti_overtime_dokumentasi",
                      0,
                      20,
                    )
                  }
                  onBlur={() => setDocPenText(String(config.penalti_overtime_dokumentasi))}
                  className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900 disabled:cursor-not-allowed disabled:bg-slate-100"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
