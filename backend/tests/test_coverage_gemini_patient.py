"""Targeted coverage tests for app/services/simulation/gemini_patient.py."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from app.models.schemas import (
    CueOrProbeTrigger,
    KeyInfoTrigger,
    PatientPersonaContext,
    SafeBriefSummary,
    SafePatientInfo,
    TurnHistoryItem,
)
from app.services.simulation import gemini_patient as gp
from app.services.simulation.emotion_service import EmotionSegment


def _make_persona_context(
    *,
    cues: list[CueOrProbeTrigger] | None = None,
    probes: list[CueOrProbeTrigger] | None = None,
    key_infos: list[KeyInfoTrigger] | None = None,
) -> PatientPersonaContext:
    return PatientPersonaContext(
        skenario_id="scn-1",
        kode_skenario="SW-01",
        versi="1.0",
        jenis="swamedikasi",
        judul="Swamedikasi Nyeri Lutut",
        opening_line="Halo, lutut saya nyeri sejak kemarin.",
        patient=SafePatientInfo(
            nama="Pak Budi",
            peran_komunikasi="Pasien",
            kategori_usia="Lansia",
            jenis_kelamin="Laki-laki",
            riwayat_alergi="Tidak ada alergi",
            obat_lain_suplemen=["Warfarin 2 mg"],
            kondisi_penyerta="Fibrilasi atrium",
        ),
        brief_summary=SafeBriefSummary(
            obat=["Ibuprofen"],
            signa=["3x1 sesudah makan"],
        ),
        key_info_triggers=key_infos
        if key_infos is not None
        else [
            KeyInfoTrigger(
                kode="IK-01",
                hal="Rutin minum warfarin setiap hari",
                mode="Bila Ditanya",
            )
        ],
        cue_triggers=cues
        if cues is not None
        else [
            CueOrProbeTrigger(
                kode="CUE-01",
                jenis_atau_sifat="Jelas",
                kapan="Saat mahasiswa membahas diet gula dan nasi",
                kalimat="Kalau harus kurangi gula dan nasi saya agak susah karena suka pisang goreng.",
            )
        ],
        probe_triggers=probes
        if probes is not None
        else [
            CueOrProbeTrigger(
                kode="PRB-01",
                jenis_atau_sifat="Wajib",
                kapan="Setelah giliran ke-3 saat membahas dosis obat",
                kalimat="Jadi diminumnya berapa kali sehari ya obat ini?",
            )
        ],
    )


class _DummyAPIError(Exception):
    def __init__(
        self,
        message: str = "error",
        *,
        code: int | None = None,
        status_code: int | None = None,
        status: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.status = status


def _make_response(text: str, finish_reason: str = "STOP") -> Any:
    cand = SimpleNamespace(finish_reason=finish_reason)
    return SimpleNamespace(text=text, candidates=[cand])


def _make_service(
    monkeypatch: pytest.MonkeyPatch,
    generate_side_effect: Any,
    *,
    model_name: str = "gemini-2.5-flash",
    fallback_models: tuple[str, ...] = ("gemini-2.5-flash", "gemini-2.5-flash-lite"),
) -> tuple[gp.GeminiPatientService, AsyncMock]:
    mock_generate = AsyncMock(side_effect=generate_side_effect)
    fake_client = SimpleNamespace(
        aio=SimpleNamespace(
            models=SimpleNamespace(generate_content=mock_generate),
        )
    )
    monkeypatch.setattr(gp.genai, "Client", lambda **kwargs: fake_client)
    service = gp.GeminiPatientService(
        model_name=model_name,
        fallback_models=fallback_models,
        request_timeout=5.0,
    )
    return service, mock_generate


# ---------------------------------------------------------------------------
# Pure helper tests
# ---------------------------------------------------------------------------


class TestPureHelpers:
    def test_build_config_variants(self, monkeypatch: pytest.MonkeyPatch) -> None:
        cfg_default = gp._build_config("sys prompt", max_tokens=200)
        assert cfg_default.system_instruction == "sys prompt"
        assert cfg_default.max_output_tokens == 200
        assert cfg_default.response_mime_type == "application/json"

        cfg_no_zero = gp._build_config(
            "sys", set_zero_thinking_budget=False, json_mode=False
        )
        assert cfg_no_zero.thinking_config is None
        assert cfg_no_zero.response_mime_type is None

        # Simulate ThinkingConfig raising TypeError
        def _bad_thinking(**kwargs: Any) -> Any:
            raise TypeError("unsupported")

        monkeypatch.setattr(gp.types, "ThinkingConfig", _bad_thinking)
        cfg_type_err = gp._build_config("sys", set_zero_thinking_budget=True)
        assert cfg_type_err.thinking_config is None

        # Simulate ThinkingConfig absent
        monkeypatch.setattr(gp.types, "ThinkingConfig", None)
        cfg_none = gp._build_config("sys")
        assert cfg_none.thinking_config is None

    def test_should_fallback_model(self) -> None:
        assert gp._should_fallback_model(asyncio.TimeoutError()) is True
        assert gp._should_fallback_model(_DummyAPIError("limit", code=429)) is True
        assert gp._should_fallback_model(_DummyAPIError("down", status_code=503)) is True
        assert gp._should_fallback_model(_DummyAPIError("missing", status_code=404)) is True
        assert gp._should_fallback_model(_DummyAPIError("err", status="RESOURCE_EXHAUSTED")) is True
        assert gp._should_fallback_model(RuntimeError("Quota exceeded for model")) is True
        assert gp._should_fallback_model(RuntimeError("Service overloaded")) is True
        assert gp._should_fallback_model(ValueError("bad argument")) is False

    def test_is_thinking_config_error(self) -> None:
        assert gp._is_thinking_config_error(_DummyAPIError("bad", code=400)) is True
        assert gp._is_thinking_config_error(_DummyAPIError("bad", status_code=400)) is True
        assert gp._is_thinking_config_error(RuntimeError("INVALID_ARGUMENT: thinking_budget")) is True
        assert gp._is_thinking_config_error(_DummyAPIError("rate limit", code=429)) is False
        assert gp._is_thinking_config_error(RuntimeError("internal error")) is False

    def test_looks_like_broken_json(self) -> None:
        assert gp._looks_like_broken_json('{"segments": [') is True
        assert gp._looks_like_broken_json("```json\n{}") is True
        assert gp._looks_like_broken_json('prefix "segments": []') is True
        assert gp._looks_like_broken_json("Halo, saya baik-baik saja.") is False
        assert gp._looks_like_broken_json("") is False

    def test_extract_texts_from_broken_json(self) -> None:
        broken = '{"segments": [{"text": "Iya, benar sekali.", "emotion": "neutral"}, {"text": "Terima kasih \\"ya\\"\\nlanjut'
        extracted = gp._extract_texts_from_broken_json(broken)
        assert "Iya, benar sekali." in extracted

        broken_two = '{"segments": [{"text": "Halo pertama."}, {"text": "Kalimat \\"kedua\\"\\noke."}'
        extracted_two = gp._extract_texts_from_broken_json(broken_two)
        assert extracted_two == 'Halo pertama. Kalimat "kedua" oke.'

        assert gp._extract_texts_from_broken_json('{"segments": []}') == ""
        assert gp._extract_texts_from_broken_json("") == ""

    def test_extract_verified_trigger_codes(self) -> None:
        ctx = _make_persona_context()

        # Single valid string
        raw_single = '{"pemicu_terpenuhi": "CUE-01", "segments": []}'
        assert gp._extract_verified_trigger_codes(raw_reply=raw_single, persona_context=ctx) == ["CUE-01"]

        # Fenced JSON with multiple codes + invalid code + duplicate
        raw_fenced = '```json\n{"pemicu_terpenuhi": "cue-01, PRB-01; FAKE-99 cue-01"}\n```'
        assert gp._extract_verified_trigger_codes(raw_reply=raw_fenced, persona_context=ctx) == ["CUE-01", "PRB-01"]

        # List payload
        raw_list = '{"pemicu_terpenuhi": ["ik-01", "UNKNOWN", "PRB-01"]}'
        assert gp._extract_verified_trigger_codes(raw_reply=raw_list, persona_context=ctx) == ["IK-01", "PRB-01"]

        # Broken JSON fallback to regex
        raw_broken = '{"pemicu_terpenuhi": "CUE-01", "segments": ['
        assert gp._extract_verified_trigger_codes(raw_reply=raw_broken, persona_context=ctx) == ["CUE-01"]

        # Null or empty
        assert gp._extract_verified_trigger_codes(raw_reply='{"pemicu_terpenuhi": null}', persona_context=ctx) == []
        assert gp._extract_verified_trigger_codes(raw_reply="", persona_context=ctx) == []

        # No triggers in context
        empty_ctx = _make_persona_context(cues=[], probes=[], key_infos=[])
        assert gp._extract_verified_trigger_codes(raw_reply=raw_single, persona_context=empty_ctx) == []

    def test_strip_vocative_honorifics_leading_greeting_trailing_and_preserved(self) -> None:
        assert gp._strip_vocative_honorifics("") == ""
        assert gp._strip_vocative_honorifics("   ") == ""

        # Leading vocative
        assert gp._strip_vocative_honorifics("Mbak, saya mau tanya soal obat ini.") == "Saya mau tanya soal obat ini."
        assert gp._strip_vocative_honorifics("Baik. Mas, diminumnya kapan?") == "Baik. Diminumnya kapan?"

        # After greeting vocative
        assert gp._strip_vocative_honorifics("Permisi Mbak, mau tebus resep.") == "Permisi, mau tebus resep."
        assert gp._strip_vocative_honorifics("Terima kasih banyak Mas!") == "Terima kasih banyak!"
        # Should NOT strip when followed by family/medical modifier ("ibu hamil", "ibu saya")
        assert "ibu saya" in gp._strip_vocative_honorifics("Iya ibu saya sedang sakit.").lower()
        assert "ibu hamil" in gp._strip_vocative_honorifics("Maaf ibu hamil boleh minum ini?").lower()

        # Trailing vocative with comma and with particle
        assert gp._strip_vocative_honorifics("Diminum sesudah makan, Mbak.") == "Diminum sesudah makan."
        assert gp._strip_vocative_honorifics("Tolong jelaskan ya Mas.") == "Tolong jelaskan ya."
        assert gp._strip_vocative_honorifics("Begitu dong Kak!") == "Begitu dong!"

        # Non-vocative preceders preserved ("ke dokter", "resep dokter", "untuk ibu")
        assert gp._strip_vocative_honorifics("Ini resep dokter.") == "Ini resep dokter."
        assert gp._strip_vocative_honorifics("Besok saya kontrol ke dokter.") == "Besok saya kontrol ke dokter."

    def test_parse_patient_output_broken_and_plain(self) -> None:
        # Broken JSON that can be rescued
        broken_rescuable = '{"segments": [{"text": "Mbak, obatnya diminum pagi ya.", "emotion": "neutral"'
        reply, emo, segs, _, json_ok = gp._parse_patient_output(broken_rescuable)
        assert json_ok is False
        assert "Mbak" not in reply
        assert "Obatnya diminum pagi ya." in reply
        assert len(segs) >= 1

        # Broken JSON that cannot be rescued
        reply_empty, emo_empty, segs_empty, intensity_empty, json_ok_empty = gp._parse_patient_output(
            '{"segments": ['
        )
        assert reply_empty == ""
        assert emo_empty == "neutral"
        assert segs_empty == []
        assert intensity_empty == 0.7
        assert json_ok_empty is False

        # Plain text fallback
        plain_reply, _, plain_segs, _, plain_json_ok = gp._parse_patient_output(
            "Iya Mas, saya paham sekarang."
        )
        assert plain_json_ok is False
        assert "Mas" not in plain_reply
        assert len(plain_segs) >= 1

    def test_detect_ungrounded_reply_and_filter_segments(self) -> None:
        ctx = _make_persona_context()

        # 1. Duplicate trigger
        history_with_cue = [
            TurnHistoryItem(role="student", text="Sebaiknya kurangi gula dan nasi ya."),
            TurnHistoryItem(
                role="patient",
                text="Kalau harus kurangi gula dan nasi saya agak susah karena suka pisang goreng.",
            ),
        ]
        dup_v = gp._detect_ungrounded_reply(
            raw_reply='{"pemicu_terpenuhi": "CUE-01"}',
            reply="Kalau harus kurangi gula dan nasi saya agak susah karena suka pisang goreng.",
            persona_context=ctx,
            history=history_with_cue,
            student_message="Baik Pak, semangat ya.",
        )
        assert dup_v is not None and dup_v.reason == "duplicate_trigger"

        # 2. Turn too early for PRB-01 (requires turn 3)
        early_v = gp._detect_ungrounded_reply(
            raw_reply='{"pemicu_terpenuhi": "PRB-01"}',
            reply="Jadi diminumnya berapa kali sehari ya obat ini?",
            persona_context=ctx,
            history=[],
            student_message="Halo Pak, aturan dosis obat ini sesudah makan.",
        )
        assert early_v is not None and early_v.reason == "turn_too_early"

        # 3. Ungrounded presupposition outside trigger
        presup_v = gp._detect_ungrounded_reply(
            raw_reply='{"pemicu_terpenuhi": null}',
            reply="Oh begitu, berarti saya tidak boleh olahraga berat ya?",
            persona_context=ctx,
            history=[],
            student_message="Obatnya diminum pagi hari sesudah makan.",
        )
        assert presup_v is not None and presup_v.reason == "ungrounded_presupposition"

        # 4. Filter violating segments keeps clean segment only
        segs = [
            EmotionSegment(text="Oh begitu, diminum pagi ya.", emotion="neutral", intensity=0.5),
            EmotionSegment(
                text="Berarti saya tidak boleh olahraga berat ya?",
                emotion="anxious",
                intensity=0.7,
            ),
        ]
        filtered = gp._filter_violating_segments(
            segs,
            presup_v,
            all_student_tokens=gp._tokenize_content("Obatnya diminum pagi hari sesudah makan."),
            student_no_med_tokens=gp._tokenize_content("Obatnya diminum pagi hari."),
        )
        assert filtered is not None
        f_reply, _, f_segs, _ = filtered
        assert f_reply == "Oh begitu, diminum pagi ya."
        assert len(f_segs) == 1


# ---------------------------------------------------------------------------
# GeminiPatientService tests (mocked Gemini SDK client)
# ---------------------------------------------------------------------------


class TestGeminiPatientService:
    @pytest.mark.asyncio
    async def test_call_single_model_success_and_thinking_config_retries(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # 1. Direct success
        resp_ok = _make_response('{"segments":[{"text":"Baik.","emotion":"neutral","intensity":0.5}]}')
        service, mock_gen = _make_service(monkeypatch, [resp_ok])
        contents = gp._map_history_to_contents([], "Halo")
        res = await service._call_single_model(
            model="gemini-2.5-flash",
            contents=contents,
            system_instruction="sys",
            max_tokens=200,
        )
        assert res is resp_ok
        assert mock_gen.await_count == 1

        # 2. First call 400 (thinking_config) -> second succeeds
        service2, mock_gen2 = _make_service(
            monkeypatch,
            [_DummyAPIError("INVALID_ARGUMENT: thinking_budget", code=400), resp_ok],
        )
        res2 = await service2._call_single_model(
            model="gemini-2.5-flash",
            contents=contents,
            system_instruction="sys",
            max_tokens=200,
        )
        assert res2 is resp_ok
        assert mock_gen2.await_count == 2

        # 3. First 400 -> second 400 while json_mode=True -> third succeeds with json_mode=False
        service3, mock_gen3 = _make_service(
            monkeypatch,
            [
                _DummyAPIError("INVALID_ARGUMENT", code=400),
                _DummyAPIError("INVALID_ARGUMENT: response_mime_type", code=400),
                resp_ok,
            ],
        )
        res3 = await service3._call_single_model(
            model="gemini-2.5-flash",
            contents=contents,
            system_instruction="sys",
            max_tokens=200,
            json_mode=True,
        )
        assert res3 is resp_ok
        assert mock_gen3.await_count == 3

        # 4. Non-400 error raises immediately
        service4, mock_gen4 = _make_service(
            monkeypatch,
            [_DummyAPIError("Server down", code=503)],
        )
        with pytest.raises(_DummyAPIError):
            await service4._call_single_model(
                model="gemini-2.5-flash",
                contents=contents,
                system_instruction="sys",
                max_tokens=200,
            )
        assert mock_gen4.await_count == 1

    @pytest.mark.asyncio
    async def test_generate_content_with_fallback_paths(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        resp_ok = _make_response('{"segments":[{"text":"Oke.","emotion":"neutral","intensity":0.5}]}')
        contents = gp._map_history_to_contents([], "Halo")

        # 1. Model 1 returns 429 -> falls back to Model 2
        service, mock_gen = _make_service(
            monkeypatch,
            [_DummyAPIError("429 RESOURCE_EXHAUSTED", code=429), resp_ok],
            model_name="gemini-2.5-flash",
            fallback_models=("gemini-2.5-flash", "gemini-2.5-flash-lite"),
        )
        res, used_model = await service._generate_content_with_fallback(
            contents=contents,
            system_instruction="sys",
            max_tokens=200,
        )
        assert res is resp_ok
        assert used_model == "gemini-2.5-flash-lite"
        assert mock_gen.await_count == 2

        # 2. All models fail with timeout/503 -> RuntimeError
        service_all_fail, _ = _make_service(
            monkeypatch,
            [asyncio.TimeoutError(), _DummyAPIError("503 UNAVAILABLE", code=503)],
            model_name="gemini-2.5-flash",
            fallback_models=("gemini-2.5-flash", "gemini-2.5-flash-lite"),
        )
        with pytest.raises(RuntimeError, match="Semua model Gemini Flash gagal"):
            await service_all_fail._generate_content_with_fallback(
                contents=contents,
                system_instruction="sys",
                max_tokens=200,
            )

        # 3. Non-fallback error re-raises immediately without trying model 2
        service_hard, mock_hard = _make_service(
            monkeypatch,
            [ValueError("unexpected fatal error")],
            model_name="gemini-2.5-flash",
            fallback_models=("gemini-2.5-flash", "gemini-2.5-flash-lite"),
        )
        with pytest.raises(ValueError, match="unexpected fatal error"):
            await service_hard._generate_content_with_fallback(
                contents=contents,
                system_instruction="sys",
                max_tokens=200,
            )
        assert mock_hard.await_count == 1

    @pytest.mark.asyncio
    async def test_generate_reply_with_segments_happy_path(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        ctx = _make_persona_context()
        valid_json = (
            '{"inti_ucapan_mahasiswa": "Menjelaskan minum pagi sesudah makan",'
            '"pemicu_terpenuhi": "IK-01",'
            '"segments": [{"text": "Oh begitu, jadi diminumnya pagi sesudah makan ya.", "emotion": "relieved", "intensity": 0.7}]}'
        )
        service, _ = _make_service(monkeypatch, [_make_response(valid_json)])

        reply, emotion, segments, intensity = await service.generate_reply_with_segments(
            persona_context=ctx,
            history=[],
            student_message="Obatnya diminum pagi sesudah makan ya Pak.",
        )
        assert "pagi sesudah makan" in reply
        assert emotion == "relieved"
        assert len(segments) == 1
        assert intensity == pytest.approx(0.7, abs=0.05)
        assert service.last_triggered_codes == ["IK-01"]

    @pytest.mark.asyncio
    async def test_generate_reply_truncated_retry_and_empty_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        ctx = _make_persona_context()
        truncated = _make_response(
            '{"segments":[{"text":"Oh begitu jadi diminumnya","emotion":"neutral","intensity":0.5}]}',
            finish_reason="MAX_TOKENS",
        )
        repaired = _make_response(
            '{"inti_ucapan_mahasiswa":"Aturan minum","pemicu_terpenuhi":null,'
            '"segments":[{"text":"Oh begitu, jadi diminumnya pagi hari ya.","emotion":"neutral","intensity":0.5}]}'
        )
        service, mock_gen = _make_service(monkeypatch, [truncated, repaired])
        reply, emotion, segs, _ = await service.generate_reply_with_segments(
            persona_context=ctx,
            history=[],
            student_message="Diminum pagi hari ya.",
        )
        assert mock_gen.await_count == 2
        assert reply.endswith(".")
        assert emotion == "neutral"
        assert len(segs) == 1

        # Retry failure still falls back to previous non-empty reply
        service_retry_err, _ = _make_service(
            monkeypatch,
            [truncated, RuntimeError("retry boom")],
        )
        reply2, _, _, _ = await service_retry_err.generate_reply_with_segments(
            persona_context=ctx,
            history=[],
            student_message="Diminum pagi hari ya.",
        )
        assert "diminumnya" in reply2

        # Completely empty initial + retry raises RuntimeError
        service_empty, _ = _make_service(
            monkeypatch,
            [_make_response(""), _make_response("")],
        )
        with pytest.raises(RuntimeError, match="respons kosong"):
            await service_empty.generate_reply_with_segments(
                persona_context=ctx,
                history=[],
                student_message="Halo.",
            )

    @pytest.mark.asyncio
    async def test_generate_reply_guardrail_correction_and_segment_filter(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        ctx = _make_persona_context()
        leaked = _make_response(
            '{"inti_ucapan_mahasiswa":"Minum sesudah makan","pemicu_terpenuhi":null,'
            '"segments":['
            '{"text":"Oh begitu, jadi diminumnya sesudah makan ya.","emotion":"neutral","intensity":0.5},'
            '{"text":"Kalau harus kurangi gula dan nasi saya agak susah karena suka pisang goreng.","emotion":"anxious","intensity":0.8}'
            ']}'
        )
        corrected = _make_response(
            '{"inti_ucapan_mahasiswa":"Minum sesudah makan","pemicu_terpenuhi":null,'
            '"segments":[{"text":"Oh begitu, diminumnya sesudah makan ya.","emotion":"relieved","intensity":0.6}]}'
        )

        # Case 1: Guardrail correction succeeds cleanly
        service_corr, mock_corr = _make_service(monkeypatch, [leaked, corrected])
        reply, emotion, _, _ = await service_corr.generate_reply_with_segments(
            persona_context=ctx,
            history=[],
            student_message="Obatnya diminum pagi sesudah makan.",
        )
        assert mock_corr.await_count == 2
        assert "pisang goreng" not in reply.lower()
        assert emotion == "relieved"

        # Case 2: Guardrail correction fails -> falls back to filtering out violating segment
        service_filter, _ = _make_service(
            monkeypatch,
            [leaked, RuntimeError("correction error")],
        )
        reply_f, _, segs_f, _ = await service_filter.generate_reply_with_segments(
            persona_context=ctx,
            history=[],
            student_message="Obatnya diminum pagi sesudah makan.",
        )
        assert "sesudah makan" in reply_f.lower()
        assert "pisang goreng" not in reply_f.lower()
        assert len(segs_f) == 1
        assert service_filter.last_triggered_codes == []
