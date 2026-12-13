from datetime import datetime, timezone
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app.api.routes.simulation import _compute_authoritative_doc_timing
from app.core.auth import (
    AuthenticatedUser,
    _extract_bearer_token,
    assert_session_access,
    assert_session_owner_or_admin,
    assert_student_owner_or_staff,
)
from app.models.schemas import (
    PatientPersonaContext,
    SafePatientInfo,
    SimulationFinishRequest,
    SimulationTurnRequest,
    StartSimulationRequest,
)
from app.repositories.admin_repo import _format_xlsx_numeric_cell
from app.services.evaluation.dokumentasi_engine import (
    _build_doc_judge_prompt,
    _resolve_doc_time_config,
    evaluate_documentation_hybrid,
)
from app.services.evaluation.pengamatan_vokal import _row_to_observer_turn
from app.services.evaluation.scoring_engine import (
    DEFAULT_LATE_SUBMISSION_PENALTY,
    SIMULATION_OVERTIME_PENALTY,
    SIMULATION_TIME_LIMIT_SEC,
    _apply_simulation_overtime_penalty,
    _build_clinical_only_prompt,
    _extract_kamus_entries,
    _is_session_late,
    _resolve_late_submission_penalty,
    _resolve_overtime_simulasi_penalty,
    _resolve_simulasi_time_config,
    _resolve_weights,
)
from app.services.simulation.evaluation_mapper import (
    build_initial_trigger_traces,
    update_trigger_traces_from_transcript,
)
from app.services.simulation.finish_service import SimulationFinishService
from app.services.simulation.tts_service import _is_male_gender
from app.services.simulation.turn_service import (
    SimulationTurnService,
    _sanitize_persona_for_mode,
)


def _run_coro(coro):
    """Jalankan coroutine tanpa event loop OS (aman di sandbox Windows)."""
    try:
        coro.send(None)
    except StopIteration as stop:
        return stop.value
    raise RuntimeError("Coroutine menangguhkan eksekusi pada operasi I/O nyata.")


