import { Link, useParams, useSearchParams } from "react-router";
import { useCaseDetail } from "@/hooks/useCaseDetail";
import { useGoBack } from "@/hooks/useGoBack";
import { SwamedikasiBrief, type SessionKind } from "@/components/simulation/SwamedikasiBrief";
import { ResepAkutBrief } from "@/components/simulation/ResepAkutBrief";
import { ResepKronisBrief } from "@/components/simulation/ResepKronisBrief";
import { Loader2 } from "lucide-react";

export default function CaseBriefPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const mode: SessionKind = sp.get("mode") === "mandiri" ? "mandiri" : "praktikum";
  const tugasId = sp.get("tugas");
  const goBack = useGoBack(mode === "mandiri" ? "/?mode=mandiri" : "/");
  const { data, isLoading, isError } = useCaseDetail(id, mode, tugasId);

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center text-muted">
        <Loader2 size={32} className="animate-spin text-gold-400" />
        <p className="mt-4 animate-pulse text-sm font-medium">Mempersiapkan rekam medis pasien...</p>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-red-200 bg-red-50 p-8 text-center text-red-700">
        <p className="font-bold">Gagal memuat detail kasus.</p>
        <p className="mt-2 text-sm">Kasus tidak ditemukan atau terjadi gangguan jaringan.</p>
        <button
          type="button"
          onClick={() => goBack()}
          className="mt-4 inline-block font-semibold underline hover:text-red-900"
        >
          Kembali
        </button>
      </div>
    );
  }

  // Proteksi jika kelas mahasiswa sedang diarsipkan saat mengakses mode praktikum
  if (mode === "praktikum" && data.isClassArchived) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-8 text-center text-amber-900">
        <p className="font-bold">Akses Praktikum Dibatasi</p>
        <p className="mt-2 text-sm">
          Kelas Anda sedang diarsipkan sehingga Anda tidak dapat mengerjakan praktikum baru. Anda
          tetap dapat melihat riwayat rapor dan dokumentasi atau berlatih di Katalog Mandiri.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-4 text-sm font-semibold">
          <Link to="/riwayat" className="underline hover:text-amber-950">
            Buka Riwayat &amp; Rapor
          </Link>
          <Link to="/simulasi?tab=mandiri" className="underline hover:text-amber-950">
            Ke Katalog Mandiri
          </Link>
        </div>
      </div>
    );
  }

  // Proteksi jika percobaan praktikum sudah selesai (1x kesempatan per skenario)
  if (mode === "praktikum" && data.isPracticumCompleted) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-olive-600/30 bg-olive-100/70 p-8 text-center text-olive-900">
        <p className="font-bold">Praktikum Sudah Diselesaikan</p>
        <p className="mt-2 text-sm">
          Anda sudah menyelesaikan tugas praktikum untuk skenario ini. Anda dapat melihat rapor
          penilaian di Riwayat Simulasi atau berlatih ulang di Katalog Mandiri.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-4 text-sm font-semibold">
          <Link to="/riwayat" className="underline hover:text-olive-950">
            Lihat Rapor di Riwayat
          </Link>
          <Link to={`/simulasi/${data.id}?mode=mandiri`} className="underline hover:text-olive-950">
            Latihan Ulang (Mode Mandiri)
          </Link>
        </div>
      </div>
    );
  }

  // Proteksi jika kasus tidak sedang ditugaskan sebagai praktikum aktif untuk kelas mahasiswa
  if (mode === "praktikum" && data.isPracticumAssigned === false && !data.hasActiveSession) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-8 text-center text-amber-900">
        <p className="font-bold">Tugas Praktikum Tidak Tersedia</p>
        <p className="mt-2 text-sm">
          Skenario ini tidak sedang ditugaskan sebagai praktikum aktif untuk kelas Anda. Anda tetap
          dapat menggunakannya untuk latihan di Mode Mandiri.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-4 text-sm font-semibold">
          <Link to={`/simulasi/${data.id}?mode=mandiri`} className="underline hover:text-amber-950">
            Buka sebagai Latihan Mandiri
          </Link>
          <button
            type="button"
            onClick={() => goBack()}
            className="underline hover:text-amber-950"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  // Proteksi jika tenggat praktikum telah berakhir dan dosen tidak mengizinkan terlambat
  if (mode === "praktikum" && data.isDeadlineBlocked) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-red-200 bg-red-50 p-8 text-center text-red-900">
        <p className="font-bold">Tenggat Praktikum Telah Berakhir</p>
        <p className="mt-2 text-sm">
          Batas waktu pengerjaan tugas praktikum ini sudah lewat dan dosen menutup pengerjaan
          terlambat. Hubungi dosen pengampu apabila Anda memerlukan perpanjangan waktu.
        </p>
        <button
          type="button"
          onClick={() => goBack()}
          className="mt-4 inline-block text-sm font-semibold underline hover:text-red-950"
        >
          Kembali ke Daftar Tugas
        </button>
      </div>
    );
  }

  // Proteksi jika kasus tidak mengizinkan mode praktikum (mode mandiri selalu terbuka untuk skenario rilis)
  if (mode !== "mandiri" && !data.modes.includes(mode)) {
    return (
      <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-8 text-center text-amber-900">
        <p className="font-bold">Akses Ditolak</p>
        <p className="mt-2 text-sm">Kasus ini tidak dikonfigurasi untuk mode <b>{mode}</b>.</p>
        <button
          type="button"
          onClick={() => goBack()}
          className="mt-4 inline-block font-semibold underline hover:text-amber-950"
        >
          Kembali
        </button>
      </div>
    );
  }

  // Normalisasi kategori menjadi huruf besar semua agar aman dari typo dosen
  const category = (data.category || "").toUpperCase();

  // Deteksi cerdas berdasarkan kata kunci (keywords)
  if (category.includes("KRONIS")) {
    return <ResepKronisBrief c={data} mode={mode} />;
  } 
  else if (category.includes("AKUT") || (category.includes("RESEP") && !category.includes("KRONIS"))) {
    return <ResepAkutBrief c={data} mode={mode} />;
  } 
  else {
    // Fallback default: Jika bukan resep (atau jenis skenario baru), gunakan tampilan Swamedikasi 
    // karena ini adalah layout standar (data terbuka) paling aman.
    return <SwamedikasiBrief c={data} mode={mode} />;
  }
}