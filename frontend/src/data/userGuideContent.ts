import type { Role } from "@/types/auth";

export interface GuideStepItem {
  text: string;
  subItems?: string[];
}

export interface GuideCard {
  id: string;
  number: number;
  title: string;
  steps: GuideStepItem[];
  note?: {
    label: string;
    text: string;
    tone?: "info" | "warning";
  };
  figureNumber: number;
  figureWindowTitle: string;
  figurePlaceholderTitle: string;
  figurePlaceholderHint: string;
  figureCaption: string;
  /** Isi path gambar (mis. "/panduan/login.png") jika tangkapan layar asli sudah siap */
  imageSrc?: string;
}

export interface GuideSection {
  id: string;
  heading: string;
  subtitle: string;
  cards: GuideCard[];
}

export const GENERAL_GUIDE_SECTION: GuideSection = {
  id: "panduan-umum",
  heading: "Panduan Umum",
  subtitle: "Berlaku untuk seluruh pengguna VIKIE (Mahasiswa, Dosen, dan Admin).",
  cards: [
    {
      id: "login-awal",
      number: 1,
      title: "Akses & Login Awal",
      steps: [
        {
          text: "Buka aplikasi web VIKIE melalui peramban modern (Google Chrome, Microsoft Edge, atau Firefox).",
        },
        {
          text: "Masukkan Email institusi (@mail.unpad.ac.id) dan Kata Sandi Anda.",
        },
        {
          text: "Pengguna baru (Mahasiswa & Dosen): gunakan kata sandi bawaan berupa tanggal lahir masing-masing dengan format 8 digit angka DDMMYYYY (contoh: 15082005 untuk 15 Agustus 2005).",
        },
        {
          text: "Klik tombol Masuk ke Simulator untuk masuk ke portal.",
        },
      ],
      figureNumber: 1,
      figureWindowTitle: "Masuk ke VIKIE",
      figurePlaceholderTitle: "Placeholder Gambar — Halaman Login",
      figurePlaceholderHint: "Tangkapan layar form login email institusi, input kata sandi, dan tombol Masuk.",
      figureCaption: "Gambar 1. Halaman login aplikasi web VIKIE.",
    },
    {
      id: "wajib-ganti-password",
      number: 2,
      title: "Wajib Ganti Password Pertama Kali",
      steps: [
        {
          text: "Saat pertama kali masuk menggunakan kata sandi bawaan, sistem otomatis mengarahkan Anda ke halaman Buat Kata Sandi Baru.",
        },
        {
          text: "Masukkan kata sandi baru yang kuat (minimal 8 karakter) dan ulangi pada kolom konfirmasi.",
        },
        {
          text: "Klik Simpan & Masuk ke Portal. Menu utama akan terbuka setelah kata sandi berhasil diperbarui.",
        },
      ],
      figureNumber: 2,
      figureWindowTitle: "Buat Kata Sandi Baru",
      figurePlaceholderTitle: "Placeholder Gambar — Halaman Ganti Password Awal",
      figurePlaceholderHint: "Tangkapan layar form ganti kata sandi pertama kali beserta indikator validasi.",
      figureCaption: "Gambar 2. Halaman wajib ganti kata sandi pada login pertama.",
    },
    {
      id: "lupa-password",
      number: 3,
      title: "Lupa Password",
      steps: [
        {
          text: "Hubungi Admin Program Studi untuk meminta reset kata sandi akun Anda.",
        },
        {
          text: "Admin akan mengembalikan kata sandi ke tanggal lahir Anda (format DDMMYYYY) dan mengaktifkan kembali mode wajib ganti kata sandi.",
        },
        {
          text: "Masuk kembali menggunakan tanggal lahir (DDMMYYYY), lalu buat kata sandi baru seperti langkah sebelumnya.",
        },
      ],
      figureNumber: 3,
      figureWindowTitle: "Alur Pemulihan Kata Sandi",
      figurePlaceholderTitle: "Placeholder Gambar — Alur Reset Password",
      figurePlaceholderHint: "Ilustrasi atau tangkapan layar alur permintaan reset sandi ke Admin.",
      figureCaption: "Gambar 3. Alur pemulihan kata sandi melalui Admin.",
    },
  ],
};

