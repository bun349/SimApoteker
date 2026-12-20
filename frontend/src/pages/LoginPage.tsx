import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import {
  ArrowRight,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  Mail,
  MessageSquareText,
  Moon,
  Sun,
  TriangleAlert,
} from "lucide-react";
import { isUnpadEmail, isValidEmail, signIn } from "@/api/auth";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
import { cn } from "@/lib/utils";
import { homeFor } from "@/lib/roles";

const inputCls =
  "w-full rounded-xl border bg-white py-3 pl-10 pr-4 text-sm text-ink outline-none transition placeholder:text-muted/60 " +
  "focus:border-navy-900 focus:ring-2 focus:ring-navy-900/12";

const HIGHLIGHTS = [
  {
    icon: MessageSquareText,
    title: "Simulasi KIE Pasien Virtual",
    desc: "Latihan kasus swamedikasi, resep akut, dan resep kronis bersama pasien virtual.",
  },
  {
    icon: ClipboardCheck,
    title: "Penilaian Komunikasi & Konten Klinis",
    desc: "Evaluasi komunikasi berbasis adaptasi PaCT dan konten klinis sesuai standar KIE, lengkap dengan bukti transkrip.",
  },
  {
    icon: FileText,
    title: "Dokumentasi Konseling",
    desc: "Latihan pencatatan konseling sesuai standar Permenkes 73/2016.",
  },
];

