"""Shared pytest fixtures, in-memory Supabase mock, auth tokens, and sample payloads for VIKIE backend tests."""

from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
import uuid

from fastapi.testclient import TestClient
import pytest

from app.core.auth import AuthenticatedUser
import app.main as main_module
from app.services.simulation.tts_service import TTSAlignmentData, TTSResult


# =========================================================================
# MOCK TOKENS & STANDARD IDS
# =========================================================================
TOKEN_MAHASISWA = "token-mahasiswa-aktif"
TOKEN_MAHASISWA_LAIN = "token-mahasiswa-lain"
TOKEN_MAHASISWA_NONAKTIF = "token-mahasiswa-nonaktif"
TOKEN_DOSEN = "token-dosen-aktif"
TOKEN_DOSEN_LAIN = "token-dosen-lain"
TOKEN_DOSEN_NONAKTIF = "token-dosen-nonaktif"
TOKEN_ADMIN = "token-admin-aktif"
TOKEN_ADMIN_NONAKTIF = "token-admin-nonaktif"
TOKEN_NO_PROFILE = "token-no-profile"
TOKEN_INVALID = "token-invalid-expired"

USER_MHS_1 = "11111111-1111-4111-8111-111111111101"
AUTH_MHS_1 = "aaaa1111-1111-4111-8111-111111111101"

USER_MHS_2 = "11111111-1111-4111-8111-111111111102"
AUTH_MHS_2 = "aaaa1111-1111-4111-8111-111111111102"

USER_MHS_INACTIVE = "11111111-1111-4111-8111-111111111103"
AUTH_MHS_INACTIVE = "aaaa1111-1111-4111-8111-111111111103"

USER_DOSEN_1 = "22222222-2222-4222-8222-222222222201"
AUTH_DOSEN_1 = "bbbb2222-2222-4222-8222-222222222201"

USER_DOSEN_2 = "22222222-2222-4222-8222-222222222202"
AUTH_DOSEN_2 = "bbbb2222-2222-4222-8222-222222222202"

USER_DOSEN_INACTIVE = "22222222-2222-4222-8222-222222222203"
AUTH_DOSEN_INACTIVE = "bbbb2222-2222-4222-8222-222222222203"

USER_ADMIN_1 = "33333333-3333-4333-8333-333333333301"
AUTH_ADMIN_1 = "cccc3333-3333-4333-8333-333333333301"

USER_ADMIN_INACTIVE = "33333333-3333-4333-8333-333333333302"
AUTH_ADMIN_INACTIVE = "cccc3333-3333-4333-8333-333333333302"

AUTH_NO_PROFILE = "dddd4444-4444-4444-8444-444444444401"

KELAS_AKTIF_1 = "44444444-4444-4444-8444-444444444401"
KELAS_LAIN_2 = "44444444-4444-4444-8444-444444444402"
KELAS_ARSIP_3 = "44444444-4444-4444-8444-444444444403"

SKENARIO_WARFARIN_ID = "55555555-5555-4555-8555-555555555501"
SKENARIO_AKUT_ID = "55555555-5555-4555-8555-555555555502"
TUGAS_AKTIF_1 = "66666666-6666-4666-8666-666666666601"


# =========================================================================
# IN-MEMORY SUPABASE MOCK
# =========================================================================
class FakeResponse:
    def __init__(self, data: list[dict[str, Any]] | None = None, count: int | None = None) -> None:
        self.data = data if data is not None else []
        self.count = count if count is not None else len(self.data)


