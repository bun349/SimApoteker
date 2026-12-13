"""Targeted coverage tests for app/api/routes/admin.py and app/repositories/admin_repo.py."""

from __future__ import annotations

from datetime import date, datetime, timezone
import io
import json
from types import SimpleNamespace
from typing import Any
from urllib import error as url_error
import zipfile

from fastapi.testclient import TestClient
import pytest

from app.repositories import admin_repo
from app.repositories.admin_repo import (
    SupabaseAdminRepository,
    _friendly_db_error,
    _parse_csv_bytes,
    _parse_xlsx_bytes,
    parse_birth_date,
    parse_spreadsheet_upload,
)
from tests.conftest import (
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    KELAS_ARSIP_3,
    KELAS_LAIN_2,
    TOKEN_ADMIN,
    USER_ADMIN_1,
    USER_ADMIN_INACTIVE,
    USER_DOSEN_1,
    USER_DOSEN_2,
    USER_MHS_1,
    USER_MHS_2,
    auth_header,
)


def _build_minimal_xlsx(
    shared_strings: list[str],
    sheet_xml: str,
    *,
    sheet_path: str = "xl/worksheets/sheet1.xml",
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        if shared_strings:
            items = "".join(f"<si><t>{s}</t></si>" for s in shared_strings)
            zf.writestr(
                "xl/sharedStrings.xml",
                f'<?xml version="1.0" encoding="UTF-8"?><sst>{items}</sst>',
            )
        if sheet_xml:
            zf.writestr(sheet_path, sheet_xml)
    return buf.getvalue()


class _FakeUrlopenResp:
    def __init__(self, body: bytes) -> None:
        self._body = body

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "_FakeUrlopenResp":
        return self

    def __exit__(self, *_args: Any) -> bool:
        return False


def _make_http_error(code: int, body: bytes = b"") -> url_error.HTTPError:
    return url_error.HTTPError(
        url="https://api.elevenlabs.io/v1/user/subscription",
        code=code,
        msg="err",
        hdrs=None,  # type: ignore[arg-type]
        fp=io.BytesIO(body),
    )


# ---------------------------------------------------------------------------
# Pure utility & spreadsheet parser tests
# ---------------------------------------------------------------------------


class TestAdminRepoUtilities:
    def test_generate_class_code_variants(self) -> None:
        gen = SupabaseAdminRepository._generate_class_code
        assert gen("Kelas A", "2026/2027") == "A2026"
        assert gen("Blok Farmasi - Kelas B2", "2025/2026") == "B22025"
        assert gen("Reguler C", "2027/2028") == "C2027"
        code_long = gen("FarmakologiKlinisLanjutan", "tanpa-tahun")
        assert code_long.startswith("FARMAKOLOGIK")
        assert len(code_long) <= 20

    def test_parse_birth_date_and_friendly_errors(self) -> None:
        assert parse_birth_date(date(2004, 5, 12)) == ("2004-05-12", "12052004")
        assert parse_birth_date(datetime(2004, 5, 12, 8, 30, tzinfo=timezone.utc)) == ("2004-05-12", "12052004")
        # Excel serial number (38119 -> 2004-05-12)
        iso_excel, pw_excel = parse_birth_date("38119")
        assert iso_excel == "2004-05-12" and pw_excel == "12052004"
        assert parse_birth_date("12052004") == ("2004-05-12", "12052004")
        assert parse_birth_date("20040512") == ("2004-05-12", "12052004")
        assert parse_birth_date("12/05/2004") == ("2004-05-12", "12052004")
        assert parse_birth_date("2004-05-12T00:00:00Z") == ("2004-05-12", "12052004")
        assert parse_birth_date("2004-05-12 00:00:00") == ("2004-05-12", "12052004")

        with pytest.raises(ValueError, match="wajib diisi"):
            parse_birth_date(None)
        with pytest.raises(ValueError, match="wajib diisi"):
            parse_birth_date("   ")
        with pytest.raises(ValueError, match="tidak valid"):
            parse_birth_date("bukan-tanggal")

        assert _friendly_db_error(RuntimeError("duplicate key pengguna_email_key")) == "Email sudah terdaftar"
        assert _friendly_db_error(RuntimeError("duplicate key pengguna_nomor_induk_key")) == "NPM / NIP sudah terdaftar"
        assert _friendly_db_error(RuntimeError("duplicate key kelas_kode_kelas_key")) == "Kode kelas sudah digunakan"
        assert _friendly_db_error(RuntimeError("invalid email format")) == "Format email tidak valid"
        assert _friendly_db_error(RuntimeError("password too short")) == "Password default kurang dari batas minimal karakter"
        assert _friendly_db_error(RuntimeError("some custom msg")) == "some custom msg"

    def test_parse_xlsx_bytes_valid_and_errors(self) -> None:
        shared = ["nama_lengkap", "npm", "email", "tanggal_lahir", "kode_kelas", "Ani Baru", "ani.baru@mail.unpad.ac.id"]
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet><sheetData>'
            '<row r="1">'
            '<c r="A1" t="s"><v>0</v></c>'
            '<c r="B1" t="s"><v>1</v></c>'
            '<c r="C1" t="s"><v>2</v></c>'
            '<c r="D1" t="s"><v>3</v></c>'
            '<c r="E1" t="s"><v>4</v></c>'
            '</row>'
            '<row r="2">'
            '<c r="A2" t="s"><v>5</v></c>'
            '<c r="B2" t="n"><v>2.60110220099E+11</v></c>'
            '<c r="C2" t="s"><v>6</v></c>'
            '<c r="D2" t="inlineStr"><is><t>2004-06-15</t></is></c>'
            '<c r="E2" t="str"><v>KIE-A</v></c>'
            '</row>'
            '</sheetData></worksheet>'
        )
        xlsx_bytes = _build_minimal_xlsx(shared, sheet_xml)
        rows = _parse_xlsx_bytes(xlsx_bytes)
        assert len(rows) == 1
        assert rows[0]["nama_lengkap"] == "Ani Baru"
        assert rows[0]["npm"] == "260110220099"
        assert rows[0]["email"] == "ani.baru@mail.unpad.ac.id"
        assert rows[0]["tanggal_lahir"] == "2004-06-15"
        assert rows[0]["kode_kelas"] == "KIE-A"

        # Auto-detection via magic bytes PK when filename has no extension
        rows_auto = parse_spreadsheet_upload("upload.bin", xlsx_bytes)
        assert len(rows_auto) == 1

        # Fallback to sheet2.xml when sheet1.xml absent
        xlsx_sheet2 = _build_minimal_xlsx(shared, sheet_xml, sheet_path="xl/worksheets/sheet2.xml")
        assert len(_parse_xlsx_bytes(xlsx_sheet2)) == 1

        # Header-only returns empty list
        header_only_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>nama</t></is></c></row></sheetData></worksheet>'
        )
        assert _parse_xlsx_bytes(_build_minimal_xlsx([], header_only_xml)) == []

        # Corrupted zip raises ValueError
        with pytest.raises(ValueError, match="tidak valid atau rusak"):
            _parse_xlsx_bytes(b"not-a-zip-file")

        # Valid zip without worksheet raises ValueError
        buf_no_ws = io.BytesIO()
        with zipfile.ZipFile(buf_no_ws, "w") as zf:
            zf.writestr("xl/workbook.xml", "<workbook/>")
        with pytest.raises(ValueError, match="Worksheet tidak ditemukan"):
            _parse_xlsx_bytes(buf_no_ws.getvalue())

    def test_parse_csv_bytes_semicolon_and_empty(self) -> None:
        csv_bytes = "nama_lengkap;npm;email\nBudi Baru;260110220090;budi.baru@mail.unpad.ac.id\n".encode("utf-8-sig")
        rows = _parse_csv_bytes(csv_bytes)
        assert len(rows) == 1
        assert rows[0]["npm"] == "260110220090"
        assert _parse_csv_bytes(b"   \n  ") == []


