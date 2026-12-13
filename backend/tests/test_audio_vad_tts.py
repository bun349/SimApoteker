"""White Box Unit Tests untuk Audio, VAD Segmenter, Ekstraksi Vokal, Groq Whisper STT, dan ElevenLabs TTS."""

from __future__ import annotations

import asyncio
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
import pytest
import soundfile as sf

from app.services.evaluation.pengamatan_vokal import evaluate_vocal_observation
from app.services.simulation.stt_service import (
    GroqWhisperSTTService,
    MIN_AUDIO_BYTES,
    _apply_safe_pharmacy_normalization,
    _build_stt_prompt,
    _clean_transcript,
    _extract_clean_text_from_whisper,
    _finalize_vocal_metrics,
    _preprocess_audio_for_whisper,
    _sanitize_filename,
)
from app.services.simulation.tts_service import (
    ElevenLabsTTSService,
    TTSAlignmentData,
    TTSResult,
    _dedupe_models,
    _extract_alignment,
    resolve_voice_settings,
)
from app.services.vocal.acoustic_extractor import (
    concat_active_speech,
    ekstrak_pitch_dan_energi,
    extract_acoustic_features,
)
from app.services.vocal.syllable_counter import (
    hitung_jumlah_kata,
    hitung_laju_bicara,
    hitung_suku_kata_id,
)
import app.services.vocal.vad_segmenter as vad_mod
from app.services.vocal.vad_segmenter import (
    SpeechSegment,
    decode_audio_bytes_to_mono_16k,
    detect_active_speech_segments,
)
from app.services.vocal.vocal_observer import (
    analyze_turn_audio,
    format_mm_ss,
    format_rentang_waktu,
    susun_pengamatan_vokal_sesi,
)


def _make_wav_bytes(samples: np.ndarray, sr: int = 16000) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, samples.astype(np.float32), sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def _make_sine(duration_sec: float, freq_hz: float = 200.0, amp: float = 0.25, sr: int = 16000) -> np.ndarray:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    return (amp * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)


# =========================================================================
# 1. VAD SEGMENTER (SILENCE, VERY SHORT AUDIO < 1s, FALLBACK RMS, CORRUPT)
# =========================================================================
class TestVADSegmenter:
    def test_silent_audio_returns_zero_segments_without_crash(self, monkeypatch):
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: None)
        silence = np.zeros(16000 * 2, dtype=np.float32)
        res = detect_active_speech_segments(silence, sr=16000)
        assert res.segments == []
        assert res.active_speech_sec == 0.0
        assert res.total_audio_sec == 2.0
        assert res.silence_ratio_pct == 100.0
        assert res.vad_engine == "rms_energy_fallback"

    def test_very_short_audio_under_1_second_no_crash(self, monkeypatch):
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: None)
        # 0.15s (< min_speech_sec=0.25s) -> 0 segmen, tidak crash
        very_short = _make_sine(0.15)
        res_tiny = detect_active_speech_segments(very_short, sr=16000)
        assert res_tiny.segments == []
        assert res_tiny.total_audio_sec == pytest.approx(0.15, abs=0.01)

        # 0.7s speech -> terdeteksi 1 segmen aktif tanpa crash
        short_speech = _make_sine(0.70)
        res_short = detect_active_speech_segments(short_speech, sr=16000)
        assert len(res_short.segments) == 1
        assert res_short.active_speech_sec >= 0.5

    def test_empty_array_and_invalid_sr(self):
        res = detect_active_speech_segments(np.array([], dtype=np.float32), sr=16000)
        assert res.vad_engine == "none"
        assert res.segments == []
        assert res.total_audio_sec == 0.0

    def test_two_segments_separated_by_long_pause_rms_fallback(self, monkeypatch):
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: None)
        part1 = _make_sine(0.8)
        pause = np.zeros(int(16000 * 0.8), dtype=np.float32)  # > 0.5s pause
        part2 = _make_sine(0.8)
        y = np.concatenate([part1, pause, part2])

        res = detect_active_speech_segments(y, sr=16000)
        assert len(res.segments) == 2
        assert res.active_speech_sec > 1.2
        assert res.silence_sec > 0.4
        assert res.segments[0].to_dict()["end_sec"] > res.segments[0].to_dict()["start_sec"]

    def test_silero_vad_mocked_path_used_when_available(self, monkeypatch):
        fake_segments = [SpeechSegment(0.1, 1.4)]
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: (fake_segments, "silero_onnx"))
        y = _make_sine(1.5)
        res = detect_active_speech_segments(y, sr=16000)
        assert res.vad_engine == "silero_onnx"
        assert res.active_speech_sec == 1.3
        assert len(res.segments) == 1

    def test_decode_audio_bytes_valid_empty_and_corrupt(self):
        y_empty, sr_e = decode_audio_bytes_to_mono_16k(b"")
        assert y_empty.size == 0 and sr_e == 16000

        wav = _make_wav_bytes(_make_sine(0.5), sr=16000)
        y_ok, sr_ok = decode_audio_bytes_to_mono_16k(wav, filename="test.wav", content_type="audio/wav")
        assert y_ok.size > 0 and sr_ok == 16000

        # Corrupt bytes -> tidak crash, kembalikan array kosong
        with patch.object(vad_mod, "_decode_with_ffmpeg", return_value=None), patch.object(
            vad_mod, "_decode_with_librosa_temp", return_value=None
        ):
            y_bad, _ = decode_audio_bytes_to_mono_16k(b"not-valid-audio-data", filename="bad.webm")
            assert y_bad.size == 0


