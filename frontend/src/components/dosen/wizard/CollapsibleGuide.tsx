import { useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";

interface CollapsibleGuideProps {
  title: string;
  tone?: "sky" | "amber";
  className?: string;
  children: React.ReactNode;
}

export function CollapsibleGuide({
  title,
  tone = "sky",
  className,
  children,
}: CollapsibleGuideProps) {
  const [open, setOpen] = useState(false);
  const isAmber = tone === "amber";

  return (
    <div
      className={cn(
        "mt-2.5 overflow-hidden rounded-xl border text-xs leading-relaxed transition-colors",
        isAmber
          ? "border-amber-200/80 bg-amber-50/70 text-amber-950"
          : "border-sky-200/80 bg-sky-50/70 text-navy-900",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left font-semibold transition-colors",
          isAmber ? "hover:bg-amber-100/60" : "hover:bg-sky-100/60",
        )}
      >
        <span className="flex items-center gap-1.5">
          <Info size={14} className={cn("shrink-0", isAmber ? "text-amber-800" : "text-navy-800")} />
          {title}
        </span>
        <ChevronDown
          size={15}
          className={cn(
            "shrink-0 transition-transform duration-200",
            isAmber ? "text-amber-800" : "text-navy-800",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div
          className={cn(
            "border-t px-3.5 py-3",
            isAmber ? "border-amber-200/70" : "border-sky-200/70",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function GuideExample({
  label = "Contoh pengisian yang tepat:",
  tone = "sky",
  children,
}: {
  label?: string;
  tone?: "sky" | "amber";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "mt-2.5 rounded-lg border p-2.5 text-muted",
        tone === "amber"
          ? "border-amber-200/70 bg-white/85"
          : "border-sky-200/70 bg-white/80",
      )}
    >
      <p className="font-semibold text-ink">{label}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}
