import { ClipboardList, FileText, Quote, User, UserRound } from "lucide-react";
import type { CaseDetail } from "@/types/simulation";
import { MicCheckCard } from "./MicCheckCard";
import { MandiriTimerOptionsCard } from "./MandiriTimerOptionsCard";
import { TechChecklist } from "./TechChecklist";
import { ChronicPrescriptionSheet } from "./ChronicPrescriptionSheet";
import { BriefFooter, BriefTopBar, ProtocolCard, PushToTalkCard, StartButton } from "./BriefParts";
import type { SessionKind } from "./SwamedikasiBrief";
import { parseFokusKiePoints } from "@/lib/wizard";

export function ResepKronisBrief({ c, mode }: { c: CaseDetail; mode: SessionKind }) {
  const rx = c.chronicRx;
  const hasVisitInfo = Boolean(c.visitStatus || c.clinicUnit);
  const instructionPoints = parseFokusKiePoints(c.instruction);

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-6">
      <BriefTopBar mode={mode} />

      {/* Kartu judul, membentang penuh */}
      <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        <div className="h-1 bg-linear-to-r from-lime-700 to-gold-400" />
        <div className="p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-navy-900 px-3 py-1 text-[11px] font-bold tracking-wide text-white">
              RESEP
            </span>
          </div>
          {c.caseLabel && (
            <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{c.caseLabel}</p>
          )}
          <h1 className="mt-1 font-serif text-3xl font-bold leading-tight">{c.title}</h1>

          {instructionPoints.length > 0 && (
            <div
              data-tour="brief-instruction"
              className="mt-5 border-t border-line pt-4 text-sm leading-relaxed"
            >
              <p className="flex items-center gap-2 font-semibold text-navy-900">
                <ClipboardList size={16} className="shrink-0 text-navy-900" /> Instruksi Tugas:
              </p>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-ink/90">
                {instructionPoints.map((poin, idx) => (
                  <li key={idx}>{poin}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* ===== Kolom kiri ===== */}
        <div className="min-w-0 space-y-6">
          {/* Identitas pasien */}
          <section data-tour="brief-patient" className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
                <UserRound size={18} className="text-lime-700" /> Identitas Pasien &amp; Keluhan Terbuka
              </h2>
            </div>

            <div className="mt-4 grid gap-5 rounded-xl bg-cream p-5 sm:grid-cols-[160px_minmax(0,1fr)]">
              <div>
                <div className="relative h-44 w-40 overflow-hidden rounded-xl bg-sky-50">
                  {c.photoUrl ? (
                    <img src={c.photoUrl} alt={c.shortName} className="h-full w-full object-cover" />
                  ) : (
                    <div className="grid h-full place-items-center text-navy-900">
                      <User size={40} />
                    </div>
                  )}
                  <span className="absolute bottom-2 right-2 rounded bg-navy-900/80 px-1.5 py-0.5 font-serif text-[10px] text-white">
                    {c.avatarCode}
                  </span>
                </div>
                <p className="mt-2 text-sm font-semibold">{c.shortName}</p>
                <p className="text-xs text-muted">{c.patientSummary ?? c.ageLabel}</p>
              </div>

              <div className="min-w-0 space-y-3">
                {hasVisitInfo && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {c.visitStatus && (
                      <div className="rounded-lg bg-white p-3">
                        <p className="text-[11px] text-muted">Status Kunjungan</p>
                        <p className="mt-0.5 truncate text-sm font-semibold">{c.visitStatus}</p>
                      </div>
                    )}
                    {c.clinicUnit && (
                      <div className="rounded-lg bg-white p-3">
                        <p className="text-[11px] text-muted">Poli / DPJP</p>
                        <p className="mt-0.5 truncate text-sm font-semibold" title={c.clinicUnit}>
                          {c.clinicUnit}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <div className="rounded-lg bg-white p-4">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-navy-900">
                    <Quote size={13} /> Kalimat Pembuka Pasien:
                  </p>
                  <p className="mt-2 font-serif text-lg italic leading-relaxed text-ink/80">
                    “{c.openingLine}”
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Lembar resep */}
          {rx && (
            <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
                  <FileText size={18} className="text-navy-900" /> Lembar Salinan Resep Dokter Pasien Kronis
                </h2>
              </div>
              <div className="mt-4">
                <ChronicPrescriptionSheet rx={rx} />
              </div>
            </section>
          )}
        </div>

        {/* ===== Kolom kanan ===== */}
        <aside className="min-w-0 space-y-4">
          <div data-tour="brief-mic">
            <MicCheckCard compact />
          </div>
          {mode === "mandiri" ? (
            <MandiriTimerOptionsCard skenarioId={c.id} locked={Boolean(c.hasActiveSession)} />
          ) : (
            <div className="rounded-2xl border border-line bg-white p-4 text-xs shadow-sm">
              <p className="font-bold text-navy-900">Ketentuan Waktu Praktikum</p>
              <p className="mt-1 text-muted">
                Batas simulasi <b>{c.maksDurasiSimulasiMenit ?? 10} menit</b>
                {(c.penaltiOvertimeSimulasi ?? 3) > 0
                  ? ` (−${c.penaltiOvertimeSimulasi ?? 3} poin jika lewat)`
                  : ""}
                {" · "}Dokumentasi <b>{c.maksDurasiDokumentasiMenit ?? 3} menit</b>
                {(c.penaltiOvertimeDokumentasi ?? 3) > 0
                  ? ` (−${c.penaltiOvertimeDokumentasi ?? 3} poin jika lewat)`
                  : ""}
                .
              </p>
              {!c.hasActiveSession && c.deadline && new Date(c.deadline).getTime() < Date.now() && c.izinkanTerlambat && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 font-medium text-amber-900">
                  Tenggat telah lewat — pengerjaan terlambat diizinkan
                  {(c.penaltiTerlambat ?? 5) > 0
                    ? ` (pengurangan −${c.penaltiTerlambat ?? 5} poin).`
                    : "."}
                </p>
              )}
            </div>
          )}
          <TechChecklist />
          <ProtocolCard />
          <PushToTalkCard />
          <StartButton caseId={c.id} mode={mode} hasActiveSession={c.hasActiveSession} />
        </aside>
      </div>

      <BriefFooter />
    </div>
  );
}