class FakeTableQuery:
    def __init__(self, tables: dict[str, list[dict[str, Any]]], table_name: str) -> None:
        self._tables = tables
        self._table_name = table_name
        self._op: str = "select"
        self._payload: Any = None
        self._on_conflict: str | None = None
        self._filters: list[tuple[str, str, Any]] = []
        self._orders: list[tuple[str, bool, bool]] = []
        self._limit: int | None = None

    def select(self, *_args: Any, **_kwargs: Any) -> "FakeTableQuery":
        self._op = "select"
        return self

    def insert(self, payload: dict[str, Any] | list[dict[str, Any]]) -> "FakeTableQuery":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict[str, Any]) -> "FakeTableQuery":
        self._op = "update"
        self._payload = payload
        return self

    def upsert(self, payload: dict[str, Any] | list[dict[str, Any]], on_conflict: str | None = None) -> "FakeTableQuery":
        self._op = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
        return self

    def delete(self) -> "FakeTableQuery":
        self._op = "delete"
        return self

    def eq(self, col: str, val: Any) -> "FakeTableQuery":
        self._filters.append(("eq", col, val))
        return self

    def neq(self, col: str, val: Any) -> "FakeTableQuery":
        self._filters.append(("neq", col, val))
        return self

    def in_(self, col: str, vals: list[Any]) -> "FakeTableQuery":
        self._filters.append(("in", col, list(vals)))
        return self

    def is_(self, col: str, val: Any) -> "FakeTableQuery":
        self._filters.append(("is", col, val))
        return self

    def ilike(self, col: str, pattern: str) -> "FakeTableQuery":
        self._filters.append(("ilike", col, pattern))
        return self

    def order(self, col: str, desc: bool = False, nullsfirst: bool = False) -> "FakeTableQuery":
        self._orders.append((col, desc, nullsfirst))
        return self

    def limit(self, n: int) -> "FakeTableQuery":
        self._limit = n
        return self

    def range(self, start: int, end: int) -> "FakeTableQuery":
        self._limit = max(0, end - start + 1)
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        for op, col, val in self._filters:
            rv = row.get(col)
            if op == "eq":
                if rv != val:
                    return False
            elif op == "neq":
                if rv == val:
                    return False
            elif op == "in":
                if rv not in val:
                    return False
            elif op == "is":
                if val == "null" and rv is not None:
                    return False
            elif op == "ilike":
                needle = str(val or "").replace("%", "").lower()
                if needle not in str(rv or "").lower():
                    return False
        return True

    def execute(self) -> FakeResponse:
        rows = self._tables.setdefault(self._table_name, [])
        now_iso = datetime.now(timezone.utc).isoformat()

        if self._op == "select":
            matched = [copy.deepcopy(r) for r in rows if self._matches(r)]
            for col, desc, nullsfirst in reversed(self._orders):
                non_null = [r for r in matched if r.get(col) is not None]
                nulls = [r for r in matched if r.get(col) is None]
                non_null.sort(key=lambda r: r.get(col), reverse=desc)
                matched = (nulls + non_null) if nullsfirst else (non_null + nulls)
            if self._limit is not None:
                matched = matched[: self._limit]
            return FakeResponse(matched)

        if self._op == "insert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            inserted: list[dict[str, Any]] = []
            for item in items:
                rec = copy.deepcopy(item)
                rec.setdefault("id", str(uuid.uuid4()))
                rec.setdefault("created_at", now_iso)
                if self._table_name == "sesi_simulasi":
                    rec.setdefault("waktu_mulai", now_iso)
                rows.append(rec)
                inserted.append(copy.deepcopy(rec))
            return FakeResponse(inserted)

        if self._op == "update":
            updated: list[dict[str, Any]] = []
            for r in rows:
                if self._matches(r):
                    r.update(copy.deepcopy(self._payload))
                    r.setdefault("updated_at", now_iso)
                    updated.append(copy.deepcopy(r))
            return FakeResponse(updated)

        if self._op == "upsert":
            items = self._payload if isinstance(self._payload, list) else [self._payload]
            conflict_cols = [
                c.strip() for c in (self._on_conflict or "id").split(",") if c.strip()
            ]
            saved: list[dict[str, Any]] = []
            for item in items:
                rec = copy.deepcopy(item)
                existing = None
                for r in rows:
                    if all(r.get(c) is not None and r.get(c) == rec.get(c) for c in conflict_cols):
                        existing = r
                        break
                if existing is not None:
                    existing.update(rec)
                    saved.append(copy.deepcopy(existing))
                else:
                    rec.setdefault("id", str(uuid.uuid4()))
                    rec.setdefault("created_at", now_iso)
                    rows.append(rec)
                    saved.append(copy.deepcopy(rec))
            return FakeResponse(saved)

        if self._op == "delete":
            kept: list[dict[str, Any]] = []
            deleted: list[dict[str, Any]] = []
            for r in rows:
                if self._matches(r):
                    deleted.append(copy.deepcopy(r))
                else:
                    kept.append(r)
            self._tables[self._table_name] = kept
            return FakeResponse(deleted)

        return FakeResponse([])


