-- Menambahkan kolom fitur_vokal (JSONB) pada transkrip_dialog untuk menyimpan
-- hasil ekstraksi pengamatan vokal per giliran audio mahasiswa (non-penalti).
ALTER TABLE public.transkrip_dialog
ADD COLUMN IF NOT EXISTS fitur_vokal jsonb;

COMMENT ON COLUMN public.transkrip_dialog.fitur_vokal IS
  'Metrik pengamatan vokal intra-sesi per giliran mahasiswa (Silero VAD + Librosa + Groq Whisper, observasional non-penalti).';