# =========================================================================
# 2. EKSTRAKSI AKUSTIK, SUKU KATA, & PENGAMATAN VOKAL
# =========================================================================
class TestVocalExtractionAndObserver:
    def test_acoustic_extractor_sine_silence_and_edge_cases(self):
        # Kosong / terlalu pendek
        assert extract_acoustic_features(np.array([], dtype=np.float32)).mean_pitch_hz is None
        assert extract_acoustic_features(np.zeros(100, dtype=np.float32)).mean_energy is None

        # Gelombang sinus 200 Hz -> pitch ~200 Hz, mean_db valid
        y = _make_sine(1.0, freq_hz=200.0, amp=0.2)
        pitch, energy = ekstrak_pitch_dan_energi(y, sr=16000)
        assert pitch is not None and 180.0 <= pitch <= 220.0
        assert energy is not None and energy > 0.05

        feats = extract_acoustic_features(y, sr=16000)
        assert feats.mean_db is not None and 30.0 <= feats.mean_db <= 90.0

        # concat_active_speech
        sliced = concat_active_speech(y, 16000, [(0.1, 0.5), (0.6, 0.9)])
        assert sliced.size == int(16000 * 0.7)
        assert concat_active_speech(y, 16000, []).size == 0

    def test_syllable_counter_and_speaking_rate(self):
        assert hitung_suku_kata_id("parasetamol") == 5
        assert hitung_suku_kata_id("") == 0
        assert hitung_jumlah_kata("Minum obat 3 kali sehari.") == 5
        sk, sps, wpm = hitung_laju_bicara("Selamat pagi Bapak", 2.0)
        assert sk == 7
        assert sps == 3.5
        assert wpm == 90.0
        assert hitung_laju_bicara("Halo", 0.0) == (2, None, None)

    def test_analyze_turn_audio_valid_silent_and_corrupt_whisper_fallback(self, monkeypatch):
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: None)

        # Valid speech audio
        wav_speech = _make_wav_bytes(_make_sine(1.2, freq_hz=180.0), sr=16000)
        m_valid = analyze_turn_audio(audio_bytes=wav_speech, transcript="Selamat pagi Pak, keluhannya apa?", filename="t.wav")
        assert m_valid["audio_valid"] is True
        assert m_valid["mean_pitch_hz"] is not None
        assert m_valid["laju_bicara_sps"] is not None

        # Silent audio -> audio_valid=False, no crash
        wav_silent = _make_wav_bytes(np.zeros(16000, dtype=np.float32), sr=16000)
        m_silent = analyze_turn_audio(audio_bytes=wav_silent, transcript="", filename="s.wav")
        assert m_silent["audio_valid"] is False
        assert m_silent["active_speech_sec"] == 0.0

        # Corrupt bytes + whisper_segments fallback
        with patch("app.services.vocal.vocal_observer.decode_audio_bytes_to_mono_16k", return_value=(np.array([], dtype=np.float32), 16000)):
            m_fb = analyze_turn_audio(
                audio_bytes=b"bad",
                transcript="Minum parasetamol tiga kali sehari",
                whisper_duration_sec=2.5,
                whisper_segments=[{"start": 0.2, "end": 2.0}],
            )
            assert m_fb["audio_valid"] is True
            assert m_fb["vad_engine"] == "whisper_segments_only"
            assert m_fb["active_speech_sec"] == 1.8

    def test_vocal_observer_and_pengamatan_vokal_self_baseline(self):
        assert format_mm_ss(125) == "02:05"
        assert format_rentang_waktu(60, 5) == "01:00 - 01:05"
        assert format_rentang_waktu(60, None) == "01:00"

        # Semua giliran tidak valid -> layak_tampil_vokal=False
        obs_empty = susun_pengamatan_vokal_sesi([
            {"kode_giliran": "MHS-01", "kutipan": "Halo", "audio_valid": False, "active_speech_sec": 0.2},
        ])
        assert obs_empty["layak_tampil_vokal"] is False

        # Gabungan valid + tidak valid melalui evaluate_vocal_observation
        rows = [
            {
                "kode_giliran": "MHS-01",
                "pembicara": "mahasiswa",
                "teks": "Selamat pagi Pak, keluhan nyeri lututnya sejak kapan?",
                "waktu_mulai_detik": 10,
                "status_asr_valid": True,
                "fitur_vokal": {
                    "sumber_input": "audio",
                    "audio_valid": True,
                    "active_speech_sec": 3.0,
                    "durasi_audio_detik": 3.5,
                    "mean_pitch_hz": 180.0,
                    "mean_energy": 0.08,
                    "kekuatan_db": 68.0,
                    "rasio_jeda_persen": 14.3,
                },
            },
            {
                "kode_giliran": "MHS-02",
                "pembicara": "mahasiswa",
                "teks": "Baik Pak, gunakan parasetamol lima ratus miligram sesudah makan.",
                "waktu_mulai_detik": 30,
                "status_asr_valid": True,
                "fitur_vokal": {
                    "sumber_input": "audio",
                    "audio_valid": True,
                    "active_speech_sec": 4.0,
                    "durasi_audio_detik": 4.5,
                    "mean_pitch_hz": 220.0,
                    "mean_energy": 0.12,
                    "kekuatan_db": 72.0,
                    "rasio_jeda_persen": 11.1,
                },
            },
            {
                "kode_giliran": "MHS-03",
                "pembicara": "mahasiswa",
                "teks": "Oke",
                "waktu_mulai_detik": 45,
                "status_asr_valid": False,
                "fitur_vokal": {"audio_valid": False, "active_speech_sec": 0.2},
            },
        ]
        ev = evaluate_vocal_observation(rows)
        assert ev["layak_tampil_vokal"] is True
        assert ev["baseline_sesi"]["jumlah_giliran_valid"] == 2
        assert ev["baseline_sesi"]["rata_rata_nada_hz"] == 200.0
        assert ev["ringkasan_vokal"]["validitas_asr_persen"] == 66.7


