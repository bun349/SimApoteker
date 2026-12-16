import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Info, Loader2, Mic, MicOff, ShieldCheck, X } from "lucide-react";
import { useMicStore } from "@/store/micStore";

type View = "request" | "blocked" | "not_found";

interface Props {
  onClose: () => void;
}

/** Pop-up izin mikrofon kustom. Render secara kondisional agar state awal selalu segar. */
export function MicPermissionModal({ onClose }: Props) {
  const check = useMicStore((s) => s.check);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View>(() => {
    const s = useMicStore.getState().status;
    return s === "denied" ? "blocked" : s === "not_found" ? "not_found" : "request";
  });

  // Tutup dengan tombol Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [loading, onClose]);

  const requestPermission = async () => {
    setLoading(true);
    await check();
    setLoading(false);
    const next = useMicStore.getState().status;
    if (next === "ready") onClose();
    else setView(next === "not_found" ? "not_found" : "blocked");
  };

  const content = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-navy-900/50 p-4 backdrop-blur-sm"
      onClick={() => !loading && onClose()}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mic-perm-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-2xl border border-line border-t-[3px] border-t-olive-600 bg-white p-6 shadow-xl"
      >
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          aria-label="Tutup"
          className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink disabled:opacity-50"
        >
          <X size={16} />
        </button>

        {view === "request" && (
          <>
            <span className="grid h-14 w-14 place-items-center rounded-full bg-olive-600 text-white">
              <Mic size={26} />
            </span>
            <h2 id="mic-perm-title" className="mt-4 text-lg font-bold text-navy-900">
              Izinkan Akses Mikrofon
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              SimApoteker membutuhkan akses mikrofon agar Anda dapat berbicara dengan pasien virtual
              selama simulasi konseling.
            </p>
            <ul className="mt-4 space-y-2 rounded-xl bg-slate-50 p-4 text-xs leading-relaxed text-ink">
              <li className="flex gap-2">
                <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-600" />
                Suara hanya direkam saat Anda menekan tombol bicara pada sesi.
              </li>
              <li className="flex gap-2">
                <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-600" />
                Setelah menekan <b>Izinkan</b>, browser akan menampilkan dialog konfirmasi — pilih{" "}
                <b>&quot;Allow / Izinkan&quot;</b>.
              </li>
            </ul>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-slate-50 disabled:opacity-50"
              >
                Nanti Saja
              </button>
              <button
                type="button"
                onClick={() => void requestPermission()}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-olive-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-75"
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} />}
                {loading ? "Menunggu izin..." : "Izinkan Mikrofon"}
              </button>
            </div>
          </>
        )}

        {view === "blocked" && (
          <>
            <span className="grid h-14 w-14 place-items-center rounded-full bg-red-50 text-red-600">
              <MicOff size={26} />
            </span>
            <h2 id="mic-perm-title" className="mt-4 text-lg font-bold text-navy-900">
              Akses Mikrofon Diblokir
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Browser menolak akses mikrofon untuk situs ini. Aktifkan kembali secara manual:
            </p>
            <ol className="mt-4 list-decimal space-y-2 rounded-xl bg-slate-50 p-4 pl-8 text-xs leading-relaxed text-ink">
              <li>
                Klik ikon <Info size={13} className="inline -mt-0.5" /> di sebelah kiri alamat situs
                (address bar) pada bagian atas browser.
              </li>
              <li>
                Pada menu yang muncul, cari <b>Mikrofon</b> lalu aktifkan atau ubah menjadi{" "}
                <b>Izinkan (Allow)</b>.
              </li>
              <li>
                Tekan <b>Muat Ulang Halaman</b> di bawah, kemudian klik kembali &quot;Aktifkan
                Mikrofon&quot;.
              </li>
            </ol>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-slate-50"
              >
                Muat Ulang Halaman
              </button>
              <button
                type="button"
                onClick={() => void requestPermission()}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-olive-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-75"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                Coba Lagi
              </button>
            </div>
          </>
        )}

        {view === "not_found" && (
          <>
            <span className="grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600">
              <MicOff size={26} />
            </span>
            <h2 id="mic-perm-title" className="mt-4 text-lg font-bold text-navy-900">
              Mikrofon Tidak Ditemukan
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Tidak ada perangkat mikrofon yang terdeteksi. Pastikan mikrofon atau headset sudah
              tersambung dan tidak sedang dipakai aplikasi lain, lalu coba lagi.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-slate-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => void requestPermission()}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-olive-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-75"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                Coba Lagi
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