export default function LoginPage() {
  const { session, profile } = useAuthStore();
  const { theme, toggleTheme } = useUiStore();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromLoc = (
    location.state as { from?: { pathname: string; search?: string; hash?: string } } | null
  )?.from;
  const from = fromLoc
    ? `${fromLoc.pathname}${fromLoc.search || ""}${fromLoc.hash || ""}`
    : "/";

  const fromPathname = fromLoc?.pathname || "/";
  const canRestoreFrom =
    profile != null &&
    fromPathname !== "/" &&
    fromPathname !== "/ganti-password" &&
    fromPathname !== "/panduan" &&
    fromPathname !== "/bantuan" &&
    (profile.peran === "dosen"
      ? fromPathname.startsWith("/dosen")
      : profile.peran === "admin"
        ? fromPathname.startsWith("/admin")
        : !fromPathname.startsWith("/dosen") && !fromPathname.startsWith("/admin"));

  // Jangan redirect selama onSubmit/signIn sedang memvalidasi kebijakan domain & status aktif akun
  if (session && !loading) {
    const target = !profile
      ? "/"
      : profile.must_change_password
        ? "/ganti-password"
        : canRestoreFrom
          ? from
          : homeFor(profile.peran);
    return <Navigate to={target} replace />;
  }

  const isBareUnpadDomain = /@unpad\.ac\.id$/i.test(email.trim());
  const emailInvalid = touched && email.length > 0 && !isValidEmail(email);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);

    if (!isValidEmail(email)) {
      return setError("Masukkan alamat email yang valid (mahasiswa & dosen wajib @mail.unpad.ac.id).");
    }
    if (!password) return setError("Password wajib diisi.");

    setLoading(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.1fr_1fr]">
      {/* Panel Kiri: Identitas Klinis-Akademik (#062A4D Primary + #7F8F2A Secondary + #F5B820 Tertiary) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-navy-900 p-10 text-white lg:flex xl:p-14">
        {/* Garis aksen palet tipis di bagian atas */}
        <div className="absolute inset-x-0 top-0 flex h-1">
          <span className="flex-1 bg-gold-400" />
          <span className="w-28 bg-olive-600" />
        </div>

        {/* Pola grid geometris halus */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />

        {/* Brand */}
        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/images/VIKIE_navy_kuning.png"
            alt="Logo VIKIE"
            className="h-9 w-9 shrink-0 rounded-lg object-contain"
          />
          <div className="leading-tight">
            <p className="text-base font-bold tracking-tight text-white">VIKIE</p>
            <p className="text-xs text-slate-300">Fakultas Farmasi Universitas Padjadjaran</p>
          </div>
        </div>

        {/* Pesan Utama & Fitur Ringkas */}
        <div className="relative z-10 my-auto max-w-lg py-10">
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
            Latih Konseling Klinis dengan Pasien Virtual.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            Simulator praktikum dan latihan mandiri KIE kefarmasian untuk mahasiswa dan dosen.
          </p>

          <div className="mt-9 space-y-5">
            {HIGHLIGHTS.map((item) => (
              <div key={item.title} className="flex items-start gap-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 text-gold-400">
                  <item.icon size={17} />
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-300">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer Kiri */}
        <div className="relative z-10 border-t border-white/10 pt-5 text-xs text-slate-400">
          <span>Laboratorium Farmasi Komunitas &amp; Klinis · Jatinangor</span>
        </div>
      </aside>

      {/* Panel Kanan: Formulir Masuk */}
      <div className="flex flex-col justify-between bg-cream px-6 py-8 sm:px-10 lg:bg-white lg:px-14">
        {/* Header Atas: Brand Mobile + Toggle Tema */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 lg:hidden">
            <img
              src="/images/VIKIE_navy_kuning.png"
              alt="Logo VIKIE"
              className="h-8 w-8 shrink-0 rounded-lg object-contain"
            />
            <div className="leading-tight">
              <p className="text-sm font-bold text-navy-900">VIKIE</p>
              <p className="text-xs text-muted">Fakultas Farmasi Unpad</p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            title={theme === "dark" ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
            aria-label={theme === "dark" ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
            className="ml-auto inline-flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink shadow-xs transition hover:bg-slate-50"
          >
            {theme === "dark" ? (
              <>
                <Sun size={15} className="text-gold-400" /> Mode Terang
              </>
            ) : (
              <>
                <Moon size={15} className="text-navy-900" /> Mode Gelap
              </>
            )}
          </button>
        </div>

        <main className="mx-auto my-auto w-full max-w-md py-10">
          <div data-tour="login-form" className="rounded-2xl border border-line bg-white p-7 shadow-sm lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
            <div>
              <h2 className="text-2xl font-bold text-ink">Masuk ke Akun</h2>
              <p className="mt-1.5 text-sm text-muted">
                Gunakan email Unpad Anda untuk mengakses simulasi dan rapor.
              </p>
            </div>

            <form onSubmit={onSubmit} noValidate className="mt-7 space-y-5">
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-ink">
                  Email Institusi
                </label>
                <div className="relative mt-1.5">
                  <Mail
                    size={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    id="email"
                    type="email"
                    autoComplete="username"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => setTouched(true)}
                    placeholder="nama@mail.unpad.ac.id"
                    aria-invalid={emailInvalid}
                    className={cn(inputCls, emailInvalid ? "border-red-400" : "border-line")}
                  />
                </div>
                {emailInvalid && (
                  <p className="mt-1.5 text-xs text-red-600">
                    Masukkan format email yang valid (mahasiswa &amp; dosen wajib @mail.unpad.ac.id).
                  </p>
                )}
                {!emailInvalid && touched && email.length > 0 && !isUnpadEmail(email) && (
                  <p className="mt-1.5 text-[11px] text-amber-800">
                    {isBareUnpadDomain
                      ? "Akun mahasiswa dan dosen wajib menggunakan @mail.unpad.ac.id (bukan @unpad.ac.id). Domain lain hanya untuk Administrator."
                      : "Email di luar @mail.unpad.ac.id hanya dapat digunakan untuk akun Administrator."}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-ink">
                  Password
                </label>
                <div className="relative mt-1.5">
                  <Lock
                    size={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    id="password"
                    type={show ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    className={cn(inputCls, "border-line pr-11")}
                  />
                  <button
                    type="button"
                    onClick={() => setShow((s) => !s)}
                    aria-label={show ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted transition hover:text-ink"
                  >
                    {show ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
                >
                  <TriangleAlert size={15} className="mt-0.5 shrink-0" /> {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-navy-900 py-3 text-sm font-semibold text-white transition hover:bg-navy-800 focus:outline-none focus:ring-2 focus:ring-gold-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Memeriksa...
                  </>
                ) : (
                  <>
                    Masuk <ArrowRight size={15} className="text-gold-400" />
                  </>
                )}
              </button>
            </form>

            <p className="mt-6 text-center text-xs leading-relaxed text-muted lg:text-left">
              Belum punya akun, lupa password, atau kesulitan masuk?{" "}
              <a
                href="mailto:vikie.unpad@gmail.com?subject=%5BVIKIE%5D%20Bantuan%20Akun%20%2F%20Lupa%20Password"
                className="font-semibold text-navy-900 underline decoration-navy-900/30 underline-offset-2 transition hover:text-navy-800 hover:decoration-navy-800"
              >
                Hubungi Admin Fakultas Farmasi Unpad (vikie.unpad@gmail.com)
              </a>
              .
            </p>
          </div>
        </main>

        <footer className="text-center text-xs text-muted lg:text-left">
          © 2026 VIKIE · Fakultas Farmasi Universitas Padjadjaran
        </footer>
      </div>
    </div>
  );
}
