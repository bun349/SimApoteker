import { useState } from "react";
import {
  Calculator, CalendarClock, CheckCircle2, ChevronDown, Loader2, Lock, MessageSquare, ShieldAlert, ShieldCheck,
  SlidersHorizontal, TriangleAlert, Users,
} from "lucide-react";
import type { KelasDropdown } from "@/api/penugasan";
import { BOBOT, isBlank as rubrikBlank, type RubrikRow } from "@/lib/rubrik";
import { isBlank as penaltiBlank, type PenaltiRow } from "@/lib/penalti";
import { MAX_KOM, MIN_KOM, PRESETS, klinisOf, type Step8Form } from "@/lib/finalisasi";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { formatShortDate } from "@/lib/utils";
import { cn, parseWibDatetimeLocal } from "@/lib/utils";

const bobotBadge: Record<number, string> = {
  1: "bg-sky-100 text-navy-800",
  2: "bg-gold-100 text-amber-800",
  3: "bg-red-100 text-red-700",
};

const KOMUNIKASI_OTOMATIS = [
  "Tool A — Membangun Koneksi (sapaan, identitas, dan rapport awal)",
  "Tool B — Perspektif Pasien (menggali pemahaman & latar belakang tanpa menghakimi)",
  "Tool C — Respons Empatik (mengakui dan memvalidasi emosi pasien)",
  "Tool D — Edukasi Kolaboratif (penjelasan bertahap dan pengecekan pemahaman / teach-back)",
  "Tool E — Struktur & Bahasa Awam (pertanyaan terarah dan penggunaan istilah yang mudah dipahami)",
];

