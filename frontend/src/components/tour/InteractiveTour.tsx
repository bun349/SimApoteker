import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { Check, ChevronLeft, ChevronRight, HelpCircle, X } from "lucide-react";
import { resolvePageTour, type TourStep } from "@/data/tourSteps";
import { useUiStore } from "@/store/uiStore";
import { useAuthStore } from "@/store/authStore";
import { cn } from "@/lib/utils";

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

const STORAGE_PREFIX = "vikie_tour_seen_v1::";
const SPOTLIGHT_PAD = 8;
const POPOVER_WIDTH = 340;
const POPOVER_GAP = 14;
const VIEWPORT_MARGIN = 12;

function isElementVisible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (rect.right <= 0 || rect.left >= window.innerWidth) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
    return false;
  }
  return true;
}

function getTargetElement(selector?: string | null): HTMLElement | null {
  if (!selector || typeof document === "undefined") return null;
  const candidates = Array.from(document.querySelectorAll(selector));
  for (const el of candidates) {
    if (el instanceof HTMLElement && isElementVisible(el)) {
      return el;
    }
  }
  return null;
}

function computeAvailableSteps(rawSteps: TourStep[]): TourStep[] {
  const available = rawSteps.filter((step) => {
    if (!step.target || step.onEnter) return true;
    return getTargetElement(step.target) !== null;
  });
  if (available.length > 0) return available;
  // Jika belum ada elemen spesifik yang terpasang, tetap tampilkan ringkasan langkah pertama di tengah
  return rawSteps.length > 0 ? [{ ...rawSteps[0], target: null }] : [];
}

function computePopoverPosition(
  targetRect: RectBox | null,
  popoverHeight: number,
  popoverWidth: number,
): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(popoverWidth, vw - VIEWPORT_MARGIN * 2);
  const height = Math.max(180, popoverHeight);

  if (!targetRect) {
    return {
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - height) / 2)),
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - width) / 2)),
    };
  }

  const paddedTop = targetRect.top - SPOTLIGHT_PAD;
  const paddedLeft = targetRect.left - SPOTLIGHT_PAD;
  const paddedBottom = targetRect.top + targetRect.height + SPOTLIGHT_PAD;
  const paddedRight = targetRect.left + targetRect.width + SPOTLIGHT_PAD;

  const clampLeft = (x: number) =>
    Math.max(VIEWPORT_MARGIN, Math.min(x, vw - width - VIEWPORT_MARGIN));
  const clampTop = (y: number) =>
    Math.max(VIEWPORT_MARGIN, Math.min(y, vh - height - VIEWPORT_MARGIN));

  const spaceBelow = vh - paddedBottom - VIEWPORT_MARGIN;
  const spaceAbove = paddedTop - VIEWPORT_MARGIN;
  const spaceRight = vw - paddedRight - VIEWPORT_MARGIN;
  const spaceLeft = paddedLeft - VIEWPORT_MARGIN;

  // 1. Prioritas di bawah elemen (seperti referensi)
  if (spaceBelow >= height + POPOVER_GAP) {
    return {
      top: paddedBottom + POPOVER_GAP,
      left: clampLeft(paddedLeft),
    };
  }

  // 2. Di atas elemen
  if (spaceAbove >= height + POPOVER_GAP) {
    return {
      top: paddedTop - height - POPOVER_GAP,
      left: clampLeft(paddedLeft),
    };
  }

  // 3. Di kanan elemen
  if (spaceRight >= width + POPOVER_GAP) {
    return {
      top: clampTop(paddedTop),
      left: paddedRight + POPOVER_GAP,
    };
  }

  // 4. Di kiri elemen
  if (spaceLeft >= width + POPOVER_GAP) {
    return {
      top: clampTop(paddedTop),
      left: paddedLeft - width - POPOVER_GAP,
    };
  }

  // 5. Fallback: ruang paling lega (bawah atau atas, di-clamp agar selalu terlihat utuh)
  if (spaceBelow >= spaceAbove) {
    return {
      top: clampTop(paddedBottom + POPOVER_GAP),
      left: clampLeft(paddedLeft),
    };
  }
  return {
    top: clampTop(paddedTop - height - POPOVER_GAP),
    left: clampLeft(paddedLeft),
  };
}

