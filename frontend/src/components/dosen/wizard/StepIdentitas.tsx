import { UiSelect } from "@/components/ui/UiSelect";
import { AutoResizeTextarea } from "@/components/ui/AutoResizeTextarea";
import { useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, ChevronDown, CircleAlert, Loader2, Plus, RotateCcw, Trash2, UserRound } from "lucide-react";
import { JENIS_META, jenisMeta } from "@/lib/skenario";
import {
  FOKUS_KIE_MAX,
  FORMULIR_DOKUMENTASI_OPTIONS,
  getDefaultDokumentasiConfig,
  getDefaultFokusKie,
  getDefaultInstruksiTugas,
  INSTRUKSI_TUGAS_MAX,
  JUDUL_MAX,
  KODE_MAX,
  parseFokusKiePoints,
  parseInstruksiTugasStructured,
  serializeFokusKiePoints,
  serializeInstruksiTugasStructured,
  type FormulirDokumentasiOption,
  type Step1Form,
} from "@/lib/wizard";
import type { KodeStatus } from "@/hooks/useKodeAvailability";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-lg border border-transparent bg-sky-50 px-4 py-3 text-sm outline-none transition " +
  "placeholder:text-muted/60 focus:border-navy-800 focus:bg-white focus:ring-4 focus:ring-navy-900/10";
const label = "mb-2 block text-sm font-semibold";

const hints: Partial<Record<KodeStatus, string>> = {
  format: "Gunakan huruf kapital dan angka dipisah tanda hubung, contoh: SW-02.",
  taken: "Kode ini sudah dipakai skenario lain.",
  error: "Gagal memeriksa ketersediaan kode. Coba lagi.",
};

interface Props {
  form: Step1Form;
  onChange: (patch: Partial<Step1Form>) => void;
  kodeStatus: KodeStatus;
  versi: string;
  beku: boolean;
  author: string;
  dateLabel: string;
  isLocked?: boolean; // <-- PROPS TAMBAHAN UNTUK MENGUNCI JENIS SKENARIO
  isRevision?: boolean;
}

