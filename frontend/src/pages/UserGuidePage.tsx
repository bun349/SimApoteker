import { useEffect, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowLeft, ArrowRight, Info } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { homeFor, roleLabel } from "@/lib/roles";
import {
  GENERAL_GUIDE_SECTION,
  ROLE_GUIDE_SECTIONS,
  type GuideCard,
} from "@/data/userGuideContent";
import { GuideIllustration } from "@/components/guide/GuideIllustrations";
import { cn } from "@/lib/utils";

type GuideTab = "umum" | "peran";

function GuideFigure({ card }: { card: GuideCard }) {
  return (
    <figure className="flex flex-col">
      <div className="overflow-hidden rounded-xl border border-line bg-cream/85">
        {/* Window top bar (menyerupai mockup referensi) */}
        <div className="flex items-center gap-2 border-b border-line/80 bg-slate-100/80 px-3.5 py-2">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          </div>
          <span className="truncate text-[11px] font-medium text-muted">
            {card.figureWindowTitle}
          </span>
        </div>

        {/* Jika imageSrc diisi (SS asli), tampilkan gambar; jika tidak, tampilkan ilustrasi mini-UI VIKIE */}
        {card.imageSrc ? (
          <img
            src={card.imageSrc}
            alt={card.figureCaption}
            className="h-auto w-full object-cover"
          />
        ) : (
          <div className="min-h-[210px] content-center">
            <GuideIllustration cardId={card.id} />
          </div>
        )}
      </div>

      <figcaption className="mt-2.5 text-xs text-muted">{card.figureCaption}</figcaption>
    </figure>
  );
}

