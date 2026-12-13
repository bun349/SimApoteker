"""Uji guardrail anti-halusinasi & penguncian pemicu pada GeminiPatientService."""

from __future__ import annotations

from collections.abc import Coroutine
import json
from types import SimpleNamespace
from typing import Any, TypeVar
import unittest
from unittest.mock import AsyncMock

T = TypeVar("T")


def _run_coro(coro: Coroutine[Any, Any, T]) -> T:
    """Menjalankan korutin berbasis AsyncMock tanpa membuat socketpair event loop."""
    try:
        while True:
            coro.send(None)
    except StopIteration as done:
        return done.value

from app.models.schemas import (
    CueOrProbeTrigger,
    KeyInfoTrigger,
    PatientPersonaContext,
    SafeBriefSummary,
    SafePatientInfo,
    TurnHistoryItem,
)
from app.services.simulation.gemini_patient import (
    GeminiPatientService,
    _detect_ungrounded_reply,
    build_patient_system_prompt,
)


def _build_tiana_context(
    *,
    diet_kapan: str = "Saat apoteker menyarankan diet atau mengurangi gula dan nasi",
) -> PatientPersonaContext:
    return PatientPersonaContext(
        skenario_id="skn-tiana",
        kode_skenario="KRN-01",
        versi="1.0",
        jenis="resep_kronis",
        judul="Konseling DM Tipe 2 & Hipertensi",
        opening_line="Halo, saya mau tebus obat rutin darah tinggi dan gula saya.",
        patient=SafePatientInfo(
            nama="Tiana",
            kategori_usia="Dewasa",
            jenis_kelamin="Perempuan",
            peran_komunikasi="Pasien",
            gaya_bicara="Ramah dan terbuka",
            literasi="Sedang",
        ),
        brief_summary=SafeBriefSummary(
            status_resep="Rawat Jalan Rutin",
            obat=["Metformin 500 mg", "Amlodipin 5 mg"],
            signa=["Metformin 2x1 sesudah makan", "Amlodipin 1x1 pagi hari"],
        ),
        patient_facts={
            "Pola makan sehari-hari": "Sore hari masih suka ngemil pisang goreng dan minum teh manis.",
            "Kebiasaan kepatuhan minum obat sehari-hari": "Kadang bingung mana yang sesudah makan dan mana yang pagi hari.",
        },
        key_info_triggers=[
            KeyInfoTrigger(
                kode="IK-01",
                hal="Sering ngemil pisang goreng dan teh manis sore hari",
                mode="Bila Ditanya",
            ),
        ],
        cue_triggers=[
            CueOrProbeTrigger(
                kode="CUE-01",
                jenis_atau_sifat="Jelas",
                kapan=diet_kapan,
                kalimat="Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu masih suka pengen ngemil pisang goreng sambil minum teh manis.",
            ),
            CueOrProbeTrigger(
                kode="CUE-02",
                jenis_atau_sifat="Jelas",
                kapan="Saat apoteker menjelaskan efek samping obat",
                kalimat="Saya jadi agak takut nih kalau obatnya bikin perut mual atau pusing.",
            ),
        ],
        probe_triggers=[
            CueOrProbeTrigger(
                kode="PRB-01",
                jenis_atau_sifat="Wajib",
                kapan="Setelah penjelasan aturan pakai",
                kalimat="Maaf, boleh diulang lagi aturan minum obat putih dan obat darah tingginya biar nggak ketukar?",
            ),
        ],
    )


