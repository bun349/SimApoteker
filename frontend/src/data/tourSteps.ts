import type { Role } from "@/types/auth";

export interface TourStep {
  id: string;
  /** CSS selector target yang disorot; null/undefined berarti modal tampil di tengah layar */
  target?: string | null;
  title: string;
  description: string;
  /** Callback opsional sebelum langkah aktif (mis. pindah tab otomatis) */
  onEnter?: () => void;
}

export interface PageTourConfig {
  key: string;
  badge: string;
  /** Jalankan otomatis sekali pada kunjungan pertama ke halaman ini */
  autoStart?: boolean;
  steps: TourStep[];
  /** Callback opsional saat panduan selesai, dilewati, atau ditutup */
  onExit?: () => void;
}

function sidebarMenuSteps(role?: Role): TourStep[] {
  if (role === "dosen") {
    return [
      {
        id: "nav-dosen-dashboard",
        target: '[data-tour="nav-dosen-dashboard"]',
        title: "Menu Dashboard Dosen",
        description:
          "Menuju ringkasan utama pengajaran yang berisi KPI kelas, daftar sesi mahasiswa terbaru, serta akses cepat untuk membuat skenario baru.",
      },
      {
        id: "nav-dosen-antrean",
        target: '[data-tour="nav-dosen-antrean"]',
        title: "Menu Antrean Tinjauan",
        description:
          "Membuka daftar sesi praktikum maupun dokumentasi konseling mahasiswa yang memerlukan verifikasi dosen (karena kesalahan kritis, nilai di sekitar batas kelulusan, atau ketidaksesuaian catatan) untuk ditetapkan nilai resminya.",
      },
      {
        id: "nav-dosen-rekap",
        target: '[data-tour="nav-dosen-rekap"]',
        title: "Menu Rekap Kelas",
        description:
          "Membuka tabel rekap nilai mahasiswa per kelas (aktif maupun arsip) dan per tugas, rincian skor Komunikasi & Konten Klinis, analitik 5 Pilar Komunikasi, radar kesalahan klinis, serta ekspor CSV.",
      },
      {
        id: "nav-dosen-kasus",
        target: '[data-tour="nav-dosen-kasus"]',
        title: "Menu Bank Kasus",
        description:
          "Membuka daftar seluruh skenario KIE (draf, rilis resmi, dan arsip) sekaligus akses untuk membuat atau merevisi skenario baru melalui penyusunan 8 langkah.",
      },
      {
        id: "nav-dosen-penugasan",
        target: '[data-tour="nav-dosen-penugasan"]',
        title: "Menu Penugasan Praktikum",
        description:
          "Membuka halaman distribusi tugas untuk menugaskan skenario rilis ke kelas aktif lengkap dengan pengaturan tenggat waktu (deadline) dan pantauan progres.",
      },
      {
        id: "nav-dosen-pengaturan",
        target: '[data-tour="nav-dosen-pengaturan"]',
        title: "Menu Pengaturan Akun",
        description:
          "Membuka informasi profil dosen, pengaturan tampilan & ukuran huruf, preferensi akun, serta formulir untuk mengganti kata sandi.",
      },
    ];
  }

  if (role === "admin") {
    return [
      {
        id: "nav-admin-dashboard",
        target: '[data-tour="nav-admin-dashboard"]',
        title: "Menu Dashboard Admin",
        description:
          "Menuju halaman ringkasan sistem berisi statistik jumlah mahasiswa/dosen aktif, jumlah kelas aktif, status layanan, dan aktivitas audit terbaru.",
      },
      {
        id: "nav-admin-pengguna",
        target: '[data-tour="nav-admin-pengguna"]',
        title: "Menu Manajemen Pengguna",
        description:
          "Membuka pengelolaan akun Mahasiswa dan Dosen: tambah akun manual, impor massal CSV/Excel, ubah profil/kelas, reset sandi ke DDMMYYYY, dan aktif/nonaktifkan akun.",
      },
      {
        id: "nav-admin-kelas",
        target: '[data-tour="nav-admin-kelas"]',
        title: "Menu Kelas & Tahun Ajaran",
        description:
          "Membuka pengelolaan kelas per tahun ajaran, plotting dosen pengampu, penambahan anggota mahasiswa, hingga pengarsipan kelas antar-semester.",
      },
      {
        id: "nav-admin-audit",
        target: '[data-tour="nav-admin-audit"]',
        title: "Menu Log & Pemeliharaan",
        description:
          "Membuka pemantauan status kesehatan layanan (Basis Data, Auth, Gemini AI, Groq STT, ElevenLabs TTS) beserta riwayat log aktivitas administrator.",
      },
      {
        id: "nav-admin-pengaturan",
        target: '[data-tour="nav-admin-pengaturan"]',
        title: "Menu Pengaturan Akun",
        description:
          "Membuka halaman informasi akun administrator dan formulir pembaruan kata sandi.",
      },
    ];
  }

  return [
    {
      id: "nav-mhs-dashboard",
      target: '[data-tour="nav-mhs-dashboard"]',
      title: "Menu Dashboard",
      description:
        "Menuju halaman utama yang menampilkan ringkasan skor capaian, pemilih mode Praktikum/Mandiri, 3 skenario terbaru, dan riwayat sesi terakhir.",
    },
    {
      id: "nav-mhs-simulasi",
      target: '[data-tour="nav-mhs-simulasi"]',
      title: "Menu Katalog Kasus",
      description:
        "Membuka seluruh daftar tugas praktikum terjadwal dan katalog latihan mandiri lengkap dengan pencarian serta filter Swamedikasi, Resep Akut, dan Resep Kronis.",
    },
    {
      id: "nav-mhs-riwayat",
      target: '[data-tour="nav-mhs-riwayat"]',
      title: "Menu Riwayat Simulasi",
      description:
        "Membuka arsip seluruh sesi konseling yang pernah Anda jalankan beserta nilai resmi, status tinjauan dosen, rapor KIE, dan rapor dokumentasi.",
    },
    {
      id: "nav-mhs-pengaturan",
      target: '[data-tour="nav-mhs-pengaturan"]',
      title: "Menu Pengaturan",
      description:
        "Membuka halaman profil akun mahasiswa, pengaturan tampilan & ukuran huruf, serta formulir untuk mengubah kata sandi akun Anda.",
    },
    {
      id: "nav-mhs-panduan",
      target: '[data-tour="nav-mhs-panduan"]',
      title: "Menu Panduan Evaluasi",
      description:
        "Membuka panduan lengkap rubrik penilaian Komunikasi, Konten Klinis, Dokumentasi, dan Tata Tertib praktikum.",
    },
    {
      id: "nav-bantuan",
      target: '[data-tour="nav-bantuan"]',
      title: "Fitur Bantuan",
      description:
        "Akses Pusat Bantuan, FAQ, dan panduan penggunaan fitur VIKIE kapan saja jika Anda mengalami kendala.",
    },
  ];
}