# =========================================================================
# 3. GROQ WHISPER STT SERVICE (MOCKED)
# =========================================================================
class TestGroqWhisperSTTService:
    def test_stt_helpers_hallucination_and_normalization(self):
        assert _sanitize_filename("my audio!.webm", "audio/webm") == "my_audio_.webm"
        assert _sanitize_filename(None, "audio/mp4") == "rekaman.m4a"
        assert _sanitize_filename(None, "audio/ogg") == "rekaman.ogg"
        assert _sanitize_filename(None, "audio/wav") == "rekaman.wav"
        assert _sanitize_filename(None, "audio/mpeg") == "rekaman.mp3"
        assert _sanitize_filename(None, None) == "rekaman.webm"

        prompt = _build_stt_prompt("Warfarin, Ibuprofen; warfarin")
        assert "Warfarin, Ibuprofen" in prompt
        assert prompt.count("Warfarin") == 1

        assert _apply_safe_pharmacy_normalization("Minum para setamol dan ibu profen") == "Minum parasetamol dan ibuprofen"
        assert _clean_transcript("Terima kasih telah menonton.") == ""
        assert _clean_transcript("Minum sesudah makan. Jangan lupa like dan subscribe!") == "Minum sesudah makan."
        assert _clean_transcript("Terima kasih.", allow_short_phrases=False) == ""
        assert _clean_transcript("Terima kasih.", allow_short_phrases=True) == "Terima kasih."
        assert _clean_transcript("...") == ""

        # Filter segmen compression_ratio > 2.8 & high no_speech_prob pada audio hening
        resp = SimpleNamespace(
            text="Terima kasih.",
            segments=[
                {"text": "ulang ulang ulang", "compression_ratio": 3.5, "no_speech_prob": 0.1, "avg_logprob": -0.2},
                {"text": "Terima kasih.", "compression_ratio": 1.1, "no_speech_prob": 0.92, "avg_logprob": -1.2},
            ],
        )
        assert _extract_clean_text_from_whisper(resp, has_clear_speech=False) == ""

        # Preprocess WAV produces valid WAV bytes
        wav_out = _preprocess_audio_for_whisper(_make_sine(0.6, amp=0.01), 16000, [(0.05, 0.55)])
        assert wav_out is not None and len(wav_out) >= MIN_AUDIO_BYTES

    @pytest.mark.asyncio
    async def test_transcribe_audio_validations_and_failures(self):
        svc = GroqWhisperSTTService(api_key="fake-key")
        with pytest.raises(ValueError, match="terlalu singkat"):
            await svc.transcribe_audio(audio_bytes=b"123")
        with pytest.raises(ValueError, match="15 MB"):
            await svc.transcribe_audio(audio_bytes=b"x" * (15 * 1024 * 1024 + 10))

        svc_no_key = GroqWhisperSTTService(api_key="")
        with pytest.raises(RuntimeError, match="GROQ_API_KEY"):
            await svc_no_key.transcribe_audio(audio_bytes=b"x" * 1000)

    @pytest.mark.asyncio
    async def test_transcribe_audio_success_rescue_retry_and_fallback_model(self, monkeypatch):
        monkeypatch.setattr(vad_mod, "_run_silero_vad", lambda *_a, **_kw: None)
        wav = _make_wav_bytes(_make_sine(1.0, freq_hz=200.0), sr=16000)

        # 1) Model pertama timeout -> fallback ke model kedua sukses
        svc = GroqWhisperSTTService(api_key="fake-key", default_model="whisper-large-v3")
        ok_resp = SimpleNamespace(
            text="Minum para setamol tiga kali sehari",
            duration=1.0,
            segments=[{"start": 0.0, "end": 0.9, "text": "Minum para setamol tiga kali sehari", "no_speech_prob": 0.05, "avg_logprob": -0.2, "compression_ratio": 1.1}],
        )
        mock_create = AsyncMock(side_effect=[asyncio.TimeoutError(), ok_resp])
        svc._client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=mock_create)))

        res = await svc.transcribe_audio(audio_bytes=wav, filename="uji.wav", content_type="audio/wav", context_hint="Parasetamol")
        assert res.transcript == "Minum parasetamol tiga kali sehari"
        assert res.model == "whisper-large-v3-turbo"
        assert res.status_asr_valid is True
        assert res.vocal_metrics["audio_valid"] is True

        # 2) Hasil pertama kosong padahal ada suara aktif -> rescue retry berhasil
        empty_resp = SimpleNamespace(text="Terima kasih telah menonton.", duration=1.0, segments=[])
        mock_create_rescue = AsyncMock(side_effect=[empty_resp, ok_resp])
        svc._client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=mock_create_rescue)))
        res_rescue = await svc.transcribe_audio(audio_bytes=wav, filename="uji.wav", content_type="audio/wav")
        assert res_rescue.transcript == "Minum parasetamol tiga kali sehari"
        assert res_rescue.status_asr_valid is True

        # 3) Audio hening -> tidak crash, status_asr_valid=False
        wav_silent = _make_wav_bytes(np.zeros(16000, dtype=np.float32), sr=16000)
        silent_resp = SimpleNamespace(text="Terima kasih.", duration=1.0, segments=[{"start": 0.0, "end": 1.0, "text": "Terima kasih.", "no_speech_prob": 0.95, "avg_logprob": -1.3, "compression_ratio": 1.0}])
        svc._client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=AsyncMock(return_value=silent_resp))))
        res_sil = await svc.transcribe_audio(audio_bytes=wav_silent, filename="silent.wav", content_type="audio/wav")
        assert res_sil.transcript == ""
        assert res_sil.status_asr_valid is False

        # 4) Error 401 fail-fast -> RuntimeError
        svc._client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=AsyncMock(side_effect=RuntimeError("401 unauthorized")))))
        with pytest.raises(RuntimeError, match="Layanan STT Groq gagal"):
            await svc.transcribe_audio(audio_bytes=wav, filename="uji.wav", content_type="audio/wav")

    def test_finalize_vocal_metrics_whisper_rescue(self):
        raw_audio = {
            "vad_engine": "rms_energy_fallback",
            "durasi_audio_detik": 2.0,
            "active_speech_sec": 0.1,  # < 0.6s -> harus di-rescue dari segmen whisper
            "silence_sec": 1.9,
            "rasio_jeda_persen": 95.0,
            "jumlah_segmen_aktif": 0,
            "segmen_aktif": [],
        }
        w_resp = SimpleNamespace(duration=2.0, segments=[{"start": 0.1, "end": 1.6, "text": "Halo Pak"}])
        res = _finalize_vocal_metrics(raw_audio=raw_audio, transcript="Halo Pak", whisper_response=w_resp)
        assert res["audio_valid"] is True
        assert res["active_speech_sec"] == 1.5
        assert "whisper_rescue" in res["vad_engine"]


