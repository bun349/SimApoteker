"""White Box Integration Tests untuk Seluruh Router FastAPI & Otorisasi Role (RBAC) menggunakan TestClient."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import pytest

from app.services.simulation.emotion_service import EmotionSegment
from app.services.simulation.stt_service import STTResult
from app.services.simulation.tts_service import TTSAlignmentData, TTSResult
from tests.conftest import (
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    KELAS_ARSIP_3,
    SKENARIO_WARFARIN_ID,
    TOKEN_ADMIN,
    TOKEN_ADMIN_NONAKTIF,
    TOKEN_DOSEN,
    TOKEN_DOSEN_LAIN,
    TOKEN_DOSEN_NONAKTIF,
    TOKEN_INVALID,
    TOKEN_MAHASISWA,
    TOKEN_MAHASISWA_LAIN,
    TOKEN_MAHASISWA_NONAKTIF,
    TOKEN_NO_PROFILE,
    USER_DOSEN_1,
    USER_DOSEN_2,
    USER_MHS_1,
    USER_MHS_2,
    auth_header,
)


def _seed_finished_session_with_transcript(
    fake_supabase: FakeSupabaseClient,
    *,
    session_id: str = "ses-int-1",
    student_id: str = USER_MHS_1,
    mode: str = "praktikum",
    status_evaluasi: str = "selesai_otomatis",
    transcript_rows: list[dict] | None = None,
) -> str:
    now_iso = datetime.now(timezone.utc).isoformat()
    fake_supabase.table("sesi_simulasi").insert(
        {
            "id": session_id,
            "kode_sesi": f"SES-{session_id}",
            "id_skenario": SKENARIO_WARFARIN_ID,
            "id_mahasiswa": student_id,
            "mode": mode,
            "status_evaluasi": status_evaluasi,
            "durasi_aktif_detik": 240,
            "jumlah_giliran_mahasiswa": 5,
            "jumlah_giliran_valid": 5,
            "waktu_mulai": now_iso,
            "waktu_selesai": now_iso if status_evaluasi != "berjalan" else None,
        }
    ).execute()
    rows = transcript_rows or [
        {
            "id_sesi": session_id,
            "urutan_global": i,
            "kode_giliran": f"MHS-{i:02d}",
            "nomor_giliran_pembicara": i,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": i * 15,
            "teks": f"Selamat pagi Pak Budi, giliran {i}: parasetamol 500 mg 3 kali sehari, waspadai perdarahan warfarin.",
            "status_asr_valid": True,
        }
        for i in range(1, 6)
    ]
    for r in rows:
        fake_supabase.table("transkrip_dialog").insert({"id_sesi": session_id, **r}).execute()
    return session_id


def _fake_eval_payload() -> dict:
    return {
        "hasil_butir": {
            "K-01": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-01", "kutipan": "Selamat pagi Pak Budi"},
            "K-02": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-02", "kutipan": "parasetamol 500 mg"},
            "K-03": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-03", "kutipan": "waspadai perdarahan warfarin"},
            "K-04": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-04", "kutipan": "waspadai perdarahan warfarin"},
            "K-05": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-05", "kutipan": "parasetamol 500 mg"},
            "K-06": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-01", "kutipan": "3 kali sehari"},
            "K-07": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-02", "kutipan": "waspadai perdarahan"},
            "K-08": {"berlaku": True, "skor": 1, "kode_giliran": "MHS-03", "kutipan": "Selamat pagi Pak Budi"},
        },
        "kesalahan_kritis": {},
        "pact_klasifikasi": {
            "tool_a": {
                "A-1": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "Selamat pagi Pak Budi"},
                "kontraproduktif": {"terjadi": False},
            },
            "tool_d": {
                "ada_rekomendasi_obat": True,
                "kode_giliran_rekomendasi_pertama": "MHS-02",
                "D-1": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "parasetamol 500 mg"},
                "kontraproduktif": {"terjadi": False},
            },
            "tool_e": {
                "transisi": [],
                "pertanyaan_menggiring": [],
                "pertanyaan_bertumpuk": [],
                "penjelasan_jargon": [],
                "kontraproduktif": {"terjadi": False},
            },
        },
        "umpan_balik": {},
    }


# =========================================================================
# 1. HEALTH & MATRIKS OTORISASI ROLE (RBAC) + AKUN NONAKTIF
# =========================================================================
class TestHealthAndRBAC:
    def test_health_endpoint(self, client: TestClient):
        resp = client.get("/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "ok"
        assert body["database_configured"] is True

    @pytest.mark.parametrize(
        "method,path",
        [
            ("POST", "/api/simulation/start"),
            ("POST", "/api/simulation/turn"),
            ("POST", "/api/simulation/finish"),
            ("POST", "/api/simulation/tts"),
            ("GET", "/api/evaluation/history?id_mahasiswa=abc"),
            ("GET", "/api/evaluation/dosen/rekap?id_dosen=abc"),
            ("GET", "/api/evaluation/dosen/antrean?id_dosen=abc"),
            ("GET", "/api/admin/overview"),
            ("GET", "/api/admin/users"),
            ("GET", "/api/admin/classes"),
        ],
    )
    def test_unauthenticated_and_invalid_token_rejected_401(
        self, client: TestClient, method: str, path: str
    ):
        # Tanpa token
        r_no_auth = client.request(method, path, json={})
        assert r_no_auth.status_code == 401

        # Token kosong / salah format
        r_bad_fmt = client.request(method, path, headers={"Authorization": "Basic xyz"}, json={})
        assert r_bad_fmt.status_code == 401

        # Token expired / invalid
        r_invalid = client.request(method, path, headers=auth_header(TOKEN_INVALID), json={})
        assert r_invalid.status_code == 401

    def test_inactive_accounts_and_unregistered_profile_rejected_403(self, client: TestClient):
        # Mahasiswa nonaktif
        r1 = client.get(
            f"/api/evaluation/history?id_mahasiswa={USER_MHS_1}",
            headers=auth_header(TOKEN_MAHASISWA_NONAKTIF),
        )
        assert r1.status_code == 403

        # Dosen nonaktif
        r2 = client.get(
            f"/api/evaluation/dosen/rekap?id_dosen={USER_DOSEN_1}",
            headers=auth_header(TOKEN_DOSEN_NONAKTIF),
        )
        assert r2.status_code == 403

        # Admin nonaktif
        r3 = client.get("/api/admin/overview", headers=auth_header(TOKEN_ADMIN_NONAKTIF))
        assert r3.status_code == 403

        # Profil tidak terdaftar di tabel pengguna
        r4 = client.get(
            f"/api/evaluation/history?id_mahasiswa={USER_MHS_1}",
            headers=auth_header(TOKEN_NO_PROFILE),
        )
        assert r4.status_code == 403

    def test_mahasiswa_cannot_access_dosen_or_admin_endpoints_403(self, client: TestClient):
        h_mhs = auth_header(TOKEN_MAHASISWA)

        assert client.get(f"/api/evaluation/dosen/rekap?id_dosen={USER_DOSEN_1}", headers=h_mhs).status_code == 403
        assert client.get(f"/api/evaluation/dosen/antrean?id_dosen={USER_DOSEN_1}", headers=h_mhs).status_code == 403
        assert (
            client.put(
                "/api/evaluation/dosen/rapor/ses-1/review",
                headers=h_mhs,
                json={"id_dosen": USER_DOSEN_1, "nilai_resmi_akhir": 90},
            ).status_code
            == 403
        )
        assert (
            client.put(
                "/api/evaluation/dosen/dokumentasi/ses-1/review",
                headers=h_mhs,
                json={"id_dosen": USER_DOSEN_1, "nilai_resmi_dokumentasi": 85},
            ).status_code
            == 403
        )
        assert client.get("/api/admin/overview", headers=h_mhs).status_code == 403
        assert client.get("/api/admin/audit", headers=h_mhs).status_code == 403
        assert client.get("/api/admin/users", headers=h_mhs).status_code == 403
        assert client.get("/api/admin/classes", headers=h_mhs).status_code == 403

        # Dosen juga ditolak akses endpoint Admin (403)
        h_dosen = auth_header(TOKEN_DOSEN)
        assert client.get("/api/admin/overview", headers=h_dosen).status_code == 403
        assert client.post(
            "/api/admin/classes",
            headers=h_dosen,
            json={"nama_kelas": "Kelas Ilegal"},
        ).status_code == 403

    def test_cross_student_and_cross_dosen_isolation_403(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ):
        sid = _seed_finished_session_with_transcript(fake_supabase, session_id="ses-mhs1", student_id=USER_MHS_1)

        # Mahasiswa lain ditolak akses rapor/riwayat/dokumentasi milik mhs-1
        h_mhs2 = auth_header(TOKEN_MAHASISWA_LAIN)
        assert client.get(f"/api/evaluation/history?id_mahasiswa={USER_MHS_1}", headers=h_mhs2).status_code == 403
        assert client.get(f"/api/evaluation/latest?id_mahasiswa={USER_MHS_1}", headers=h_mhs2).status_code == 403
        assert client.get(f"/api/simulation/{sid}/documentation", headers=h_mhs2).status_code == 403

        # Dosen lain (kelas B) ditolak akses sesi mahasiswa kelas A & ditolak melihat rekap dosen-1
        h_dosen2 = auth_header(TOKEN_DOSEN_LAIN)
        assert client.get(f"/api/simulation/{sid}/documentation", headers=h_dosen2).status_code == 403
        assert client.get(f"/api/evaluation/dosen/rekap?id_dosen={USER_DOSEN_1}", headers=h_dosen2).status_code == 403
        assert client.get(f"/api/evaluation/dosen/antrean?id_dosen={USER_DOSEN_1}", headers=h_dosen2).status_code == 403


# =========================================================================
# 2. ROUTER SIMULASI (/api/simulation/*)
# =========================================================================
class TestSimulationRouterIntegration:
    def test_simulation_lifecycle_start_turn_pause_finish_and_documentation(
        self, client: TestClient, sample_tts_result: TTSResult
    ):
        h_mhs = auth_header(TOKEN_MAHASISWA)

        # Impersonasi mahasiswa lain -> 403
        r_imp = client.post(
            "/api/simulation/start",
            headers=h_mhs,
            json={"skenario_id": SKENARIO_WARFARIN_ID, "mode": "mandiri", "id_mahasiswa": USER_MHS_2},
        )
        assert r_imp.status_code == 403

        # Payload invalid (mode tidak valid) -> 422
        r_bad = client.post(
            "/api/simulation/start",
            headers=h_mhs,
            json={"skenario_id": SKENARIO_WARFARIN_ID, "mode": "ujian_liar", "id_mahasiswa": USER_MHS_1},
        )
        assert r_bad.status_code == 422

        # Start session sukses (201) dengan TTS mocked
        with patch(
            "app.services.simulation.tts_service.ElevenLabsTTSService.synthesize_with_timestamps",
            new=AsyncMock(return_value=sample_tts_result),
        ):
            r_start = client.post(
                "/api/simulation/start",
                headers=h_mhs,
                json={"skenario_id": SKENARIO_WARFARIN_ID, "mode": "mandiri", "id_mahasiswa": USER_MHS_1},
            )
        assert r_start.status_code == 201
        session_id = r_start.json()["session_id"]

        # Simpan dokumentasi saat sesi masih berjalan -> 409
        r_doc_early = client.post(
            f"/api/simulation/{session_id}/documentation",
            headers=h_mhs,
            json={"nama_pasien": "Pak Budi"},
        )
        assert r_doc_early.status_code == 409

        # Pause durasi (negatif -> 422, valid -> 200, oleh dosen -> 403)
        assert client.patch(f"/api/simulation/{session_id}/pause", headers=h_mhs, json={"durasi_detik": -5}).status_code == 422
        assert client.patch(f"/api/simulation/{session_id}/pause", headers=auth_header(TOKEN_DOSEN), json={"durasi_detik": 30}).status_code == 403
        r_pause = client.patch(f"/api/simulation/{session_id}/pause", headers=h_mhs, json={"durasi_detik": 45})
        assert r_pause.status_code == 200
        assert r_pause.json()["durasi_aktif_detik"] == 45

        # Kirim giliran (mock Gemini + TTS)
        with patch(
            "app.services.simulation.gemini_patient.GeminiPatientService.generate_reply_with_segments",
            new=AsyncMock(
                return_value=(
                    "Baik Apoteker, saya rutin minum warfarin.",
                    "anxious",
                    [EmotionSegment(text="Baik Apoteker, saya rutin minum warfarin.", emotion="anxious", intensity=0.7, char_start=0, char_end=41)],
                    0.7,
                )
            ),
        ), patch(
            "app.services.simulation.tts_service.ElevenLabsTTSService.synthesize_with_timestamps",
            new=AsyncMock(return_value=sample_tts_result),
        ):
            r_turn = client.post(
                "/api/simulation/turn",
                headers=h_mhs,
                json={
                    "session_id": session_id,
                    "skenario_id": SKENARIO_WARFARIN_ID,
                    "mode": "mandiri",
                    "student_message": "Selamat pagi Pak, apakah sedang minum obat rutin?",
                    "waktu_mulai_detik": 15,
                },
            )
        assert r_turn.status_code == 200
        assert r_turn.json()["student_kode_giliran"] == "MHS-01"
        assert r_turn.json()["patient_kode_giliran"] == "PSN-02"

        # Finish session (force_finish=True agar selesai di mandiri)
        r_fin = client.post(
            "/api/simulation/finish",
            headers=h_mhs,
            json={
                "session_id": session_id,
                "skenario_id": SKENARIO_WARFARIN_ID,
                "durasi_detik": 90,
                "mode": "mandiri",
                "force_finish": True,
            },
        )
        assert r_fin.status_code == 200
        assert r_fin.json()["can_finish"] is True

        # Simpan & baca dokumentasi setelah selesai
        r_doc_save = client.post(
            f"/api/simulation/{session_id}/documentation",
            headers=h_mhs,
            json={
                "nama_pasien": "Pak Budi",
                "usia_pasien": "65 tahun",
                "jenis_kelamin": "Laki-laki",
                "keluhan_diagnosa": "Nyeri lutut sejak 2 hari lalu",
                "riwayat_alergi": "Tidak ada",
                "obat_lain_penyerta": "Warfarin 2 mg rutin",
                "nama_obat_dosis": "Parasetamol 500 mg 3x1 bila nyeri",
                "instruksi_khusus": "Simpan di tempat sejuk dan kering",
                "edukasi_tindak_lanjut": "Hindari ibuprofen, waspadai tanda perdarahan, kontrol dokter.",
                "durasi_pengisian_detik": 100,
            },
        )
        assert r_doc_save.status_code == 200
        assert r_doc_save.json()["saved"] is True

        r_doc_get = client.get(f"/api/simulation/{session_id}/documentation", headers=h_mhs)
        assert r_doc_get.status_code == 200
        assert r_doc_get.json()["exists"] is True

        # Dosen pengampu kelas A juga boleh membaca dokumentasi mahasiswa kelas A
        r_doc_dosen = client.get(f"/api/simulation/{session_id}/documentation", headers=auth_header(TOKEN_DOSEN))
        assert r_doc_dosen.status_code == 200

    def test_stt_and_tts_endpoints_validation_and_mocked_success(
        self, client: TestClient, sample_tts_result: TTSResult
    ):
        h_mhs = auth_header(TOKEN_MAHASISWA)

        # STT: format file tidak didukung -> 415
        r_bad_mime = client.post(
            "/api/simulation/stt",
            headers=h_mhs,
            files={"file": ("doc.pdf", b"%PDF-1.4", "application/pdf")},
        )
        assert r_bad_mime.status_code == 415

        # STT: sukses (mock GroqWhisperSTTService)
        with patch(
            "app.services.simulation.stt_service.GroqWhisperSTTService.transcribe_audio",
            new=AsyncMock(
                return_value=STTResult(
                    transcript="Minum parasetamol tiga kali sehari",
                    model="whisper-large-v3",
                    status_asr_valid=True,
                    vocal_metrics={"audio_valid": True, "active_speech_sec": 2.1},
                )
            ),
        ):
            r_stt = client.post(
                "/api/simulation/stt",
                headers=h_mhs,
                files={"file": ("voice.webm", b"0" * 1024, "audio/webm")},
                data={"context_hint": "Parasetamol"},
            )
        assert r_stt.status_code == 200
        assert r_stt.json()["transcript"] == "Minum parasetamol tiga kali sehari"

        # TTS: voice_id tidak valid -> 422, teks kosong -> 422
        assert client.post("/api/simulation/tts", headers=h_mhs, json={"text": ""}).status_code == 422
        assert (
            client.post("/api/simulation/tts", headers=h_mhs, json={"text": "Halo", "voice_id": "bad!"}).status_code
            == 422
        )

        # TTS: sukses (mock ElevenLabsTTSService)
        with patch(
            "app.services.simulation.tts_service.ElevenLabsTTSService.synthesize_with_timestamps",
            new=AsyncMock(return_value=sample_tts_result),
        ):
            r_tts = client.post(
                "/api/simulation/tts",
                headers=h_mhs,
                json={"text": "Saya takut efek samping obat ini.", "jenis_kelamin": "Laki-laki"},
            )
        assert r_tts.status_code == 200
        assert r_tts.json()["audio_base64"] == sample_tts_result.audio_base64
        assert r_tts.json()["emotion"] == "anxious"


# =========================================================================
# 3. ROUTER EVALUASI (/api/evaluation/*)
# =========================================================================
class TestEvaluationRouterIntegration:
    def test_evaluate_rapor_stream_history_latest_and_dosen_review(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ):
        sid = _seed_finished_session_with_transcript(fake_supabase, session_id="ses-eval-1", student_id=USER_MHS_1)
        h_mhs = auth_header(TOKEN_MAHASISWA)
        h_dosen = auth_header(TOKEN_DOSEN)

        # GET /rapor dengan auto_evaluate=false sebelum ada rapor -> 404
        assert client.get(f"/api/evaluation/rapor/{sid}?auto_evaluate=false", headers=h_mhs).status_code == 404

        # POST /api/evaluation/session/{sid} (mock GeminiEvaluationJudge)
        with patch(
            "app.services.evaluation.scoring_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(_fake_eval_payload(), "gemini-mock")),
        ):
            r_eval = client.post(f"/api/evaluation/session/{sid}", headers=h_mhs)
        assert r_eval.status_code == 200
        assert r_eval.json()["rapor"]["skor_konten_tampil"] == 100

        # GET /rapor/{sid} -> mengembalikan cached rapor tanpa memanggil LLM
        r_get = client.get(f"/api/evaluation/rapor/{sid}", headers=h_mhs)
        assert r_get.status_code == 200

        # GET /rapor/{sid}/stream (cached SSE -> event stage_complete)
        r_sse = client.get(f"/api/evaluation/rapor/{sid}/stream", headers=h_mhs)
        assert r_sse.status_code == 200
        assert "event: stage_complete" in r_sse.text

        # GET /latest & /history
        r_latest = client.get(f"/api/evaluation/latest?id_mahasiswa={USER_MHS_1}", headers=h_mhs)
        assert r_latest.status_code == 200
        assert r_latest.json()["session"]["id"] == sid

        r_hist = client.get(f"/api/evaluation/history?id_mahasiswa={USER_MHS_1}", headers=h_mhs)
        assert r_hist.status_code == 200
        assert r_hist.json()["summary"]["total_sessions"] == 1

        # Dosen rekap & antrean & review rapor
        r_rekap = client.get(f"/api/evaluation/dosen/rekap?id_dosen={USER_DOSEN_1}", headers=h_dosen)
        assert r_rekap.status_code == 200
        assert r_rekap.json()["summary"]["total_mahasiswa"] >= 1

        r_antrean = client.get(f"/api/evaluation/dosen/antrean?id_dosen={USER_DOSEN_1}", headers=h_dosen)
        assert r_antrean.status_code == 200

        # Nilai di luar rentang 0..100 -> 422
        assert (
            client.put(
                f"/api/evaluation/dosen/rapor/{sid}/review",
                headers=h_dosen,
                json={"id_dosen": USER_DOSEN_1, "nilai_resmi_akhir": 150},
            ).status_code
            == 422
        )

        # Review valid oleh dosen -> 200
        r_rev = client.put(
            f"/api/evaluation/dosen/rapor/{sid}/review",
            headers=h_dosen,
            json={
                "id_dosen": USER_DOSEN_1,
                "is_overridden": True,
                "skor_komunikasi_dosen": 85,
                "skor_konten_dosen": 95,
                "nilai_resmi_akhir": 93,
                "komentar_dosen_untuk_mahasiswa": "Sangat baik.",
                "alasan_perubahan": "Validasi dosen.",
            },
        )
        assert r_rev.status_code == 200
        assert r_rev.json()["rapor"]["nilai_resmi_akhir"] == 93

        # Setelah ditinjau dosen, mahasiswa tidak boleh force re-evaluate -> 403
        r_force_mhs = client.post(f"/api/evaluation/session/{sid}?force=true", headers=h_mhs)
        assert r_force_mhs.status_code == 403

    def test_dokumentasi_evaluation_and_dosen_doc_review_endpoints(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ):
        sid = _seed_finished_session_with_transcript(fake_supabase, session_id="ses-doc-1", student_id=USER_MHS_1)
        h_mhs = auth_header(TOKEN_MAHASISWA)
        h_dosen = auth_header(TOKEN_DOSEN)

        # Belum diisi -> status belum_diisi
        r_empty = client.get(f"/api/evaluation/dokumentasi/{sid}", headers=h_mhs)
        assert r_empty.status_code == 200
        assert r_empty.json()["exists"] is False
        assert r_empty.json()["evaluation"]["status_penilaian"] == "belum_diisi"

        # Simpan dokumentasi dulu lalu evaluasi via POST /dokumentasi/{sid}
        client.post(
            f"/api/simulation/{sid}/documentation",
            headers=h_mhs,
            json={
                "nama_pasien": "Pak Budi",
                "usia_pasien": "65 tahun",
                "jenis_kelamin": "Laki-laki",
                "keluhan_diagnosa": "Nyeri lutut sejak 2 hari",
                "riwayat_alergi": "Tidak ada alergi",
                "obat_lain_penyerta": "Warfarin rutin",
                "nama_obat_dosis": "Parasetamol 500 mg 3x1 bila nyeri",
                "instruksi_khusus": "Simpan di tempat sejuk dan kering",
                "edukasi_tindak_lanjut": "Hindari ibuprofen dan segera kontrol bila memburuk",
                "durasi_pengisian_detik": 90,
            },
        )
        fake_doc_ai = {
            "skor_konsistensi_transkrip": 95,
            "detail_akurasi_klinis": [
                {"kode": "DK-01", "aspek": "Terapi", "isi_mahasiswa": "Parasetamol", "kunci_skenario": "Parasetamol", "status": "akurat", "penalti": 0}
            ],
            "detail_konsistensi_fabrikasi": [],
            "umpan_balik_dokumentasi": {"yang_sudah_baik": ["Rapi"]},
        }
        with patch(
            "app.services.evaluation.dokumentasi_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(fake_doc_ai, "gemini-mock")),
        ):
            r_eval_doc = client.post(f"/api/evaluation/dokumentasi/{sid}", headers=h_mhs)
        assert r_eval_doc.status_code == 200
        assert r_eval_doc.json()["exists"] is True

        # Dosen review dokumentasi
        r_doc_rev = client.put(
            f"/api/evaluation/dosen/dokumentasi/{sid}/review",
            headers=h_dosen,
            json={
                "id_dosen": USER_DOSEN_1,
                "is_overridden": True,
                "nilai_resmi_dokumentasi": 92,
                "komentar_dosen_dokumentasi": "Sudah sesuai standar.",
            },
        )
        assert r_doc_rev.status_code == 200
        assert r_doc_rev.json()["evaluation"]["nilai_resmi_dokumentasi"] == 92


# =========================================================================
# 4. ROUTER ADMIN (/api/admin/*)
# =========================================================================
class TestAdminRouterIntegration:
    def test_admin_overview_audit_users_and_classes_full_crud(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        h_admin = auth_header(TOKEN_ADMIN)

        # Overview
        r_ov = client.get("/api/admin/overview", headers=h_admin)
        assert r_ov.status_code == 200
        ov_data = r_ov.json()
        assert "kpi" in ov_data
        assert "total_mahasiswa" in ov_data["kpi"]

        # Audit (mock _check_service_health_sync agar tidak ada koneksi HTTP eksternal)
        with patch(
            "app.repositories.admin_repo.SupabaseAdminRepository._check_service_health_sync",
            return_value={"database": {"ok": True}, "auth": {"ok": True}, "gemini": {"ok": True}},
        ):
            r_aud = client.get("/api/admin/audit", headers=h_admin)
        assert r_aud.status_code == 200

        # List users & Create user (email non-unpad -> 400, payload invalid -> 422, valid -> 201)
        assert client.get("/api/admin/users?role=mahasiswa", headers=h_admin).status_code == 200
        assert (
            client.post(
                "/api/admin/users",
                headers=h_admin,
                json={
                    "role": "superadmin",  # invalid pattern -> 422
                    "nama_lengkap": "X",
                    "nomor_induk": "1",
                    "email": "a",
                    "tanggal_lahir": "1",
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/admin/users",
                headers=h_admin,
                json={
                    "role": "mahasiswa",
                    "nama_lengkap": "Fajar Baru",
                    "nomor_induk": "260110220055",
                    "email": "fajar@gmail.com",  # harus @mail.unpad.ac.id -> 400
                    "tanggal_lahir": "2004-06-15",
                },
            ).status_code
            == 400
        )

        r_create = client.post(
            "/api/admin/users",
            headers=h_admin,
            json={
                "role": "mahasiswa",
                "nama_lengkap": "Fajar Baru",
                "nomor_induk": "260110220055",
                "email": "fajar22055@mail.unpad.ac.id",
                "tanggal_lahir": "2004-06-15",
                "id_kelas": KELAS_AKTIF_1,
            },
        )
        assert r_create.status_code == 201
        created_uid = r_create.json()["user"]["id"]

        # Update user, Reset password, Toggle status
        r_upd = client.put(
            f"/api/admin/users/{created_uid}",
            headers=h_admin,
            json={"nama_lengkap": "Fajar Updated"},
        )
        assert r_upd.status_code == 200

        r_rst = client.post(
            f"/api/admin/users/{created_uid}/reset-password",
            headers=h_admin,
            json={"tanggal_lahir": "2004-06-16"},
        )
        assert r_rst.status_code == 200

        r_tog = client.patch(
            f"/api/admin/users/{created_uid}/status",
            headers=h_admin,
            json={"is_active": False},
        )
        assert r_tog.status_code == 200

        # Import users CSV (kosong -> 400, dry_run -> 200)
        assert (
            client.post(
                "/api/admin/users/import",
                headers=h_admin,
                files={"file": ("empty.csv", b"", "text/csv")},
                data={"role": "mahasiswa", "dry_run": "true"},
            ).status_code
            == 400
        )
        csv_data = (
            "nama_lengkap,nomor_induk,email,tanggal_lahir\n"
            "Gita Impor,260110220077,gita22077@mail.unpad.ac.id,2004-07-07\n"
        ).encode("utf-8")
        r_imp = client.post(
            "/api/admin/users/import",
            headers=h_admin,
            files={"file": ("mhs.csv", csv_data, "text/csv")},
            data={"role": "mahasiswa", "dry_run": "true"},
        )
        assert r_imp.status_code == 200

        # Classes CRUD: list, create, update, plot lecturers, set members, archive, delete
        assert client.get("/api/admin/classes", headers=h_admin).status_code == 200

        r_cls = client.post(
            "/api/admin/classes",
            headers=h_admin,
            json={
                "nama_kelas": "Kelas Baru C",
                "kode_kelas": "KIE-C",
                "tahun_ajaran": "2026/2027",
                "lecturers": [{"id_dosen": USER_DOSEN_1, "peran": "dosen"}],
            },
        )
        assert r_cls.status_code == 201
        new_cls_id = r_cls.json()["id"]

        assert (
            client.put(
                f"/api/admin/classes/{new_cls_id}",
                headers=h_admin,
                json={"nama_kelas": "Kelas Baru C Revisi"},
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"/api/admin/classes/{new_cls_id}/lecturers",
                headers=h_admin,
                json={"lecturers": [{"id_dosen": USER_DOSEN_2, "peran": "dosen"}]},
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"/api/admin/classes/{new_cls_id}/members",
                headers=h_admin,
                json={"mahasiswa_ids": []},
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/admin/classes/{new_cls_id}/status",
                headers=h_admin,
                json={"status": "arsip"},
            ).status_code
            == 200
        )
        # Masih ada plotting dosen -> hapus permanen ditolak (409 Conflict)
        assert client.delete(f"/api/admin/classes/{new_cls_id}", headers=h_admin).status_code == 409

        # Kosongkan plotting dosen terlebih dahulu -> hapus permanen berhasil (200)
        assert (
            client.put(
                f"/api/admin/classes/{new_cls_id}/lecturers",
                headers=h_admin,
                json={"lecturers": []},
            ).status_code
            == 200
        )
        assert client.delete(f"/api/admin/classes/{new_cls_id}", headers=h_admin).status_code == 200