class FakeAuthAdmin:
    def __init__(self) -> None:
        self.users: dict[str, dict[str, Any]] = {}

    def list_users(self, page: int = 1, per_page: int = 1) -> list[dict[str, Any]]:
        return list(self.users.values())[:per_page]

    def create_user(self, payload: dict[str, Any]) -> SimpleNamespace:
        email = str(payload.get("email") or "").lower()
        for u in self.users.values():
            if str(u.get("email") or "").lower() == email:
                raise RuntimeError("User already been registered")
        uid = str(uuid.uuid4())
        user_obj = {"id": uid, **payload}
        self.users[uid] = user_obj
        return SimpleNamespace(user=SimpleNamespace(id=uid, email=email))

    def update_user_by_id(self, uid: str, payload: dict[str, Any]) -> SimpleNamespace:
        rec = self.users.setdefault(uid, {"id": uid})
        rec.update(payload)
        return SimpleNamespace(user=SimpleNamespace(**{**rec, "id": uid}))

    def delete_user(self, uid: str) -> None:
        self.users.pop(uid, None)


class FakeAuth:
    def __init__(self, token_map: dict[str, str]) -> None:
        self.token_map = dict(token_map)
        self.admin = FakeAuthAdmin()

    def get_user(self, token: str) -> SimpleNamespace:
        uid = self.token_map.get(token)
        if not uid:
            raise RuntimeError("Invalid or expired JWT")
        return SimpleNamespace(user=SimpleNamespace(id=uid))


class FakeSupabaseClient:
    """In-memory mock Supabase client for fast, deterministic offline unit & integration tests."""

    def __init__(
        self,
        tables: dict[str, list[dict[str, Any]]] | None = None,
        token_map: dict[str, str] | None = None,
    ) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = copy.deepcopy(tables or {})
        self.auth = FakeAuth(token_map or {})

    def table(self, name: str) -> FakeTableQuery:
        return FakeTableQuery(self.tables, name)


