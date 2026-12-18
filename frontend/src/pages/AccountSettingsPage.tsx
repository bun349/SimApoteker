import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserRound,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import {
  FONT_SIZE_DEFAULT,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  useUiStore,
} from "@/store/uiStore";
import { changePassword, fetchAccountClasses } from "@/api/auth";
import { cn, formatDate } from "@/lib/utils";

const ROLE_LABEL: Record<string, { badge: string; portal: string; idLabel: string }> = {
  mahasiswa: {
    badge: "Mahasiswa",
    portal: "Portal Mahasiswa UNPAD",
    idLabel: "NPM",
  },
  dosen: {
    badge: "Dosen",
    portal: "Portal Dosen UNPAD",
    idLabel: "NIP / NIDN",
  },
  admin: {
    badge: "Administrator",
    portal: "Portal Admin UNPAD",
    idLabel: "Nomor Induk",
  },
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function AccountSettingsPage() {
  const profile = useAuthStore((s) => s.profile);
  const {
    theme,
    setTheme,
    fontSize,
    setFontSize,
    increaseFontSize,
    decreaseFontSize,
    resetFontSize,
  } = useUiStore();

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const qClasses = useQuery({
    queryKey: ["account", "classes", profile?.id ?? "", profile?.peran ?? ""],
    queryFn: () => fetchAccountClasses(profile!),
    enabled: Boolean(profile?.id),
    staleTime: 60_000,
  });

  if (!profile) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-line bg-white p-8 text-center text-sm text-muted shadow-sm">
        Informasi akun tidak tersedia. Silakan masuk ulang.
      </div>
    );
  }

  const roleMeta = ROLE_LABEL[profile.peran] || ROLE_LABEL.mahasiswa;
  const classNames = qClasses.data ?? [];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword.trim()) {
      setError("Masukkan password saat ini.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password baru minimal 8 karakter.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Password baru tidak boleh sama dengan password lama.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Konfirmasi password baru tidak cocok.");
      return;
    }

    setSubmitting(true);
    try {
      await changePassword(profile.email, currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Password berhasil diperbarui.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memperbarui password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 pb-12">
      {/* Header */}
      <header className="border-b border-line pb-5">
        <p className="text-xs font-medium text-muted">
          {roleMeta.portal} / <span className="font-semibold text-olive-600">Pengaturan Akun</span>
        </p>
        <h1 className="mt-1.5 font-serif text-3xl font-bold text-navy-900">Pengaturan Akun</h1>
        <p className="mt-1 text-sm text-muted">
          Lihat data akun dan ubah password Anda di sini.
        </p>
      </header>

      <div className="space-y-6">
        {/* KARTU 1: INFORMASI AKUN */}
        <section
          data-tour="settings-profile"
          className="rounded-2xl border border-line bg-white p-6 shadow-sm"
        >
          <div className="flex items-center gap-3.5 border-b border-line pb-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-navy-900 text-sm font-bold text-gold-400">
              {getInitials(profile.nama_lengkap)}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-navy-900">
                {profile.nama_lengkap}
              </h2>
              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-olive-100 px-2.5 py-0.5 text-[11px] font-semibold text-olive-700">
                <UserRound size={11} /> {roleMeta.badge}
              </span>
            </div>
          </div>

          <dl className="mt-5 divide-y divide-line text-sm">
            <div className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-xs font-medium text-muted">Nama Lengkap</dt>
              <dd className="font-semibold text-ink">{profile.nama_lengkap}</dd>
            </div>

            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-xs font-medium text-muted">{roleMeta.idLabel}</dt>
              <dd className="font-mono text-xs font-semibold text-ink">{profile.nomor_induk}</dd>
            </div>

            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-xs font-medium text-muted">Email</dt>
              <dd className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                <Mail size={13} className="text-muted" /> {profile.email}
              </dd>
            </div>

            {profile.peran !== "admin" && (
              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-xs font-medium text-muted">
                  {profile.peran === "dosen" ? "Kelas Diampu" : "Kelas"}
                </dt>
                <dd className="text-xs font-medium text-ink sm:text-right">
                  {qClasses.isLoading
                    ? "Memuat..."
                    : classNames.length > 0
                      ? classNames.join(", ")
                      : "—"}
                </dd>
              </div>
            )}

            {profile.created_at && (
              <div className="flex flex-col gap-1 py-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-xs font-medium text-muted">Terdaftar Sejak</dt>
                <dd className="text-xs font-medium text-muted">{formatDate(profile.created_at)}</dd>
              </div>
            )}
          </dl>

          <p className="mt-5 rounded-xl border border-line bg-cream px-3.5 py-2.5 text-xs leading-relaxed text-muted">
            Jika ada perubahan data (nama, {roleMeta.idLabel}, email, atau kelas), hubungi Admin.
          </p>
        </section>

        {/* KARTU 2: TAMPILAN & UKURAN HURUF */}
        <section
          data-tour="settings-display"
          className="rounded-2xl border border-line bg-white p-6 shadow-sm"
        >
          <div className="flex items-center gap-3 border-b border-line pb-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cream text-navy-900">
              <SlidersHorizontal size={17} />
            </span>
            <div>
              <h2 className="text-base font-bold text-navy-900">Tampilan &amp; Ukuran Huruf</h2>
              <p className="text-xs text-muted">
                Sesuaikan mode warna terang/gelap dan skala ukuran tampilan sesuai kenyamanan layar Anda.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-5">
            {/* Mode Warna */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-ink">Tema Tampilan</p>
                <p className="text-xs text-muted">
                  Pilih tampilan terang atau gelap untuk seluruh halaman VIKIE.
                </p>
              </div>
              <div className="inline-flex rounded-xl bg-cream p-1">
                <button
                  type="button"
                  onClick={() => setTheme("light")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
                    theme === "light"
                      ? "bg-white text-navy-900 shadow-sm"
                      : "text-muted hover:text-ink",
                  )}
                >
                  <Sun size={14} /> Mode Terang
                </button>
                <button
                  type="button"
                  onClick={() => setTheme("dark")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
                    theme === "dark"
                      ? "bg-navy-900 text-white shadow-sm"
                      : "text-muted hover:text-ink",
                  )}
                >
                  <Moon size={14} /> Mode Gelap
                </button>
              </div>
            </div>

            {/* Ukuran Huruf */}
            <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-ink">Ukuran Huruf</p>
                <p className="text-xs text-muted">
                  Perkecil atau perbesar ukuran huruf pada web tanpa mengubah tata letak (12 – 22).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-xl border border-line bg-cream p-1">
                  <button
                    type="button"
                    onClick={decreaseFontSize}
                    disabled={fontSize <= FONT_SIZE_MIN}
                    aria-label="Perkecil ukuran huruf"
                    className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Minus size={14} />
                  </button>
                  <span className="min-w-10 text-center text-xs font-bold tabular-nums text-navy-900">
                    {fontSize}
                  </span>
                  <button
                    type="button"
                    onClick={increaseFontSize}
                    disabled={fontSize >= FONT_SIZE_MAX}
                    aria-label="Perbesar ukuran huruf"
                    className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Plus size={14} />
                  </button>
                </div>

                {[14, 16, 18, 20].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFontSize(preset)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-xs font-semibold tabular-nums transition",
                      fontSize === preset
                        ? "border-navy-900 bg-navy-900 text-white"
                        : "border-line bg-white text-muted hover:text-ink",
                    )}
                  >
                    {preset}
                  </button>
                ))}

                {fontSize !== FONT_SIZE_DEFAULT && (
                  <button
                    type="button"
                    onClick={resetFontSize}
                    title={`Kembalikan ke ${FONT_SIZE_DEFAULT}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:text-ink"
                  >
                    <RotateCcw size={12} /> Reset
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* KARTU 3: UBAH KATA SANDI (di bawah Informasi Akun, tersembunyi sampai diklik) */}
        <section
          data-tour="settings-password"
          className="rounded-2xl border border-line bg-white p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cream text-navy-900">
                <KeyRound size={17} />
              </span>
              <div>
                <h2 className="text-base font-bold text-navy-900">Keamanan &amp; Password</h2>
                <p className="text-xs text-muted">
                  Ganti kata sandi akun Anda secara berkala (minimal 8 karakter).
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowPasswordForm((v) => !v);
                setError(null);
              }}
              aria-expanded={showPasswordForm}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
            >
              <span>{showPasswordForm ? "Tutup" : "Ubah Password"}</span>
              <ChevronDown
                size={14}
                className={cn("transition-transform", showPasswordForm && "rotate-180")}
              />
            </button>
          </div>

          {!showPasswordForm && success && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-olive-600/25 bg-olive-100 px-3.5 py-2.5 text-xs font-medium text-olive-700">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {showPasswordForm && (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4 border-t border-line pt-5">
              {/* Kata Sandi Saat Ini */}
              <div>
                <label htmlFor="acc-current-pw" className="block text-xs font-semibold text-ink">
                  Password Saat Ini
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="acc-current-pw"
                    type={showCurrent ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Masukkan password saat ini"
                    className="w-full rounded-xl border border-line bg-cream py-2.5 pl-3.5 pr-10 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-navy-900 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    aria-label={showCurrent ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  >
                    {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Kata Sandi Baru */}
              <div>
                <label htmlFor="acc-new-pw" className="block text-xs font-semibold text-ink">
                  Password Baru
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="acc-new-pw"
                    type={showNew ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full rounded-xl border border-line bg-cream py-2.5 pl-3.5 pr-10 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-navy-900 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  >
                    {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Konfirmasi Kata Sandi Baru */}
              <div>
                <label htmlFor="acc-confirm-pw" className="block text-xs font-semibold text-ink">
                  Ulangi Password Baru
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="acc-confirm-pw"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ketik ulang password baru"
                    className="w-full rounded-xl border border-line bg-cream py-2.5 pl-3.5 pr-10 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-navy-900 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  >
                    {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              {success && (
                <div className="flex items-center gap-2 rounded-xl border border-olive-600/25 bg-olive-100 px-3.5 py-2.5 text-xs font-medium text-olive-700">
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{success}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowPasswordForm(false);
                    setError(null);
                  }}
                  className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-muted transition hover:bg-slate-50 hover:text-ink"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <ShieldCheck size={15} />
                  )}
                  {submitting ? "Menyimpan..." : "Simpan Password Baru"}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
