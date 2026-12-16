import { UiSelect } from "@/components/ui/UiSelect";
import { useEffect, useState } from "react";
import { AudioLines, Check, Mic, SlidersHorizontal, X } from "lucide-react";
import { useMicStore } from "@/store/micStore";
import { useMicMeter } from "@/hooks/useMicMeter";
import { useOnline } from "@/hooks/useOnline";
import { cn } from "@/lib/utils";
import { MicPermissionModal } from "./MicPermissionModal";

const BAR_COUNT = 22;
const ARCH_WEIGHTS = Array.from({ length: BAR_COUNT }, (_, i) => {
  const norm = (i / (BAR_COUNT - 1)) * 2 - 1;
  return 0.45 + 0.55 * (1 - norm * norm);
});

export function MicCheckCard({ compact = false }: { compact?: boolean }) {
  const { status, devices, selectedId, probe, select } = useMicStore();
  const { running, bars, level, verdict, start } = useMicMeter();
  const online = useOnline();
  const [showDevices, setShowDevices] = useState(false);
  const [showPermission, setShowPermission] = useState(false);

  // Cek status izin tanpa memicu prompt browser; prompt hanya lewat pop-up kustom
  useEffect(() => {
    void probe();
  }, [probe]);

  const ready = status === "ready";

  const handlePrimaryAction = () => {
    if (ready) {
      void start();
      return;
    }
    // Tampilkan pop-up izin kustom sebelum memanggil prompt browser
    setShowPermission(true);
  };

  const activeCount = running
    ? Math.max(2, Math.round(Math.min(1, level * 1.4) * BAR_COUNT))
    : ready
      ? Math.round(BAR_COUNT * 0.55)
      : 0;

  const badge = (() => {
    if (!ready) {
      if (status === "prompt") {
        return {
          cls: "border border-amber-200 bg-amber-50 text-amber-800",
          dot: "bg-amber-500",
          text: "Belum Diizinkan",
        };
      }
      if (status === "checking" || status === "idle") {
        return {
          cls: "border border-amber-200 bg-amber-50 text-amber-800",
          dot: "bg-amber-500",
          text: "Memeriksa",
        };
      }
      return {
        cls: "border border-red-200 bg-red-50 text-red-700",
        dot: "bg-red-500",
        text: status === "denied" ? "Ditolak" : "Tidak Ada",
      };
    }
    if (verdict === "optimal") {
      return {
        cls: "border border-emerald-200 bg-emerald-50 text-emerald-700",
        dot: "bg-emerald-500",
        text: "Suara Pas",
      };
    }
    if (verdict === "quiet") {
      return {
        cls: "border border-amber-200 bg-amber-50 text-amber-800",
        dot: "bg-amber-500",
        text: "Suara Pelan",
      };
    }
    if (verdict === "clipping") {
      return {
        cls: "border border-red-200 bg-red-50 text-red-700",
        dot: "bg-red-500",
        text: "Terlalu Keras",
      };
    }
    return {
      cls: "border border-emerald-200 bg-emerald-50 text-emerald-700",
      dot: "bg-emerald-500",
      text: "Siap",
    };
  })();

  return (
    <section className="rounded-2xl border border-line border-t-[3px] border-t-olive-600 bg-white p-5 shadow-sm">
      {/* Header: Olive circle icon + Audio + Status pill */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-olive-600 text-white">
            <Mic size={17} />
          </span>
          <h3 className="text-base font-bold text-navy-900">Audio</h3>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold",
              badge.cls,
            )}
          >
            <span className={cn("h-2 w-2 rounded-full", badge.dot)} />
            {badge.text}
          </span>
          <button
            type="button"
            onClick={() => setShowDevices((s) => !s)}
            title="Pilih perangkat mikrofon"
            aria-label="Pilih perangkat mikrofon"
            aria-expanded={showDevices}
            className={cn(
              "grid h-7 w-7 place-items-center rounded-lg border border-line text-muted transition hover:bg-slate-50 hover:text-ink",
              showDevices && "bg-slate-100 text-navy-900",
            )}
          >
            <SlidersHorizontal size={13} />
          </button>
        </div>
      </div>

      {showDevices && (
        <UiSelect
          value={selectedId ?? ""}
          onChange={(e) => select(e.target.value)}
          className="mt-3 w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink"
        >
          {devices.length === 0 && <option value="">Tidak ada perangkat</option>}
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </UiSelect>
      )}

      {/* Input Mikrofon + Equalizer Bars */}
      <div className="mt-4">
        <p className="text-xs font-medium text-muted">Input Mikrofon</p>
        <div
          className="mt-2.5 flex h-10 items-end justify-between gap-1"
          aria-hidden="true"
        >
          {ARCH_WEIGHTS.map((weight, i) => {
            const liveVal = running && bars.length > 0 ? bars[i % bars.length] : weight;
            const heightPct = running
              ? Math.max(22, Math.min(100, Math.round((liveVal * 0.7 + weight * 0.3) * 100)))
              : Math.round(weight * 100);
            const isLit = i < activeCount;
            const isSoftLit = i >= activeCount && i < activeCount + 3 && ready;
            return (
              <span
                key={i}
                style={{ height: `${heightPct}%` }}
                className={cn(
                  "flex-1 rounded-full transition-all duration-100",
                  isLit ? "bg-emerald-500" : isSoftLit ? "bg-emerald-200" : "bg-slate-200",
                )}
              />
            );
          })}
        </div>
      </div>

      {/* Action Button */}
      <button
        type="button"
        onClick={handlePrimaryAction}
        disabled={running || status === "checking"}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50 py-2.5 text-sm font-semibold text-navy-900 transition hover:bg-sky-100 disabled:opacity-75"
      >
        <AudioLines size={16} className={cn(running && "animate-pulse")} />
        {running ? "Mendengarkan..." : ready ? "Tes Mikrofon" : "Aktifkan Mikrofon"}
      </button>

      {/* Bottom 2-Column Status Strip (keduanya ikon centang jika siap) */}
      {!compact && (
        <div className="mt-4 grid grid-cols-2 items-center border-t border-line pt-4">
          <div className="flex items-center gap-2.5 pr-3">
            <span
              className={cn(
                "grid h-9 w-9 shrink-0 place-items-center rounded-full",
                ready ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600",
              )}
            >
              {ready ? <Check size={17} strokeWidth={2.5} /> : <X size={17} />}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="text-xs font-medium text-muted">Mikrofon</p>
              <p
                className={cn(
                  "mt-0.5 text-xs font-bold",
                  ready ? "text-emerald-700" : "text-red-700",
                )}
              >
                {ready ? "Aktif" : "Belum Aktif"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 border-l border-line pl-3">
            <span
              className={cn(
                "grid h-9 w-9 shrink-0 place-items-center rounded-full",
                online ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600",
              )}
            >
              {online ? <Check size={17} strokeWidth={2.5} /> : <X size={17} />}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="text-xs font-medium text-muted">Audio</p>
              <p
                className={cn(
                  "mt-0.5 text-xs font-bold",
                  online ? "text-emerald-700" : "text-red-700",
                )}
              >
                {online ? "Siap" : "Offline"}
              </p>
            </div>
          </div>
        </div>
      )}

      {showPermission && <MicPermissionModal onClose={() => setShowPermission(false)} />}
    </section>
  );
}