class TestGeminiPatientGuardrails(unittest.TestCase):
    def test_detects_premature_diet_cue_from_screenshot_scenario(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(
                role="patient",
                text="Halo, saya mau tebus obat rutin darah tinggi dan gula saya.",
            ),
            TurnHistoryItem(
                role="student",
                text="Selamat pagi Bu Tiana, ini ada obat gula dan obat darah tingginya ya.",
            ),
            TurnHistoryItem(
                role="patient",
                text="Yang putih ini diminum sesudah makan, terus obat darah tingginya pagi hari ya?",
            ),
        ]
        student_msg = "Iya, Bu, betul. Sesudah makan, Bu. Iya, minumnya pas pagi, Bu."
        hallucinated_reply = (
            "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya. "
            "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu "
            "masih suka pengen ngemil pisang goreng sambil minum teh manis."
        )
        raw = json.dumps(
            {
                "inti_ucapan_mahasiswa": "konfirmasi minum obat sesudah makan dan pagi hari",
                "pemicu_terpenuhi": None,
                "segments": [
                    {
                        "text": "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya.",
                        "emotion": "relieved",
                        "intensity": 0.6,
                    },
                    {
                        "text": "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu masih suka pengen ngemil pisang goreng sambil minum teh manis.",
                        "emotion": "anxious",
                        "intensity": 0.7,
                    },
                ],
            }
        )

        violation = _detect_ungrounded_reply(
            raw_reply=raw,
            reply=hallucinated_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNotNone(violation)
        assert violation is not None
        self.assertEqual(violation.trigger_code, "CUE-01")

    def test_detects_ungrounded_diet_cue_even_with_turn_based_kapan(self) -> None:
        ctx = _build_tiana_context(diet_kapan="Setelah giliran ke-2")
        history = [
            TurnHistoryItem(role="patient", text="Halo, saya mau tebus obat rutin."),
            TurnHistoryItem(role="student", text="Baik Bu, atas nama Ibu Tiana ya?"),
            TurnHistoryItem(role="patient", text="Iya benar, Tiana."),
        ]
        student_msg = "Iya, Bu, betul. Sesudah makan, Bu. Iya, minumnya pas pagi, Bu."
        hallucinated_reply = (
            "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya. "
            "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu "
            "masih suka pengen ngemil pisang goreng sambil minum teh manis."
        )

        violation = _detect_ungrounded_reply(
            raw_reply="{}",
            reply=hallucinated_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNotNone(violation)
        assert violation is not None
        self.assertEqual(violation.reason, "ungrounded_presupposition_in_trigger")

    def test_allows_diet_cue_when_student_actually_advised_diet(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(role="patient", text="Halo, saya mau tebus obat rutin."),
            TurnHistoryItem(
                role="student",
                text="Obat putihnya sesudah makan ya Bu, obat tensinya pagi hari.",
            ),
            TurnHistoryItem(
                role="patient",
                text="Oh begitu, baik. Ada hal lain yang perlu saya perhatikan?",
            ),
        ]
        student_msg = "Untuk pola makannya sebaiknya mulai kurangi makanan manis dan porsi nasi ya Bu."
        valid_reply = (
            "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu "
            "masih suka pengen ngemil pisang goreng sambil minum teh manis."
        )
        raw = json.dumps(
            {
                "inti_ucapan_mahasiswa": "saran mengurangi makanan manis dan porsi nasi",
                "pemicu_terpenuhi": "CUE-01",
                "segments": [{"text": valid_reply, "emotion": "anxious", "intensity": 0.7}],
            }
        )

        violation = _detect_ungrounded_reply(
            raw_reply=raw,
            reply=valid_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNone(violation)

    def test_allows_side_effect_cue_via_clinical_synonyms(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(role="patient", text="Halo, saya mau tebus obat rutin."),
        ]
        student_msg = "Obat ini diminum sesudah makan ya Bu, kadang di awal bisa bikin agak mual atau sedikit pusing."
        valid_reply = "Saya jadi agak takut nih kalau obatnya bikin perut mual atau pusing."
        raw = json.dumps(
            {
                "inti_ucapan_mahasiswa": "penjelasan kemungkinan mual atau pusing",
                "pemicu_terpenuhi": "CUE-02",
                "segments": [{"text": valid_reply, "emotion": "anxious", "intensity": 0.7}],
            }
        )

        violation = _detect_ungrounded_reply(
            raw_reply=raw,
            reply=valid_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNone(violation)

    def test_allows_dosage_probe_after_dosage_explanation(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(role="patient", text="Halo, saya mau tebus obat rutin."),
        ]
        student_msg = "Obat putihnya diminum dua kali sehari sesudah makan, obat darah tingginya sekali sehari pagi hari ya Bu."
        valid_reply = "Maaf, boleh diulang lagi aturan minum obat putih dan obat darah tingginya biar nggak ketukar?"
        raw = json.dumps(
            {
                "inti_ucapan_mahasiswa": "penjelasan aturan minum dua obat",
                "pemicu_terpenuhi": "PRB-01",
                "segments": [{"text": valid_reply, "emotion": "confused", "intensity": 0.7}],
            }
        )

        violation = _detect_ungrounded_reply(
            raw_reply=raw,
            reply=valid_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNone(violation)

    def test_detects_general_ungrounded_presupposition_without_trigger(self) -> None:
        ctx = _build_tiana_context()
        ctx.cue_triggers = []
        ctx.probe_triggers = []
        history = [
            TurnHistoryItem(role="patient", text="Halo, saya mau tebus obat rutin."),
        ]
        student_msg = "Iya Bu, diminumnya sesudah makan dan pagi hari."
        hallucinated_reply = "Oh baik. Berarti saya tidak boleh minum kopi dan harus olahraga tiap pagi ya?"

        violation = _detect_ungrounded_reply(
            raw_reply="{}",
            reply=hallucinated_reply,
            persona_context=ctx,
            history=history,
            student_message=student_msg,
        )
        self.assertIsNotNone(violation)
        assert violation is not None
        self.assertEqual(violation.reason, "ungrounded_presupposition")

    def test_marks_already_delivered_trigger_in_prompt_and_blocks_duplicate(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(role="student", text="Sebaiknya kurangi makanan manis dan nasi ya Bu."),
            TurnHistoryItem(
                role="patient",
                text="Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore masih suka ngemil pisang goreng sambil minum teh manis.",
            ),
        ]
        prompt = build_patient_system_prompt(ctx, history=history)
        self.assertIn("SUDAH PERNAH DISAMPAIKAN", prompt)

        violation = _detect_ungrounded_reply(
            raw_reply="{}",
            reply="Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya sore suka ngemil pisang goreng dan teh manis.",
            persona_context=ctx,
            history=history,
            student_message="Bisa dikurangi pelan-pelan ya Bu, misalnya tehnya tanpa gula dulu.",
        )
        self.assertIsNotNone(violation)
        assert violation is not None
        self.assertEqual(violation.reason, "duplicate_trigger")

    def test_service_correction_retry_replaces_hallucinated_reply(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(
                role="patient",
                text="Yang putih ini diminum sesudah makan, terus obat darah tingginya pagi hari ya?",
            ),
        ]
        student_msg = "Iya, Bu, betul. Sesudah makan, Bu. Iya, minumnya pas pagi, Bu."

        bad_json = json.dumps(
            {
                "inti_ucapan_mahasiswa": "konfirmasi waktu minum obat",
                "pemicu_terpenuhi": None,
                "segments": [
                    {
                        "text": "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya.",
                        "emotion": "relieved",
                        "intensity": 0.6,
                    },
                    {
                        "text": "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu masih suka pengen ngemil pisang goreng sambil minum teh manis.",
                        "emotion": "anxious",
                        "intensity": 0.7,
                    },
                ],
            }
        )
        clean_json = json.dumps(
            {
                "inti_ucapan_mahasiswa": "konfirmasi waktu minum obat",
                "pemicu_terpenuhi": None,
                "segments": [
                    {
                        "text": "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya diminum pagi hari ya.",
                        "emotion": "relieved",
                        "intensity": 0.65,
                    },
                ],
            }
        )

        service = GeminiPatientService.__new__(GeminiPatientService)
        service._generate_content_with_fallback = AsyncMock(
            return_value=(SimpleNamespace(text=bad_json, candidates=[]), "gemini-3.5-flash")
        )
        service._call_single_model = AsyncMock(
            return_value=SimpleNamespace(text=clean_json, candidates=[])
        )

        reply, emotion, segments, _ = _run_coro(
            service.generate_reply_with_segments(
                persona_context=ctx,
                history=history,
                student_message=student_msg,
            )
        )
        self.assertNotIn("pisang goreng", reply.lower())
        self.assertNotIn("kurangi gula", reply.lower())
        self.assertIn("sesudah makan", reply.lower())
        self.assertEqual(emotion, "relieved")
        self.assertEqual(len(segments), 1)

    def test_service_falls_back_to_segment_filtering_if_retry_still_leaks(self) -> None:
        ctx = _build_tiana_context()
        history = [
            TurnHistoryItem(
                role="patient",
                text="Yang putih ini diminum sesudah makan, terus obat darah tingginya pagi hari ya?",
            ),
        ]
        student_msg = "Iya, Bu, betul. Sesudah makan, Bu. Iya, minumnya pas pagi, Bu."

        bad_json = json.dumps(
            {
                "inti_ucapan_mahasiswa": "konfirmasi waktu minum obat",
                "pemicu_terpenuhi": None,
                "segments": [
                    {
                        "text": "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya.",
                        "emotion": "relieved",
                        "intensity": 0.6,
                    },
                    {
                        "text": "Kalau harus kurangi gula dan nasi terus terang saya agak susah, soalnya kalau sore itu masih suka pengen ngemil pisang goreng sambil minum teh manis.",
                        "emotion": "anxious",
                        "intensity": 0.7,
                    },
                ],
            }
        )

        service = GeminiPatientService.__new__(GeminiPatientService)
        service._generate_content_with_fallback = AsyncMock(
            return_value=(SimpleNamespace(text=bad_json, candidates=[]), "gemini-3.5-flash")
        )
        service._call_single_model = AsyncMock(
            return_value=SimpleNamespace(text=bad_json, candidates=[])
        )

        reply, _, segments, _ = _run_coro(
            service.generate_reply_with_segments(
                persona_context=ctx,
                history=history,
                student_message=student_msg,
            )
        )
        self.assertEqual(
            reply,
            "Oh begitu, jadi yang putih sesudah makan dan obat darah tingginya pagi hari ya.",
        )
        self.assertEqual(len(segments), 1)


if __name__ == "__main__":
    unittest.main()
