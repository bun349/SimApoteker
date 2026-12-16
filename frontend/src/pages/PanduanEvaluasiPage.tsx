import { useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  Info,
  MessageSquareText,
  Mic,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Volume2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";

type TabId = "ringkasan" | "pact" | "klinis" | "dokumentasi";

const TABS: { id: TabId; label: string; icon: typeof BookOpen }[] = [
  { id: "ringkasan", label: "Ringkasan", icon: BookOpen },
  { id: "pact", label: "Komunikasi PaCT", icon: MessageSquareText },
  { id: "klinis", label: "Konten Klinis & KK", icon: Stethoscope },
  { id: "dokumentasi", label: "Dokumentasi & Aturan", icon: ClipboardCheck },
];

const PACT_PILLARS = [
  {
    code: "A",
    title: "Membangun Koneksi",
    focus:
      "Sapaan hangat & rapport, mengakui keluhan/resep/terapi awal pasien, menyampaikan tujuan atau agenda sesi, serta menyepakati agenda di awal percakapan.",
    good: "“Selamat pagi Bu, saya apoteker yang bertugas hari ini. Saya lihat Ibu membawa resep baru, izin saya jelaskan aturan pakainya sekitar beberapa menit ya Bu, apakah berkenan?”",
    bad: "Langsung menjelaskan aturan minum obat tanpa menyapa, tanpa memperkenalkan diri, dan tanpa mengakui keluhan atau resep pasien.",
  },
  {
    code: "B",
    title: "Perspektif Pasien",
    focus:
      "Menggali pemahaman awal pasien (Three Prime Questions / baseline), melakukan parafrase dengan kalimat sendiri (non-verbatim), bersikap tanpa menghakimi, serta mengintegrasikan jawaban pasien.",
    good: "“Jadi selain nyeri sendi, Ibu juga rutin minum obat pengencer darah ya. Sebelumnya dokter sudah sempat menjelaskan cara minum obat barunya, Bu?”",
    bad: "Mengulang kalimat pasien kata per kata (salinan ≥ 80% dianulir sistem) atau menyalahkan pasien (“Kenapa Ibu baru bilang sekarang?”).",
  },
  {
    code: "C",
    title: "Respons Empatik",
    focus:
      "Menangkap isyarat emosi pasien (cemas, bingung, takut efek samping), menyebut emosi tersebut secara eksplisit, memvalidasi perasaan, lalu memberi dukungan verbal.",
    good: "“Saya paham Ibu merasa khawatir dengan efek samping obat ini. Wajar sekali merasa cemas saat mulai terapi baru, mari kita bahas cara memantaunya agar Ibu lebih tenang.”",
    bad: "Mengabaikan kekhawatiran pasien dan langsung memotong pembicaraan dengan instruksi teknis obat.",
  },
  {
    code: "D",
    title: "Edukasi Kolaboratif",
    focus:
      "Menjelaskan alasan terapi, berkolaborasi menyepakati kepatuhan, melakukan verifikasi pemahaman (teach-back) dengan pertanyaan terbuka, serta menutup sesi dengan rencana tindak lanjut.",
    good: "“Supaya sama-sama yakin, boleh Ibu ceritakan kembali bagaimana cara dan jadwal minum obat ini di rumah? Jika demam tidak turun dalam 3 hari, segera periksa ke dokter ya.”",
    bad: "Hanya bertanya tertutup “Sudah paham ya, Bu?” (pertanyaan tertutup ditolak pada kriteria teach-back).",
  },
  {
    code: "E",
    title: "Komunikasi Efektif",
    focus:
      "Alur percakapan runtut, pertanyaan tidak menggiring, tidak menumpuk banyak pertanyaan sekaligus dalam satu giliran, serta menggunakan bahasa awam bebas jargon medis.",
    good: "“Obat ini diminum sesudah makan agar lambung tetap nyaman. Apakah Ibu punya riwayat alergi obat tertentu?”",
    bad: "Menanyakan 3–4 hal berbeda sekaligus dalam satu kalimat atau memakai istilah medis tanpa menjelaskan padanan awamnya.",
  },
];

const JARGON_EXAMPLES = [
  { term: "Analgesik / Antipiretik", plain: "Obat pereda nyeri / penurun demam" },
  { term: "Kontraindikasi", plain: "Kondisi yang membuat obat ini tidak boleh digunakan" },
  { term: "Adverse effect / ESO", plain: "Efek samping obat yang mungkin muncul" },
  { term: "Interaksi obat (DDI)", plain: "Pengaruh obat satu terhadap kerja obat lain bila diminum bersamaan" },
  { term: "Swamedikasi", plain: "Pengobatan mandiri tanpa resep dokter" },
  { term: "Hipertensi / Hipoglikemia", plain: "Tekanan darah tinggi / kadar gula darah terlalu rendah" },
];

const CASE_TYPES = [
  {
    title: "Swamedikasi",
    badge: "Tanpa Resep",
    bg: "bg-[#DCE8F5]/65 dark:bg-sky-950/30",
    points: [
      "Gali keluhan utama, durasi, obat yang sudah dicoba, alergi, dan kondisi penyerta (WWHAM / anamnesis terarah).",
      "Tawarkan rekomendasi obat bebas/bebas terbatas yang aman atau rujuk ke dokter bila ada tanda bahaya.",
      "Sampaikan tanda bahaya (red flags) dan kapan pasien wajib memeriksakan diri ke dokter.",
    ],
  },
  {
    title: "Resep Akut",
    badge: "Resep Baru",
    bg: "bg-[#F6EFE0]/85 dark:bg-amber-950/25",
    points: [
      "Verifikasi identitas pasien dan gali pemahaman awal menggunakan Three Prime Questions (penjelasan dokter).",
      "Pastikan pasien memahami dosis, frekuensi, cara pakai, durasi terapi (mis. antibiotik wajib dihabiskan), dan penyimpanan.",
      "Sampaikan langkah bila gejala tidak membaik atau muncul efek samping yang mengganggu.",
    ],
  },
  {
    title: "Resep Kronis",
    badge: "Terapi Rutin",
    bg: "bg-[#E3F3EC]/85 dark:bg-emerald-950/25",
    points: [
      "Evaluasi cara minum obat di rumah, hasil kontrol terakhir, kendala kepatuhan (lupa/efek samping), serta obat lain atau herbal.",
      "Tegaskan bahwa obat rutin tidak boleh dihentikan sendiri meski tubuh sudah merasa sehat.",
      "Sepakati strategi kepatuhan bersama dan jadwalkan pemantauan berkala atau kontrol ulang.",
    ],
  },
];

const DOC_SECTIONS = [
  {
    step: "1",
    title: "Identitas Pasien & Dokter",
    fields: ["Nama Pasien / Pendamping", "Usia / Kategori Usia", "Jenis Kelamin", "Nama Dokter (opsional untuk swamedikasi)"],
  },
  {
    step: "2",
    title: "Asesmen & Keluhan",
    fields: ["Keluhan Utama / Diagnosa", "Riwayat Alergi Obat", "Obat Lain / Kondisi Penyerta"],
  },
  {
    step: "3",
    title: "Terapi & Rekomendasi Obat",
    fields: ["Daftar Obat, Dosis & Aturan Pakai", "Instruksi Khusus & Penyimpanan"],
  },
  {
    step: "4",
    title: "Edukasi & Rencana Tindak Lanjut",
    fields: ["Ringkasan Edukasi, Tanda Bahaya & Rencana Tindak Lanjut"],
  },
];

export default function PanduanEvaluasiPage() {
  const [activeTab, setActiveTab] = useState<TabId>("ringkasan");

  return (
    <div className="animate-page-enter mx-auto w-full max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">
            Panduan Simulasi &amp; Evaluasi KIE
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Referensi ringkas penilaian komunikasi PaCT, ketepatan konten klinis, dokumentasi
            Permenkes 73/2016, serta aturan pelaksanaan simulasi di VIKIE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <Link
            to="/tata-tertib"
            state={{ from: "/panduan" }}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-medium text-ink shadow-xs hover:bg-slate-50"
          >
            <FileText size={16} className="text-navy-900" />
            Tata Tertib &amp; Alur
          </Link>
          <Link
            to="/simulasi"
            className="inline-flex items-center gap-2 rounded-xl bg-gold-400 px-4 py-2.5 text-sm font-semibold text-navy-900 shadow-xs hover:bg-gold-500"
          >
            Mulai Latihan
            <ArrowRight size={16} />
          </Link>
        </div>
      </header>

      {/* 4 Pill Navigation Tabs */}
      <nav
        aria-label="Navigasi Panduan Evaluasi"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-line bg-white p-1.5 shadow-xs sm:grid-cols-4 sm:rounded-full"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all sm:rounded-full",
                isActive
                  ? "bg-navy-900 text-white shadow-sm"
                  : "text-muted hover:bg-slate-100 hover:text-ink",
              )}
            >
              <Icon size={16} className={cn(isActive ? "text-gold-400" : "text-muted")} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: RINGKASAN */}
      {activeTab === "ringkasan" && (
        <div className="space-y-6">
          {/* Kartu Utama */}
          <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
            <div className="flex flex-col gap-4 bg-[#DCE8F5]/75 px-6 py-5 dark:bg-sky-950/35 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-navy-900 shadow-xs dark:bg-slate-800">
                  <Sparkles size={19} />
                </span>
                <div>
                  <h2 className="text-lg font-bold text-navy-900">Apa yang dinilai di VIKIE?</h2>
                  <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-700">
                    Evaluasi otomatis VIKIE menganalisis transkrip percakapan dan lembar dokumentasi
                    Anda menggunakan rubrik{" "}
                    <strong className="font-semibold text-navy-900">Komunikasi PaCT (5 Pilar)</strong>,{" "}
                    <strong className="font-semibold text-navy-900">Konten Klinis &amp; Kesalahan Kritis</strong>,
                    serta standar{" "}
                    <strong className="font-semibold text-navy-900">
                      Dokumentasi Konseling (Formulir 5 &amp; 7 Permenkes 73/2016)
                    </strong>
                    .
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab("pact")}
                className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-full bg-navy-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-navy-800 sm:self-center"
              >
                Lihat 5 Pilar PaCT
                <ArrowRight size={14} />
              </button>
            </div>

            <div className="space-y-4 p-6">
              <div className="grid gap-4 md:grid-cols-3">
                {/* Kartu 1 */}
                <div className="flex flex-col rounded-xl bg-[#DCE8F5]/65 p-5 dark:bg-sky-950/30">
                  <p className="text-xs font-bold text-navy-900">1. Komunikasi (PaCT)</p>
                  <h3 className="mt-1.5 text-sm font-bold text-ink">
                    Cara menyampaikan &amp; menggali informasi
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    Bobot default <strong>20% nilai lisan</strong>. Dinilai pada 5 pilar verbal
                    (A–E): Membangun Koneksi, Perspektif Pasien, Respons Empatik, Edukasi
                    Kolaboratif, serta Komunikasi Efektif tanpa jargon medis.
                  </p>
                </div>

                {/* Kartu 2 */}
                <div className="flex flex-col rounded-xl bg-[#F6EFE0]/90 p-5 dark:bg-amber-950/25">
                  <p className="text-xs font-bold text-amber-900">2. Konten Klinis &amp; KK</p>
                  <h3 className="mt-1.5 text-sm font-bold text-ink">
                    Ketepatan terapi &amp; keamanan pasien
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    Bobot default <strong>80% nilai lisan</strong>. Mengevaluasi Prosedur Klinis,
                    Penanganan Interaksi Obat (DDI), dan Kelengkapan Informasi KIE. Terdeteksinya
                    Kesalahan Kritis (KK) memicu pengurangan poin hingga gagal total.
                  </p>
                </div>

                {/* Kartu 3 */}
                <div className="flex flex-col rounded-xl bg-[#E3F3EC]/85 p-5 dark:bg-emerald-950/25">
                  <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    3. Dokumentasi (Form 5 &amp; 7)
                  </p>
                  <h3 className="mt-1.5 text-sm font-bold text-ink">Pencatatan pascakonseling</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    Dinilai terpisah segera setelah percakapan selesai berdasarkan 3 aspek:{" "}
                    <strong>Kelengkapan (35%)</strong>, <strong>Akurasi Klinis (35%)</strong>, dan{" "}
                    <strong>Konsistensi Transkrip (30%)</strong> sesuai percakapan yang benar-benar
                    terjadi.
                  </p>
                </div>
              </div>

              {/* Info Pengamatan Vokal */}
              <div className="flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/80 px-4 py-3 text-xs leading-relaxed text-muted">
                <Volume2 size={15} className="mt-0.5 shrink-0 text-navy-900" />
                <p>
                  <strong className="font-semibold text-ink">
                    Pengamatan Vokal (Formatif / Non-Penalti):
                  </strong>{" "}
                  Kecepatan bicara dan jeda Anda turut diamati secara observasional sebagai bahan
                  refleksi belajar tanpa memengaruhi angka nilai akhir.
                </p>
              </div>
            </div>
          </section>

          {/* Kartu Bawah: Hal yang Perlu Diperhatikan */}
          <section className="space-y-4 rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2.5">
              <Clock size={18} className="text-navy-900" />
              <h2 className="text-base font-bold text-navy-900">
                Hal yang Perlu Diperhatikan Saat Simulasi
              </h2>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {/* Kotak 1 */}
              <div className="rounded-xl bg-[#DCE8F5]/65 p-5 dark:bg-sky-950/30">
                <h3 className="text-sm font-bold text-navy-900">Batas Waktu &amp; Kelayakan Sesi</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Pada Praktikum Terjadwal, batas default <strong>10 menit</strong> percakapan dan{" "}
                  <strong>3 menit</strong> dokumentasi (melewati batas tetap dapat diselesaikan
                  dengan penalti default −3 poin). Usahakan minimal <strong>5 giliran valid</strong>{" "}
                  atau <strong>80 kata</strong> agar evaluasi penuh dapat dilakukan.
                </p>
              </div>

              {/* Kotak 2 */}
              <div className="rounded-xl bg-[#FEF3C7]/85 p-5 dark:bg-amber-950/30">
                <h3 className="text-sm font-bold text-amber-900">
                  Kesalahan Kritis &amp; Anti-Fabrikasi
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Anjuran obat yang membahayakan pasien dihitung sebagai{" "}
                  <strong>Kesalahan Kritis</strong>. Selain itu, menuliskan data di Formulir 5 &amp;
                  7 yang tidak pernah terucap di transkrip akan terdeteksi oleh{" "}
                  <strong>Audit Anti-Fabrikasi</strong> (−15 s.d. −20 poin per temuan).
                </p>
              </div>

              {/* Kotak 3 */}
              <div className="rounded-xl bg-[#E3F3EC]/85 p-5 dark:bg-emerald-950/25">
                <h3 className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                  Praktikum vs Latihan Mandiri
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  <strong>Latihan Mandiri</strong> bebas diulang kapan saja, timer dapat diatur
                  sendiri di halaman brief kasus, dan tidak memengaruhi nilai resmi.{" "}
                  <strong>Praktikum Terjadwal</strong> mengikuti tenggat dosen dan hasilnya dapat
                  ditinjau oleh Dosen Pengampu.
                </p>
              </div>
            </div>

            <p className="flex items-start gap-2 pt-1 text-xs leading-relaxed text-muted">
              <Info size={14} className="mt-0.5 shrink-0 text-muted" />
              <span>
                Skor AI pada sesi Praktikum Terjadwal bersifat rekomendasi awal dan dapat masuk ke
                antrean tinjauan Dosen Pengampu untuk menetapkan Nilai Resmi Akhir. Sebelum memulai,
                pastikan mikrofon aktif dan bicara dengan jelas agar transkripsi suara terbaca
                akurat.
              </span>
            </p>
          </section>
        </div>
      )}

      {/* TAB 2: KOMUNIKASI PaCT */}
      {activeTab === "pact" && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-navy-900">
                  5 Pilar Komunikasi PaCT (Tool A–E)
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Setiap pilar dinilai pada skala 0–100 berdasarkan bukti kutipan di transkrip.
                  Perilaku kontraproduktif (mis. menghakimi atau memotong) dikenai pengurangan −25
                  poin pada pilar terkait.
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center self-start rounded-full bg-[#DCE8F5] px-3 py-1 text-xs font-semibold text-navy-900 dark:bg-sky-950/50">
                Bobot Default: 20% Nilai Lisan
              </span>
            </div>

            <div className="mt-5 space-y-4">
              {PACT_PILLARS.map((pillar) => (
                <div
                  key={pillar.code}
                  className="rounded-xl border border-line bg-slate-50/60 p-4 dark:bg-slate-900/40"
                >
                  <div className="flex items-center gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-navy-900 text-xs font-bold text-gold-400">
                      {pillar.code}
                    </span>
                    <h3 className="text-sm font-bold text-navy-900">{pillar.title}</h3>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">{pillar.focus}</p>

                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/25">
                      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 size={13} /> Contoh Baik
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700">{pillar.good}</p>
                    </div>
                    <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 dark:border-red-900/50 dark:bg-red-950/25">
                      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-red-800 dark:text-red-300">
                        <XCircle size={13} /> Hindari / Kurang Tepat
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700">{pillar.bad}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Jargon Medis */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#FEF3C7] text-amber-900">
                <AlertTriangle size={18} />
              </span>
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Jargon Medis &amp; Terjemahan Bahasa Awam (Tool E)
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Sistem memindai istilah medis/kefarmasian dalam ucapan Anda. Jika Anda menyebut
                  istilah medis, <strong>wajib segera dijelaskan padanan bahasa awamnya</strong>{" "}
                  agar tidak terkena penalti pada kriteria bahasa awam (E-4).
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {JARGON_EXAMPLES.map((item) => (
                <div
                  key={item.term}
                  className="rounded-xl border border-line bg-slate-50/70 px-4 py-3"
                >
                  <p className="text-xs font-bold text-navy-900">{item.term}</p>
                  <p className="mt-1 text-xs text-muted">→ {item.plain}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: KONTEN KLINIS & KK */}
      {activeTab === "klinis" && (
        <div className="space-y-6">
          {/* 3 Pilar Konten Klinis */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-navy-900">
                  Struktur Penilaian Konten Klinis (3 Pilar)
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Setiap butir rubrik memiliki bobot (1–3) dan diverifikasi terhadap kutipan asli
                  transkrip Anda.
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center self-start rounded-full bg-[#F6EFE0] px-3 py-1 text-xs font-semibold text-amber-900">
                Bobot Default: 80% Nilai Lisan
              </span>
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-line bg-slate-50/70 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-navy-900">
                  Pilar 1 · Prosedur Klinis
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Ketepatan langkah penggalian data klinis (keluhan, alergi, riwayat penyakit, obat
                  rutin) dan alur pengambilan keputusan terapi atau rujukan.
                </p>
              </div>
              <div className="rounded-xl border border-line bg-slate-50/70 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-navy-900">
                  Pilar 2 · Penanganan DDI
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Identifikasi dan solusi interaksi obat (Drug-Drug Interaction) dengan obat rutin
                  atau herbal pasien. Jika kasus tidak memiliki DDI, bobot otomatis dinormalisasi.
                </p>
              </div>
              <div className="rounded-xl border border-line bg-slate-50/70 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-navy-900">
                  Pilar 3 · Kelengkapan KIE
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Kelengkapan informasi obat: nama/indikasi, dosis &amp; frekuensi, cara &amp; waktu
                  minum, durasi, efek samping penting, penyimpanan, dan tindak lanjut.
                </p>
              </div>
            </div>
          </section>

          {/* Adaptif per Jenis Kasus */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-navy-900">
              Fokus Penilaian per Jenis Kasus
            </h2>
            <p className="mt-1 text-xs text-muted">
              Rubrik VIKIE menyesuaikan ekspektasi klinis dan komunikasi sesuai jenis skenario yang
              Anda kerjakan.
            </p>

            <div className="mt-4 grid gap-4 md:grid-cols-3">
              {CASE_TYPES.map((c) => (
                <div key={c.title} className={cn("rounded-xl p-5", c.bg)}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-navy-900">{c.title}</h3>
                    <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold text-navy-900 dark:bg-slate-900/60">
                      {c.badge}
                    </span>
                  </div>
                  <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-700">
                    {c.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-navy-900" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Kesalahan Kritis & Koreksi Diri */}
          <section className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm dark:border-red-900/50">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-red-50 text-red-700">
                <ShieldAlert size={18} />
              </span>
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Kesalahan Kritis (KK) &amp; Mekanisme Koreksi Diri
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Kesalahan Kritis adalah kekeliruan yang berpotensi membahayakan keselamatan pasien
                  (mis. menyarankan obat yang berinteraksi fatal dengan obat rutin, menyuruh
                  menghentikan antibiotik saat gejala hilang, dosis berbahaya, atau melewatkan tanda
                  bahaya rujukan dokter).
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/25">
                <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  1. Ralat di Giliran yang Sama
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Bila Anda langsung menyadari dan meralat ucapan pada giliran bicara yang sama,{" "}
                  <strong>penalti = 0</strong> dan tanpa eskalasi.
                </p>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/25">
                <p className="text-xs font-bold text-amber-900">
                  2. Ralat dalam Batas Koreksi
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Bila diralat dalam jendela giliran koreksi yang diizinkan skenario,{" "}
                  <strong>penalti = 0</strong>, namun tetap dicatat sebagai peringatan belajar
                  (mandiri) atau tinjauan dosen (praktikum).
                </p>
              </div>

              <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 dark:border-red-900/50 dark:bg-red-950/25">
                <p className="text-xs font-bold text-red-800 dark:text-red-300">
                  3. Tidak Diralat / Fatal
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Bila melewati batas koreksi atau termasuk kesalahan yang tidak dapat dikoreksi,
                  penalti aktif dan dapat menggugurkan poin pilar hingga <strong>gagal total</strong>{" "}
                  pada seluruh pilar aktif.
                </p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: DOKUMENTASI & ATURAN */}
      {activeTab === "dokumentasi" && (
        <div className="space-y-6">
          {/* 4 Bagian Formulir 5 & 7 */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-navy-900">
              Panduan Pengisian Formulir 5 &amp; 7 (Permenkes 73/2016)
            </h2>
            <p className="mt-1 text-sm text-muted">
              Formulir dokumentasi konseling diisi segera setelah sesi percakapan berakhir. Hindari
              mengisi kolom wajib dengan tanda strip (<code>-</code>) atau placeholder seperti{" "}
              <code>n/a</code> karena akan dianggap kosong.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {DOC_SECTIONS.map((sec) => (
                <div
                  key={sec.step}
                  className="rounded-xl border border-line bg-slate-50/70 p-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-navy-900 text-xs font-bold text-gold-400">
                      {sec.step}
                    </span>
                    <h3 className="text-sm font-bold text-navy-900">{sec.title}</h3>
                  </div>
                  <ul className="mt-3 space-y-1.5 text-xs text-slate-700">
                    {sec.fields.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-olive-600" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Bobot & Penalti Dokumentasi */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-navy-900">
              Bobot Penilaian &amp; Aturan Penalti Dokumentasi
            </h2>

            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <div className="rounded-xl bg-[#DCE8F5]/65 p-4 dark:bg-sky-950/30">
                <p className="text-xs font-bold text-navy-900">Kelengkapan · 35%</p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Keterisian seluruh kolom wajib secara jelas dan informatif sesuai standar Formulir
                  5 &amp; 7.
                </p>
              </div>
              <div className="rounded-xl bg-[#F6EFE0]/90 p-4 dark:bg-amber-950/25">
                <p className="text-xs font-bold text-amber-900">Akurasi Klinis · 35%</p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Kesesuaian catatan terapi, dosis, instruksi khusus, dan edukasi dengan kunci
                  klinis skenario.
                </p>
              </div>
              <div className="rounded-xl bg-[#E3F3EC]/85 p-4 dark:bg-emerald-950/25">
                <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  Konsistensi Transkrip · 30%
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  Audit Anti-Fabrikasi: memastikan semua informasi yang ditulis benar-benar pernah
                  ditanyakan atau disampaikan selama percakapan.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs leading-relaxed text-slate-700 dark:border-amber-900/50 dark:bg-amber-950/25">
              <p className="font-bold text-amber-900">Ringkasan Penalti Dokumentasi:</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>
                  <strong>Kelalaian minor:</strong> −3 sampai −5 poin (kolom wajib kosong atau
                  terlalu singkat).
                </li>
                <li>
                  <strong>Kesalahan klinis tertulis:</strong> −10 sampai −15 poin (salah tulis dosis,
                  aturan pakai, atau instruksi penting).
                </li>
                <li>
                  <strong>Fabrikasi / data fiktif:</strong> −15 sampai −20 poin per temuan (menulis
                  hal yang tidak pernah dibahas di transkrip).
                </li>
              </ul>
            </div>
          </section>

          {/* Tips Teknis Mikrofon & Rekaman */}
          <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#DCE8F5] text-navy-900">
                <Mic size={18} />
              </span>
              <h2 className="text-base font-bold text-navy-900">
                Tips Teknis Mikrofon &amp; Transkripsi Suara
              </h2>
            </div>

            <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-700">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-olive-600" />
                <span>
                  Gunakan browser <strong>Google Chrome</strong> atau{" "}
                  <strong>Microsoft Edge</strong> versi terbaru dan izinkan akses mikrofon (Allow)
                  sebelum memulai sesi.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-olive-600" />
                <span>
                  Tekan tombol <strong>Rekam</strong> saat ingin berbicara dan tekan kembali untuk
                  mengirim. Jika terjadi salah ucap atau gangguan suara saat merekam, gunakan tombol{" "}
                  <strong>Batal</strong> sebelum rekaman dikirim.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-olive-600" />
                <span>
                  Ucapkan nama obat, dosis, dan frekuensi dengan artikulasi yang jelas di lingkungan
                  yang tenang agar sistem transkripsi suara (STT) membaca istilah klinis secara
                  akurat.
                </span>
              </li>
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
