import { useState } from "react";
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  Mail,
  MessageSquare,
  Mic,
  UserCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";

const SUPPORT_EMAIL = "vikie.farmasi@unpad.ac.id";

const MAILTO_HREF = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
  "[Bantuan VIKIE] Laporan Kendala / Aktivasi Akun",
)}&body=${encodeURIComponent(
  [
    "Halo Tim Pengelola VIKIE,",
    "",
    "Saya ingin melaporkan kendala / mengajukan bantuan dengan detail berikut:",
    "- Nama Lengkap: ",
    "- NPM / NIP: ",
    "- Email Institusi (@mail.unpad.ac.id): ",
    "- Jenis Kendala (Aktivasi Akun / Lupa Password / Error Mikrofon / Bug Aplikasi): ",
    "- Deskripsi Singkat Kendala: ",
    "",
    "(Lampirkan tangkapan layar / screenshot kendala jika ada)",
    "",
    "Terima kasih.",
  ].join("\n"),
)}`;

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

interface FaqCategory {
  id: string;
  title: string;
  icon: typeof UserCheck;
  items: FaqItem[];
}

const FAQ_CATEGORIES: FaqCategory[] = [
  {
    id: "akun",
    title: "Kategori A — Akun & Akses Masuk",
    icon: UserCheck,
    items: [
      {
        id: "akun-1",
        question: "Siapa saja yang dapat mengakses aplikasi VIKIE?",
        answer:
          "Aplikasi ini diperuntukkan bagi mahasiswa dan dosen Fakultas Farmasi Universitas Padjadjaran yang telah didaftarkan oleh Admin Laboratorium Farmasi Komunitas & Klinis menggunakan email institusi (@mail.unpad.ac.id).",
      },
      {
        id: "akun-2",
        question: "Bagaimana jika saya belum memiliki akun atau email saya tidak terdaftar?",
        answer:
          "Akun praktikum dibuat secara kolektif oleh Admin Fakultas Farmasi Unpad. Jika email institusi Anda belum bisa digunakan untuk masuk, hubungi email bantuan VIKIE di bagian bawah halaman ini dengan menyertakan Nama Lengkap, NPM/NIP, dan alamat email Unpad Anda.",
      },
      {
        id: "akun-3",
        question: "Saya lupa password akun VIKIE, bagaimana cara mengaturnya ulang?",
        answer:
          "Hubungi Admin Fakultas Farmasi Unpad melalui email vikie.unpad@gmail.com dengan menyertakan Nama Lengkap, NPM/NIP, dan alamat email institusi (@mail.unpad.ac.id) Anda untuk bantuan reset password.",
      },
    ],
  },
  {
    id: "teknis",
    title: "Kategori B — Teknis Mikrofon, Audio & Avatar 3D",
    icon: Mic,
    items: [
      {
        id: "teknis-1",
        question: "Mikrofon tidak terdeteksi atau suara saya tidak masuk saat simulasi?",
        answer:
          "Pastikan Anda menekan tombol Allow / Izinkan saat browser meminta izin akses mikrofon (ikon gembok di sebelah kiri bilah alamat URL). Gunakan browser Google Chrome atau Microsoft Edge versi terbaru dan pastikan mikrofon perangkat tidak sedang dipakai aplikasi rapat daring lain.",
      },
      {
        id: "teknis-2",
        question: "Suara pasien virtual tidak terdengar atau respons terasa lambat?",
        answer:
          "Periksa volume perangkat dan pastikan tab browser tidak dalam keadaan mute. Karena VIKIE memproses transkripsi suara (speech-to-text) dan respons AI secara real-time, pastikan koneksi internet dalam kondisi stabil.",
      },
      {
        id: "teknis-3",
        question: "Tampilan avatar 3D patah-patah atau lama dimuat?",
        answer:
          "Tutup tab browser lain yang berat, pastikan fitur Hardware Acceleration aktif di pengaturan browser, lalu muat ulang (refresh) halaman simulasi.",
      },
    ],
  },
  {
    id: "simulasi",
    title: "Kategori C — Simulasi KIE, Penilaian & Dokumentasi",
    icon: MessageSquare,
    items: [
      {
        id: "simulasi-1",
        question: "Apa saja cakupan kasus dan aspek penilaian dalam simulasi VIKIE?",
        answer:
          "Simulasi mencakup skenario swamedikasi, resep akut, dan resep kronis. Sistem mengevaluasi keterampilan komunikasi verbal (adaptasi rubrik PaCT) serta ketepatan konten informasi klinis obat sesuai standar KIE kefarmasian.",
      },
      {
        id: "simulasi-2",
        question: "Apakah transkrip percakapan, rapor, dan dokumentasi konseling bisa diunduh?",
        answer:
          "Bisa. Setelah menyelesaikan sesi simulasi dan mengisi dokumentasi konseling sesuai Permenkes 73/2016, Anda dapat meninjau transkrip, skor evaluasi, dan mengunduh ringkasannya dalam format PDF.",
      },
      {
        id: "simulasi-3",
        question: "Bagaimana jika koneksi internet terputus di tengah sesi praktikum?",
        answer:
          "Anda dapat mengulang skenario dari halaman daftar praktikum. Apabila kendala teknis terjadi saat jadwal praktikum atau ujian resmi berlangsung, segera laporkan ke dosen pengampu dan kirimkan laporan ke email bantuan VIKIE.",
      },
    ],
  },
];

export default function HelpCenterPage() {
  const [openId, setOpenId] = useState<string | null>("akun-1");
  const [copied, setCopied] = useState(false);

  async function handleCopyEmail() {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // Fallback untuk browser tanpa Clipboard API
      const textarea = document.createElement("textarea");
      textarea.value = SUPPORT_EMAIL;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-12">
      {/* Header */}
      <header className="space-y-1.5">
        <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">
          Pusat Bantuan &amp; FAQ
        </h1>
        <p className="text-sm leading-relaxed text-muted">
          Temukan jawaban atas pertanyaan umum seputar akun, teknis mikrofon dan avatar 3D, serta
          pelaksanaan simulasi KIE dan dokumentasi di VIKIE.
        </p>
      </header>

      {/* Daftar FAQ (Accordion) */}
      <section aria-label="Daftar Pertanyaan Umum" className="space-y-6">
        {FAQ_CATEGORIES.map((category) => {
          const Icon = category.icon;
          return (
            <div key={category.id} className="space-y-2.5">
              <div className="flex items-center gap-2.5 text-sm font-bold text-navy-900">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-navy-900 text-gold-400 shadow-xs">
                  <Icon size={15} />
                </span>
                <h2>{category.title}</h2>
              </div>

              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
                {category.items.map((item) => {
                  const isOpen = openId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={cn(isOpen && "border-l-4 border-l-gold-400")}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenId(isOpen ? null : item.id)}
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition hover:bg-slate-50/80"
                      >
                        <span className="text-sm font-semibold text-ink">{item.question}</span>
                        <ChevronDown
                          size={18}
                          className={cn(
                            "shrink-0 text-muted transition-transform duration-200",
                            isOpen && "rotate-180 text-amber-600",
                          )}
                        />
                      </button>
                      {isOpen && (
                        <div className="border-t border-line/60 bg-gold-400/5 px-5 py-4 text-sm leading-relaxed text-muted">
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>

      {/* Kartu Kontak Email VIKIE */}
      <section
        aria-label="Kontak Bantuan Email VIKIE"
        className="overflow-hidden rounded-2xl border border-gold-400/50 bg-cream/70 shadow-sm"
      >
        <div className="h-1.5 w-full bg-gold-400" />
        <div className="p-6 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-navy-900">Masih Mengalami Kendala?</h2>
              <p className="max-w-2xl text-sm leading-relaxed text-muted">
                Jika pertanyaan Anda belum terjawab atau Anda membutuhkan aktivasi akun manual,
                silakan hubungi tim pengelola VIKIE melalui email resmi berikut.
              </p>
            </div>
          </div>

          {/* Alamat Email & Dua Tombol Aksi */}
          <div className="mt-5 flex flex-col gap-3 rounded-xl border border-line bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-navy-900 text-gold-400 shadow-xs">
                <Mail size={18} />
              </span>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Email Resmi Bantuan
                </p>
                <p className="font-mono text-sm font-bold text-navy-900 select-all">
                  {SUPPORT_EMAIL}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={MAILTO_HREF}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gold-400 px-4 py-2.5 text-xs font-bold text-navy-900 shadow-sm transition hover:brightness-95"
              >
                <Mail size={14} />
                <span>Kirim Email Bantuan</span>
              </a>

              <button
                type="button"
                onClick={handleCopyEmail}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-ink transition hover:bg-slate-50"
              >
                {copied ? (
                  <>
                    <Check size={14} className="text-emerald-600" />
                    <span className="text-emerald-700">Email tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} />
                    <span>Salin Alamat Email</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Panduan Isi Email */}
          <div className="mt-5 rounded-xl border border-line bg-white p-4">
            <p className="text-xs font-bold text-navy-900">Agar laporan cepat diproses, sertakan:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted">
              <li>Nama Lengkap &amp; NPM / NIP</li>
              <li>Email Institusi (@mail.unpad.ac.id)</li>
              <li>
                Jenis Kendala (Aktivasi Akun / Lupa Password / Error Mikrofon / Bug Aplikasi)
              </li>
              <li>Deskripsi singkat &amp; tangkapan layar (screenshot) kendala</li>
            </ul>
          </div>

          {/* Keterangan Waktu Layanan */}
          <div className="mt-4 flex items-center gap-2 text-xs text-muted">
            <Clock size={14} className="shrink-0 text-amber-600" />
            <span>
              Tim pengelola akan menindaklanjuti pesan Anda pada hari kerja (Senin–Jumat, pukul
              08.00–16.00 WIB).
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
