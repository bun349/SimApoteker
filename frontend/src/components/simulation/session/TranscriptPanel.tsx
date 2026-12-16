import { useEffect, useRef, useState } from "react";
import { MessagesSquare, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Msg {
  id: string;
  from: "pasien" | "anda";
  name: string;
  time: string;
  text: string;
}

interface Props {
  messages: Msg[];
  fontSize: number;
  onFontSize: (delta: number) => void;
  typing?: boolean;
  emptyHint?: string;
}

export function TranscriptPanel({ messages, fontSize, onFontSize, typing = false, emptyHint }: Props) {
  const endRef = useRef<HTMLDivElement>(null);
  const fontMenuRef = useRef<HTMLDivElement>(null);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, typing]);

  useEffect(() => {
    if (!fontMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (fontMenuRef.current && !fontMenuRef.current.contains(e.target as Node)) {
        setFontMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFontMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [fontMenuOpen]);

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <MessagesSquare size={16} className="text-muted" /> Transkrip Percakapan
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-muted">
            {messages.length}
          </span>
        </h2>
        <div ref={fontMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setFontMenuOpen((v) => !v)}
            title="Atur ukuran huruf"
            aria-label="Atur ukuran huruf"
            aria-expanded={fontMenuOpen}
            className={cn(
              "grid h-9 w-9 place-items-center rounded-xl text-sm font-bold tracking-tight transition",
              fontMenuOpen
                ? "bg-slate-100 text-navy-900"
                : "text-muted hover:bg-slate-100 hover:text-ink",
            )}
          >
            Aa
          </button>

          {fontMenuOpen && (
            <div
              role="dialog"
              aria-label="Pengaturan ukuran huruf"
              className="absolute right-0 top-full z-50 mt-2 flex items-center gap-2 rounded-2xl border border-line bg-white p-2 shadow-xl"
            >
              <button
                type="button"
                onClick={() => onFontSize(-1)}
                disabled={fontSize <= 12}
                title="Perkecil ukuran huruf"
                aria-label="Perkecil ukuran huruf"
                className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-white text-ink transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus size={15} />
              </button>

              <button
                type="button"
                onClick={() => onFontSize(14 - fontSize)}
                title="Reset ukuran huruf ke default (14)"
                aria-label={`Ukuran huruf ${fontSize}, klik untuk reset ke 14`}
                className="min-w-8 px-1 text-center text-sm font-semibold tabular-nums text-ink transition hover:text-navy-900"
              >
                {fontSize}
              </button>

              <button
                type="button"
                onClick={() => onFontSize(1)}
                disabled={fontSize >= 20}
                title="Perbesar ukuran huruf"
                aria-label="Perbesar ukuran huruf"
                className="grid h-9 w-9 place-items-center rounded-xl bg-navy-900 text-white transition hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus size={15} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        className="flex-1 space-y-4 overflow-y-auto px-5 py-5"
        style={{ fontSize }}
        aria-live="polite"
      >
        {messages.length === 0 && !typing && (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-line bg-cream/60 px-6 py-8 text-center">
            <MessagesSquare size={26} className="text-navy-800/50" />
            <p className="mt-3 text-sm font-semibold text-navy-900">
              Giliran Anda Membuka Percakapan
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              {emptyHint ||
                "Pasien sedang menunggu di loket. Silakan sapa pasien, verifikasi nama lengkapnya, dan buka sesi konseling."}
            </p>
          </div>
        )}

        {messages.map((m) => {
          const me = m.from === "anda";
          return (
            <div key={m.id} className={cn("flex flex-col", me ? "items-end" : "items-start")}>
              <div
                className={cn(
                  "mb-1 flex items-center gap-2 text-xs text-muted",
                  me && "flex-row-reverse",
                )}
              >
                <span className="font-medium text-ink">{m.name}</span>
                <span className="tabular-nums">{m.time}</span>
              </div>
              <p
                className={cn(
                  "max-w-[85%] whitespace-pre-line rounded-2xl px-4 py-3 leading-relaxed",
                  me
                    ? "bg-navy-900 text-white"
                    : "border border-line bg-slate-50 text-ink",
                )}
              >
                {m.text}
              </p>
            </div>
          );
        })}

        {typing && (
          <p className="flex items-center gap-2.5 pt-1 text-xs text-muted">
            <span className="flex gap-1" aria-hidden>
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
            </span>
            Pasien sedang menanggapi...
          </p>
        )}
        <div ref={endRef} />
      </div>
    </section>
  );
}
