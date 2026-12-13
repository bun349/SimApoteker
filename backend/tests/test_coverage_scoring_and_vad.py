"""Targeted coverage tests for scoring_engine.py, clinical_rubric.py, and vad_segmenter.py."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from types import ModuleType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import numpy as np
import pytest

from app.services.evaluation import clinical_rubric as cr
from app.services.evaluation import scoring_engine as se
from app.services.vocal import vad_segmenter as vad


class _DummyAPIError(Exception):
    def __init__(self, msg: str = "err", *, code: int | None = None, status: str | None = None) -> None:
        super().__init__(msg)
        self.code = code
        self.status = status


# ---------------------------------------------------------------------------
# 1. scoring_engine.py: GeminiEvaluationJudge, _format_vocal_context_for_prompt, _extract_kamus_entries
# ---------------------------------------------------------------------------


class TestScoringEngineCoverage:
    def _make_judge(
        self,
        monkeypatch: pytest.MonkeyPatch,
        side_effect: Any,
        *,
        models: tuple[str, ...] = ("gemini-2.5-flash", "gemini-2.5-flash-lite"),
    ) -> tuple[se.GeminiEvaluationJudge, AsyncMock]:
        mock_gen = AsyncMock(side_effect=side_effect)
        fake_client = SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=mock_gen))
        )
        monkeypatch.setattr(se.genai, "Client", lambda **kwargs: fake_client)
        monkeypatch.setattr(se, "FLASH_FALLBACK_MODELS", models)
        judge = se.GeminiEvaluationJudge(model_name=models[0], timeout_seconds=5.0)
        return judge, mock_gen

    @pytest.mark.asyncio
    async def test_gemini_evaluation_judge_success_fallback_and_errors(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # 1. Direct JSON success
        judge, mock_gen = self._make_judge(
            monkeypatch,
            [SimpleNamespace(text='{"skor": 90, "ok": true}')],
        )
        parsed, used_model = await judge.generate_json("evaluasi prompt")
        assert parsed == {"skor": 90, "ok": True}
        assert used_model == "gemini-2.5-flash"
        assert mock_gen.await_count == 1

        # 2. First call 400 thinking/mime config error -> retries plain config and succeeds
        judge_400, mock_400 = self._make_judge(
            monkeypatch,
            [
                _DummyAPIError("INVALID_ARGUMENT", code=400),
                SimpleNamespace(text='```json\n{"hasil": "ok"}\n```'),
            ],
        )
        parsed_400, model_400 = await judge_400.generate_json("prompt")
        assert parsed_400 == {"hasil": "ok"}
        assert model_400 == "gemini-2.5-flash"
        assert mock_400.await_count == 2

        # 3. First model fails with 429 -> falls back to second model
        judge_fb, mock_fb = self._make_judge(
            monkeypatch,
            [
                _DummyAPIError("429 RESOURCE_EXHAUSTED", code=429),
                SimpleNamespace(text='{"fallback": true}'),
            ],
        )
        parsed_fb, model_fb = await judge_fb.generate_json("prompt")
        assert parsed_fb == {"fallback": True}
        assert model_fb == "gemini-2.5-flash-lite"
        assert mock_fb.await_count == 2

        # 4. First model returns unparseable JSON -> falls back to second model; both bad -> RuntimeError
        judge_bad_json, mock_bad = self._make_judge(
            monkeypatch,
            [
                SimpleNamespace(text="not json at all"),
                SimpleNamespace(text="also invalid"),
            ],
        )
        with pytest.raises(RuntimeError, match="Semua model Gemini evaluator gagal"):
            await judge_bad_json.generate_json("prompt")
        assert mock_bad.await_count == 2

        # 5. Non-fallback ValueError re-raises immediately
        judge_val, mock_val = self._make_judge(
            monkeypatch,
            [ValueError("unexpected bug")],
        )
        with pytest.raises(ValueError, match="unexpected bug"):
            await judge_val.generate_json("prompt")
        assert mock_val.await_count == 1

    def test_format_vocal_context_for_prompt(self) -> None:
        # Empty or not eligible
        msg_none = se._format_vocal_context_for_prompt(None)
        assert "Tidak ada data audio vokal" in msg_none
        msg_false = se._format_vocal_context_for_prompt({"layak_tampil_vokal": False})
        assert "Tidak ada data audio vokal" in msg_false

        # Eligible with baseline and mixed entry types
        out_str = se._format_vocal_context_for_prompt(
            {
                "layak_tampil_vokal": True,
                "baseline_sesi": {"laju_bicara_sps": 4.2, "nada_hz": 180.0},
                "data_pengamatan_vokal": [
                    {"tipe": "ringkasan", "catatan": "ignored"},
                    {
                        "tipe": "giliran",
                        "kode_giliran": "MHS-01",
                        "rentang_waktu": "00:05-00:12",
                        "status_data": "valid",
                        "kutipan": "Halo Pak Budi",
                        "laju_bicara_sps": 4.5,
                        "rasio_laju_bicara": 1.07,
                        "nada_rata_rata_hz": 185.0,
                        "rasio_nada": 1.03,
                        "energi_rata_rata": 0.05,
                        "rasio_energi": 1.0,
                    },
                ],
            }
        )
        data = json.loads(out_str)
        assert data["layak_tampil_vokal"] is True
        assert data["baseline_sesi"]["laju_bicara_sps"] == 4.2
        assert len(data["giliran"]) == 1
        assert data["giliran"][0]["kode_giliran"] == "MHS-01"

    def test_extract_kamus_entries_merges_global_dict_and_list(self) -> None:
        global_rows = [
            {
                "istilah": "Hepatotoksik",
                "variasi_ejaan": ["hepatotoksik", "hepato toksik"],
                "padanan_awam": ["merusak hati", "gangguan hati"],
            },
            {
                "istilah": "Antikoagulan",
                "variasi_ejaan": [],
                "padanan_awam": ["pengencer darah"],
            },
            # Empty istilah skipped
            {"istilah": "", "padanan_awam": ["x"]},
        ]

        # Dict raw_kamus_tambahan (overrides Antikoagulan + adds new entry)
        res_dict = se._extract_kamus_entries(
            {
                "Antikoagulan": ["obat pengencer darah", "mencegah gumpalan darah"],
                "Analgesik": "pereda nyeri; penghilang sakit",
            },
            global_rows,
        )
        by_key = {e["istilah"].lower(): e for e in res_dict}
        assert "hepatotoksik" in by_key
        assert "hepato toksik" in by_key["hepatotoksik"]["pencarian"]
        assert "mencegah gumpalan darah" in by_key["antikoagulan"]["padanan"]
        assert by_key["analgesik"]["padanan"] == ["pereda nyeri", "penghilang sakit"]

        # List raw_kamus_tambahan
        res_list = se._extract_kamus_entries(
            [
                {"istilah_medis": "Nefrotoksik", "padanan_awam": "merusak ginjal, gangguan ginjal"},
                {"istilah": "Antipiretik", "padanan": ["penurun demam"]},
                "not-a-dict",
            ],
            global_rows,
        )
        list_keys = {e["istilah"].lower(): e for e in res_list}
        assert list_keys["nefrotoksik"]["padanan"] == ["merusak ginjal", "gangguan ginjal"]
        assert list_keys["antipiretik"]["padanan"] == ["penurun demam"]

    def test_parse_json_response_and_rx_conditionals(self) -> None:
        assert se._parse_json_response("") == {}
        assert se._parse_json_response('prefix {"a": 1} suffix') == {"a": 1}
        assert se._parse_json_response("```json\n[1, 2]\n```") == {}
        assert se._parse_json_response("{bad json}") == {}

        acute_scen = {
            "profil_pasien": {
                "kategori_usia": "Anak",
                "jenis_kelamin": "Perempuan",
                "kategori_khusus": ["pediatri", "ibu_hamil_menyusui"],
            },
            "kondisi_penyerta": "Gangguan ginjal",
        }
        acute_guide = se._build_acute_rx_prompt_guidance(acute_scen)
        assert "WAJIB/RELEVAN" in acute_guide

        chronic_scen = {
            "judul": "Insulin FlexPen Diabetes",
            "data_klinis_khusus": {
                "resep_kronis": {
                    "status_resep": "Refill rutin",
                    "obat_utama": "Insulin FlexPen",
                    "diet": "Kurangi gula",
                    "aktivitas": "Jalan 30 menit",
                    "kebiasaan": "Stop merokok",
                }
            },
        }
        chronic_guide = se._build_chronic_rx_prompt_guidance(chronic_scen)
        assert "pola makan/diet" in chronic_guide
        assert "special devices" in chronic_guide.lower()


# ---------------------------------------------------------------------------
# 2. clinical_rubric.py: _normalize_indonesian_numbers & _kutipan_sah
# ---------------------------------------------------------------------------


class TestClinicalRubricNumbersAndQuotes:
    def test_normalize_indonesian_numbers_comprehensive(self) -> None:
        norm = cr._normalize_indonesian_numbers
        assert norm(["sekali", "sehari"]) == ["1", "kali", "sehari"]
        assert norm(["tiga", "kali", "sehari"]) == ["3", "kali", "sehari"]
        assert norm(["lima", "ratus", "mg"]) == ["500", "mg"]
        assert norm(["dua", "ribu", "mg"]) == ["2000", "mg"]
        assert norm(["seribu", "dua", "ratus", "tiga", "puluh", "empat"]) == ["1234"]
        assert norm(["seratus", "lima", "belas"]) == ["115"]
        assert norm(["sepuluh", "tablet"]) == ["10", "tablet"]
        assert norm(["sebelas", "hari"]) == ["11", "hari"]
        assert norm(["dua", "belas", "jam"]) == ["12", "jam"]
        assert norm(["dua", "puluh", "lima", "ml"]) == ["25", "ml"]
        # Two consecutive unit numbers without multiplier stay separate
        assert norm(["satu", "dua", "tablet"]) == ["1", "2", "tablet"]
        # Guard branches when sepuluh/sebelas/seratus/seribu follow a number
        assert norm(["dua", "sepuluh"]) == ["2", "10"]
        assert norm(["dua", "sebelas"]) == ["2", "11"]
        assert norm(["dua", "seratus"]) == ["2", "100"]
        assert norm(["dua", "seribu"]) == ["2", "1000"]
        # Standalone multipliers without preceding unit remain untouched
        assert norm(["belas", "puluh", "ratus", "ribu"]) == ["belas", "puluh", "ratus", "ribu"]

    def test_verify_clinical_quote_layered_all_layers(self) -> None:
        student_rows = [
            {
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "waktu_mulai_detik": 10,
                "teks": "Selamat pagi Pak, parasetamol diminum tiga kali satu tablet lima ratus miligram sesudah makan.",
            },
            {
                "kode_giliran": "MHS-02",
                "nomor_giliran_pembicara": 2,
                "waktu_mulai_detik": 35,
                "teks": "Untuk sirupnya diminum satu sendok makan bila demam muncul.",
            },
        ]

        # Empty or single-word rejected
        assert cr.verify_clinical_quote_layered("", student_rows)["sah"] is False
        assert cr.verify_clinical_quote_layered("parasetamol", student_rows)["sah"] is False

        # Layer 1: exact match (punctuation/case normalized)
        res_l1 = cr.verify_clinical_quote_layered("Selamat pagi Pak!", student_rows, kode_giliran="MHS-01")
        assert res_l1["sah"] is True and res_l1["lapis"] == 1

        # Layer 2: medical abbreviations & Indonesian number normalization
        res_l2 = cr.verify_clinical_quote_layered("paracetamol diminum 3x1 tab 500mg", student_rows, kode_giliran="MHS-01")
        assert res_l2["sah"] is True and res_l2["lapis"] == 2
        res_l2_sdm = cr.verify_clinical_quote_layered("1 sdm bila demam", student_rows, kode_giliran="MHS-02")
        assert res_l2_sdm["sah"] is True and res_l2_sdm["lapis"] == 2

        # Layer 3: fuzzy token overlap on target turn
        res_l3 = cr.verify_clinical_quote_layered(
            "sirupnya diminum 1 sdm apabila demam muncul",
            student_rows,
            kode_giliran="MHS-02",
        )
        assert res_l3["sah"] is True and res_l3["lapis"] == 3

        # Non-existent quote rejected
        assert cr.verify_clinical_quote_layered("minum ibuprofen dua kali sehari", student_rows)["sah"] is False


# ---------------------------------------------------------------------------
# 3. vad_segmenter.py: mocked ffmpeg, librosa, silero_vad (yang terpasang di web)
# ---------------------------------------------------------------------------


class TestVadSegmenterMockedBackends:
    def test_decode_with_ffmpeg_success_failure_and_exception(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        samples = np.array([0.05, -0.05, 0.1, -0.1], dtype=np.float32)
        monkeypatch.setattr(
            vad.subprocess,
            "run",
            lambda *a, **kw: SimpleNamespace(returncode=0, stdout=samples.tobytes(), stderr=b""),
        )
        res = vad._decode_with_ffmpeg(b"fake-audio")
        assert res is not None
        y, sr = res
        assert sr == vad.TARGET_SR
        assert np.allclose(y, samples)

        # Non-zero exit code -> None
        monkeypatch.setattr(
            vad.subprocess,
            "run",
            lambda *a, **kw: SimpleNamespace(returncode=1, stdout=b"", stderr=b"err"),
        )
        assert vad._decode_with_ffmpeg(b"bad") is None

        # Binary missing / exception -> None
        monkeypatch.setattr(
            vad.subprocess,
            "run",
            lambda *a, **kw: (_ for _ in ()).throw(FileNotFoundError("ffmpeg not found")),
        )
        assert vad._decode_with_ffmpeg(b"bad") is None

    def test_decode_with_librosa_temp_and_fallback_chain(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        seen_paths: list[str] = []
        fake_librosa = ModuleType("librosa")

        def _fake_load(path: str, sr: int = 16000, mono: bool = True) -> tuple[np.ndarray, int]:
            seen_paths.append(path)
            assert os.path.exists(path)
            return np.full(800, 0.05, dtype=np.float32), sr

        fake_librosa.load = _fake_load  # type: ignore[attr-defined]
        fake_librosa.resample = lambda y, orig_sr, target_sr: y  # type: ignore[attr-defined]
        monkeypatch.setitem(sys.modules, "librosa", fake_librosa)

        res = vad._decode_with_librosa_temp(b"dummy-bytes", ".ogg")
        assert res is not None
        assert res[0].size == 800
        assert res[1] == vad.TARGET_SR
        # Temp file was cleaned up
        assert not os.path.exists(seen_paths[-1])

        # Error branch cleans up temp file too
        def _boom_load(path: str, **_kw: Any) -> Any:
            seen_paths.append(path)
            raise RuntimeError("librosa failed")

        fake_librosa.load = _boom_load  # type: ignore[attr-defined]
        assert vad._decode_with_librosa_temp(b"bad", ".wav") is None
        assert not os.path.exists(seen_paths[-1])

        # decode_audio_bytes_to_mono_16k content-type extension routing
        monkeypatch.setattr(vad, "_decode_with_soundfile", lambda _b: None)
        monkeypatch.setattr(vad, "_decode_with_ffmpeg", lambda _b: None)
        captured_exts: list[str] = []

        def _spy_librosa_temp(_b: bytes, suffix: str) -> tuple[np.ndarray, int]:
            captured_exts.append(suffix)
            return np.zeros(160, dtype=np.float32), vad.TARGET_SR

        monkeypatch.setattr(vad, "_decode_with_librosa_temp", _spy_librosa_temp)
        for ct, expected_ext in (("audio/mp4", ".m4a"), ("audio/wav", ".wav"), ("audio/ogg", ".ogg")):
            y_out, sr_out = vad.decode_audio_bytes_to_mono_16k(b"abc", content_type=ct)
            assert sr_out == vad.TARGET_SR and y_out.size == 160
            assert captured_exts[-1] == expected_ext

    def test_get_silero_model_and_run_silero_vad_branches(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def _reset_cache() -> None:
            monkeypatch.setattr(vad, "_SILERO_MODEL", None)
            monkeypatch.setattr(vad, "_SILERO_ENGINE", None)
            monkeypatch.setattr(vad, "_SILERO_INIT_TRIED", False)

        # 1. Silero VAD mode Torch (mode aktif di web) + detect_active_speech_segments
        _reset_cache()
        fake_silero = ModuleType("silero_vad")
        fake_silero.load_silero_vad = lambda onnx=False: "torch-model"  # type: ignore[attr-defined]
        fake_silero.get_speech_timestamps = lambda *a, **kw: [  # type: ignore[attr-defined]
            {"start": 0.2, "end": 1.2},
            {"start": 2.0, "end": 2.0},  # zero-length filtered out
        ]
        monkeypatch.setitem(sys.modules, "silero_vad", fake_silero)

        model, engine = vad._get_silero_model()
        assert model == "torch-model"
        assert engine == "silero_torch"
        # Cached second call returns immediately
        assert vad._get_silero_model() == ("torch-model", "silero_torch")

        audio = np.zeros(vad.TARGET_SR * 3, dtype=np.float32)  # 3.0s
        vad_res = vad.detect_active_speech_segments(audio, sr=vad.TARGET_SR)
        assert vad_res.vad_engine == "silero_torch"
        assert len(vad_res.segments) == 1
        assert vad_res.active_speech_sec == 1.0
        assert vad_res.silence_sec == 2.0

        # 2. get_speech_timestamps raises -> _run_silero_vad returns None (fallback RMS)
        fake_silero.get_speech_timestamps = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("vad fail"))  # type: ignore[attr-defined]
        assert vad._run_silero_vad(audio, min_silence_sec=0.5, min_speech_sec=0.25) is None

        # 3. silero_vad missing entirely -> (None, None)
        _reset_cache()
        monkeypatch.setitem(sys.modules, "silero_vad", None)  # type: ignore[arg-type]
        assert vad._get_silero_model() == (None, None)
        assert vad._run_silero_vad(audio, min_silence_sec=0.5, min_speech_sec=0.25) is None
