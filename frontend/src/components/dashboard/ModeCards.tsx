import { ArrowRight, BookOpen, Calendar, CheckCircle2, ClipboardCheck } from "lucide-react";
import type { CaseMode, Student } from "@/types/simulation";
import { cn, formatDeadline } from "@/lib/utils";

interface ModeCardsProps {
  student: Student;
  selectedMode: CaseMode;
  onSelectMode: (mode: CaseMode) => void;
}

export function ModeCards({ student, selectedMode, onSelectMode }: ModeCardsProps) {
  const isMandiriActive = selectedMode === "mandiri";
  const isPraktikumActive = selectedMode === "praktikum";
  const nearestDeadlineLabel = student.nearestDeadline
    ? `Tenggat: ${formatDeadline(student.nearestDeadline).split(",")[0]}`
    : "Belum ada tenggat";

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-navy-900">Pilih Mode Latihan</h2>
        <p className="mt-1 text-xs text-muted">
          Memilih mode akan mengubah daftar kasus yang ditampilkan di bawah.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Kartu Latihan Mandiri */}
        <div
          onClick={() => onSelectMode("mandiri")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelectMode("mandiri");
            }
          }}
          className={cn(
            "group flex cursor-pointer flex-col rounded-2xl border p-5 text-left transition-all duration-200",
            isMandiriActive
              ? "border-2 border-gold-400 bg-navy-900 text-white shadow-md"
              : "border-line bg-white text-ink shadow-sm hover:border-slate-300 hover:shadow",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <BookOpen
              size={20}
              className={cn(
                "transition-transform duration-200 group-hover:scale-105",
                isMandiriActive ? "text-gold-400" : "text-olive-700",
              )}
            />
            <span
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold",
                isMandiriActive
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-200/80 text-ink",
              )}
            >
              {isMandiriActive ? "Aktif" : "Pilih mode"}
            </span>
          </div>

          <h3
            className={cn(
              "mt-3.5 text-base font-bold",
              isMandiriActive ? "text-white" : "text-ink",
            )}
          >
            Latihan Mandiri
          </h3>
          <p
            className={cn(
              "mt-1 text-sm leading-relaxed",
              isMandiriActive ? "text-slate-300" : "text-muted",
            )}
          >
            Berlatih bebas tanpa memengaruhi nilai resmi.
          </p>

          <div
            className={cn(
              "mt-5 border-t pt-4",
              isMandiriActive ? "border-white/15" : "border-line",
            )}
          >
            <p
              className={cn(
                "text-sm font-bold",
                isMandiriActive ? "text-white" : "text-ink",
              )}
            >
              {student.selfBankCount} kasus tersedia
            </p>

            <div className="mt-2.5 flex items-center gap-1.5 text-xs">
              {isMandiriActive ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-gold-400">
                  <CheckCircle2 size={14} /> Mode dipilih
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-muted transition group-hover:text-navy-900">
                  <ArrowRight
                    size={13}
                    className="transition-transform duration-200 group-hover:translate-x-0.5"
                  />
                  Lihat latihan mandiri
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Kartu Praktikum Terjadwal */}
        <div
          onClick={() => onSelectMode("praktikum")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelectMode("praktikum");
            }
          }}
          className={cn(
            "group flex cursor-pointer flex-col rounded-2xl border p-5 text-left transition-all duration-200",
            isPraktikumActive
              ? "border-2 border-gold-400 bg-navy-900 text-white shadow-md"
              : "border-line bg-white text-ink shadow-sm hover:border-slate-300 hover:shadow",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <ClipboardCheck
              size={20}
              className={cn(
                "transition-transform duration-200 group-hover:scale-105",
                isPraktikumActive ? "text-gold-400" : "text-olive-700",
              )}
            />
            <span
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold",
                isPraktikumActive
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-200/80 text-ink",
              )}
            >
              {isPraktikumActive ? "Aktif" : "Pilih mode"}
            </span>
          </div>

          <h3
            className={cn(
              "mt-3.5 text-base font-bold",
              isPraktikumActive ? "text-white" : "text-ink",
            )}
          >
            Praktikum Terjadwal
          </h3>
          <p
            className={cn(
              "mt-1 text-sm leading-relaxed",
              isPraktikumActive ? "text-slate-300" : "text-muted",
            )}
          >
            Mengerjakan tugas resmi yang dinilai dan ditinjau dosen.
          </p>

          <div
            className={cn(
              "mt-5 border-t pt-4",
              isPraktikumActive ? "border-white/15" : "border-line",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p
                className={cn(
                  "text-sm font-bold",
                  isPraktikumActive ? "text-white" : "text-ink",
                )}
              >
                {student.mandatoryTasks} tugas aktif
              </p>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                  isPraktikumActive
                    ? "bg-white/10 text-slate-200"
                    : "bg-white text-muted border border-line",
                )}
              >
                <Calendar size={12} />
                {nearestDeadlineLabel}
              </span>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5 text-xs">
              {isPraktikumActive ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-gold-400">
                  <CheckCircle2 size={14} /> Mode dipilih
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-muted transition group-hover:text-navy-900">
                  <ArrowRight
                    size={13}
                    className="transition-transform duration-200 group-hover:translate-x-0.5"
                  />
                  Lihat tugas praktikum
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
