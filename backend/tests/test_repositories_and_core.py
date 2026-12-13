"""White Box Unit Tests untuk Core Modules (auth, config, latency) & Repositories (admin_repo, evaluation_repo, scenario_repo)."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import io
import zipfile

from fastapi import HTTPException
import pytest

from app.core.auth import (
    AuthenticatedUser,
    _dosen_teaches_student_sync,
    assert_session_access_with_scope,
    assert_student_access_with_scope,
    verify_bearer_token_sync,
)
from app.core.config import Settings
from app.core.latency import elapsed_ms_since, log_provider_latency
from app.repositories.admin_repo import (
    SupabaseAdminRepository,
    _friendly_db_error,
    _normalize_audit_status,
    _safe_uuid,
    _validate_user_email,
    parse_birth_date,
    parse_spreadsheet_upload,
    record_admin_log,
)
from app.repositories.evaluation_repo import SupabaseEvaluationRepository
from app.repositories.scenario_repo import SupabaseSimulationRepository
from tests.conftest import (
    AUTH_DOSEN_1,
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    KELAS_ARSIP_3,
    KELAS_LAIN_2,
    SKENARIO_WARFARIN_ID,
    TOKEN_ADMIN,
    TOKEN_ADMIN_NONAKTIF,
    TOKEN_INVALID,
    TOKEN_MAHASISWA,
    TOKEN_MAHASISWA_NONAKTIF,
    TOKEN_NO_PROFILE,
    USER_ADMIN_1,
    USER_DOSEN_1,
    USER_DOSEN_2,
    USER_MHS_1,
    USER_MHS_2,
)


def _build_minimal_xlsx(rows: list[list[str]]) -> bytes:
    """Bangun file .xlsx valid di memori untuk menguji parser XLSX stdlib."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        row_xml_parts = []
        for r_idx, row in enumerate(rows, start=1):
            cells = []
            for c_idx, val in enumerate(row):
                col_letter = chr(ord("A") + c_idx)
                cells.append(f'<c r="{col_letter}{r_idx}" t="inlineStr"><is><t>{val}</t></is></c>')
            row_xml_parts.append(f'<row r="{r_idx}">{"".join(cells)}</row>')
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f'<sheetData>{"".join(row_xml_parts)}</sheetData></worksheet>'
        )
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


class TestCoreAuthConfigLatency:
    def test_verify_bearer_token_sync_all_cases(self, fake_supabase: FakeSupabaseClient):
        user = verify_bearer_token_sync(fake_supabase, TOKEN_MAHASISWA)
        assert user.user_id == USER_MHS_1
        assert user.peran == "mahasiswa"
        assert user.is_staff is False

        with pytest.raises(HTTPException) as e_inv:
            verify_bearer_token_sync(fake_supabase, TOKEN_INVALID)
        assert e_inv.value.status_code == 401

        with pytest.raises(HTTPException) as e_noprof:
            verify_bearer_token_sync(fake_supabase, TOKEN_NO_PROFILE)
        assert e_noprof.value.status_code == 403

        with pytest.raises(HTTPException) as e_inact:
            verify_bearer_token_sync(fake_supabase, TOKEN_MAHASISWA_NONAKTIF)
        assert e_inact.value.status_code == 403

    @pytest.mark.asyncio
    async def test_dosen_scope_checks_and_historical_reviewer_fallback(
        self, fake_supabase: FakeSupabaseClient, mock_dosen_user: AuthenticatedUser
    ):
        assert _dosen_teaches_student_sync(fake_supabase, mock_dosen_user, USER_MHS_1) is True
        assert _dosen_teaches_student_sync(fake_supabase, mock_dosen_user, USER_MHS_2) is False
        assert _dosen_teaches_student_sync(fake_supabase, mock_dosen_user, "") is False

        # Fallback historis via rapor_penilaian.id_dosen_peninjau
        fake_supabase.table("rapor_penilaian").insert(
            {"id_sesi": "ses-hist-1", "id_dosen_peninjau": USER_DOSEN_1}
        ).execute()
        assert (
            _dosen_teaches_student_sync(fake_supabase, mock_dosen_user, USER_MHS_2, session_id="ses-hist-1")
            is True
        )

        # assert_student_access_with_scope & assert_session_access_with_scope
        await assert_student_access_with_scope(fake_supabase, USER_MHS_1, mock_dosen_user)
        with pytest.raises(HTTPException) as e_out:
            await assert_student_access_with_scope(fake_supabase, USER_MHS_2, mock_dosen_user)
        assert e_out.value.status_code == 403

        await assert_session_access_with_scope(
            fake_supabase,
            {"id": "ses-hist-1", "id_mahasiswa": USER_MHS_2},
            mock_dosen_user,
        )
        with pytest.raises(HTTPException) as e_sout:
            await assert_session_access_with_scope(
                fake_supabase,
                {"id": "ses-other", "id_mahasiswa": USER_MHS_2},
                mock_dosen_user,
            )
        assert e_sout.value.status_code == 403

    def test_config_and_latency_helpers(self):
        s = Settings(ELEVEN_LABS_API_KEY="", ELEVENLABS_API_KEY="abc-key")
        assert s.resolved_elevenlabs_api_key == "abc-key"
        ms = elapsed_ms_since(0.0)
        assert ms > 0
        log_provider_latency("GEMINI", 123.4, status="OK", model="gemini-mock", extra=None, score=98.5)