# ---------------------------------------------------------------------------
# Repository direct unit tests
# ---------------------------------------------------------------------------


class TestAdminRepoSyncMethods:
    def test_update_user_sync_success_and_auth_rollback(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseAdminRepository(fake_supabase)
        actor = {"id": USER_ADMIN_1, "nama_lengkap": "Admin VIKIE", "email": "admin@vikie.local"}

        # 1. Full update with class change + email + name + clearing dob
        updated = repo._update_user_sync(
            user_id=USER_MHS_1,
            nama_lengkap="Budi Diperbarui",
            nomor_induk="260110220111",
            email="budi.updated@mail.unpad.ac.id",
            tanggal_lahir="",
            id_kelas=KELAS_LAIN_2,
            update_kelas=True,
            actor=actor,
        )
        assert updated["nama_lengkap"] == "Budi Diperbarui"
        assert updated["id_kelas"] == KELAS_LAIN_2
        assert updated["tanggal_lahir"] is None
        assert any(
            row["id_mahasiswa"] == USER_MHS_1 and row["id_kelas"] == KELAS_LAIN_2
            for row in fake_supabase.tables["anggota_kelas"]
        )

        # 2. Updating another admin is forbidden
        with pytest.raises(ValueError, match="administrator lain"):
            repo._update_user_sync(
                user_id=USER_ADMIN_INACTIVE,
                nama_lengkap="Try Change",
                nomor_induk=None,
                email=None,
                tanggal_lahir=None,
                id_kelas=None,
                update_kelas=False,
                actor=actor,
            )

        # 3. No changes raises ValueError
        with pytest.raises(ValueError, match="Tidak ada perubahan"):
            repo._update_user_sync(
                user_id=USER_MHS_1,
                nama_lengkap=None,
                nomor_induk=None,
                email=None,
                tanggal_lahir=None,
                id_kelas=None,
                update_kelas=False,
                actor=actor,
            )

        # 4. DB failure after Auth update triggers Auth rollback
        rollback_calls: list[tuple[str, dict[str, Any]]] = []
        orig_update_auth = fake_supabase.auth.admin.update_user_by_id

        def _spy_auth_update(uid: str, payload: dict[str, Any]) -> Any:
            rollback_calls.append((uid, dict(payload)))
            return orig_update_auth(uid, payload)

        fake_supabase.auth.admin.update_user_by_id = _spy_auth_update  # type: ignore[method-assign]
        orig_table = fake_supabase.table

        class _FailOnUpdateTable:
            def __init__(self, inner: Any) -> None:
                self._inner = inner

            def select(self, *a: Any, **kw: Any) -> Any:
                return self._inner.select(*a, **kw)

            def update(self, *_a: Any, **_kw: Any) -> Any:
                raise RuntimeError("duplicate key pengguna_email_key")

        def _patched_table(name: str) -> Any:
            t = orig_table(name)
            return _FailOnUpdateTable(t) if name == "pengguna" else t

        fake_supabase.table = _patched_table  # type: ignore[method-assign]
        with pytest.raises(ValueError, match="Email sudah terdaftar"):
            repo._update_user_sync(
                user_id=USER_MHS_2,
                nama_lengkap="Citra Fail",
                nomor_induk=None,
                email="citra.fail@mail.unpad.ac.id",
                tanggal_lahir=None,
                id_kelas=None,
                update_kelas=False,
                actor=actor,
            )
        # First call applied new email; second call rolled back original email
        assert len(rollback_calls) == 2
        assert rollback_calls[1][1]["email"] == "citra22002@mail.unpad.ac.id"

    def test_update_class_sync_and_set_class_members_sync(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseAdminRepository(fake_supabase)
        actor = {"id": USER_ADMIN_1, "nama_lengkap": "Admin VIKIE", "email": "admin@vikie.local"}

        # Clear kode_kelas to exercise auto-generation branch in _update_class_sync
        for k in fake_supabase.tables["kelas"]:
            if k["id"] == KELAS_AKTIF_1:
                k["kode_kelas"] = ""

        updated_cls = repo._update_class_sync(
            class_id=KELAS_AKTIF_1,
            nama_kelas="Kelas D",
            kode_kelas=None,
            tahun_ajaran="2027/2028",
            is_active=True,
            status=None,
            actor=actor,
        )
        assert updated_cls["nama_kelas"] == "Kelas D"
        assert updated_cls["kode_kelas"] == "D2027"

        # _set_class_members_sync: move USER_MHS_2 into KELAS_AKTIF_1 and remove USER_MHS_1
        res_members = repo._set_class_members_sync(
            class_id=KELAS_AKTIF_1,
            mahasiswa_ids=[USER_MHS_2],
            actor=actor,
        )
        assert res_members["total_mahasiswa"] == 1
        m1 = next(u for u in fake_supabase.tables["pengguna"] if u["id"] == USER_MHS_1)
        m2 = next(u for u in fake_supabase.tables["pengguna"] if u["id"] == USER_MHS_2)
        assert m1["id_kelas"] is None
        assert m2["id_kelas"] == KELAS_AKTIF_1

        # Archived class blocks adding members
        with pytest.raises(ValueError, match="sudah diarsipkan"):
            repo._set_class_members_sync(
                class_id=KELAS_ARSIP_3,
                mahasiswa_ids=[USER_MHS_1],
                actor=actor,
            )

        # Non-mahasiswa ID raises ValueError
        with pytest.raises(ValueError, match="bukan akun mahasiswa"):
            repo._set_class_members_sync(
                class_id=KELAS_AKTIF_1,
                mahasiswa_ids=[USER_DOSEN_1],
                actor=actor,
            )

    def test_fetch_audit_logs_sync_db_and_fallback(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseAdminRepository(fake_supabase)
        fake_supabase.tables["log_audit"].append(
            {
                "id": "log-db-1",
                "aktor_id": USER_ADMIN_1,
                "pelaksana": "Admin VIKIE",
                "kategori": "tambah_pengguna",
                "aksi": "Tambah Mahasiswa",
                "rincian": "Detail log",
                "status": "sukses",
                "entitas": "pengguna",
                "entitas_id": USER_MHS_1,
                "detail": {"action": "create_user", "actor_email": "admin@vikie.local"},
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        )
        logs = repo._fetch_audit_logs_sync(limit=10)
        assert len(logs) == 1
        assert logs[0]["id"] == "log-db-1"
        assert logs[0]["action"] == "create_user"
        assert logs[0]["actor_email"] == "admin@vikie.local"

        # DB error falls back to in-memory _ADMIN_AUDIT_LOGS
        orig_table = fake_supabase.table
        fake_supabase.table = lambda _name: (_ for _ in ()).throw(RuntimeError("db down"))  # type: ignore[method-assign]
        try:
            fallback_logs = repo._fetch_audit_logs_sync(limit=5)
            assert isinstance(fallback_logs, list)
        finally:
            fake_supabase.table = orig_table  # type: ignore[method-assign]

    def test_check_service_health_sync_all_branches(
        self,
        fake_supabase: FakeSupabaseClient,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        repo = SupabaseAdminRepository(fake_supabase)

        def _set_settings(
            *,
            gemini: str = "gem-key",
            groq: str = "groq-key",
            el_enabled: bool = True,
            el_key: str = "el-key",
        ) -> None:
            fake_settings = SimpleNamespace(
                GEMINI_API_KEY=gemini,
                GEMINI_MODEL="gemini-2.5-flash",
                GROQ_API_KEY=groq,
                ELEVENLABS_ENABLED=el_enabled,
                resolved_elevenlabs_api_key=el_key,
            )
            monkeypatch.setattr(admin_repo, "settings", fake_settings)

        # 1. Quota remaining > 0
        _set_settings()
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: _FakeUrlopenResp(
                json.dumps({"character_count": 2000, "character_limit": 10000}).encode()
            ),
        )
        h1 = repo._check_service_health_sync()
        assert h1["database"]["ok"] is True
        assert h1["auth_admin"]["ok"] is True
        assert h1["patient_tts"]["ok"] is True
        assert "8.000 / 10.000" in h1["patient_tts"]["detail"]

        # 2. Quota exhausted (0 remaining)
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: _FakeUrlopenResp(
                json.dumps({"character_count": 10000, "character_limit": 10000}).encode()
            ),
        )
        h2 = repo._check_service_health_sync()
        assert h2["patient_tts"]["ok"] is False
        assert "habis" in h2["patient_tts"]["detail"].lower()

        # 3. Limit == 0 -> ok
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: _FakeUrlopenResp(json.dumps({}).encode()),
        )
        assert repo._check_service_health_sync()["patient_tts"]["ok"] is True

        # 4. HTTP 401 with missing_permissions -> scoped key ok
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: (_ for _ in ()).throw(
                _make_http_error(401, b'{"detail":{"status":"missing_permissions"}}')
            ),
        )
        assert repo._check_service_health_sync()["patient_tts"]["ok"] is True

        # 5. HTTP 401 invalid key -> not ok
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: (_ for _ in ()).throw(_make_http_error(401, b"invalid key")),
        )
        assert repo._check_service_health_sync()["patient_tts"]["ok"] is False

        # 6. HTTP 403 -> ok
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: (_ for _ in ()).throw(_make_http_error(403, b"forbidden")),
        )
        assert repo._check_service_health_sync()["patient_tts"]["ok"] is True

        # 7. HTTP 500 -> ok with HTTP 500 detail
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: (_ for _ in ()).throw(_make_http_error(500, b"err")),
        )
        h7 = repo._check_service_health_sync()
        assert h7["patient_tts"]["ok"] is True
        assert "HTTP 500" in h7["patient_tts"]["detail"]

        # 8. Generic network exception
        monkeypatch.setattr(
            admin_repo.url_request,
            "urlopen",
            lambda _req, timeout=4: (_ for _ in ()).throw(TimeoutError("network down")),
        )
        h8 = repo._check_service_health_sync()
        assert h8["patient_tts"]["ok"] is True
        assert "belum dapat dicek" in h8["patient_tts"]["detail"]

        # 9. ElevenLabs disabled + DB error + Auth error
        _set_settings(el_enabled=False, gemini="", groq="")
        bad_db = SimpleNamespace(
            table=lambda _n: (_ for _ in ()).throw(RuntimeError("db unreachable")),
            auth=SimpleNamespace(
                admin=SimpleNamespace(
                    list_users=lambda **_kw: (_ for _ in ()).throw(RuntimeError("auth err"))
                )
            ),
        )
        h9 = SupabaseAdminRepository(bad_db)._check_service_health_sync()
        assert h9["database"]["ok"] is False
        assert h9["auth_admin"]["ok"] is False
        assert h9["ai_evaluator"]["ok"] is False
        assert h9["speech_stt"]["ok"] is False
        assert h9["patient_tts"]["ok"] is False
        assert "dinonaktifkan" in h9["patient_tts"]["detail"].lower()

    def test_import_users_sync_valid_and_error_rows_csv_and_xlsx(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseAdminRepository(fake_supabase)
        actor = {"id": USER_ADMIN_1, "nama_lengkap": "Admin VIKIE", "email": "admin@vikie.local"}

        csv_text = "\n".join(
            [
                "nama_lengkap,npm,email,tanggal_lahir,kode_kelas",
                # Valid row
                "Rina Baru,260110220050,rina.baru@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Duplicate email within file
                "Rina DupEmail,260110220051,rina.baru@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Duplicate NPM within file
                "Rina DupNpm,260110220050,rina.other@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Blank name
                ",260110220052,noname@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Blank NPM
                "Tanpa NPM,,nonpm@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Non-mail.unpad.ac.id domain
                "Wrong Domain,260110220053,wrong@gmail.com,2004-07-01,KIE-A",
                # Missing kode_kelas
                "Tanpa Kelas,260110220054,nokelas@mail.unpad.ac.id,2004-07-01,",
                # Uses nama_kelas instead of kode_kelas
                "Pakai Nama Kelas,260110220055,namakelas@mail.unpad.ac.id,2004-07-01,Kelas KIE A",
                # Unknown kode_kelas
                "Kelas Gaib,260110220056,gaib@mail.unpad.ac.id,2004-07-01,UNKNOWN",
                # Archived kelas
                "Kelas Arsip,260110220057,arsip@mail.unpad.ac.id,2004-07-01,KIE-ARSIP",
                # Existing email in DB
                "Dup DB Email,260110220058,budi22001@mail.unpad.ac.id,2004-07-01,KIE-A",
                # Existing NPM in DB
                "Dup DB NPM,260110220001,uniq.npm@mail.unpad.ac.id,2004-07-01,KIE-A",
            ]
        ).encode("utf-8")

        # Dry run
        dry_res = repo._import_users_sync(
            role="mahasiswa",
            filename="mhs.csv",
            content=csv_text,
            dry_run=True,
            actor=actor,
        )
        assert dry_res["dry_run"] is True
        assert dry_res["berhasil"] == 1
        assert dry_res["gagal"] == 11
        assert len(dry_res["preview_rows"]) == 12

        # Real commit
        real_res = repo._import_users_sync(
            role="mahasiswa",
            filename="mhs.csv",
            content=csv_text,
            dry_run=False,
            actor=actor,
        )
        assert real_res["berhasil"] == 1
        assert real_res["gagal"] == 11
        assert any(u["email"] == "rina.baru@mail.unpad.ac.id" for u in fake_supabase.tables["pengguna"])

        # Valid XLSX import for dosen
        shared = ["nama_lengkap", "nip_nidn", "email", "tanggal_lahir", "Dr. Baru", "dr.baru@mail.unpad.ac.id"]
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet><sheetData>'
            '<row r="1">'
            '<c r="A1" t="s"><v>0</v></c>'
            '<c r="B1" t="s"><v>1</v></c>'
            '<c r="C1" t="s"><v>2</v></c>'
            '<c r="D1" t="s"><v>3</v></c>'
            '</row>'
            '<row r="2">'
            '<c r="A2" t="s"><v>4</v></c>'
            '<c r="B2" t="n"><v>198505052010011005</v></c>'
            '<c r="C2" t="s"><v>5</v></c>'
            '<c r="D2" t="inlineStr"><is><t>1985-05-05</t></is></c>'
            '</row>'
            '</sheetData></worksheet>'
        )
        xlsx_bytes = _build_minimal_xlsx(shared, sheet_xml)
        dosen_res = repo._import_users_sync(
            role="dosen",
            filename="dosen.xlsx",
            content=xlsx_bytes,
            dry_run=False,
            actor=actor,
        )
        assert dosen_res["berhasil"] == 1
        assert dosen_res["gagal"] == 0

        # Invalid role & empty file errors
        with pytest.raises(ValueError, match="Parameter role"):
            repo._import_users_sync(role="admin", filename="a.csv", content=csv_text, dry_run=True, actor=actor)
        with pytest.raises(ValueError, match="kosong"):
            repo._import_users_sync(role="mahasiswa", filename="empty.csv", content=b"nama_lengkap,npm\n", dry_run=True, actor=actor)