function shellNavSteps(homeLabel: string, role?: Role): TourStep[] {
  const steps: TourStep[] = [
    {
      id: "topbar-brand",
      target: '[data-tour="topbar-brand"]',
      title: `Halaman ${homeLabel}`,
      description: `Klik logo VIKIE untuk kembali ke halaman utama ${homeLabel.toLowerCase()} kapan saja dari menu mana pun.`,
    },
    {
      id: "topbar-sidebar-toggle",
      target: '[data-tour="topbar-sidebar-toggle"]',
      title: "Buka / Tutup Menu Samping",
      description:
        "Gunakan tombol ini untuk menutup atau menampilkan menu navigasi samping agar area kerja lebih lega.",
    },
    ...sidebarMenuSteps(role),
  ];

  if (role === "mahasiswa") {
    steps.push({
      id: "topbar-deadline",
      target: '[data-tour="topbar-deadline"]',
      title: "Pengingat Tenggat Praktikum",
      description:
        "Ikon lonceng menampilkan daftar tugas praktikum yang mendekati batas waktu pengerjaan.",
    });
  }

  steps.push(
    {
      id: "topbar-theme",
      target: '[data-tour="topbar-theme"]',
      title: "Mode Gelap / Terang",
      description:
        "Klik ikon bulan/matahari untuk beralih antara mode terang dan mode gelap (Dark Mode) sesuai kenyamanan mata Anda.",
    },
    {
      id: "topbar-font",
      target: '[data-tour="topbar-font"]',
      title: "Perbesar / Perkecil Huruf",
      description:
        "Gunakan tombol Aa untuk memperbesar, memperkecil, atau mereset ukuran huruf di seluruh aplikasi.",
    },
    {
      id: "topbar-user",
      target: '[data-tour="topbar-user"]',
      title: "Identitas Akun & Keluar",
      description:
        "Menampilkan nama serta peran aktif Anda. Gunakan tombol Keluar untuk mengakhiri sesi akun.",
    },
  );

  return steps;
}

