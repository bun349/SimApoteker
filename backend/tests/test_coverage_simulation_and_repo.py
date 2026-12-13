"""Targeted coverage tests for app/repositories/scenario_repo.py and app/api/routes/simulation.py."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
import pytest

from app.api.routes import simulation as sim_routes
from app.models.schemas import SimulationTurnResponse
from app.repositories.scenario_repo import SupabaseSimulationRepository
from tests.conftest import (
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    KELAS_ARSIP_3,
    SKENARIO_AKUT_ID,
    SKENARIO_WARFARIN_ID,
    TOKEN_MAHASISWA,
    TOKEN_MAHASISWA_LAIN,
    TUGAS_AKTIF_1,
    USER_DOSEN_1,
    USER_MHS_1,
    USER_MHS_2,
    auth_header,
)


def _now_iso(offset_hours: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=offset_hours)).isoformat()


# ---------------------------------------------------------------------------
# scenario_repo.py tests
# ---------------------------------------------------------------------------


class TestScenarioRepoPracticumAndDoc:
    @pytest.mark.asyncio
    async def test_has_completed_practicum_attempt_branches(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseSimulationRepository(fake_supabase)

        # 1. No sessions yet -> False
        assert (
            await repo.has_completed_practicum_attempt(
                id_mahasiswa=USER_MHS_1,
                id_skenario=SKENARIO_WARFARIN_ID,
            )
            is False
        )

        # 2. Non-blocking statuses (mandiri, berjalan, tidak_cukup_data, tidak_dapat_dinilai) -> False
        fake_supabase.tables["sesi_simulasi"].extend(
            [
                {
                    "id": "s-mandiri",
                    "id_mahasiswa": USER_MHS_1,
                    "id_skenario": SKENARIO_WARFARIN_ID,
                    "mode": "mandiri",
                    "status_evaluasi": "selesai_otomatis",
                },
                {
                    "id": "s-berjalan",
                    "id_mahasiswa": USER_MHS_1,
                    "id_skenario": SKENARIO_WARFARIN_ID,
                    "mode": "praktikum",
                    "status_evaluasi": "berjalan",
                },
                {
                    "id": "s-tcd",
                    "id_mahasiswa": USER_MHS_1,
                    "id_skenario": SKENARIO_WARFARIN_ID,
                    "mode": "praktikum",
                    "status_evaluasi": "tidak_cukup_data",
                },
                {
                    "id": "s-tdn",
                    "id_mahasiswa": USER_MHS_1,
                    "id_skenario": SKENARIO_WARFARIN_ID,
                    "mode": "praktikum",
                    "status_evaluasi": "tidak_dapat_dinilai",
                },
            ]
        )
        assert (
            await repo.has_completed_practicum_attempt(
                id_mahasiswa=USER_MHS_1,
                id_skenario=SKENARIO_WARFARIN_ID,
            )
            is False
        )

        # 3. Blocking status in praktikum -> True
        fake_supabase.tables["sesi_simulasi"].append(
            {
                "id": "s-done",
                "id_mahasiswa": USER_MHS_1,
                "id_skenario": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "status_evaluasi": "perlu_ditinjau_dosen",
            }
        )
        assert (
            await repo.has_completed_practicum_attempt(
                id_mahasiswa=USER_MHS_1,
                id_skenario=SKENARIO_WARFARIN_ID,
            )
            is True
        )

    @pytest.mark.asyncio
    async def test_record_documentation_opened_idempotent_and_persist(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseSimulationRepository(fake_supabase)
        fake_supabase.tables["sesi_simulasi"].append(
            {
                "id": "s-doc-open",
                "id_mahasiswa": USER_MHS_1,
                "id_skenario": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "status_evaluasi": "selesai_otomatis",
                "konfigurasi_waktu": {},
            }
        )

        # 1. Existing timestamp is returned as-is
        existing_ts = "2026-06-01T10:00:00+00:00"
        out_existing = await repo.record_documentation_opened(
            session_id="s-doc-open",
            current_config={"dokumentasi_dibuka_at": existing_ts},
        )
        assert out_existing == existing_ts

        # 2. First open persists timestamp into konfigurasi_waktu
        out_new = await repo.record_documentation_opened(
            session_id="s-doc-open",
            current_config={"maks_durasi_dokumentasi_menit": 3},
        )
        assert out_new
        sess_row = next(s for s in fake_supabase.tables["sesi_simulasi"] if s["id"] == "s-doc-open")
        assert sess_row["konfigurasi_waktu"]["dokumentasi_dibuka_at"] == out_new
        assert sess_row["konfigurasi_waktu"]["maks_durasi_dokumentasi_menit"] == 3

    @pytest.mark.asyncio
    async def test_check_practicum_deadline_all_branches(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseSimulationRepository(fake_supabase)

        # 1. Unknown user -> False
        ok, msg = await repo.check_practicum_deadline_allowed(
            id_mahasiswa="missing-user",
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok is False and "tidak ditemukan" in (msg or "").lower()

        # 2. Non-mahasiswa (dosen) -> True
        ok_dosen, _ = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_DOSEN_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_dosen is True

        # 3. Mahasiswa without any class -> False
        mhs_no_cls = "11111111-1111-4111-8111-111111111188"
        fake_supabase.tables["pengguna"].append(
            {
                "id": mhs_no_cls,
                "nama_lengkap": "Tanpa Kelas",
                "peran": "mahasiswa",
                "id_kelas": None,
            }
        )
        ok_nocls, msg_nocls = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=mhs_no_cls,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_nocls is False and "belum terdaftar" in (msg_nocls or "").lower()

        # 4. Active future deadline -> True
        ok_future, _ = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_future is True

        # 5. Unassigned scenario -> False
        ok_unassigned, msg_unassigned = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_AKUT_ID,
        )
        assert ok_unassigned is False and "tidak sedang ditugaskan" in (msg_unassigned or "").lower()

        # 6. Expired deadline with izinkan_terlambat=False -> False
        for t in fake_supabase.tables["tugas_praktikum"]:
            if t["id"] == TUGAS_AKTIF_1:
                t["deadline"] = _now_iso(-24)
                t["izinkan_terlambat"] = False
        ok_exp_block, msg_exp = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_exp_block is False and "berakhir" in (msg_exp or "").lower()

        # 7. Expired deadline with izinkan_terlambat=True -> True
        for t in fake_supabase.tables["tugas_praktikum"]:
            if t["id"] == TUGAS_AKTIF_1:
                t["izinkan_terlambat"] = True
        ok_exp_allow, _ = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_exp_allow is True

        # 8. None deadline & malformed deadline -> True
        for t in fake_supabase.tables["tugas_praktikum"]:
            if t["id"] == TUGAS_AKTIF_1:
                t["deadline"] = None
        assert (await repo.check_practicum_deadline_allowed(id_mahasiswa=USER_MHS_1, id_skenario=SKENARIO_WARFARIN_ID))[0] is True

        for t in fake_supabase.tables["tugas_praktikum"]:
            if t["id"] == TUGAS_AKTIF_1:
                t["deadline"] = "not-an-iso-date"
        assert (await repo.check_practicum_deadline_allowed(id_mahasiswa=USER_MHS_1, id_skenario=SKENARIO_WARFARIN_ID))[0] is True

    @pytest.mark.asyncio
    async def test_get_practicum_task_for_session_active_archived_and_none(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseSimulationRepository(fake_supabase)

        # 1. Mandiri mode -> None
        assert (
            await repo.get_practicum_task_for_session(
                {"mode": "mandiri", "id_mahasiswa": USER_MHS_1, "id_skenario": SKENARIO_WARFARIN_ID}
            )
            is None
        )

        # 2. Missing student/scenario -> None
        assert await repo.get_practicum_task_for_session({"mode": "praktikum", "id_mahasiswa": "", "id_skenario": ""}) is None

        # 3. Active task returned
        task = await repo.get_practicum_task_for_session(
            {"mode": "praktikum", "id_mahasiswa": USER_MHS_1, "id_skenario": SKENARIO_WARFARIN_ID}
        )
        assert task is not None and task["id"] == TUGAS_AKTIF_1

        # 4. Archived task fallback when no active task exists
        for t in fake_supabase.tables["tugas_praktikum"]:
            if t["id"] == TUGAS_AKTIF_1:
                t["status"] = "Diarsipkan"
        archived_task = await repo.get_practicum_task_for_session(
            {"mode": "praktikum", "id_mahasiswa": USER_MHS_1, "id_skenario": SKENARIO_WARFARIN_ID}
        )
        assert archived_task is not None and archived_task["id"] == TUGAS_AKTIF_1

        # 5. No task for scenario -> None
        assert (
            await repo.get_practicum_task_for_session(
                {"mode": "praktikum", "id_mahasiswa": USER_MHS_1, "id_skenario": SKENARIO_AKUT_ID}
            )
            is None
        )

        # 6. Check archived student class helper
        mhs_arsip = "11111111-1111-4111-8111-111111111177"
        fake_supabase.tables["pengguna"].append(
            {"id": mhs_arsip, "peran": "mahasiswa", "id_kelas": KELAS_ARSIP_3}
        )
        ok_cls, msg_cls = await repo.check_student_class_active_for_practicum(id_mahasiswa=mhs_arsip)
        assert ok_cls is False and "diarsipkan" in (msg_cls or "").lower()


# ---------------------------------------------------------------------------
# simulation.py tests: STT receipts & router error branches
# ---------------------------------------------------------------------------


class TestSimulationSttReceiptsAndErrorRoutes:
    def test_store_and_consume_stt_receipt_valid_expired_invalid(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        sim_routes._STT_RECEIPTS.clear()
        fake_now = [1000.0]
        monkeypatch.setattr(sim_routes.time, "monotonic", lambda: fake_now[0])

        # 1. Valid receipt is single-use
        rid = sim_routes._store_stt_receipt(
            user_id=USER_MHS_1,
            status_asr_valid=True,
            vocal_metrics={"audio_valid": True, "speech_rate_wpm": 135},
        )
        res = sim_routes._consume_stt_receipt(receipt_id=rid, user_id=USER_MHS_1)
        assert res is not None
        assert res[0] is True
        assert res[1]["speech_rate_wpm"] == 135
        # Second consumption fails (already consumed)
        assert sim_routes._consume_stt_receipt(receipt_id=rid, user_id=USER_MHS_1) is None

        # 2. Invalid / empty receipt
        assert sim_routes._consume_stt_receipt(receipt_id=None, user_id=USER_MHS_1) is None
        assert sim_routes._consume_stt_receipt(receipt_id="non-existent", user_id=USER_MHS_1) is None

        # 3. Wrong user_id invalidates & pops receipt
        rid2 = sim_routes._store_stt_receipt(
            user_id=USER_MHS_1,
            status_asr_valid=False,
            vocal_metrics=None,
        )
        assert sim_routes._consume_stt_receipt(receipt_id=rid2, user_id=USER_MHS_2) is None
        assert rid2 not in sim_routes._STT_RECEIPTS

        # 4. Expired receipt returns None and is purged
        rid3 = sim_routes._store_stt_receipt(
            user_id=USER_MHS_1,
            status_asr_valid=True,
            vocal_metrics={"audio_valid": True},
        )
        fake_now[0] += sim_routes.STT_RECEIPT_TTL_SEC + 5.0
        assert sim_routes._consume_stt_receipt(receipt_id=rid3, user_id=USER_MHS_1) is None
        assert rid3 not in sim_routes._STT_RECEIPTS

    def test_post_simulation_start_error_branches(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        mhs_headers = auth_header(TOKEN_MAHASISWA)

        # 403 starting for another student
        r403 = client.post(
            "/api/simulation/start",
            json={
                "skenario_id": SKENARIO_WARFARIN_ID,
                "mode": "mandiri",
                "id_mahasiswa": USER_MHS_2,
            },
            headers=mhs_headers,
        )
        assert r403.status_code == 403

        base_body = {
            "skenario_id": SKENARIO_WARFARIN_ID,
            "mode": "mandiri",
            "id_mahasiswa": USER_MHS_1,
        }

        for exc, expected_code in (
            (LookupError("Skenario tidak ditemukan"), 404),
            (PermissionError("Sudah mengerjakan praktikum"), 409),
            (ValueError("Konfigurasi tidak valid"), 422),
            (RuntimeError("TTS/AI timeout"), 502),
            (TypeError("unexpected"), 500),
        ):
            mock_svc = SimpleNamespace(start_session=AsyncMock(side_effect=exc))
            client.app.dependency_overrides[sim_routes.get_turn_service] = lambda _s=mock_svc: _s
            try:
                resp = client.post("/api/simulation/start", json=base_body, headers=mhs_headers)
                assert resp.status_code == expected_code
            finally:
                client.app.dependency_overrides.pop(sim_routes.get_turn_service, None)

    def test_post_simulation_turn_error_and_receipt_branches(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ) -> None:
        mhs_headers = auth_header(TOKEN_MAHASISWA)
        mhs2_headers = auth_header(TOKEN_MAHASISWA_LAIN)

        # 404 missing session
        r404 = client.post(
            "/api/simulation/turn",
            json={
                "session_id": "missing-sess",
                "skenario_id": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "student_message": "Halo Pak.",
            },
            headers=mhs_headers,
        )
        assert r404.status_code == 404

        # Seed active praktikum session owned by USER_MHS_1
        fake_supabase.tables["sesi_simulasi"].append(
            {
                "id": "sim-turn-1",
                "id_mahasiswa": USER_MHS_1,
                "id_skenario": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "status_evaluasi": "berjalan",
            }
        )

        # 403 other student
        r403 = client.post(
            "/api/simulation/turn",
            json={
                "session_id": "sim-turn-1",
                "skenario_id": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "student_message": "Halo Pak.",
            },
            headers=mhs2_headers,
        )
        assert r403.status_code == 403

        # Receipt overrides client payload + spoofing protection when no receipt
        captured_payloads: list[Any] = []

        async def _fake_process_turn(p: Any) -> SimulationTurnResponse:
            captured_payloads.append(p)
            return SimulationTurnResponse(
                session_id=p.session_id,
                status_evaluasi="berjalan",
                student_turn_id="t-1",
                student_kode_giliran="MHS-01",
                turn_id="t-2",
                patient_kode_giliran="PSN-02",
                reply_text="Baik.",
                student_turn_count=1,
                created_at=datetime.now(timezone.utc),
            )

        mock_svc_ok = SimpleNamespace(process_turn=_fake_process_turn)
        client.app.dependency_overrides[sim_routes.get_turn_service] = lambda: mock_svc_ok
        try:
            # Spoof status_asr_valid=False without receipt in praktikum -> forced to True
            r_spoof = client.post(
                "/api/simulation/turn",
                json={
                    "session_id": "sim-turn-1",
                    "skenario_id": SKENARIO_WARFARIN_ID,
                    "mode": "praktikum",
                    "student_message": "Halo Pak.",
                    "status_asr_valid": False,
                },
                headers=mhs_headers,
            )
            assert r_spoof.status_code == 200
            assert captured_payloads[-1].status_asr_valid is True

            # Valid receipt injects authoritative status_asr_valid=False & vocal_metrics
            rid = sim_routes._store_stt_receipt(
                user_id=USER_MHS_1,
                status_asr_valid=False,
                vocal_metrics={"audio_valid": False},
            )
            r_receipt = client.post(
                "/api/simulation/turn",
                json={
                    "session_id": "sim-turn-1",
                    "skenario_id": SKENARIO_WARFARIN_ID,
                    "mode": "praktikum",
                    "student_message": "Halo Pak.",
                    "status_asr_valid": True,
                    "stt_receipt_id": rid,
                },
                headers=mhs_headers,
            )
            assert r_receipt.status_code == 200
            assert captured_payloads[-1].status_asr_valid is False
            assert captured_payloads[-1].vocal_metrics == {"audio_valid": False}
        finally:
            client.app.dependency_overrides.pop(sim_routes.get_turn_service, None)

        # Error mappings: 409, 502, 500
        for exc, expected_code in (
            (PermissionError("Sesi sudah berakhir"), 409),
            (RuntimeError("Gemini gagal"), 502),
            (TypeError("boom"), 500),
        ):
            mock_svc_err = SimpleNamespace(process_turn=AsyncMock(side_effect=exc))
            client.app.dependency_overrides[sim_routes.get_turn_service] = lambda _s=mock_svc_err: _s
            try:
                resp = client.post(
                    "/api/simulation/turn",
                    json={
                        "session_id": "sim-turn-1",
                        "skenario_id": SKENARIO_WARFARIN_ID,
                        "mode": "praktikum",
                        "student_message": "Halo Pak.",
                    },
                    headers=mhs_headers,
                )
                assert resp.status_code == expected_code
            finally:
                client.app.dependency_overrides.pop(sim_routes.get_turn_service, None)

    def test_post_simulation_finish_error_branches(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ) -> None:
        mhs_headers = auth_header(TOKEN_MAHASISWA)
        mhs2_headers = auth_header(TOKEN_MAHASISWA_LAIN)

        # 404 missing session
        r404 = client.post(
            "/api/simulation/finish",
            json={
                "session_id": "missing-fin",
                "skenario_id": SKENARIO_WARFARIN_ID,
                "durasi_detik": 120,
            },
            headers=mhs_headers,
        )
        assert r404.status_code == 404

        fake_supabase.tables["sesi_simulasi"].append(
            {
                "id": "sim-fin-1",
                "id_mahasiswa": USER_MHS_1,
                "id_skenario": SKENARIO_WARFARIN_ID,
                "mode": "praktikum",
                "status_evaluasi": "berjalan",
            }
        )

        # 403 another student
        r403 = client.post(
            "/api/simulation/finish",
            json={
                "session_id": "sim-fin-1",
                "skenario_id": SKENARIO_WARFARIN_ID,
                "durasi_detik": 120,
            },
            headers=mhs2_headers,
        )
        assert r403.status_code == 403

        # 409 PermissionError & 500 generic Exception from finish_service
        for exc, expected_code in (
            (PermissionError("Sesi sudah ditutup"), 409),
            (RuntimeError("unexpected finish err"), 500),
        ):
            mock_fin = SimpleNamespace(finish_session=AsyncMock(side_effect=exc))
            client.app.dependency_overrides[sim_routes.get_finish_service] = lambda _s=mock_fin: _s
            try:
                resp = client.post(
                    "/api/simulation/finish",
                    json={
                        "session_id": "sim-fin-1",
                        "skenario_id": SKENARIO_WARFARIN_ID,
                        "durasi_detik": 120,
                    },
                    headers=mhs_headers,
                )
                assert resp.status_code == expected_code
            finally:
                client.app.dependency_overrides.pop(sim_routes.get_finish_service, None)