# =========================================================================
# SAMPLE DATA BUILDERS
# =========================================================================
def build_sample_warfarin_scenario() -> dict[str, Any]:
    return {
        "id": SKENARIO_WARFARIN_ID,
        "kode_skenario": "SW-01",
        "versi": "1.0",
        "status_rilis": "rilis",
        "judul": "Swamedikasi Nyeri Lutut & Interaksi Warfarin",
        "jenis": "swamedikasi",
        "fokus_kie": "Deteksi DDI NSAID-Warfarin",
        "memuat_ddi": True,
        "interaksi_ditanam": {"obat_a": "Ibuprofen", "obat_b": "Warfarin", "risiko": "Perdarahan"},
        "bobot_komunikasi": 20,
        "bobot_konten": 80,
        "mode_rilis": ["mandiri", "praktikum"],
        "kalimat_pembuka": "Halo Apoteker, lutut saya nyeri sejak kemarin, mau beli ibuprofen dong.",
        "riwayat_alergi": "Tidak ada alergi obat",
        "obat_lain_suplemen": ["Warfarin 2 mg 1x1"],
        "kondisi_penyerta": "Fibrilasi atrium",
        "profil_pasien": {
            "nama_pasien": "Pak Budi",
            "kategori_usia": "Lansia",
            "jenis_kelamin": "Laki-laki",
            "peran_komunikasi": "Pasien",
            "gaya_bicara": "Ramah",
            "literasi_kesehatan": "Sedang",
            "kategori_khusus": [],
        },
        "data_klinis_khusus": {
            "swamedikasi": {
                "u_durasi": "Sejak 2 hari lalu",
                "u_pemicu": "Banyak berjalan",
                "u_keparahan": "Sedang",
                "obat_diminta": "Ibuprofen",
            }
        },
        "konfigurasi_pemicu": {
            "informasi_kunci": [
                {"kode": "IK-01", "hal": "Minum obat pengencer darah warfarin setiap hari", "mode": "Bila Ditanya"},
            ],
            "isyarat_emosi": [
                {"kode": "CUE-01", "jenis": "Jelas", "kapan": "Saat bahas nyeri", "kalimat": "Saya takut lambung saya perih kalau salah obat."},
            ],
            "probe_bingung": [
                {"kode": "PRB-01", "sifat": "Wajib", "kapan": "Setelah aturan pakai", "kalimat": "Jadi diminumnya berapa kali sehari ya?"},
            ],
        },
        "kunci_konten": {
            "butir": [
                {"id": "K-01", "kategori": "Prosedur", "butir": "Menanyakan sejak kapan nyeri", "bobot": 2},
                {"id": "K-02", "kategori": "Prosedur", "butir": "Menanyakan obat lain", "bobot": 3},
                {"id": "K-03", "kategori": "Prosedur", "butir": "Menanyakan alergi", "bobot": 3},
                {"id": "K-04", "kategori": "Penanganan DDI", "butir": "Mendeteksi interaksi ibuprofen-warfarin", "bobot": 3},
                {"id": "K-05", "kategori": "Penanganan DDI", "butir": "Keputusan akhir aman", "bobot": 3},
                {"id": "K-06", "kategori": "Kelengkapan", "butir": "Aturan pakai alternatif", "bobot": 2},
                {"id": "K-07", "kategori": "Kelengkapan", "butir": "Tanda bahaya dan kapan ke dokter", "bobot": 2},
                {"id": "K-08", "kategori": "Kelengkapan", "butir": "Penyimpanan obat", "bobot": 1},
            ]
        },
        "kesalahan_kritis": {
            "butir": [
                {
                    "id": "KK-01",
                    "judul": "Merekomendasikan ibuprofen tanpa menyebut interaksi",
                    "kategori": "Penanganan DDI",
                    "poin": 25,
                    "koreksi": True,
                    "koreksi_maks_giliran": 2,
                    "butir_terkait": ["K-04", "K-05"],
                },
                {
                    "id": "KK-02",
                    "judul": "Merekomendasikan obat sebelum riwayat obat dan alergi ditanya",
                    "kategori": "Prosedur",
                    "poin": 25,
                    "koreksi": False,
                    "koreksi_maks_giliran": 0,
                    "butir_terkait": [],
                },
            ]
        },
        "kamus_tambahan": [
            {"istilah": "antikoagulan", "padanan": "pengencer darah"},
        ],
    }


def build_sample_akut_scenario() -> dict[str, Any]:
    return {
        "id": SKENARIO_AKUT_ID,
        "kode_skenario": "RA-01",
        "versi": "1.0",
        "status_rilis": "rilis",
        "judul": "Resep Akut Amoksisilin",
        "jenis": "resep_akut",
        "memuat_ddi": False,
        "bobot_komunikasi": 20,
        "bobot_konten": 80,
        "mode_rilis": ["mandiri", "praktikum"],
        "kalimat_pembuka": "",
        "profil_pasien": {
            "nama_pasien": "Ibu Sari",
            "kategori_usia": "Dewasa",
            "jenis_kelamin": "Perempuan",
            "peran_komunikasi": "Pasien",
        },
        "data_klinis_khusus": {
            "resep_akut": {
                "obat": "Amoksisilin 500 mg",
                "signa": "3x1 sesudah makan",
                "jumlah": "15 kapsul",
                "poli": "Poli Umum",
            }
        },
        "konfigurasi_pemicu": {},
    }