# ---------------------------------------------------------------------------
# FastAPI Router error & success branch tests for admin.py
# ---------------------------------------------------------------------------


class TestAdminRouterBranches:
    def test_update_admin_user_branches(self, client: TestClient) -> None:
        headers = auth_header(TOKEN_ADMIN)

        # 404 not found
        r404 = client.put(
            "/api/admin/users/non-existent-id",
            json={"nama_lengkap": "Test"},
            headers=headers,
        )
        assert r404.status_code == 404

        # 400 no changes
        r400 = client.put(
            f"/api/admin/users/{USER_MHS_1}",
            json={},
            headers=headers,
        )
        assert r400.status_code == 400

        # 400 invalid email domain for mahasiswa
        r400_email = client.put(
            f"/api/admin/users/{USER_MHS_1}",
            json={"email": "budi@gmail.com"},
            headers=headers,
        )
        assert r400_email.status_code == 400

        # 200 success
        r200 = client.put(
            f"/api/admin/users/{USER_MHS_1}",
            json={"nama_lengkap": "Budi Updated Route", "tanggal_lahir": "2004-05-15"},
            headers=headers,
        )
        assert r200.status_code == 200
        assert r200.json()["nama_lengkap"] == "Budi Updated Route"

    def test_reset_admin_user_password_branches(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ) -> None:
        headers = auth_header(TOKEN_ADMIN)

        # 404 user not found
        assert client.post("/api/admin/users/missing-id/reset-password", headers=headers).status_code == 404

        # 400 cannot reset admin password
        assert client.post(f"/api/admin/users/{USER_ADMIN_1}/reset-password", headers=headers).status_code == 400

        # 400 missing tanggal_lahir
        for u in fake_supabase.tables["pengguna"]:
            if u["id"] == USER_MHS_2:
                u["tanggal_lahir"] = None
        assert client.post(f"/api/admin/users/{USER_MHS_2}/reset-password", headers=headers).status_code == 400

        # 200 success with override tanggal_lahir
        r200 = client.post(
            f"/api/admin/users/{USER_MHS_2}/reset-password",
            json={"tanggal_lahir": "2004-08-20"},
            headers=headers,
        )
        assert r200.status_code == 200
        assert r200.json()["must_change_password"] is True

    def test_toggle_admin_user_status_branches(self, client: TestClient) -> None:
        headers = auth_header(TOKEN_ADMIN)

        assert client.patch("/api/admin/users/missing/status", json={"is_active": False}, headers=headers).status_code == 404
        assert client.patch(f"/api/admin/users/{USER_ADMIN_1}/status", json={"is_active": False}, headers=headers).status_code == 400

        r200 = client.patch(
            f"/api/admin/users/{USER_MHS_1}/status",
            json={"is_active": False},
            headers=headers,
        )
        assert r200.status_code == 200
        assert r200.json()["is_active"] is False

    def test_class_endpoints_error_and_success_branches(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ) -> None:
        headers = auth_header(TOKEN_ADMIN)

        # create_admin_class: 400 invalid lecturer ID
        r_bad_lec = client.post(
            "/api/admin/classes",
            json={
                "nama_kelas": "Kelas Z",
                "tahun_ajaran": "2026/2027",
                "lecturers": [{"id_dosen": USER_MHS_1}],
            },
            headers=headers,
        )
        assert r_bad_lec.status_code == 400

        # create_admin_class: 201 with auto-generated code
        r_create = client.post(
            "/api/admin/classes",
            json={
                "nama_kelas": "Kelas E",
                "tahun_ajaran": "2026/2027",
                "lecturers": [],
            },
            headers=headers,
        )
        assert r_create.status_code == 201
        new_class_id = r_create.json()["id"]
        assert r_create.json()["kode_kelas"] == "E2026"

        # update_admin_class: 404 & 400 (no changes) & 200
        assert client.put("/api/admin/classes/missing", json={"nama_kelas": "X"}, headers=headers).status_code == 404
        assert client.put(f"/api/admin/classes/{new_class_id}", json={}, headers=headers).status_code == 400
        r_upd = client.put(
            f"/api/admin/classes/{new_class_id}",
            json={"nama_kelas": "Kelas Baru E2", "kode_kelas": "E2-2026", "status": "arsip"},
            headers=headers,
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["status"] == "arsip"

        # set_admin_class_status: 404 & 200 restore to aktif
        assert client.patch("/api/admin/classes/missing/status", json={"status": "arsip"}, headers=headers).status_code == 404
        r_st = client.patch(
            f"/api/admin/classes/{new_class_id}/status",
            json={"status": "aktif"},
            headers=headers,
        )
        assert r_st.status_code == 200
        assert r_st.json()["is_active"] is True

        # plot_admin_class_lecturers: 404, 400 invalid lecturer, 200 valid
        assert client.put(
            "/api/admin/classes/missing/lecturers",
            json={"lecturers": [{"id_dosen": USER_DOSEN_1}]},
            headers=headers,
        ).status_code == 404
        assert client.put(
            f"/api/admin/classes/{new_class_id}/lecturers",
            json={"lecturers": [{"id_dosen": USER_MHS_1}]},
            headers=headers,
        ).status_code == 400
        r_plot = client.put(
            f"/api/admin/classes/{new_class_id}/lecturers",
            json={"lecturers": [{"id_dosen": USER_DOSEN_1}, {"id_dosen": USER_DOSEN_2}]},
            headers=headers,
        )
        assert r_plot.status_code == 200
        assert r_plot.json()["total_dosen"] == 2

        # update_admin_class_members: 404, 400 invalid member, 400 archived class, 200 valid
        assert client.put(
            "/api/admin/classes/missing/members",
            json={"mahasiswa_ids": [USER_MHS_1]},
            headers=headers,
        ).status_code == 404
        assert client.put(
            f"/api/admin/classes/{new_class_id}/members",
            json={"mahasiswa_ids": [USER_DOSEN_1]},
            headers=headers,
        ).status_code == 400
        assert client.put(
            f"/api/admin/classes/{KELAS_ARSIP_3}/members",
            json={"mahasiswa_ids": [USER_MHS_1]},
            headers=headers,
        ).status_code == 400
        r_mem = client.put(
            f"/api/admin/classes/{new_class_id}/members",
            json={"mahasiswa_ids": [USER_MHS_1]},
            headers=headers,
        )
        assert r_mem.status_code == 200
        assert r_mem.json()["total_mahasiswa"] == 1

        # delete_admin_class: 404, 409 conflict (has lecturers & members), then clear & 200 delete
        assert client.delete("/api/admin/classes/missing", headers=headers).status_code == 404
        assert client.delete(f"/api/admin/classes/{new_class_id}", headers=headers).status_code == 409

        # Clear lecturers and members so class can be deleted cleanly
        client.put(f"/api/admin/classes/{new_class_id}/lecturers", json={"lecturers": []}, headers=headers)
        client.put(f"/api/admin/classes/{new_class_id}/members", json={"mahasiswa_ids": []}, headers=headers)
        r_del = client.delete(f"/api/admin/classes/{new_class_id}", headers=headers)
        assert r_del.status_code == 200
        assert r_del.json()["deleted"] is True

    def test_overview_audit_and_import_route_errors(
        self,
        client: TestClient,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        headers = auth_header(TOKEN_ADMIN)
        monkeypatch.setattr(
            admin_repo,
            "settings",
            SimpleNamespace(
                GEMINI_API_KEY="k",
                GEMINI_MODEL="gemini-2.5-flash",
                GROQ_API_KEY="k",
                ELEVENLABS_ENABLED=False,
                resolved_elevenlabs_api_key="",
            ),
        )

        r_ov = client.get("/api/admin/overview", headers=headers)
        assert r_ov.status_code == 200
        assert "kpi" in r_ov.json()

        r_au = client.get("/api/admin/audit", headers=headers)
        assert r_au.status_code == 200
        assert "health" in r_au.json()

        # Empty upload -> 400
        r_empty = client.post(
            "/api/admin/users/import",
            data={"role": "mahasiswa", "dry_run": "true"},
            files={"file": ("empty.csv", b"", "text/csv")},
            headers=headers,
        )
        assert r_empty.status_code == 400
