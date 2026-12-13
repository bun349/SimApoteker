import { Navigate, Outlet, useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { signOut } from "@/api/auth";
import { clearVikieSessionStorage } from "@/lib/utils";

export function RequireAuth() {
  const { session, profile, initializing, refreshProfile } = useAuthStore();
  const location = useLocation();
  const qc = useQueryClient();

  if (initializing)
    return <div className="grid min-h-screen animate-pulse place-items-center text-muted">Memuat...</div>;

  if (!session) return <Navigate to="/login" replace state={{ from: location }} />;

  if (!profile)
    return (
      <div className="grid min-h-screen place-items-center bg-cream p-6">
        <div className="max-w-sm rounded-2xl border border-line bg-white p-6 text-center text-sm shadow-sm">
          <p className="font-semibold text-navy-900">Profil akun belum dapat dimuat</p>
          <p className="mt-2 text-muted">
            Akun Anda berhasil masuk, tetapi data peran belum tersedia atau terjadi gangguan jaringan
            sementara. Coba muat ulang terlebih dahulu, atau hubungi Admin Program Studi.
          </p>
          <div className="mt-4 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="rounded-lg border border-line bg-white px-4 py-2 font-semibold text-navy-900 hover:bg-slate-50"
            >
              Coba Muat Ulang
            </button>
            <button
              type="button"
              onClick={async () => { clearVikieSessionStorage(); await signOut(); qc.clear(); }}
              className="rounded-lg bg-navy-900 px-4 py-2 font-semibold text-white hover:bg-navy-800"
            >
              Keluar
            </button>
          </div>
        </div>
      </div>
    );

  if (profile.is_active === false)
    return (
      <div className="grid min-h-screen place-items-center bg-cream p-6">
        <div className="max-w-sm rounded-2xl border border-line bg-white p-6 text-center text-sm shadow-sm">
          <p className="font-semibold text-navy-900">Akun Sudah Nonaktif</p>
          <p className="mt-2 text-muted">
            Akun Anda saat ini dinonaktifkan oleh Admin. Hubungi Admin jika perlu diaktifkan
            kembali.
          </p>
          <button
            onClick={async () => {
              clearVikieSessionStorage();
              await signOut();
              qc.clear();
            }}
            className="mt-4 rounded-lg bg-navy-900 px-4 py-2 font-semibold text-white"
          >
            Keluar
          </button>
        </div>
      </div>
    );

  // Wajib ganti password pada login pertama / setelah reset ke tanggal lahir (DDMMYYYY)
  if (profile.must_change_password && location.pathname !== "/ganti-password") {
    return <Navigate to="/ganti-password" replace />;
  }

  return <Outlet />;
}