import { UiSelect } from "@/components/ui/UiSelect";
import { CheckCircle2, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  ATURAN_PENYELESAIAN_SESI, JENIS_CUE, MAX_ROWS, MODE_IK, SIFAT_PROBE, SYARAT_PAMIT, newCue, newIk, newProbe,
  type CueRow, type IkRow, type ProbeRow, type Step4Form,
} from "@/lib/pemicu";
import { CollapsibleGuide, GuideExample } from "@/components/dosen/wizard/CollapsibleGuide";
import { AutoResizeTextarea } from "@/components/ui/AutoResizeTextarea";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-lg border border-transparent bg-white px-3.5 py-2.5 text-sm outline-none transition " +
  "placeholder:text-muted/60 focus:border-navy-800 focus:ring-4 focus:ring-navy-900/10";
const sub = "mb-1.5 block text-[10px] font-semibold uppercase tracking-wider text-muted";

function Block({
  n, title, onAdd, canAdd, children,
}: { n: number; title: string; onAdd?: () => void; canAdd?: boolean; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-3 font-serif text-sm font-bold uppercase tracking-wide">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-navy-900 text-xs text-white">{n}</span>
          {title}
        </h2>
        {onAdd && (
          <button
            type="button" onClick={onAdd} disabled={!canAdd}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-sky-50 px-3 py-2 text-xs font-semibold text-navy-900 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={14} /> Tambah Baris
          </button>
        )}
      </div>
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

function Card({ label, onRemove, children }: { label: string; onRemove: () => void; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-sky-50 p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="font-mono text-[11px] font-bold text-navy-800">{label}</span>
        <button type="button" onClick={onRemove} aria-label={`Hapus ${label}`} className="text-muted hover:text-red-600">
          <Trash2 size={15} />
        </button>
      </div>
      {children}
    </div>
  );
}

const Select = ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) => (
  <UiSelect value={value} onChange={(e) => onChange(e.target.value)} className={field}>
    {(options.includes(value) ? options : [value, ...options]).map((o) => <option key={o}>{o}</option>)}
  </UiSelect>
);

const num = (p: string, i: number) => `${p}-${String(i + 1).padStart(2, "0")}`;

interface Props {
  form: Step4Form;
  onChange: (fn: (f: Step4Form) => Step4Form) => void;
}

export function StepPemicu({ form, onChange }: Props) {
  const setCue = (key: string, p: Partial<CueRow>) =>
    onChange((f) => ({ ...f, cues: f.cues.map((r) => (r.key === key ? { ...r, ...p } : r)) }));
  const setProbe = (key: string, p: Partial<ProbeRow>) =>
    onChange((f) => ({ ...f, probes: f.probes.map((r) => (r.key === key ? { ...r, ...p } : r)) }));
  const setIk = (key: string, p: Partial<IkRow>) =>
    onChange((f) => ({ ...f, iks: f.iks.map((r) => (r.key === key ? { ...r, ...p } : r)) }));

  return (
    <div className="space-y-5">
      <Block n={1} title="Isyarat Emosi (Cue) Pasien"
        canAdd={form.cues.length < MAX_ROWS}
        onAdd={() => onChange((f) => ({ ...f, cues: [...f.cues, newCue()] }))}>
        {form.cues.map((c, i) => (
          <Card key={c.key} label={num("CUE", i)} onRemove={() => onChange((f) => ({ ...f, cues: f.cues.filter((r) => r.key !== c.key) }))}>
            <label className={sub}>Kalimat Cue</label>
            <AutoResizeTextarea rows={2} maxLength={200} value={c.kalimat} onChange={(e) => setCue(c.key, { kalimat: e.target.value })}
              placeholder="Contoh: Saya takut lambung saya makin perih kalau minum obat nyeri terus, Mbak."
              className={cn(field, "resize-none")} />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><label className={sub}>Jenis</label><Select value={c.jenis} onChange={(v) => setCue(c.key, { jenis: v })} options={JENIS_CUE} /></div>
              <div><label className={sub}>Kapan Muncul</label>
                <AutoResizeTextarea rows={1} preventNewline value={c.kapan} maxLength={80} onChange={(e) => setCue(c.key, { kapan: e.target.value.replace(/\r?\n/g, " ") })} placeholder="Setelah giliran ke-3" className={field} /></div>
            </div>
          </Card>
        ))}
        <CollapsibleGuide title="Panduan Pengisian Isyarat Emosi (Cue) Pasien" className="mt-1">
          <p className="text-muted">
            <i>Cue</i> adalah ungkapan kekhawatiran, rasa takut, atau keraguan pasien yang menguji kemampuan respons empatik mahasiswa (Tool C PaCT).
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Kalimat Cue:</b> Tulis dalam bahasa lisan yang natural (mis. cemas soal efek samping, takut penyakit memburuk, atau bingung dengan banyaknya obat).
            </li>
            <li>
              <b className="text-ink">Jenis &amp; Kapan Muncul:</b> Pilih jenis emosi yang paling mewakili dan tentukan pemicu waktunya (mis. <span className="italic">Setelah giliran ke-3</span> atau <span className="italic">Saat mahasiswa menyebut efek samping obat</span>).
            </li>
          </ul>
          <GuideExample>
            <p className="italic text-ink/85">
              &ldquo;Saya agak takut sih Mbak, soalnya saya juga minum obat jantung tiap malam, nanti malah kenapa-kenapa nggak ya kalau dicampur?&rdquo;
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Jenis: <b>Cemas / Takut</b> • Kapan Muncul: <b>Setelah mahasiswa menanyakan obat rutin atau mulai merekomendasikan terapi</b>.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Block>

      <Block n={2} title="Probe Pasien Bingung"
        canAdd={form.probes.length < MAX_ROWS}
        onAdd={() => onChange((f) => ({ ...f, probes: [...f.probes, newProbe()] }))}>
        {form.probes.map((p, i) => (
          <Card key={p.key} label={num("PRB", i)} onRemove={() => onChange((f) => ({ ...f, probes: f.probes.filter((r) => r.key !== p.key) }))}>
            <label className={sub}>Kalimat Probe</label>
            <AutoResizeTextarea rows={2} maxLength={200} value={p.kalimat} onChange={(e) => setProbe(p.key, { kalimat: e.target.value })}
              placeholder="Contoh: Maaf Mbak apoteker, tadi penjelasannya agak cepat, boleh tolong diulang aturan minumnya?"
              className={cn(field, "resize-none")} />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><label className={sub}>Sifat</label><Select value={p.sifat} onChange={(v) => setProbe(p.key, { sifat: v })} options={SIFAT_PROBE} /></div>
              <div><label className={sub}>Kapan Muncul</label>
                <AutoResizeTextarea rows={1} preventNewline value={p.kapan} maxLength={80} onChange={(e) => setProbe(p.key, { kapan: e.target.value.replace(/\r?\n/g, " ") })} placeholder="Setelah penjelasan aturan pakai" className={field} /></div>
            </div>
          </Card>
        ))}
        <CollapsibleGuide title="Panduan Pengisian Probe Pasien Bingung" className="mt-1">
          <p className="text-muted">
            <i>Probe</i> digunakan untuk menguji apakah mahasiswa mampu menyederhanakan penjelasan (Tool E) dan memastikan pemahaman pasien (<i>teach-back</i> / Tool D).
          </p>
          <ul className="mt-2 space-y-1.5 text-muted">
            <li>
              <b className="text-ink">Kalimat Probe:</b> Buat pertanyaan atau respons bingung yang wajar diajukan pasien, misalnya meminta pengulangan aturan pakai, menanyakan istilah medis, atau ragu soal waktu minum obat.
            </li>
            <li>
              <b className="text-ink">Sifat &amp; Kapan Muncul:</b> Pilih sifat probe yang sesuai dan arahkan kemunculannya tepat setelah topik terkait dijelaskan oleh mahasiswa.
            </li>
          </ul>
          <GuideExample>
            <p className="italic text-ink/85">
              &ldquo;Maaf Mbak, tadi penjelasannya agak cepat. Jadi obat penggantinya boleh diminum berapa kali sehari maksimalnya, dan obat pengencer darah saya tetap diminum ya?&rdquo;
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Sifat: <b>Minta diulang / klarifikasi</b> • Kapan Muncul: <b>Setelah mahasiswa menjelaskan alternatif obat dan aturan pakainya</b>.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Block>

      <Block n={3} title="Informasi Kunci (Key Information)"
        canAdd={form.iks.length < MAX_ROWS}
        onAdd={() => onChange((f) => ({ ...f, iks: [...f.iks, newIk()] }))}>
        {form.iks.map((k, i) => (
          <Card key={k.key} label={num("IK", i)} onRemove={() => onChange((f) => ({ ...f, iks: f.iks.filter((r) => r.key !== k.key) }))}>
            <label className={sub}>Hal yang Harus Ditangkap</label>
            <AutoResizeTextarea rows={2} maxLength={200} value={k.hal} onChange={(e) => setIk(k.key, { hal: e.target.value })}
              placeholder="Contoh: Riwayat rutin mengonsumsi warfarin 2 mg setiap malam untuk jantung."
              className={cn(field, "resize-none")} />
            <div className="mt-3">
              <label className={sub}>Mode Penyampaian</label>
              <Select value={k.mode} onChange={(v) => setIk(k.key, { mode: v })} options={MODE_IK} />
            </div>
          </Card>
        ))}
        <CollapsibleGuide title="Panduan Pengisian Informasi Kunci (Key Information)" tone="amber" className="mt-1">
          <p className="text-amber-900/85">
            Daftar fakta klinis esensial yang <b className="text-amber-950">wajib berhasil digali atau ditangkap</b> oleh mahasiswa selama percakapan berlangsung.
          </p>
          <ul className="mt-2 space-y-1.5 text-amber-900/85">
            <li>
              <b className="text-amber-950">Hal yang Harus Ditangkap:</b> Tulis secara ringkas dan spesifik (mis. riwayat konsumsi warfarin 2 mg tiap malam, alergi penisilin, atau keluhan tinja hitam).
            </li>
            <li>
              <b className="text-amber-950">Mode Penyampaian:</b> Pilih <span className="italic">Spontan</span> bila pasien menyebutkannya sendiri, atau <span className="italic">Hanya jika ditanya</span> untuk menguji ketelitian mahasiswa dalam menggali riwayat (WWHAM / 3PQ).
            </li>
          </ul>
          <GuideExample tone="amber">
            <ul className="list-disc space-y-1 pl-4 text-ink/85">
              <li><b>IK-01:</b> Riwayat rutin mengonsumsi warfarin 2 mg tiap malam untuk fibrilasi atrium — Mode: <i>Hanya jika ditanya</i>.</li>
              <li><b>IK-02:</b> Pasien pernah mengalami gusi berdarah ringan minggu lalu — Mode: <i>Hanya jika ditanya</i>.</li>
            </ul>
          </GuideExample>
        </CollapsibleGuide>
      </Block>

      <Block n={4} title="Urutan Kronologis & Akhir Sesi">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex gap-3 rounded-xl bg-sky-50 p-4 text-sm">
            <Sparkles size={18} className="mt-0.5 shrink-0 text-navy-800" />
            <div>
              <p className="font-semibold text-navy-900">Urutan Pemicu</p>
              <p className="mt-1 text-muted">
                Sistem AI akan memunculkan pemicu secara dinamis berdasarkan alur pertanyaan mahasiswa.
              </p>
            </div>
          </div>
          <div className="flex gap-3 rounded-xl bg-sky-50 p-4 text-sm">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-lime-700" />
            <div>
              <p className="font-semibold text-navy-900">Aturan Penyelesaian Sesi &amp; Pamit Pasien</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">{SYARAT_PAMIT}</p>
              <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted">
                {ATURAN_PENYELESAIAN_SESI.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-navy-800/60" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] font-medium text-muted">Aturan baku sistem, tidak perlu diisi.</p>
            </div>
          </div>
        </div>
        <CollapsibleGuide title="Panduan Alur Dinamis & Aturan Akhir Sesi" className="mt-1">
          <p className="text-muted">
            Bagian ini bersifat informatif dan otomatis dijalankan oleh sistem. Anda tidak perlu menyusun skrip kaku per giliran—AI Pasien Virtual akan menyelipkan <i>Cue</i>, <i>Probe</i>, dan <i>Informasi Kunci</i> secara adaptif mengikuti alur pertanyaan mahasiswa, lalu berpamitan saat konseling selesai sesuai aturan baku.
          </p>
          <GuideExample label="Contoh jalannya dinamika sesi:">
            <p className="italic text-ink/85">
              Saat mahasiswa menanyakan obat rutin, AI langsung membuka IK-01 (warfarin); saat mahasiswa menjelaskan alternatif terapi, AI menyisipkan Probe kebingungan; setelah mahasiswa merangkum edukasi dan melakukan teach-back, AI berpamitan untuk menutup sesi.
            </p>
          </GuideExample>
        </CollapsibleGuide>
      </Block>
    </div>
  );
}