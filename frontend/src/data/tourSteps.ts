import type { Role } from "@/types/auth";

export interface TourStep {
  id: string;
  /** CSS selector target yang disorot; null/undefined berarti modal tampil di tengah layar */
  target?: string | null;
  title: string;
  description: string;
}

export interface PageTourConfig {
  key: string;
  badge: string;
  /** Jalankan otomatis sekali pada kunjungan pertama ke halaman ini */
  autoStart?: boolean;
  steps: TourStep[];
}

function sidebarMenuSteps(role?: Role): TourStep[] {
  if (role === "dosen") {
    return [
      {
        id: "nav-dosen-dashboard",
        target: '[data-tour="nav-dosen-dashboard"]',
        title: "Menu Dashboard Dosen",
        description:
          "Menuju ringkasan utama pengajaran yang berisi KPI kelas, cuplikan sesi mahasiswa terbaru, serta akses cepat untuk membuat skenario baru.",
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
          "Membuka tabel rekap nilai mahasiswa per kelas (aktif maupun arsip) dan per tugas, rincian skor Komunikasi & Konten Klinis, analitik 5 pilar PaCT, radar kesalahan klinis, serta ekspor CSV.",
      },
      {
        id: "nav-dosen-kasus",
        target: '[data-tour="nav-dosen-kasus"]',
        title: "Menu Bank Kasus",
        description:
          "Membuka daftar seluruh skenario KIE (draf, rilis resmi, dan arsip) sekaligus akses untuk membuat atau merevisi skenario baru lewat wizard 8 langkah.",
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
          "Membuka informasi profil dosen, daftar kelas yang diampu, serta formulir untuk mengganti kata sandi akun Anda.",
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
        "Membuka halaman profil akun mahasiswa, informasi kelas aktif, serta formulir untuk mengubah kata sandi akun Anda.",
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

  steps.push({
    id: "topbar-user",
    target: '[data-tour="topbar-user"]',
    title: "Identitas Akun & Keluar",
    description:
      "Menampilkan nama, nomor induk, serta peran aktif Anda. Gunakan tombol Keluar untuk mengakhiri sesi akun.",
  });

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
            "Pantau total sesi simulasi yang sudah selesai beserta rata-rata skor Komunikasi, Konten Klinis, dan Dokumentasi.",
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
            "Pilih skenario yang ingin dikerjakan untuk membaca brief kasus, memeriksa mikrofon, dan memulai simulasi KIE.",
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
          title: "Profil Pasien, Resep & Ketentuan Iter",
          description:
            "Pelajari identitas pasien, kalimat keluhan awal, lembar resep, serta Status Kunjungan, Ketentuan Pengulangan (Iter), dan Pengambilan Saat Ini pada kasus Resep Kronis.",
        },
        {
          id: "brief-mic",
          target: '[data-tour="brief-mic"]',
          title: "Pemeriksaan Mikrofon",
          description:
            "Pastikan izin mikrofon aktif dan perangkat suara terdeteksi siap agar fitur rekam suara dan pengamatan vokal berjalan optimal.",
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

  if (path === "/dokumentasi/penilaian" || path === "/dosen/dokumentasi/penilaian") {
    return {
      key: "doc_evaluation",
      badge: "Panduan Rapor Dokumentasi",
      autoStart: false,
      steps: [
        {
          id: "doc-eval-header",
          target: '[data-tour="doc-eval-header"]',
          title: "Navigasi & Lihat Jawaban Asli",
          description:
            "Gunakan tombol Lihat Jawaban Dokumentasi untuk meninjau ulang teks formulir yang telah dikumpulkan mahasiswa.",
        },
        {
          id: "doc-eval-panel",
          target: '[data-tour="doc-eval-panel"]',
          title: "Rincian Penilaian 3 Pilar Dokumentasi",
          description:
            "Tinjau skor Kelengkapan, Akurasi Klinis, Konsistensi Transkrip (anti-fabrikasi), serta penalti dan umpan balik perbaikan.",
        },
      ],
    };
  }

  if (path === "/rapor" || /^\/rapor\/[^/]+$/.test(path)) {
    return {
      key: "mhs_rapor",
      badge: "Panduan Rapor Evaluasi",
      autoStart: false,
      steps: [
        {
          id: "rapor-header",
          target: '[data-tour="rapor-header"]',
          title: "Aksi Cepat Rapor",
          description:
            "Buka Transkrip Lengkap untuk menelusuri bukti percakapan, lihat Rapor Dokumentasi, atau cetak rapor dari bar atas ini.",
        },
        {
          id: "rapor-summary",
          target: '[data-tour="rapor-summary"]',
          title: "Ringkasan Nilai Akhir",
          description:
            "Menampilkan Nilai Resmi Akhir beserta rincian bobot skor Komunikasi PaCT dan Konten Klinis.",
        },
        {
          id: "rapor-tabs",
          target: '[data-tour="rapor-tabs"]',
          title: "Eksplorasi Detail Penilaian & Pengamatan Vokal",
          description:
            "Pindah antar tab untuk memeriksa butir Konten Klinis, 5 Pilar PaCT, Umpan Balik Kualitatif, serta grafik batang Pengamatan Vokal Mahasiswa per Giliran (toggle Kecepatan, Nada, Kekuatan; klik batang untuk melihat kutipan transkrip).",
        },
      ],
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
          title: "Statistik Riwayat Latihan",
          description:
            "Lihat rekap total sesi selesai (Latihan Mandiri dan Praktikum), rata-rata nilai resmi, serta status validasi dosen Anda.",
        },
        {
          id: "riwayat-filter",
          target: '[data-tour="riwayat-filter"]',
          title: "Cari & Filter Sesi",
          description:
            "Cari berdasarkan nama skenario atau saring riwayat berdasarkan mode Praktikum maupun Latihan Mandiri.",
        },
        {
          id: "riwayat-list",
          target: '[data-tour="riwayat-list"]',
          title: "Daftar Sesi & Akses Rapor",
          description:
            "Klik Buka Rapor untuk meninjau hasil evaluasi KIE maupun membuka rincian penilaian dokumentasi konseling Anda.",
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
          title: "Cuplikan Sesi Mahasiswa & Filter Cepat",
          description:
            "Cari mahasiswa, saring berdasarkan status evaluasi atau kelas, lalu klik Tinjau / Lihat Rapor untuk memeriksa hasil praktikum terbaru.",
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
            "Setiap sesi KIE atau penilaian dokumentasi yang memerlukan verifikasi dosen (kesalahan kritis, nilai di sekitar batas kelulusan, atau ketidaksesuaian dokumentasi) muncul di sini. Klik Tinjau Rapor untuk memeriksa dan menetapkan nilai resmi.",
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
          id: "review-header",
          target: '[data-tour="review-header"]',
          title: "Bukti Transkrip & Dokumentasi",
          description:
            "Buka panel transkrip percakapan lengkap atau pindah ke penilaian dokumentasi mahasiswa langsung dari bar atas ini.",
        },
        {
          id: "review-evidence",
          target: '[data-tour="review-evidence"]',
          title: "Rincian Bukti Evaluasi AI",
          description:
            "Periksa kutipan bukti di setiap butir Konten Klinis, Kesalahan Kritis, 5 Pilar PaCT, dan Pengamatan Vokal.",
        },
        {
          id: "review-form",
          target: '[data-tour="review-form"]',
          title: "Penetapan & Override Nilai Dosen",
          description:
            "Konfirmasi nilai sistem atau sesuaikan skor Komunikasi, Konten, dan Nilai Resmi Akhir beserta catatan umpan balik untuk mahasiswa.",
        },
      ],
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
          title: "Filter Kelas (Aktif & Arsip), Tugas & Ekspor CSV",
          description:
            "Pilih kelas aktif maupun arsip, cari tugas/skenario langsung dengan mengetik di dalam dropdown, saring status evaluasi, lalu gunakan tombol Ekspor CSV untuk mengunduh rekap nilai.",
        },
        {
          id: "rekap-summary",
          target: '[data-tour="rekap-summary"]',
          title: "Ringkasan Analitik & Radar Kesalahan",
          description:
            "Lihat rata-rata kelas, tingkat ketuntasan, serta radar kesalahan klinis yang paling sering terjadi pada mahasiswa.",
        },
        {
          id: "rekap-table",
          target: '[data-tour="rekap-table"]',
          title: "Tabel Nilai Mahasiswa",
          description:
            "Pantau progres tiap mahasiswa. Saat memilih 1 tugas spesifik, tabel menampilkan kolom Nilai Sistem, Nilai Resmi, Komunikasi, dan Konten Klinis secara terpisah.",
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
            "Klik tombol Buat Skenario Baru untuk menyusun kasus KIE melalui wizard 8 langkah terstruktur.",
        },
        {
          id: "bank-filter",
          target: '[data-tour="bank-filter"]',
          title: "Filter Status & Pencarian Kasus",
          description:
            "Kelompokkan skenario berdasarkan status Draf, Rilis Resmi, atau Arsip serta cari berdasarkan judul atau kode.",
        },
        {
          id: "bank-grid",
          target: '[data-tour="bank-grid"]',
          title: "Kartu Skenario Praktikum",
          description:
            "Kelola draf, tinjau detail rubrik, buat versi revisi baru, atau arsipkan skenario langsung dari kartu ini.",
        },
      ],
    };
  }

  if (/^\/dosen\/kasus\/(baru|[^/]+\/susun)$/.test(path)) {
    return {
      key: "dosen_wizard",
      badge: "Panduan Studio Skenario",
      autoStart: false,
      steps: [
        {
          id: "wizard-stepper",
          target: '[data-tour="wizard-stepper"]',
          title: "Navigasi 8 Langkah Skenario",
          description:
            "Ikuti langkah 1 hingga 8 mulai dari Identitas, Profil Pasien, Data Klinis, Pemicu, Kamus, Rubrik, Penalti, hingga Finalisasi & Rilis.",
        },
        {
          id: "wizard-content",
          target: '[data-tour="wizard-content"]',
          title: "Form Penyusunan, Template & Pengaturan Dokumentasi",
          description:
            "Lengkapi isian pada langkah aktif: gunakan tombol Template Default untuk Instruksi Tugas & Fokus KIE, atur Formulir Dokumentasi (Formulir 5 & 7 sesuai Permenkes 73/2016), pisahkan Status Kunjungan + Iter pada Resep Kronis, dan isi Arti Kode Resep sebagai acuan akurat AI Gemini.",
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
          title: "Status & Aksi Skenario",
          description:
            "Lihat versi rilis skenario dan gunakan tombol aksi untuk merevisi versi baru, menyunting draf, atau mengarsipkan.",
        },
        {
          id: "detail-kasus-tabs",
          target: '[data-tour="detail-kasus-tabs"]',
          title: "Rincian Lengkap Skenario",
          description:
            "Telusuri profil pasien, data klinis, pemicu dialog, kamus jargon, kunci rubrik, dan aturan kesalahan kritis pada tab ini.",
        },
      ],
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
          title: "Buat Penugasan Praktikum",
          description:
            "Tugaskan skenario yang sudah dirilis ke kelas aktif lengkap dengan tenggat waktu, kebijakan keterlambatan, batas durasi simulasi & dokumentasi, serta pengurangan poin.",
        },
        {
          id: "penugasan-list",
          target: '[data-tour="penugasan-list"]',
          title: "Daftar Penugasan Kelas",
          description:
            "Pantau penugasan yang sedang aktif, ubah tenggat waktu, atau nonaktifkan penugasan bila praktikum telah berakhir.",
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