export default function UserGuidePage() {
  const profile = useAuthStore((s) => s.profile);
  const role = profile?.peran ?? "mahasiswa";
  const roleSection = ROLE_GUIDE_SECTIONS[role];
  const homePath = homeFor(role);

  const [activeTab, setActiveTab] = useState<GuideTab>("umum");
  const currentSection = activeTab === "umum" ? GENERAL_GUIDE_SECTION : roleSection;
  const cards = currentSection.cards;

  const [activeId, setActiveId] = useState<string>(cards[0]?.id ?? "");

  // Saat tab atau peran berubah, pilih topik pertama dari tab tersebut
  useEffect(() => {
    if (!cards.some((c) => c.id === activeId)) {
      setActiveId(cards[0]?.id ?? "");
    }
  }, [cards, activeId]);

  const activeIndex = Math.max(
    0,
    cards.findIndex((c) => c.id === activeId),
  );
  const activeCard = cards[activeIndex] ?? cards[0];
  const prevCard = activeIndex > 0 ? cards[activeIndex - 1] : null;
  const nextCard = activeIndex < cards.length - 1 ? cards[activeIndex + 1] : null;

  if (!activeCard) return null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-14">
      {/* Header Pusat Bantuan */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-olive-600">
            Pusat Bantuan · {roleLabel[role]}
          </p>
          <h1 className="mt-1.5 text-2xl font-bold text-navy-900 sm:text-3xl">
            Panduan Pengguna VIKIE
          </h1>
          <p className="mt-1 text-sm text-muted">
            Virtual Patient KIE Simulator. Pilih bagian panduan, lalu pilih satu fitur untuk
            melihat langkah bergambarnya.
          </p>
        </div>

        <Link
          to={homePath}
          className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
        >
          <ArrowLeft size={14} /> Kembali ke Dashboard
        </Link>
      </header>

      {/* Bar Tab (Hanya 2 Tab: Umum & Peran Aktif) + Legenda Angka Kuning */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-line bg-white p-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab("umum");
              setActiveId(GENERAL_GUIDE_SECTION.cards[0]?.id ?? "");
            }}
            className={cn(
              "rounded-lg px-4 py-2 text-xs font-semibold transition",
              activeTab === "umum"
                ? "bg-navy-900 text-white"
                : "text-muted hover:text-ink",
            )}
          >
            Umum
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("peran");
              setActiveId(roleSection.cards[0]?.id ?? "");
            }}
            className={cn(
              "rounded-lg px-4 py-2 text-xs font-semibold transition",
              activeTab === "peran"
                ? "bg-navy-900 text-white"
                : "text-muted hover:text-ink",
            )}
          >
            {roleLabel[role]}
          </button>
        </div>

        <div className="inline-flex items-center gap-2 text-xs text-muted">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-gold-400 text-[11px] font-bold text-navy-900">
            1
          </span>
          <span>Angka kuning di gambar = nomor langkah di sebelahnya</span>
        </div>
      </div>

      {/* Layout Master-Detail: Daftar Topik Kiri + 1 Kartu Aktif di Kanan */}
      <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start">
        <aside className="lg:sticky lg:top-6">
          <h2 className="text-sm font-bold text-navy-900">{currentSection.heading}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">{currentSection.subtitle}</p>

          <nav className="mt-4 space-y-1">
            {cards.map((card) => {
              const isSelected = card.id === activeCard.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setActiveId(card.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs transition",
                    isSelected
                      ? "bg-sky-100/80 font-semibold text-navy-900"
                      : "font-medium text-muted hover:bg-white hover:text-ink",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold tabular-nums transition",
                      isSelected
                        ? "bg-navy-900 text-white"
                        : "bg-slate-200/80 text-slate-600",
                    )}
                  >
                    {card.number}
                  </span>
                  <span className="leading-snug">{card.title}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Panel Kanan: 1 Kartu Topik Aktif + Navigasi Sebelumnya / Selanjutnya */}
        <div className="space-y-4">
          <article className="rounded-2xl border border-line bg-white p-5 sm:p-7">
            <div className="flex items-center gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sky-100 text-xs font-bold tabular-nums text-navy-900">
                {activeCard.number}
              </span>
              <h3 className="text-base font-bold text-navy-900 sm:text-lg">
                {activeCard.title}
              </h3>
            </div>

            <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1.1fr] xl:items-start">
              <div className="space-y-4">
                <ol className="space-y-3.5">
                  {activeCard.steps.map((step, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-3 text-sm leading-relaxed text-ink"
                    >
                      <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-navy-900 text-[11px] font-bold tabular-nums text-white">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p>{step.text}</p>
                        {step.subItems && step.subItems.length > 0 && (
                          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-ink/90">
                            {step.subItems.map((sub, sIdx) => (
                              <li key={sIdx}>{sub}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>

                {activeCard.note && (
                  <div
                    className={cn(
                      "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed",
                      activeCard.note.tone === "warning"
                        ? "border-gold-400/60 bg-gold-100/50 text-amber-950"
                        : "border-navy-900/15 bg-sky-50/70 text-navy-900",
                    )}
                  >
                    {activeCard.note.tone === "warning" ? (
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-800" />
                    ) : (
                      <Info size={15} className="mt-0.5 shrink-0 text-navy-900" />
                    )}
                    <div>
                      <p className="font-bold">{activeCard.note.label}</p>
                      <p className="mt-0.5">{activeCard.note.text}</p>
                    </div>
                  </div>
                )}
              </div>

              <GuideFigure card={activeCard} />
            </div>
          </article>

          {/* Navigasi Sebelumnya / Selanjutnya (atau lanjut ke tab Peran) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {prevCard ? (
              <button
                type="button"
                onClick={() => setActiveId(prevCard.id)}
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
              >
                <ArrowLeft size={14} /> {prevCard.title}
              </button>
            ) : (
              <span />
            )}

            {nextCard ? (
              <button
                type="button"
                onClick={() => setActiveId(nextCard.id)}
                className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
              >
                {nextCard.title} <ArrowRight size={14} className="text-gold-400" />
              </button>
            ) : activeTab === "umum" ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("peran");
                  setActiveId(roleSection.cards[0]?.id ?? "");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
              >
                Lanjut ke {roleSection.heading} <ArrowRight size={14} className="text-gold-400" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
