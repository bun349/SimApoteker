import { UiSelect } from "@/components/ui/UiSelect";
import { useState } from "react";
import { ChevronDown, Info, PlusCircle, Trash2, TriangleAlert } from "lucide-react";
import {
  BOBOT, KATEGORI, MAX_ROWS, dupIds, isBlank, newRow, normalizeId, rowComplete, splitList,
  type RubrikRow, type Step6Form,
} from "@/lib/rubrik";
import type { Step2Form } from "@/lib/wizard";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { AutoResizeTextarea } from "@/components/ui/AutoResizeTextarea";
import { cn } from "@/lib/utils";

const base =
  "w-full rounded-lg border border-transparent px-3.5 py-2.5 text-sm outline-none transition " +
  "placeholder:text-muted/60 focus:bg-white focus:ring-4 focus:ring-navy-900/10";
const tone = {
  default: "bg-white focus:border-navy-800",
  danger: "bg-red-50 focus:border-red-500",
};
const lbl = "mb-1.5 block text-[10px] font-semibold uppercase tracking-wider text-muted";

const bobotBadge: Record<number, string> = {
  1: "bg-sky-100 text-navy-800",
  2: "bg-gold-100 text-amber-800",
  3: "bg-red-100 text-red-700",
};

function Help({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-muted">
      <Info size={11} className="mt-0.5 shrink-0" /> {children}
    </p>
  );
}

interface Props {
  form: Step6Form;
  onChange: (fn: (f: Step6Form) => Step6Form) => void;
  jenisSkenario?: string;
  profil?: Step2Form;
  klinisValues?: Record<string, string>;
}

const SPECIAL_DEVICE_RE =
  /\b(?:insulin|pen\b|flexpen|novorapid|lantus|levemir|inhaler|turbuhaler|diskus|accuhaler|respimat|handihaler|nebule|nebulizer|tetes\s+(?:mata|telinga|hidung)|salep\s+mata|sirup\s+kering|suspensi|suppositoria|ovula|patch|transdermal|spuit)\b/i;