class TestAdminRepoHelpersAndCRUD:
    def test_parse_birth_date_and_spreadsheet_parsers(self):
        assert parse_birth_date(date(2004, 5, 12)) == ("2004-05-12", "12052004")
        assert parse_birth_date(datetime(2004, 5, 12, 8, 0)) == ("2004-05-12", "12052004")
        assert parse_birth_date("15/08/2005") == ("2005-08-15", "15082005")
        assert parse_birth_date("15082005") == ("2005-08-15", "15082005")
        assert parse_birth_date("20050815") == ("2005-08-15", "15082005")
        assert parse_birth_date("38579") == ("2005-08-15", "15082005")
        with pytest.raises(ValueError):
            parse_birth_date("")
        with pytest.raises(ValueError):
            parse_birth_date("invalid-date")

        csv_bytes = "nama_lengkap;nomor_induk;email;tanggal_lahir\nAndi;260110220099;andi@mail.unpad.ac.id;2004-01-02\n".encode("utf-8")
        parsed_csv = parse_spreadsheet_upload("users.csv", csv_bytes)
        assert len(parsed_csv) == 1
        assert parsed_csv[0]["nomor_induk"] == "260110220099"

        xlsx_bytes = _build_minimal_xlsx([
            ["nama_lengkap", "nomor_induk", "email", "tanggal_lahir"],
            ["Rina", "260110220088", "rina@mail.unpad.ac.id", "2004-02-03"],
        ])
        parsed_xlsx = parse_spreadsheet_upload("users.xlsx", xlsx_bytes)
        assert len(parsed_xlsx) == 1
        assert parsed_xlsx[0]["nama_lengkap"] == "Rina"

        with pytest.raises(ValueError):
            parse_spreadsheet_upload("corrupt.xlsx", b"not-a-zip")

        assert _safe_uuid("not-uuid") is None
        assert _normalize_audit_status("peringatan") == "sebagian"
        assert _friendly_db_error(RuntimeError("duplicate key value violates unique constraint pengguna_email_key")) == "Email sudah terdaftar"
        assert _friendly_db_error(RuntimeError("duplicate pengguna_nomor_induk_key")) == "NPM / NIP sudah terdaftar"
        assert _friendly_db_error(RuntimeError("duplicate kelas_kode_kelas_key")) == "Kode kelas sudah digunakan"

    @pytest.mark.asyncio
    async def test_admin_repo_verify_token_and_record_log(self, fake_supabase: FakeSupabaseClient):
        repo = SupabaseAdminRepository(fake_supabase)
        prof = await repo.verify_admin_token(TOKEN_ADMIN)
        assert prof["id"] == USER_ADMIN_1

        with pytest.raises(PermissionError):
            await repo.verify_admin_token(TOKEN_MAHASISWA)
        with pytest.raises(PermissionError):
            await repo.verify_admin_token(TOKEN_ADMIN_NONAKTIF)
        with pytest.raises(PermissionError):
            await repo.verify_admin_token("")

        log_entry = record_admin_log(
            action="create_user",
            title="Tambah Mahasiswa",
            detail="Berhasil",
            actor_name="Admin",
            actor_email="admin@vikie.local",
            db=fake_supabase,
            actor_id=USER_ADMIN_1,
        )
        assert log_entry["kategori"] == "tambah_pengguna"


