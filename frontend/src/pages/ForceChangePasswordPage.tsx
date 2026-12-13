import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { completeFirstPasswordChange, signOut } from "@/api/auth";
import { useAuthStore } from "@/store/authStore";
import { homeFor, roleLabel } from "@/lib/roles";

function dobToDefaultPassword(dob?: string | null): string | null {
  if (!dob) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob.trim());
  if (!m) return null;
  return `${m[3]}${m[2]}${m[1]}`;
}

export default function ForceChangePasswordPage() {
  const { profile, refreshProfile } = useAuthStore();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!profile) return null;
  if (!profile.must_change_password) {
    return <Navigate to={homeFor(profile.peran)} replace />;
  }

  const defaultDobPw = dobToDefaultPassword(profile.tanggal_lahir);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setError(null);

    if (newPassword.length < 8) {
      return setError("Password baru minimal 8 karakter.");
    }
    if (defaultDobPw && newPassword === defaultDobPw) {
      return setError("Password baru tidak boleh sama dengan tanggal lahir (DDMMYYYY).");
    }
    if (newPassword !== confirmPassword) {
      return setError("Konfirmasi password tidak cocok.");
    }

    setSaving(true);
    try {
      await completeFirstPasswordChange(profile.id, newPassword);
      await refreshProfile();
      navigate(homeFor(profile.peran), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan password.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-cream px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        <div className="border-b border-line bg-navy-900 px-6 py-5 text-white">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-gold-400">
              <ShieldCheck size={13} /> Ganti Password Awal
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  Object.keys(window.sessionStorage).forEach((k) => {
                    if (k.startsWith("vikie_")) window.sessionStorage.removeItem(k);
                  });
                } catch {
                  // Abaikan jika sessionStorage tidak tersedia
                }
                await signOut();
                qc.clear();
              }}
              className="inline-flex items-center gap-1 text-xs text-slate-300 transition hover:text-white"
            >
              <LogOut size={13} /> Keluar
            </button>
          </div>
          <h1 className="mt-3 text-xl font-bold">Buat Password Baru</h1>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Ganti password awal Anda sebelum mulai menggunakan VIKIE.
          </p>
        </div>

        <div data-tour="force-password-form" className="p-6">
          <div className="rounded-xl border border-line bg-cream/70 px-4 py-3 text-xs">
            <p className="font-semibold text-navy-900">{profile.nama_lengkap}</p>
            <p className="mt-0.5 text-muted">
              {roleLabel[profile.peran]} · <span className="font-mono">{profile.nomor_induk}</span>
            </p>
            <p className="mt-0.5 text-muted">{profile.email}</p>
          </div>

          <form onSubmit={onSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="new-pw" className="block text-xs font-semibold text-ink">
                Password Baru
              </label>
              <div className="relative mt-1.5">
                <input
                  id="new-pw"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className="w-full rounded-xl border border-line bg-white py-2.5 pl-3.5 pr-10 text-sm text-ink outline-none transition focus:border-navy-900 focus:ring-2 focus:ring-navy-900/10"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((s) => !s)}
                  className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-ink"
                >
                  {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="confirm-pw" className="block text-xs font-semibold text-ink">
                Ulangi Password Baru
              </label>
              <div className="relative mt-1.5">
                <input
                  id="confirm-pw"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang password baru"
                  className="w-full rounded-xl border border-line bg-white py-2.5 pl-3.5 pr-10 text-sm text-ink outline-none transition focus:border-navy-900 focus:ring-2 focus:ring-navy-900/10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((s) => !s)}
                  className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted hover:text-ink"
                >
                  {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div className="space-y-1 rounded-xl border border-line bg-slate-50 px-3.5 py-2.5 text-[11px] text-muted">
              <p className="flex items-center gap-1.5">
                <CheckCircle2
                  size={12}
                  className={newPassword.length >= 8 ? "text-olive-600" : "text-slate-300"}
                />
                Minimal 8 karakter
              </p>
              <p className="flex items-center gap-1.5">
                <CheckCircle2
                  size={12}
                  className={
                    newPassword.length > 0 && newPassword === confirmPassword
                      ? "text-olive-600"
                      : "text-slate-300"
                  }
                />
                Konfirmasi password cocok
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Menyimpan...
                </>
              ) : (
                <>
                  <KeyRound size={15} className="text-gold-400" /> Simpan &amp; Lanjutkan
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