# =========================================================================
# 4. ELEVENLABS TTS SERVICE (RESOLVE VOICE/SETTINGS & FAIL-SAFE)
# =========================================================================
class TestElevenLabsTTSService:
    def test_resolve_voice_id_all_branches(self, monkeypatch):
        from app.core import config as cfg

        monkeypatch.setattr(cfg.settings, "ELEVENLABS_MALE_VOICE_ID", "male-voice-123")
        monkeypatch.setattr(cfg.settings, "ELEVENLABS_FEMALE_VOICE_ID", "female-voice-456")
        monkeypatch.setattr(cfg.settings, "ELEVENLABS_VOICE_ID", "override-voice-789")

        svc = ElevenLabsTTSService(api_key="", enabled=False)
        assert svc.resolve_voice_id(voice_id="custom-voice-999", jenis_kelamin="Laki-laki") == "custom-voice-999"
        assert svc.resolve_voice_id(jenis_kelamin="Laki-laki") == "male-voice-123"
        assert svc.resolve_voice_id(jenis_kelamin="Pria") == "male-voice-123"
        assert svc.resolve_voice_id(jenis_kelamin="Perempuan") == "female-voice-456"
        assert svc.resolve_voice_id(jenis_kelamin="Ibu") == "female-voice-456"
        assert svc.resolve_voice_id(jenis_kelamin=None) == "override-voice-789"

        monkeypatch.setattr(cfg.settings, "ELEVENLABS_VOICE_ID", "")
        assert svc.resolve_voice_id(jenis_kelamin=None) == "female-voice-456"

    def test_resolve_voice_settings_emotion_gender_and_model_v3_vs_v2(self):
        vs_v3 = resolve_voice_settings("anxious", intensity=0.8, is_male=False, model_id="eleven_v3")
        assert vs_v3.stability < 0.40
        assert vs_v3.style > 0.18
        assert vs_v3.speed is None  # v3 tidak menyertakan speed

        vs_v2_male = resolve_voice_settings("angry", intensity=1.0, is_male=True, model_id="eleven_multilingual_v2")
        assert vs_v2_male.speed is not None and vs_v2_male.speed >= 1.0
        assert vs_v2_male.use_speaker_boost is True
        assert vs_v2_male.stability >= 0.24

        vs_neutral = resolve_voice_settings("neutral", intensity=0.5, is_male=False, model_id="eleven_multilingual_v2")
        assert vs_neutral.stability == 0.4

    def test_extract_alignment_and_dedupe_models(self):
        assert _extract_alignment(SimpleNamespace(alignment=None, normalized_alignment=None)) is None
        resp = SimpleNamespace(
            alignment=SimpleNamespace(
                characters=["A", "B", "C"],
                character_start_times_seconds=[0.0, 0.1],
                character_end_times_seconds=[0.1, 0.2],
            )
        )
        al = _extract_alignment(resp)
        assert al is not None
        assert al.to_dict() == {
            "characters": ["A", "B"],
            "character_start_times_seconds": [0.0, 0.1],
            "character_end_times_seconds": [0.1, 0.2],
        }
        models = _dedupe_models("eleven_flash_v2_5")
        assert models[0] == "eleven_flash_v2_5"
        assert len(models) == len(set(models))

    @pytest.mark.asyncio
    async def test_tts_failsafe_disabled_missing_key_timeout_quota_and_fallback(self):
        # 1) Teks kosong -> TTSResult kosong tanpa crash
        svc_dis = ElevenLabsTTSService(api_key="", enabled=False)
        assert (await svc_dis.synthesize_with_timestamps(text="   ")).audio_base64 is None
        assert (await svc_dis.synthesize_with_timestamps(text="Halo")).audio_base64 is None

        # 2) Enabled tapi API key kosong -> fail-safe
        svc_nokey = ElevenLabsTTSService(api_key="", enabled=True)
        assert (await svc_nokey.synthesize_with_timestamps(text="Halo")).audio_base64 is None

        # 3) Timeout -> fail-safe, mencoba semua model fallback sebelum menyerah
        svc = ElevenLabsTTSService(api_key="fake-key", enabled=True, timeout_seconds=1.0)
        mock_convert_to = AsyncMock(side_effect=asyncio.TimeoutError())
        svc._client = SimpleNamespace(text_to_speech=SimpleNamespace(convert_with_timestamps=mock_convert_to))
        res_to = await svc.synthesize_with_timestamps(text="Halo Pak")
        assert res_to.audio_base64 is None
        assert mock_convert_to.await_count == len(_dedupe_models(svc.default_model_id))

        # 4) Kuota habis (quota_exceeded / 429) -> fail-safe & tidak retry model lain
        mock_convert_quota = AsyncMock(side_effect=RuntimeError("429 quota_exceeded"))
        svc._client = SimpleNamespace(text_to_speech=SimpleNamespace(convert_with_timestamps=mock_convert_quota))
        res_q = await svc.synthesize_with_timestamps(text="Halo Pak")
        assert res_q.audio_base64 is None
        assert mock_convert_quota.await_count == 1

        # 5) Model pertama gagal transient (500) -> fallback ke model kedua sukses + alignment
        ok_tts_resp = SimpleNamespace(
            audio_base_64="BASE64AUDIO==",
            alignment=SimpleNamespace(
                characters=["H", "i"],
                character_start_times_seconds=[0.0, 0.1],
                character_end_times_seconds=[0.1, 0.2],
            ),
        )
        mock_convert_fb = AsyncMock(
            side_effect=[
                RuntimeError("500 internal error"),
                SimpleNamespace(audio_base_64=""),  # audio kosong -> lanjut ke model berikutnya
                ok_tts_resp,
            ]
        )
        svc._client = SimpleNamespace(text_to_speech=SimpleNamespace(convert_with_timestamps=mock_convert_fb))
        res_ok = await svc.synthesize_with_timestamps(
            text="Halo Pak",
            jenis_kelamin="Laki-laki",
            emotion="pain",
            emotion_intensity=0.8,
            previous_text="Selamat pagi",
        )
        assert res_ok.audio_base64 == "BASE64AUDIO=="
        assert res_ok.alignment is not None
        assert res_ok.alignment.characters == ["H", "i"]
        assert mock_convert_fb.await_count == 3