export function InteractiveTour() {
  const { pathname } = useLocation();
  const profile = useAuthStore((s) => s.profile);
  const tourRequestId = useUiStore((s) => s.tourRequestId);
  const theme = useUiStore((s) => s.theme);
  const isDark = theme === "dark";
  const lastHandledTourReqRef = useRef(tourRequestId);
  const role = profile?.peran;
  const userScope = profile?.id || "anon";

  const config = useMemo(() => resolvePageTour(pathname, role), [pathname, role]);

  const [isOpen, setIsOpen] = useState(false);
  const [activeSteps, setActiveSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [popoverSize, setPopoverSize] = useState({ width: POPOVER_WIDTH, height: 220 });
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const storageKey = `${STORAGE_PREFIX}${userScope}::${config.key}`;

  const markTourSeen = useCallback(() => {
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [storageKey]);

  const closeTour = useCallback(() => {
    setIsOpen(false);
    setTargetRect(null);
    markTourSeen();
    config.onExit?.();
  }, [markTourSeen, config]);

  const startTour = useCallback(() => {
    const freshConfig = resolvePageTour(pathname, role);
    const resolved = computeAvailableSteps(freshConfig.steps);
    if (resolved.length === 0) return;
    setActiveSteps(resolved);
    setStepIndex(0);
    setIsOpen(true);
  }, [pathname, role]);

  // Tutup panduan saat pengguna berpindah halaman
  useEffect(() => {
    setIsOpen(false);
    setTargetRect(null);
  }, [pathname]);

  // Mulai panduan saat dipicu dari tombol "Panduan Fitur" di sidebar
  useEffect(() => {
    if (tourRequestId > lastHandledTourReqRef.current) {
      lastHandledTourReqRef.current = tourRequestId;
      startTour();
    }
  }, [tourRequestId, startTour]);

  // Auto-mulai sekali saja pada kunjungan pertama ke halaman beranda (autoStart = true)
  useEffect(() => {
    if (!config.autoStart) return;
    let alreadySeen = false;
    try {
      alreadySeen = window.localStorage.getItem(storageKey) === "1";
    } catch {
      alreadySeen = true;
    }
    if (alreadySeen) return;

    let attempts = 0;
    let timer: number | null = null;
    const tryStart = () => {
      attempts += 1;
      const resolved = computeAvailableSteps(config.steps);
      const hasMainContentStep = resolved.some((s) => !s.id.startsWith("topbar-") && !s.id.startsWith("nav-"));
      if (hasMainContentStep || (resolved.length > 0 && attempts >= 8)) {
        setActiveSteps(resolved);
        setStepIndex(0);
        setIsOpen(true);
        return;
      }
      if (attempts < 8) {
        timer = window.setTimeout(tryStart, 500);
      }
    };

    timer = window.setTimeout(tryStart, 650);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [config.autoStart, config.steps, storageKey]);

  const currentStep = activeSteps[stepIndex] ?? null;

  // Scroll target ke viewport & ukur posisi spotlight
  const updateTargetMeasurement = useCallback(() => {
    if (!isOpen || !currentStep) {
      setTargetRect(null);
      return;
    }
    const el = getTargetElement(currentStep.target);
    if (!el) {
      setTargetRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setTargetRect({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    });
  }, [isOpen, currentStep]);

  useEffect(() => {
    if (!isOpen || !currentStep) return;

    currentStep.onEnter?.();

    const scrollAndMeasure = () => {
      const el = getTargetElement(currentStep.target);
      if (el) {
        const rect = el.getBoundingClientRect();
        const outOfView =
          rect.top < 76 || rect.bottom > window.innerHeight - 60 || rect.left < 0 || rect.right > window.innerWidth;
        if (outOfView) {
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        }
      }
      updateTargetMeasurement();
    };

    const enterTimer = window.setTimeout(() => {
      window.requestAnimationFrame(scrollAndMeasure);
    }, currentStep.onEnter ? 80 : 0);
    const settleTimer = window.setTimeout(updateTargetMeasurement, 360);

    window.addEventListener("resize", updateTargetMeasurement);
    window.addEventListener("scroll", updateTargetMeasurement, true);

    return () => {
      window.clearTimeout(enterTimer);
      window.clearTimeout(settleTimer);
      window.removeEventListener("resize", updateTargetMeasurement);
      window.removeEventListener("scroll", updateTargetMeasurement, true);
    };
  }, [isOpen, currentStep, updateTargetMeasurement]);

  // Ukur tinggi popover untuk kalkulasi penempatan bebas terpotong
  useLayoutEffect(() => {
    if (!isOpen || !popoverRef.current) return;
    const rect = popoverRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setPopoverSize((prev) =>
        Math.abs(prev.height - rect.height) > 2 || Math.abs(prev.width - rect.width) > 2
          ? { width: rect.width, height: rect.height }
          : prev,
      );
    }
  }, [isOpen, stepIndex, currentStep]);

  const handleNext = useCallback(() => {
    if (stepIndex + 1 >= activeSteps.length) {
      closeTour();
      return;
    }
    setStepIndex((i) => Math.min(activeSteps.length - 1, i + 1));
  }, [stepIndex, activeSteps.length, closeTour]);

  const handlePrev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  // Navigasi keyboard: Esc untuk keluar, panah kiri/kanan untuk pindah langkah
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeTour();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, closeTour, handleNext, handlePrev]);

  const isSessionRoute = /^\/simulasi\/[^/]+\/sesi$/.test(pathname);

  const popoverPos = isOpen
    ? computePopoverPosition(targetRect, popoverSize.height, popoverSize.width)
    : { top: 0, left: 0 };

  const cutout = targetRect
    ? {
        x: Math.max(4, targetRect.left - SPOTLIGHT_PAD),
        y: Math.max(4, targetRect.top - SPOTLIGHT_PAD),
        width: targetRect.width + SPOTLIGHT_PAD * 2,
        height: targetRect.height + SPOTLIGHT_PAD * 2,
      }
    : null;

  const isLastStep = stepIndex >= activeSteps.length - 1;

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      {/* Tombol mengambang Panduan Fitur (kecuali Ruang Simulasi yang punya tombol sendiri di pojok kanan) */}
      {!isOpen && !isSessionRoute && (
        <button
          data-tour-fab="true"
          type="button"
          onClick={startTour}
          aria-label="Buka panduan fitur halaman ini"
          title="Buka panduan interaktif halaman ini"
          className={cn(
            "fixed bottom-5 right-5 z-[900] inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 print:hidden",
            isDark
              ? "border-white/15 bg-[#0B172A]/95 text-white hover:border-gold-400/50 hover:bg-[#0F203A]"
              : "border-slate-200 bg-white/95 text-navy-900 hover:border-navy-900/30 hover:bg-slate-50",
          )}
        >
          <HelpCircle
            size={15}
            className={cn("shrink-0", isDark ? "text-gold-400" : "text-navy-900")}
          />
          <span>Panduan Fitur</span>
        </button>
      )}

      {/* Overlay Spotlight + Kartu Popover Panduan */}
      {isOpen && currentStep && (
        <div
          className="fixed inset-0 z-[1000] print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={`${config.badge} - ${currentStep.title}`}
        >
          {/* Lapisan gelap dengan lubang spotlight SVG */}
          <svg
            className="fixed inset-0 h-full w-full"
            onClick={closeTour}
            aria-hidden="true"
          >
            <defs>
              <mask id="vikie-tour-spotlight-mask">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                {cutout && (
                  <rect
                    x={cutout.x}
                    y={cutout.y}
                    width={cutout.width}
                    height={cutout.height}
                    rx={12}
                    ry={12}
                    fill="black"
                  />
                )}
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(7, 15, 30, 0.72)"
              mask="url(#vikie-tour-spotlight-mask)"
            />
          </svg>

          {/* Bingkai sorotan elemen target (glow + garis putus-putus halus) */}
          {cutout && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed rounded-xl border-2 border-dashed border-gold-400 shadow-[0_0_0_3px_rgba(244,180,26,0.22),0_0_24px_rgba(244,180,26,0.4)] transition-all duration-300 ease-out"
              style={{
                top: cutout.y,
                left: cutout.x,
                width: cutout.width,
                height: cutout.height,
              }}
            />
          )}

          {/* Kartu Popover Panduan */}
          <div
            ref={popoverRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              top: popoverPos.top,
              left: popoverPos.left,
              width: `min(${POPOVER_WIDTH}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`,
            }}
            className={cn(
              "fixed z-[1001] rounded-2xl border p-5 transition-all duration-300 ease-out",
              isDark
                ? "border-white/15 bg-[#0B172A] text-white shadow-[0_24px_60px_rgba(0,0,0,0.55)]"
                : "border-slate-200/90 bg-white text-navy-900 shadow-[0_24px_60px_rgba(15,23,42,0.22)]",
            )}
          >
            {/* Header: Badge + Counter + Tombol Exit */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-bold",
                    isDark
                      ? "border-gold-400/30 bg-gold-400/15 text-gold-400"
                      : "border-navy-900/15 bg-navy-900/5 text-navy-900",
                  )}
                >
                  {config.badge}
                </span>
                <span
                  className={cn(
                    "text-xs font-medium tabular-nums",
                    isDark ? "text-slate-400" : "text-slate-500",
                  )}
                >
                  {stepIndex + 1} / {activeSteps.length}
                </span>
              </div>

              <button
                type="button"
                onClick={closeTour}
                aria-label="Keluar dari panduan"
                title="Keluar dari panduan (Esc)"
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded-lg transition",
                  isDark
                    ? "text-slate-400 hover:bg-white/10 hover:text-white"
                    : "text-slate-400 hover:bg-slate-100 hover:text-navy-900",
                )}
              >
                <X size={16} />
              </button>
            </div>

            {/* Konten langkah */}
            <h3
              className={cn(
                "mt-3 text-[15px] font-bold leading-snug",
                isDark ? "text-white" : "text-navy-900",
              )}
            >
              {currentStep.title}
            </h3>
            <p
              className={cn(
                "mt-1.5 text-xs leading-relaxed",
                isDark ? "text-slate-300" : "text-slate-600",
              )}
            >
              {currentStep.description}
            </p>

            {/* Bar indikator titik progres + Lewati */}
            <div className="mt-4 flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {activeSteps.map((step, idx) => (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setStepIndex(idx)}
                    aria-label={`Langkah ${idx + 1}: ${step.title}`}
                    className={cn(
                      "h-1.5 rounded-full transition-all",
                      idx === stepIndex
                        ? isDark
                          ? "w-5 bg-gold-400"
                          : "w-5 bg-navy-900"
                        : isDark
                          ? "w-1.5 bg-slate-600 hover:bg-slate-400"
                          : "w-1.5 bg-slate-300 hover:bg-slate-400",
                    )}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={closeTour}
                className={cn(
                  "shrink-0 text-xs font-medium transition",
                  isDark
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-500 hover:text-navy-900",
                )}
              >
                Lewati
              </button>
            </div>

            {/* Tombol navigasi Sebelumnya & Lanjut / Selesai */}
            <div
              className={cn(
                "mt-4 flex items-center justify-between gap-2 border-t pt-3.5",
                isDark ? "border-white/10" : "border-slate-200",
              )}
            >
              {stepIndex > 0 ? (
                <button
                  type="button"
                  onClick={handlePrev}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold transition",
                    isDark
                      ? "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 hover:text-white"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-navy-900",
                  )}
                >
                  <ChevronLeft size={14} /> Sebelumnya
                </button>
              ) : (
                <span />
              )}

              <button
                type="button"
                onClick={handleNext}
                className={cn(
                  "inline-flex items-center gap-1 rounded-xl px-4 py-2 text-xs font-bold shadow-sm transition",
                  isDark
                    ? "bg-gold-400 text-navy-900 hover:brightness-95"
                    : "bg-navy-900 text-white hover:bg-navy-800",
                )}
              >
                {isLastStep ? (
                  <>
                    Selesai <Check size={14} />
                  </>
                ) : (
                  <>
                    Lanjut <ChevronRight size={14} />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
