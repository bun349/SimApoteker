import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Mail,
  Mic,
  Plus,
  Send,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";

function Dot({ n }: { n: number }) {
  return (
    <span className="inline-grid h-5 w-5 shrink-0 place-items-center rounded-full bg-gold-400 text-[10px] font-bold tabular-nums text-navy-900 shadow-xs">
      {n}
    </span>
  );
}

/**
 * Ilustrasi mini-UI VIKIE yang mencerminkan tampilan aplikasi asli
 * lengkap dengan penanda angka kuning (1, 2, 3, 4) sesuai nomor langkah.
 */
export function GuideIllustration({ cardId }: { cardId: string }) {
  switch (cardId) {
    /* ==================== PANDUAN UMUM ==================== */
    case "login-awal":
      return (
        <div className="p-5">
          <div className="mx-auto max-w-[300px] rounded-xl border border-line bg-white p-4 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="grid h-6 w-6 place-items-center rounded-lg bg-navy-900 text-[11px] font-bold text-gold-400">
                V
              </span>
              <div>
                <p className="text-xs font-bold text-navy-900">Masuk ke Akun Anda</p>
                <p className="text-[9px] text-muted">Portal Autentikasi VIKIE</p>
              </div>
            </div>

            <div className="mt-3.5 space-y-2.5 text-[10px]">
              <div>
                <p className="font-semibold text-ink">Email Institusi</p>
                <div className="mt-1 flex items-center justify-between rounded-lg border border-line bg-cream px-2.5 py-1.5 text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail size={11} /> nama@mail.unpad.ac.id
                  </span>
                  <Dot n={2} />
                </div>
              </div>

              <div>
                <p className="font-semibold text-ink">Kata Sandi</p>
                <div className="mt-1 flex items-center justify-between rounded-lg border border-line bg-cream px-2.5 py-1.5 text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock size={11} /> ••••••••
                  </span>
                  <Dot n={3} />
                </div>
                <p className="mt-0.5 text-[9px] text-muted">Pengguna baru: DDMMYYYY</p>
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <div className="flex-1 rounded-lg bg-navy-900 py-1.5 text-center text-[10px] font-semibold text-white">
                  Masuk ke Simulator →
                </div>
                <Dot n={4} />
              </div>
            </div>
          </div>
        </div>
      );

    case "wajib-ganti-password":
      return (
        <div className="p-5">
          <div className="mx-auto max-w-[300px] overflow-hidden rounded-xl border border-line bg-white shadow-xs">
            <div className="bg-navy-900 px-3.5 py-2.5 text-white">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-semibold text-gold-400">
                  <ShieldCheck size={10} /> Aktivasi Keamanan Akun
                </span>
                <Dot n={1} />
              </div>
              <p className="mt-1.5 text-xs font-bold">Buat Kata Sandi Baru</p>
            </div>
            <div className="space-y-2.5 p-3.5 text-[10px]">
              <div>
                <p className="font-semibold text-ink">Kata Sandi Baru</p>
                <div className="mt-1 flex items-center justify-between rounded-lg border border-line bg-cream px-2.5 py-1.5 text-muted">
                  <span>••••••••••</span>
                  <Dot n={2} />
                </div>
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full w-3/4 rounded-full bg-olive-600" />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 rounded-lg bg-navy-900 py-1.5 text-center text-[10px] font-semibold text-white">
                  Simpan &amp; Masuk ke Portal
                </div>
                <Dot n={3} />
              </div>
            </div>
          </div>
        </div>
      );

    case "lupa-password":
      return (
        <div className="p-5">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-line bg-white p-3">
              <Dot n={1} />
              <p className="mt-2 text-[11px] font-bold text-navy-900">Hubungi Admin</p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted">
                Ajukan reset sandi ke Admin Prodi.
              </p>
            </div>
            <div className="rounded-xl border border-olive-600/30 bg-olive-100/45 p-3">
              <Dot n={2} />
              <p className="mt-2 text-[11px] font-bold text-navy-900">Admin Reset</p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted">
                Sandi kembali ke DDMMYYYY.
              </p>
            </div>
            <div className="rounded-xl border border-line bg-white p-3">
              <Dot n={3} />
              <p className="mt-2 text-[11px] font-bold text-navy-900">Buat Baru</p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted">
                Masuk &amp; atur sandi baru.
              </p>
            </div>
          </div>
        </div>
      );

    /* ==================== PANDUAN MAHASISWA ==================== */
    case "mhs-pilih-skenario":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <div>
              <p className="font-bold text-navy-900">Dashboard Mahasiswa · Tugas Praktikum</p>
              <p className="text-[9px] text-muted">Prioritas tenggat &amp; sesi berjalan</p>
            </div>
            <Dot n={1} />
          </div>

          <div className="rounded-xl border border-line bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="rounded bg-gold-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-900">
                  RESEP AKUT · PRAKTIKUM
                </span>
                <p className="mt-1 text-xs font-bold text-navy-900">
                  Sirup Kering Amoksisilin Pediatri
                </p>
                <p className="text-[9px] text-muted">Pasien: Ibu Rina (Pendamping) · Cek Brief &amp; Mic</p>
              </div>
              <Dot n={2} />
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2">
              <span className="text-[9px] font-medium text-olive-700">● Sesi sedang berjalan</span>
              <div className="flex items-center gap-1.5">
                <span className="rounded-lg bg-navy-900 px-2.5 py-1 text-[10px] font-semibold text-white">
                  Lanjutkan Sesi →
                </span>
                <Dot n={3} />
              </div>
            </div>
          </div>
        </div>
      );

    case "mhs-simulasi":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <span className="font-bold text-navy-900">Sesi Konseling · 04:12</span>
            <div className="flex items-center gap-1.5">
              <span className="rounded-lg bg-red-600 px-2 py-1 text-[9px] font-semibold text-white">
                Selesai Sesi
              </span>
              <Dot n={3} />
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-line bg-white p-3">
            <div className="flex items-start gap-2">
              <div className="max-w-[78%] rounded-xl rounded-tl-xs border border-line bg-cream px-2.5 py-1.5 text-[10px] text-ink">
                <p className="text-[8px] font-bold text-muted">PSN-01 · Pasien</p>
                Siang kak, ini obat sirup anak saya diminumnya gimana ya?
              </div>
              <Dot n={2} />
            </div>
            <div className="flex justify-end">
              <div className="max-w-[78%] rounded-xl rounded-tr-xs bg-navy-900 px-2.5 py-1.5 text-[10px] text-white">
                <p className="text-[8px] font-semibold text-gold-400">MHS-02 · Apoteker</p>
                Baik Bu, sebelumnya apakah adik ada riwayat alergi obat?
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-2.5 py-1.5">
            <span className="grid h-6 w-6 place-items-center rounded-lg bg-olive-600 text-white">
              <Mic size={12} />
            </span>
            <span className="flex-1 text-[10px] text-muted">Bicara atau ketik respons...</span>
            <Send size={12} className="text-navy-900" />
            <Dot n={1} />
          </div>
        </div>
      );

    case "mhs-dokumentasi":
      return (
        <div className="space-y-2 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-navy-900">
              <ClipboardCheck size={12} className="text-olive-600" /> Formulir 5 &amp; 7 Permenkes 73/2016
            </span>
            <Dot n={1} />
          </div>
          <div className="space-y-2 rounded-xl border border-line bg-white p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-line bg-cream px-2 py-1">
                <p className="text-[8px] text-muted">Identitas &amp; Alergi</p>
                <p className="font-medium text-ink">An. Rafi · Tidak ada alergi</p>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-line bg-cream px-2 py-1">
                <div>
                  <p className="text-[8px] text-muted">Aturan Pakai</p>
                  <p className="font-medium text-ink">3×1 cth (5 mL), habiskan</p>
                </div>
                <Dot n={2} />
              </div>
            </div>
            <div className="rounded-lg border border-line bg-cream px-2 py-1.5">
              <p className="text-[8px] text-muted">Ringkasan Edukasi &amp; Tindak Lanjut</p>
              <p className="text-ink">Rekonstitusi air matang, kocok dahulu, simpan sejuk.</p>
            </div>
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <span className="rounded-lg bg-navy-900 px-3 py-1 font-semibold text-white">
                Kirim Dokumentasi
              </span>
              <Dot n={3} />
            </div>
          </div>
        </div>
      );

    case "mhs-rapor":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <span className="font-bold text-navy-900">Riwayat Simulasi → Rapor Evaluasi</span>
            <Dot n={1} />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-navy-900 p-3 text-white">
              <div className="flex items-center justify-between">
                <p className="text-[9px] text-sky-200">Rapor KIE · Nilai Resmi</p>
                <Dot n={2} />
              </div>
              <p className="mt-1 text-xl font-bold tabular-nums">
                86 <span className="text-[10px] font-normal text-sky-200">/ 100</span>
              </p>
              <p className="mt-1 text-[9px] text-gold-400">PaCT A–E · Konten · PDF</p>
            </div>

            <div className="rounded-xl border border-olive-600/30 bg-olive-100/45 p-3">
              <div className="flex items-center justify-between">
                <p className="text-[9px] font-semibold text-olive-700">Rapor Dokumentasi</p>
                <Dot n={3} />
              </div>
              <p className="mt-1 text-xl font-bold tabular-nums text-navy-900">
                90 <span className="text-[10px] font-normal text-muted">/ 100</span>
              </p>
              <p className="mt-1 text-[9px] text-olive-700">✓ 0 Fabrikasi · Konsisten</p>
            </div>
          </div>
        </div>
      );

    /* ==================== PANDUAN DOSEN ==================== */
    case "dosen-dashboard":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-line bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[8px] text-muted">Rerata Nilai</span>
                <Dot n={1} />
              </div>
              <p className="mt-1 text-base font-bold tabular-nums text-navy-900">82.4</p>
            </div>
            <div className="rounded-xl border border-gold-400/60 bg-gold-100/60 p-2.5">
              <span className="text-[8px] text-amber-900">Perlu Ditinjau</span>
              <p className="mt-1 text-base font-bold tabular-nums text-amber-950">4</p>
            </div>
            <div className="rounded-xl border border-line bg-white p-2.5">
              <span className="text-[8px] text-muted">Penyelesaian</span>
              <p className="mt-1 text-base font-bold tabular-nums text-olive-700">88%</p>
            </div>
          </div>

          <div className="grid grid-cols-[1.2fr_1fr] gap-2">
            <div className="rounded-xl border border-line bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-navy-900">Antrean Sesi</span>
                <Dot n={3} />
              </div>
              <div className="mt-1.5 space-y-1 text-[9px]">
                <div className="flex justify-between rounded bg-cream px-2 py-1">
                  <span>Budi S.</span>
                  <span className="font-semibold text-amber-900">Tinjau →</span>
                </div>
                <div className="flex justify-between rounded bg-cream px-2 py-1">
                  <span>Siti R.</span>
                  <span className="font-semibold text-olive-700">88</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-navy-900">5 Pilar PaCT</span>
                <Dot n={2} />
              </div>
              <div className="mt-1.5 space-y-1">
                {["A 85", "B 78", "C 72", "D 84", "E 81"].map((p) => (
                  <div key={p} className="flex items-center gap-1.5 text-[8px]">
                    <span className="w-7 font-mono text-muted">{p}</span>
                    <div className="h-1.5 flex-1 rounded-full bg-slate-100">
                      <div className="h-full w-4/5 rounded-full bg-olive-600" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      );

    case "dosen-bank-kasus":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <span className="font-bold text-navy-900">Bank Kasus &amp; Studio</span>
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-2 py-1 text-[9px] font-semibold text-white">
                <Plus size={10} /> Buat Skenario
              </span>
              <Dot n={1} />
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-line bg-white p-3">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-semibold text-muted">Status Skenario</span>
              <Dot n={2} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-semibold text-slate-700">
                Draft (Bisa Edit)
              </span>
              <span className="rounded-full bg-olive-100 px-2 py-0.5 text-[9px] font-semibold text-olive-700">
                Rilis (Terkunci)
              </span>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-semibold text-amber-800">
                Arsip
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
              <span className="font-semibold text-ink">SWM-01 v1.0 · Batuk Kering</span>
              <div className="flex items-center gap-1.5">
                <span className="rounded-lg border border-navy-900/20 bg-sky-50 px-2 py-0.5 text-[9px] font-semibold text-navy-900">
                  Tugaskan ke Kelas
                </span>
                <Dot n={3} />
              </div>
            </div>
          </div>
        </div>
      );

    case "dosen-tinjau-override":
      return (
        <div className="space-y-2 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-1.5">
            <span className="font-bold text-navy-900">Antrean → Tinjauan Rapor</span>
            <Dot n={1} />
          </div>
          <div className="grid grid-cols-[1.15fr_1fr] gap-2">
            <div className="space-y-1.5 rounded-xl border border-line bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-navy-900">Audit Bukti</span>
                <Dot n={2} />
              </div>
              <div className="rounded bg-cream px-2 py-1 text-[9px]">
                <p className="font-semibold text-navy-900">PaCT · Konten · Dokumentasi</p>
                <p className="text-muted">Bukti kutipan [MHS-04], [PSN-05]</p>
              </div>
              <div className="rounded bg-olive-100/50 px-2 py-1 text-[9px] text-olive-700">
                Skor Sistem AI: <strong>80</strong> (tersimpan)
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-navy-900/20 bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-navy-900">Override Nilai</span>
                <Dot n={3} />
              </div>
              <div className="rounded-lg border border-line bg-cream px-2 py-1 font-mono text-xs font-bold text-navy-900">
                85 / 100
              </div>
              <div className="flex items-center gap-1">
                <span className="flex-1 rounded-lg bg-navy-900 py-1 text-center text-[9px] font-semibold text-white">
                  Simpan &amp; Tetapkan
                </span>
                <Dot n={4} />
              </div>
            </div>
          </div>
        </div>
      );

    case "dosen-rekap":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="rounded border border-line bg-cream px-2 py-0.5 text-[9px]">
                Kelas A ▾
              </span>
              <span className="rounded border border-line bg-cream px-2 py-0.5 text-[9px]">
                Semua Tugas ▾
              </span>
              <Dot n={1} />
            </div>
            <div className="flex items-center gap-1">
              <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[9px] font-semibold text-navy-900">
                <Download size={10} /> Ekspor CSV
              </span>
              <Dot n={3} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-line bg-white p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-navy-900">Radar Klinis</span>
                <Dot n={2} />
              </div>
              <p className="mt-1 rounded bg-red-50 px-2 py-1 text-[9px] text-red-700">
                KK-01 · Lupa cek alergi (22%)
              </p>
            </div>
            <div className="rounded-xl border border-line bg-white p-2.5">
              <span className="font-bold text-navy-900">Tabel Nilai</span>
              <div className="mt-1 flex justify-between rounded bg-cream px-2 py-1 text-[9px]">
                <span>Budi S.</span>
                <span className="font-bold text-olive-700">86 · 90</span>
              </div>
            </div>
          </div>
        </div>
      );

    /* ==================== PANDUAN ADMIN ==================== */
    case "admin-pengguna":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2">
            <div className="flex items-center gap-1">
              <span className="rounded-md bg-navy-900 px-2 py-0.5 text-[9px] font-semibold text-white">
                Mahasiswa
              </span>
              <span className="rounded-md px-2 py-0.5 text-[9px] text-muted">Dosen</span>
              <Dot n={1} />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-0.5 text-[9px] font-semibold text-navy-900">
                <FileSpreadsheet size={10} className="text-olive-600" /> Impor
              </span>
              <Dot n={3} />
              <span className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-2 py-0.5 text-[9px] font-semibold text-white">
                <UserPlus size={10} className="text-gold-400" /> + Manual
              </span>
              <Dot n={2} />
            </div>
          </div>

          <div className="rounded-xl border border-line bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-bold text-ink">Budi Santoso</p>
                <p className="font-mono text-[9px] text-muted">260110220001 · Kelas A</p>
              </div>
              <div className="flex items-center gap-1">
                <span className="rounded border border-line px-1.5 py-0.5 text-[9px] font-semibold text-navy-900">
                  Edit
                </span>
                <span className="inline-flex items-center gap-0.5 rounded border border-gold-400/50 bg-gold-100/70 px-1.5 py-0.5 text-[9px] font-semibold text-amber-950">
                  <KeyRound size={9} /> Reset
                </span>
                <Dot n={4} />
              </div>
            </div>
          </div>
        </div>
      );

    case "admin-kelas":
      return (
        <div className="space-y-2.5 p-4 text-[10px]">
          <div className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2">
            <div>
              <span className="rounded bg-navy-900 px-1.5 py-0.5 font-mono text-[9px] font-bold text-gold-400">
                KLS-A
              </span>
              <span className="ml-1.5 font-bold text-navy-900">Farmasi Komunitas — Kelas A</span>
            </div>
            <Dot n={1} />
          </div>

          <div className="rounded-xl border border-line bg-white p-3">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-semibold text-muted">Dosen Kelas</span>
              <div className="flex items-center gap-1">
                <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-cream px-2 py-0.5 text-[9px] font-semibold text-navy-900">
                  <UserCheck size={10} className="text-olive-600" /> Plotting Dosen
                </span>
                <Dot n={2} />
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
              <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-navy-900">
                <Users size={11} className="text-olive-600" /> 38 Mahasiswa
              </span>
              <div className="flex items-center gap-1">
                <span className="rounded-lg bg-navy-900 px-2 py-0.5 text-[9px] font-semibold text-white">
                  Anggota Kelas
                </span>
                <Dot n={3} />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-olive-600/25 bg-olive-100/45 px-3 py-1.5 text-[9px] font-semibold text-olive-700">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 size={11} /> Log &amp; Pemeliharaan: DB · Auth · AI Aktif
            </span>
            <Dot n={4} />
          </div>
        </div>
      );

    default:
      return null;
  }
}