class TestScenarioAndEvaluationRepos:
    @pytest.mark.asyncio
    async def test_scenario_repo_class_archive_and_deadline_checks(self, fake_supabase: FakeSupabaseClient):
        repo = SupabaseSimulationRepository(fake_supabase)
        # Mahasiswa pada kelas aktif -> diizinkan
        ok, _ = await repo.check_student_class_active_for_practicum(id_mahasiswa=USER_MHS_1)
        assert ok is True

        # Pindahkan mahasiswa ke kelas arsip (pengguna + anggota_kelas) -> ditolak
        fake_supabase.table("pengguna").update({"id_kelas": KELAS_ARSIP_3}).eq("id", USER_MHS_1).execute()
        fake_supabase.table("anggota_kelas").update({"id_kelas": KELAS_ARSIP_3}).eq("id_mahasiswa", USER_MHS_1).execute()
        ok_arch, msg_arch = await repo.check_student_class_active_for_practicum(id_mahasiswa=USER_MHS_1)
        assert ok_arch is False
        assert "diarsipkan" in (msg_arch or "").lower()

        # Kembalikan ke kelas aktif & uji deadline lewat
        fake_supabase.table("pengguna").update({"id_kelas": KELAS_AKTIF_1}).eq("id", USER_MHS_1).execute()
        fake_supabase.table("anggota_kelas").update({"id_kelas": KELAS_AKTIF_1}).eq("id_mahasiswa", USER_MHS_1).execute()
        past_deadline = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
        fake_supabase.table("tugas_praktikum").update(
            {"deadline": past_deadline, "izinkan_terlambat": False}
        ).eq("id_skenario", SKENARIO_WARFARIN_ID).execute()
        ok_dl, msg_dl = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_dl is False
        assert "tenggat" in (msg_dl or "").lower()

        # Izinkan terlambat -> boleh mulai
        fake_supabase.table("tugas_praktikum").update({"izinkan_terlambat": True}).eq(
            "id_skenario", SKENARIO_WARFARIN_ID
        ).execute()
        ok_late, _ = await repo.check_practicum_deadline_allowed(
            id_mahasiswa=USER_MHS_1,
            id_skenario=SKENARIO_WARFARIN_ID,
        )
        assert ok_late is True

    @pytest.mark.asyncio
    async def test_evaluation_repo_upsert_rapor_and_dosen_reviews(
        self, fake_supabase: FakeSupabaseClient
    ):
        sim_repo = SupabaseSimulationRepository(fake_supabase)
        eval_repo = SupabaseEvaluationRepository(fake_supabase)

        ses, _ = await sim_repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="praktikum",
            id_mahasiswa=USER_MHS_1,
            opening_text="Halo Apoteker.",
        )
        sid = ses["id"]
        await sim_repo.mark_session_finished(
            session_id=sid,
            durasi_detik=200,
            status_evaluasi="selesai_otomatis",
        )
        saved_rapor = await eval_repo.upsert_rapor(
            session_id=sid,
            payload={
                "skor_tool_a": 100.0,
                "skor_komunikasi_tampil": 80,
                "skor_konten_tampil": 90,
                "nilai_gabungan_sistem_tampil": 88,
                "nilai_resmi_akhir": 88,
                "status_rapor": "perlu_ditinjau_dosen",
                "metadata_evaluasi": {"alasan_tinjau_dosen": ["Kesalahan kritis"], "penanda_sesi": []},
                "log_audit_sistem": ["[INIT] Test"],
            },
        )
        assert saved_rapor["status_rapor"] == "perlu_ditinjau_dosen"

        # Dosen meninjau dan override nilai rapor
        reviewed = await eval_repo.submit_dosen_review(
            session_id=sid,
            id_dosen=USER_DOSEN_1,
            is_overridden=True,
            skor_komunikasi_dosen=85.0,
            skor_konten_dosen=92.0,
            nilai_resmi_akhir=91,
            komentar_dosen_untuk_mahasiswa="Bagus, tingkatkan konseling efek samping.",
            alasan_perubahan="Koreksi bukti kutipan.",
        )
        assert reviewed["status_rapor"] == "selesai_ditinjau"
        assert reviewed["nilai_resmi_akhir"] == 91
        assert reviewed["is_overridden"] is True

        # Simpan dokumentasi & penilaian dokumentasi lalu dosen review
        saved_doc = await sim_repo.save_documentation(
            session_id=sid,
            payload={"nama_pasien": "Pak Budi", "keluhan_diagnosa": "Nyeri lutut"},
        )
        _, saved_doc_eval_ok = await eval_repo.upsert_documentation_evaluation(
            session_id=sid,
            payload={
                "id_dokumentasi": saved_doc["id"],
                "status_penilaian": "perlu_ditinjau_dosen",
                "skor_dokumentasi_tampil": 78,
                "log_audit_sistem": ["[TAHAP-1] OK"],
            },
        )
        assert saved_doc_eval_ok is True
        reviewed_doc = await eval_repo.submit_dosen_documentation_review(
            session_id=sid,
            id_dosen=USER_DOSEN_1,
            is_overridden=True,
            skor_kelengkapan_dosen=90.0,
            skor_akurasi_dosen=85.0,
            skor_konsistensi_dosen=85.0,
            nilai_resmi_dokumentasi=87,
            komentar_dosen_dokumentasi="Lengkap dan akurat.",
            alasan_perubahan="Verifikasi manual.",
        )
        assert reviewed_doc["status_penilaian"] == "selesai_ditinjau"
        assert reviewed_doc["nilai_resmi_dokumentasi"] == 87