export function StepIdentitas({ form, onChange, kodeStatus, versi, beku, author, dateLabel, isLocked, isRevision }: Props) {
  const bad = !isRevision && (kodeStatus === "format" || kodeStatus === "taken" || kodeStatus === "error");

  const [fokusItems, setFokusItems] = useState<string[]>(() => {
    const parsed = parseFokusKiePoints(form.fokusKie);
    return parsed.length > 0 ? parsed : [""];
  });

  const [peranApoteker, setPeranApoteker] = useState<string>(
    () => parseInstruksiTugasStructured(form.instruksiTugas, form.jenis).peran,
  );
  const [instruksiItems, setInstruksiItems] = useState<string[]>(
    () => parseInstruksiTugasStructured(form.instruksiTugas, form.jenis).poin,
  );

  // Sinkronkan bila form.fokusKie berubah dari luar (mis. memuat draf baru)
  useEffect(() => {
    const currentSerialized = serializeFokusKiePoints(fokusItems);
    const incomingSerialized = serializeFokusKiePoints(parseFokusKiePoints(form.fokusKie));
    if (currentSerialized !== incomingSerialized) {
      const parsed = parseFokusKiePoints(form.fokusKie);
      setFokusItems(parsed.length > 0 ? parsed : [""]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.fokusKie]);

  // Sinkronkan bila form.instruksiTugas atau kategori berubah dari luar
  useEffect(() => {
    const currentSerialized = serializeInstruksiTugasStructured(peranApoteker, instruksiItems);
    const parsedIncoming = parseInstruksiTugasStructured(form.instruksiTugas, form.jenis);
    const incomingSerialized = serializeInstruksiTugasStructured(
      parsedIncoming.peran,
      parsedIncoming.poin,
    );
    if (currentSerialized !== incomingSerialized) {
      setPeranApoteker(parsedIncoming.peran);
      setInstruksiItems(parsedIncoming.poin.length > 0 ? parsedIncoming.poin : [""]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.instruksiTugas, form.jenis]);

  const commitInstruksiStructured = (nextPeran: string, nextItems: string[]) => {
    const normalized = nextItems.length > 0 ? nextItems : [""];
    setPeranApoteker(nextPeran);
    setInstruksiItems(normalized);
    onChange({
      instruksiTugas: serializeInstruksiTugasStructured(nextPeran, normalized).slice(
        0,
        INSTRUKSI_TUGAS_MAX,
      ),
    });
  };

  const handlePeranChange = (rawVal: string) => {
    commitInstruksiStructured(rawVal.replace(/\r?\n/g, " "), instruksiItems);
  };

  const handleResetInstruksiDefault = () => {
    const def = getDefaultInstruksiTugas(form.jenis);
    commitInstruksiStructured(def.peran, [...def.poin]);
  };

  const handleInstruksiItemChange = (idx: number, rawVal: string) => {
    if (rawVal.includes("\n")) {
      const pasted = parseFokusKiePoints(rawVal);
      if (pasted.length > 1) {
        const next = [...instruksiItems];
        next.splice(idx, 1, ...pasted);
        commitInstruksiStructured(peranApoteker, next);
        return;
      }
    }
    const next = instruksiItems.map((item, i) => (i === idx ? rawVal.replace(/\r?\n/g, " ") : item));
    commitInstruksiStructured(peranApoteker, next);
  };

  const addInstruksiItem = () => {
    setInstruksiItems((prev) => [...prev, ""]);
  };

  const removeInstruksiItem = (idx: number) => {
    const next = instruksiItems.filter((_, i) => i !== idx);
    commitInstruksiStructured(peranApoteker, next);
  };

  const instruksiCharCount = serializeInstruksiTugasStructured(peranApoteker, instruksiItems).length;

  const commitFokusItems = (next: string[]) => {
    const normalized = next.length > 0 ? next : [""];
    setFokusItems(normalized);
    onChange({ fokusKie: serializeFokusKiePoints(normalized).slice(0, FOKUS_KIE_MAX) });
  };

  const handleFokusItemChange = (idx: number, rawVal: string) => {
    // Jika dosen menempel (paste) teks multi-baris, otomatis pecah menjadi beberapa poin
    if (rawVal.includes("\n")) {
      const pasted = parseFokusKiePoints(rawVal);
      if (pasted.length > 1) {
        const next = [...fokusItems];
        next.splice(idx, 1, ...pasted);
        commitFokusItems(next);
        return;
      }
    }
    const next = fokusItems.map((item, i) => (i === idx ? rawVal.replace(/\r?\n/g, " ") : item));
    commitFokusItems(next);
  };

  const addFokusItem = () => {
    setFokusItems((prev) => [...prev, ""]);
  };

  const removeFokusItem = (idx: number) => {
    const next = fokusItems.filter((_, i) => i !== idx);
    commitFokusItems(next);
  };

  const handleApplyFokusDefault = () => {
    commitFokusItems([...getDefaultFokusKie(form.jenis)]);
  };

  const fokusCharCount = form.fokusKie.length;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]">
        {/* Kode */}
        <div>
          <label htmlFor="kode" className={label}>Kode Skenario <span className="text-red-600">*</span></label>
          <div className="relative">
            <input
              id="kode"
              value={form.kode}
              maxLength={KODE_MAX}
              disabled={isRevision}
              onChange={(e) => onChange({ kode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })}
              placeholder="SW-02"
              aria-invalid={bad}
              className={cn(
                field,
                "pr-10 font-mono",
                bad && "border-red-400",
                isRevision && "cursor-not-allowed bg-gray-100 text-muted opacity-80",
              )}
            />
            <span className="absolute inset-y-0 right-3 grid place-items-center">
              {(isRevision || kodeStatus === "ok") && <CheckCircle2 size={17} className="text-lime-700" />}
              {!isRevision && kodeStatus === "checking" && <Loader2 size={16} className="animate-spin text-muted" />}
              {bad && <CircleAlert size={17} className="text-red-500" />}
            </span>
          </div>
          {isRevision && (
            <p className="mt-1 text-[11px] text-muted">
              Kode skenario dikunci pada draf revisi agar tetap tersambung dengan versi sebelumnya.
            </p>
          )}
        </div>

        {/* Jenis */}
        <div>
          <label htmlFor="jenis" className={label}>Jenis Skenario <span className="text-red-600">*</span></label>
          <div className="relative">
            <UiSelect hideChevron
              id="jenis"
              value={form.jenis}
              onChange={(e) => {
                const nextJenis = e.target.value;
                const docDefault = getDefaultDokumentasiConfig(nextJenis);
                onChange({
                  jenis: nextJenis,
                  wajibDokumentasi: docDefault.wajibDokumentasi,
                  formulirDokumentasi: docDefault.formulirDokumentasi,
                });
              }}
              disabled={isLocked} // <-- PENGUNCI DIAKTIFKAN DI SINI
              className={cn(
                field, 
                "appearance-none pr-10",
                isLocked && "cursor-not-allowed bg-gray-100 text-muted opacity-80"
              )}
            >
              <option value="" disabled>Pilih jenis...</option>
              {Object.keys(JENIS_META).map((k) => (
                <option key={k} value={k}>{jenisMeta(k).label}</option>
              ))}
            </UiSelect>
            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
          </div>
          {isLocked && <p className="mt-1 text-[11px] text-muted">Jenis kasus tidak dapat diubah setelah draf dibuat.</p>}
        </div>

        {/* Versi (Format diperbaiki) */}
        <div>
          <span className={label}>Versi Skenario</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-gold-100 px-3 py-2 text-xs font-semibold text-amber-800">
            v{versi} • {beku ? "Beku" : "Belum Beku"}
          </span>
        </div>
      </div>

      {!isRevision && hints[kodeStatus] && <p className="-mt-3 text-xs text-red-600">{hints[kodeStatus]}</p>}

      <CollapsibleGuide title="Panduan Pengisian Kode & Jenis Skenario" className="-mt-2">
        <p className="text-muted">
          Gunakan kode unik yang konsisten agar memudahkan pengelompokan di Bank Kasus, serta pilih jenis skenario yang paling sesuai dengan alur konseling.
        </p>
        <ul className="mt-2 space-y-1.5 text-muted">
          <li>
            <b className="text-ink">Format Kode Skenario:</b> Gunakan prefiks kategori diikuti nomor urut, misalnya{" "}
            <span className="font-mono text-ink">SW-01</span> (Swamedikasi),{" "}
            <span className="font-mono text-ink">RA-01</span> (Resep Akut), atau{" "}
            <span className="font-mono text-ink">RK-01</span> (Resep Kronis).
          </li>
          <li>
            <b className="text-ink">Jenis Skenario:</b> Menentukan struktur formulir klinis di Langkah 3 dan alur pembukaan dialog di Langkah 2. Setelah draf dibuat, jenis skenario akan dikunci agar struktur data tetap konsisten.
          </li>
        </ul>
        <GuideExample>
          <ul className="list-disc space-y-1 pl-4 text-ink/85">
            <li><b>Swamedikasi:</b> Kode <span className="font-mono">SW-02</span> • Jenis <span className="italic">Swamedikasi</span></li>
            <li><b>Resep Akut:</b> Kode <span className="font-mono">RA-01</span> • Jenis <span className="italic">Resep Akut</span></li>
            <li><b>Resep Kronis:</b> Kode <span className="font-mono">RK-03</span> • Jenis <span className="italic">Resep Kronis</span></li>
          </ul>
        </GuideExample>
      </CollapsibleGuide>

      {/* Judul */}
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <label htmlFor="judul" className="text-sm font-semibold">
            Judul Skenario Kasus Klinis <span className="text-red-600">*</span>
          </label>
          <span className="text-xs text-muted">{form.judul.length} / {JUDUL_MAX} Karakter</span>
        </div>
        <AutoResizeTextarea
          id="judul"
          rows={1}
          preventNewline
          maxLength={JUDUL_MAX}
          value={form.judul}
          onChange={(e) => onChange({ judul: e.target.value.replace(/\r?\n/g, " ") })}
          placeholder="Contoh: ISPA Anak (Sirup Kering Antibiotik)"
          className={field}
        />
        <CollapsibleGuide title="Panduan Penulisan Judul Skenario">
          <p className="text-muted">
            Tidak perlu menuliskan kategori skenario (misalnya “KIE Resep Akut”) di judul karena sudah dipilih pada Jenis Skenario.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Kasus banyak obat / kronis / interaksi obat (DDI):</b> Sebutkan kondisi utama atau temanya saja.{" "}
              <span className="italic">Contoh: Hipertensi &amp; Diabetes Melitus (Polifarmasi) atau Terapi Penyakit Jantung &amp; Interaksi Obat</span>
            </li>
            <li>
              <b className="text-ink">Kasus dengan sediaan khusus (1 obat utama):</b> Jika inti pembelajarannya ada pada cara pakai sediaan tertentu, cukup sebutkan jenis sediaannya, bukan daftar nama obatnya.{" "}
              <span className="italic">Contoh: ISPA Anak (Sirup Kering Antibiotik) atau Asma Dewasa (Penggunaan Inhaler)</span>
            </li>
            <li>
              <b className="text-ink">Kasus swamedikasi / keluhan akut:</b> Cukup sebutkan keluhan dan profil singkatnya.{" "}
              <span className="italic">Contoh: Diare Akut pada Dewasa atau Nyeri Lambung &amp; Keluhan Maag</span>
            </li>
          </ul>
        </CollapsibleGuide>
      </div>

      {/* Instruksi Tugas (Peran Apoteker + Poin Pastikan Anda Mencakup) */}
      <div className="space-y-4 rounded-xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <label className="text-sm font-semibold text-navy-900">
              Instruksi Tugas{" "}
              <span className="text-xs font-normal text-navy-800">
                (Tampil di kartu &ldquo;Tugas Anda&rdquo; sebelum simulasi)
              </span>
            </label>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleResetInstruksiDefault}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:bg-slate-50 hover:text-navy-900"
            >
              <RotateCcw size={12} /> Muat Default {form.jenis || "Kategori"}
            </button>
            <span className="shrink-0 text-xs text-muted">
              {instruksiCharCount} / {INSTRUKSI_TUGAS_MAX} Karakter
            </span>
          </div>
        </div>

        {/* Peran Apoteker (Default terisi penuh agar dosen tinggal ubah bagian tertentu) */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-ink">
            Peran Apoteker <span className="font-normal text-muted">(sesuaikan nama pasien &amp; keluhan)</span>
          </label>
          <AutoResizeTextarea
            rows={2}
            preventNewline
            value={peranApoteker}
            onChange={(e) => handlePeranChange(e.target.value)}
            placeholder="Anda apoteker di apotek yang melayani pasien..."
            className={cn(field, "py-2.5")}
          />
        </div>

        {/* Poin "Pastikan Anda Mencakup" */}
        <div>
          <p className="mb-2 text-xs font-semibold text-ink">
            Pastikan Anda Mencakup{" "}
            <span className="font-normal text-muted">(poin default dapat dihapus, diubah, atau ditambah)</span>
          </p>
          <div className="space-y-2">
            {instruksiItems.map((poin, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span className="mt-2.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-navy-900/10 text-[11px] font-bold text-navy-900">
                  {idx + 1}
                </span>
                <AutoResizeTextarea
                  rows={1}
                  preventNewline
                  value={poin}
                  onChange={(e) => handleInstruksiItemChange(idx, e.target.value)}
                  placeholder={`Poin ${idx + 1} — Tulis cakupan KIE yang perlu diperhatikan...`}
                  className={cn(field, "py-2.5")}
                />
                {instruksiItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeInstruksiItem(idx)}
                    aria-label={`Hapus poin cakupan ${idx + 1}`}
                    className="mt-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-white text-muted transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addInstruksiItem}
            disabled={instruksiCharCount >= INSTRUKSI_TUGAS_MAX}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-navy-900/30 bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={14} /> Tambah Poin Cakupan
          </button>
        </div>

        <CollapsibleGuide title="Panduan Penulisan Instruksi Tugas (Lembar Brief Mahasiswa)">
          <p className="text-muted">
            Isian <b className="text-ink">Peran Apoteker</b> dan daftar{" "}
            <b className="text-ink">Pastikan Anda Mencakup</b> otomatis terisi sesuai kategori kasus
            yang dipilih. Dosen cukup menyesuaikan bagian spesifik kasus (seperti nama pasien atau
            keluhan) serta menghapus/menambah poin sesuai kebutuhan tanpa membocorkan kunci jawaban.
          </p>
        </CollapsibleGuide>
      </div>

      {/* Fokus KIE (Per Poin · Untuk Dosen & Pasca-Sesi) */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label className="text-sm font-semibold">
            Fokus KIE (Per Poin){" "}
            <span className="text-xs font-normal text-amber-800">(Untuk dosen &amp; tampil pasca-sesi · tidak ditampilkan sebelum simulasi)</span>
          </label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleApplyFokusDefault}
              title={`Isi dengan template default Fokus KIE untuk ${form.jenis || "Swamedikasi"}`}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:bg-slate-50 hover:text-navy-900"
            >
              <RotateCcw size={12} /> Gunakan Template Default
            </button>
            <span className="shrink-0 text-xs text-muted">{fokusCharCount} / {FOKUS_KIE_MAX} Karakter</span>
          </div>
        </div>

        <div className="space-y-2">
          {fokusItems.map((poin, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <span className="mt-2.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-navy-900/10 text-[11px] font-bold text-navy-900">
                {idx + 1}
              </span>
              <AutoResizeTextarea
                rows={1}
                preventNewline
                value={poin}
                onChange={(e) => handleFokusItemChange(idx, e.target.value)}
                placeholder={
                  idx === 0
                    ? "Poin 1 — Misal: Menggali riwayat keluhan, obat rutin, dan alergi sebelum merekomendasikan obat."
                    : `Poin ${idx + 1} — Tulis kompetensi klinis inti kasus ini...`
                }
                className={cn(field, "py-2.5")}
              />
              {fokusItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeFokusItem(idx)}
                  aria-label={`Hapus poin Fokus KIE ${idx + 1}`}
                  className="mt-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-white text-muted transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={addFokusItem}
          disabled={fokusCharCount >= FOKUS_KIE_MAX}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-navy-900/30 bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus size={14} /> Tambah Poin Fokus KIE
        </button>

        <CollapsibleGuide title="Panduan Penulisan Fokus KIE (Kompetensi Klinis Inti · Per Poin)" tone="amber">
          <p className="text-amber-900/85">
            Uraikan target kompetensi klinis inti dari kasus ini dalam bentuk <b className="text-amber-950">poin-poin ringkas</b> (penggalian risiko, deteksi interaksi/masalah obat, keputusan terapi aman, dan edukasi tanda bahaya). Bagian ini hanya dilihat oleh dosen pada Bank Kasus serta muncul sebagai rujukan belajar pasca-sesi di Rapor mahasiswa.
          </p>
          <div className="mt-2 rounded-lg border border-amber-200/70 bg-white/85 p-2.5 text-muted">
            <p className="font-semibold text-ink">Contoh pengisian per poin:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink/85">
              <li>Menggali riwayat keluhan, obat rutin, dan alergi sebelum memberikan rekomendasi obat.</li>
              <li>Mendeteksi dan mencegah interaksi obat mayor antara ibuprofen (NSAID) dengan warfarin (risiko perdarahan).</li>
              <li>Memberikan keputusan akhir yang aman: menolak ibuprofen, menyarankan terapi non-farmakologis (istirahat/kompres) atau alternatif parasetamol maksimal 2.000 mg/hari selama maksimal 3 hari bila perlu, serta merujuk ke dokter.</li>
              <li>Menegaskan agar pasien tidak menghentikan warfarin sendiri dan mengedukasi tanda bahaya perdarahan (memar spontan, gusi berdarah, BAB hitam) serta kapan harus segera ke dokter.</li>
            </ul>
          </div>
        </CollapsibleGuide>
      </div>

      {/* Pengaturan Dokumentasi Kefarmasian (Permenkes No. 73/2016) */}
      <div className="space-y-4 rounded-xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-navy-900">
              Pengaturan Formulir Dokumentasi (Permenkes No. 73/2016)
            </p>
            <p className="mt-0.5 text-xs text-muted">
              Atur apakah mahasiswa wajib mengisi dokumentasi pasca-simulasi dan pilih formulir yang digunakan.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-slate-50 px-3 py-2 text-xs font-semibold text-navy-900">
            <input
              type="checkbox"
              checked={form.wajibDokumentasi}
              onChange={(e) => {
                const enabled = e.target.checked;
                if (!enabled) {
                  onChange({ wajibDokumentasi: false, formulirDokumentasi: [] });
                } else {
                  const fallback =
                    form.formulirDokumentasi.length > 0
                      ? form.formulirDokumentasi
                      : getDefaultDokumentasiConfig(form.jenis).formulirDokumentasi.length > 0
                        ? getDefaultDokumentasiConfig(form.jenis).formulirDokumentasi
                        : (["Formulir 7"] as FormulirDokumentasiOption[]);
                  onChange({ wajibDokumentasi: true, formulirDokumentasi: fallback });
                }
              }}
              className="h-4 w-4 rounded accent-navy-900"
            />
            <span>Aktifkan Formulir Dokumentasi ({form.wajibDokumentasi ? "Ya" : "Tidak"})</span>
          </label>
        </div>

        {form.wajibDokumentasi ? (
          <div className="space-y-2.5 border-t border-line pt-3">
            <p className="text-xs font-semibold text-ink">
              Pilih Formulir Dokumentasi yang Wajib Diisi Mahasiswa:
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {FORMULIR_DOKUMENTASI_OPTIONS.map((opt) => {
                const checked = form.formulirDokumentasi.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition",
                      checked
                        ? "border-navy-900 bg-sky-50/70"
                        : "border-line bg-white hover:bg-slate-50",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...form.formulirDokumentasi, opt.value]
                          : form.formulirDokumentasi.filter((x) => x !== opt.value);
                        onChange({ formulirDokumentasi: next });
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded accent-navy-900"
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-navy-900">{opt.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">
                        {opt.desc}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            {form.formulirDokumentasi.length === 0 && (
              <p className="text-xs font-medium text-amber-800">
                Pilih minimal satu formulir (Formulir 5 atau Formulir 7) agar mahasiswa dapat mengisi dokumentasi.
              </p>
            )}
          </div>
        ) : (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-muted">
            Dokumentasi nonaktif: mahasiswa akan langsung diarahkan ke halaman hasil/rapor setelah sesi simulasi selesai.
          </p>
        )}
      </div>

      {/* Penyusun & tanggal (hanya baca) */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={label}>Penyusun / Asesor Penanggung Jawab <span className="text-red-600">*</span></label>
          <div className="relative">
            <UserRound size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input readOnly value={author} className={cn(field, "cursor-default pl-10")} />
          </div>
          <p className="mt-1.5 text-xs text-muted">Tercatat sebagai Dosen Penyusun Utama</p>
        </div>
        <div>
          <label className={label}>Tanggal Penyusunan <span className="text-red-600">*</span></label>
          <div className="relative">
            <CalendarDays size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input readOnly value={dateLabel} className={cn(field, "cursor-default pl-10")} />
          </div>
          <p className="mt-1.5 text-xs text-muted">Waktu Indonesia Barat (WIB)</p>
        </div>
      </div>
    </div>
  );
}