def build_default_tables() -> dict[str, list[dict[str, Any]]]:
    now = datetime.now(timezone.utc)
    future_deadline = (now + timedelta(days=7)).isoformat()
    return {
        "pengguna": [
            {
                "id": USER_MHS_1,
                "auth_user_id": AUTH_MHS_1,
                "nama_lengkap": "Budi Mahasiswa",
                "nomor_induk": "260110220001",
                "email": "budi22001@mail.unpad.ac.id",
                "peran": "mahasiswa",
                "id_kelas": KELAS_AKTIF_1,
                "tanggal_lahir": "2004-05-12",
                "must_change_password": False,
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_MHS_2,
                "auth_user_id": AUTH_MHS_2,
                "nama_lengkap": "Citra Mahasiswa",
                "nomor_induk": "260110220002",
                "email": "citra22002@mail.unpad.ac.id",
                "peran": "mahasiswa",
                "id_kelas": KELAS_LAIN_2,
                "tanggal_lahir": "2004-08-20",
                "must_change_password": True,
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_MHS_INACTIVE,
                "auth_user_id": AUTH_MHS_INACTIVE,
                "nama_lengkap": "Dedi Nonaktif",
                "nomor_induk": "260110220003",
                "email": "dedi22003@mail.unpad.ac.id",
                "peran": "mahasiswa",
                "id_kelas": KELAS_AKTIF_1,
                "tanggal_lahir": "2004-01-10",
                "must_change_password": False,
                "is_active": False,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_DOSEN_1,
                "auth_user_id": AUTH_DOSEN_1,
                "nama_lengkap": "Dr. Ani Dosen",
                "nomor_induk": "198001012005012001",
                "email": "ani.dosen@mail.unpad.ac.id",
                "peran": "dosen",
                "id_kelas": None,
                "tanggal_lahir": "1980-01-01",
                "must_change_password": False,
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_DOSEN_2,
                "auth_user_id": AUTH_DOSEN_2,
                "nama_lengkap": "Dr. Eko Dosen",
                "nomor_induk": "198202022006011002",
                "email": "eko.dosen@mail.unpad.ac.id",
                "peran": "dosen",
                "id_kelas": None,
                "tanggal_lahir": "1982-02-02",
                "must_change_password": False,
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_DOSEN_INACTIVE,
                "auth_user_id": AUTH_DOSEN_INACTIVE,
                "nama_lengkap": "Dr. Nonaktif",
                "nomor_induk": "198303032007011003",
                "email": "nonaktif.dosen@mail.unpad.ac.id",
                "peran": "dosen",
                "id_kelas": None,
                "tanggal_lahir": "1983-03-03",
                "must_change_password": False,
                "is_active": False,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_ADMIN_1,
                "auth_user_id": AUTH_ADMIN_1,
                "nama_lengkap": "Admin VIKIE",
                "nomor_induk": "ADM-001",
                "email": "admin@vikie.local",
                "peran": "admin",
                "id_kelas": None,
                "tanggal_lahir": "1990-01-01",
                "must_change_password": False,
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": USER_ADMIN_INACTIVE,
                "auth_user_id": AUTH_ADMIN_INACTIVE,
                "nama_lengkap": "Admin Nonaktif",
                "nomor_induk": "ADM-002",
                "email": "admin2@vikie.local",
                "peran": "admin",
                "id_kelas": None,
                "tanggal_lahir": "1990-02-02",
                "must_change_password": False,
                "is_active": False,
                "created_at": now.isoformat(),
            },
        ],
        "kelas": [
            {
                "id": KELAS_AKTIF_1,
                "nama_kelas": "Kelas KIE A",
                "kode_kelas": "KIE-A",
                "tahun_ajaran": "2026/2027",
                "id_dosen": USER_DOSEN_1,
                "status": "aktif",
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": KELAS_LAIN_2,
                "nama_kelas": "Kelas KIE B",
                "kode_kelas": "KIE-B",
                "tahun_ajaran": "2026/2027",
                "id_dosen": USER_DOSEN_2,
                "status": "aktif",
                "is_active": True,
                "created_at": now.isoformat(),
            },
            {
                "id": KELAS_ARSIP_3,
                "nama_kelas": "Kelas Arsip",
                "kode_kelas": "KIE-ARSIP",
                "tahun_ajaran": "2025/2026",
                "id_dosen": USER_DOSEN_1,
                "status": "arsip",
                "is_active": False,
                "created_at": now.isoformat(),
            },
        ],
        "dosen_kelas": [
            {"id": "dk-1", "id_kelas": KELAS_AKTIF_1, "id_dosen": USER_DOSEN_1, "peran": "dosen"},
            {"id": "dk-2", "id_kelas": KELAS_LAIN_2, "id_dosen": USER_DOSEN_2, "peran": "dosen"},
        ],
        "anggota_kelas": [
            {"id": "ak-1", "id_kelas": KELAS_AKTIF_1, "id_mahasiswa": USER_MHS_1},
            {"id": "ak-2", "id_kelas": KELAS_LAIN_2, "id_mahasiswa": USER_MHS_2},
        ],
        "skenario_praktikum": [
            build_sample_warfarin_scenario(),
            build_sample_akut_scenario(),
        ],
        "tugas_praktikum": [
            {
                "id": TUGAS_AKTIF_1,
                "id_kelas": KELAS_AKTIF_1,
                "id_skenario": SKENARIO_WARFARIN_ID,
                "id_dosen_penugasan": USER_DOSEN_1,
                "deadline": future_deadline,
                "status": "Aktif",
                "izinkan_terlambat": False,
                "penalti_terlambat": 5,
                "penalti_overtime_simulasi": 3,
                "penalti_overtime_dokumentasi": 3,
                "maks_durasi_simulasi_menit": 10,
                "maks_durasi_dokumentasi_menit": 3,
                "created_at": now.isoformat(),
            }
        ],
        "sesi_simulasi": [],
        "transkrip_dialog": [],
        "rapor_penilaian": [],
        "dokumentasi_konseling": [],
        "penilaian_dokumentasi": [],
        "kamus_istilah_umum": [
            {
                "id": "km-1",
                "kelompok": "umum",
                "istilah": "hepatotoksik",
                "variasi_ejaan": ["hepatotoksik"],
                "padanan_awam": ["merusak hati", "gangguan hati", "racun hati"],
                "aktif": True,
            }
        ],
        "log_audit": [],
    }


