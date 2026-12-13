-- Menambahkan kolom status ('aktif' | 'arsip') pada tabel kelas
-- untuk mendukung pengarsipan kelas antar-semester tanpa menghapus riwayat akademik.

ALTER TABLE public.kelas
ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'aktif'
CHECK (status IN ('aktif', 'arsip'));

-- Sinkronkan baris lama berdasarkan kolom is_active jika ada
UPDATE public.kelas
SET status = CASE WHEN is_active IS FALSE THEN 'arsip' ELSE 'aktif' END
WHERE status IS DISTINCT FROM CASE WHEN is_active IS FALSE THEN 'arsip' ELSE 'aktif' END;