function ClearableIntInput({
  value,
  min,
  max,
  fallback,
  onCommit,
  className,
}: {
  value: number;
  min: number;
  max: number;
  fallback: number;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const display = raw !== null ? raw : String(value);

  return (
    <input
      type="text"
      inputMode="numeric"
      value={display}
      onFocus={() => setRaw(String(value))}
      onChange={(e) => {
        const cleaned = e.target.value.replace(/[^\d]/g, "").slice(0, 3);
        setRaw(cleaned);
        if (cleaned !== "") {
          const parsed = Number(cleaned);
          if (Number.isFinite(parsed)) {
            onCommit(Math.max(min, Math.min(max, Math.round(parsed))));
          }
        }
      }}
      onBlur={() => {
        const parsed = raw !== null && raw.trim() !== "" ? Number(raw.trim()) : fallback;
        const clamped = Number.isFinite(parsed)
          ? Math.max(min, Math.min(max, Math.round(parsed)))
          : fallback;
        onCommit(clamped);
        setRaw(null);
      }}
      className={className}
    />
  );
}

function Card({ icon, title, right, children }: {
  icon: React.ReactNode; title: string; right?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h2 className="flex items-center gap-3 font-serif text-lg font-bold">{icon}{title}</h2>
        {right}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

interface Props {
  form: Step8Form;
  onChange: (fn: (f: Step8Form) => Step8Form) => void;
  rubrik: RubrikRow[];
  penalti: PenaltiRow[];
  excluded: string[];       // isi "Butir Rubrik Tidak Berlaku" dari Langkah 3
  versiTarget: string;
  author: string;
  incomplete: string[];     // langkah 1-7 yang belum lengkap
  canFinalize: boolean;
  saving: boolean;
  onFinalize: () => void;
  versiLama: string[];            // contoh ["1.0"]; kosong = bukan revisi
  arsipLama: boolean;
  onArsipLama: (v: boolean) => void;
  kelasList: KelasDropdown[];
  kelasLoading: boolean;
}

export function StepFinal(p: Props) {
  const { form } = p;
  const [open, setOpen] = useState(false);
  const klinis = klinisOf(form.kom);

  const rubrik = p.rubrik.filter((r) => !rubrikBlank(r));
  const penalti = p.penalti.filter((r) => !penaltiBlank(r));
  const excludedIds = new Set(p.excluded.flatMap((s) => s.match(/K-\d{2}/g) ?? []));

  const isPraktikum = form.modes.includes("praktikum");
  const assignment = form.praktikumAssignment;
  const willAssignNow =
    isPraktikum &&
    assignment.jadwalkanSekarang &&
    p.kelasList.length > 0 &&
    assignment.kelasIds.length > 0 &&
    assignment.deadline.trim().length > 0;

  const togglePraktikum = () =>
    p.onChange((f) => ({
      ...f,
      modes: f.modes.includes("praktikum") ? ["mandiri"] : ["mandiri", "praktikum"],
    }));

  const toggleKelas = (kelasId: string) =>
    p.onChange((f) => {
      const exists = f.praktikumAssignment.kelasIds.includes(kelasId);
      return {
        ...f,
        praktikumAssignment: {
          ...f.praktikumAssignment,
          kelasIds: exists
            ? f.praktikumAssignment.kelasIds.filter((id) => id !== kelasId)
            : [...f.praktikumAssignment.kelasIds, kelasId],
        },
      };
    });

  const toggleAllKelas = () =>
    p.onChange((f) => {
      const allIds = p.kelasList.map((k) => k.id);
      const allSelected = allIds.length > 0 && allIds.every((id) => f.praktikumAssignment.kelasIds.includes(id));
      return {
        ...f,
        praktikumAssignment: {
          ...f.praktikumAssignment,
          kelasIds: allSelected ? [] : allIds,
        },
      };
    });

  const sample = { kom: 75, klinis: 85 };
  const finalScore = (sample.kom * form.kom) / 100 + (sample.klinis * klinis) / 100;

  return (
    <div className="space-y-5">
      {/* 1. Komposisi nilai */}
      <Card
        icon={<SlidersHorizontal size={18} />}
        title="Komposisi Nilai Gabungan Praktikum"
        right={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-[11px] font-semibold text-navy-800">
            <Lock size={11} /> Total: 100% Terkunci
          </span>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-gold-400/40 bg-gold-100 p-5">
            <p className="flex items-center justify-between text-sm font-semibold">
              Skor Komunikasi PaCT <MessageSquare size={16} className="text-amber-700" />
            </p>
            <p className="mt-2 font-serif text-4xl font-bold text-amber-800">
              {form.kom}<span className="text-xl">%</span>
            </p>
            <p className="mt-1 text-xs text-muted">Dinilai otomatis oleh sistem.</p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-5">
            <p className="text-sm font-semibold">Skor Konten Klinis</p>
            <p className="mt-2 font-serif text-4xl font-bold text-navy-900">
              {klinis}<span className="text-xl">%</span>
            </p>
            <p className="mt-1 text-xs text-muted">Berdasarkan Kunci Konten dan penalti.</p>
          </div>
        </div>

        <div className="mt-6">
          <div className="flex h-3 overflow-hidden rounded-full" aria-hidden>
            <div className="bg-gold-400 transition-all" style={{ width: `${form.kom}%` }} />
            <div className="flex-1 bg-lime-700" />
          </div>
          <input
            type="range" min={MIN_KOM} max={MAX_KOM} step={5} value={form.kom}
            onChange={(e) => p.onChange((f) => ({ ...f, kom: Number(e.target.value) }))}
            aria-label="Bobot komunikasi PaCT dalam persen"
            className="mt-3 h-2 w-full cursor-pointer accent-navy-900"
          />
          <div className="mt-1 flex justify-between font-mono text-[11px] text-muted">
            <span>PaCT: min {MIN_KOM}%</span>
            <span>Klinis: min {100 - MAX_KOM}%</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Rasio preset:</span>
            {PRESETS.map((pr) => (
              <button
                key={pr.kom} type="button"
                onClick={() => p.onChange((f) => ({ ...f, kom: pr.kom }))}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                  form.kom === pr.kom
                    ? "border-navy-900 bg-navy-900 text-white"
                    : "border-line bg-white hover:bg-cream",
                )}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 rounded-xl bg-sky-50 p-4">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-navy-900">
            <Calculator size={14} /> Simulasi Formula Nilai Mahasiswa
          </p>
          <p className="mt-2 font-mono text-sm leading-relaxed">
            Komunikasi {sample.kom} (×{form.kom}% = {((sample.kom * form.kom) / 100).toFixed(1)}) + Konten{" "}
            {sample.klinis} (×{klinis}% = {((sample.klinis * klinis) / 100).toFixed(1)}) →{" "}
            <b className="text-lime-800">Nilai Akhir: {finalScore.toFixed(1)}</b>
          </p>
        </div>
        {p.versiLama.length > 0 && (
        <label
          className={cn(
            "mt-4 flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm transition",
            p.arsipLama ? "border-navy-800/30 bg-sky-50" : "border-line",
          )}
        >
          <input
            type="checkbox" checked={p.arsipLama} onChange={(e) => p.onArsipLama(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-navy-900"
          />
          <span>
            <b className="block">Arsipkan Versi Sebelumnya Secara Otomatis</b>
            <span className="mt-0.5 block text-xs text-muted">
              Saat versi ini terbit, v{p.versiLama.join(", v")} otomatis masuk Arsip. Data nilai
              sebelumnya tetap aman.
            </span>
          </span>
        </label>
      )}
        <CollapsibleGuide title="Panduan Penentuan Bobot Komunikasi & Konten Klinis" className="mt-4">
          <p className="text-muted">
            Total bobot selalu terkunci sebesar <b className="text-ink">100%</b>. Sesuaikan proporsinya dengan fokus capaian pembelajaran kasus Anda.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Porsi Klinis Lebih Besar (70–80%):</b> Cocok untuk kasus kompleks seperti polifarmasi, interaksi obat (DDI), atau instruksi sediaan khusus.
            </li>
            <li>
              <b className="text-ink">Porsi Komunikasi Lebih Besar (30–40%):</b> Cocok untuk kasus dengan tantangan empati tinggi, pasien cemas/skeptis, atau edukasi perubahan gaya hidup.
            </li>
          </ul>
          <GuideExample label="Contoh penerapan yang tepat:">
            <p className="italic text-ink/85">
              Untuk kasus swamedikasi nyeri lutut dengan interaksi mayor ibuprofen–warfarin, gunakan rasio <b>Komunikasi 20% : Konten Klinis 80%</b> agar ketepatan deteksi DDI dan keamanan keputusan terapi memiliki bobot dominan.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Card>

      {/* 2. Mode rilis & penugasan praktikum */}
      <Card icon={<CheckCircle2 size={18} />} title="Mode Rilis & Penugasan">
        <p className="mb-4 text-xs text-muted">
          Semua skenario yang terbit otomatis masuk <b>Katalog Mandiri</b>. Aktifkan opsi di bawah
          jika ingin langsung menjadikannya <b>Tugas Praktikum</b>.
        </p>
        <div className="space-y-3">
          {/* Latihan Mandiri — selalu aktif otomatis */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-lime-700/30 bg-lime-50/70 p-4">
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-ink">Katalog Latihan Mandiri</p>
                <span className="inline-flex items-center gap-1 rounded-full bg-lime-100 px-2.5 py-0.5 text-[10px] font-bold text-lime-800">
                  <Lock size={10} /> Otomatis Aktif
                </span>
              </div>
              <p className="mt-1 text-xs text-muted">
                Otomatis tersedia untuk latihan mandiri mahasiswa tanpa nilai resmi.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-lime-700 px-3 py-1 text-[11px] font-semibold text-white">
              <CheckCircle2 size={12} /> Aktif
            </span>
          </div>

          {/* Tugas Praktikum Terjadwal — opsional */}
          <div
            className={cn(
              "rounded-xl border p-4 transition",
              isPraktikum ? "border-navy-800/35 bg-sky-50/70" : "border-line bg-white",
            )}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-ink">Jadikan Tugas Praktikum Terjadwal</p>
                  <span className="rounded-full bg-cream px-2 py-0.5 text-[10px] font-semibold text-muted">
                    Opsional
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Sesi dinilai resmi oleh sistem dan dapat ditinjau oleh dosen.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isPraktikum}
                aria-label="Jadikan Tugas Praktikum Terjadwal"
                onClick={togglePraktikum}
                className={cn(
                  "relative h-6 w-11 shrink-0 rounded-full transition",
                  isPraktikum ? "bg-lime-700" : "bg-gray-300",
                )}
              >
                <span
                  className={cn(
                    "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all",
                    isPraktikum ? "left-[22px]" : "left-0.5",
                  )}
                />
              </button>
            </div>

            {isPraktikum && (
              <div className="mt-4 space-y-4 border-t border-navy-800/15 pt-4">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-navy-900">
                  <input
                    type="checkbox"
                    checked={assignment.jadwalkanSekarang}
                    onChange={(e) =>
                      p.onChange((f) => ({
                        ...f,
                        praktikumAssignment: {
                          ...f.praktikumAssignment,
                          jadwalkanSekarang: e.target.checked,
                        },
                      }))
                    }
                    className="h-4 w-4 rounded accent-navy-900"
                  />
                  <span>Langsung tugaskan ke kelas saat skenario diterbitkan</span>
                </label>

                {assignment.jadwalkanSekarang ? (
                  p.kelasLoading ? (
                    <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs text-muted">
                      <Loader2 size={14} className="animate-spin text-navy-900" />
                      Memuat daftar kelas yang Anda ampu...
                    </div>
                  ) : p.kelasList.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      Anda belum memiliki kelas yang diampu saat ini. Skenario tetap dapat diterbitkan sebagai
                      skenario praktikum dan dijadwalkan nanti melalui menu <b>Penugasan Praktikum</b>.
                    </div>
                  ) : (
                    <div className="space-y-4 rounded-xl border border-line bg-white p-4">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                            <Users size={13} className="text-navy-800" /> Kelas Tujuan
                          </label>
                          {p.kelasList.length > 1 && (
                            <button
                              type="button"
                              onClick={toggleAllKelas}
                              className="text-[11px] font-semibold text-navy-800 hover:underline"
                            >
                              {p.kelasList.every((k) => assignment.kelasIds.includes(k.id))
                                ? "Batal Pilih Semua"
                                : "Pilih Semua Kelas"}
                            </button>
                          )}
                        </div>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {p.kelasList.map((k) => {
                            const checked = assignment.kelasIds.includes(k.id);
                            return (
                              <label
                                key={k.id}
                                className={cn(
                                  "flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition",
                                  checked
                                    ? "border-navy-900 bg-sky-50 text-navy-900"
                                    : "border-line bg-white text-ink hover:bg-cream",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleKelas(k.id)}
                                  className="h-4 w-4 rounded accent-navy-900"
                                />
                                <span className="truncate">
                                  {k.nama_kelas}
                                  {k.kode_kelas ? (
                                    <span className="ml-1.5 font-mono text-[10px] text-muted">
                                      ({k.kode_kelas})
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="step8-deadline"
                          className="flex items-center gap-1.5 text-xs font-semibold text-ink"
                        >
                          <CalendarClock size={13} className="text-navy-800" /> Batas Waktu (Deadline) Pengerjaan (WIB)
                        </label>
                        <input
                          id="step8-deadline"
                          type="datetime-local"
                          value={assignment.deadline}
                          onChange={(e) =>
                            p.onChange((f) => ({
                              ...f,
                              praktikumAssignment: {
                                ...f.praktikumAssignment,
                                deadline: e.target.value,
                              },
                            }))
                          }
                          className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900 sm:max-w-sm"
                        />
                        {assignment.deadline &&
                          Number.isFinite(parseWibDatetimeLocal(assignment.deadline)) &&
                          parseWibDatetimeLocal(assignment.deadline) <= Date.now() && (
                            <p className="mt-1.5 text-xs font-medium text-amber-800">
                              Perhatian: Tenggat yang dipilih sudah lewat dari waktu saat ini.
                              {assignment.izinkanTerlambat
                                ? " Mahasiswa tetap dapat mengerjakan dengan status terlambat."
                                : " Mahasiswa tidak akan bisa memulai sesi kecuali opsi Izinkan Terlambat diaktifkan."}
                            </p>
                          )}
                      </div>

                      <div className="space-y-2.5 border-t border-line pt-3.5">
                        <p className="text-xs font-semibold text-ink">Kebijakan Setelah Tenggat</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() =>
                              p.onChange((f) => ({
                                ...f,
                                praktikumAssignment: {
                                  ...f.praktikumAssignment,
                                  izinkanTerlambat: false,
                                },
                              }))
                            }
                            className={cn(
                              "rounded-xl border px-3 py-2 text-left text-xs transition",
                              !assignment.izinkanTerlambat
                                ? "border-navy-900 bg-sky-50 font-semibold text-navy-900"
                                : "border-line bg-white text-muted hover:bg-cream",
                            )}
                          >
                            <p className="font-semibold text-ink">Blokir Setelah Tenggat</p>
                            <p className="mt-0.5 text-[11px] font-normal text-muted">
                              Ditutup otomatis saat tenggat berakhir.
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              p.onChange((f) => ({
                                ...f,
                                praktikumAssignment: {
                                  ...f.praktikumAssignment,
                                  izinkanTerlambat: true,
                                },
                              }))
                            }
                            className={cn(
                              "rounded-xl border px-3 py-2 text-left text-xs transition",
                              assignment.izinkanTerlambat
                                ? "border-navy-900 bg-sky-50 font-semibold text-navy-900"
                                : "border-line bg-white text-muted hover:bg-cream",
                            )}
                          >
                            <p className="font-semibold text-ink">Izinkan Terlambat</p>
                            <p className="mt-0.5 text-[11px] font-normal text-muted">
                              Tetap boleh dikerjakan lewat tenggat.
                            </p>
                          </button>
                        </div>

                        {assignment.izinkanTerlambat && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                            <label className="block text-[11px] font-semibold text-amber-950">
                              Pengurangan Nilai Keterlambatan Tenggat (poin)
                            </label>
                            <div className="mt-1.5 flex items-center gap-2.5">
                              <ClearableIntInput
                                value={assignment.penaltiTerlambat}
                                min={0}
                                max={50}
                                fallback={5}
                                onCommit={(next) =>
                                  p.onChange((f) => ({
                                    ...f,
                                    praktikumAssignment: {
                                      ...f.praktikumAssignment,
                                      penaltiTerlambat: next,
                                    },
                                  }))
                                }
                                className="w-24 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                              />
                              <span className="text-[11px] text-amber-900">
                                Default rekomendasi: <b>−5 poin</b> (isi 0 jika tanpa pengurangan).
                                Dihitung jika mulai melewati tenggat.
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="rounded-xl border border-line bg-slate-50/70 p-3">
                          <p className="text-[11px] font-semibold text-ink">
                            Batas Durasi &amp; Pengurangan Nilai Lebih Waktu
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            Atur durasi maksimal simulasi (1–60 menit), dokumentasi (1–30 menit),
                            dan pengurangan nilai jika melebihi batas (0–20 poin).
                          </p>
                          <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-ink">
                                Maks. Durasi Simulasi (menit)
                              </label>
                              <ClearableIntInput
                                value={assignment.maksDurasiSimulasiMenit}
                                min={1}
                                max={60}
                                fallback={10}
                                onCommit={(next) =>
                                  p.onChange((f) => ({
                                    ...f,
                                    praktikumAssignment: {
                                      ...f.praktikumAssignment,
                                      maksDurasiSimulasiMenit: next,
                                    },
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-ink">
                                Pengurangan Lebih Durasi Simulasi (poin)
                              </label>
                              <ClearableIntInput
                                value={assignment.penaltiOvertimeSimulasi}
                                min={0}
                                max={20}
                                fallback={3}
                                onCommit={(next) =>
                                  p.onChange((f) => ({
                                    ...f,
                                    praktikumAssignment: {
                                      ...f.praktikumAssignment,
                                      penaltiOvertimeSimulasi: next,
                                    },
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-ink">
                                Maks. Durasi Dokumentasi (menit)
                              </label>
                              <ClearableIntInput
                                value={assignment.maksDurasiDokumentasiMenit}
                                min={1}
                                max={30}
                                fallback={3}
                                onCommit={(next) =>
                                  p.onChange((f) => ({
                                    ...f,
                                    praktikumAssignment: {
                                      ...f.praktikumAssignment,
                                      maksDurasiDokumentasiMenit: next,
                                    },
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-ink">
                                Pengurangan Lebih Durasi Dokumentasi (poin)
                              </label>
                              <ClearableIntInput
                                value={assignment.penaltiOvertimeDokumentasi}
                                min={0}
                                max={20}
                                fallback={3}
                                onCommit={(next) =>
                                  p.onChange((f) => ({
                                    ...f,
                                    praktikumAssignment: {
                                      ...f.praktikumAssignment,
                                      penaltiOvertimeDokumentasi: next,
                                    },
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      {(assignment.kelasIds.length === 0 || !assignment.deadline.trim()) && (
                        <p className="text-xs text-amber-700">
                          Pilih minimal satu kelas tujuan dan tentukan batas waktu pengerjaan, atau hapus centang
                          &ldquo;Langsung tugaskan ke kelas&rdquo; jika ingin menjadwalkannya nanti.
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <p className="rounded-xl border border-line bg-white px-3.5 py-2.5 text-xs text-muted">
                    Skenario akan diterbitkan dengan mode praktikum aktif dan dapat dijadwalkan ke kelas kapan saja
                    melalui menu <b>Penugasan Praktikum</b>.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <CollapsibleGuide title="Panduan Mode Rilis & Penjadwalan Tugas Praktikum" className="mt-4">
          <p className="text-muted">
            Setiap skenario yang diterbitkan otomatis tersedia di <b className="text-ink">Katalog Latihan Mandiri</b> agar mahasiswa dapat berlatih secara bebas tanpa nilai resmi.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Tugas Praktikum Terjadwal:</b> Aktifkan bila skenario digunakan untuk penilaian resmi. Anda bisa langsung memilih kelas, tenggat, kebijakan keterlambatan, serta batas durasi simulasi &amp; dokumentasi saat terbit, atau menjadwalkannya nanti lewat menu <b className="text-ink">Penugasan Praktikum</b>.
            </li>
            <li>
              <b className="text-ink">Kebijakan Tenggat &amp; Durasi:</b> Tentukan apakah sesi ditutup otomatis setelah tenggat atau tetap dibuka dengan pengurangan poin, serta atur durasi standar OSCE (default 10 menit simulasi dan 3 menit dokumentasi).
            </li>
          </ul>
          <GuideExample label="Contoh penerapan yang tepat:">
            <p className="italic text-ink/85">
              Aktifkan <b>Tugas Praktikum Terjadwal</b>, pilih kelas <b>Farmasi Klinis A</b>, atur tenggat <b>7 hari ke depan pukul 23.59 WIB</b>, kebijakan <b>Izinkan Terlambat (−5 poin)</b>, durasi simulasi <b>10 menit (−3 poin jika overtime)</b>, dan dokumentasi <b>3 menit (−3 poin jika overtime)</b>.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Card>

      {/* 3. Ringkasan instrumen penilaian */}
      <section className="rounded-2xl border border-line bg-white shadow-sm">
        <button
          type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex w-full items-center gap-3 px-6 py-5 text-left sm:px-7"
        >
          <ShieldCheck size={18} className="shrink-0 text-lime-700" />
          <span className="min-w-0 flex-1">
            <span className="block font-serif text-lg font-bold">Ringkasan Instrumen Penilaian AI</span>
            <span className="block text-xs text-muted">
              Komunikasi otomatis • {rubrik.length} butir klinis • {penalti.length} penalti kritis
            </span>
          </span>
          <ChevronDown size={18} className={cn("shrink-0 text-muted transition", open && "rotate-180")} />
        </button>

        {open && (
          <div className="space-y-5 border-t border-line px-6 py-5 sm:px-7">
            {/* A */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-navy-900">
                A. Penilaian Komunikasi (Otomatis oleh Sistem)
              </h3>
              <p className="mt-1 text-xs text-muted">Tidak perlu diatur manual oleh dosen.</p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {KOMUNIKASI_OTOMATIS.map((t) => (
                  <li key={t} className="flex items-start gap-2 rounded-lg bg-gold-100 px-3 py-2.5 text-xs">
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-amber-700" /> {t}
                  </li>
                ))}
              </ul>
            </div>

            {/* B */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-navy-900">
                B. Penilaian Klinis (Berdasarkan Kunci Konten)
              </h3>
              <ul className="mt-3 space-y-2">
                {rubrik.map((r) => {
                  const off = excludedIds.has(r.id);
                  const b = BOBOT.find((x) => x.value === r.bobot);
                  return (
                    <li key={r.key} className="flex items-center gap-3 rounded-lg bg-sky-50 px-3 py-2.5 text-xs">
                      <span className="rounded bg-navy-900 px-1.5 py-0.5 font-mono font-bold text-white">{r.id}</span>
                      <span className={cn("min-w-0 flex-1 truncate", off && "text-muted line-through")}>
                        {r.butir || "(belum diisi)"}
                      </span>
                      {off ? (
                        <span className="whitespace-nowrap rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-bold text-gray-600">
                          Tidak berlaku
                        </span>
                      ) : (
                        b && (
                          <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold", bobotBadge[r.bobot])}>
                            {b.label}
                          </span>
                        )
                      )}
                    </li>
                  );
                })}
                {rubrik.length === 0 && <li className="text-xs text-muted">Belum ada butir rubrik.</li>}
              </ul>
              {p.excluded.length > 0 && (
                <p className="mt-2 text-[11px] text-muted">
                  Dieksklusi dari penilaian: {p.excluded.join(", ")}
                </p>
              )}
            </div>

            {/* C */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-red-700">
                C. Penalti Kesalahan Kritis
              </h3>
              <ul className="mt-3 space-y-2">
                {penalti.map((r) => (
                  <li key={r.key} className="flex items-center gap-3 rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-800">
                    <ShieldAlert size={14} className="shrink-0" />
                    <span className="font-mono font-bold">{r.id}</span>
                    <span className="min-w-0 flex-1 truncate">{r.judul || "(belum diisi)"}</span>
                    <span className="whitespace-nowrap font-bold">
                      {r.gagal ? "Fatal Klinis (Skor Klinis 0)" : `-${r.poin} Poin`}
                    </span>
                  </li>
                ))}
                {penalti.length === 0 && <li className="text-xs text-muted">Belum ada penalti.</li>}
              </ul>
            </div>
          </div>
        )}
        <div className="px-6 pb-5 sm:px-7">
          <CollapsibleGuide title="Panduan Memeriksa Ringkasan Instrumen Penilaian AI" className="mt-0">
            <p className="text-muted">
              Buka panel ringkasan di atas sebelum menerbitkan skenario untuk memastikan keselarasan antara <b className="text-ink">Penilaian Komunikasi otomatis (Tool A–E)</b>, daftar <b className="text-ink">Butir Klinis</b> (termasuk butir yang dikecualikan), dan daftar <b className="text-ink">Penalti Kesalahan Kritis</b>.
            </p>
            <GuideExample label="Contoh hal yang perlu dipastikan:">
              <p className="italic text-ink/85">
                Pastikan butir yang sudah Anda kecualikan di Langkah 3 tampil berstatus &ldquo;Tidak berlaku&rdquo;, tidak ada butir rubrik yang bertentangan dengan penalti di Langkah 7, dan seluruh butir kritis sudah memiliki bobot yang sesuai.
              </p>
            </GuideExample>
          </CollapsibleGuide>
        </div>
      </section>

      {/* 4. Pengesahan */}
      <Card icon={<ShieldCheck size={18} />} title="Terbitkan Skenario">
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm">
          <p className="font-semibold text-navy-900">
            Skenario akan dikunci sebagai versi resmi v{p.versiTarget}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Setelah terbit, skenario tidak bisa diedit lagi. Jika perlu perubahan nanti, buat versi
            baru dari Detail Kasus.
          </p>
        </div>

        <dl className="mt-4 grid gap-4 rounded-xl bg-sky-50 p-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Target Versi</dt>
            <dd className="mt-1 font-bold text-navy-900">v{p.versiTarget}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Penyusun Utama</dt>
            <dd className="mt-1 font-medium">{p.author}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Tanggal Pengesahan</dt>
            <dd className="mt-1 font-medium">{formatShortDate(new Date().toISOString())}</dd>
          </div>
        </dl>

        {p.incomplete.length > 0 && (
          <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            <span>Langkah yang belum lengkap: {p.incomplete.join(", ")}.</span>
          </p>
        )}

        <button
          type="button" onClick={p.onFinalize} disabled={!p.canFinalize || p.saving}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 py-4 font-serif text-base font-bold text-white shadow-md transition hover:bg-navy-800 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none"
        >
          <ShieldCheck size={18} className="text-gold-400" />
          {p.saving
            ? "Menerbitkan..."
            : willAssignNow
              ? "Finalisasi, Terbitkan & Tugaskan Praktikum"
              : "Finalisasi & Terbitkan Skenario"}
        </button>

        <CollapsibleGuide title="Panduan Finalisasi & Penguncian Versi Skenario" tone="amber" className="mt-4">
          <p className="text-amber-900/85">
            Tombol terbitkan akan aktif setelah seluruh kelengkapan pada Langkah 1 hingga 8 terpenuhi.
          </p>
          <ul className="mt-2 space-y-1.5 text-amber-900/85">
            <li>
              <b className="text-amber-950">Versi Terkunci (Beku):</b> Setelah terbit, skenario tidak dapat diubah langsung agar rubrik dan standar nilai konsisten bagi seluruh mahasiswa yang mengerjakan.
            </li>
            <li>
              <b className="text-amber-950">Revisi di Kemudian Hari:</b> Jika nanti diperlukan perbaikan, buka halaman <b className="text-amber-950">Detail Kasus</b> lalu buat versi revisi baru tanpa merusak riwayat nilai versi sebelumnya.
            </li>
          </ul>
          <GuideExample label="Contoh alur versi yang rapi:" tone="amber">
            <p className="italic text-ink/85">
              Draf awal <span className="font-mono">v0.1</span> diterbitkan menjadi <span className="font-mono">v1.0</span> (terkunci). Jika semester berikutnya ada penyesuaian pedoman dosis, buat revisi <span className="font-mono">v1.1</span> atau <span className="font-mono">v2.0</span> dan aktifkan arsip otomatis untuk <span className="font-mono">v1.0</span> agar nilai mahasiswa lama tetap aman.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Card>
    </div>
  );
}