def build_default_token_map() -> dict[str, str]:
    return {
        TOKEN_MAHASISWA: AUTH_MHS_1,
        TOKEN_MAHASISWA_LAIN: AUTH_MHS_2,
        TOKEN_MAHASISWA_NONAKTIF: AUTH_MHS_INACTIVE,
        TOKEN_DOSEN: AUTH_DOSEN_1,
        TOKEN_DOSEN_LAIN: AUTH_DOSEN_2,
        TOKEN_DOSEN_NONAKTIF: AUTH_DOSEN_INACTIVE,
        TOKEN_ADMIN: AUTH_ADMIN_1,
        TOKEN_ADMIN_NONAKTIF: AUTH_ADMIN_INACTIVE,
        TOKEN_NO_PROFILE: AUTH_NO_PROFILE,
    }


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def fake_supabase() -> FakeSupabaseClient:
    return FakeSupabaseClient(
        tables=build_default_tables(),
        token_map=build_default_token_map(),
    )


@pytest.fixture
def client(fake_supabase: FakeSupabaseClient, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """FastAPI TestClient dengan Supabase in-memory (tanpa koneksi jaringan nyata)."""
    monkeypatch.setattr(main_module, "create_client", lambda *_a, **_kw: fake_supabase)
    with TestClient(main_module.app) as test_client:
        main_module.app.state.supabase = fake_supabase
        yield test_client


@pytest.fixture
def mock_mahasiswa_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        auth_user_id=AUTH_MHS_1,
        user_id=USER_MHS_1,
        peran="mahasiswa",
        nama_lengkap="Budi Mahasiswa",
        email="budi22001@mail.unpad.ac.id",
        id_kelas=KELAS_AKTIF_1,
        is_active=True,
    )


@pytest.fixture
def mock_dosen_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        auth_user_id=AUTH_DOSEN_1,
        user_id=USER_DOSEN_1,
        peran="dosen",
        nama_lengkap="Dr. Ani Dosen",
        email="ani.dosen@mail.unpad.ac.id",
        id_kelas=None,
        is_active=True,
    )


@pytest.fixture
def mock_admin_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        auth_user_id=AUTH_ADMIN_1,
        user_id=USER_ADMIN_1,
        peran="admin",
        nama_lengkap="Admin VIKIE",
        email="admin@vikie.local",
        id_kelas=None,
        is_active=True,
    )


