import { useId, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { FileText, Info, X, Plus, AlertTriangle } from "lucide-react";
import { applyInteraksiChange, type KConfig, type KField, type KSection, type Step3Form } from "@/lib/klinis";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { AutoResizeTextarea } from "@/components/ui/AutoResizeTextarea";
import { cn } from "@/lib/utils";

interface SectionGuideDef {
  title: string;
  tone?: "sky" | "amber";
  summary: string;
  points: { label: string; text: string }[];
  examples: string[];
}

const SECTION_GUIDES: Record<string, SectionGuideDef> = {
  gejala: {
    title: "Panduan Pengisian Identifikasi Gejala Utama",
    summary: "Ringkas gambaran keluhan pasien secara klinis sebagai rujukan utama AI saat menjawab penggalian WWHAM.",
    points: [
      { label: "Jenis Keluhan & Onset", text: "Tuliskan lokasi, sifat keluhan, serta kapan gejala mulai dirasakan pasien." },
      { label: "Durasi & Keparahan", text: "Sertakan pola (hilang timbul/menetap) dan skala keparahan atau dampaknya ke aktivitas harian untuk menentukan apakah kasus masih layak swamedikasi atau perlu dirujuk." },
    ],
    examples: [
      "Jenis Keluhan: Nyeri sendi lutut kanan akut-on-kronis.",
      "Onset & Durasi: Mulai 2 minggu lalu, hilang timbul dan memburuk 3 hari terakhir.",
      "Tingkat Keparahan: Skala NRS 5–6 (nyeri sedang, mengganggu aktivitas berjalan dan tidur malam).",
    ],
  },
  ucapan: {
    title: "Panduan Penulisan Ucapan Pasien pada Penggalian",
    summary: "Tulis jawaban dalam sudut pandang orang pertama (ucapan langsung pasien) dengan gaya bahasa sehari-hari sesuai profil literasi di Langkah 2.",
    points: [
      { label: "Natural & Fokus", text: "Setiap kolom menjawab aspek spesifik (durasi, pemicu, keparahan, riwayat obat/alergi) agar AI tidak menjawab melenceng saat ditanya mahasiswa." },
      { label: "Konsisten dengan Data Lain", text: "Pastikan ucapan riwayat obat/alergi selaras dengan Langkah 2 dan bagian Obat Penyerta & DDI di bawah." },
    ],
    examples: [
      "Durasi: “Sudah dua minggu ini Mbak, kumat-kumatan terutama pas bangun pagi rasanya kaku banget.”",
      "Riwayat Obat/Alergi: “Alergi obat tidak ada, tapi saya rutin minum obat pengencer darah dari dokter jantung tiap malam.”",
    ],
  },
  riwayat: {
    title: "Panduan Pengisian Riwayat & Permintaan Pasien",
    summary: "Jelaskan tindakan swamedikasi yang sudah dicoba dan obat spesifik yang diminta pasien saat datang ke apotek.",
    points: [
      { label: "Pengobatan Mandiri", text: "Cantumkan obat bebas, obat tradisional, atau tindakan non-farmakologis yang sudah dicoba beserta hasilnya." },
      { label: "Permintaan & Alasan", text: "Sebutkan obat yang diminta pasien beserta alasannya (mis. saran tetangga atau iklan) untuk menguji kemampuan mahasiswa mengevaluasi keamanan permintaan tersebut." },
    ],
    examples: [
      "Pengobatan Mandiri: “Baru dioles balsem hangat dan ditempel koyo, tapi redanya cuma sebentar.”",
      "Obat yang Diminta: “Ibuprofen 400 mg 1 strip, karena disarankan tetangga katanya cepat menghilangkan nyeri sendi.”",
    ],
  },
  kop_resep: {
    title: "Panduan Pengisian Kop Faskes & Identitas Penulis Resep",
    summary: "Nama klinik (Klinik Pratama Universitas Padjadjaran), alamat faskes (Jl. Raya Bandung-Sumedang Km. 21, Jatinangor, Sumedang), tanggal resep (otomatis mengikuti tanggal pembuatan skenario), dan nomor SIP akan diisi otomatis oleh sistem pada lembar salinan resep.",
    points: [
      { label: "Ruang / Poli", text: "Isi poli yang sesuai dengan diagnosis kasus agar konteks layanan pada salinan resep terlihat realistis." },
      { label: "Dokter Penulis Resep", text: "Cukup tuliskan nama dokter beserta gelarnya; nomor SIP akan digenerate otomatis secara acak oleh sistem." },
    ],
    examples: [
      "Ruang / Poli: Rawat Jalan (Anak & Dewasa Muda).",
      "Dokter Penulis Resep: dr. Hendra Setiawan, Sp.A.",
    ],
  },
  "resep_akut:resep": {
    title: "Panduan Pengisian Salinan Resep Dokter (Standar Penulisan Lengkap)",
    summary: "Tulis rincian resep mengikuti standar penulisan resep lengkap (R/, nama generik/Formularium + kekuatan + bentuk sediaan, jumlah Romawi, dan signa lengkap). Gunakan kolom Arti Kode Resep agar AI (Gemini) tidak menebak-nebak singkatan Latin.",
    points: [
      { label: "1. Nama Obat, Kekuatan & Bentuk Sediaan", text: "Obat tunggal ditulis dengan nama generik; obat kombinasi ditulis sesuai nama dalam Formularium, dilengkapi kekuatan (mis. 500 mg, 75 mg, 1 g) dan bentuk sediaan (tab, kap, syr, salep, inj)." },
      { label: "2. Jumlah Sediaan", text: "Gunakan format jumlah standar resep dengan angka Romawi, mis. No. X, No. XIV, No. XV, atau No. II (tanda R/ otomatis ditampilkan di lembar salinan resep)." },
      { label: "3. Signa / Aturan Pakai", text: "Cantumkan dosis, frekuensi, dan rute pemberian bila perlu (mis. S 1 dd 1, S 3 dd 1 pc, S 1 dd 750 mg IM). Khusus aturan pro renata (S prn / bila perlu), wajib menuliskan dosis maksimal dalam sehari." },
      { label: "4. Arti Kode untuk AI (Gemini)", text: "Isi kolom Arti Kode & Singkatan Resep dalam bahasa Indonesia yang jelas. Kolom ini hanya dibaca AI (tidak muncul di lembar resep mahasiswa) agar Gemini paham pasti maksud kode resep dan tidak menebak-nebak." },
    ],
    examples: [
      "R/ Clopidogrel 75 mg tab No. X | S 1 dd 1",
      "R/ Paracetamol 500 mg tab No. X | S prn (maksimal 6 tablet sehari) Bila Nyeri",
      "R/ Streptomycin 1 g No. XIV | S 1 dd 750 mg IM",
      "Arti Kode (untuk Gemini): Paracetamol 500 mg 10 tablet, diminum bila nyeri dengan batas maksimal 6 tablet per hari.",
    ],
  },
  "resep_kronis:resep": {
    title: "Panduan Pengisian Resep Dokter & Durasi Penyakit (Standar Penulisan Lengkap)",
    summary: "Jabarkan diagnosis kronis, lama terapi berjalan, dan regimen obat mengikuti standar penulisan resep lengkap, disertai penjelasan arti kode resep untuk AI (Gemini).",
    points: [
      { label: "1. Nama Obat, Kekuatan & Bentuk Sediaan", text: "Tulis nama generik (atau nama Formularium untuk kombinasi) lengkap dengan kekuatan dan bentuk sediaan (tab, kap, pen, inhaler, dll.)." },
      { label: "2. Jumlah & Signa Standar", text: "Tuliskan jumlah sediaan (mis. No. XXX) dan aturan pakai standar (mis. S 1 dd 1, S 3 dd 1 pc). Khusus aturan prn (bila perlu), wajib cantumkan dosis maksimal per hari." },
      { label: "3. Arti Kode untuk AI (Gemini)", text: "Jelaskan arti tiap singkatan/kode resep di kolom Arti Kode & Singkatan Resep agar AI (Gemini) memiliki acuan akurat dan tidak menebak-nebak saat berdialog dengan mahasiswa." },
    ],
    examples: [
      "Diagnosis & Lama Sakit: Hipertensi Primer Stage II (±5 tahun) & DM Tipe 2 (±3 tahun), regimen berjalan 8 bulan.",
      "Obat & Signa: Clopidogrel 75 mg tab No. XXX (S 1 dd 1); Metformin 500 mg tab No. XC (S 3 dd 1 pc).",
      "Arti Kode (untuk Gemini): Clopidogrel 75 mg 30 tablet diminum 1 kali sehari 1 tablet; Metformin 500 mg 90 tablet diminum 3 kali sehari 1 tablet sesudah makan.",
    ],
  },
  "3pq": {
    title: "Panduan Penulisan Jawaban Three Prime Questions (3PQ)",
    summary: "Susun jawaban pasien virtual dalam kalimat langsung terhadap tiga pertanyaan pembuka konseling resep.",
    points: [
      { label: "Realistis & Tidak Sempurna", text: "Pasien umumnya hanya ingat sebagian penjelasan dokter (mis. tahu indikasi, tetapi lupa jam minum atau tanda bahaya), sehingga masih ada ruang edukasi bagi mahasiswa." },
      { label: "Selaras dengan Resep", text: "Pastikan jawaban 3PQ konsisten dengan obat, dosis, dan tujuan terapi yang tercantum pada bagian Resep Dokter." },
    ],
    examples: [
      "Kegunaan: “Dokter bilang ini antibiotik buat radang tenggorokan saya yang kena bakteri.”",
      "Cara Pakai: “Katanya diminum 3 kali sehari sesudah makan, tapi saya belum tahu jam tepatnya.”",
      "Harapan: “Supaya radang dan demam cepat reda biar bisa masuk kerja lagi.”",
    ],
  },
  aturan: {
    title: "Panduan Pengisian Aturan Pakai & Efek Samping",
    summary: "Tetapkan standar edukasi cara pakai dan pemisahan antara efek samping ringan dengan reaksi obat berat.",
    points: [
      { label: "Interval & Kepatuhan", text: "Jelaskan jeda antar dosis yang benar (mis. tiap 8 jam) dan instruksi penyelesaian terapi hingga tuntas." },
      { label: "Efek Samping vs ADR Berat", text: "Bedakan efek samping umum yang dapat ditoleransi dengan tanda alergi/ADR berat yang mewajibkan pasien segera menghentikan obat dan mencari pertolongan medis." },
    ],
    examples: [
      "Interval: Minum teratur tiap 8 jam sesudah makan (mis. pukul 06.00, 14.00, 22.00) dan wajib dihabiskan selama 5 hari.",
      "Efek Samping Umum: Mual ringan atau diare ringan. ADR Berat (Segera Stop): Ruam kulit gatal mendadak, bengkak bibir/wajah, atau sesak napas.",
    ],
  },
  kepatuhan: {
    title: "Panduan Pengisian Kepatuhan & Parameter Klinis",
    summary: "Gambarkan kebiasaan minum obat pasien dan target klinis yang harus dipantau pada terapi jangka panjang.",
    points: [
      { label: "Pola Kepatuhan (Adherence)", text: "Sebutkan hambatan nyata pasien (mis. sering lupa dosis malam, bosan minum obat, atau berhenti saat merasa sehat) agar mahasiswa dapat menawarkan solusi praktis." },
      { label: "Target & Pemantauan Mandiri", text: "Tuliskan angka target terapi yang terukur (mis. TD <140/90 mmHg, HbA1c <7%) dan fasilitas pemantauan yang dimiliki pasien di rumah." },
    ],
    examples: [
      "Adherence: Sering lupa minum metformin dosis malam dan sesekali menghentikan obat tensi bila badan terasa enak.",
      "Target & Mandiri: Target TD <140/90 mmHg, GDP 80–130 mg/dL, HbA1c <7%; cek tensi rutin di puskesmas seminggu sekali.",
    ],
  },
  gayahidup: {
    title: "Panduan Pengisian Modifikasi Gaya Hidup",
    summary: "Fokuskan edukasi non-farmakologis pada kebiasaan yang benar-benar memengaruhi kondisi kronis pasien dalam kasus ini.",
    points: [
      { label: "Prioritaskan yang Relevan", text: "Isi pola makan secara konkret sesuai kebiasaan pasien; kolom aktivitas fisik dan kebiasaan merokok bersifat opsional bila tidak menjadi fokus utama kasus." },
      { label: "Praktis & Realistis", text: "Gambarkan kebiasaan spesifik pasien agar mahasiswa dapat memberikan saran perubahan bertahap, bukan sekadar teori umum." },
    ],
    examples: [
      "Pola Makan: Masih sering konsumsi makanan asin/gorengan dan porsi nasi besar 2x sehari (fokus kurangi natrium <2 g/hari & atur porsi karbohidrat).",
      "Aktivitas Fisik: Jarang berolahraga; target bertahap jalan kaki santai 20–30 menit minimal 3–5x seminggu.",
    ],
  },
  kontra: {
    title: "Panduan Pengisian Kontraindikasi & Pantangan Nutrisi",
    summary: "Dokumentasikan batas keamanan obat terhadap kondisi pasien serta interaksi obat dengan makanan/minuman sesuai Permenkes No. 73/2016.",
    points: [
      { label: "Kontraindikasi Klinis", text: "Sebutkan kondisi medis, riwayat alergi, atau populasi khusus yang membuat obat tidak aman diberikan." },
      { label: "Pantangan Makanan/Minuman", text: "Cantumkan minuman/makanan yang berinteraksi (mis. alkohol, jus grapefruit, susu/kalsium, kafein berlebih) serta anjuran minum sebelum atau sesudah makan." },
    ],
    examples: [
      "Kontraindikasi: Riwayat hipersensitivitas OAINS/aspirin, tukak lambung aktif, atau penggunaan bersamaan antikoagulan (warfarin).",
      "Pantangan Nutrisi: Hindari alkohol (risiko perdarahan lambung/hepatotoksisitas); konsumsi obat sesudah makan.",
    ],
  },
  keputusan: {
    title: "Panduan Pengisian Keputusan Klinis & Pengecualian Butir",
    tone: "amber",
    summary: "Tentukan tanda bahaya tersembunyi dan keputusan akhir yang diharapkan dari mahasiswa (terapi obat, non-obat, atau rujukan).",
    points: [
      { label: "Red Flags", text: "Tuliskan gejala peringatan yang mewajibkan rujukan segera atau penolakan obat tertentu." },
      { label: "Rekomendasi Final", text: "Uraikan keputusan lengkap yang aman—termasuk penolakan obat berisiko bila ada, alternatif aman beserta dosis maksimal, dan edukasi non-farmakologis." },
      { label: "Butir Rubrik Tidak Berlaku", text: "Isi hanya jika ada butir default kategori ini yang tidak relevan pada kasus spesifik Anda (klik Panduan Pengecualian untuk detailnya)." },
    ],
    examples: [
      "Red Flags: Lutut bengkak merah terasa panas, memar spontan, gusi berdarah, atau BAB hitam (melena).",
      "Rekomendasi Final: Tolak ibuprofen karena DDI mayor dengan warfarin. Sarankan kompres dingin/istirahat atau alternatif parasetamol 500 mg (maks 2.000 mg/hari maks 3 hari bila perlu), tegaskan warfarin tidak boleh dihentikan sendiri, dan rujuk ke dokter.",
    ],
  },
  bahaya: {
    title: "Panduan Pengisian Tanda Bahaya, Penyimpanan & Pengecualian Butir",
    tone: "amber",
    summary: "Lengkapi aturan keamanan penggunaan di rumah serta kriteria kapan pasien harus segera kembali ke dokter/IGD.",
    points: [
      { label: "Tanda Bahaya (Red Flags)", text: "Tuliskan gejala perburukan klinis atau kegawatdaruratan yang spesifik terhadap penyakit dan obat dalam skenario." },
      { label: "Penyimpanan & Refill", text: "Sebutkan suhu, perlindungan cahaya/lembap, penyimpanan dari jangkauan anak, serta jadwal kontrol/refill bila relevan." },
      { label: "Butir Rubrik Tidak Berlaku", text: "Tambahkan butir yang memang tidak relevan pada kasus ini agar tidak membebani penilaian mahasiswa." },
    ],
    examples: [
      "Red Flags: Demam tinggi >39°C menetap setelah 3 hari terapi, sesak napas, nyeri dada, atau gula darah <70 mg/dL.",
      "Penyimpanan: Simpan di suhu ruang (15–25°C) dalam wadah asli, terlindung dari cahaya dan lembap, jauh dari jangkauan anak-anak.",
    ],
  },
  bud: {
    title: "Panduan Pengisian BUD & Pembuangan Sisa Obat (Disposal)",
    summary: "Tetapkan batas masa pakai setelah kemasan dibuka (Beyond Use Date) dan prosedur pemusnahan obat sisa yang aman.",
    points: [
      { label: "Beyond Use Date (BUD)", text: "Sesuaikan dengan bentuk sediaan (mis. sirup kering rekonstitusi 7–14 hari, insulin pen aktif 28 hari, tetes mata multi-dose 28 hari, atau mengikuti ED kemasan untuk tablet blister)." },
      { label: "Pembuangan Sisa Obat", text: "Jelaskan langkah aman: keluarkan dari kemasan, rusak label/identitas, campur dengan bahan tidak menarik (ampas kopi/tanah), lalu buang ke tempat sampah tertutup." },
    ],
    examples: [
      "BUD: Sirup kering amoksisilin setelah direkonstitusi hanya bertahan 7 hari di suhu ruang (atau 14 hari di lemari es sesuai brosur).",
      "Disposal: Keluarkan sisa obat dari wadah asli, rusak label identitas, campur dengan ampas kopi/tanah dalam plastik tertutup, lalu buang ke tempat sampah.",
    ],
  },
  tl: {
    title: "Panduan Pengisian Rencana Tindak Lanjut & Monitoring Mandiri",
    summary: "Berikan acuan evaluasi keberhasilan terapi dan parameter yang perlu dipantau pasien sendiri di rumah.",
    points: [
      { label: "Kunjungan Ulang & Rujukan", text: "Tentukan batas waktu perbaikan gejala atau jadwal kontrol rutin ke dokter/puskesmas." },
      { label: "Pemantauan Mandiri", text: "Sebutkan tanda perbaikan klinis, catatan harian (logbook tensi/gula darah), atau efek samping yang perlu diperhatikan pasien." },
    ],
    examples: [
      "Rencana Tindak Lanjut: Kembali ke dokter bila demam/nyeri tidak membaik dalam 3 hari (atau kontrol rutin tiap bulan membawa buku catatan tensi).",
      "Pemantauan Mandiri: Catat suhu tubuh / tekanan darah harian serta pantau munculnya efek samping seperti ruam kulit atau pusing.",
    ],
  },
};

function getSectionGuide(jenis: string, sectionId: string): SectionGuideDef | undefined {
  return SECTION_GUIDES[`${jenis}:${sectionId}`] ?? SECTION_GUIDES[sectionId];
}

export interface KlinisInteraksiPatch {
  obatLainSuplemen?: string[];
  interaksiDitanam?: string;
  memuatDdi?: boolean;
}

const base =
  "w-full rounded-lg border border-transparent px-4 py-3 text-sm outline-none transition " +
  "placeholder:text-muted/60 focus:bg-white focus:ring-4 focus:ring-navy-900/10";
const tones = {
  default: "bg-sky-50 focus:border-navy-800",
  warn: "bg-amber-50 focus:border-amber-600",
  danger: "bg-red-50 focus:border-red-500",
};

function Help({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-xs text-muted">
      <Info size={12} className="mt-0.5 shrink-0" /> {children}
    </p>
  );
}

function Field({
  f,
  id,
  value,
  onChange,
}: {
  f: KField;
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const cls = cn(base, tones[f.tone ?? "default"]);
  return (
    <div className={f.full ? "sm:col-span-2" : undefined}>
      <label
        htmlFor={id}
        className={cn("mb-2 block text-sm font-semibold", f.tone === "danger" && "text-red-700")}
      >
        {f.label} {!f.optional && <span className="text-red-600">*</span>}
      </label>
      {f.kind === "input" ? (
        <AutoResizeTextarea
          id={id}
          rows={1}
          preventNewline
          value={value}
          maxLength={200}
          placeholder={f.placeholder}
          className={cls}
          onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, " "))}
        />
      ) : (
        <AutoResizeTextarea
          id={id}
          rows={f.rows ?? 3}
          value={value}
          maxLength={600}
          placeholder={f.placeholder}
          className={cls}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {f.help && <Help>{f.help}</Help>}
    </div>
  );
}

function ChipInput({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div className={cn(base, tones.default, "flex flex-wrap items-center gap-2 py-2.5")}>
      {value.map((v) => (
        <span
          key={v}
          className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-semibold ring-1 ring-line"
        >
          {v}
          <button
            type="button"
            aria-label={`Hapus ${v}`}
            onClick={() => onChange(value.filter((x) => x !== v))}
            className="text-muted hover:text-red-600"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        placeholder={value.length ? "" : placeholder}
        className="min-w-48 flex-1 bg-transparent outline-none placeholder:text-muted/60"
      />
    </div>
  );
}

function RubrikHelpPopup() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
      >
        <Info size={13} />
        Panduan Pengecualian
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-ink">Panduan Mengecualikan Butir</h3>
              <button
                type="button"
                aria-label="Tutup panduan"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-cream hover:text-red-600"
              >
                <X size={18} />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-4 overflow-y-auto text-sm leading-relaxed text-muted">
              <p>
                Kolom ini hanya diisi dengan butir rubrik yang secara <b>default wajib</b> di kategori skenario ini,
                namun <b>tidak relevan/tidak diperlukan</b> untuk kasus spesifik pasien Anda.
              </p>
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                Sistem VIKIE sudah memfilter butir lintas-kategori secara otomatis (misal: 3PQ tidak akan ditagih di
                Swamedikasi). Anda <b>tidak perlu</b> mengecualikan hal yang sudah pasti tidak dinilai.
              </p>

              <div className="space-y-3 pt-2">
                <div>
                  <h4 className="font-bold text-ink">💊 Swamedikasi</h4>
                  <ul className="ml-4 list-disc space-y-1 text-xs">
                    <li>
                      <b>Aturan Pakai &amp; BUD:</b> Jika skenario memuat <i>Red Flags</i> fatal sehingga keputusan
                      akhirnya adalah rujuk ke dokter (tidak ada obat yang diserahkan).
                    </li>
                    <li>
                      <b>Edukasi Sediaan Khusus:</b> Jika rekomendasi hanya berupa obat minum biasa.
                    </li>
                    <li>
                      <b>Deteksi DDI:</b> Jika pasien diset tidak meminum obat/suplemen penyerta apa pun.
                    </li>
                  </ul>
                </div>

                <div>
                  <h4 className="font-bold text-ink">📄 Resep Akut</h4>
                  <ul className="ml-4 list-disc space-y-1 text-xs">
                    <li>
                      <b>Instruksi Khusus Antibiotik:</b> Jika resep dokter hanya berisi pereda nyeri/simtomatik (bukan
                      antibiotik).
                    </li>
                    <li>
                      <b>Edukasi Alat Kesehatan:</b> Jika peresepan hanya obat oral biasa (bukan tetes telinga/ovula).
                    </li>
                  </ul>
                </div>

                <div>
                  <h4 className="font-bold text-ink">🔄 Resep Kronis</h4>
                  <ul className="ml-4 list-disc space-y-1 text-xs">
                    <li>
                      <b>Edukasi Alat Khusus:</b> Jika terapi pemeliharaan murni obat tablet (tanpa pen
                      insulin/inhaler).
                    </li>
                    <li>
                      <b>Tanda Bahaya (Red Flags):</b> Jika kunjungan pasien adalah <i>refill</i> rutin tanpa perburukan
                      kondisi.
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="mt-6 text-right">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg bg-navy-900 px-5 py-2 text-sm font-semibold text-white hover:bg-navy-800"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Block({ n, s, children }: { n: number; s: KSection; children: React.ReactNode }) {
  const isRxHeader = s.id === "kop_resep";

  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="flex items-start gap-3 font-serif text-base font-bold leading-snug">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-sky-100 text-sm text-navy-800">
            {n}
          </span>
          <span className="pt-0.5">{s.title}</span>
        </h2>
        {isRxHeader && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-[11px] font-semibold text-navy-800 ring-1 ring-sky-200">
            <FileText size={12} />
            Tampil di Lembar Resep Brief
          </span>
        )}
      </div>
      {s.desc && <p className="mt-2 pl-10 text-xs text-muted">{s.desc}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

interface Props {
  cfg: KConfig;
  form: Step3Form;
  onValue: (key: string, v: string) => void;
  onButir: (v: string[]) => void;
  obatLainSuplemen?: string[];
  interaksiDitanam?: string;
  memuatDdi?: boolean;
  onInteraksiChange?: (patch: KlinisInteraksiPatch) => void;
}

export function StepKlinis({
  cfg,
  form,
  onValue,
  onButir,
  obatLainSuplemen = [],
  interaksiDitanam = "",
  memuatDdi = false,
  onInteraksiChange,
}: Props) {
  const uid = useId();
  return (
    <div className="space-y-5">
      {cfg.sections.map((s, i) => {
        const guide = getSectionGuide(cfg.jenis, s.id);
        return (
          <Block key={s.id} n={i + 1} s={s}>
            <div className={s.cols === 2 ? "grid gap-4 sm:grid-cols-2" : "space-y-4"}>
              {s.fields.map((f) => (
                <Field
                  key={f.key}
                  f={f}
                  id={`${uid}-${f.key}`}
                  value={form.values[f.key] ?? ""}
                  onChange={(v) => onValue(f.key, v)}
                />
              ))}
            </div>
            {s.chips && (
              <div className="mt-6 rounded-xl bg-slate-50 p-4 ring-1 ring-inset ring-line">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={`${uid}-butir`} className="block text-sm font-bold text-ink">
                    {s.chips.label}
                  </label>
                  <RubrikHelpPopup />
                </div>
                <ChipInput id={`${uid}-butir`} value={form.butir} onChange={onButir} placeholder={s.chips.placeholder} />
                {s.chips.help && <Help>{s.chips.help}</Help>}
              </div>
            )}
            {guide && (
              <CollapsibleGuide title={guide.title} tone={guide.tone} className="mt-4">
                <p className={guide.tone === "amber" ? "text-amber-900/85" : "text-muted"}>{guide.summary}</p>
                <ul className={cn("mt-2 space-y-1.5", guide.tone === "amber" ? "text-amber-900/85" : "text-muted")}>
                  {guide.points.map((pt) => (
                    <li key={pt.label}>
                      <b className={guide.tone === "amber" ? "text-amber-950" : "text-ink"}>{pt.label}:</b> {pt.text}
                    </li>
                  ))}
                </ul>
                <GuideExample tone={guide.tone}>
                  <ul className="list-disc space-y-1 pl-4 text-ink/85">
                    {guide.examples.map((ex) => (
                      <li key={ex}>{ex}</li>
                    ))}
                  </ul>
                </GuideExample>
              </CollapsibleGuide>
            )}
          </Block>
        );
      })}

      {onInteraksiChange && (
        <KlinisInteraksiSection
          obatLainSuplemen={obatLainSuplemen}
          interaksiDitanam={interaksiDitanam}
          memuatDdi={memuatDdi}
          onChange={onInteraksiChange}
        />
      )}
    </div>
  );
}

interface KlinisInteraksiSectionProps {
  obatLainSuplemen: string[];
  interaksiDitanam: string;
  memuatDdi: boolean;
  onChange: (patch: KlinisInteraksiPatch) => void;
}

export function KlinisInteraksiSection({
  obatLainSuplemen,
  interaksiDitanam,
  memuatDdi,
  onChange,
}: KlinisInteraksiSectionProps) {
  const [obatInput, setObatInput] = useState("");

  const addObat = () => {
    const clean = obatInput.trim();
    if (!clean) return;
    if (!obatLainSuplemen.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      onChange({ obatLainSuplemen: [...obatLainSuplemen, clean] });
    }
    setObatInput("");
  };

  const removeObat = (idx: number) => {
    onChange({
      obatLainSuplemen: obatLainSuplemen.filter((_, i) => i !== idx),
    });
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addObat();
    }
  };

  const handleInteraksiChange = (val: string) => {
    const next = applyInteraksiChange(val);
    onChange({
      interaksiDitanam: next.interaksiDitanam,
      memuatDdi: next.memuatDdi,
    });
  };

  const hasInteraksiText = interaksiDitanam.trim().length > 0;

  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-bold uppercase tracking-wide">
          Obat Penyerta &amp; Interaksi Obat (DDI)
        </h2>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
            memuatDdi ? "bg-amber-100 text-amber-900" : "bg-gray-100 text-muted",
          )}
        >
          <AlertTriangle size={13} />
          {memuatDdi ? "Memuat Interaksi Obat (DDI): Aktif" : "Memuat Interaksi Obat (DDI): Tidak Aktif"}
        </span>
      </div>

      <div className="mt-5 space-y-5">
        <div>
          <label htmlFor="obat-lain-suplemen" className="mb-2 block text-sm font-semibold">
            Obat / Suplemen Lain yang Sedang Dikonsumsi
          </label>
          <div className="flex gap-2">
            <input
              id="obat-lain-suplemen"
              type="text"
              value={obatInput}
              onChange={(e) => setObatInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={addObat}
              placeholder="Contoh: Paracetamol sirup, Suplemen zat besi, atau Antasida..."
              className="w-full rounded-lg border border-transparent bg-sky-50 px-4 py-3 text-sm outline-none transition placeholder:text-muted/60 focus:border-navy-800 focus:bg-white focus:ring-4 focus:ring-navy-900/10"
            />
            <button
              type="button"
              onClick={addObat}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-3 text-sm font-semibold text-white transition hover:brightness-110"
            >
              <Plus size={16} /> Tambah
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-muted">
            Tekan <b>Enter</b> atau klik <b>Tambah</b> untuk menambahkan item obat/suplemen penyerta.
          </p>

          {obatLainSuplemen.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {obatLainSuplemen.map((item, idx) => (
                <span
                  key={`${item}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-100 px-2.5 py-1 text-xs font-medium text-navy-900"
                >
                  {item}
                  <button
                    type="button"
                    onClick={() => removeObat(idx)}
                    aria-label={`Hapus ${item}`}
                    className="rounded p-0.5 hover:bg-sky-200/80"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <label htmlFor="interaksi-ditanam" className="mb-2 block text-sm font-semibold">
            Interaksi Obat yang Ditanam
          </label>
          <AutoResizeTextarea
            id="interaksi-ditanam"
            rows={3}
            value={interaksiDitanam}
            onChange={(e) => handleInteraksiChange(e.target.value)}
            placeholder="Contoh: Adsorben/Attapulgit menurunkan absorpsi obat oral lain jika diberikan bersamaan tanpa jeda waktu."
            className="w-full rounded-lg border border-transparent bg-sky-50 px-4 py-3 text-sm outline-none transition placeholder:text-muted/60 focus:border-navy-800 focus:bg-white focus:ring-4 focus:ring-navy-900/10"
          />
          <p className="mt-1.5 text-[11px] text-muted">
            {hasInteraksiText
              ? "Interaksi terdeteksi: penanda Interaksi Obat (DDI) otomatis aktif untuk kasus ini."
              : "Jika diisi, penanda Interaksi Obat (DDI) otomatis aktif. Jika dikosongkan, penanda otomatis nonaktif."}
          </p>
        </div>

        <CollapsibleGuide title="Panduan Pengisian Obat Penyerta & Interaksi Obat (DDI)" tone="amber" className="mt-2">
          <p className="text-amber-900/85">
            Bagian ini mengatur daftar obat/suplemen lain yang sedang dikonsumsi pasien sekaligus menanamkan skenario interaksi obat (<i>Drug-Drug Interaction</i>) jika diperlukan.
          </p>
          <ul className="mt-2 space-y-1.5 text-amber-900/85">
            <li>
              <b className="text-amber-950">Obat / Suplemen Penyerta:</b> Masukkan satu per satu obat rutin, suplemen, atau obat herbal yang dikonsumsi pasien (mis. <span className="italic">Warfarin 2 mg</span>, <span className="italic">Antasida</span>, <span className="italic">Suplemen zat besi</span>).
            </li>
            <li>
              <b className="text-amber-950">Interaksi Obat yang Ditanam:</b> Jelaskan pasangan obat, mekanisme/risiko klinisnya, dan manajemen yang benar (mis. tolak kombinasi atau beri jeda minum 2 jam). Mengisi kolom ini otomatis mengaktifkan penanda <b className="text-amber-950">Memuat DDI</b>.
            </li>
            <li>
              <b className="text-amber-950">Jika Tidak Ada DDI:</b> Biarkan kolom interaksi kosong agar sistem tidak mewajibkan skrining DDI pada kasus ini.
            </li>
          </ul>
          <GuideExample tone="amber">
            <ul className="list-disc space-y-1 pl-4 text-ink/85">
              <li><b>Obat Penyerta:</b> Warfarin 2 mg (1x1 malam), Vitamin D3 1000 IU.</li>
              <li><b>Interaksi Ditanam:</b> Ibuprofen (NSAID) + Warfarin → interaksi mayor yang meningkatkan risiko perdarahan saluran cerna dan memanjangkan INR; kombinasinya harus ditolak.</li>
            </ul>
          </GuideExample>
        </CollapsibleGuide>
      </div>
    </section>
  );
}