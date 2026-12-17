import { useEffect, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface AutoResizeTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Jika true, menekan Enter tidak menambah baris baru (cocok untuk field satu-poin yang tetap wrap). */
  preventNewline?: boolean;
}

/**
 * Textarea yang otomatis menyesuaikan tingginya mengikuti isi teks
 * sehingga teks panjang tidak pernah terpotong secara horizontal.
 */
export function AutoResizeTextarea({
  value,
  className,
  rows = 1,
  preventNewline = false,
  onKeyDown,
  ...props
}: AutoResizeTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  useIsomorphicLayoutEffect(() => {
    resize();
  }, [value]);

  useEffect(() => {
    const handleResize = () => resize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  return (
    <textarea
      ref={ref}
      rows={rows}
      value={value}
      onKeyDown={(e) => {
        if (preventNewline && e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
        }
        onKeyDown?.(e);
      }}
      className={cn("resize-none overflow-hidden leading-relaxed", className)}
      {...props}
    />
  );
}
