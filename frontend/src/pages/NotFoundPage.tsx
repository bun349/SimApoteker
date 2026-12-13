import { Link } from "react-router";
import { Compass } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { homeFor } from "@/lib/roles";

export default function NotFoundPage() {
  const profile = useAuthStore((s) => s.profile);
  const home = profile ? homeFor(profile.peran) : "/login";

  return (
    <div className="flex min-h-[75vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-sm">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-50 text-navy-900">
          <Compass size={24} />
        </span>
        <p className="mt-4 text-xs font-bold uppercase tracking-wider text-muted">404</p>
        <h1 className="mt-1 text-xl font-bold text-navy-900">Halaman Tidak Ditemukan</h1>
        <p className="mt-2 text-sm text-muted">
          Alamat yang Anda buka tidak tersedia atau sudah dipindahkan.
        </p>
        <Link
          to={home}
          className="mt-5 inline-flex items-center justify-center rounded-xl bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800"
        >
          Kembali ke Beranda
        </Link>
      </div>
    </div>
  );
}