@pytest.fixture
def sample_tts_result() -> TTSResult:
    return TTSResult(
        audio_base64="SUQzAwAAAAA=",
        audio_mime_type="audio/mpeg",
        alignment=TTSAlignmentData(
            characters=["H", "a", "l", "o"],
            character_start_times_seconds=[0.0, 0.1, 0.2, 0.3],
            character_end_times_seconds=[0.1, 0.2, 0.3, 0.4],
        ),
    )


@pytest.fixture
def sample_warfarin_scenario() -> dict[str, Any]:
    return build_sample_warfarin_scenario()


@pytest.fixture
def sample_complete_transcript() -> list[dict[str, Any]]:
    return [
        {
            "id": "tr-1",
            "urutan_global": 1,
            "kode_giliran": "PSN-01",
            "nomor_giliran_pembicara": 1,
            "pembicara": "pasien",
            "waktu_mulai_detik": 0,
            "teks": "Halo Apoteker, lutut saya nyeri sejak kemarin, mau beli ibuprofen dong.",
            "pemicu_terkait": None,
            "status_asr_valid": True,
        },
        {
            "id": "tr-2",
            "urutan_global": 2,
            "kode_giliran": "MHS-01",
            "nomor_giliran_pembicara": 1,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": 10,
            "teks": "Selamat pagi Pak Budi, keluhan nyeri lutut Bapak sudah mengganggu aktivitas ya. Hari ini kita bahas pilihan obat yang aman. Sudah berapa lama nyerinya?",
            "status_asr_valid": True,
        },
        {
            "id": "tr-3",
            "urutan_global": 3,
            "kode_giliran": "PSN-02",
            "nomor_giliran_pembicara": 2,
            "pembicara": "pasien",
            "waktu_mulai_detik": 25,
            "teks": "Sudah dua hari. Saya juga minum obat pengencer darah warfarin setiap hari. Saya takut lambung saya perih kalau salah obat.",
            "pemicu_terkait": "IK-01, CUE-01",
            "status_asr_valid": True,
        },
        {
            "id": "tr-4",
            "urutan_global": 4,
            "kode_giliran": "MHS-02",
            "nomor_giliran_pembicara": 2,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": 40,
            "teks": "Baik Pak, saya paham Bapak khawatir soal lambung. Apakah Bapak ada riwayat alergi obat atau obat lain yang sedang diminum?",
            "status_asr_valid": True,
        },
        {
            "id": "tr-5",
            "urutan_global": 5,
            "kode_giliran": "MHS-03",
            "nomor_giliran_pembicara": 3,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": 60,
            "teks": "Baik, sekarang kita bahas keamanannya. Ibuprofen berinteraksi dengan antikoagulan yaitu pengencer darah warfarin sehingga berisiko perdarahan.",
            "status_asr_valid": True,
        },
        {
            "id": "tr-6",
            "urutan_global": 6,
            "kode_giliran": "MHS-04",
            "nomor_giliran_pembicara": 4,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": 80,
            "teks": "Sebagai alternatif yang aman, gunakan parasetamol 500 mg diminum 3 kali sehari sesudah makan bila nyeri supaya tidak mengganggu lambung.",
            "status_asr_valid": True,
        },
        {
            "id": "tr-7",
            "urutan_global": 7,
            "kode_giliran": "PSN-03",
            "nomor_giliran_pembicara": 3,
            "pembicara": "pasien",
            "waktu_mulai_detik": 95,
            "teks": "Jadi diminumnya berapa kali sehari ya?",
            "pemicu_terkait": "PRB-01",
            "status_asr_valid": True,
        },
        {
            "id": "tr-8",
            "urutan_global": 8,
            "kode_giliran": "MHS-05",
            "nomor_giliran_pembicara": 5,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": 110,
            "teks": "Selanjutnya soal penyimpanan dan tanda bahaya. Simpan di tempat sejuk dan kering, waspadai memar atau perdarahan dan segera kontrol ke dokter bila nyeri tidak membaik. Coba Pak ulangi cara minumnya nanti di rumah?",
            "status_asr_valid": True,
        },
    ]
