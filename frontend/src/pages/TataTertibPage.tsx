import { ArrowLeft, BookOpen, CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { useGoBack } from "@/hooks/useGoBack";
import { useLocation } from "react-router";

const RULES = [
  {
    icon: ShieldCheck,
    title: "Kejujuran & Kemandirian Akademik",
    points: [
      "Kerjakan simulasi praktikum secara mandiri tanpa bantuan orang lain atau catatan kunci jawaban.",
      "Catat dokumentasi konseling hanya berdasarkan percakapan yang benar-benar dilakukan selama simulasi.",
      "Informasi yang ditulis di formulir dokumentasi tetapi tidak pernah ditanyakan atau disampaikan akan terdeteksi sebagai ketidaksesuaian.",
    ],
  },
  {
    icon: Clock,
    title: "Ketentuan Waktu & Tenggat",
    points: [
      "Pada mode praktikum terjadwal, batas durasi simulasi konseling (default 10 menit) dan pengisian dokumentasi konseling (default 3 menit) mengikuti ketentuan dosen pada masing-masing penugasan. Sesi yang melewati batas tetap dapat diselesaikan hingga tuntas dengan pengurangan nilai sesuai pengaturan dosen (default −3 poin).",
      "Pada mode praktikum terjadwal, pengerjaan setelah tenggat mengikuti kebijakan dosen per tugas (ditutup otomatis, atau diizinkan terlambat dengan pengurangan nilai default −5 poin yang dapat disesuaikan dosen). Pengurangan waktu dan keterlambatan dapat diakumulasikan bila keduanya terjadi.",
      "Pada mode latihan mandiri, mahasiswa bebas mengatur sendiri target batas durasi simulasi dan dokumentasi, mengaktifkan/menonaktifkan pengurangan poin simulasi, atau berlatih tanpa batas waktu di halaman brief kasus.",
    ],
  },
  {
    icon: BookOpen,
    title: "Komponen & Bobot Penilaian",
    points: [
      "Penilaian lisan KIE terdiri dari 20% Komunikasi (adaptasi PaCT) dan 80% Konten Klinis (Prosedur, Penanganan Interaksi Obat, dan Kelengkapan Informasi), kecuali dosen menetapkan bobot khusus pada skenario.",
      "Penilaian dokumentasi konseling dinilai terpisah dengan bobot 35% Kelengkapan, 35% Akurasi Klinis, dan 30% Konsistensi dengan Transkrip.",
      "Pada mode praktikum, sesi yang memerlukan verifikasi akan ditinjau oleh dosen pengampu sebelum nilai resmi ditetapkan.",
    ],
  },
];

export default function TataTertibPage() {
  const location = useLocation();
  // Kembali ke halaman asal (mis. brief kasus) bila dikirim lewat state; default ke Panduan
  const from = (location.state as { from?: string } | null)?.from;
  const goBack = useGoBack(from && from.startsWith("/") ? from : "/panduan");

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream"
        >
          <ArrowLeft size={15} /> Kembali
        </button>
      </div>

      <header className="rounded-2xl border border-line bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-olive-600">
          VIKIE · Fakultas Farmasi UNPAD
        </p>
        <h1 className="mt-1.5 font-serif text-2xl font-bold text-navy-900 sm:text-3xl">
          Tata Tertib Simulasi &amp; Praktikum KIE
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Panduan singkat aturan pelaksanaan simulasi konseling pasien virtual dan pengisian
          dokumentasi kefarmasian.
        </p>
      </header>

      <div className="space-y-4">
        {RULES.map((section) => {
          const Icon = section.icon;
          return (
            <section
              key={section.title}
              className="rounded-2xl border border-line bg-white p-6 shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-navy-900">
                  <Icon size={18} />
                </span>
                <h2 className="font-serif text-lg font-bold text-navy-900">{section.title}</h2>
              </div>
              <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-ink">
                {section.points.map((point) => (
                  <li key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-olive-600" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
