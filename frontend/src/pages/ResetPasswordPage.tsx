import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { clearVikieSessionStorage } from "@/lib/utils";
import { Link, useNavigate } from "react-router";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Lock, TriangleAlert } from "lucide-react";
import { supabase } from "@/lib/supabase";

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const redirectTimerRef = useRef<number | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    let fallbackTimer: number | null = null;
    const hasRecoveryTokenInUrl =
      typeof window !== "undefined" &&
      (/type=recovery|access_token=|code=/i.test(window.location.hash) ||
        /type=recovery|code=/i.test(window.location.search));

    const checkSession = async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      if (data.session) {
        setHasRecoverySession(true);
        setReady(true);
        return;
      }
      if (hasRecoveryTokenInUrl) {
        // Beri waktu Supabase Auth menyelesaikan pertukaran token recovery dari URL hash/query
        fallbackTimer = window.setTimeout(async () => {
          if (!active) return;
          const retry = await supabase.auth.getSession();
          if (!active) return;
          setHasRecoverySession(Boolean(retry.data.session));
          setReady(true);
        }, 1800);
      } else {
        setHasRecoverySession(false);
        setReady(true);
      }
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" || session) {
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        setHasRecoverySession(true);
        setReady(true);
      }
    });

    void checkSession();
    return () => {
      active = false;
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      subscription.unsubscribe();
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (password !== confirm) {
      setError("Konfirmasi kata sandi tidak cocok.");
      return;
    }

    setSaving(true);
    try {
      const { data: userData, error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) {
        throw new Error(updateErr.message || "Gagal memperbarui kata sandi.");
      }
      // Hapus penanda must_change_password bila ada agar tidak diminta ganti ulang setelah reset
      const authUid = userData?.user?.id;
      if (authUid) {
        try {
          await supabase
            .from("pengguna")
            .update({ must_change_password: false })
            .eq("auth_user_id", authUid);
        } catch {
          // Abaikan bila RLS membatasi atau baris belum tersedia
        }
      }
      // Akhiri sesi recovery agar pengguna masuk kembali secara bersih dengan kata sandi baru
      clearVikieSessionStorage();
      await supabase.auth.signOut().catch(() => {});
      qc.clear();
      setDone(true);
      redirectTimerRef.current = window.setTimeout(() => {
        navigate("/login", { replace: true });
      }, 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memperbarui kata sandi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-navy-900 text-gold-400">
            <KeyRound size={20} />
          </span>
          <div>
            <h1 className="text-lg font-bold text-navy-900">Atur Ulang Kata Sandi</h1>
            <p className="text-xs text-muted">VIKIE · Fakultas Farmasi UNPAD</p>
          </div>
        </div>

        {!ready ? (
          <div className="flex flex-col items-center justify-center py-10 text-muted">
            <Loader2 size={24} className="animate-spin text-navy-900" />
            <p className="mt-3 text-xs">Memverifikasi tautan pemulihan...</p>
          </div>
        ) : done ? (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-olive-600/30 bg-olive-100/70 p-4 text-xs text-olive-900">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              <p>
                Kata sandi berhasil diperbarui. Anda akan diarahkan kembali ke halaman masuk...
              </p>
            </div>
            <Link
              to="/login"
              className="block w-full rounded-xl bg-navy-900 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-navy-800"
            >
              Ke Halaman Masuk
            </Link>
          </div>
        ) : !hasRecoverySession ? (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <TriangleAlert size={16} className="mt-0.5 shrink-0" />
              <p>
                Tautan reset kata sandi tidak valid atau sudah kedaluwarsa. Silakan minta tautan
                baru dari halaman masuk.
              </p>
            </div>
            <Link
              to="/login"
              className="block w-full rounded-xl bg-navy-900 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-navy-800"
            >
              Kembali ke Halaman Masuk
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="reset-new-password" className="block text-xs font-semibold text-ink">Kata Sandi Baru</label>
              <div className="relative mt-1.5">
                <Lock
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  id="reset-new-password"
                  type={show ? "text" : "password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className="w-full rounded-xl border border-line bg-white py-2.5 pl-10 pr-10 text-sm outline-none focus:border-navy-900"
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
                  aria-label={show ? "Sembunyikan kata sandi" : "Lihat kata sandi"}
                >
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="reset-confirm-password" className="block text-xs font-semibold text-ink">
                Konfirmasi Kata Sandi Baru
              </label>
              <div className="relative mt-1.5">
                <Lock
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  id="reset-confirm-password"
                  type={show ? "text" : "password"}
                  required
                  minLength={8}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full rounded-xl border border-line bg-white py-2.5 pl-10 pr-4 text-sm outline-none focus:border-navy-900"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 disabled:opacity-50"
            >
              {saving && <Loader2 size={15} className="animate-spin" />}
              {saving ? "Menyimpan..." : "Simpan Kata Sandi Baru"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
