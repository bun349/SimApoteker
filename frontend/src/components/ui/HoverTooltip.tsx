import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface HoverTooltipProps {
  title?: string;
  content: string;
  children: ReactNode;
}

interface TooltipPos {
  left: number;
  top: number;
  placement: "top" | "bottom";
}

const HOVER_OPEN_DELAY_MS = 120;

/**
 * Tooltip hibrida:
 * - Desktop: muncul halus saat hover (dengan jeda anti-kedip 120ms saat kursor sekadar melintas)
 * - Sentuh / Klik: tap atau klik badge untuk membuka/menutup penjelasan, lalu tutup saat klik di luar atau tekan Escape.
 */
export function HoverTooltip({ title, content, children }: HoverTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<TooltipPos | null>(null);
  const tooltipId = useId();

  const open = hovered || pinned;

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = 264;
    const margin = 12;

    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      margin + tooltipWidth / 2,
      Math.min(window.innerWidth - margin - tooltipWidth / 2, centerX),
    );
    const showBelow = rect.top < 110;

    setPos({
      left: clampedLeft,
      top: showBelow ? rect.bottom + 8 : rect.top - 8,
      placement: showBelow ? "bottom" : "top",
    });
  }, []);

  const handleMouseEnter = useCallback(() => {
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      updatePosition();
      setHovered(true);
    }, HOVER_OPEN_DELAY_MS);
  }, [clearHoverTimer, updatePosition]);

  const handleMouseLeave = useCallback(() => {
    clearHoverTimer();
    setHovered(false);
  }, [clearHoverTimer]);

  const handleFocus = useCallback(() => {
    updatePosition();
    setHovered(true);
  }, [updatePosition]);

  const handleBlur = useCallback(() => {
    setHovered(false);
    setPinned(false);
  }, []);

  const handleClick = useCallback(() => {
    clearHoverTimer();
    updatePosition();
    setPinned((prev) => !prev);
  }, [clearHoverTimer, updatePosition]);

  useEffect(() => {
    return () => clearHoverTimer();
  }, [clearHoverTimer]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHovered(false);
        setPinned(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, updatePosition]);

  return (
    <>
      <span
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
          }
        }}
        className="inline-flex cursor-help items-center outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-navy-900/30"
      >
        {children}
      </span>

      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            style={{
              left: pos.left,
              top: pos.top,
              transform:
                pos.placement === "top"
                  ? "translate(-50%, -100%)"
                  : "translate(-50%, 0%)",
            }}
            className="pointer-events-none fixed z-[9999] w-[264px] rounded-xl border border-white/10 bg-navy-900 px-3.5 py-2.5 text-left text-xs leading-relaxed text-white shadow-xl"
          >
            {title && (
              <p className="mb-0.5 text-[11px] font-bold text-gold-400">{title}</p>
            )}
            <p className="text-[11px] font-normal text-slate-100">{content}</p>
          </div>,
          document.body,
        )}
    </>
  );
}