export const ROLE_GUIDE_SECTIONS: Record<Role, GuideSection> = {
  mahasiswa: {
    id: "panduan-mahasiswa",
    heading: "Panduan Mahasiswa",
    subtitle:
      "Pelaksanaan simulasi konseling KIE bersama pasien virtual, pengisian dokumentasi kefarmasian, dan pembacaan rapor evaluasi.",
    cards: [
      {
        id: "mhs-pilih-skenario",
        number: 1,
        title: "Mengakses & Memilih Skenario Praktikum",
        steps: [
          {
            text: "Buka Dashboard Mahasiswa untuk melihat daftar tugas praktikum aktif sesuai kelas yang diikuti maupun menu Katalog Kasus untuk latihan mandiri.",
          },
          {
            text: "Pilih skenario yang tersedia (Resep Akut, Resep Kronis, atau Swamedikasi) lalu baca Brief Kasus (resep atau keluhan awal pasien) dan pastikan mikrofon siap sebelum memulai.",
          },
          {
            text: "Jika masih ada sesi yang belum selesai, klik Lanjutkan Sesi untuk meneruskan percakapan terakhir.",
          },
        ],
        figureNumber: 1,
        figureWindowTitle: "Dashboard & Brief Kasus Mahasiswa",
        figurePlaceholderTitle: "Dashboard & Brief Kasus",
        figurePlaceholderHint: "Daftar tugas praktikum di Dashboard Mahasiswa dan halaman Brief Kasus.",
        figureCaption: "Gambar 1. Pemilihan skenario praktikum dan pratinjau brief kasus (ilustrasi).",
      },
      {
        id: "mhs-simulasi",
        number: 2,
        title: "Melaksanakan Simulasi Konseling KIE",
        steps: [
          {
            text: "Jalankan sesi konseling menggunakan input suara (mikrofon) atau input teks sesuai ketentuan praktikum.",
          },
          {
            text: "Ikuti alur konseling klinis secara sistematis:",
            subItems: [
              "Salam, perkenalan diri sebagai apoteker, dan verifikasi identitas pasien.",
              "Gali informasi awal dengan pendekatan Three Prime Questions (3PQ), riwayat alergi, dan riwayat pengobatan.",
              "Berikan edukasi farmakoterapi yang lengkap, akurat, dan berbahasa awam (indikasi, aturan pakai/rekonstitusi, penyimpanan, efek samping, serta pencegahan interaksi obat bila ada).",
              "Lakukan verifikasi pemahaman akhir (teach-back) dan tutup sesi secara profesional.",
            ],
          },
          {
            text: "Klik Selesai Sesi apabila seluruh rangkaian konseling telah tuntas.",
          },
        ],
        figureNumber: 2,
        figureWindowTitle: "Ruang Simulasi Konseling KIE",
        figurePlaceholderTitle: "Antarmuka Simulasi Pasien Virtual",
        figurePlaceholderHint: "Ruang simulasi suara/teks, kontrol mikrofon, dan tombol Selesai Sesi.",
        figureCaption: "Gambar 2. Ruang simulasi konseling KIE bersama pasien virtual (ilustrasi).",
      },
      {
        id: "mhs-dokumentasi",
        number: 3,
        title: "Mengisi Formulir Dokumentasi Konseling",
        steps: [
          {
            text: "Setelah simulasi selesai, buka halaman Dokumentasi Konseling (mengacu pada Formulir 5 / Formulir 7 Permenkes RI No. 73 Tahun 2016).",
          },
          {
            text: "Lengkapi seluruh bagian formulir: identitas pasien, riwayat alergi/penyakit/obat, daftar obat & aturan pakai, ringkasan edukasi, serta rencana tindak lanjut.",
          },
          {
            text: "Klik Kirim Dokumentasi untuk memproses penilaian kelengkapan, akurasi klinis, dan konsistensi transkrip.",
          },
        ],
        note: {
          label: "Penting — Integritas Dokumentasi",
          text: "Pastikan seluruh data dan edukasi yang ditulis benar-benar terjadi selama percakapan. Sistem akan mendeteksi ketidakcocokan atau klaim edukasi yang tidak pernah disampaikan pada transkrip.",
          tone: "warning",
        },
        figureNumber: 3,
        figureWindowTitle: "Formulir Dokumentasi Konseling (Form 5 & 7)",
        figurePlaceholderTitle: "Formulir Dokumentasi Konseling",
        figurePlaceholderHint: "Form dokumentasi pasien, ringkasan edukasi, dan tombol Kirim Dokumentasi.",
        figureCaption: "Gambar 3. Formulir Dokumentasi Konseling sesuai Permenkes 73/2016 (ilustrasi).",
      },
      {
        id: "mhs-rapor",
        number: 4,
        title: "Membaca Rapor Evaluasi KIE & Rapor Dokumentasi",
        steps: [
          {
            text: "Buka menu Riwayat Simulasi untuk mengakses dua rapor terpisah dari setiap sesi yang telah selesai.",
          },
          {
            text: "Pada Rapor Evaluasi KIE, tinjau Nilai Gabungan Praktikum (Skor Sistem, Nilai Dosen, dan Nilai Resmi Akhir), 5 Pilar Komunikasi PaCT (Tool A–E), Konten Klinis & Kesalahan Kritis, Umpan Balik Kualitatif & Komentar Dosen, serta Pengamatan Vokal & Transkrip lengkap (dapat diunduh PDF).",
          },
          {
            text: "Pada Rapor Dokumentasi, tinjau skor Kelengkapan, Akurasi Klinis, dan Konsistensi Transkrip beserta temuan ketidaksesuaian dan saran perbaikan pencatatan.",
          },
        ],
        figureNumber: 4,
        figureWindowTitle: "Rapor Evaluasi KIE & Rapor Dokumentasi",
        figurePlaceholderTitle: "Halaman Rapor Evaluasi",
        figurePlaceholderHint: "Ringkasan nilai gabungan, rincian 5 pilar PaCT, konten klinis, dan rapor dokumentasi.",
        figureCaption: "Gambar 4. Tampilan Rapor Evaluasi KIE dan Rapor Dokumentasi mahasiswa (ilustrasi).",
      },
    ],
  },

  dosen: {
    id: "panduan-dosen",
    heading: "Panduan Dosen",
    subtitle:
      "Pengelolaan skenario kasus, pemantauan progres kelas, verifikasi bukti evaluasi AI, dan penetapan nilai resmi mahasiswa.",
    cards: [
      {
        id: "dosen-dashboard",
        number: 1,
        title: "Memantau Dashboard Dosen",
        steps: [
          {
            text: "Buka Dashboard Dosen untuk memantau 3 kartu KPI utama kelas yang diampu: Rerata Nilai Gabungan, Antrean Perlu Ditinjau, dan Tingkat Penyelesaian Sesi.",
          },
          {
            text: "Tinjau ringkasan 5 Pilar Kompetensi PaCT (Pilar A sampai E) di samping tabel untuk mendeteksi aspek komunikasi kelas yang paling perlu ditingkatkan.",
          },
          {
            text: "Gunakan tabel cuplikan sesi mahasiswa (lengkap dengan filter pencarian nama/NPM, status, dan kelas) untuk langsung membuka sesi yang membutuhkan tinjauan.",
          },
        ],
        figureNumber: 1,
        figureWindowTitle: "Dashboard Dosen",
        figurePlaceholderTitle: "Dashboard Dosen",
        figurePlaceholderHint: "3 kartu KPI, tabel cuplikan sesi, dan grafik 5 pilar PaCT.",
        figureCaption: "Gambar 1. Ringkasan KPI, antrean sesi, dan capaian PaCT di Dashboard Dosen (ilustrasi).",
      },
      {
        id: "dosen-bank-kasus",
        number: 2,
        title: "Mengelola Bank Kasus & Studio Skenario",
        steps: [
          {
            text: "Buka menu Bank Kasus atau klik + Buat Skenario Baru untuk menyusun kasus pasien virtual, persona, kunci jawaban, dan butir rubrik penilaian.",
          },
          {
            text: "Pahami siklus status skenario:",
            subItems: [
              "Draft: Skenario masih disusun dan dapat diedit bebas.",
              "Rilis: Skenario sudah final, siap ditugaskan ke kelas, dan terkunci agar standar penilaian konsisten. Buat versi baru bila perlu revisi.",
              "Arsip: Skenario lama yang tidak lagi dipakai pada periode berjalan.",
            ],
          },
          {
            text: "Buka menu Penugasan Praktikum (atau tombol Tugaskan ke Kelas) untuk menjadwalkan skenario berstatus Rilis beserta tenggat waktunya.",
          },
        ],
        figureNumber: 2,
        figureWindowTitle: "Bank Kasus & Studio Skenario",
        figurePlaceholderTitle: "Bank Kasus & Wizard Skenario",
        figurePlaceholderHint: "Daftar skenario (Draft/Rilis/Arsip) dan tombol penugasan ke kelas.",
        figureCaption: "Gambar 2. Pengelolaan Bank Kasus, status rilis skenario, dan penugasan kelas (ilustrasi).",
      },
      {
        id: "dosen-tinjau-override",
        number: 3,
        title: "Meninjau Sesi & Melakukan Override Nilai",
        steps: [
          {
            text: "Buka menu Antrean Tinjauan lalu pilih sesi mahasiswa untuk masuk ke halaman Tinjauan Rapor.",
          },
          {
            text: "Audit bukti di panel kiri: periksa Transkrip percakapan (kode giliran MHS-*/PSN-*), rincian PaCT (A–E) & Konten Klinis, kesalahan kritis, umpan balik kualitatif, pengamatan vokal, Rapor Dokumentasi (anti-fabrikasi), serta Log Audit.",
          },
          {
            text: "Tetapkan nilai resmi di panel kanan (override bebas status — dapat diubah kapan saja pada status Perlu Ditinjau, Otomatis, maupun Selesai Ditinjau). Nilai asli komputasi AI tetap tersimpan terpisah sebagai jejak audit.",
          },
          {
            text: "Tambahkan Komentar Dosen untuk Mahasiswa (tampil di rapor mahasiswa) dan Alasan Perubahan (tercatat di log audit), lalu klik Simpan Tinjauan & Tetapkan Nilai Resmi.",
          },
        ],
        figureNumber: 3,
        figureWindowTitle: "Halaman Tinjauan Rapor & Override Dosen",
        figurePlaceholderTitle: "Tinjauan Rapor & Form Override",
        figurePlaceholderHint: "Layout dua kolom: bukti evaluasi & transkrip di kiri, form override nilai di kanan.",
        figureCaption: "Gambar 3. Audit bukti evaluasi AI dan penetapan nilai resmi oleh Dosen (ilustrasi).",
      },
      {
        id: "dosen-rekap",
        number: 4,
        title: "Rekap Kelas & Analitik",
        steps: [
          {
            text: "Buka menu Rekap Kelas untuk melihat rekapitulasi nilai resmi seluruh mahasiswa berdasarkan filter Kelas, Tugas/Skenario, Status Evaluasi, dan pencarian praktikan.",
          },
          {
            text: "Amati panel Agregat 5 Pilar PaCT dan Radar Kesalahan Klinis untuk bahan evaluasi pembelajaran kelas.",
          },
          {
            text: "Klik Ekspor CSV untuk mengunduh rekap nilai praktikum dalam format spreadsheet.",
          },
        ],
        figureNumber: 4,
        figureWindowTitle: "Rekap Kelas & Analitik",
        figurePlaceholderTitle: "Rekap Kelas & Analitik",
        figurePlaceholderHint: "Filter kelas/tugas, radar kesalahan klinis, tabel nilai, dan tombol Ekspor CSV.",
        figureCaption: "Gambar 4. Halaman Rekap Kelas & Analitik beserta ekspor CSV (ilustrasi).",
      },
    ],
  },

  admin: {
    id: "panduan-admin",
    heading: "Panduan Admin",
    subtitle:
      "Pengelolaan akun Mahasiswa & Dosen, impor massal, struktur kelas akademik, plotting dosen, dan pemantauan layanan sistem.",
    cards: [
      {
        id: "admin-pengguna",
        number: 1,
        title: "Mengelola Akun Pengguna (Mahasiswa & Dosen)",
        steps: [
          {
            text: "Buka menu Manajemen Pengguna lalu pilih tab Mahasiswa atau Dosen.",
          },
          {
            text: "Pendaftaran Satuan (+ Tambah Manual): isi Nama Lengkap, NPM/NIP, Email institusi, Kelas (khusus mahasiswa), dan Tanggal Lahir. Password default DDMMYYYY dibuat otomatis.",
          },
          {
            text: "Impor Massal (Impor CSV / Excel): unduh template baku (Mahasiswa: nama_lengkap, npm, email, kelas, tanggal_lahir; Dosen: nama_lengkap, nip_nidn, email, tanggal_lahir), isi tanggal lahir dengan format YYYY-MM-DD, unggah file untuk melihat Pratinjau Validasi, lalu klik Impor.",
          },
          {
            text: "Pemeliharaan Akun per baris: gunakan Edit untuk memperbaiki identitas/kelas, Reset Sandi untuk mengembalikan password ke DDMMYYYY (wajib ganti saat login), dan Aktifkan/Nonaktifkan untuk membatasi akses tanpa menghapus riwayat praktikum.",
          },
        ],
        figureNumber: 1,
        figureWindowTitle: "Manajemen Pengguna & Impor CSV / Excel",
        figurePlaceholderTitle: "Manajemen Pengguna & Modal Impor",
        figurePlaceholderHint: "Daftar akun Mahasiswa/Dosen, tombol Tambah Manual, dan modal pratinjau Impor CSV/Excel.",
        figureCaption: "Gambar 1. Pengelolaan akun satuan, impor massal, dan pemeliharaan akun pengguna (ilustrasi).",
      },
      {
        id: "admin-kelas",
        number: 2,
        title: "Mengelola Kelas, Plotting Dosen & Log Sistem",
        steps: [
          {
            text: "Buka menu Kelas & Tahun Ajaran untuk membuat atau mengedit kelas/blok praktikum lengkap dengan kode kelas, tahun ajaran aktif, dan status aktif.",
          },
          {
            text: "Klik Plotting Dosen pada kartu kelas untuk menambahkan satu atau beberapa Dosen agar mereka dapat mengampu, meninjau sesi, dan melihat rekap nilai kelas tersebut.",
          },
          {
            text: "Klik Anggota Kelas untuk menambahkan, memindahkan, atau mengeluarkan mahasiswa dari daftar peserta kelas secara massal.",
          },
          {
            text: "Buka menu Log & Pemeliharaan untuk memantau riwayat aktivitas admin serta memeriksa status koneksi Database, Auth Admin, dan layanan AI sebelum praktikum dimulai.",
          },
        ],
        figureNumber: 2,
        figureWindowTitle: "Kelas & Tahun Ajaran · Plotting Dosen",
        figurePlaceholderTitle: "Manajemen Kelas & Plotting Dosen",
        figurePlaceholderHint: "Kartu kelas, modal Plotting Dosen, dan modal Anggota Kelas massal.",
        figureCaption: "Gambar 2. Pengelolaan kelas per tahun ajaran, plotting dosen, dan anggota kelas (ilustrasi).",
      },
    ],
  },
};