export function resolvePageTour(pathname: string, role?: Role): PageTourConfig {
  const path = pathname.replace(/\/+$/, "") || "/";

  // ===== AUTH =====
  if (path === "/login") {
    return {
      key: "login",
      badge: "Panduan Masuk",
      autoStart: false,
      steps: [
        {
          id: "login-form",
          target: '[data-tour="login-form"]',
          title: "Masuk ke Akun VIKIE",
          description:
            "Masukkan email institusi dan kata sandi akun Anda. Jika pertama kali masuk, gunakan tanggal lahir format DDMMYYYY sesuai arahan Admin.",
        },
      ],
    };
  }

  if (path === "/ganti-password") {
    return {
      key: "force_password",
      badge: "Panduan Keamanan",
      autoStart: false,
      steps: [
        {
          id: "force-password-card",
          target: '[data-tour="force-password-form"]',
          title: "Pembaruan Kata Sandi Awal",
          description:
            "Demi keamanan akun, ganti kata sandi bawaan dengan kata sandi baru minimal 8 karakter sebelum melanjutkan ke dashboard.",
        },
      ],
    };
  }

  if (path === "/reset-password") {
    return {
      key: "reset_password",
      badge: "Panduan Atur Ulang Sandi",
      autoStart: false,
      steps: [
        {
          id: "reset-password-card",
          target: null,
          title: "Atur Ulang Kata Sandi",
          description:
            "Masukkan kata sandi baru minimal 8 karakter lalu konfirmasi ulang untuk menyelesaikan pemulihan akses akun Anda.",
        },
      ],
    };
  }

  // ===== PENGATURAN AKUN (SEMUA PERAN) =====
  if (path === "/pengaturan" || path === "/dosen/pengaturan" || path === "/admin/pengaturan") {
    return {
      key: `settings_${role ?? "user"}`,
      badge: "Panduan Pengaturan",
      autoStart: false,
      steps: [
        {
          id: "settings-profile",
          target: '[data-tour="settings-profile"]',
          title: "Informasi Profil Akun",
          description:
            "Periksa identitas akun, email terdaftar, nomor induk, dan kelas aktif Anda di kartu ini.",
        },
        {
          id: "settings-display",
          target: '[data-tour="settings-display"]',
          title: "Atur Tampilan & Ukuran Huruf",
          description:
            "Sesuaikan mode warna terang/gelap (Dark Mode) serta skala ukuran huruf agar nyaman dibaca.",
        },
        {
          id: "settings-password",
          target: '[data-tour="settings-password"]',
          title: "Ubah Kata Sandi",
          description:
            "Perbarui kata sandi akun kapan saja dengan memasukkan kata sandi saat ini dan kata sandi baru.",
        },
      ],
    };
  }

  // ===== MAHASISWA =====
  if (path === "/") {
    return {
      key: "mhs_dashboard",
      badge: "Panduan Beranda",
      autoStart: true,
      steps: [
        ...shellNavSteps("Beranda", "mahasiswa"),
        {
          id: "mhs-dashboard-stats",
          target: '[data-tour="mhs-dashboard-stats"]',
          title: "Ringkasan Capaian Anda",
          description:
            "Pantau jumlah sesi selesai, rata-rata skor KIE terbaru, serta progres tugas praktikum Anda.",
        },
        {
          id: "mhs-mode-cards",
          target: '[data-tour="mhs-mode-cards"]',
          title: "Pilih Mode Praktikum atau Mandiri",
          description:
            "Beralih antara Praktikum Terjadwal (dinilai resmi oleh dosen) dan Latihan Mandiri (bebas berlatih berulang kali).",
        },
        {
          id: "mhs-case-list",
          target: '[data-tour="mhs-case-list"]',
          title: "Daftar Skenario Kasus",
          description:
            "Pilih skenario praktikum yang ingin Anda jalankan simulasinya, lalu klik untuk melihat brief kasus.",
        },
        {
          id: "mhs-history-table",
          target: '[data-tour="mhs-history-table"]',
          title: "Riwayat Sesi Terakhir",
          description:
            "Lihat sesi terakhir yang pernah Anda kerjakan dan buka rapor evaluasi secara cepat dari tabel ini.",
        },
      ],
    };
  }

  if (path === "/simulasi") {
    return {
      key: "mhs_catalog",
      badge: "Panduan Katalog Kasus",
      autoStart: false,
      steps: [
        {
          id: "catalog-tabs",
          target: '[data-tour="catalog-tabs"]',
          title: "Filter Mode Simulasi",
          description:
            "Pilih tab Praktikum Terjadwal untuk melihat tugas dari dosen atau tab Latihan Mandiri untuk semua skenario rilis.",
        },
        {
          id: "catalog-search",
          target: '[data-tour="catalog-search"]',
          title: "Cari & Saring Kategori Kasus",
          description:
            "Ketik judul kasus atau nama pasien, lalu saring berdasarkan kategori Swamedikasi, Resep Akut, atau Resep Kronis.",
        },
        {
          id: "catalog-grid",
          target: '[data-tour="catalog-grid"]',
          title: "Kartu Skenario Kasus",
          description:
            "Klik salah satu kartu kasus untuk membuka halaman brief pasien, melihat resep (jika ada), dan memulai sesi.",
        },
      ],
    };
  }

  if (/^\/simulasi\/[^/]+\/sesi$/.test(path)) {
    return {
      key: "mhs_session",
      badge: "Panduan Ruang Simulasi",
      autoStart: false,
      steps: [
        {
          id: "session-header",
          target: '[data-tour="session-header"]',
          title: "Header Sesi & Timer",
          description:
            "Pantau judul skenario dan durasi simulasi berjalan di pojok kanan atas.",
        },
        {
          id: "session-avatar",
          target: '[data-tour="session-avatar"]',
          title: "Pasien Virtual 3D",
          description:
            "Perhatikan ekspresi wajah, suara, dan balon ucapan pasien virtual. Setelah Anda menutup konseling dan pasien berpamitan, tombol Selesaikan Sesi akan muncul otomatis di dalam balon percakapan.",
        },
        {
          id: "session-transcript",
          target: '[data-tour="session-transcript"]',
          title: "Transkrip & Salinan Resep",
          description:
            "Klik tombol Transkrip untuk membuka riwayat dialog secara real-time. Untuk kasus Resep Akut & Kronis, tombol Salinan Resep tersedia tepat di bawahnya.",
        },
        {
          id: "session-controls",
          target: '[data-tour="session-controls"]',
          title: "Kontrol Mikrofon (Tekan / Tahan Spasi)",
          description:
            "Klik tombol rekam atau tahan tombol Spasi untuk berbicara ke pasien; setelah selesai berbicara, suara Anda otomatis ditranskripsi dan langsung terkirim.",
        },
        {
          id: "session-early-finish",
          target: '[data-tour="session-early-finish"]',
          title: "Akhiri Lebih Awal & Lanjut Pasca-Sesi",
          description:
            "Gunakan tombol ini bila ingin mengakhiri sesi sebelum pasien berpamitan. Setelah sesi selesai, Anda akan diarahkan ke formulir dokumentasi (bila diaktifkan dosen) atau langsung ke Rapor Evaluasi.",
        },
      ],
    };
  }

  if (/^\/simulasi\/[^/]+$/.test(path)) {
    return {
      key: "mhs_case_brief",
      badge: "Panduan Brief Kasus",
      autoStart: false,
      steps: [
        {
          id: "brief-instruction",
          target: '[data-tour="brief-instruction"]',
          title: "Instruksi Tugas",
          description:
            "Baca arahan tugas operasional secara saksama sebelum memulai dialog konseling dengan pasien virtual.",
        },
        {
          id: "brief-patient",
          target: '[data-tour="brief-patient"]',
          title: "Identitas Pasien",
          description:
            "Pelajari profil pasien serta catatan pembukaan sesi sebelum memulai percakapan konseling.",
        },
        {
          id: "brief-context",
          target: '[data-tour="brief-context"]',
          title: "Resep / Situasi Layanan",
          description:
            "Periksa lembar resep dokter (beserta status kunjungan & iter pada Resep Kronis) atau konteks situasi layanan swamedikasi.",
        },
        {
          id: "brief-mic",
          target: '[data-tour="brief-mic"]',
          title: "Pemeriksaan Mikrofon",
          description:
            "Pastikan izin mikrofon aktif dan perangkat suara terdeteksi siap agar fitur rekam suara dan pengamatan vokal berjalan optimal.",
        },
        {
          id: "brief-timer",
          target: '[data-tour="brief-timer"]',
          title: "Pengaturan Waktu Latihan / Ketentuan Praktikum",
          description:
            "Atur durasi latihan pada mode Mandiri atau periksa batas waktu resmi simulasi & dokumentasi pada mode Praktikum.",
        },
        {
          id: "brief-rules",
          target: '[data-tour="brief-rules"]',
          title: "Shortcut Tata Tertib & Alur",
          description:
            "Buka ringkasan tata tertib praktikum dan alur simulasi KIE kapan saja sebelum memulai sesi.",
        },
        {
          id: "brief-start",
          target: '[data-tour="brief-start"]',
          title: "Mulai Simulasi",
          description:
            "Setelah seluruh persiapan siap, klik tombol ini untuk masuk ke ruang simulasi konseling bersama pasien virtual.",
        },
      ],
    };
  }

  if (path === "/dokumentasi") {
    return {
      key: "mhs_documentation",
      badge: "Panduan Dokumentasi",
      autoStart: false,
      steps: [
        {
          id: "doc-timer",
          target: '[data-tour="doc-timer"]',
          title: "Pengatur Waktu Pengisian",
          description:
            "Pantau sisa waktu pengisian dokumentasi sesuai ketentuan sesi. Jika melewati batas waktu, formulir tetap dapat dilengkapi dan disimpan (dapat disertai pengurangan poin sesuai pengaturan tugas atau latihan).",
        },
        {
          id: "doc-form",
          target: '[data-tour="doc-form"]',
          title: "Formulir Dokumentasi (Permenkes No. 73/2016)",
          description:
            "Bagian formulir yang tampil mengikuti pengaturan dosen pada skenario ini: Formulir 5 (Catatan Pengobatan Pasien) dan/atau Formulir 7 (Dokumentasi Konseling). Catat hanya informasi yang benar-benar tergali di transkrip (hindari fabrikasi).",
        },
        {
          id: "doc-submit",
          target: '[data-tour="doc-submit"]',
          title: "Simpan & Lanjut ke Rapor",
          description:
            "Klik tombol kirim setelah seluruh kolom terisi lengkap untuk menyimpan dokumentasi dan membuka rapor evaluasi.",
        },
      ],
    };
  }

  if (path === "/dosen/dokumentasi/penilaian") {
    return {
      key: "doc_evaluation_dosen",
      badge: "Panduan Tinjauan Dokumentasi",
      autoStart: false,
      steps: [
        {
          id: "doc-eval-summary",
          target: '[data-tour="doc-eval-summary"]',
          title: "Ringkasan Nilai Dokumentasi",
          description:
            "Menampilkan perbandingan Nilai Dokumentasi Sistem dan Nilai Resmi Dokumentasi. Nilai dokumentasi dinilai terpisah dari nilai konseling lisan.",
        },
        {
          id: "doc-eval-dosen-form",
          target: '[data-tour="doc-eval-dosen-form"]',
          title: "Form Tinjauan & Penetapan Nilai Dosen",
          description:
            "Sesuaikan skor Kelengkapan, Akurasi Klinis, Konsistensi Transkrip, serta Nilai Resmi Dokumentasi dan berikan catatan umpan balik untuk mahasiswa.",
        },
        {
          id: "doc-eval-pillars",
          target: '[data-tour="doc-eval-pillars"]',
          title: "3 Pilar Penilaian Dokumentasi",
          description:
            "Menampilkan rincian skor pada 3 pilar penilaian dokumentasi: Kelengkapan (35%), Akurasi Klinis (35%), dan Konsistensi Transkrip (30%).",
        },
        {
          id: "doc-eval-tab-kesesuaian",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Kesesuaian Catatan",
          description:
            "Memeriksa temuan ketidaksesuaian antara catatan formulir mahasiswa dan transkrip percakapan (kelalaian minor/mayor, bukti transkrip, serta pengurangan poin).",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="audit"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-akurasi",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Akurasi Klinis",
          description:
            "Meninjau ketepatan terapi dan informasi obat yang ditulis mahasiswa terhadap kunci skenario.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="akurasi"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-umpan-balik",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Umpan Balik",
          description:
            "Berisi ringkasan evaluasi otomatis dan catatan perbaikan penulisan dokumentasi konseling.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="umpanBalik"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-jawaban",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Jawaban Dokumentasi",
          description:
            "Menampilkan seluruh teks formulir asli (Formulir 5 / Formulir 7 Permenkes 73/2016) yang dikumpulkan oleh mahasiswa.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="jawaban"]') as HTMLElement | null)?.click();
          },
        },
      ],
      onExit: () => {
        (document.querySelector('[data-tour-doc-tab="audit"]') as HTMLElement | null)?.click();
      },
    };
  }

  if (path === "/dokumentasi/penilaian") {
    return {
      key: "doc_evaluation",
      badge: "Panduan Rapor Dokumentasi",
      autoStart: false,
      steps: [
        {
          id: "doc-eval-actions",
          target: '[data-tour="doc-eval-actions"]',
          title: "Aksi Dokumentasi",
          description:
            "Gunakan tombol Ubah Dokumentasi untuk memperbaiki isi formulir (mode Mandiri) atau Evaluasi Ulang untuk menghitung ulang nilai dokumentasi.",
        },
        {
          id: "doc-eval-summary",
          target: '[data-tour="doc-eval-summary"]',
          title: "Ringkasan Nilai Dokumentasi",
          description:
            "Menampilkan Nilai Dokumentasi Sistem dan Nilai Resmi Dokumentasi. Nilai dokumentasi dinilai terpisah dari nilai konseling lisan.",
        },
        {
          id: "doc-eval-pillars",
          target: '[data-tour="doc-eval-pillars"]',
          title: "3 Pilar Penilaian Dokumentasi",
          description:
            "Menampilkan rincian 3 pilar penilaian dokumentasi: Kelengkapan (35%), Akurasi Klinis (35%), dan Konsistensi Transkrip (30%).",
        },
        {
          id: "doc-eval-tab-kesesuaian",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Kesesuaian Catatan",
          description:
            "Menampilkan daftar temuan ketidaksesuaian antara formulir dan percakapan (kelalaian minor/mayor, bukti transkrip, serta pengurangan poin).",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="audit"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-akurasi",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Akurasi Klinis",
          description:
            "Menampilkan penilaian ketepatan terapi serta informasi obat yang Anda tulis terhadap kunci skenario.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="akurasi"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-umpan-balik",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Umpan Balik",
          description:
            "Berisi catatan perbaikan konkret untuk meningkatkan kualitas penulisan dokumentasi konseling Anda.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="umpanBalik"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "doc-eval-tab-jawaban",
          target: '[data-tour="doc-eval-tab-panel"]',
          title: "Tab Jawaban Dokumentasi",
          description:
            "Di bagian ini Anda dapat meninjau ulang seluruh teks formulir asli yang telah dikumpulkan.",
          onEnter: () => {
            (document.querySelector('[data-tour-doc-tab="jawaban"]') as HTMLElement | null)?.click();
          },
        },
      ],
      onExit: () => {
        (document.querySelector('[data-tour-doc-tab="audit"]') as HTMLElement | null)?.click();
      },
    };
  }

  if (path === "/rapor" || /^\/rapor\/[^/]+$/.test(path)) {
    return {
      key: "mhs_rapor",
      badge: "Panduan Rapor Evaluasi",
      autoStart: false,
      steps: [
        {
          id: "rapor-summary",
          target: '[data-tour="rapor-summary"]',
          title: "Ringkasan Nilai Akhir",
          description:
            "Menampilkan Nilai Gabungan Sistem dan Nilai Resmi Akhir. Klik tombol Rincian pada kartu untuk melihat detail perhitungannya.",
        },
        {
          id: "rapor-doc-btn",
          target: '[data-tour="rapor-doc-btn"]',
          title: "Penilaian Dokumentasi",
          description:
            "Klik tombol ini untuk membuka rapor penilaian dokumentasi konseling sesuai standar Permenkes 73/2016.",
        },
        {
          id: "rapor-status-actions",
          target: '[data-tour="rapor-status-actions"]',
          title: "Status Sesi & Aksi Rapor",
          description:
            "Menampilkan status evaluasi otomatis, kualitas audio, dan status dokumentasi, serta tombol Unduh PDF dan Evaluasi Ulang.",
        },
        {
          id: "rapor-tab-konten",
          target: '[data-tour="rapor-tab-panel"]',
          title: "Tab Konten Klinis",
          description:
            "Menampilkan 3 bagian utama: kotak peringatan Kesalahan Kritis (jika terdeteksi), 3 kartu pilar klinis (Prosedur Klinis, Interaksi Obat/DDI, Kelengkapan Konseling), serta daftar Rincian Poin Konten Klinis beserta filternya.",
          onEnter: () => {
            (document.querySelector('[data-tour-tab="klinis"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "rapor-tab-komunikasi",
          target: '[data-tour="rapor-tab-panel"]',
          title: "Tab Komunikasi",
          description:
            "Menampilkan capaian 5 Pilar Komunikasi beserta rincian kriteria yang sudah terpenuhi maupun yang terlewat.",
          onEnter: () => {
            (document.querySelector('[data-tour-tab="pact"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "rapor-tab-umpan-balik",
          target: '[data-tour="rapor-tab-panel"]',
          title: "Tab Umpan Balik",
          description:
            "Menampilkan ringkasan kekuatan komunikasi Anda serta saran perbaikan konkret untuk sesi berikutnya.",
          onEnter: () => {
            (document.querySelector('[data-tour-tab="umpanBalik"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "rapor-tab-vokal",
          target: '[data-tour="rapor-tab-panel"]',
          title: "Tab Pengamatan Vokal",
          description:
            "Menampilkan grafik batang pengamatan vokal per giliran, toggle metrik (Kecepatan, Nada, Kekuatan), serta fitur klik batang untuk melihat kutipan transkrip.",
          onEnter: () => {
            (document.querySelector('[data-tour-tab="vokal"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "rapor-tab-transkrip",
          target: '[data-tour="rapor-tab-panel"]',
          title: "Tab Transkrip",
          description:
            "Menampilkan daftar transkrip percakapan lengkap per giliran beserta timestamp untuk evaluasi mandiri.",
          onEnter: () => {
            (document.querySelector('[data-tour-tab="transkrip"]') as HTMLElement | null)?.click();
          },
        },
      ],
      onExit: () => {
        (document.querySelector('[data-tour-tab="klinis"]') as HTMLElement | null)?.click();
      },
    };
  }

  if (path === "/riwayat") {
    return {
      key: "mhs_riwayat",
      badge: "Panduan Riwayat Simulasi",
      autoStart: false,
      steps: [
        {
          id: "riwayat-summary",
          target: '[data-tour="riwayat-summary"]',
          title: "Statistik Riwayat Simulasi",
          description:
            "Ringkasan jumlah total sesi, sesi selesai, rata-rata nilai, serta sesi yang masih berlangsung.",
        },
        {
          id: "riwayat-filter",
          target: '[data-tour="riwayat-filter"]',
          title: "Cari dan Filter Sesi",
          description:
            "Cari berdasarkan nama skenario, lalu saring menggunakan filter jenis skenario (Swamedikasi, Resep Akut, Resep Kronis) dan filter status evaluasi.",
        },
        {
          id: "riwayat-list",
          target: '[data-tour="riwayat-list"]',
          title: "Tabel Riwayat & Akses Rapor",
          description:
            "Klik Lanjutkan untuk meneruskan sesi yang belum selesai, atau klik Buka Rapor / Detail untuk meninjau hasil evaluasi KIE dan dokumentasi.",
        },
      ],
    };
  }

  // ===== DOSEN =====
  if (path === "/dosen") {
    return {
      key: "dosen_dashboard",
      badge: "Panduan Dashboard Dosen",
      autoStart: true,
      steps: [
        ...shellNavSteps("Dashboard Dosen", "dosen"),
        {
          id: "dosen-new-scenario",
          target: '[data-tour="dosen-new-scenario"]',
          title: "Buat Skenario Baru",
          description:
            "Klik tombol ini untuk langsung menyusun skenario KIE baru melalui Studio Skenario 8 langkah.",
        },
        {
          id: "dosen-kpi",
          target: '[data-tour="dosen-kpi"]',
          title: "Ringkasan KPI Pengajaran",
          description:
            "Pantau rerata nilai gabungan kelas, jumlah antrean sesi yang perlu ditinjau, serta tingkat penyelesaian mahasiswa.",
        },
        {
          id: "dosen-recent",
          target: '[data-tour="dosen-recent"]',
          title: "Sesi Mahasiswa & Filter Cepat",
          description:
            "Beralih antara tab Perlu Ditinjau dan Terbaru di header kanan, klik Lihat Semua Rekap untuk analitik lengkap, atau klik Tinjau untuk memeriksa hasil praktikum mahasiswa.",
        },
        {
          id: "dosen-bank-kasus",
          target: '[data-tour="dosen-bank-kasus"]',
          title: "Bank Kasus & Studio Skenario",
          description:
            "Ringkasan jumlah skenario rilis maupun draf serta akses cepat menuju daftar lengkap Bank Kasus.",
        },
      ],
    };
  }

  if (path === "/dosen/antrean" || path === "/dosen/tinjauan") {
    return {
      key: "dosen_antrean",
      badge: "Panduan Antrean Tinjauan",
      autoStart: false,
      steps: [
        {
          id: "antrean-filter",
          target: '[data-tour="antrean-filter"]',
          title: "Filter Kelas & Tugas",
          description:
            "Saring antrean sesi berdasarkan kelas, penugasan praktikum, atau cari nama/NPM mahasiswa tertentu.",
        },
        {
          id: "antrean-list",
          target: '[data-tour="antrean-list"]',
          title: "Daftar Sesi Menunggu Tinjauan",
          description:
            "Setiap sesi KIE atau penilaian dokumentasi yang memerlukan verifikasi dosen (kesalahan kritis, nilai di sekitar batas kelulusan, ketidaksesuaian dokumentasi, data tidak cukup, maupun sesi yang tidak dapat dinilai) muncul di sini. Klik Tinjau Rapor untuk memeriksa dan menetapkan nilai resmi.",
        },
      ],
    };
  }

  if (path === "/dosen/rapor" || /^\/dosen\/rapor\/[^/]+$/.test(path)) {
    return {
      key: "dosen_rapor_review",
      badge: "Panduan Tinjauan Rapor",
      autoStart: false,
      steps: [
        {
          id: "review-summary",
          target: '[data-tour="review-summary"]',
          title: "Ringkasan Nilai Sistem vs Nilai Resmi",
          description:
            "Bandingkan Nilai Gabungan Sistem dan Nilai Resmi Akhir mahasiswa. Klik Rincian pada kartu untuk melihat detail perhitungannya.",
        },
        {
          id: "review-header",
          target: '[data-tour="review-header"]',
          title: "Aksi Rapor & Penilaian Dokumentasi",
          description:
            "Gunakan bar aksi atas untuk mengunduh PDF rapor, membuka percobaan ulang bagi mahasiswa, atau berpindah ke penilaian dokumentasi konseling jika tersedia.",
        },
        {
          id: "review-form",
          target: '[data-tour="review-form"]',
          title: "Penetapan & Revisi Nilai Resmi Dosen",
          description:
            "Konfirmasi nilai sistem atau sesuaikan skor Komunikasi, Konten Klinis, dan Nilai Resmi Akhir beserta komentar umpan balik untuk mahasiswa.",
        },
        {
          id: "review-tab-klinis",
          target: '[data-tour="review-evidence"]',
          title: "Tab Konten Klinis",
          description:
            "Periksa temuan Kesalahan Kritis, 3 pilar klinis (Prosedur, Interaksi Obat/DDI, Kelengkapan), serta kutipan bukti di setiap butir rubrik konten klinis.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="klinis"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "review-tab-komunikasi",
          target: '[data-tour="review-evidence"]',
          title: "Tab Komunikasi (5 Pilar Komunikasi)",
          description:
            "Tinjau capaian 5 Pilar Komunikasi mahasiswa beserta kriteria yang terpenuhi atau terlewat di setiap pilar.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="pact"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "review-tab-umpan-balik",
          target: '[data-tour="review-evidence"]',
          title: "Tab Umpan Balik",
          description:
            "Lihat ringkasan kekuatan dan saran perbaikan konkret yang dihasilkan sistem untuk mahasiswa.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="umpanBalik"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "review-tab-vokal",
          target: '[data-tour="review-evidence"]',
          title: "Tab Vokal",
          description:
            "Amati grafik pengamatan vokal mahasiswa per giliran (kecepatan bicara, nada, kekuatan) beserta kutipan transkrip terkait.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="vokal"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "review-tab-audit",
          target: '[data-tour="review-evidence"]',
          title: "Tab Riwayat Nilai",
          description:
            "Pantau riwayat perubahan nilai oleh dosen serta rincian perhitungan sistem dalam bahasa yang mudah dipahami.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="audit"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "review-tab-transkrip",
          target: '[data-tour="review-evidence"]',
          title: "Tab Transkrip",
          description:
            "Telusuri transkrip dialog lengkap antara mahasiswa dan pasien virtual per giliran sebagai bukti verifikasi nilai.",
          onEnter: () => {
            (document.querySelector('[data-tour-review-tab="transkrip"]') as HTMLElement | null)?.click();
          },
        },
      ],
      onExit: () => {
        (document.querySelector('[data-tour-review-tab="klinis"]') as HTMLElement | null)?.click();
      },
    };
  }

  if (path === "/dosen/rekap" || path === "/dosen/kelas") {
    return {
      key: "dosen_rekap",
      badge: "Panduan Rekap Kelas",
      autoStart: false,
      steps: [
        {
          id: "rekap-filter",
          target: '[data-tour="rekap-filter"]',
          title: "Filter & Pencarian Praktikan",
          description:
            "Pilih kelas aktif maupun arsip, saring tugas/skenario tertentu, filter status evaluasi, dan cari nama atau NPM mahasiswa.",
        },
        {
          id: "rekap-export",
          target: '[data-tour="rekap-export"]',
          title: "Ekspor CSV",
          description:
            "Klik tombol ini untuk mengunduh rekap nilai mahasiswa ke file CSV sesuai cakupan filter yang sedang aktif.",
        },
        {
          id: "rekap-kpi",
          target: '[data-tour="rekap-kpi"]',
          title: "Ringkasan Progres Kelas",
          description:
            "Pantau Rata-rata Nilai, Tingkat Penyelesaian, Perlu Ditinjau, dan Belum Tuntas / Data Kurang. Kartu Perlu Ditinjau dapat langsung diklik untuk menyaring antrean tinjauan.",
        },
        {
          id: "rekap-komunikasi",
          target: '[data-tour="rekap-komunikasi"]',
          title: "Capaian 5 Pilar Komunikasi",
          description:
            "Lihat rata-rata skor komunikasi kelas per pilar, penanda Pilar terlemah dan Pilar terkuat, serta jumlah sesi yang dievaluasi.",
        },
        {
          id: "rekap-radar",
          target: '[data-tour="rekap-radar"]',
          title: "Radar Kesalahan Klinis",
          description:
            "Amati daftar kesalahan kritis dan butir klinis yang paling sering terlewat, saring dengan tab Semua / Kesalahan Kritis / Butir Terlewat, serta klik Lihat Semua Temuan.",
        },
        {
          id: "rekap-table",
          target: '[data-tour="rekap-table"]',
          title: "Daftar Nilai Praktikan per Tugas",
          description:
            "Memilih 1 tugas spesifik akan memecah kolom nilai secara rinci (Nilai Sistem, Nilai Resmi, Komunikasi, dan Konten Klinis). Klik Lihat Rapor → untuk membuka dan meninjau rapor individu mahasiswa.",
        },
      ],
    };
  }

  if (path === "/dosen/kasus") {
    return {
      key: "dosen_bank_kasus",
      badge: "Panduan Bank Kasus",
      autoStart: false,
      steps: [
        {
          id: "bank-header",
          target: '[data-tour="bank-header"]',
          title: "Buat Skenario Baru",
          description:
            "Klik tombol Buat Skenario Baru untuk menyusun kasus KIE melalui 8 langkah terstruktur.",
        },
        {
          id: "bank-filter",
          target: '[data-tour="bank-filter"]',
          title: "Pencarian, Filter Kategori & Pengurutan",
          description:
            "Cari skenario berdasarkan kode, judul, atau kata kunci. Anda juga dapat menyaring daftar berdasarkan kategori kasus (Swamedikasi, Resep Akut, Resep Kronis) dan mengurutkannya sesuai pembaruan terakhir.",
        },
        {
          id: "bank-status-tabs",
          target: '[data-tour="bank-status-tabs"]',
          title: "Filter Status Skenario & Muat Ulang",
          description:
            "Pindah antar tab untuk melihat skenario yang sudah Rilis Resmi (siap dipakai praktikum), masih berstatus Draf & Revisi, atau sudah masuk Arsip. Gunakan tombol Muat Ulang Daftar di sisi kanan untuk menyegarkan data terbaru.",
        },
        {
          id: "bank-grid",
          target: '[data-tour="bank-grid"]',
          title: "Kartu Skenario Praktikum",
          description:
            "Setiap kartu menampilkan kategori kasus, status versi, ringkasan fokus KIE, serta jumlah langkah dan butir rubrik. Klik Lihat Detail Kasus untuk meninjau skenario secara lengkap, atau gunakan menu titik tiga (⋮) untuk aksi lanjutan seperti membuat revisi baru maupun mengarsipkan kasus.",
        },
      ],
    };
  }

  if (/^\/dosen\/kasus\/(baru|[^/]+\/susun)$/.test(path)) {
    const stepAttr =
      typeof document !== "undefined"
        ? document.querySelector('[data-tour="wizard-content"]')?.getAttribute("data-wizard-step")
        : null;
    const activeStep = Math.min(8, Math.max(1, Number(stepAttr) || 1));

    const stepContentMeta: Record<number, { title: string; description: string }> = {
      1: {
        title: "Langkah 1: Identitas Kasus & Instruksi Tugas",
        description:
          "Isi Kode Skenario, pilih Jenis Skenario, dan tulis Judul Kasus. Klik bar panduan di bawah kolom jika butuh contoh format. Pada bagian Instruksi Tugas, gunakan tombol Muat Default Kategori untuk mengisi draf awal lalu sesuaikan poin yang perlu dicakup mahasiswa. Label Versi Skenario menandakan kasus masih berupa draf (belum beku).",
      },
      2: {
        title: "Langkah 2: Profil Pasien",
        description:
          "Lengkapi identitas dan karakter pasien virtual mulai dari kategori usia, jenis kelamin, riwayat alergi, kondisi penyerta, tingkat literasi kesehatan, gaya bicara, serta kalimat pembuka percakapan.",
      },
      3: {
        title: "Langkah 3: Data Klinis",
        description:
          "Isi data klinis skenario, keluhan dan riwayat pengobatan, informasi resep atau situasi layanan, obat lain/interaksi obat (jika ada), serta Status Kunjungan + Ketentuan Iter dan Arti Kode Resep pada kasus Resep Kronis.",
      },
      4: {
        title: "Langkah 4: Pemicu & Ucapan",
        description:
          "Atur informasi kunci yang harus digali mahasiswa, isyarat emosi pasien, pertanyaan pemicu saat pasien bingung, serta syarat pamit pasien virtual.",
      },
      5: {
        title: "Langkah 5: Kamus Istilah",
        description:
          "Tambahkan padanan istilah medis ke bahasa awam/jargon yang relevan dengan kasus agar sistem evaluasi dan pasien virtual mengenali variasi istilah yang diucapkan mahasiswa.",
      },
      6: {
        title: "Langkah 6: Kunci Konten",
        description:
          "Susun daftar butir penilaian konten klinis (Prosedur, Interaksi Obat/DDI, dan Kelengkapan Konseling) beserta kata kunci yang menjadi acuan evaluasi percakapan maupun dokumentasi.",
      },
      7: {
        title: "Langkah 7: Kesalahan Kritis",
        description:
          "Tetapkan daftar kesalahan penting (red flags) beserta besar pengurangan poin jika mahasiswa melakukan atau melewatkan poin keselamatan pasien tersebut.",
      },
      8: {
        title: "Langkah 8: Bobot & Terbitkan",
        description:
          "Tinjau ringkasan bobot penilaian (Komunikasi dan Konten Klinis), periksa kelengkapan akhir seluruh 8 langkah, pilih kelas penugasan jika ingin langsung dijadwalkan, lalu terbitkan skenario agar siap dipakai praktikum.",
      },
    };

    const activeMeta = stepContentMeta[activeStep] ?? stepContentMeta[1];

    return {
      key: "dosen_wizard",
      badge: "Panduan Studio Skenario",
      autoStart: false,
      steps: [
        {
          id: "wizard-stepper",
          target: '[data-tour="wizard-stepper"]',
          title: "Alur Perancangan & Kunci Langkah",
          description:
            "Pantau urutan 8 tahap penyusunan kasus dari Identitas Kasus hingga Bobot & Terbitkan. Langkah berikutnya masih terkunci dan akan terbuka berurutan setelah semua syarat wajib pada langkah aktif terpenuhi. Bagian bawah menampilkan persentase progres keseluruhan.",
        },
        {
          id: "wizard-content",
          target: '[data-tour="wizard-content"]',
          title: activeMeta.title,
          description: activeMeta.description,
        },
        {
          id: "wizard-checklist",
          target: '[data-tour="wizard-checklist"]',
          title: "Daftar Kelengkapan Langkah",
          description:
            "Daftar ini memantau syarat wajib yang harus dipenuhi pada langkah aktif. Periksa indikator status di bagian bawah kartu untuk melihat berapa butir yang masih perlu dilengkapi sebelum lanjut ke tahap berikutnya.",
        },
        {
          id: "wizard-actions",
          target: '[data-tour="wizard-actions"]',
          title: activeStep === 8 ? "Terbitkan & Simpan Draf" : "Lanjut & Simpan Draf",
          description:
            activeStep === 8
              ? "Gunakan tombol Finalisasi & Terbitkan di bagian akhir form untuk memublikasikan skenario ke Bank Kasus, atau tekan Simpan Draf (Ctrl+S) jika Anda masih ingin menyuntingnya nanti."
              : "Tombol Selanjutnya akan aktif otomatis begitu semua butir kelengkapan di atas terpenuhi. Anda juga dapat menekan Simpan Draf (Ctrl+S) kapan saja untuk menyimpan progres sementara tanpa harus menyelesaikan seluruh 8 langkah sekaligus.",
        },
      ],
    };
  }

  if (/^\/dosen\/kasus\/[^/]+$/.test(path)) {
    return {
      key: "dosen_detail_kasus",
      badge: "Panduan Detail Kasus",
      autoStart: false,
      steps: [
        {
          id: "detail-kasus-header",
          target: '[data-tour="detail-kasus-header"]',
          title: "Identitas, Status & Fokus KIE",
          description:
            "Menampilkan kode, kategori kasus, status rilis, ketersediaan kasus (Katalog Mandiri / Tugas Praktikum), instruksi tugas yang dilihat mahasiswa, serta ringkasan Fokus KIE sebagai kompetensi klinis inti.",
        },
        {
          id: "detail-kasus-actions",
          target: '[data-tour="detail-kasus-actions"]',
          title: "Aksi Pengelolaan Kasus",
          description:
            "Skenario yang sudah dirilis resmi bersifat beku agar riwayat nilai mahasiswa tetap konsisten. Klik Buat Versi Baru jika ingin menyunting atau memperbarui isi kasus, atau Arsipkan Kasus untuk menonaktifkannya dari daftar aktif.",
        },
        {
          id: "detail-kasus-tab-profil",
          target: '[data-tour="detail-kasus-tabpanel"]',
          title: "Tab Profil & Persona Pasien",
          description:
            "Memuat identitas dan karakter pasien virtual, mulai dari kategori usia, jenis kelamin, riwayat alergi, kondisi penyerta, tingkat literasi kesehatan, hingga gaya bicara serta perilaku pasien saat simulasi.",
          onEnter: () => {
            (document.querySelector('[data-tour-kasus-tab="profil"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "detail-kasus-tab-klinis",
          target: '[data-tour="detail-kasus-tabpanel"]',
          title: "Tab Data Klinis Khusus",
          description:
            "Berisi rincian data klinis skenario, keluhan dan riwayat pengobatan pasien, informasi resep atau situasi layanan, serta pemicu dialog yang menjadi acuan respons pasien virtual.",
          onEnter: () => {
            (document.querySelector('[data-tour-kasus-tab="klinis"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "detail-kasus-tab-instrumen",
          target: '[data-tour="detail-kasus-tabpanel"]',
          title: "Tab Instrumen Penilaian",
          description:
            "Menampilkan daftar butir rubrik konten klinis, kriteria kesalahan kritis (red flags), dan ketentuan dokumentasi yang menjadi dasar penilaian otomatis sistem.",
          onEnter: () => {
            (document.querySelector('[data-tour-kasus-tab="instrumen"]') as HTMLElement | null)?.click();
          },
        },
        {
          id: "detail-kasus-tab-nilai",
          target: '[data-tour="detail-kasus-tabpanel"]',
          title: "Tab Konfigurasi Nilai",
          description:
            "Menampilkan pengaturan bobot penilaian, pengurangan poin kesalahan kritis, ambang batas kelulusan, serta parameter evaluasi yang berlaku pada skenario ini.",
          onEnter: () => {
            (document.querySelector('[data-tour-kasus-tab="nilai"]') as HTMLElement | null)?.click();
          },
        },
      ],
      onExit: () => {
        (document.querySelector('[data-tour-kasus-tab="profil"]') as HTMLElement | null)?.click();
      },
    };
  }

  if (path === "/dosen/penugasan") {
    return {
      key: "dosen_penugasan",
      badge: "Panduan Penugasan",
      autoStart: false,
      steps: [
        {
          id: "penugasan-header",
          target: '[data-tour="penugasan-header"]',
          title: "Buat Tugas Baru",
          description:
            "Klik tombol ini untuk menjadwalkan skenario praktikum ke kelas tertentu, lengkap dengan pengaturan batas waktu dan kebijakan keterlambatan.",
        },
        {
          id: "penugasan-kpi",
          target: '[data-tour="penugasan-kpi"]',
          title: "Ringkasan Status Penugasan",
          description:
            "Pantau secara cepat jumlah penugasan yang sedang berjalan, jumlah sesi mahasiswa yang menunggu validasi dosen, serta penugasan yang telah berakhir.",
        },
        {
          id: "penugasan-tabs",
          target: '[data-tour="penugasan-tabs"]',
          title: "Filter Status & Arsip",
          description:
            "Saring daftar penugasan berdasarkan status pengerjaannya. Gunakan tombol Arsip di sebelahnya untuk melihat penugasan lama yang sudah diarsipkan di luar daftar utama.",
        },
        {
          id: "penugasan-search",
          target: '[data-tour="penugasan-search"]',
          title: "Pencarian & Filter Kelas",
          description:
            "Temukan penugasan tertentu dengan mengetik judul atau kode skenario, atau batasi tampilan hanya untuk satu kelas spesifik.",
        },
        {
          id: "penugasan-list",
          target: '[data-tour="penugasan-list"]',
          title: "Daftar Penugasan & Aksi",
          description:
            "Setiap baris menampilkan judul, kode, kelas, dan kategori kasus, beserta batas waktu, kebijakan keterlambatan, dan progres penyelesaian mahasiswa. Klik Rekap untuk membuka rekap nilai tugas tersebut, atau gunakan menu titik tiga (⋮) untuk aksi lanjutan seperti mengubah pengaturan maupun mengarsipkan tugas.",
        },
      ],
    };
  }

  // ===== ADMIN =====
  if (path === "/admin") {
    return {
      key: "admin_dashboard",
      badge: "Panduan Dashboard Admin",
      autoStart: true,
      steps: [
        ...shellNavSteps("Dashboard Admin", "admin"),
        {
          id: "admin-kpi",
          target: '[data-tour="admin-kpi"]',
          title: "Ringkasan Sistem & Layanan",
          description:
            "Pantau total akun mahasiswa/dosen, jumlah kelas aktif, serta indikator kesiapan layanan utama.",
        },
        {
          id: "admin-logs",
          target: '[data-tour="admin-logs"]',
          title: "Aktivitas Audit Terbaru",
          description:
            "Lihat catatan perubahan akun, kelas, dan pemeliharaan sistem terbaru secara ringkas.",
        },
      ],
    };
  }

  if (path === "/admin/pengguna") {
    return {
      key: "admin_users",
      badge: "Panduan Manajemen Pengguna",
      autoStart: false,
      steps: [
        {
          id: "admin-users-actions",
          target: '[data-tour="admin-users-actions"]',
          title: "Tambah Akun & Impor Massal",
          description:
            "Buat akun satuan atau unggah berkas CSV/Excel untuk mendaftarkan banyak mahasiswa/dosen sekaligus.",
        },
        {
          id: "admin-users-filter",
          target: '[data-tour="admin-users-filter"]',
          title: "Tab Peran & Filter Akun",
          description:
            "Beralih antara daftar Mahasiswa dan Dosen, lalu saring menurut kelas, status aktif, atau status kata sandi awal.",
        },
        {
          id: "admin-users-table",
          target: '[data-tour="admin-users-table"]',
          title: "Aksi Pengelolaan Akun",
          description:
            "Sunting data profil/kelas, reset kata sandi ke tanggal lahir (DDMMYYYY), atau aktifkan/nonaktifkan akses login akun.",
        },
      ],
    };
  }

  if (path === "/admin/kelas") {
    return {
      key: "admin_classes",
      badge: "Panduan Manajemen Kelas",
      autoStart: false,
      steps: [
        {
          id: "admin-classes-actions",
          target: '[data-tour="admin-classes-actions"]',
          title: "Buat Kelas & Filter Semester",
          description:
            "Tambahkan kelas baru sesuai tahun ajaran dan saring antara kelas Aktif maupun Arsip.",
        },
        {
          id: "admin-classes-grid",
          target: '[data-tour="admin-classes-grid"]',
          title: "Plotting Dosen, Anggota & Arsip",
          description:
            "Kelola plotting dosen pengampu, atur anggota mahasiswa di tiap kelas, atau arsipkan kelas saat pergantian semester.",
        },
      ],
    };
  }

  if (path === "/admin/audit") {
    return {
      key: "admin_audit",
      badge: "Panduan Log & Pemeliharaan",
      autoStart: false,
      steps: [
        {
          id: "admin-health",
          target: '[data-tour="admin-health"]',
          title: "Status Kesehatan Layanan",
          description:
            "Pantau status konektivitas Basis Data, Autentikasi Akun, Gemini AI, Groq Whisper STT, dan ElevenLabs TTS secara langsung.",
        },
        {
          id: "admin-audit-logs",
          target: '[data-tour="admin-audit-logs"]',
          title: "Riwayat Log Audit Sistem",
          description:
            "Telusuri seluruh catatan aktivitas administrasi untuk kebutuhan pemantauan dan transparansi operasional.",
        },
      ],
    };
  }

  // ===== PUSAT BANTUAN, PANDUAN EVALUASI & TATA TERTIB =====
  if (path === "/bantuan") {
    return {
      key: "help_center",
      badge: "Panduan Pusat Bantuan",
      autoStart: false,
      steps: [
        {
          id: "help-overview",
          target: null,
          title: "Pusat Bantuan & Pemecahan Masalah",
          description:
            "Temukan panduan singkat penggunaan mikrofon, alur simulasi KIE, pengisian dokumentasi Formulir 5 & 7, serta solusi kendala teknis yang paling sering ditemui.",
        },
      ],
    };
  }

  if (path === "/panduan") {
    return {
      key: "panduan_evaluasi",
      badge: "Panduan Evaluasi",
      autoStart: false,
      steps: [
        {
          id: "panduan-overview",
          target: null,
          title: "Pedoman Penilaian KIE & Dokumentasi",
          description:
            "Pelajari komponen penilaian Komunikasi (5 Pilar PaCT), Konten Klinis, Kesalahan Kritis, pengamatan vokal non-penalti, serta aturan penilaian Formulir 5 & 7 Permenkes No. 73/2016.",
        },
      ],
    };
  }

  if (path === "/tata-tertib") {
    return {
      key: "tata_tertib",
      badge: "Panduan Tata Tertib",
      autoStart: false,
      steps: [
        {
          id: "tata-tertib-overview",
          target: null,
          title: "Tata Tertib Praktikum Simulasi",
          description:
            "Pahami aturan pelaksanaan praktikum terjadwal, ketentuan tenggat waktu, kebijakan keterlambatan, integritas dokumentasi (anti-fabrikasi), dan etika komunikasi KIE.",
        },
      ],
    };
  }

  // Fallback umum untuk rute lainnya
  return {
    key: `generic_${path}`,
    badge: "Panduan Fitur",
    autoStart: false,
    steps: shellNavSteps("Beranda", role),
  };
}
