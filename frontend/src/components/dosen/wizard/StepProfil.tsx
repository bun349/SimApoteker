import { UiSelect } from "@/components/ui/UiSelect";
import { useId } from "react";
import { ChevronDown } from "lucide-react";
import {
  GAYA_BICARA,
  getMaxIterCount,
  getPengambilanIterOptions,
  JENIS_KELAMIN,
  KALIMAT_MAX,
  KATEGORI_KHUSUS,
  KATEGORI_USIA,
  KETENTUAN_ITER_OPSI,
  LITERASI,
  PERAN_KOMUNIKASI,
  STATUS_KUNJUNGAN_OPSI,
  type Step2Form,
} from "@/lib/wizard";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { AutoResizeTextarea } from "@/components/ui/AutoResizeTextarea";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-lg border border-transparent bg-sky-50 px-4 py-3 text-sm outline-none transition " +
  "placeholder:text-muted/60 focus:border-navy-800 focus:bg-white focus:ring-4 focus:ring-navy-900/10";
const lbl = "mb-2 block text-sm font-semibold";

function Section({ n, title, children }: { n: number | string; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <h2 className="flex items-center gap-3 font-serif text-base font-bold uppercase tracking-wide">
        <span className="grid h-7 w-7 place-items-center rounded-md bg-sky-100 text-sm text-navy-800">{n}</span>
        {title}
      </h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

// Select yang tetap menampilkan nilai lama di database walau tidak ada di daftar opsi
function Select({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const list = options.some((o) => o.value === value) || !value ? options : [{ value, label: value }, ...options];
  return (
    <div className="relative">
      <UiSelect hideChevron
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(field, "appearance-none pr-10")}
      >
        {!value && (
          <option value="" disabled>
            Pilih...
          </option>
        )}
        {list.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </UiSelect>
      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
    </div>
  );
}

interface Props {
  form: Step2Form;
  onChange: (patch: Partial<Step2Form>) => void;
  // Prop jenis diteruskan dari wizard utama untuk mengecek tipe kasus
  jenisSkenario: string;
}

export function StepProfil({ form, onChange, jenisSkenario }: Props) {
  const uid = useId();

  const isCustomGaya = !GAYA_BICARA.some((g) => g.value === form.gayaBicara) && form.gayaBicara !== "";

  // Cek tipe skenario (resep kronis / resep akut)
  const isResepKronis = jenisSkenario === "resep_kronis" || jenisSkenario === "RESEP KRONIS";
  const isResepAkut = jenisSkenario === "resep_akut" || jenisSkenario === "RESEP AKUT";

  const toggle = (key: string) =>
    onChange({
      kategori: form.kategori.includes(key) ? form.kategori.filter((k) => k !== key) : [...form.kategori, key],
    });

  const warnings = [
    form.kategori.includes("pediatri") &&
      ["Dewasa", "Lansia"].includes(form.kategoriUsia) &&
      "Kategori Pediatri wajib ditujukan untuk pasien Anak-anak atau Balita.",
    form.kategori.includes("geriatri") &&
      ["Balita", "Anak-anak", "Remaja", "Dewasa"].includes(form.kategoriUsia) &&
      "Kategori Geriatri khusus untuk pasien dengan usia Lansia (≥60 tahun).",
  ].filter(Boolean) as string[];

  // Opsi dropdown dinamis untuk Resep Kronis
  const UNIT_LAYANAN_OPSI = [
    { value: "Poli Jantung & Pembuluh Darah", label: "Poli Jantung & Pembuluh Darah" },
    { value: "Poli Penyakit Dalam", label: "Poli Penyakit Dalam" },
    { value: "Poli Anak", label: "Poli Anak" },
    { value: "Klinik Umum", label: "Klinik Umum" },
  ];

  const statusKunjunganOptions = STATUS_KUNJUNGAN_OPSI.map((v) => ({ value: v, label: v }));
  const ketentuanIterOptions = KETENTUAN_ITER_OPSI.map((v) => ({ value: v, label: v }));
  const pengambilanIterOptions = getPengambilanIterOptions(form.ketentuanIter).map((v) => ({
    value: v,
    label: v,
  }));
  const hasIter = getMaxIterCount(form.ketentuanIter) > 0;

  const handleKetentuanIterChange = (nextIter: string) => {
    const nextOptions = getPengambilanIterOptions(nextIter);
    const nextPengambilan =
      nextOptions.length === 0
        ? ""
        : nextOptions.includes(form.pengambilanSaatIni)
          ? form.pengambilanSaatIni
          : nextOptions[0];
    onChange({
      ketentuanIter: nextIter,
      pengambilanSaatIni: nextPengambilan,
    });
  };

  return (
    <div className="space-y-5">
      {/* 1. Demografi & Riwayat Dasar */}
      <Section n={1} title="Demografi Pasien">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-nama`} className={lbl}>
              Nama Pasien <span className="text-red-600">*</span>
            </label>
            <input
              id={`${uid}-nama`}
              value={form.nama}
              maxLength={60}
              onChange={(e) => onChange({ nama: e.target.value })}
              placeholder="Contoh: Bpk. Budi Santoso"
              className={field}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-usia`} className={lbl}>
              Kategori Usia <span className="text-red-600">*</span>
            </label>
            <Select
              id={`${uid}-usia`}
              value={form.kategoriUsia}
              onChange={(v) => onChange({ kategoriUsia: v })}
              options={KATEGORI_USIA.map((u) => ({ value: u, label: u }))}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-jk`} className={lbl}>
              Jenis Kelamin <span className="text-red-600">*</span>
            </label>
            <Select
              id={`${uid}-jk`}
              value={form.jenisKelamin}
              onChange={(v) => onChange({ jenisKelamin: v })}
              options={JENIS_KELAMIN.map((j) => ({ value: j, label: j }))}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-peran`} className={lbl}>
              Peran Komunikasi <span className="text-red-600">*</span>
            </label>
            <Select
              id={`${uid}-peran`}
              value={form.peranKomunikasi}
              onChange={(v) => onChange({ peranKomunikasi: v })}
              options={PERAN_KOMUNIKASI.map((p) => ({ value: p, label: p }))}
            />
          </div>
        </div>

        <hr className="my-6 border-line" />

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-alergi`} className={lbl}>
              Riwayat Alergi
            </label>
            <input
              id={`${uid}-alergi`}
              value={form.riwayatAlergi}
              maxLength={160}
              onChange={(e) => onChange({ riwayatAlergi: e.target.value })}
              placeholder="Contoh: Alergi Penisilin / Udang, atau Tidak ada"
              className={field}
            />
            <p className="mt-1.5 text-[11px] text-muted">
              Kosongkan jika belum ada; otomatis disimpan sebagai &ldquo;Tidak ada&rdquo;.
            </p>
          </div>
          <div>
            <label htmlFor={`${uid}-penyerta`} className={lbl}>
              Kondisi Penyerta
            </label>
            <input
              id={`${uid}-penyerta`}
              value={form.kondisiPenyerta}
              maxLength={160}
              onChange={(e) => onChange({ kondisiPenyerta: e.target.value })}
              placeholder="Contoh: Riwayat gastritis / hipertensi, atau Tidak ada"
              className={field}
            />
            <p className="mt-1.5 text-[11px] text-muted">
              Kosongkan jika belum ada; otomatis disimpan sebagai &ldquo;Tidak ada&rdquo;.
            </p>
          </div>
        </div>

        <hr className="my-6 border-line" />

        <fieldset>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <legend className="text-sm font-semibold text-navy-900">
              Kategori Pasien Kondisi Khusus (Permenkes No. 73/2016)
              <span className="mt-0.5 block text-xs font-normal text-muted">
                Kriteria pasien prioritas konseling farmasi klinis (Pilih jika relevan dengan kasus):
              </span>
            </legend>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-gray-100 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-muted">
              Opsional
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {KATEGORI_KHUSUS.map((k) => {
              const on = form.kategori.includes(k.key);
              return (
                <label
                  key={k.key}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm transition",
                    on ? "border-navy-800/30 bg-sky-50 font-medium" : "border-line hover:bg-cream",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(k.key)}
                    className="h-4 w-4 shrink-0 accent-navy-900"
                  />
                  <span>
                    {k.label} {k.hint && <span className="text-xs text-muted">{k.hint}</span>}
                  </span>
                </label>
              );
            })}
          </div>

          {warnings.map((w) => (
            <p key={w} className="mt-3 text-xs font-medium text-amber-700">
              {w}
            </p>
          ))}
        </fieldset>

        <CollapsibleGuide title="Panduan Pengisian Demografi & Kondisi Khusus Pasien" className="mt-5">
          <p className="text-muted">
            Data demografi membentuk identitas pasien virtual sekaligus menjadi dasar skrining keamanan obat oleh mahasiswa.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Nama &amp; Peran Komunikasi:</b> Gunakan nama dengan sapaan yang natural (mis.{" "}
              <span className="italic">Bpk. Budi Santoso</span> atau <span className="italic">Ibu Rina</span>). Untuk pasien balita/anak-anak, pilih peran komunikasi sebagai <b className="text-ink">Orang Tua / Wali</b>.
            </li>
            <li>
              <b className="text-ink">Riwayat Alergi &amp; Kondisi Penyerta:</b> Isi secara spesifik jika menjadi kunci klinis kasus (mis. alergi penisilin, riwayat tukak lambung, hipertensi). Jika tidak ada, biarkan kosong agar tersimpan sebagai &ldquo;Tidak ada&rdquo;.
            </li>
            <li>
              <b className="text-ink">Kategori Kondisi Khusus:</b> Pilih kategori prioritas Permenkes No. 73/2016 yang relevan dan pastikan selaras dengan kategori usia (mis. <span className="italic">Pediatri</span> untuk Balita/Anak-anak, <span className="italic">Geriatri</span> untuk Lansia).
            </li>
          </ul>
          <GuideExample>
            <ul className="list-disc space-y-1 pl-4 text-ink/85">
              <li><b>Nama Pasien:</b> Bpk. Budi Santoso • <b>Usia:</b> Dewasa • <b>Jenis Kelamin:</b> Laki-laki • <b>Peran:</b> Pasien Langsung</li>
              <li><b>Riwayat Alergi:</b> Tidak ada • <b>Kondisi Penyerta:</b> Riwayat fibrilasi atrium &amp; gastritis ringan</li>
              <li><b>Kondisi Khusus:</b> Pasien dengan Obat Indeks Terapi Sempit (konsumsi warfarin rutin)</li>
            </ul>
          </GuideExample>
        </CollapsibleGuide>
      </Section>

      {/* 1.5. Konteks Pelayanan & Resep (KHUSUS RESEP KRONIS) */}
      {isResepKronis && (
        <Section n="!" title="Konteks Pelayanan & Legalitas (Khusus Resep Kronis)">
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <strong>Catatan:</strong> Informasi ini akan langsung terlihat oleh mahasiswa di halaman <i>Briefing Kasus</i>.
          </div>
          <div className="space-y-4">
            <div>
              <label htmlFor={`${uid}-unit`} className={lbl}>
                Asal Resep / Unit Pelayanan <span className="text-red-600">*</span>
              </label>
              <Select
                id={`${uid}-unit`}
                value={form.unitLayanan || ""}
                onChange={(v) => onChange({ unitLayanan: v })}
                options={UNIT_LAYANAN_OPSI}
              />
            </div>

            <div className={cn("grid gap-4", hasIter ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
              <div>
                <label htmlFor={`${uid}-status-kunjungan`} className={lbl}>
                  Status Kunjungan <span className="text-red-600">*</span>
                </label>
                <Select
                  id={`${uid}-status-kunjungan`}
                  value={form.statusKunjungan || ""}
                  onChange={(v) => onChange({ statusKunjungan: v })}
                  options={statusKunjunganOptions}
                />
              </div>

              <div>
                <label htmlFor={`${uid}-ketentuan-iter`} className={lbl}>
                  Ketentuan Pengulangan (Iter) <span className="text-red-600">*</span>
                </label>
                <Select
                  id={`${uid}-ketentuan-iter`}
                  value={form.ketentuanIter || ""}
                  onChange={handleKetentuanIterChange}
                  options={ketentuanIterOptions}
                />
              </div>

              {hasIter && (
                <div>
                  <label htmlFor={`${uid}-pengambilan-iter`} className={lbl}>
                    Pengambilan Saat Ini <span className="text-red-600">*</span>
                  </label>
                  <Select
                    id={`${uid}-pengambilan-iter`}
                    value={form.pengambilanSaatIni || ""}
                    onChange={(v) => onChange({ pengambilanSaatIni: v })}
                    options={pengambilanIterOptions}
                  />
                </div>
              )}
            </div>
          </div>

          <CollapsibleGuide title="Panduan Pengisian Konteks Pelayanan & Status Iter" tone="amber" className="mt-4">
            <p className="text-amber-900/85">
              Pemisahan Status Kunjungan, Ketentuan Iter, dan Pengambilan Saat Ini membantu mahasiswa menentukan strategi konseling serta edukasi sisa jatah tebus ulang secara tepat.
            </p>
            <ul className="mt-2 space-y-1.5 text-amber-900/85">
              <li>
                <b className="text-amber-950">Asal Resep / Unit Pelayanan:</b> Sesuaikan dengan diagnosis utama kasus (mis. <span className="italic">Poli Jantung &amp; Pembuluh Darah</span> atau <span className="italic">Poli Penyakit Dalam</span>).
              </li>
              <li>
                <b className="text-amber-950">Status Kunjungan:</b> Pilih jenis kunjungan pasien (<span className="italic">Pasien Baru</span>, <span className="italic">Rawat Jalan Rutin</span>, atau <span className="italic">Pasien Rujuk Balik (PRB)</span>).
              </li>
              <li>
                <b className="text-amber-950">Ketentuan Pengulangan (Iter) &amp; Pengambilan Saat Ini:</b> Dalam penulisan resep di Indonesia, <span className="italic">Iter 1x</span> berarti total 2x tebus (resep asli + pengulangan ke-1) dan <span className="italic">Iter 2x</span> berarti total 3x tebus. Jika posisi sudah di pengulangan terakhir, mahasiswa wajib mengedukasi pasien untuk kontrol ulang ke dokter.
              </li>
            </ul>
            <GuideExample tone="amber">
              <p className="italic text-ink/85">
                Asal Resep: <b>Poli Penyakit Dalam</b> • Status Kunjungan: <b>Pasien Rujuk Balik (PRB)</b> • Ketentuan Iter: <b>Iter 2x (total 3x tebus)</b> • Pengambilan Saat Ini: <b>Pengambilan Awal (Resep Asli / det orig)</b>.
              </p>
            </GuideExample>
          </CollapsibleGuide>
        </Section>
      )}

      {/* 2. Persona */}
      <Section n={isResepKronis ? 3 : 2} title="Persona & Gaya Komunikasi">
        <div className="grid gap-4 sm:grid-cols-2">
          {/* GAYA BICARA */}
          <div>
            <label htmlFor={`${uid}-gaya`} className={lbl}>
              Gaya Bicara Agen Virtual <span className="text-red-600">*</span>
            </label>

            <Select
              id={`${uid}-gaya`}
              value={isCustomGaya ? "LAINNYA" : form.gayaBicara}
              onChange={(v) => onChange({ gayaBicara: v === "LAINNYA" ? "" : v })}
              options={GAYA_BICARA}
            />

            {(isCustomGaya || form.gayaBicara === "") && (
              <div className="mt-3 animate-in fade-in slide-in-from-top-2">
                <input
                  type="text"
                  autoFocus
                  value={form.gayaBicara}
                  onChange={(e) => onChange({ gayaBicara: e.target.value })}
                  placeholder="Ketik deskripsi gaya bicara spesifik..."
                  className={cn(field, form.gayaBicara.trim() === "" && "border-red-400 focus:border-red-500")}
                />
                <p
                  className={cn(
                    "mt-1.5 text-[11px]",
                    form.gayaBicara.trim() === "" ? "text-red-600" : "text-muted",
                  )}
                >
                  {form.gayaBicara.trim() === ""
                    ? "Gaya bicara khusus tidak boleh kosong."
                    : "Deskripsi ini akan diinstruksikan langsung kepada AI Pasien Virtual."}
                </p>
              </div>
            )}
          </div>

          <div>
            <label htmlFor={`${uid}-lit`} className={lbl}>
              Tingkat Literasi Kesehatan <span className="text-red-600">*</span>
            </label>
            <Select
              id={`${uid}-lit`}
              value={form.literasi}
              onChange={(v) => onChange({ literasi: v })}
              options={LITERASI}
            />
          </div>
        </div>

        <CollapsibleGuide title="Panduan Pengisian Persona & Gaya Komunikasi Pasien" className="mt-4">
          <p className="text-muted">
            Pengaturan ini diteruskan langsung sebagai karakter peran kepada AI Pasien Virtual selama simulasi berlangsung.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Gaya Bicara Agen Virtual:</b> Pilih karakter yang sesuai tingkat kesulitan kasus—misalnya pasien yang <span className="italic">cemas</span> atau <span className="italic">terburu-buru</span> untuk melatih empati dan manajemen waktu mahasiswa. Jika memilih <b className="text-ink">Lainnya</b>, tulis deskripsi perilaku yang singkat dan konkret.
            </li>
            <li>
              <b className="text-ink">Tingkat Literasi Kesehatan:</b> Pasien dengan literasi rendah cenderung bingung terhadap istilah medis dan membutuhkan bahasa awam serta pengecekan pemahaman (<i>teach-back</i>) yang lebih kuat.
            </li>
          </ul>
          <GuideExample>
            <ul className="list-disc space-y-1 pl-4 text-ink/85">
              <li><b>Gaya Bicara:</b> Cemas / Khawatir (atau deskripsi khusus: <span className="italic">&ldquo;Agak terburu-buru karena sedang jam istirahat kerja, tetapi mau mendengarkan jika dijelaskan dengan tenang&rdquo;</span>)</li>
              <li><b>Literasi Kesehatan:</b> Rendah — pasien kurang memahami istilah medis seperti &ldquo;interaksi obat&rdquo; atau &ldquo;hipoglikemia&rdquo;.</li>
            </ul>
          </GuideExample>
        </CollapsibleGuide>
      </Section>

      {/* 3. Dialog awal */}
      {isResepAkut ? (
        <Section n={3} title="Alur Pembukaan Percakapan (Resep Akut)">
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm leading-relaxed text-navy-900">
            <p className="font-semibold">Tidak ada kalimat pembuka otomatis dari pasien.</p>
            <p className="mt-1 text-ink/85">
              Pada skenario <b>Resep Akut</b>, mahasiswa (apoteker) yang membuka percakapan terlebih dahulu setelah
              menerima salinan resep di loket — diawali sapaan, verifikasi <b>nama lengkap pasien</b>, pengakuan resep
              baru, dan <i>Three Prime Questions</i>.
            </p>
          </div>
          <CollapsibleGuide title="Panduan Alur Pembukaan Skenario Resep Akut" className="mt-4">
            <p className="text-muted">
              Anda tidak perlu menuliskan kalimat pembuka pada langkah ini. Pastikan rincian kop faskes, salinan resep, dan jawaban <i>Three Prime Questions</i> pada <b className="text-ink">Langkah 3</b> terisi jelas agar AI pasien dapat merespons sapaan dan verifikasi mahasiswa secara akurat.
            </p>
            <GuideExample label="Contoh alur pembukaan yang terjadi di simulasi:">
              <p className="italic text-ink/85">
                Mahasiswa menyapa pasien di loket, memverifikasi nama lengkap pasien sesuai salinan resep, mengonfirmasi bahwa resep baru saja diterima dari dokter, lalu mengajukan Three Prime Questions (kegunaan, cara pakai, dan harapan terapi).
              </p>
            </GuideExample>
          </CollapsibleGuide>
        </Section>
      ) : (
        <Section n={isResepKronis ? 4 : 3} title="Dialog Awal (Trigger Pertama)">
          <label htmlFor={`${uid}-kal`} className={lbl}>
            Kalimat Pembuka Pasien Virtual <span className="text-red-600">*</span>
          </label>
          <div className="relative">
            <AutoResizeTextarea
              id={`${uid}-kal`}
              rows={3}
              preventNewline
              maxLength={KALIMAT_MAX}
              value={form.kalimat}
              onChange={(e) => onChange({ kalimat: e.target.value.replace(/\r?\n/g, " ") })}
              placeholder="Contoh: Mbak, ada obat buat nyeri lutut? Saya biasa minum ibuprofen tapi belakangan lambung sering perih."
              className={cn(field, "pb-8")}
            />
            <span className="pointer-events-none absolute bottom-2.5 right-4 font-mono text-[11px] text-muted">
              {form.kalimat.length} / {KALIMAT_MAX} karakter
            </span>
          </div>

          <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-xl bg-sky-50 px-4 py-3.5 text-sm">
            <input
              type="checkbox"
              checked={form.memuatIk}
              onChange={(e) => onChange({ memuatIk: e.target.checked })}
              className="h-4 w-4 shrink-0 accent-navy-900"
            />
            <span className="flex-1 font-semibold">
              Kalimat ini memuat Informasi Kunci
              <span className="block text-xs font-normal text-muted">
                Pemetaan butir informasi kunci diatur di Langkah 4.
              </span>
            </span>
            {form.memuatIk && (
              <span className="whitespace-nowrap rounded-full bg-lime-700 px-3 py-1 text-[11px] font-semibold text-white">
                Terpetakan
              </span>
            )}
          </label>

          <CollapsibleGuide title="Panduan Penulisan Kalimat Pembuka Pasien" className="mt-4">
            <p className="text-muted">
              Tulis kalimat pembuka secara alami sebagaimana pasien menyapa apoteker di loket—cukup <b className="text-ink">1–2 kalimat singkat</b> yang menyampaikan tujuan kedatangan tanpa langsung membocorkan seluruh riwayat klinis.
            </p>
            <ul className="mt-2 space-y-1.5 text-muted">
              <li>
                <b className="text-ink">Jaga ruang penggalian:</b> Simpan informasi sensitif (seperti obat rutin, alergi, atau tanda bahaya) untuk digali mahasiswa di Langkah 3 &amp; 4.
              </li>
              <li>
                <b className="text-ink">Centang &ldquo;Memuat Informasi Kunci&rdquo;:</b> Aktifkan hanya jika kalimat pembuka ini memang sudah sengaja memuat fakta klinis penting yang harus langsung diperhatikan mahasiswa.
              </li>
            </ul>
            <GuideExample>
              <p className="italic text-ink/85">
                &ldquo;Permisi Mbak, saya mau beli ibuprofen satu strip buat nyeri lutut saya yang kambuh lagi. Kata tetangga obat itu paling cepat ngilangin nyerinya.&rdquo;
              </p>
              <p className="mt-1 text-[11px] text-muted">
                Catatan: Riwayat warfarin tidak langsung disebut di kalimat pembuka agar mahasiswa wajib menggali riwayat obat rutin terlebih dahulu.
              </p>
            </GuideExample>
          </CollapsibleGuide>
        </Section>
      )}
    </div>
  );
}