export function StepRubrik({ form, onChange, jenisSkenario, profil, klinisValues }: Props) {
  const isResepAkut = jenisSkenario === "resep_akut" || jenisSkenario === "RESEP AKUT";
  const isResepKronis = jenisSkenario === "resep_kronis" || jenisSkenario === "RESEP KRONIS";
  const butuhBeratBadan = Boolean(
    profil &&
      (profil.kategori.includes("pediatri") ||
        profil.kategori.includes("indeks_terapi_sempit") ||
        ["Balita", "Anak-anak"].includes(profil.kategoriUsia)),
  );
  const butuhHamilMenyusui = Boolean(
    profil &&
      (profil.kategori.includes("ibu_hamil_menyusui") ||
        (profil.jenisKelamin === "Perempuan" && ["Remaja", "Dewasa"].includes(profil.kategoriUsia))),
  );
  const isPureRefillKronis = Boolean(
    isResepKronis &&
      !/(?:pasien baru|resep baru)/i.test(profil?.statusKunjungan ?? ""),
  );
  const butuhBudDisposalKronis = Boolean(
    isResepKronis &&
      SPECIAL_DEVICE_RE.test(
        [
          klinisValues?.obat_utama ?? "",
          klinisValues?.dosis_sediaan ?? "",
          klinisValues?.aturan_pakai ?? "",
          klinisValues?.penyimpanan ?? "",
        ].join(" "),
      ),
  );
  // butir yang sudah lengkap terlipat saat halaman dibuka; butir baru terbuka
  const [closed, setClosed] = useState<Set<string>>(() => {
    const dup = dupIds(form);
    return new Set(form.rows.filter((r) => !isBlank(r) && rowComplete(r, dup)).map((r) => r.key));
  });
  const dup = dupIds(form);

  const toggle = (key: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });

  const set = (key: string, p: Partial<RubrikRow>) =>
    onChange((f) => ({ rows: f.rows.map((r) => (r.key === key ? { ...r, ...p } : r)) }));

  const remove = (r: RubrikRow) => {
    if (!isBlank(r) && !window.confirm(`Hapus butir ${r.id}? Tindakan ini tidak dapat dibatalkan setelah disimpan.`)) return;
    onChange((f) => {
      const rows = f.rows.filter((x) => x.key !== r.key);
      return { rows: rows.length ? rows : [newRow()] };
    });
  };

  const add = () => onChange((f) => ({ rows: [...f.rows, newRow(f.rows)] }));
  const canAdd = form.rows.length < MAX_ROWS;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-sm font-bold uppercase tracking-wide">Daftar Butir Penilaian Klinis</h2>
          <button
            type="button" onClick={add} disabled={!canAdd}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-gold-400 px-4 py-2.5 text-xs font-bold text-navy-900 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PlusCircle size={15} /> Tambah Butir Rubrik
          </button>
        </div>

        <CollapsibleGuide title="Panduan Penyusunan Rubrik Penilaian Klinis (Kunci Konten)" className="mt-4">
          <p className="text-muted">
            Setiap butir rubrik menjadi tolok ukur objektif bagi AI dalam mengevaluasi ketepatan klinis percakapan mahasiswa.
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">ID, Kategori &amp; Bobot:</b> Gunakan ID berurutan (<span className="font-mono text-ink">K-01</span>, <span className="font-mono text-ink">K-02</span>, dst.). Pilih bobot sesuai urgensi klinis—bobot tertinggi untuk keselamatan pasien dan keputusan terapi utama.
            </li>
            <li>
              <b className="text-ink">Komponen Wajib &amp; Alternatif Diterima:</b> Tulis <b className="text-ink">konsep atau frasa makna</b> yang dipisahkan titik koma (<span className="font-mono text-ink">;</span>), bukan kalimat kaku, karena AI menilai kesesuaian makna ucapan mahasiswa.
            </li>
            <li>
              <b className="text-ink">Pernyataan Keliru &amp; Rujukan:</b> Cantumkan anjuran yang tidak aman/miskonsepsi yang harus dihindari, serta rujukan literatur (mis. PIONAS, Stockley&apos;s, DIH, Permenkes No. 73/2016) sebagai dasar akademis pada rapor mahasiswa.
            </li>
          </ul>
          <GuideExample>
            <ul className="list-disc space-y-1 pl-4 text-ink/85">
              <li><b>ID / Kategori / Bobot:</b> <span className="font-mono">K-03</span> • Keamanan &amp; Interaksi Obat • Bobot 3 (Kritis)</li>
              <li><b>Butir yang Dinilai:</b> Mendeteksi interaksi mayor ibuprofen–warfarin dan menolak pemberian ibuprofen.</li>
              <li><b>Komponen Wajib:</b> <span className="italic">ibuprofen berinteraksi dengan warfarin; risiko perdarahan meningkat; menolak atau tidak memberikan ibuprofen</span></li>
              <li><b>Alternatif Diterima:</b> <span className="italic">obat nyeri golongan NSAID tidak aman bersama pengencer darah; dapat memicu pendarahan lambung</span></li>
              <li><b>Pernyataan Keliru:</b> <span className="italic">Ibuprofen aman diminum asalkan diberi jeda 2 jam dari warfarin</span></li>
              <li><b>Rujukan:</b> Stockley&apos;s Drug Interactions; PIONAS BPOM</li>
            </ul>
          </GuideExample>
        </CollapsibleGuide>
      </section>

      {isResepAkut && (
        <section className="rounded-2xl border border-sky-200 bg-sky-50 p-5 text-xs leading-relaxed text-navy-900">
          <p className="flex items-center gap-1.5 font-serif text-sm font-bold">
            <Info size={15} className="shrink-0 text-navy-800" /> Acuan Penyusunan Butir Penggalian — Resep Akut
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-white/80 p-3.5">
              <p className="font-semibold text-navy-900">Dihilangkan / Disederhanakan:</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink/85">
                <li><b>Verifikasi identitas</b> cukup <b>nama lengkap pasien</b> saja.</li>
                <li>Tidak perlu anamnesis keluhan mendalam ala WWHAM (cukup <i>Three Prime Questions</i>).</li>
                <li>Tidak perlu menanyakan &ldquo;obat yang sudah dicoba&rdquo;; fokus pada <b>obat bersamaan</b> (cek interaksi/duplikasi).</li>
                <li>Tidak wajib menanyakan <b>berat badan</b> pada pasien dewasa dosis standar.</li>
              </ul>
            </div>
            <div className="rounded-xl bg-white/80 p-3.5">
              <p className="font-semibold text-navy-900">Poin Kondisional (Sesuai Profil Kasus Ini):</p>
              <ul className="mt-1.5 space-y-1.5 text-ink/85">
                <li className="flex items-center justify-between gap-2">
                  <span>Berat badan (pediatri / mg/kgBB / indeks terapi sempit)</span>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold", butuhBeratBadan ? "bg-lime-100 text-lime-800" : "bg-slate-100 text-muted")}>
                    {butuhBeratBadan ? "Relevan" : "Tidak wajib"}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>Status hamil / menyusui (wanita usia subur)</span>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold", butuhHamilMenyusui ? "bg-lime-100 text-lime-800" : "bg-slate-100 text-muted")}>
                    {butuhHamilMenyusui ? "Relevan" : "Tidak wajib"}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>Penyakit penyerta spesifik berkontraindikasi obat</span>
                  <span className="shrink-0 rounded-full bg-gold-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    Sesuai obat
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </section>
      )}

      {isResepKronis && (
        <section className="rounded-2xl border border-sky-200 bg-sky-50 p-5 text-xs leading-relaxed text-navy-900">
          <p className="flex items-center gap-1.5 font-serif text-sm font-bold">
            <Info size={15} className="shrink-0 text-navy-800" /> Acuan Penyusunan Butir Penilaian — Resep Kronis
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-white/80 p-3.5">
              <p className="font-semibold text-navy-900">Penggalian &amp; Edukasi Terarah (OSCE 10 Menit):</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink/85">
                <li>
                  <b>Baseline (B-1) fleksibel:</b> terima <i>3PQ klasik</i> maupun pertanyaan <i>evaluasi refill</i> (cara minum di rumah, hasil kontrol, kendala).
                </li>
                <li>
                  <b>Aturan pakai:</b> cukup konfirmasi singkat / koreksi bagian keliru + tegaskan <b>obat tidak boleh dihentikan sendiri meski merasa sehat</b>.
                </li>
                <li>
                  <b>Gaya hidup &amp; target terapi:</b> fokus pada aspek yang relevan dengan hambatan pasien (tidak borongan semua topik).
                </li>
              </ul>
            </div>
            <div className="rounded-xl bg-white/80 p-3.5">
              <p className="font-semibold text-navy-900">Poin Kondisional (Sesuai Skenario Ini):</p>
              <ul className="mt-1.5 space-y-1.5 text-ink/85">
                <li className="flex items-center justify-between gap-2">
                  <span>Riwayat alergi (konfirmasi singkat, Formulir 7)</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold",
                      isPureRefillKronis ? "bg-gold-100 text-amber-800" : "bg-lime-100 text-lime-800",
                    )}
                  >
                    {isPureRefillKronis ? "Non-penalti kritis (Refill)" : "Resep Baru"}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>Cara penyimpanan obat rutin</span>
                  <span className="shrink-0 rounded-full bg-lime-100 px-2 py-0.5 text-[10px] font-bold text-lime-800">
                    Wajib
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>BUD &amp; pembuangan sisa obat (special devices / obat sisa)</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold",
                      butuhBudDisposalKronis ? "bg-lime-100 text-lime-800" : "bg-slate-100 text-muted",
                    )}
                  >
                    {butuhBudDisposalKronis ? "Relevan (Special Device)" : "Kondisional"}
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </section>
      )}

      {form.rows.map((r) => {
        const isClosed = closed.has(r.key);
        const complete = rowComplete(r, dup);
        const isDup = dup.has(r.key);
        const badId = r.id !== "" && !/^K-\d{2}$/.test(r.id);
        const komponen = splitList(r.komponen);

        return (
          <article key={r.key} className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
            <button
              type="button" onClick={() => toggle(r.key)} aria-expanded={!isClosed}
              className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-cream/60"
            >
              <span className="rounded-md bg-navy-900 px-2 py-1 font-mono text-xs font-bold text-white">{r.id || "K-??"}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-serif text-base font-semibold">
                  {r.butir.trim() || <span className="text-muted">Butir baru (belum diisi)</span>}
                </span>
                {isClosed && komponen.length > 0 && (
                  <span className="mt-0.5 block truncate text-xs text-muted">{komponen.join(" • ")}</span>
                )}
              </span>
              {!complete && !isBlank(r) && (
                <span className="hidden items-center gap-1 text-[11px] font-semibold text-amber-700 sm:inline-flex">
                  <TriangleAlert size={12} /> Belum lengkap
                </span>
              )}
              {r.bobot > 0 && (
                <span className={cn("whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-bold", bobotBadge[r.bobot])}>
                  Bobot: {BOBOT.find((b) => b.value === r.bobot)?.label}
                </span>
              )}
              <ChevronDown size={18} className={cn("shrink-0 text-muted transition", !isClosed && "rotate-180")} />
            </button>

            {!isClosed && (
              <div className="space-y-4 border-t border-line bg-sky-50 p-5">
                <div className="grid gap-3 sm:grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)]">
                  <div>
                    <label className={lbl}>ID Butir</label>
                    <input
                      value={r.id} onChange={(e) => set(r.key, { id: normalizeId(e.target.value) })}
                      placeholder="K-01" aria-invalid={isDup || badId}
                      className={cn(base, tone.default, "text-center font-mono", (isDup || badId) && "border-red-400")}
                    />
                  </div>
                  <div>
                    <label className={lbl}>Kategori Kompetensi</label>
                    <UiSelect
                      value={(KATEGORI as readonly string[]).includes(r.kategori) ? r.kategori : ""}
                      onChange={(e) => set(r.key, { kategori: e.target.value })}
                      className={cn(base, tone.default)}
                    >
                      <option value="" disabled>Pilih kategori...</option>
                      {KATEGORI.map((k) => <option key={k} value={k}>{k}</option>)}
                    </UiSelect>
                  </div>
                  <div>
                    <label className={lbl}>Tingkat Bobot</label>
                    <UiSelect
                      value={r.bobot ? String(r.bobot) : ""}
                      onChange={(e) => set(r.key, { bobot: Number(e.target.value) })}
                      className={cn(base, tone.default)}
                    >
                      <option value="" disabled>Pilih bobot...</option>
                      {BOBOT.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                    </UiSelect>
                  </div>
                </div>
                {(isDup || badId) && (
                  <p className="-mt-2 text-xs text-red-600">
                    {isDup ? "ID butir ini dipakai lebih dari sekali." : "Format ID: K- diikuti dua angka, contoh K-07."}
                  </p>
                )}

                <div>
                  <label className={lbl}>Butir yang Dinilai</label>
                  <AutoResizeTextarea
                    rows={2} maxLength={300} value={r.butir}
                    onChange={(e) => set(r.key, { butir: e.target.value })}
                    placeholder="Contoh: Menanyakan riwayat konsumsi obat rutin, suplemen, dan obat bebas yang sedang dikonsumsi pasien"
                    className={cn(base, tone.default, "resize-none")}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={lbl}>Komponen Wajib (pisahkan dengan titik koma ';')</label>
                    <AutoResizeTextarea
                      rows={4} maxLength={500} value={r.komponen}
                      onChange={(e) => set(r.key, { komponen: e.target.value })}
                      placeholder="obat rutin apa yang diminum; nama obat rutin; obat resep sebelumnya"
                      className={cn(base, tone.default, "resize-none")}
                    />
                    <Help>Tulis konsep atau frasa, bukan kata persis. AI menilai kesesuaian makna.</Help>
                  </div>
                  <div>
                    <label className={lbl}>Alternatif Diterima (opsional)</label>
                    <AutoResizeTextarea
                      rows={4} maxLength={500} value={r.alternatif}
                      onChange={(e) => set(r.key, { alternatif: e.target.value })}
                      placeholder="obat jantung yang biasa diminum; tablet dari dokter spesialis"
                      className={cn(base, tone.default, "resize-none")}
                    />
                    <Help>Padanan ucapan lain yang tetap dianggap benar.</Help>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={cn(lbl, "text-red-700")}>Pernyataan Keliru / Tidak Aman (opsional)</label>
                    <AutoResizeTextarea
                      rows={3} maxLength={500} value={r.keliru}
                      onChange={(e) => set(r.key, { keliru: e.target.value })}
                      placeholder="Langsung merekomendasikan NSAID tanpa menanyakan obat rutin"
                      className={cn(base, tone.danger, "resize-none")}
                    />
                    <Help>Pisahkan dengan titik koma untuk beberapa pernyataan.</Help>
                  </div>
                  <div>
                    <label className={lbl}>Rujukan Klinis / Literatur (opsional)</label>
                    <AutoResizeTextarea
                      rows={3} maxLength={300} value={r.rujukan}
                      onChange={(e) => set(r.key, { rujukan: e.target.value.replace(/\n/g, " ") })}
                      placeholder="Stockley's Drug Interactions; PIONAS"
                      className={cn(base, tone.default, "resize-none")}
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button" onClick={() => remove(r)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-800"
                  >
                    <Trash2 size={14} /> Hapus Butir
                  </button>
                </div>
              </div>
            )}
          </article>
        );
      })}

      <button
        type="button" onClick={add} disabled={!canAdd}
        className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-white py-4 text-sm font-semibold text-navy-900 hover:bg-cream disabled:cursor-not-allowed disabled:opacity-50"
      >
        <PlusCircle size={17} /> Tambah Butir Rubrik Baru
      </button>
    </div>
  );
}