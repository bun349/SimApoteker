import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { CalendarClock, CheckCircle2, Loader2, Lock, Pencil, Plus, ShieldAlert, Users, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import {
  DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
  DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
  DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
  DEFAULT_PENALTI_OVERTIME_SIMULASI,
  DEFAULT_PENALTI_TERLAMBAT,
  createTugas,
  fetchKelasDosen,
  fetchTugasBySkenario,
} from "@/api/penugasan";
import { updateModeRilis } from "@/api/skenario";
import type { Draft } from "@/api/wizard";
import { KATEGORI_KHUSUS, parseStep2 } from "@/lib/wizard";
import { getKlinisConfig, parseKlinisTambahan, parseStep3 } from "@/lib/klinis";
import { parseStep5 } from "@/lib/kamus";
import { BOBOT, isBlank as rubrikBlank, parseStep6, splitList } from "@/lib/rubrik";
import { isBlank as penaltiBlank, parseStep7 } from "@/lib/penalti";
import { MODES, klinisOf, normalizeModes, parseStep8 } from "@/lib/finalisasi";
import { cn, parseWibDatetimeLocal } from "@/lib/utils";

function toRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function Sec({ title, children, rightAction }: { title: string; children: ReactNode; rightAction?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-7">
      <div className="flex items-center justify-between">
        <h3 className="font-serif text-base font-bold">{title}</h3>
        {rightAction}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Item({ label, children, danger }: { label: string; children?: ReactNode; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className={cn("mt-1 whitespace-pre-line text-sm font-medium", danger && "text-red-700")}>
        {children || <span className="text-muted">—</span>}
      </dd>
    </div>
  );
}

const Chip = ({ children, tone = "sky" }: { children: ReactNode; tone?: "sky" | "gold" | "red" | "gray" }) => (
  <span
    className={cn(
      "inline-block rounded-md px-2 py-1 text-xs font-medium",
      tone === "sky" && "bg-sky-100 text-navy-800",
      tone === "gold" && "bg-gold-100 text-amber-800",
      tone === "red" && "bg-red-100 text-red-700",
      tone === "gray" && "bg-gray-100 text-gray-600",
    )}
  >
    {children}
  </span>
);

const Empty = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-dashed border-line bg-cream p-8 text-center text-sm text-muted">
    {children}
  </div>
);

const bobotBadge: Record<number, string> = {
  1: "bg-sky-100 text-navy-800",
  2: "bg-gold-100 text-amber-800",
  3: "bg-red-100 text-red-700",
};

// ===== Tab 1: Profil & Persona =====
export function TabProfil({ d }: { d: Draft }) {
  const klinis = toRecord(d.klinis);
  const p2 = parseStep2(d.profil, d.kalimat, klinis, {
    riwayatAlergi: d.riwayatAlergi,
    kondisiPenyerta: d.kondisiPenyerta,
  });
  const p5 = parseStep5(d.kamus);
  const kamus = p5.rows.filter((r) => r.istilah.trim());
  const kategori = KATEGORI_KHUSUS.filter((k) => p2.kategori.includes(k.key));

  const str = (k: string) => (typeof d.profil[k] === "string" ? (d.profil[k] as string) : "");
  const kategoriUsia = str("kategori_usia") || p2.kategoriUsia;
  const peran = str("peran_komunikasi") || str("peran") || p2.peranKomunikasi;

  return (
    <div className="space-y-5">
      <Sec title="Demografi & Persona Pasien">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Item label="Nama Pasien">{p2.nama}</Item>
          <Item label="Kategori Usia">{kategoriUsia}</Item>
          <Item label="Jenis Kelamin">{p2.jenisKelamin}</Item>
          <Item label="Peran Komunikasi">{peran}</Item>
          <Item label="Riwayat Alergi">{p2.riwayatAlergi || "Tidak ada"}</Item>
          <Item label="Kondisi Penyerta">{p2.kondisiPenyerta || "Tidak ada"}</Item>
          <Item label="Gaya Bicara Agen Virtual">{p2.gayaBicara}</Item>
          <Item label="Tingkat Literasi Kesehatan">{p2.literasi}</Item>

          {p2.unitLayanan && (
            <Item label="Unit Layanan / Asal Resep">
              <span className="font-bold text-navy-900">{p2.unitLayanan}</span>
            </Item>
          )}
          {p2.statusKunjungan && (
            <Item label="Status Kunjungan (Iter)">
              <span className="font-bold text-navy-900">{p2.statusKunjungan}</span>
            </Item>
          )}
        </dl>

        <div className="mt-5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            Kategori Kondisi Khusus (Permenkes 73/2016)
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {kategori.length ? (
              kategori.map((k) => <Chip key={k.key}>{k.label}</Chip>)
            ) : (
              <span className="text-sm text-muted">—</span>
            )}
          </div>
        </div>
      </Sec>

      <Sec title={d.jenis === "resep_akut" ? "Alur Pembukaan Percakapan" : "Pemicu & Kalimat Pembuka"}>
        {d.jenis === "resep_akut" ? (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-navy-900">
            Tidak ada kalimat pembuka otomatis dari pasien. Pada kasus <b>Resep Akut</b>, apoteker (mahasiswa) yang
            membuka percakapan terlebih dahulu (sapaan, verifikasi nama lengkap pasien, pengakuan resep baru, dan{" "}
            <i>Three Prime Questions</i>).
          </div>
        ) : (
          <div className="space-y-5">
            <Item label="Kalimat Pembuka Pasien Virtual">
              <span className="mt-3 block border-l-4 border-gold-400 pl-4 font-serif text-lg italic leading-relaxed text-ink/80">
                “{d.kalimat || "—"}”
              </span>
            </Item>
            <Item label="Status Pemetaan">
              {p2.memuatIk ? (
                <Chip tone="sky">✅ Memuat Informasi Kunci (Terpetakan)</Chip>
              ) : (
                <Chip tone="gray">Tidak Memuat Informasi Kunci Utama</Chip>
              )}
            </Item>
          </div>
        )}
      </Sec>

      <Sec title="Kamus Istilah Medis">
        {kamus.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-[10px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="pb-2 pr-4 font-semibold">Istilah Medis</th>
                  <th className="pb-2 font-semibold">Padanan Awam Yang Diterima</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {kamus.map((r) => (
                  <tr key={r.key}>
                    <td className="py-2.5 pr-4 font-semibold">{r.istilah}</td>
                    <td className="py-2.5">{r.padanan || <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted">Belum ada istilah tambahan.</p>
        )}
      </Sec>
    </div>
  );
}

// ===== Tab 2: Data Klinis Khusus =====
export function TabKlinis({ d }: { d: Draft }) {
  const cfg = getKlinisConfig(d.jenis);
  const tambahan = parseKlinisTambahan({
    obatLainSuplemen: d.obatLainSuplemen,
    interaksiDitanam: d.interaksiDitanam,
    memuatDdi: d.memuatDdi,
    klinis: toRecord(d.klinis),
  });

  if (!cfg) return <Empty>Jenis kasus <b className="text-ink">{d.jenis}</b> belum memiliki formulir klinis.</Empty>;
  const f = parseStep3(cfg, toRecord(d.klinis), d.butir, true);

  return (
    <div className="space-y-5">
      <Sec title="Obat Penyerta & Interaksi Obat (DDI)">
        <dl className="grid gap-4 sm:grid-cols-2">
          <Item label="Status Memuat DDI">
            <Chip tone={tambahan.memuatDdi ? "gold" : "gray"}>
              {tambahan.memuatDdi ? "Ya" : "Tidak"}
            </Chip>
          </Item>
          <Item label="Obat / Suplemen Lain">
            {tambahan.obatLainSuplemen.length ? (
              <span className="flex flex-wrap gap-1.5">
                {tambahan.obatLainSuplemen.map((obat, idx) => (
                  <Chip key={`${obat}-${idx}`}>{obat}</Chip>
                ))}
              </span>
            ) : (
              "Tidak ada"
            )}
          </Item>
          <div className="sm:col-span-2">
            <Item label="Interaksi Obat yang Ditanam" danger={Boolean(tambahan.interaksiDitanam)}>
              {tambahan.interaksiDitanam || "Tidak ada"}
            </Item>
          </div>
        </dl>
      </Sec>

      {cfg.sections.map((s, i) => (
        <Sec key={s.id} title={`${i + 1}. ${s.title}`}>
          <dl className={cn("grid gap-4", s.cols === 2 && "sm:grid-cols-2")}>
            {s.fields.map((x) => (
              <div key={x.key} className={x.full ? "sm:col-span-2" : undefined}>
                <Item label={x.label} danger={x.tone === "danger"}>{f.values[x.key]}</Item>
              </div>
            ))}
          </dl>
          {s.chips && (
            <div className="mt-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">{s.chips.label}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {f.butir.length ? (
                  f.butir.map((b, idx) => <Chip key={`${b}-${idx}`} tone="gray">{b}</Chip>)
                ) : (
                  <span className="text-sm text-muted">Tidak ada</span>
                )}
              </div>
            </div>
          )}
        </Sec>
      ))}
    </div>
  );
}

// ===== Tab 3: Instrumen Penilaian =====
export function TabInstrumen({ d }: { d: Draft }) {
  const cfg = getKlinisConfig(d.jenis);
  const excluded = cfg ? parseStep3(cfg, toRecord(d.klinis), d.butir, true).butir : d.butir;
  const excludedIds = new Set(excluded.flatMap((s) => s.match(/K-\d{2}/g) ?? []));
  const rubrik = parseStep6(d.kunci).rows.filter((r) => !rubrikBlank(r));
  const penalti = parseStep7(d.kesalahan).rows.filter((r) => !penaltiBlank(r));

  const KOMUNIKASI_OTOMATIS = [
    "Tool A — Membangun Koneksi (sapaan, identitas, dan rapport awal)",
    "Tool B — Perspektif Pasien (menggali pemahaman & latar belakang tanpa menghakimi)",
    "Tool C — Respons Empatik (mengakui dan memvalidasi emosi pasien)",
    "Tool D — Edukasi Kolaboratif (penjelasan bertahap dan pengecekan pemahaman / teach-back)",
    "Tool E — Struktur & Bahasa Awam (pertanyaan terarah dan penggunaan istilah yang mudah dipahami)",
  ];

  return (
    <div className="space-y-5">
      <Sec title="Penilaian Komunikasi PaCT (Otomatis oleh AI)">
        <p className="text-xs leading-relaxed text-muted">
          Aspek komunikasi dinilai otomatis oleh sistem (tidak perlu diatur manual).
        </p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {KOMUNIKASI_OTOMATIS.map((t) => (
            <li key={t} className="flex items-start gap-2 rounded-lg bg-gold-100 px-3 py-2.5 text-xs font-medium text-amber-900">
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-amber-700" /> {t}
            </li>
          ))}
        </ul>
      </Sec>

      <Sec title={`Kunci Konten Klinis (${rubrik.length} Butir)`}>
        <div className="space-y-3">
          {rubrik.map((r) => {
            const off = excludedIds.has(r.id);
            const b = BOBOT.find((x) => x.value === r.bobot);
            return (
              <article key={r.key} className="rounded-xl bg-sky-50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-navy-900 px-2 py-0.5 font-mono text-xs font-bold text-white">{r.id}</span>
                  <span className="text-xs text-muted">{r.kategori || "Kategori belum dipilih"}</span>
                  <span className="flex-1" />
                  {off && <Chip tone="gray">Tidak berlaku</Chip>}
                  {b && (
                    <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", bobotBadge[r.bobot])}>
                      {b.label}
                    </span>
                  )}
                </div>
                <p className={cn("mt-2 text-sm font-semibold", off && "text-muted line-through")}>{r.butir}</p>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Item label="Komponen Wajib">
                    <span className="flex flex-wrap gap-1.5">
                      {splitList(r.komponen).map((x, idx) => <Chip key={`${x}-${idx}`}>{x}</Chip>)}
                    </span>
                  </Item>
                  <Item label="Alternatif Diterima">
                    <span className="flex flex-wrap gap-1.5">
                      {splitList(r.alternatif).map((x, idx) => <Chip key={`${x}-${idx}`} tone="gold">{x}</Chip>)}
                    </span>
                  </Item>
                  <Item label="Pernyataan Keliru / Tidak Aman">
                    <span className="flex flex-wrap gap-1.5">
                      {splitList(r.keliru).map((x, idx) => <Chip key={`${x}-${idx}`} tone="red">{x}</Chip>)}
                    </span>
                  </Item>
                  <Item label="Rujukan Klinis">{r.rujukan}</Item>
                </dl>
              </article>
            );
          })}
          {!rubrik.length && <p className="text-sm text-muted">Belum ada butir rubrik klinis.</p>}
        </div>
      </Sec>

      <Sec title={`Kesalahan Kritis (${penalti.length} Butir)`}>
        <div className="space-y-3">
          {penalti.map((r) => (
            <article key={r.key} className="rounded-xl bg-red-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert size={15} className="text-red-700" />
                <span className="rounded bg-navy-900 px-2 py-0.5 font-mono text-xs font-bold text-white">{r.id}</span>
                <span className="text-xs text-muted">{r.kategori}</span>
                <span className="flex-1" />
                <span
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[10px] font-bold",
                    r.gagal ? "bg-red-700 text-white" : "bg-red-100 text-red-700",
                  )}
                >
                  {r.gagal ? "Fatal Klinis (Skor Klinis 0)" : `-${r.poin} Poin`}
                </span>
              </div>
              <p className="mt-2 text-sm font-semibold">{r.judul}</p>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                <Item label="Deskripsi Perilaku">{r.deskripsi}</Item>
                <Item label="Kriteria Eksekusi Penalti">{r.kriteria}</Item>
              </dl>
              <p className="mt-3 text-xs text-muted">
                {r.koreksi
                  ? "Dapat dikoreksi sendiri oleh mahasiswa (dalam batas toleransi giliran)."
                  : "Tidak dapat dikoreksi sendiri."}
              </p>
            </article>
          ))}
          {!penalti.length && <p className="text-sm text-muted">Belum ada penalti.</p>}
        </div>
      </Sec>
    </div>
  );
}

// ===== Tab 4: Konfigurasi Nilai & Mode Rilis =====
function formatShortDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  })
    .format(dt)
    .replace(".", ":");
}

export function TabNilai({ d }: { d: Draft }) {
  const f = parseStep8(d.bobotKomunikasi, d.modeRilis);
  const klinis = klinisOf(f.kom);
  const sample = { kom: 75, klinis: 85 };
  const total = (sample.kom * f.kom) / 100 + (sample.klinis * klinis) / 100;

  const [isEditing, setIsEditing] = useState(false);
  const [editAccessError, setEditAccessError] = useState<string | null>(null);
  const [tempPraktikum, setTempPraktikum] = useState<boolean>(f.modes.includes("praktikum"));

  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [selectedKelasIds, setSelectedKelasIds] = useState<string[]>([]);
  const [assignDeadline, setAssignDeadline] = useState("");
  const [assignAllowLate, setAssignAllowLate] = useState(false);
  const [assignLatePenalty, setAssignLatePenalty] = useState(String(DEFAULT_PENALTI_TERLAMBAT));
  const [assignSimDuration, setAssignSimDuration] = useState(
    String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT),
  );
  const [assignDocDuration, setAssignDocDuration] = useState(
    String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
  );
  const [assignSimPenalty, setAssignSimPenalty] = useState(
    String(DEFAULT_PENALTI_OVERTIME_SIMULASI),
  );
  const [assignDocPenalty, setAssignDocPenalty] = useState(
    String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
  );
  const [assignError, setAssignError] = useState<string | null>(null);

  const clampDigitInt = (raw: string, fallback: number, min: number, max: number) => {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  };
  const cleanDigits = (raw: string) => raw.replace(/[^\d]/g, "").slice(0, 3);

  useEffect(() => {
    if (!isEditing) setTempPraktikum(f.modes.includes("praktikum"));
  }, [f.modes, isEditing]);

  const qc = useQueryClient();
  const profile = useAuthStore((s) => s.profile);
  const isReleased = d.status === "rilis";

  const tugasQuery = useQuery({
    queryKey: ["penugasan", "by-skenario", d.id],
    queryFn: () => fetchTugasBySkenario(d.id),
    enabled: !!d.id,
  });

  const kelasQuery = useQuery({
    queryKey: ["kelas", "dropdown", profile?.id],
    queryFn: () => fetchKelasDosen(profile!.id),
    enabled: isAssignOpen && !!profile?.id,
  });

  const assignedTasks = tugasQuery.data ?? [];
  const isPraktikumActive = f.modes.includes("praktikum") || assignedTasks.length > 0;

  const update = useMutation({
    mutationFn: async (enablePraktikum: boolean) => {
      if (!profile?.id) throw new Error("Sesi tidak valid");
      const nextModes = normalizeModes(enablePraktikum ? ["mandiri", "praktikum"] : ["mandiri"]);
      await updateModeRilis(profile.id, d.id, nextModes);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["skenario"] });
      setEditAccessError(null);
      setIsEditing(false);
    },
    onError: (err: unknown) => {
      setEditAccessError(err instanceof Error ? err.message : "Gagal memperbarui mode rilis.");
    },
  });

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!profile?.id) throw new Error("Sesi login dosen tidak valid.");
      if (selectedKelasIds.length === 0 || !assignDeadline.trim()) {
        throw new Error("Harap pilih minimal satu kelas tujuan dan batas waktu pengerjaan.");
      }
      const succeededIds: string[] = [];
      const failedMessages: string[] = [];
      const kelasNameMap = new Map(
        (kelasQuery.data ?? []).map((k) => [k.id, k.nama_kelas]),
      );

      for (const idKelas of selectedKelasIds) {
        try {
          await createTugas(profile.id, {
            id_skenario: d.id,
            id_kelas: idKelas,
            deadline: assignDeadline,
            izinkan_terlambat: assignAllowLate,
            penalti_terlambat: clampDigitInt(
              assignLatePenalty,
              DEFAULT_PENALTI_TERLAMBAT,
              0,
              50,
            ),
            maks_durasi_simulasi_menit: clampDigitInt(
              assignSimDuration,
              DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
              1,
              60,
            ),
            maks_durasi_dokumentasi_menit: clampDigitInt(
              assignDocDuration,
              DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
              1,
              30,
            ),
            penalti_overtime_simulasi: clampDigitInt(
              assignSimPenalty,
              DEFAULT_PENALTI_OVERTIME_SIMULASI,
              0,
              20,
            ),
            penalti_overtime_dokumentasi: clampDigitInt(
              assignDocPenalty,
              DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
              0,
              20,
            ),
            status: "Aktif",
          });
          succeededIds.push(idKelas);
        } catch (err) {
          const kName = kelasNameMap.get(idKelas) || "Kelas";
          const msg = err instanceof Error ? err.message : "Gagal membuat tugas.";
          failedMessages.push(`${kName}: ${msg}`);
        }
      }

      if (failedMessages.length > 0) {
        if (succeededIds.length > 0) {
          void qc.invalidateQueries({ queryKey: ["penugasan"] });
          void qc.invalidateQueries({ queryKey: ["skenario"] });
          setSelectedKelasIds((prev) => prev.filter((id) => !succeededIds.includes(id)));
        }
        const prefix =
          succeededIds.length > 0
            ? `${succeededIds.length} kelas berhasil ditugaskan, namun sebagian gagal: `
            : "";
        throw new Error(`${prefix}${failedMessages.join(" · ")}`);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["penugasan"] });
      void qc.invalidateQueries({ queryKey: ["skenario"] });
      setIsAssignOpen(false);
      setSelectedKelasIds([]);
      setAssignDeadline("");
      setAssignAllowLate(false);
      setAssignLatePenalty(String(DEFAULT_PENALTI_TERLAMBAT));
      setAssignSimDuration(String(DEFAULT_MAKS_DURASI_SIMULASI_MENIT));
      setAssignDocDuration(String(DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT));
      setAssignSimPenalty(String(DEFAULT_PENALTI_OVERTIME_SIMULASI));
      setAssignDocPenalty(String(DEFAULT_PENALTI_OVERTIME_DOKUMENTASI));
      setAssignError(null);
    },
    onError: (err: unknown) => {
      setAssignError(err instanceof Error ? err.message : "Gagal membuat tugas praktikum.");
    },
  });

  const handleSave = () => {
    update.mutate(tempPraktikum);
  };

  const handleAssignSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAssignError(null);
    if (selectedKelasIds.length === 0 || !assignDeadline.trim()) {
      setAssignError("Harap pilih minimal satu kelas tujuan dan tentukan batas waktu pengerjaan.");
      return;
    }
    assignMutation.mutate();
  };

  const toggleKelasSelect = (kelasId: string) => {
    setSelectedKelasIds((prev) =>
      prev.includes(kelasId) ? prev.filter((id) => id !== kelasId) : [...prev, kelasId],
    );
  };

  const rightActions =
    d.beku && isReleased ? (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setAssignError(null);
            setIsAssignOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-navy-800"
        >
          <Plus size={13} className="text-gold-400" /> Tugaskan ke Kelas
        </button>
        <button
          type="button"
          onClick={() => {
            setTempPraktikum(f.modes.includes("praktikum"));
            setEditAccessError(null);
            setIsEditing(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cream px-3 py-1.5 text-xs font-semibold text-navy-900 transition hover:bg-gold-100"
        >
          <Pencil size={13} /> Ubah Akses
        </button>
      </div>
    ) : undefined;

  return (
    <div className="relative space-y-5">
      <Sec title="Komposisi Nilai Gabungan Praktikum">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-gold-400/40 bg-gold-100 p-5">
            <p className="text-sm font-semibold">Skor Komunikasi PaCT</p>
            <p className="mt-2 font-serif text-4xl font-bold text-amber-800">
              {f.kom}
              <span className="text-xl">%</span>
            </p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-5">
            <p className="text-sm font-semibold">Skor Konten Klinis</p>
            <p className="mt-2 font-serif text-4xl font-bold text-navy-900">
              {klinis}
              <span className="text-xl">%</span>
            </p>
          </div>
        </div>
        <div className="mt-5 flex h-3 overflow-hidden rounded-full" aria-hidden>
          <div className="bg-gold-400" style={{ width: `${f.kom}%` }} />
          <div className="flex-1 bg-lime-700" />
        </div>
        <p className="mt-4 rounded-lg bg-sky-50 px-4 py-3 font-mono text-xs leading-relaxed">
          Contoh: Komunikasi {sample.kom} (×{f.kom}%) + Konten {sample.klinis} (×{klinis}%) →{" "}
          <b className="text-lime-800">Nilai Akhir: {total.toFixed(1)}</b>
        </p>
      </Sec>

      <Sec title="Mode Rilis & Penugasan" rightAction={rightActions}>
        <p className="mb-4 text-xs text-muted">
          Semua skenario rilis otomatis masuk Katalog Mandiri. Tugas praktikum bersifat opsional.
        </p>
        <ul className="space-y-3">
          {MODES.map((m) => {
            const isMandiri = m.key === "mandiri";
            const on = isMandiri ? true : isPraktikumActive;
            return (
              <li
                key={m.key}
                className={cn(
                  "rounded-xl border p-4 text-sm",
                  isMandiri
                    ? "border-lime-700/30 bg-lime-50/70"
                    : on
                      ? "border-navy-800/30 bg-sky-50"
                      : "border-line text-muted",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <b className={on ? "text-ink" : ""}>{m.title}</b>
                      {isMandiri && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-lime-100 px-2 py-0.5 text-[10px] font-bold text-lime-800">
                          <Lock size={10} /> Otomatis Aktif
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{m.desc}</span>
                  </span>
                  <Chip tone={on ? "sky" : "gray"}>
                    {isMandiri ? "Selalu Aktif" : on ? "Aktif" : "Tidak aktif"}
                  </Chip>
                </div>

                {!isMandiri && assignedTasks.length > 0 && (
                  <div className="mt-3 space-y-2 border-t border-navy-800/15 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-900">
                        Jadwal Tugas Praktikum ({assignedTasks.length})
                      </p>
                      <Link
                        to="/dosen/penugasan"
                        className="text-xs font-semibold text-navy-900 hover:underline"
                      >
                        Kelola di Penugasan →
                      </Link>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {assignedTasks.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line bg-white px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{t.nama_kelas}</p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              Tenggat: {formatShortDateTime(t.deadline)}
                            </p>
                          </div>
                          <Chip tone={t.status === "Aktif" ? "sky" : "gray"}>{t.status}</Chip>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Sec>

      {isEditing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-serif text-xl font-bold text-ink">Ubah Akses Rilis</h3>
            <p className="mt-2 text-sm text-muted">
              Katalog Mandiri selalu aktif. Atur apakah skenario ini aktif untuk Tugas Praktikum.
            </p>

            <div className="mt-5 space-y-3">
              {MODES.map((m) => {
                const isMandiri = m.key === "mandiri";
                const on = isMandiri ? true : tempPraktikum;
                return (
                  <label
                    key={m.key}
                    className={cn(
                      "flex items-start gap-3 rounded-xl border p-4 transition",
                      isMandiri
                        ? "cursor-not-allowed border-lime-700/30 bg-lime-50/70"
                        : on
                          ? "cursor-pointer border-navy-800 bg-sky-50/50"
                          : "cursor-pointer border-line hover:border-navy-800/30",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={isMandiri}
                      onChange={() => !isMandiri && setTempPraktikum((v) => !v)}
                      className="mt-1 h-4 w-4 rounded border-gray-300 text-navy-800 focus:ring-navy-800 disabled:opacity-70"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-ink">{m.title}</p>
                        {isMandiri && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-lime-100 px-2 py-0.5 text-[10px] font-bold text-lime-800">
                            <Lock size={9} /> Wajib Aktif
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted">{m.desc}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            {editAccessError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {editAccessError}
              </div>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                disabled={update.isPending}
                className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-muted transition hover:bg-cream disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={update.isPending}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-400 px-4 py-2 text-sm font-bold text-navy-900 shadow-sm transition hover:brightness-95 disabled:opacity-50"
              >
                {update.isPending && <Loader2 size={14} className="animate-spin" />}
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      )}

      {isAssignOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-sm"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="assign-detail-title" className="font-serif text-lg font-bold text-navy-900">
                  Tugaskan sebagai Tugas Praktikum
                </h3>
                <p className="mt-1 text-xs text-muted">
                  {d.kode} · v{d.versi} · {d.judul}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAssignOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-slate-100 hover:text-ink"
                aria-label="Tutup modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAssignSubmit} className="mt-5 space-y-4">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Users size={13} className="text-navy-800" /> Pilih Kelas Tujuan
                </label>
                {kelasQuery.isLoading ? (
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-line px-3.5 py-3 text-xs text-muted">
                    <Loader2 size={14} className="animate-spin text-navy-900" /> Memuat daftar kelas...
                  </div>
                ) : (kelasQuery.data ?? []).length === 0 ? (
                  <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
                    Anda belum memiliki kelas yang diampu. Hubungi Admin untuk plotting kelas terlebih dahulu.
                  </p>
                ) : (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {(kelasQuery.data ?? []).map((k) => {
                      const checked = selectedKelasIds.includes(k.id);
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
                            onChange={() => toggleKelasSelect(k.id)}
                            className="h-4 w-4 rounded accent-navy-900"
                          />
                          <span className="truncate">{k.nama_kelas}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <CalendarClock size={13} className="text-navy-800" /> Batas Waktu (Deadline · WIB)
                </label>
                <input
                  type="datetime-local"
                  required
                  value={assignDeadline}
                  onChange={(e) => setAssignDeadline(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-navy-900"
                />
                {assignDeadline &&
                  Number.isFinite(parseWibDatetimeLocal(assignDeadline)) &&
                  parseWibDatetimeLocal(assignDeadline) <= Date.now() && (
                    <p className="mt-1.5 text-xs font-medium text-amber-800">
                      Perhatian: Tenggat yang dipilih sudah lewat dari waktu saat ini.
                      {assignAllowLate
                        ? " Mahasiswa tetap dapat mengerjakan dengan status terlambat."
                        : " Mahasiswa tidak akan bisa memulai kecuali opsi Izinkan Terlambat diaktifkan."}
                    </p>
                  )}
              </div>

              <div>
                <p className="text-xs font-semibold text-ink">Kebijakan Setelah Tenggat</p>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setAssignAllowLate(false)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-xs transition",
                      !assignAllowLate
                        ? "border-navy-900 bg-sky-50 font-semibold text-navy-900"
                        : "border-line bg-white text-muted hover:bg-cream",
                    )}
                  >
                    <p className="font-semibold text-ink">Blokir Setelah Tenggat</p>
                    <p className="mt-0.5 text-[11px] font-normal text-muted">
                      Ditutup otomatis saat tenggat lewat.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAssignAllowLate(true)}
                    className={cn(
                      "rounded-xl border px-3 py-2 text-left text-xs transition",
                      assignAllowLate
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

                {assignAllowLate && (
                  <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                    <label className="block text-[11px] font-semibold text-amber-950">
                      Pengurangan Nilai Keterlambatan Tenggat (poin)
                    </label>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={assignLatePenalty}
                        onChange={(e) => setAssignLatePenalty(cleanDigits(e.target.value))}
                        onBlur={() =>
                          setAssignLatePenalty(
                            String(
                              clampDigitInt(assignLatePenalty, DEFAULT_PENALTI_TERLAMBAT, 0, 50),
                            ),
                          )
                        }
                        className="w-24 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                      />
                      <span className="text-[11px] text-amber-900">
                        Default: <b>−{DEFAULT_PENALTI_TERLAMBAT} poin</b> (0 = tanpa penalti).
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-line bg-slate-50/70 p-3.5">
                <p className="text-xs font-semibold text-ink">
                  Batas Durasi &amp; Pengurangan Nilai Lebih Waktu
                </p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Simulasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={assignSimDuration}
                      onChange={(e) => setAssignSimDuration(cleanDigits(e.target.value))}
                      onBlur={() =>
                        setAssignSimDuration(
                          String(
                            clampDigitInt(
                              assignSimDuration,
                              DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
                              1,
                              60,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Simulasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={assignSimPenalty}
                      onChange={(e) => setAssignSimPenalty(cleanDigits(e.target.value))}
                      onBlur={() =>
                        setAssignSimPenalty(
                          String(
                            clampDigitInt(
                              assignSimPenalty,
                              DEFAULT_PENALTI_OVERTIME_SIMULASI,
                              0,
                              20,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Maks. Durasi Dokumentasi (menit)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={assignDocDuration}
                      onChange={(e) => setAssignDocDuration(cleanDigits(e.target.value))}
                      onBlur={() =>
                        setAssignDocDuration(
                          String(
                            clampDigitInt(
                              assignDocDuration,
                              DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
                              1,
                              30,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-ink">
                      Pengurangan Dokumentasi (poin)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={assignDocPenalty}
                      onChange={(e) => setAssignDocPenalty(cleanDigits(e.target.value))}
                      onBlur={() =>
                        setAssignDocPenalty(
                          String(
                            clampDigitInt(
                              assignDocPenalty,
                              DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
                              0,
                              20,
                            ),
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink outline-none focus:border-navy-900"
                    />
                  </div>
                </div>
              </div>

              {assignError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {assignError}
                </div>
              )}

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setIsAssignOpen(false)}
                  disabled={assignMutation.isPending}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-semibold text-muted transition hover:bg-slate-50 hover:text-ink disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={assignMutation.isPending || (kelasQuery.data ?? []).length === 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2 text-xs font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50"
                >
                  {assignMutation.isPending && <Loader2 size={13} className="animate-spin" />}
                  Simpan &amp; Tugaskan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}