class TestSecurityAndFixes(unittest.TestCase):
    def test_auth_bearer_and_ownership_guards(self):
        with self.assertRaises(HTTPException) as ctx:
            _extract_bearer_token(None)
        self.assertEqual(ctx.exception.status_code, 401)

        self.assertEqual(_extract_bearer_token("Bearer abc.123"), "abc.123")

        mhs = AuthenticatedUser(
            auth_user_id="auth-1",
            user_id="user-1",
            peran="mahasiswa",
            nama_lengkap="Budi",
            email="budi@mail.unpad.ac.id",
        )
        dosen = AuthenticatedUser(
            auth_user_id="auth-d",
            user_id="user-d",
            peran="dosen",
            nama_lengkap="Dr. Ani",
            email="ani@mail.unpad.ac.id",
        )

        # Mahasiswa boleh akses miliknya sendiri (baik user_id maupun auth_user_id)
        assert_student_owner_or_staff("user-1", mhs)
        assert_student_owner_or_staff("auth-1", mhs)
        assert_session_access({"id": "s1", "id_mahasiswa": "user-1"}, mhs)

        # Mahasiswa ditolak akses milik mahasiswa lain
        with self.assertRaises(HTTPException) as ctx2:
            assert_session_access({"id": "s2", "id_mahasiswa": "user-2"}, mhs)
        self.assertEqual(ctx2.exception.status_code, 403)

        # Dosen boleh akses sesi mahasiswa
        assert_session_access({"id": "s2", "id_mahasiswa": "user-2"}, dosen)

    def test_default_weights_are_20_80(self):
        w_kom, w_kon = _resolve_weights({})
        self.assertEqual(w_kom, 0.20)
        self.assertEqual(w_kon, 0.80)

    def test_simulation_overtime_penalty_logic(self):
        # Tepat 10:00 (600 detik) -> belum kena penalti
        m, t, p, over, late_p = _apply_simulation_overtime_penalty(82.4, 82, SIMULATION_TIME_LIMIT_SEC)
        self.assertEqual((m, t, p, over, late_p), (82.4, 82, 0.0, False, 0.0))

        # Lewat 10:00 (601 detik) -> default dikurangi 3 poin
        m2, t2, p2, over2, late_p2 = _apply_simulation_overtime_penalty(
            82.4, 82, SIMULATION_TIME_LIMIT_SEC + 1
        )
        self.assertEqual(m2, 79.4)
        self.assertEqual(t2, 79)
        self.assertEqual(p2, SIMULATION_OVERTIME_PENALTY)
        self.assertTrue(over2)
        self.assertEqual(late_p2, 0.0)

        # Dosen ubah penalti durasi = 5 & terlambat tenggat = 7 -> total -12 poin
        m_custom, t_custom, p_custom, _, late_custom = _apply_simulation_overtime_penalty(
            85.0,
            85,
            650,
            overtime_penalty_points=5.0,
            is_late_submission=True,
            late_penalty_points=7.0,
        )
        self.assertEqual((m_custom, t_custom, p_custom, late_custom), (73.0, 73, 5.0, 7.0))

        # Dosen set 0 -> tanpa pengurangan
        m_zero, t_zero, p_zero, over_zero, late_zero = _apply_simulation_overtime_penalty(
            85.0,
            85,
            650,
            overtime_penalty_points=0.0,
            is_late_submission=True,
            late_penalty_points=0.0,
        )
        self.assertEqual((m_zero, t_zero, p_zero, over_zero, late_zero), (85.0, 85, 0.0, True, 0.0))

        # Resolusi konfigurasi dosen & cek keterlambatan tenggat (berdasarkan waktu_mulai!)
        self.assertEqual(_resolve_overtime_simulasi_penalty({}, {"penalti_overtime_simulasi": 6}), 6.0)
        self.assertEqual(_resolve_late_submission_penalty({}), DEFAULT_LATE_SUBMISSION_PENALTY)
        self.assertEqual(_resolve_late_submission_penalty({"penalti_terlambat": 10}), 10.0)
        # Mulai melewati deadline -> terlambat
        self.assertTrue(
            _is_session_late(
                {
                    "mode": "praktikum",
                    "waktu_mulai": "2026-12-12T10:00:00+00:00",
                    "waktu_selesai": "2026-12-12T10:12:00+00:00",
                },
                {"deadline": "2026-12-11T10:00:00+00:00"},
            )
        )
        # Mulai sebelum deadline tetapi selesai setelah deadline -> TIDAK terlambat
        self.assertFalse(
            _is_session_late(
                {
                    "mode": "praktikum",
                    "waktu_mulai": "2026-12-11T09:55:00+00:00",
                    "waktu_selesai": "2026-12-11T10:05:00+00:00",
                },
                {"deadline": "2026-12-11T10:00:00+00:00"},
            )
        )
        # Mode mandiri tidak kena penalti keterlambatan tenggat
        self.assertFalse(
            _is_session_late(
                {"mode": "mandiri", "waktu_mulai": "2026-12-12T10:00:00+00:00"},
                {"deadline": "2026-12-11T10:00:00+00:00"},
            )
        )

        # Clamp di 0
        m3, t3, _, _, _ = _apply_simulation_overtime_penalty(1.5, 2, 700)
        self.assertEqual(m3, 0.0)
        self.assertEqual(t3, 0)

    def test_clinical_only_prompt_includes_category_guidance_and_triggers(self):
        scenario = {
            "judul": "Resep Akut Amoksisilin",
            "jenis": "resep_akut",
            "profil_pasien": {"nama_pasien": "Ibu Rina"},
            "konfigurasi_pemicu": {"informasi_kunci": [{"kode": "IK-01", "hal": "Alergi penisilin"}]},
            "data_klinis_khusus": {"resep_akut": {"obat": "Amoksisilin 500 mg"}},
        }
        prompt = _build_clinical_only_prompt(
            scenario=scenario,
            butir_aktif={"K-01": {"nama_butir": "Verifikasi 3PQ", "wajib": ["Tanya 3PQ"]}},
            kesalahan_kritis={},
            transcript_text="[MHS-01] MAHASISWA: Halo Bu.",
        )
        self.assertIn("Pemicu Skenario:", prompt)
        self.assertIn("IK-01", prompt)
        self.assertIn("RESEP AKUT", prompt.upper())

    def test_doc_prompt_includes_wajib_instead_of_null_indikator(self):
        scenario = {
            "kode_skenario": "SW-01",
            "judul": "Swamedikasi Diare",
            "jenis": "swamedikasi",
            "kunci_konten": {
                "butir": [
                    {
                        "id": "K-01",
                        "nama_butir": "Terapi Oralit",
                        "kategori": "Kelengkapan Informasi",
                        "wajib": ["Berikan Oralit dan jelaskan cara larut"],
                    }
                ]
            },
        }
        prompt = _build_doc_judge_prompt(
            documentation={"nama_pasien": "Andi"},
            scenario=scenario,
            transcript_text="[MHS-01] MAHASISWA: Minum Oralit ya Pak.",
        )
        self.assertIn("Berikan Oralit dan jelaskan cara larut", prompt)
        self.assertNotIn('"indikator": null', prompt)

    def test_doc_engine_overtime_mandiri_status_missing_field_and_audit_preserve(self):
        fake_ai_result = {
            "skor_konsistensi_transkrip": 90,
            "detail_akurasi_klinis": [
                {
                    "kode": "DK-01",
                    "aspek": "Terapi",
                    "isi_mahasiswa": "Oralit",
                    "kunci_skenario": "Oralit",
                    "status": "akurat",
                    "penalti": 0,
                }
            ],
            "detail_konsistensi_fabrikasi": [
                {
                    "jenis": "fabrikasi",
                    "tingkat": "berat",
                    "field_terkait": "riwayat_alergi",
                    "klaim_di_form": "Alergi debu",
                    "bukti_transkrip": None,
                    "kode_giliran": None,
                    "penalti": 15,
                    "alasan": "Tidak ditanyakan di transkrip.",
                }
            ],
            "umpan_balik_dokumentasi": {"yang_sudah_baik": ["Rapi"]},
        }
        doc = {
            "id": "doc-1",
            "nama_pasien": "Pak Andi",
            "usia_pasien": "Dewasa",
            "jenis_kelamin": "Laki-laki",
            "nama_dokter": "",
            "keluhan_diagnosa": "Diare cair sejak pagi",
            "riwayat_alergi": "",  # kosong -> harus jadi field_terkait kelalaian_minor!
            "obat_lain_penyerta": "Tidak ada",
            "nama_obat_dosis": "Oralit 1 sachet tiap BAB",
            "instruksi_khusus": "Larutkan dalam 200 ml air matang, buang lewat 24 jam",
            "edukasi_tindak_lanjut": "Perbanyak cairan dan segera ke dokter bila ada darah",
            "durasi_pengisian_detik": 205,
            "waktu_habis": True,
        }
        existing_eval = {
            "log_audit_sistem": ["[TINJAUAN DOSEN] Nilai resmi diperbarui oleh Dr. Ani"]
        }

        with patch(
            "app.services.evaluation.dokumentasi_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(fake_ai_result, "gemini-mock")),
        ):
            res = _run_coro(
                evaluate_documentation_hybrid(
                    session={"id": "ses-1", "mode": "mandiri"},
                    scenario={"kode_skenario": "SW-01", "judul": "Diare", "jenis": "swamedikasi"},
                    transcript_rows=[{"pembicara": "mahasiswa", "kode_giliran": "MHS-01", "teks": "Halo Pak"}],
                    documentation=doc,
                    existing_eval=existing_eval,
                )
            )

        # Mode mandiri tidak boleh masuk status perlu_ditinjau_dosen
        self.assertEqual(res["status_penilaian"], "otomatis")
        # Kelalaian minor harus menunjuk field kosong yang benar ('riwayat_alergi'), bukan 'nama_pasien'
        minor_fields = [
            f["field_terkait"]
            for f in res["detail_konsistensi_fabrikasi"]
            if f["jenis"] == "kelalaian_minor"
        ]
        self.assertIn("riwayat_alergi", minor_fields)
        self.assertIn("waktu_pengisian", minor_fields)
        self.assertEqual(res["metadata_evaluasi"]["penalti_waktu_dokumentasi"], 3.0)
        # Jejak audit tinjauan dosen sebelumnya tetap dipertahankan
        self.assertTrue(
            any("[TINJAUAN DOSEN]" in entry for entry in res["log_audit_sistem"])
        )

    def test_finish_service_uses_db_mode_and_blocks_scenario_mismatch(self):
        class FakeFinishRepo:
            async def get_session_by_id(self, session_id: str):
                return {
                    "id": session_id,
                    "id_skenario": "sken-real",
                    "mode": "praktikum",
                    "status_evaluasi": "berjalan",
                }

            async def get_scenario_finish_data(self, skenario_id: str):
                return {"id": skenario_id, "profil_pasien": {"nama_pasien": "Ibu Sari"}}

            async def get_session_transcript(self, session_id: str):
                return [
                    {
                        "urutan_global": 1,
                        "nomor_giliran_pembicara": 1,
                        "pembicara": "mahasiswa",
                        "teks": "Halo Bu, aturan pakai obat ini 3 kali sehari dan kontrol ke dokter bila memburuk ya.",
                        "status_asr_valid": True,
                    }
                ]

            async def mark_session_finished(self, **kwargs):
                self.marked = kwargs
                return {"id": kwargs["session_id"], "status_evaluasi": kwargs["status_evaluasi"]}

            async def discard_session_and_transcript(self, session_id: str):
                raise AssertionError("Mode praktikum tidak boleh dibuang!")

        repo = FakeFinishRepo()
        svc = SimulationFinishService(repo=repo)

        # Mismatched skenario_id ditolak
        with self.assertRaises(PermissionError):
            _run_coro(
                svc.finish_session(
                    SimulationFinishRequest(
                        session_id="ses-1",
                        skenario_id="sken-lain",
                        durasi_detik=120,
                        mode="mandiri",
                        force_finish=True,
                        discard_on_force_finish=True,
                    )
                )
            )

        # Client mencoba spoof mode='mandiri' + discard_on_force_finish=True pada sesi praktikum
        res = _run_coro(
            svc.finish_session(
                SimulationFinishRequest(
                    session_id="ses-1",
                    skenario_id="sken-real",
                    durasi_detik=120,
                    mode="mandiri",
                    force_finish=True,
                    discard_on_force_finish=True,
                )
            )
        )
        self.assertFalse(res.discarded)
        self.assertIsNotNone(res.farewell_message)
        self.assertNotIn("Ibu Sari", res.farewell_message or "")

    def test_sanitize_persona_strips_clinical_clues_in_praktikum(self):
        ctx = PatientPersonaContext(
            skenario_id="s1",
            kode_skenario="SW-01",
            versi="1.0",
            jenis="swamedikasi",
            judul="Test",
            opening_line="Halo",
            patient=SafePatientInfo(
                nama="Pak Budi",
                kategori_usia="Dewasa",
                jenis_kelamin="Laki-laki",
                riwayat_alergi="Penisilin",
                obat_lain_suplemen=["Warfarin"],
                kondisi_penyerta="Tukak lambung",
            ),
            patient_facts={"red_flags": "Tinja hitam"},
        )
        safe = _sanitize_persona_for_mode(ctx, "praktikum")
        self.assertEqual(safe.patient_facts, {})
        self.assertEqual(safe.patient.riwayat_alergi, "Tidak diketahui")
        self.assertEqual(safe.patient.obat_lain_suplemen, [])
        self.assertEqual(safe.patient.kondisi_penyerta, "Tidak diketahui")

    def test_process_turn_rejects_finished_session(self):
        class FakeTurnRepo:
            async def get_session_by_id(self, session_id: str):
                return {
                    "id": session_id,
                    "id_skenario": "sken-1",
                    "mode": "praktikum",
                    "status_evaluasi": "selesai_otomatis",
                }

        svc = SimulationTurnService(repo=FakeTurnRepo())  # type: ignore[arg-type]
        with self.assertRaises(PermissionError):
            _run_coro(
                svc.process_turn(
                    SimulationTurnRequest(
                        session_id="ses-done",
                        skenario_id="sken-1",
                        mode="praktikum",
                        student_message="Halo",
                        waktu_mulai_detik=10,
                    )
                )
            )

    def test_vocal_zero_silence_ratio_preserved(self):
        row = {
            "kode_giliran": "MHS-01",
            "teks": "Halo Pak Andi",
            "status_asr_valid": True,
            "fitur_vokal": {
                "audio_valid": True,
                "active_speech_sec": 3.5,
                "rasio_jeda_persen": 0.0,
                "kekuatan_db": 0.0,
            },
        }
        parsed = _row_to_observer_turn(row, 1)
        self.assertEqual(parsed["rasio_jeda_persen"], 0.0)
        self.assertEqual(parsed["kekuatan_db"], 0.0)

    def test_mandiri_and_praktikum_custom_duration_config(self):
        # Mandiri: batas waktu dimatikan -> tidak kena penalti overtime
        active_off, lim_off, pen_off = _resolve_simulasi_time_config(
            {"mode": "mandiri", "konfigurasi_waktu": {"batas_waktu_aktif": False}},
            None,
        )
        self.assertFalse(active_off)
        self.assertEqual(pen_off, 0.0)
        m, t, p, over, _ = _apply_simulation_overtime_penalty(
            88.0, 88, 1200, overtime_penalty_points=pen_off, time_limit_sec=lim_off, batas_waktu_aktif=active_off
        )
        self.assertEqual((m, t, p, over), (88.0, 88, 0.0, False))

        # Mandiri: 15 menit aktif + penalti 2 poin
        active_m, lim_m, pen_m = _resolve_simulasi_time_config(
            {
                "mode": "mandiri",
                "konfigurasi_waktu": {
                    "batas_waktu_aktif": True,
                    "maks_durasi_simulasi_menit": 15,
                    "penalti_aktif": True,
                    "penalti_overtime_simulasi": 2,
                },
            },
            None,
        )
        self.assertEqual((active_m, lim_m, pen_m), (True, 900, 2.0))

        # Praktikum: custom durasi 12 menit simulasi & 5 menit dokumentasi dari dosen
        active_p, lim_p, pen_p = _resolve_simulasi_time_config(
            {"mode": "praktikum"},
            {},
            {"maks_durasi_simulasi_menit": 12, "penalti_overtime_simulasi": 4},
        )
        self.assertEqual((active_p, lim_p, pen_p), (True, 720, 4.0))

        doc_active, doc_lim, doc_pen = _resolve_doc_time_config(
            {"mode": "praktikum"},
            {},
            {"maks_durasi_dokumentasi_menit": 5, "penalti_overtime_dokumentasi": 4},
        )
        self.assertEqual((doc_active, doc_lim, doc_pen), (True, 300, 4.0))

        doc_active_m, doc_lim_m, doc_pen_m = _resolve_doc_time_config(
            {"mode": "mandiri", "konfigurasi_waktu": {"batas_waktu_aktif": False}},
            {},
            None,
        )
        self.assertFalse(doc_active_m)
        self.assertEqual(doc_pen_m, 0.0)

    def test_kamus_semicolon_split_xlsx_numeric_and_multi_trigger_mapper(self):
        kamus_entries = _extract_kamus_entries(
            [{"istilah": "Hematom", "padanan": "memar; kebiruan, lebam"}]
        )
        by_term = {e["istilah"].lower(): e["padanan"] for e in kamus_entries}
        self.assertEqual(by_term["hematom"], ["memar", "kebiruan", "lebam"])

        # XLSX scientific notation NPM
        self.assertEqual(_format_xlsx_numeric_cell("2.60110220001E+11"), "260110220001")
        self.assertEqual(_format_xlsx_numeric_cell("260110220001.0"), "260110220001")

        # Multi-trigger comma/semicolon & case-insensitive lookup in evaluation_mapper
        traces = build_initial_trigger_traces(
            {
                "informasi_kunci": [
                    {"kode": "IK-01", "hal": "Alergi penisilin"},
                    {"kode": "IK-02", "hal": "Hamil trimester 1"},
                ]
            }
        )
        updated = update_trigger_traces_from_transcript(
            traces,
            [
                {
                    "urutan_global": 1,
                    "pembicara": "pasien",
                    "kode_giliran": "PSN-01",
                    "pemicu_terkait": "ik-01; IK-02",
                    "teks": "Saya alergi penisilin dan sedang hamil.",
                },
                {
                    "urutan_global": 2,
                    "pembicara": "mahasiswa",
                    "kode_giliran": "MHS-01",
                    "teks": "Baik Bu, terima kasih infonya, kita hindari golongan penisilin ya.",
                    "status_asr_valid": True,
                },
            ],
        )
        by_code = {t.kode: t for t in updated}
        self.assertTrue(by_code["IK-01"].sudah_dimunculkan)
        self.assertTrue(by_code["IK-02"].sudah_dimunculkan)
        self.assertEqual(by_code["IK-01"].status_pemicu, "tergali_dan_direspons")
        self.assertEqual(by_code["IK-02"].status_pemicu, "tergali_dan_direspons")
        self.assertIn("MHS-01", by_code["IK-01"].kode_giliran_mahasiswa)
        self.assertIn("MHS-01", by_code["IK-02"].kode_giliran_mahasiswa)

    def test_tts_is_male_gender_does_not_match_female(self):
        self.assertFalse(_is_male_gender("Female"))
        self.assertFalse(_is_male_gender("female"))
        self.assertFalse(_is_male_gender("Perempuan"))
        self.assertFalse(_is_male_gender("Wanita"))
        self.assertFalse(_is_male_gender("P"))
        self.assertTrue(_is_male_gender("Male"))
        self.assertTrue(_is_male_gender("Laki-laki"))
        self.assertTrue(_is_male_gender("Pria"))
        self.assertTrue(_is_male_gender("L"))

    def test_vocal_zero_active_speech_preserved(self):
        row = {
            "kode_giliran": "MHS-01",
            "teks": "",
            "status_asr_valid": True,
            "durasi_audio_detik": 4.2,
            "fitur_vokal": {
                "audio_valid": True,
                "active_speech_sec": 0.0,
                "duration_sec": 0.0,
                "rasio_jeda_persen": 0.0,
            },
        }
        parsed = _row_to_observer_turn(row, 1)
        self.assertEqual(parsed["active_speech_sec"], 0.0)
        self.assertEqual(parsed["durasi_audio_detik"], 0.0)

    def test_start_session_resumes_active_practicum_after_deadline_but_blocks_new(self):
        raw_scenario = {
            "id": "sken-1",
            "kode_skenario": "SW-01",
            "versi": "1.0",
            "jenis": "swamedikasi",
            "judul": "Swamedikasi",
            "kalimat_pembuka": "Halo Apoteker.",
            "profil_pasien": {
                "nama_pasien": "Ibu Sari",
                "kategori_usia": "Dewasa",
                "jenis_kelamin": "Perempuan",
            },
        }

        class FakeResumeRepo:
            def __init__(self, has_active: bool):
                self.has_active = has_active

            async def check_student_class_active_for_practicum(self, id_mahasiswa: str):
                return (True, None)

            async def get_scenario_for_simulation(self, skenario_id: str, mode: str):
                return raw_scenario

            async def get_active_session(self, id_mahasiswa: str, id_skenario: str, mode: str):
                if not self.has_active:
                    return None
                return {
                    "id": "ses-active-1",
                    "kode_sesi": "SES-001",
                    "durasi_aktif_detik": 180,
                    "status_evaluasi": "berjalan",
                }

            async def get_session_transcript(self, session_id: str):
                return [
                    {
                        "id": "t1",
                        "urutan_global": 1,
                        "kode_giliran": "PSN-01",
                        "pembicara": "pasien",
                        "teks": "Halo Apoteker.",
                        "waktu_mulai_detik": 0,
                    }
                ]

            async def has_completed_practicum_attempt(self, id_mahasiswa: str, id_skenario: str):
                return False

            async def check_practicum_deadline_allowed(self, id_mahasiswa: str, id_skenario: str):
                return (False, "Batas waktu pengerjaan praktikum ini telah berakhir.")

        req = StartSimulationRequest(
            skenario_id="sken-1",
            mode="praktikum",
            id_mahasiswa="mhs-1",
            student_name="Budi",
        )

        # Sesi aktif yang sudah dimulai sebelum deadline tetap dapat dilanjutkan
        svc_resume = SimulationTurnService(repo=FakeResumeRepo(has_active=True))  # type: ignore[arg-type]
        resumed = _run_coro(svc_resume.start_session(req))
        self.assertTrue(resumed.is_resumed)
        self.assertEqual(resumed.session_id, "ses-active-1")

        # Sesi BARU setelah deadline tetap diblokir
        svc_new = SimulationTurnService(repo=FakeResumeRepo(has_active=False))  # type: ignore[arg-type]
        with self.assertRaises(PermissionError):
            _run_coro(svc_new.start_session(req))

    def test_doc_engine_preserves_confirmed_dosen_review_without_override(self):
        fake_ai_result = {
            "skor_konsistensi_transkrip": 80,
            "detail_akurasi_klinis": [],
            "detail_konsistensi_fabrikasi": [],
            "umpan_balik_dokumentasi": {"yang_sudah_baik": ["Lengkap"]},
        }
        doc = {
            "id": "doc-2",
            "nama_pasien": "Pak Andi",
            "usia_pasien": "Dewasa",
            "jenis_kelamin": "Laki-laki",
            "nama_dokter": "",
            "keluhan_diagnosa": "Diare cair sejak pagi",
            "riwayat_alergi": "Tidak ada alergi obat",
            "obat_lain_penyerta": "Tidak ada",
            "nama_obat_dosis": "Oralit 1 sachet setiap BAB",
            "instruksi_khusus": "Larutkan dalam 200 ml air matang, buang setelah 24 jam",
            "edukasi_tindak_lanjut": "Perbanyak minum dan segera ke dokter bila ada darah",
            "durasi_pengisian_detik": 120,
            "waktu_habis": False,
        }
        existing_eval = {
            "is_overridden": False,
            "status_penilaian": "selesai_ditinjau",
            "nilai_resmi_dokumentasi": 88,
            "komentar_dosen_dokumentasi": "Sudah sesuai.",
            "id_dosen_peninjau": "dosen-1",
            "waktu_ditinjau": "2026-12-11T10:00:00Z",
            "log_audit_sistem": ["[TINJAUAN DOSEN] Dikonfirmasi."],
        }
        with patch(
            "app.services.evaluation.dokumentasi_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(fake_ai_result, "gemini-mock")),
        ):
            res = _run_coro(
                evaluate_documentation_hybrid(
                    session={"id": "ses-2", "mode": "praktikum"},
                    scenario={"kode_skenario": "SW-01", "judul": "Diare", "jenis": "swamedikasi"},
                    transcript_rows=[{"pembicara": "mahasiswa", "kode_giliran": "MHS-01", "teks": "Halo Pak"}],
                    documentation=doc,
                    existing_eval=existing_eval,
                )
            )
        self.assertEqual(res["status_penilaian"], "selesai_ditinjau")
        self.assertFalse(res["is_overridden"])
        self.assertEqual(res["nilai_resmi_dokumentasi"], 88)
        self.assertEqual(res["komentar_dosen_dokumentasi"], "Sudah sesuai.")

    def test_assert_session_owner_or_admin_blocks_dosen_mutation(self):
        mhs = AuthenticatedUser(
            auth_user_id="auth-m1",
            user_id="mhs-1",
            peran="mahasiswa",
            nama_lengkap="Budi",
            email="budi@mail.unpad.ac.id",
        )
        dosen = AuthenticatedUser(
            auth_user_id="auth-d1",
            user_id="dosen-1",
            peran="dosen",
            nama_lengkap="Dr. Ani",
            email="ani@mail.unpad.ac.id",
        )
        admin = AuthenticatedUser(
            auth_user_id="auth-a1",
            user_id="admin-1",
            peran="admin",
            nama_lengkap="Admin",
            email="admin@mail.unpad.ac.id",
        )
        sess = {"id": "ses-1", "id_mahasiswa": "mhs-1"}
        assert_session_owner_or_admin(sess, mhs)
        assert_session_owner_or_admin(sess, admin)
        with self.assertRaises(HTTPException) as ctx:
            assert_session_owner_or_admin(sess, dosen)
        self.assertEqual(ctx.exception.status_code, 403)

    def test_resolve_weights_handles_decimal_without_bobot_konten(self):
        w_kom, w_kon = _resolve_weights({"bobot_komunikasi": 0.2, "bobot_konten": None})
        self.assertEqual((w_kom, w_kon), (0.2, 0.8))
        w_kom2, w_kon2 = _resolve_weights({"bobot_komunikasi": 30, "bobot_konten": None})
        self.assertEqual((w_kom2, w_kon2), (0.3, 0.7))

    def test_authoritative_doc_timing_enforces_server_floor_in_praktikum(self):
        now = datetime(2026, 12, 11, 12, 5, 0, tzinfo=timezone.utc)
        # Selesai 220 detik lalu, tetapi klien mencoba kirim 10 detik
        sess_over = {
            "mode": "praktikum",
            "waktu_selesai": "2026-12-11T12:01:20+00:00",
        }
        dur, expired = _compute_authoritative_doc_timing(
            session=sess_over,
            client_durasi_sec=10,
            doc_limit_active=True,
            doc_limit_sec=180,
            now=now,
        )
        self.assertEqual(dur, 215)  # 220 - 5s transisi
        self.assertTrue(expired)

        # Selesai 60 detik lalu -> belum habis waktu
        sess_ok = {
            "mode": "praktikum",
            "waktu_selesai": "2026-12-11T12:04:00+00:00",
        }
        dur2, expired2 = _compute_authoritative_doc_timing(
            session=sess_ok,
            client_durasi_sec=50,
            doc_limit_active=True,
            doc_limit_sec=180,
            now=now,
        )
        self.assertEqual(dur2, 55)
        self.assertFalse(expired2)

        # Mandiri tanpa batas waktu -> waktu_habis selalu False
        dur3, expired3 = _compute_authoritative_doc_timing(
            session={"mode": "mandiri", "waktu_selesai": "2026-12-11T12:00:00+00:00"},
            client_durasi_sec=240,
            doc_limit_active=False,
            doc_limit_sec=180,
            now=now,
        )
        self.assertEqual(dur3, 240)
        self.assertFalse(expired3)

    def test_authoritative_sim_duration_enforces_server_floor_in_praktikum(self):
        from app.services.simulation.finish_service import _compute_authoritative_sim_duration

        now = datetime(2026, 12, 11, 12, 15, 0, tzinfo=timezone.utc)
        # Praktikum dimulai 12 menit lalu (720s), klien kirim 180s -> server pakai 720s
        dur_p = _compute_authoritative_sim_duration(
            {"mode": "praktikum", "waktu_mulai": "2026-12-11T12:03:00+00:00"},
            180,
            now=now,
        )
        self.assertEqual(dur_p, 720)

        # Mandiri tetap pakai durasi aktif dari klien (tidak memaksa wall-clock saat pindah tab)
        dur_m = _compute_authoritative_sim_duration(
            {"mode": "mandiri", "waktu_mulai": "2026-12-11T12:03:00+00:00"},
            180,
            now=now,
        )
        self.assertEqual(dur_m, 180)

    def test_doc_eval_staleness_detection(self):
        from app.api.routes.evaluation import _is_doc_eval_stale

        doc = {"id": "doc-1", "updated_at": "2026-12-11T12:10:00+00:00"}
        older_eval = {
            "id_dokumentasi": "doc-1",
            "status_penilaian": "otomatis",
            "is_overridden": False,
            "updated_at": "2026-12-11T12:05:00+00:00",
        }
        newer_eval = {
            "id_dokumentasi": "doc-1",
            "status_penilaian": "otomatis",
            "is_overridden": False,
            "updated_at": "2026-12-11T12:12:00+00:00",
        }
        reviewed_eval = {
            "id_dokumentasi": "doc-1",
            "status_penilaian": "selesai_ditinjau",
            "is_overridden": True,
            "updated_at": "2026-12-11T12:05:00+00:00",
        }
        self.assertTrue(_is_doc_eval_stale(doc, older_eval))
        self.assertFalse(_is_doc_eval_stale(doc, newer_eval))
        self.assertFalse(_is_doc_eval_stale(doc, reviewed_eval))

    def test_dokumentasi_llm_fallback_marks_review_in_praktikum(self):
        from app.services.evaluation.dokumentasi_engine import evaluate_documentation_hybrid

        class _FailingJudge:
            async def generate_json(self, prompt, fitur=""):
                raise RuntimeError("Simulated Gemini outage")

        doc = {
            "id": "doc-1",
            "nama_pasien": "Ibu Sari",
            "usia_pasien": "42 tahun",
            "jenis_kelamin": "Perempuan",
            "keluhan_diagnosa": "Diare akut 2 hari",
            "riwayat_alergi": "Tidak ada alergi",
            "obat_lain_penyerta": "Tidak ada obat lain",
            "nama_obat_dosis": "Oralit 1 sachet tiap BAB cair",
            "instruksi_khusus": "Larutkan dalam 200 mL air matang, buang setelah 24 jam",
            "edukasi_tindak_lanjut": "Periksa ke dokter bila tidak membaik dalam 2 hari atau muncul demam tinggi",
            "durasi_pengisian_detik": 90,
            "waktu_habis": False,
        }
        with patch(
            "app.services.evaluation.dokumentasi_engine.GeminiEvaluationJudge",
            new=_FailingJudge,
        ):
            res = _run_coro(
                evaluate_documentation_hybrid(
                    session={"id": "ses-1", "mode": "praktikum"},
                    scenario={"judul": "Diare Akut", "jenis": "swamedikasi"},
                    transcript_rows=[],
                    documentation=doc,
                )
            )
        self.assertEqual(res["status_penilaian"], "perlu_ditinjau_dosen")
        self.assertTrue(res["metadata_evaluasi"]["fallback_used"])

    def test_pact_tool_e_zero_jargon_not_flagged_limited_data(self):
        from app.services.evaluation.pact_rubric import evaluate_pact_deterministic

        rows = [
            {"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "waktu_mulai_detik": 5, "teks": "Selamat pagi Pak, keluhannya sejak kapan ya?"},
            {"kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "waktu_mulai_detik": 20, "teks": "Sebelumnya obat apa saja yang sudah dicoba di rumah?"},
            {"kode_giliran": "MHS-03", "nomor_giliran_pembicara": 3, "waktu_mulai_detik": 40, "teks": "Apakah Bapak punya alergi obat tertentu?"},
            {"kode_giliran": "MHS-04", "nomor_giliran_pembicara": 4, "waktu_mulai_detik": 60, "teks": "Selanjutnya, minum obat ini sesudah makan ya Pak."},
            {"kode_giliran": "MHS-05", "nomor_giliran_pembicara": 5, "waktu_mulai_detik": 80, "teks": "Terakhir, kalau keluhannya tidak membaik dalam dua hari silakan periksa ke dokter."},
        ]
        res = evaluate_pact_deterministic(
            ai_pact_klasifikasi={"tool_e": {"pertanyaan_bertumpuk": [], "pertanyaan_menggiring": []}},
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
            short_session=False,
            case_category="swamedikasi",
            force_full_evaluation=True,
        )
        tool_e_notes = str(res["detail_pact"]["tools"]["E"].get("catatan") or "")
        self.assertNotIn("berdasar data terbatas", tool_e_notes)
        self.assertIn("tidak ada istilah medis", tool_e_notes)

    def test_validate_user_email_enforces_mail_unpad_for_student_and_dosen(self):
        from app.repositories.admin_repo import _validate_user_email

        # Mahasiswa & dosen wajib @mail.unpad.ac.id
        self.assertEqual(
            _validate_user_email("Budi@Mail.Unpad.Ac.Id", "mahasiswa"),
            "budi@mail.unpad.ac.id",
        )
        self.assertEqual(
            _validate_user_email("dosen1@mail.unpad.ac.id", "dosen"),
            "dosen1@mail.unpad.ac.id",
        )
        # Domain @unpad.ac.id tanpa 'mail.' dan domain publik ditolak untuk mahasiswa & dosen
        for bad in ("dosen@unpad.ac.id", "mhs@unpad.ac.id", "user@gmail.com"):
            with self.assertRaises(ValueError):
                _validate_user_email(bad, "mahasiswa")
            with self.assertRaises(ValueError):
                _validate_user_email(bad, "dosen")
        # Admin boleh domain email valid apa saja
        self.assertEqual(_validate_user_email("admin@gmail.com", "admin"), "admin@gmail.com")
        self.assertEqual(
            _validate_user_email("admin@mail.unpad.ac.id", "admin"),
            "admin@mail.unpad.ac.id",
        )

    def test_trigger_fallback_ignores_student_turns(self):
        from app.services.simulation.evaluation_mapper import (
            build_initial_trigger_traces,
            update_trigger_traces_from_transcript,
        )

        traces = build_initial_trigger_traces(
            {
                "isyarat_emosi": [
                    {
                        "kode": "CUE-01",
                        "kalimat": "Saya takut lambung saya makin perih kalau minum obat nyeri terus",
                        "jenis": "Jelas",
                    }
                ],
                "informasi_kunci": [],
                "probe_bingung": [],
            }
        )
        # Hanya mahasiswa yang menyebut kata kunci; pasien tidak pernah mengucapkan cue
        transcript_only_student = [
            {
                "urutan_global": 1,
                "pembicara": "pasien",
                "kode_giliran": "PSN-01",
                "nomor_giliran_pembicara": 1,
                "teks": "Halo Mbak, saya mau beli obat pegal linu.",
                "pemicu_terkait": None,
            },
            {
                "urutan_global": 2,
                "pembicara": "mahasiswa",
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "teks": "Bapak tidak usah takut lambung makin perih saat minum obat nyeri ya.",
                "status_asr_valid": True,
            },
        ]
        res_no_cue = update_trigger_traces_from_transcript(traces, transcript_only_student)
        self.assertFalse(res_no_cue[0].sudah_dimunculkan)

        # Jika pasien yang mengucapkannya, fallback harus menangkap giliran pasien + respons mahasiswa sesudahnya
        transcript_patient_cue = [
            *transcript_only_student,
            {
                "urutan_global": 3,
                "pembicara": "pasien",
                "kode_giliran": "PSN-02",
                "nomor_giliran_pembicara": 2,
                "teks": "Sebenarnya saya takut lambung makin perih kalau minum obat nyeri terus.",
                "pemicu_terkait": None,
            },
            {
                "urutan_global": 4,
                "pembicara": "mahasiswa",
                "kode_giliran": "MHS-02",
                "nomor_giliran_pembicara": 2,
                "teks": "Saya paham kekhawatiran Bapak mengenai lambung yang perih.",
                "status_asr_valid": True,
            },
        ]
        res_with_cue = update_trigger_traces_from_transcript(traces, transcript_patient_cue)
        self.assertTrue(res_with_cue[0].sudah_dimunculkan)
        self.assertEqual(res_with_cue[0].kode_giliran_pasien, "PSN-02")
        self.assertEqual(res_with_cue[0].kode_giliran_mahasiswa, ["MHS-02"])

    def test_vocal_observer_handles_duplicate_turn_codes_by_index(self):
        from app.services.vocal.vocal_observer import susun_pengamatan_vokal_sesi

        turns = [
            {
                "kode_giliran": "MHS-01",
                "rentang_waktu": "00:05–00:10",
                "kutipan": "Selamat pagi Bapak ada yang bisa saya bantu hari ini",
                "audio_valid": True,
                "active_speech_sec": 3.0,
                "mean_pitch_hz": 120.0,
                "mean_energy": 0.04,
            },
            {
                "kode_giliran": "MHS-01",
                "rentang_waktu": "00:20–00:26",
                "kutipan": "Baik Bapak untuk obat ini diminum dua kali sehari sesudah makan",
                "audio_valid": True,
                "active_speech_sec": 6.0,
                "mean_pitch_hz": 180.0,
                "mean_energy": 0.08,
            },
        ]
        res = susun_pengamatan_vokal_sesi(turns)
        self.assertTrue(res["layak_tampil_vokal"])
        self.assertEqual(len(res["giliran"]), 2)
        self.assertNotEqual(res["giliran"][0]["rasio_nada"], res["giliran"][1]["rasio_nada"])

    def test_extract_required_triggers_skips_optional_probes(self):
        from app.services.simulation.finish_service import _extract_required_triggers

        scenario = {
            "konfigurasi_pemicu": {
                "informasi_kunci": [
                    {"kode": "IK-01", "hal": "Pasien rutin minum warfarin"},
                ],
                "isyarat_emosi": [],
                "probe_bingung": [
                    {"kode": "PRB-01", "kalimat": "Kalau dosisnya lupa bagaimana?", "sifat": "Wajib"},
                    {"kode": "PRB-02", "kalimat": "Boleh minum teh manis?", "sifat": "Opsional"},
                ],
            }
        }
        items = _extract_required_triggers(scenario)
        keys = [it["key"] for it in items]
        self.assertIn("IK-01", keys)
        self.assertIn("PRB-01", keys)
        self.assertNotIn("PRB-02", keys)

    def test_tts_resolve_voice_id_respects_gender_before_default_override(self):
        from app.services.simulation.tts_service import ElevenLabsTTSService

        svc = ElevenLabsTTSService(api_key="", enabled=False)
        with patch("app.services.simulation.tts_service.settings") as mock_settings:
            mock_settings.ELEVENLABS_VOICE_ID = "generic-default-voice"
            mock_settings.ELEVENLABS_MALE_VOICE_ID = "male-voice-id"
            mock_settings.ELEVENLABS_FEMALE_VOICE_ID = "female-voice-id"

            self.assertEqual(svc.resolve_voice_id(jenis_kelamin="Laki-laki"), "male-voice-id")
            self.assertEqual(svc.resolve_voice_id(jenis_kelamin="Perempuan"), "female-voice-id")
            self.assertEqual(svc.resolve_voice_id(jenis_kelamin=""), "generic-default-voice")
            self.assertEqual(svc.resolve_voice_id(voice_id="explicit-id", jenis_kelamin="Laki-laki"), "explicit-id")

    def test_safe_scenario_summary_includes_fokus_kie(self):
        from app.api.routes.evaluation import _build_safe_scenario_summary

        summary = _build_safe_scenario_summary(
            {
                "id": "sken-1",
                "kode_skenario": "SW-01",
                "versi": "1.0",
                "judul": "Nyeri Lutut",
                "jenis": "swamedikasi",
                "fokus_kie": "Poin satu\nPoin dua",
                "memuat_ddi": True,
                "kunci_konten": {"K-01": {"rahasia": True}},
            }
        )
        self.assertEqual(summary["fokus_kie"], "Poin satu\nPoin dua")
        self.assertNotIn("kunci_konten", summary)

        hidden = _build_safe_scenario_summary(
            {"id": "sken-1", "fokus_kie": "Poin rahasia"},
            hide_fokus_kie=True,
        )
        self.assertIsNone(hidden["fokus_kie"])

    def test_student_cannot_force_reeval_praktikum_but_can_mandiri(self):
        from fastapi import HTTPException
        from app.api.routes.evaluation import _assert_can_force_reeval
        from app.core.auth import AuthenticatedUser

        student = AuthenticatedUser(
            user_id="mhs-1",
            auth_user_id="auth-1",
            peran="mahasiswa",
            nama_lengkap="Budi",
            email="m@mail.unpad.ac.id",
        )
        dosen = AuthenticatedUser(
            user_id="dsn-1",
            auth_user_id="auth-2",
            peran="dosen",
            nama_lengkap="Dr. Ani",
            email="d@mail.unpad.ac.id",
        )

        with self.assertRaises(HTTPException) as ctx:
            _assert_can_force_reeval({"status_rapor": "otomatis"}, student, "status_rapor", session_mode="praktikum")
        self.assertEqual(ctx.exception.status_code, 403)

        # Mandiri belum ditinjau -> boleh oleh mahasiswa
        _assert_can_force_reeval({"status_rapor": "otomatis"}, student, "status_rapor", session_mode="mandiri")
        # Praktikum -> tetap boleh oleh dosen
        _assert_can_force_reeval({"status_rapor": "otomatis"}, dosen, "status_rapor", session_mode="praktikum")

    def test_mandiri_under_3_pact_tools_sets_tidak_cukup_data(self):
        from app.services.evaluation.clinical_rubric import evaluate_escalation_and_status

        res = evaluate_escalation_and_status(
            mode="mandiri",
            skor_komunikasi_mentah=None,
            skor_komunikasi_tampil=None,
            skor_konten_mentah=80.0,
            skor_konten_tampil=80,
            nilai_gabungan_mentah=None,
            nilai_gabungan_tampil=None,
        )
        self.assertEqual(res["status_rapor"], "tidak_cukup_data")
        self.assertIsNone(res["nilai_resmi_akhir"])

    def test_kk_quote_verification_rejects_hallucinated_quote_and_parses_string_turns(self):
        from app.services.evaluation.clinical_rubric import evaluate_clinical_and_critical_errors

        butir = {
            "K-01": {"id": "K-01", "kategori": "Prosedur", "nama_butir": "Tanya keluhan", "bobot": 2.0},
        }
        kk_rules = {
            "KK-01": {
                "id": "KK-01",
                "judul": "Menyarankan obat berbahaya",
                "kategori": "Prosedur",
                "penalti": 25.0,
                "bisa_dikoreksi": True,
                "koreksi_maks_giliran": 2,
                "butir_terkait": [],
            }
        }
        rows = [
            {"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "pembicara": "mahasiswa", "teks": "Selamat pagi Pak, apa keluhannya?", "waktu_mulai_detik": 5, "status_asr_valid": True},
            {"kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "pembicara": "mahasiswa", "teks": "Minum ibuprofen dulu ya Pak.", "waktu_mulai_detik": 15, "status_asr_valid": True},
            {"kode_giliran": "MHS-03", "nomor_giliran_pembicara": 3, "pembicara": "mahasiswa", "teks": "Maaf saya ralat, jangan minum ibuprofen.", "waktu_mulai_detik": 25, "status_asr_valid": True},
        ]
        # 1) Halusinasi kutipan di Mandiri -> ditolak (tidak kena penalti & tidak muncul temuan)
        res_hallu = evaluate_clinical_and_critical_errors(
            butir_aktif=butir,
            kesalahan_kritis_rules=kk_rules,
            raw_butir={"K-01": {"berlaku": True, "skor": 1, "kutipan": "apa keluhannya"}},
            raw_kk={"KK-01": {"terjadi": True, "kutipan": "kalimat fiktif yang tidak pernah diucapkan"}},
            valid_student_rows=rows,
            mode="mandiri",
        )
        self.assertEqual(res_hallu["detail_kesalahan_kritis"]["jumlah_temuan"], 0)
        self.assertEqual(res_hallu["skor_konten_tampil"], 100)

        # 2) Nomor giliran berupa string ("2", "3") -> koreksi mandiri tetap terdeteksi sah
        res_str = evaluate_clinical_and_critical_errors(
            butir_aktif=butir,
            kesalahan_kritis_rules=kk_rules,
            raw_butir={"K-01": {"berlaku": True, "skor": 1, "kutipan": "apa keluhannya"}},
            raw_kk={
                "KK-01": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": "2",
                    "dikoreksi": True,
                    "nomor_giliran_koreksi": "3",
                    "kutipan": "Minum ibuprofen dulu ya Pak",
                }
            },
            valid_student_rows=rows,
            mode="mandiri",
        )
        self.assertEqual(res_str["detail_kesalahan_kritis"]["jumlah_penalti_aktif"], 0)
        self.assertTrue(res_str["detail_kesalahan_kritis"]["items"][0]["dikoreksi"])
        # Mode mandiri tidak menggunakan kalimat "perlu diperiksa dosen"
        self.assertFalse(any("diperiksa dosen" in p.lower() for p in res_str["peringatan_belajar"]))

    def test_doc_timing_starts_from_dokumentasi_dibuka_at(self):
        from app.api.routes.simulation import _compute_authoritative_doc_timing

        now = datetime(2026, 12, 11, 12, 10, 0, tzinfo=timezone.utc)
        # Sesi selesai 8 menit lalu, tapi formulir dokumentasi baru dibuka 2 menit lalu -> belum lewat 3 menit!
        sess = {
            "mode": "praktikum",
            "waktu_selesai": "2026-12-11T12:02:00+00:00",
            "konfigurasi_waktu": {"dokumentasi_dibuka_at": "2026-12-11T12:08:00+00:00"},
        }
        dur, expired = _compute_authoritative_doc_timing(
            session=sess,
            client_durasi_sec=110,
            doc_limit_active=True,
            doc_limit_sec=180,
            now=now,
        )
        self.assertEqual(dur, 115)  # 120 - 5s grace
        self.assertFalse(expired)

    def test_detail_pemicu_excludes_optional_probes(self):
        from app.services.evaluation.scoring_engine import _build_detail_pemicu

        scenario = {
            "konfigurasi_pemicu": {
                "informasi_kunci": [{"kode": "IK-01", "hal": "Warfarin"}],
                "isyarat_emosi": [],
                "probe_bingung": [
                    {"kode": "PRB-01", "kalimat": "Lupa dosis?", "sifat": "Opsional"},
                ],
            }
        }
        transcript = [
            {
                "urutan_global": 1,
                "pembicara": "pasien",
                "teks": "Saya minum warfarin.",
                "pemicu_terkait": "IK-01",
                "nomor_giliran_pembicara": 1,
                "kode_giliran": "PSN-01",
            },
            {
                "urutan_global": 2,
                "pembicara": "mahasiswa",
                "teks": "Baik Pak, saya catat ya warfarin tidak boleh dengan ibuprofen.",
                "nomor_giliran_pembicara": 1,
                "kode_giliran": "MHS-01",
            },
        ]
        detail = _build_detail_pemicu(scenario, transcript, [transcript[1]["teks"]])
        self.assertEqual(detail["ringkasan"]["total_pemicu"], 1)
        self.assertTrue(detail["ringkasan"]["semua_pemicu_tergali"])

    def test_doc_anti_false_fabrikasi_dismisses_supported_claim(self):
        from app.services.evaluation.dokumentasi_engine import _normalize_consistency_findings

        transcript = [
            {"pembicara": "mahasiswa", "teks": "Parasetamol diminum tiga kali sehari 500 mg sesudah makan bila nyeri."},
        ]
        logs: list[str] = []
        findings, penalti, needs_review = _normalize_consistency_findings(
            [
                {
                    "jenis": "fabrikasi",
                    "field_terkait": "nama_obat_dosis",
                    "klaim_di_form": "Parasetamol tiga kali sehari 500 mg sesudah makan",
                    "penalti": 15,
                    "alasan": "Tidak disebut",
                }
            ],
            {"MHS-01"},
            [],
            transcript_rows=transcript,
            log_audit=logs,
        )
        self.assertEqual(len(findings), 0)
        self.assertEqual(penalti, 0.0)
        self.assertFalse(needs_review)
        self.assertTrue(any("ANTI-FALSE-FABRIKASI" in l for l in logs))


if __name__ == "__main__":
    unittest.main()
