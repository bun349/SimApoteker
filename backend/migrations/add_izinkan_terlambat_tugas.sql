-- Menambahkan kebijakan keterlambatan, batas durasi kustom, & pengaturan penalti per tugas praktikum
ALTER TABLE public.tugas_praktikum
ADD COLUMN IF NOT EXISTS izinkan_terlambat BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS penalti_terlambat INTEGER NOT NULL DEFAULT 5,
ADD COLUMN IF NOT EXISTS penalti_overtime_simulasi INTEGER NOT NULL DEFAULT 3,
ADD COLUMN IF NOT EXISTS penalti_overtime_dokumentasi INTEGER NOT NULL DEFAULT 3,
ADD COLUMN IF NOT EXISTS maks_durasi_simulasi_menit INTEGER NOT NULL DEFAULT 10,
ADD COLUMN IF NOT EXISTS maks_durasi_dokumentasi_menit INTEGER NOT NULL DEFAULT 3;

-- Menambahkan penyimpanan konfigurasi waktu kustom mahasiswa untuk sesi latihan mandiri
ALTER TABLE public.sesi_simulasi
ADD COLUMN IF NOT EXISTS konfigurasi_waktu JSONB DEFAULT NULL;

COMMENT ON COLUMN public.tugas_praktikum.izinkan_terlambat IS
  'Jika FALSE (bawaan), mahasiswa tidak dapat memulai praktikum setelah melewati deadline. Jika TRUE, pengerjaan terlambat diperbolehkan.';
COMMENT ON COLUMN public.tugas_praktikum.penalti_terlambat IS
  'Pengurangan poin (default 5, dapat diubah dosen 0-50) pada nilai gabungan bila praktikum dimulai melewati tenggat saat izinkan_terlambat=TRUE.';
COMMENT ON COLUMN public.tugas_praktikum.penalti_overtime_simulasi IS
  'Pengurangan poin (default 3, dapat diubah dosen 0-20) pada nilai gabungan bila durasi ruang simulasi melebihi batas waktu.';
COMMENT ON COLUMN public.tugas_praktikum.penalti_overtime_dokumentasi IS
  'Pengurangan poin (default 3, dapat diubah dosen 0-20) pada nilai dokumentasi bila pengisian melebihi batas waktu.';
COMMENT ON COLUMN public.tugas_praktikum.maks_durasi_simulasi_menit IS
  'Batas waktu maksimal ruang simulasi dalam menit (default 10, dapat diubah dosen 1-60).';
COMMENT ON COLUMN public.tugas_praktikum.maks_durasi_dokumentasi_menit IS
  'Batas waktu maksimal pengisian dokumentasi dalam menit (default 3, dapat diubah dosen 1-30).';
COMMENT ON COLUMN public.sesi_simulasi.konfigurasi_waktu IS
  'Konfigurasi batas waktu & penalti mandiri yang dipilih mahasiswa sebelum mulai latihan mandiri.';
