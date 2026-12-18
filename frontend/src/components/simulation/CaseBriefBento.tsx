import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  ClipboardList,
  FileText,
  Info,
  MessageCircle,
  Mic,
  MicOff,
  Pill,
  Play,
  Stethoscope,
  User,
  UserRound,
  X,
  ZoomIn,
} from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { CaseDetail } from "@/types/simulation";
import { useMicStore } from "@/store/micStore";
import { useOnline } from "@/hooks/useOnline";
import { useGoBack } from "@/hooks/useGoBack";
import { parseInstruksiTugasStructured } from "@/lib/wizard";
import { cn, formatCategoryLabel } from "@/lib/utils";
import { MicCheckCard } from "./MicCheckCard";
import { MicPermissionModal } from "./MicPermissionModal";
import { MandiriTimerOptionsCard } from "./MandiriTimerOptionsCard";
import { PrescriptionSheet } from "./PrescriptionSheet";
import { ChronicPrescriptionSheet } from "./ChronicPrescriptionSheet";

export type SessionKind = "praktikum" | "mandiri";

export function CaseBriefBento({
  c,
  mode,
  variant,
}: {
  c: CaseDetail;
  mode: SessionKind;
  variant: "swamedikasi" | "akut" | "kronis";
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [sp] = useSearchParams();
  const tugasId = sp.get("tugas");
  const goBack = useGoBack(mode === "mandiri" ? "/simulasi" : "/");
  const micReady = useMicStore((s) => s.status === "ready");
  const online = useOnline();
  const canStart = micReady && online;
  const [zoomRx, setZoomRx] = useState(false);
  const [highlightMic, setHighlightMic] = useState(false);
  const [showMicPermission, setShowMicPermission] = useState(false);
  const micRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  // Posisi horizontal konten halaman agar isi bilah fixed sejajar dengan kartu
  const [barBox, setBarBox] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setBarBox({ left: r.left, width: r.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const focusMicCard = () => {
    micRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightMic(true);
    window.setTimeout(() => setHighlightMic(false), 1800);
  };

  const kategoriLabel =
    variant === "kronis"
      ? "Resep Kronis"
      : variant === "akut"
        ? "Resep Akut"
        : formatCategoryLabel(c.category) || "Swamedikasi";

  const kategoriChipCls =
    variant === "kronis"
      ? "bg-sky-50 text-navy-900"
      : variant === "akut"
        ? "bg-gold-100 text-amber-900"
        : "bg-olive-100 text-olive-700";

  const { peran, poin } = parseInstruksiTugasStructured(c.instruction, kategoriLabel);

  useEffect(() => {
    if (!zoomRx) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomRx(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomRx]);

  const targetUrl = `/simulasi/${c.id}/sesi?mode=${mode}${
    tugasId ? `&tugas=${encodeURIComponent(tugasId)}` : ""
  }`;
  const ctaLabel = c.hasActiveSession
    ? mode === "mandiri"
      ? "Lanjutkan sesi mandiri"
      : "Lanjutkan sesi praktikum"
    : mode === "mandiri"
      ? "Mulai sesi mandiri"
      : "Mulai sesi praktikum";

  const rxItems = c.prescription?.items ?? [];
  const chronicItems = c.chronicRx?.items ?? [];
  const hasRxSheet = Boolean(c.prescription || c.chronicRx);

  const trimmedOpening = c.openingLine?.trim() ?? "";
  const openingText =
    variant === "swamedikasi"
      ? trimmedOpening || "Pasien akan menyampaikan keluhan utamanya saat sesi dimulai."
      : variant === "akut"
        ? "Anda (apoteker) yang membuka percakapan terlebih dahulu — awali dengan sapaan, verifikasi nama lengkap pasien, akui resep baru, lalu gali pemahaman awal lewat Three Prime Questions."
        : trimmedOpening ||
          "Anda (apoteker) yang membuka percakapan terlebih dahulu — sapa pasien, akui terapi rutin/tebus ulang, lalu evaluasi cara minum obat, hasil kontrol, dan kendala kepatuhan.";

  return (
    <div ref={pageRef} className="animate-page-enter mx-auto w-full max-w-[1320px] space-y-5">
      {/* Top Bar: Kembali + Badge Mode */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream"
        >
          <ArrowLeft size={15} /> Kembali
        </button>

        {mode === "praktikum" ? (
          <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-navy-900 px-4 py-1.5 text-xs font-semibold text-gold-400">
            <span className="h-2 w-2 rounded-full bg-gold-400" />
            Praktikum terjadwal · Dinilai resmi
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs font-semibold text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Latihan mandiri · Tidak dinilai
          </span>
        )}
      </div>

      {/* Judul Kasus + Badge Kategori di sebelah judul */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">{c.title}</h1>
        <span className={cn("rounded-md px-2.5 py-1 text-xs font-semibold", kategoriChipCls)}>
          {kategoriLabel}
        </span>
      </div>

      {/* Main 2-Column Bento Grid */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
        {/* ===== KOLOM KIRI ===== */}
        <div className="min-w-0 space-y-5">
          {/* Card 1: Tugas Anda (Peran + Pastikan Anda Mencakup 2 kolom) */}
          <section
            data-tour="brief-instruction"
            className="rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-6 shadow-sm"
          >
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-900 text-white">
                <ClipboardList size={17} />
              </span>
              <h2 className="text-base font-bold text-navy-900">Tugas Anda</h2>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-ink">{peran}</p>

            {poin.length > 0 && (
              <div className="mt-5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                  Pastikan Anda Mencakup
                </p>
                <ol className="mt-2.5 grid gap-x-8 gap-y-2 text-sm text-ink sm:grid-cols-2">
                  {poin.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2 leading-snug">
                      <span className="shrink-0 font-semibold tabular-nums text-navy-900">
                        {idx + 1}.
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          {/* Row 2: Identitas Pasien + Resep Dokter / Situasi Klinis */}
          <div className="grid gap-5 md:grid-cols-2">
            {/* Identitas Pasien */}
            <section
              data-tour="brief-patient"
              className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-5 shadow-sm"
            >
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-900 text-white">
                    <UserRound size={17} />
                  </span>
                  <h2 className="text-base font-bold text-navy-900">Identitas Pasien</h2>
                </div>

                <div className="mt-4 flex items-center gap-4">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-line bg-sky-50">
                    {c.photoUrl ? (
                      <img
                        src={c.photoUrl}
                        alt={c.shortName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center text-navy-900">
                        <User size={28} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-ink">{c.shortName}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {c.patientSummary ?? `${c.ageLabel} · ${c.gender}`}
                    </p>
                    {c.avatarCode && (
                      <p className="mt-0.5 font-mono text-[11px] text-muted">{c.avatarCode}</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-bold text-navy-900">
                  <MessageCircle size={13} className="shrink-0 text-navy-900" />
                  Pembukaan Sesi
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{openingText}</p>
              </div>
            </section>

            {/* Kanan: Resep Dokter (Akut/Kronis) atau Konteks Swamedikasi */}
            {variant !== "swamedikasi" ? (
              <section
                data-tour="brief-context"
                className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-900 text-white">
                        <Pill size={17} />
                      </span>
                      <h2 className="text-base font-bold text-navy-900">
                        {variant === "kronis" ? "Resep & Terapi Rutin" : "Resep Dokter"}
                      </h2>
                    </div>
                    {hasRxSheet && (
                      <button
                        type="button"
                        onClick={() => setZoomRx(true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-navy-900 transition hover:bg-slate-50"
                      >
                        <ZoomIn size={13} /> Lembar Resep
                      </button>
                    )}
                  </div>

                  <div className="mt-4 space-y-3">
                    {rxItems.length > 0 ? (
                      rxItems.map((item, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-line bg-slate-50/70 px-3.5 py-2.5"
                        >
                          <p className="text-sm font-bold text-ink">{item.drug}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {item.signa}
                            {item.qty ? ` · Jumlah: ${item.qty}` : ""}
                          </p>
                        </div>
                      ))
                    ) : chronicItems.length > 0 ? (
                      chronicItems.map((item, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-line bg-slate-50/70 px-3.5 py-2.5"
                        >
                          <p className="text-sm font-bold text-ink">{item.drug}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {item.signa}
                            {item.qty ? ` · Jumlah: ${item.qty}` : ""}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-muted">
                        Detail obat tersedia pada lembar resep dan percakapan pasien.
                      </p>
                    )}
                  </div>
                </div>

                {(c.refillStatus || c.visitStatus || c.iterProvision || c.clinicUnit || c.prescription?.doctor) && (
                  <div className="mt-4 space-y-2 border-t border-line pt-3 text-xs text-muted">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                        <Calendar size={13} className="text-navy-800" />
                        {c.refillStatus || c.visitStatus || "Resep Baru"}
                      </span>
                      {(c.prescription?.doctor || c.clinicUnit) && (
                        <span className="font-medium text-ink">
                          {c.prescription?.doctor || c.clinicUnit}
                        </span>
                      )}
                    </div>
                    {variant === "kronis" && (c.iterProvision || c.iterPosition) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.iterProvision && (
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-inset ring-amber-200">
                            {c.iterProvision}
                          </span>
                        )}
                        {c.iterPosition && (
                          <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-navy-900 ring-1 ring-inset ring-sky-200">
                            {c.iterPosition}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            ) : (
              <section
                data-tour="brief-context"
                className="flex flex-col justify-between rounded-2xl border border-line border-t-[3px] border-t-navy-900 bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-900 text-white">
                      <Stethoscope size={17} />
                    </span>
                    <h2 className="text-base font-bold text-navy-900">Situasi Layanan</h2>
                  </div>

                  <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-700">
                    <div className="rounded-xl border border-line bg-slate-50/70 p-3.5">
                      <p className="font-semibold text-navy-900">Pelayanan Swamedikasi</p>
                      <p className="mt-1 text-muted">
                        Pasien datang langsung ke apotek tanpa resep dokter. Gali keluhan, durasi,
                        riwayat alergi, obat yang sudah dicoba, serta tanda bahaya sebelum memberi
                        rekomendasi.
                      </p>
                    </div>
                    {c.settingBadge && (
                      <p className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-medium text-navy-900">
                        <FileText size={13} /> {c.settingBadge}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-xs text-muted">
                  <Info size={14} className="mt-0.5 shrink-0 text-navy-900" />
                  <span>
                    Tombol <b>Akhiri lebih awal</b> aktif setelah Anda melakukan minimal 1 giliran
                    percakapan.
                  </span>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* ===== KOLOM KANAN ===== */}
        <aside className="space-y-4">
          <div
            data-tour="brief-mic"
            ref={micRef}
            className={cn(
              "scroll-mt-24 rounded-2xl transition-shadow duration-300",
              highlightMic && "ring-4 ring-gold-400 ring-offset-2",
            )}
          >
            <MicCheckCard />
          </div>

          <div data-tour="brief-timer">
            {mode === "mandiri" ? (
              <MandiriTimerOptionsCard skenarioId={c.id} />
            ) : (
              <section className="rounded-2xl border border-line border-t-[3px] border-t-olive-600 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-olive-600 text-white">
                    <Info size={17} />
                  </span>
                  <h3 className="text-sm font-bold text-navy-900">Ketentuan Praktikum</h3>
                </div>
                <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-muted">
                  <li>• Batas simulasi: {c.maksDurasiSimulasiMenit ?? 10} menit</li>
                  <li>• Batas dokumentasi: {c.maksDurasiDokumentasiMenit ?? 3} menit</li>
                  <li>• Sesi dinilai resmi dan dapat ditinjau dosen pengampu.</li>
                </ul>
              </section>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Action Bar — menempel penuh di bawah layar */}
      {/* Spacer agar konten terakhir tidak tertutup bilah fixed */}
      <div aria-hidden="true" className="h-36 lg:h-20" />
      <footer data-bottom-bar className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div
          className="flex flex-col items-center justify-between gap-3 py-3 lg:flex-row"
          style={barBox ? { marginLeft: barBox.left, width: barBox.width } : undefined}
        >
        {/* Kiri: status mikrofon + aksi cepat */}
        <div className="flex w-full items-center gap-4 lg:w-auto">
          <span
            className={cn(
              "grid h-10 w-10 shrink-0 place-items-center rounded-full",
              canStart ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600",
            )}
          >
            {canStart ? <Mic size={17} /> : <MicOff size={17} />}
          </span>
          <div className="min-w-0 leading-tight">
            <p className="text-sm font-bold text-navy-900">
              {!online ? "Koneksi terputus" : micReady ? "Mikrofon aktif" : "Mikrofon belum aktif"}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              {!online
                ? "Periksa koneksi internet Anda"
                : micReady
                  ? `Simulasi ${c.maksDurasiSimulasiMenit ?? 10} menit · Dokumentasi ${c.maksDurasiDokumentasiMenit ?? 3} menit`
                  : "Aktifkan untuk memulai sesi"}
            </p>
          </div>
          {online && !micReady && (
            <button
              type="button"
              onClick={() => {
                focusMicCard();
                setShowMicPermission(true);
              }}
              className="ml-2 shrink-0 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-semibold text-navy-900 transition hover:bg-sky-100"
            >
              Aktifkan Mikrofon
            </button>
          )}
        </div>

        {/* Kanan: Tata Tertib + Mulai */}
        <div className="flex w-full items-center gap-3 lg:w-auto">
        <Link
          data-tour="brief-rules"
          to="/tata-tertib"
          state={{ from: `${location.pathname}${location.search}` }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
        >
          <FileText size={14} /> Tata Tertib &amp; Alur
        </Link>

        <div className="flex flex-1 items-center gap-3 lg:flex-none lg:border-l lg:border-line lg:pl-3">
          <button
            type="button"
            data-tour="brief-start"
            disabled={!canStart}
            onClick={() => navigate(targetUrl)}
            className={cn(
              "inline-flex w-full shrink-0 items-center justify-center gap-2.5 rounded-xl px-6 py-2.5 text-sm font-bold shadow-sm transition lg:w-auto",
              canStart
                ? "bg-gold-400 text-navy-900 hover:bg-gold-500"
                : "cursor-not-allowed bg-slate-200 text-slate-500 shadow-none",
            )}
          >
            <Play size={15} className="fill-current" />
            {ctaLabel}
            <ArrowRight size={16} />
          </button>
        </div>
        </div>
        </div>
      </footer>
      {showMicPermission && <MicPermissionModal onClose={() => setShowMicPermission(false)} />}

      {/* Modal Lembar Resep */}
      {zoomRx && (c.prescription || c.chronicRx) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/55 p-4 backdrop-blur-xs"
          onClick={() => setZoomRx(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Lembar Salinan Resep"
            className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy-900">Lembar Salinan Resep Dokter</h3>
              <button
                type="button"
                onClick={() => setZoomRx(false)}
                aria-label="Tutup lembar resep"
                className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
            {c.prescription ? (
              <PrescriptionSheet rx={c.prescription} />
            ) : c.chronicRx ? (
              <ChronicPrescriptionSheet rx={c.chronicRx} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
