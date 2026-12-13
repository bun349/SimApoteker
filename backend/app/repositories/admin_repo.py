"""Repository & utilitas bisnis untuk Portal Admin VIKIE (Manajemen Pengguna, Kelas, & Audit)."""

from __future__ import annotations

import asyncio
import csv
from collections import deque
from datetime import date, datetime, timedelta, timezone
import io
import json
import logging
import re
from typing import Any
from urllib import error as url_error, request as url_request
import uuid
import xml.etree.ElementTree as ET
from decimal import Decimal, InvalidOperation
import zipfile

from app.core.config import settings

logger = logging.getLogger(__name__)

# Log aktivitas admin in-memory (fallback jika tabel log_audit belum bisa diakses)
_ADMIN_AUDIT_LOGS: deque[dict[str, Any]] = deque(maxlen=200)
_AUDIT_SEQ = 0

_ACTION_TO_KATEGORI: dict[str, str] = {
    "import_users": "impor_massal",
    "create_user": "tambah_pengguna",
    "update_user": "edit_pengguna",
    "reset_password": "reset_password",
    "toggle_status": "status_akun",
    "create_class": "kelas_plotting",
    "update_class": "kelas_plotting",
    "archive_class": "kelas_plotting",
    "restore_class": "kelas_plotting",
    "delete_class": "kelas_plotting",
    "plot_lecturers": "kelas_plotting",
    "manage_members": "kelas_plotting",
    "override_nilai": "override_nilai",
    "override_dokumentasi": "override_nilai",
}

_KATEGORI_TO_ACTION: dict[str, str] = {
    "impor_massal": "import_users",
    "tambah_pengguna": "create_user",
    "edit_pengguna": "update_user",
    "reset_password": "reset_password",
    "status_akun": "toggle_status",
    "kelas_plotting": "update_class",
    "override_nilai": "override_nilai",
}


_UNPAD_MAIL_RE = re.compile(r"^[^@\s]+@mail\.unpad\.ac\.id$", re.IGNORECASE)
_BASIC_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_user_email(email: str, role: str) -> str:
    """Validasi email sesuai kebijakan peran:
    - mahasiswa & dosen: WAJIB @mail.unpad.ac.id (domain @unpad.ac.id tanpa mail. tidak diizinkan)
    - admin: format email valid dengan domain apa saja diperbolehkan.
    """
    clean = (email or "").strip().lower()
    if not clean or not _BASIC_EMAIL_RE.match(clean):
        raise ValueError("Format email tidak valid.")
    norm_role = (role or "").strip().lower()
    if norm_role in ("mahasiswa", "dosen") and not _UNPAD_MAIL_RE.match(clean):
        raise ValueError(
            "Email mahasiswa dan dosen wajib menggunakan domain @mail.unpad.ac.id."
        )
    return clean


def _safe_uuid(value: Any) -> str | None:
    if not value:
        return None
    try:
        return str(uuid.UUID(str(value).strip()))
    except (ValueError, TypeError, AttributeError):
        return None


def _normalize_audit_status(raw: str | None) -> str:
    low = (raw or "sukses").strip().lower()
    if low == "peringatan":
        return "sebagian"
    if low in {"sukses", "gagal", "sebagian"}:
        return low
    return "sukses"


def record_admin_log(
    *,
    action: str,
    title: str,
    detail: str,
    actor_name: str,
    actor_email: str,
    status: str = "sukses",
    meta: dict[str, Any] | None = None,
    db: Any | None = None,
    actor_id: Any | None = None,
    entitas: str | None = None,
    entitas_id: Any | None = None,
) -> dict[str, Any]:
    global _AUDIT_SEQ
    _AUDIT_SEQ += 1
    norm_status = _normalize_audit_status(status)
    kategori = _ACTION_TO_KATEGORI.get(action, "edit_pengguna")
    inferred_entitas = entitas or (
        "kelas"
        if kategori == "kelas_plotting"
        else ("rapor_penilaian" if kategori == "override_nilai" else "pengguna")
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    detail_json: dict[str, Any] = {
        "action": action,
        "actor_email": actor_email or "",
        **(meta or {}),
    }

    entry: dict[str, Any] = {
        "id": f"log-{int(datetime.now(timezone.utc).timestamp())}-{_AUDIT_SEQ}",
        "action": action,
        "kategori": kategori,
        "title": title,
        "detail": detail,
        "actor_name": actor_name or "Sistem / Admin",
        "actor_email": actor_email or "",
        "status": norm_status,
        "entitas": inferred_entitas,
        "entitas_id": _safe_uuid(entitas_id),
        "meta": detail_json,
        "created_at": now_iso,
    }

    if db is not None:
        try:
            db_payload = {
                "aktor_id": _safe_uuid(actor_id),
                "pelaksana": actor_name or "Sistem / Admin",
                "kategori": kategori,
                "aksi": title,
                "rincian": detail,
                "status": norm_status,
                "entitas": inferred_entitas,
                "entitas_id": _safe_uuid(entitas_id),
                "detail": detail_json,
            }
            res = db.table("log_audit").insert(db_payload).execute()
            inserted = (res.data or [None])[0]
            if isinstance(inserted, dict) and inserted.get("id"):
                entry["id"] = str(inserted["id"])
                if inserted.get("created_at"):
                    entry["created_at"] = str(inserted["created_at"])
        except Exception as exc:
            logger.warning("Gagal menyimpan log_audit ke database (fallback in-memory): %s", exc)

    _ADMIN_AUDIT_LOGS.appendleft(entry)
    return entry


def parse_birth_date(raw: Any) -> tuple[str, str]:
    """
    Parse tanggal lahir dari berbagai format umum CSV/Excel/Form menjadi:
      (iso_date 'YYYY-MM-DD', default_password 'DDMMYYYY')
    Mendukung: YYYY-MM-DD, YYYY/MM/DD, DD-MM-YYYY, DD/MM/YYYY, DDMMYYYY, dan angka serial Excel.
    """
    if raw is None:
        raise ValueError("Tanggal lahir wajib diisi")

    # Jika objek date/datetime langsung
    if isinstance(raw, datetime):
        d = raw.date()
        return d.strftime("%Y-%m-%d"), d.strftime("%d%m%Y")
    if isinstance(raw, date):
        return raw.strftime("%Y-%m-%d"), raw.strftime("%d%m%Y")

    s = str(raw).strip()
    if not s:
        raise ValueError("Tanggal lahir wajib diisi")

    # Tangani angka serial tanggal Excel (misal "38579" atau "38579.0")
    if re.fullmatch(r"\d{4,5}(?:\.0+)?", s):
        serial = int(float(s))
        # Rentang wajar tahun 1930..2030 pada epoch Excel 1899-12-30
        if 10959 <= serial <= 48000:
            d = date(1899, 12, 30) + timedelta(days=serial)
            return d.strftime("%Y-%m-%d"), d.strftime("%d%m%Y")

    # Hapus bagian jam jika ada (misal "2005-08-15 00:00:00" atau ISO "2005-08-15T00:00:00Z")
    if "T" in s:
        s = s.split("T", 1)[0].strip()
    elif " " in s:
        s = s.split(" ", 1)[0].strip()

    # Format baku 8 digit DDMMYYYY
    if re.fullmatch(r"\d{8}", s):
        try:
            d = datetime.strptime(s, "%d%m%Y").date()
            if 1920 <= d.year <= date.today().year:
                return d.strftime("%Y-%m-%d"), d.strftime("%d%m%Y")
        except ValueError:
            pass
        # Coba YYYYMMDD
        try:
            d = datetime.strptime(s, "%Y%m%d").date()
            if 1920 <= d.year <= date.today().year:
                return d.strftime("%Y-%m-%d"), d.strftime("%d%m%Y")
        except ValueError:
            pass

    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y"):
        try:
            d = datetime.strptime(s, fmt).date()
            if 1920 <= d.year <= date.today().year:
                return d.strftime("%Y-%m-%d"), d.strftime("%d%m%Y")
        except ValueError:
            continue

    raise ValueError("Format tanggal_lahir tidak valid (gunakan YYYY-MM-DD, mis. 2005-08-15)")


def _normalize_header(name: str) -> str:
    clean = str(name or "").strip().lstrip("\ufeff").lower()
    clean = re.sub(r"[^a-z0-9]+", "_", clean).strip("_")
    return clean


def _parse_csv_bytes(content: bytes) -> list[dict[str, str]]:
    text = ""
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue

    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return []

    sample = "\n".join(lines[:5])
    delimiter = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.DictReader(io.StringIO("\n".join(lines)), delimiter=delimiter)
    rows: list[dict[str, str]] = []
    for raw_row in reader:
        normalized: dict[str, str] = {}
        has_any = False
        for k, v in raw_row.items():
            if k is None:
                continue
            nk = _normalize_header(k)
            val = str(v or "").strip()
            if val:
                has_any = True
            normalized[nk] = val
        if has_any:
            rows.append(normalized)
    return rows


def _col_letters_to_index(letters: str) -> int:
    idx = 0
    for ch in letters:
        if "A" <= ch <= "Z":
            idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


MAX_XLSX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024  # 15 MB proteksi zip-bomb


def _format_xlsx_numeric_cell(raw_v: str) -> str:
    """Cegah NPM/NIP panjang terimpor sebagai notasi ilmiah (mis. 2.60110220001E+11)."""
    if not raw_v:
        return ""
    if "e" in raw_v.lower() or raw_v.endswith(".0"):
        try:
            dec = Decimal(raw_v)
            if dec == dec.to_integral_value():
                return format(dec.quantize(Decimal(1)), "f")
            return format(dec.normalize(), "f")
        except InvalidOperation:
            return raw_v
    return raw_v


def _parse_xlsx_bytes(content: bytes) -> list[dict[str, str]]:
    """Parser .xlsx murni Python stdlib (zipfile + ElementTree) tanpa dependensi wajib openpyxl."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise ValueError("File Excel (.xlsx) tidak valid atau rusak.") from exc

    with zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_XLSX_UNCOMPRESSED_BYTES:
            raise ValueError("Ukuran isi file Excel terlalu besar (maksimal 15 MB setelah diekstrak).")
        names = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [
                        t.text or ""
                        for t in si.iter()
                        if t.tag.endswith("}t") or t.tag == "t"
                    ]
                    shared_strings.append("".join(parts))

        # Cari worksheet pertama
        sheet_path = None
        for candidate in ("xl/worksheets/sheet1.xml",):
            if candidate in names:
                sheet_path = candidate
                break
        if not sheet_path:
            sheet_candidates = sorted(
                n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
            )
            if not sheet_candidates:
                raise ValueError("Worksheet tidak ditemukan dalam file Excel.")
            sheet_path = sheet_candidates[0]

        ws_root = ET.fromstring(zf.read(sheet_path))
        matrix: list[list[str]] = []
        for row_el in ws_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_cells: dict[int, str] = {}
            max_col = -1
            for c_el in row_el:
                if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                    continue
                ref = c_el.attrib.get("r", "")
                m = re.match(r"([A-Z]+)", ref.upper())
                col_idx = _col_letters_to_index(m.group(1)) if m else (max_col + 1)
                max_col = max(max_col, col_idx)

                cell_type = c_el.attrib.get("t", "")
                val = ""
                if cell_type == "inlineStr":
                    val = "".join(
                        t.text or ""
                        for t in c_el.iter()
                        if t.tag.endswith("}t") or t.tag == "t"
                    )
                else:
                    v_el = next(
                        (ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"),
                        None,
                    )
                    if v_el is not None and v_el.text is not None:
                        raw_v = v_el.text.strip()
                        if cell_type == "s":
                            try:
                                val = shared_strings[int(raw_v)]
                            except (ValueError, IndexError):
                                val = raw_v
                        elif cell_type in ("", "n"):
                            val = _format_xlsx_numeric_cell(raw_v)
                        else:
                            val = raw_v
                row_cells[col_idx] = val.strip()

            if max_col >= 0:
                arr = [row_cells.get(i, "") for i in range(max_col + 1)]
                if any(x.strip() for x in arr):
                    matrix.append(arr)

    if len(matrix) < 2:
        return []

    headers = [_normalize_header(h) for h in matrix[0]]
    rows: list[dict[str, str]] = []
    for raw_vals in matrix[1:]:
        row_dict: dict[str, str] = {}
        has_any = False
        for i, h in enumerate(headers):
            if not h:
                continue
            v = raw_vals[i].strip() if i < len(raw_vals) else ""
            if v:
                has_any = True
            row_dict[h] = v
        if has_any:
            rows.append(row_dict)
    return rows


def parse_spreadsheet_upload(filename: str, content: bytes) -> list[dict[str, str]]:
    lower = (filename or "").lower().strip()
    if lower.endswith(".xlsx"):
        return _parse_xlsx_bytes(content)
    if lower.endswith(".csv") or lower.endswith(".txt"):
        return _parse_csv_bytes(content)
    # Fallback deteksi otomatis berdasarkan magic bytes ZIP (PK)
    if content[:2] == b"PK":
        return _parse_xlsx_bytes(content)
    return _parse_csv_bytes(content)


def _friendly_db_error(exc: Exception) -> str:
    msg = str(exc)
    low = msg.lower()
    if "already been registered" in low or "pengguna_email_key" in low or "duplicate" in low and "email" in low:
        return "Email sudah terdaftar"
    if "pengguna_nomor_induk_key" in low or ("duplicate" in low and "nomor_induk" in low):
        return "NPM / NIP sudah terdaftar"
    if "kelas_kode_kelas_key" in low or ("duplicate" in low and "kode_kelas" in low):
        return "Kode kelas sudah digunakan"
    if "invalid email" in low or "unable to validate email" in low:
        return "Format email tidak valid"
    if "password" in low and "short" in low:
        return "Password default kurang dari batas minimal karakter"
    return msg[:180]


class SupabaseAdminRepository:
    def __init__(self, supabase_client: Any) -> None:
        self.db = supabase_client

    # ------------------------------------------------------------------
    # VERIFIKASI ADMIN DARI BEARER TOKEN SUPABASE
    # ------------------------------------------------------------------
    def _verify_admin_token_sync(self, token: str) -> dict[str, Any]:
        if not token:
            raise PermissionError("Token autentikasi tidak ditemukan.")

        try:
            user_resp = self.db.auth.get_user(token)
            auth_user = getattr(user_resp, "user", None)
            if auth_user is None and isinstance(user_resp, dict):
                auth_user = user_resp.get("user")
        except Exception as exc:
            logger.warning("Verifikasi token admin gagal: %s", exc)
            raise PermissionError("Sesi autentikasi tidak valid atau kedaluwarsa. Silakan masuk ulang.") from exc

        auth_uid = getattr(auth_user, "id", None) if auth_user is not None else None
        if not auth_uid and isinstance(auth_user, dict):
            auth_uid = auth_user.get("id")
        if not auth_uid:
            raise PermissionError("Pengguna autentikasi tidak ditemukan.")

        res = (
            self.db.table("pengguna")
            .select("id, auth_user_id, nama_lengkap, email, peran, is_active")
            .eq("auth_user_id", str(auth_uid))
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            res_fb = (
                self.db.table("pengguna")
                .select("id, auth_user_id, nama_lengkap, email, peran, is_active")
                .eq("id", str(auth_uid))
                .limit(1)
                .execute()
            )
            rows = res_fb.data or []
        if not rows:
            raise PermissionError("Profil pengguna tidak ditemukan di sistem.")
        profile = rows[0]
        if profile.get("peran") != "admin":
            raise PermissionError("Akses ditolak. Endpoint ini khusus untuk Administrator.")
        if profile.get("is_active") is False:
            raise PermissionError("Akun administrator ini sedang dinonaktifkan.")
        return profile

    async def verify_admin_token(self, token: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._verify_admin_token_sync, token)

    # ------------------------------------------------------------------
    # OVERVIEW & HEALTH
    # ------------------------------------------------------------------
    def _check_service_health_sync(self) -> dict[str, Any]:
        db_ok = False
        db_detail = "Terhubung"
        try:
            self.db.table("pengguna").select("id").limit(1).execute()
            db_ok = True
        except Exception as exc:
            db_detail = str(exc)[:120]

        auth_ok = False
        auth_detail = "Koneksi layanan siap"
        try:
            has_admin = hasattr(self.db.auth, "admin") and callable(
                getattr(self.db.auth.admin, "list_users", None)
            )
            if has_admin:
                # Tes ringan list_users page 1 per_page 1
                self.db.auth.admin.list_users(page=1, per_page=1)
                auth_ok = True
            else:
                auth_detail = "Layanan autentikasi tidak tersedia pada client"
        except Exception as exc:
            auth_detail = f"Konfigurasi layanan perlu dicek ({str(exc)[:90]})"

        gemini_key = bool((getattr(settings, "GEMINI_API_KEY", "") or "").strip())
        groq_key = bool((getattr(settings, "GROQ_API_KEY", "") or "").strip())

        # Cek kesiapan ElevenLabs TTS & sisa kuota karakter bulanan
        el_enabled = bool(getattr(settings, "ELEVENLABS_ENABLED", True))
        el_key = (getattr(settings, "resolved_elevenlabs_api_key", "") or "").strip()
        el_ok = False
        el_detail = "Kunci akses belum diatur"
        if not el_enabled:
            el_detail = "Layanan dinonaktifkan"
        elif el_key:
            try:
                req = url_request.Request(
                    "https://api.elevenlabs.io/v1/user/subscription",
                    headers={"xi-api-key": el_key, "Accept": "application/json"},
                    method="GET",
                )
                with url_request.urlopen(req, timeout=4) as resp:
                    raw_body = resp.read().decode("utf-8", errors="ignore")
                    sub_data = json.loads(raw_body) if raw_body else {}
                    used = int(sub_data.get("character_count") or 0)
                    limit = int(sub_data.get("character_limit") or 0)
                    if limit > 0:
                        remaining = max(0, limit - used)
                        rem_str = f"{remaining:,}".replace(",", ".")
                        lim_str = f"{limit:,}".replace(",", ".")
                        if remaining > 0:
                            el_ok = True
                            el_detail = f"Sisa kuota: {rem_str} / {lim_str} karakter"
                        else:
                            el_ok = False
                            el_detail = f"Kuota karakter habis (0 / {lim_str})"
                    else:
                        el_ok = True
                        el_detail = "Kunci akses terpasang"
            except url_error.HTTPError as exc:
                err_body = ""
                try:
                    err_body = exc.read().decode("utf-8", errors="ignore").lower()
                except Exception:
                    err_body = ""

                if exc.code == 401 and "missing_permissions" in err_body:
                    # Scoped API key (aktif untuk TTS, tanpa izin baca kuota user_read)
                    el_ok = True
                    el_detail = "Kunci akses aktif"
                elif exc.code == 401:
                    el_ok = False
                    el_detail = "Kunci akses tidak valid"
                elif exc.code == 403:
                    el_ok = True
                    el_detail = "Kunci akses aktif"
                else:
                    el_ok = True
                    el_detail = f"Kunci akses terpasang (cek kuota HTTP {exc.code})"
            except Exception:
                el_ok = True
                el_detail = "Kunci akses terpasang (kuota belum dapat dicek)"

        gemini_model = (getattr(settings, "GEMINI_MODEL", "") or "gemini-2.5-flash").strip()
        return {
            "database": {"ok": db_ok, "label": "Basis Data Utama", "detail": db_detail},
            "auth_admin": {"ok": auth_ok, "label": "Layanan Autentikasi Akun", "detail": auth_detail},
            "ai_evaluator": {
                "ok": gemini_key,
                "label": "Layanan Evaluasi AI (Gemini)",
                "detail": f"Kunci akses terpasang ({gemini_model})" if gemini_key else "Kunci akses belum diatur",
            },
            "speech_stt": {
                "ok": groq_key,
                "label": "Layanan Transkripsi Suara (Groq Whisper)",
                "detail": "Kunci akses terpasang" if groq_key else "Kunci akses belum diatur",
            },
            "patient_tts": {
                "ok": el_ok,
                "label": "Layanan Suara Pasien (ElevenLabs TTS)",
                "detail": el_detail,
            },
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    def _get_overview_sync(self) -> dict[str, Any]:
        users_res = (
            self.db.table("pengguna")
            .select("id, nama_lengkap, nomor_induk, email, peran, id_kelas, must_change_password, is_active, created_at")
            .order("created_at", desc=True)
            .limit(5000)
            .execute()
        )
        users = list(users_res.data or [])

        try:
            classes_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, tahun_ajaran, status, is_active, created_at")
                .order("created_at", desc=True)
                .limit(1000)
                .execute()
            )
        except Exception:
            classes_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, tahun_ajaran, is_active, created_at")
                .order("created_at", desc=True)
                .limit(1000)
                .execute()
            )
        classes = list(classes_res.data or [])

        total_mhs_aktif = sum(
            1 for u in users if u.get("peran") == "mahasiswa" and u.get("is_active") is not False
        )
        total_mhs_all = sum(1 for u in users if u.get("peran") == "mahasiswa")
        total_dosen_aktif = sum(
            1 for u in users if u.get("peran") == "dosen" and u.get("is_active") is not False
        )
        total_dosen_all = sum(1 for u in users if u.get("peran") == "dosen")

        active_years = sorted(
            {
                str(c.get("tahun_ajaran") or "2026/2027")
                for c in classes
                if self._is_class_active(c)
            },
            reverse=True,
        )
        current_year = active_years[0] if active_years else "2026/2027"
        kelas_aktif_count = sum(1 for c in classes if self._is_class_active(c))

        default_pw_count = sum(
            1
            for u in users
            if u.get("peran") in ("mahasiswa", "dosen")
            and u.get("is_active") is not False
            and bool(u.get("must_change_password"))
        )

        # Ambil log aktivitas terbaru dari tabel public.log_audit (fallback ke in-memory / seed pengguna)
        recent_logs = self._fetch_audit_logs_sync(limit=12)
        if not recent_logs:
            for u in users[:8]:
                if u.get("peran") == "admin":
                    continue
                recent_logs.append(
                    {
                        "id": f"db-user-{u['id']}",
                        "action": "create_user",
                        "kategori": "tambah_pengguna",
                        "title": f"Akun {str(u.get('peran') or '').title()} Terdaftar",
                        "detail": f"{u.get('nama_lengkap')} ({u.get('nomor_induk')}) · {u.get('email')}",
                        "actor_name": "Sistem / Admin",
                        "actor_email": "",
                        "status": "sukses",
                        "meta": {},
                        "created_at": u.get("created_at") or datetime.now(timezone.utc).isoformat(),
                    }
                )
            recent_logs = recent_logs[:12]

        health = self._check_service_health_sync()

        return {
            "kpi": {
                "total_mahasiswa_aktif": total_mhs_aktif,
                "total_mahasiswa": total_mhs_all,
                "total_dosen_aktif": total_dosen_aktif,
                "total_dosen": total_dosen_all,
                "kelas_aktif": kelas_aktif_count,
                "total_kelas": len(classes),
                "tahun_ajaran_berjalan": current_year,
                "belum_ganti_password": default_pw_count,
            },
            "recent_logs": recent_logs,
            "health": health,
        }

    async def get_overview(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._get_overview_sync)

    # ------------------------------------------------------------------
    # MANAJEMEN PENGGUNA (MAHASISWA & DOSEN)
    # ------------------------------------------------------------------
    def _list_users_sync(
        self,
        *,
        role: str = "mahasiswa",
        id_kelas: str | None = None,
        is_active: str | None = None,
        password_status: str | None = None,
        search: str | None = None,
    ) -> dict[str, Any]:
        q = (
            self.db.table("pengguna")
            .select(
                "id, auth_user_id, nama_lengkap, nomor_induk, email, peran, "
                "id_kelas, tanggal_lahir, must_change_password, is_active, created_at"
            )
            .order("nama_lengkap", desc=False)
            .limit(5000)
        )
        if role in ("mahasiswa", "dosen"):
            q = q.eq("peran", role)
        else:
            q = q.in_("peran", ["mahasiswa", "dosen"])

        users = list(q.execute().data or [])

        # Ambil peta kelas, dosen_kelas, anggota_kelas
        try:
            kelas_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, tahun_ajaran, status, is_active, id_dosen")
                .order("nama_kelas", desc=False)
                .execute()
            )
        except Exception:
            kelas_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, tahun_ajaran, is_active, id_dosen")
                .order("nama_kelas", desc=False)
                .execute()
            )
        kelas_list = list(kelas_res.data or [])
        kelas_map = {str(k["id"]): k for k in kelas_list if k.get("id")}

        dosen_kelas_map: dict[str, list[dict[str, Any]]] = {}
        try:
            dk_res = self.db.table("dosen_kelas").select("id_kelas, id_dosen").limit(5000).execute()
            for row in dk_res.data or []:
                did = str(row.get("id_dosen") or "")
                kid = str(row.get("id_kelas") or "")
                if did and kid and kid in kelas_map:
                    dosen_kelas_map.setdefault(did, []).append(
                        {
                            "id": kid,
                            "nama_kelas": kelas_map[kid].get("nama_kelas") or "Kelas",
                            "kode_kelas": kelas_map[kid].get("kode_kelas") or "",
                            "peran": "dosen",
                        }
                    )
        except Exception as exc:
            logger.debug("Gagal membaca dosen_kelas: %s", exc)

        # Fallback kelas.id_dosen jika belum ada di dosen_kelas
        for k in kelas_list:
            did = str(k.get("id_dosen") or "")
            kid = str(k.get("id") or "")
            if did and kid:
                existing = dosen_kelas_map.setdefault(did, [])
                if not any(x["id"] == kid for x in existing):
                    existing.append(
                        {
                            "id": kid,
                            "nama_kelas": k.get("nama_kelas") or "Kelas",
                            "kode_kelas": k.get("kode_kelas") or "",
                            "peran": "dosen",
                        }
                    )

        anggota_map: dict[str, list[str]] = {}
        try:
            ak_res = self.db.table("anggota_kelas").select("id_kelas, id_mahasiswa").limit(10000).execute()
            for row in ak_res.data or []:
                mid = str(row.get("id_mahasiswa") or "")
                kid = str(row.get("id_kelas") or "")
                if mid and kid:
                    anggota_map.setdefault(mid, []).append(kid)
        except Exception as exc:
            logger.debug("Gagal membaca anggota_kelas: %s", exc)

        search_q = (search or "").strip().lower()
        out_items: list[dict[str, Any]] = []
        for u in users:
            uid = str(u["id"])
            u_role = str(u.get("peran") or "mahasiswa")
            u_active = u.get("is_active") is not False
            u_must_pw = bool(u.get("must_change_password"))

            # Resolusi kelas mahasiswa (id_kelas utama + anggota_kelas)
            primary_kls_id = str(u.get("id_kelas") or "")
            if not primary_kls_id and uid in anggota_map and anggota_map[uid]:
                primary_kls_id = anggota_map[uid][0]

            kls_info = kelas_map.get(primary_kls_id) if primary_kls_id else None
            teaching_classes = dosen_kelas_map.get(uid, []) if u_role == "dosen" else []

            # Filter kelas
            if id_kelas and id_kelas != "semua":
                if id_kelas == "tanpa_kelas":
                    if u_role == "mahasiswa" and (primary_kls_id or anggota_map.get(uid)):
                        continue
                    if u_role == "dosen" and teaching_classes:
                        continue
                else:
                    if u_role == "mahasiswa":
                        mhs_kls_ids = set(anggota_map.get(uid, []))
                        if primary_kls_id:
                            mhs_kls_ids.add(primary_kls_id)
                        if id_kelas not in mhs_kls_ids:
                            continue
                    else:
                        if not any(tc["id"] == id_kelas for tc in teaching_classes):
                            continue

            # Filter status aktif
            if is_active == "aktif" and not u_active:
                continue
            if is_active == "nonaktif" and u_active:
                continue

            # Filter status password
            if password_status == "default" and not u_must_pw:
                continue
            if password_status == "diubah" and u_must_pw:
                continue

            # Filter pencarian
            if search_q:
                haystack = f"{u.get('nama_lengkap') or ''} {u.get('nomor_induk') or ''} {u.get('email') or ''}".lower()
                if search_q not in haystack:
                    continue

            out_items.append(
                {
                    "id": uid,
                    "auth_user_id": u.get("auth_user_id"),
                    "nama_lengkap": u.get("nama_lengkap") or "",
                    "nomor_induk": u.get("nomor_induk") or "",
                    "email": u.get("email") or "",
                    "peran": u_role,
                    "id_kelas": primary_kls_id or None,
                    "nama_kelas": kls_info.get("nama_kelas") if kls_info else None,
                    "kode_kelas": kls_info.get("kode_kelas") if kls_info else None,
                    "kelas_diampu": teaching_classes,
                    "tanggal_lahir": u.get("tanggal_lahir"),
                    "must_change_password": u_must_pw,
                    "is_active": u_active,
                    "created_at": u.get("created_at"),
                }
            )

        return {
            "items": out_items,
            "total": len(out_items),
            "classes": [
                {
                    "id": str(k["id"]),
                    "nama_kelas": k.get("nama_kelas") or "Kelas",
                    "kode_kelas": k.get("kode_kelas") or "",
                    "tahun_ajaran": k.get("tahun_ajaran") or "2026/2027",
                    "status": self._class_status(k),
                    "is_active": self._is_class_active(k),
                }
                for k in kelas_list
            ],
        }

    async def list_users(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._list_users_sync, **kwargs)

    def _create_single_user_sync(
        self,
        *,
        role: str,
        nama_lengkap: str,
        nomor_induk: str,
        email: str,
        tanggal_lahir: str,
        id_kelas: str | None,
        actor: dict[str, Any],
        log_event: bool = True,
    ) -> dict[str, Any]:
        norm_role = (role or "").strip().lower()
        if norm_role not in ("mahasiswa", "dosen"):
            raise ValueError("Peran harus 'mahasiswa' atau 'dosen'.")

        clean_name = (nama_lengkap or "").strip()
        clean_id = (nomor_induk or "").strip()
        if not clean_name:
            raise ValueError("Nama lengkap wajib diisi.")
        if not clean_id:
            raise ValueError("NPM / NIP wajib diisi.")
        clean_email = _validate_user_email(email, norm_role)

        iso_birth, default_password = parse_birth_date(tanggal_lahir)

        # Cek duplikasi lebih awal di tabel pengguna agar pesan error jelas
        dup_email = (
            self.db.table("pengguna").select("id").eq("email", clean_email).limit(1).execute().data
        )
        if dup_email:
            raise ValueError("Email sudah terdaftar")

        dup_induk = (
            self.db.table("pengguna")
            .select("id")
            .eq("nomor_induk", clean_id)
            .limit(1)
            .execute()
            .data
        )
        if dup_induk:
            raise ValueError("NPM / NIP sudah terdaftar")

        # 1. Buat akun di Supabase Auth Admin API
        try:
            auth_res = self.db.auth.admin.create_user(
                {
                    "email": clean_email,
                    "password": default_password,
                    "email_confirm": True,
                    "user_metadata": {
                        "nama_lengkap": clean_name,
                        "nomor_induk": clean_id,
                        "peran": norm_role,
                        "role": norm_role,
                    },
                }
            )
        except Exception as exc:
            raise ValueError(_friendly_db_error(exc)) from exc

        auth_user = getattr(auth_res, "user", None)
        if auth_user is None and isinstance(auth_res, dict):
            auth_user = auth_res.get("user")
        auth_uid = getattr(auth_user, "id", None) if auth_user is not None else None
        if not auth_uid and isinstance(auth_user, dict):
            auth_uid = auth_user.get("id")
        if not auth_uid:
            raise ValueError("Gagal mendapatkan auth_user_id dari Supabase Auth.")

        # 2. Upsert ke public.pengguna (on_conflict="auth_user_id") agar menyatu
        #    dengan baris yang otomatis dibuat oleh trigger handle_new_user()
        resolved_kelas_id: str | None = None
        if norm_role == "mahasiswa" and id_kelas:
            self._assert_active_class_sync(str(id_kelas).strip())
            resolved_kelas_id = str(id_kelas).strip()

        payload: dict[str, Any] = {
            "auth_user_id": str(auth_uid),
            "nama_lengkap": clean_name,
            "nomor_induk": clean_id,
            "email": clean_email,
            "peran": norm_role,
            "tanggal_lahir": iso_birth,
            "must_change_password": True,
            "is_active": True,
            "id_kelas": resolved_kelas_id,
        }
        try:
            ins_res = (
                self.db.table("pengguna")
                .upsert(payload, on_conflict="auth_user_id")
                .execute()
            )
            created = (ins_res.data or [payload])[0]
        except Exception as exc:
            # Rollback baris trigger di public.pengguna & akun Auth jika upsert gagal agar tidak jadi orphan account
            try:
                self.db.table("pengguna").delete().eq("auth_user_id", str(auth_uid)).execute()
            except Exception:
                logger.warning("Gagal membersihkan baris pengguna untuk auth_user_id %s", auth_uid)
            try:
                self.db.auth.admin.delete_user(str(auth_uid))
            except Exception:
                logger.warning("Gagal rollback auth user %s", auth_uid)
            raise ValueError(_friendly_db_error(exc)) from exc

        # 3. Sinkronkan anggota_kelas jika mahasiswa memiliki kelas
        if norm_role == "mahasiswa" and id_kelas and created.get("id"):
            try:
                self.db.table("anggota_kelas").upsert(
                    {"id_kelas": id_kelas, "id_mahasiswa": str(created["id"])},
                    on_conflict="id_kelas,id_mahasiswa",
                ).execute()
            except Exception as exc:
                logger.warning("Sinkronisasi anggota_kelas dilewati: %s", exc)

        if log_event:
            record_admin_log(
                db=self.db,
                actor_id=actor.get("id"),
                entitas="pengguna",
                entitas_id=created.get("id"),
                action="create_user",
                title=f"Tambah {norm_role.title()} Manual",
                detail=f"{clean_name} ({clean_id}) · {clean_email} (password awal DDMMYYYY)",
                actor_name=str(actor.get("nama_lengkap") or "Admin"),
                actor_email=str(actor.get("email") or ""),
            )

        return {
            "user": created,
            "default_password_format": "DDMMYYYY",
        }

    async def create_single_user(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._create_single_user_sync, **kwargs)

    def _import_users_sync(
        self,
        *,
        role: str,
        filename: str,
        content: bytes,
        dry_run: bool,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        norm_role = (role or "").strip().lower()
        if norm_role not in ("mahasiswa", "dosen"):
            raise ValueError("Parameter role harus 'mahasiswa' atau 'dosen'.")

        rows = parse_spreadsheet_upload(filename, content)
        if not rows:
            raise ValueError("File kosong atau tidak memiliki baris data di bawah header.")

        # Siapkan peta kelas: HANYA izinkan kecocokan berdasarkan kode_kelas (bukan nama_kelas/id)
        try:
            kelas_res = self.db.table("kelas").select("id, nama_kelas, kode_kelas, status, is_active").execute()
        except Exception:
            kelas_res = self.db.table("kelas").select("id, nama_kelas, kode_kelas, is_active").execute()
        kelas_lookup: dict[str, dict[str, Any]] = {}
        nama_to_kode: dict[str, str] = {}
        for k in kelas_res.data or []:
            kid = str(k.get("id") or "")
            kode_val = str(k.get("kode_kelas") or "").strip()
            nama_val = str(k.get("nama_kelas") or "").strip()
            if not kid or not kode_val:
                continue
            kelas_lookup[kode_val.lower()] = k
            if nama_val:
                nama_to_kode[nama_val.lower()] = kode_val

        # Siapkan set email & nomor_induk eksisting untuk pratinjau validasi cepat
        existing_res = self.db.table("pengguna").select("email, nomor_induk").limit(5000).execute()
        existing_emails = {
            str(r.get("email") or "").strip().lower() for r in (existing_res.data or []) if r.get("email")
        }
        existing_induks = {
            str(r.get("nomor_induk") or "").strip().lower()
            for r in (existing_res.data or [])
            if r.get("nomor_induk")
        }

        seen_emails_in_file: set[str] = set()
        seen_induks_in_file: set[str] = set()

        berhasil = 0
        gagal = 0
        detail_gagal: list[dict[str, Any]] = []
        preview_rows: list[dict[str, Any]] = []

        for idx, row in enumerate(rows, start=2):  # Baris 1 = header, baris data mulai dari 2
            nama = (row.get("nama_lengkap") or row.get("nama") or "").strip()
            induk = (
                row.get("npm")
                or row.get("nip_nidn")
                or row.get("nip")
                or row.get("nidn")
                or row.get("nomor_induk")
                or ""
            ).strip()
            email = (row.get("email") or "").strip().lower()
            tgl_raw = (row.get("tanggal_lahir") or row.get("tgl_lahir") or "").strip()
            kelas_raw = (row.get("kode_kelas") or row.get("kelas") or "").strip()

            err_reason: str | None = None
            iso_birth: str | None = None
            matched_kelas: dict[str, Any] | None = None

            try:
                if not nama:
                    raise ValueError("Kolom nama_lengkap kosong")
                if not induk:
                    raise ValueError(
                        "Kolom npm kosong" if norm_role == "mahasiswa" else "Kolom nip_nidn kosong"
                    )
                email = _validate_user_email(email, norm_role)

                iso_birth, _ = parse_birth_date(tgl_raw)

                if norm_role == "mahasiswa":
                    if not kelas_raw:
                        raise ValueError("Kolom kode_kelas wajib diisi dengan kode kelas (contoh: A2026)")
                    matched_kelas = kelas_lookup.get(kelas_raw.lower())
                    if not matched_kelas:
                        suggested_kode = nama_to_kode.get(kelas_raw.lower())
                        if suggested_kode:
                            raise ValueError(
                                f"Gunakan kode kelas '{suggested_kode}', bukan nama kelas '{kelas_raw}'"
                            )
                        raise ValueError(
                            f"Kode kelas '{kelas_raw}' tidak ditemukan di master kelas (wajib gunakan kode kelas)"
                        )
                    if not self._is_class_active(matched_kelas):
                        raise ValueError(
                            f"Kelas '{matched_kelas.get('kode_kelas')}' sudah diarsipkan. Gunakan kelas aktif."
                        )

                if email in existing_emails:
                    raise ValueError("Email sudah terdaftar")
                if induk.lower() in existing_induks:
                    raise ValueError("NPM / NIP sudah terdaftar")
                if email in seen_emails_in_file:
                    raise ValueError("Email duplikat di dalam file impor")
                if induk.lower() in seen_induks_in_file:
                    raise ValueError("NPM / NIP duplikat di dalam file impor")

                seen_emails_in_file.add(email)
                seen_induks_in_file.add(induk.lower())

                if not dry_run:
                    self._create_single_user_sync(
                        role=norm_role,
                        nama_lengkap=nama,
                        nomor_induk=induk,
                        email=email,
                        tanggal_lahir=iso_birth,
                        id_kelas=str(matched_kelas["id"]) if matched_kelas else None,
                        actor=actor,
                        log_event=False,
                    )
                    existing_emails.add(email)
                    existing_induks.add(induk.lower())

                berhasil += 1
            except Exception as exc:
                gagal += 1
                err_reason = _friendly_db_error(exc)
                detail_gagal.append(
                    {
                        "baris": idx,
                        "email": email or "-",
                        "alasan": err_reason,
                    }
                )

            if dry_run and len(preview_rows) < 200:
                preview_rows.append(
                    {
                        "baris": idx,
                        "nama_lengkap": nama,
                        "nomor_induk": induk,
                        "email": email,
                        "kelas": matched_kelas.get("kode_kelas") if matched_kelas else (kelas_raw or "-"),
                        "tanggal_lahir": iso_birth or tgl_raw,
                        "valid": err_reason is None,
                        "alasan": err_reason,
                    }
                )

        if not dry_run:
            record_admin_log(
                db=self.db,
                actor_id=actor.get("id"),
                entitas="pengguna",
                action="import_users",
                title=f"Impor Massal {norm_role.title()}",
                detail=f"File {filename}: {len(rows)} baris — {berhasil} berhasil, {gagal} gagal",
                actor_name=str(actor.get("nama_lengkap") or "Admin"),
                actor_email=str(actor.get("email") or ""),
                status="sukses" if gagal == 0 else ("sebagian" if berhasil > 0 else "gagal"),
                meta={"total_baris": len(rows), "berhasil": berhasil, "gagal": gagal, "role": norm_role},
            )

        result: dict[str, Any] = {
            "dry_run": dry_run,
            "total_baris": len(rows),
            "berhasil": berhasil,
            "gagal": gagal,
            "detail_gagal": detail_gagal,
        }
        if dry_run:
            result["preview_rows"] = preview_rows
        return result

    async def import_users(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._import_users_sync, **kwargs)

    def _update_user_sync(
        self,
        *,
        user_id: str,
        nama_lengkap: str | None,
        nomor_induk: str | None,
        email: str | None,
        tanggal_lahir: str | None,
        id_kelas: str | None,
        update_kelas: bool,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        res = (
            self.db.table("pengguna")
            .select("*")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise LookupError("Pengguna tidak ditemukan.")
        existing = rows[0]

        if str(existing.get("peran") or "").lower() == "admin" and str(existing.get("id")) != str(actor.get("id") or ""):
            raise ValueError("Data akun administrator lain tidak dapat diubah dari endpoint ini.")

        updates: dict[str, Any] = {}
        if nama_lengkap is not None and nama_lengkap.strip():
            updates["nama_lengkap"] = nama_lengkap.strip()
        if nomor_induk is not None and nomor_induk.strip():
            updates["nomor_induk"] = nomor_induk.strip()
        if email is not None and email.strip():
            target_role = str(existing.get("peran") or "").strip().lower()
            updates["email"] = _validate_user_email(email, target_role)
        if tanggal_lahir is not None:
            if tanggal_lahir.strip():
                iso_birth, _ = parse_birth_date(tanggal_lahir)
                updates["tanggal_lahir"] = iso_birth
            else:
                updates["tanggal_lahir"] = None
        if update_kelas and existing.get("peran") == "mahasiswa":
            clean_kid = str(id_kelas or "").strip() or None
            if clean_kid:
                self._assert_active_class_sync(clean_kid)
            updates["id_kelas"] = clean_kid

        if not updates:
            raise ValueError("Tidak ada perubahan data pengguna.")

        # Jika email atau nama berubah, sinkronkan ke Supabase Auth (simpan payload rollback bila DB gagal)
        auth_uid = existing.get("auth_user_id")
        auth_updated = False
        rollback_auth_payload: dict[str, Any] = {}
        if auth_uid and ("email" in updates or "nama_lengkap" in updates or "nomor_induk" in updates):
            auth_payload: dict[str, Any] = {}
            if "email" in updates and updates["email"] != existing.get("email"):
                auth_payload["email"] = updates["email"]
                auth_payload["email_confirm"] = True
                if existing.get("email"):
                    rollback_auth_payload["email"] = existing["email"]
                    rollback_auth_payload["email_confirm"] = True
            if "nama_lengkap" in updates or "nomor_induk" in updates:
                auth_payload["user_metadata"] = {
                    "peran": existing.get("peran"),
                    "role": existing.get("peran"),
                    "nama_lengkap": updates.get("nama_lengkap") or existing.get("nama_lengkap"),
                    "nomor_induk": updates.get("nomor_induk") or existing.get("nomor_induk"),
                }
                rollback_auth_payload["user_metadata"] = {
                    "peran": existing.get("peran"),
                    "role": existing.get("peran"),
                    "nama_lengkap": existing.get("nama_lengkap"),
                    "nomor_induk": existing.get("nomor_induk"),
                }
            if auth_payload:
                try:
                    self.db.auth.admin.update_user_by_id(str(auth_uid), auth_payload)
                    auth_updated = True
                except Exception as exc:
                    raise ValueError(_friendly_db_error(exc)) from exc

        try:
            upd_res = (
                self.db.table("pengguna")
                .update(updates)
                .eq("id", user_id)
                .execute()
            )
            updated = (upd_res.data or [{**existing, **updates}])[0]
        except Exception as exc:
            if auth_updated and auth_uid and rollback_auth_payload:
                try:
                    self.db.auth.admin.update_user_by_id(str(auth_uid), rollback_auth_payload)
                except Exception as rb_exc:
                    logger.error("Rollback Auth gagal untuk user %s: %s", auth_uid, rb_exc)
            raise ValueError(_friendly_db_error(exc)) from exc

        # Sinkronkan anggota_kelas jika kelas mahasiswa diubah
        if update_kelas and existing.get("peran") == "mahasiswa":
            try:
                self.db.table("anggota_kelas").delete().eq("id_mahasiswa", user_id).execute()
                if id_kelas:
                    self.db.table("anggota_kelas").upsert(
                        {"id_kelas": id_kelas, "id_mahasiswa": user_id},
                        on_conflict="id_kelas,id_mahasiswa",
                    ).execute()
            except Exception as exc:
                logger.warning("Sinkronisasi anggota_kelas gagal: %s", exc)

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="pengguna",
            entitas_id=user_id,
            action="update_user",
            title="Perbarui Data Pengguna",
            detail=f"{updated.get('nama_lengkap')} ({updated.get('nomor_induk')}) diperbarui",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return updated

    async def update_user(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._update_user_sync, **kwargs)

    def _reset_password_to_dob_sync(
        self,
        *,
        user_id: str,
        override_tanggal_lahir: str | None,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        res = (
            self.db.table("pengguna")
            .select("id, auth_user_id, nama_lengkap, nomor_induk, email, tanggal_lahir, peran")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise LookupError("Pengguna tidak ditemukan.")
        u = rows[0]
        if str(u.get("peran") or "").lower() == "admin":
            raise ValueError("Kata sandi akun administrator tidak dapat direset ke tanggal lahir.")

        raw_dob = override_tanggal_lahir or u.get("tanggal_lahir")
        if not raw_dob:
            raise ValueError(
                "Pengguna belum memiliki data tanggal lahir. Isi tanggal lahir terlebih dahulu untuk mereset kata sandi."
            )
        iso_birth, default_password = parse_birth_date(raw_dob)

        auth_uid = u.get("auth_user_id")
        if not auth_uid:
            raise ValueError("Pengguna ini tidak terhubung ke akun autentikasi (auth_user_id kosong).")

        try:
            self.db.auth.admin.update_user_by_id(
                str(auth_uid),
                {"password": default_password},
            )
        except Exception as exc:
            raise ValueError(f"Gagal mereset kata sandi di Auth: {_friendly_db_error(exc)}") from exc

        self.db.table("pengguna").update(
            {
                "tanggal_lahir": iso_birth,
                "must_change_password": True,
            }
        ).eq("id", user_id).execute()

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="pengguna",
            entitas_id=user_id,
            action="reset_password",
            title="Reset Password ke Tanggal Lahir",
            detail=f"{u.get('nama_lengkap')} ({u.get('nomor_induk')}) direset ke DDMMYYYY & wajib ganti sandi",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )

        return {
            "id": user_id,
            "email": u.get("email"),
            "tanggal_lahir": iso_birth,
            "must_change_password": True,
            "message": "Kata sandi berhasil direset ke tanggal lahir (DDMMYYYY).",
        }

    async def reset_password_to_dob(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._reset_password_to_dob_sync, **kwargs)

    def _set_user_active_status_sync(
        self,
        *,
        user_id: str,
        is_active: bool,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        res = (
            self.db.table("pengguna")
            .select("id, auth_user_id, nama_lengkap, nomor_induk, email, peran")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            raise LookupError("Pengguna tidak ditemukan.")
        u = rows[0]
        if str(u.get("peran") or "").lower() == "admin" or str(u.get("id")) == str(actor.get("id") or ""):
            raise ValueError("Status akun administrator tidak dapat dinonaktifkan atau diubah dari sini.")

        auth_uid = u.get("auth_user_id")
        if auth_uid:
            try:
                # Nonaktifkan/aktifkan login di Supabase Auth tanpa menghapus data historis
                self.db.auth.admin.update_user_by_id(
                    str(auth_uid),
                    {"ban_duration": "none" if is_active else "876000h"},
                )
            except Exception as exc:
                logger.warning("Sinkronisasi ban_duration Auth untuk %s dilewati: %s", auth_uid, exc)

        self.db.table("pengguna").update({"is_active": is_active}).eq("id", user_id).execute()

        label = "Aktifkan Akun" if is_active else "Nonaktifkan Akun"
        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="pengguna",
            entitas_id=user_id,
            action="toggle_status",
            title=label,
            detail=f"{u.get('nama_lengkap')} ({u.get('nomor_induk')}) kini {'Aktif' if is_active else 'Nonaktif'}",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )

        return {"id": user_id, "is_active": is_active}

    async def set_user_active_status(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._set_user_active_status_sync, **kwargs)

    # ------------------------------------------------------------------
    # MANAJEMEN TAHUN AJARAN, BLOK & KELAS
    # ------------------------------------------------------------------
    @staticmethod
    def _is_class_active(row: dict[str, Any]) -> bool:
        status_val = str(row.get("status") or "").strip().lower()
        if status_val in {"aktif", "arsip"}:
            return status_val == "aktif"
        return row.get("is_active") is not False

    @classmethod
    def _class_status(cls, row: dict[str, Any]) -> str:
        return "aktif" if cls._is_class_active(row) else "arsip"

    def _list_classes_sync(self) -> dict[str, Any]:
        try:
            kelas_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, id_dosen, tahun_ajaran, status, is_active, created_at")
                .order("tahun_ajaran", desc=True)
                .order("nama_kelas", desc=False)
                .execute()
            )
        except Exception:
            kelas_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, id_dosen, tahun_ajaran, is_active, created_at")
                .order("tahun_ajaran", desc=True)
                .order("nama_kelas", desc=False)
                .execute()
            )
        kelas_rows = list(kelas_res.data or [])

        users_res = (
            self.db.table("pengguna")
            .select("id, nama_lengkap, nomor_induk, email, peran, id_kelas, is_active")
            .in_("peran", ["dosen", "mahasiswa"])
            .order("nama_lengkap", desc=False)
            .limit(5000)
            .execute()
        )
        all_users = list(users_res.data or [])
        dosen_list = [u for u in all_users if u.get("peran") == "dosen"]
        mhs_list = [u for u in all_users if u.get("peran") == "mahasiswa"]
        user_by_id = {str(u["id"]): u for u in all_users if u.get("id")}

        # Plotting dosen (dosen_kelas)
        lecturers_by_class: dict[str, list[dict[str, Any]]] = {}
        try:
            dk_res = self.db.table("dosen_kelas").select("id, id_kelas, id_dosen").limit(5000).execute()
            for row in dk_res.data or []:
                kid = str(row.get("id_kelas") or "")
                did = str(row.get("id_dosen") or "")
                du = user_by_id.get(did)
                if kid and did:
                    lecturers_by_class.setdefault(kid, []).append(
                        {
                            "id_dosen": did,
                            "nama_lengkap": (du or {}).get("nama_lengkap") or "Dosen",
                            "nomor_induk": (du or {}).get("nomor_induk") or "-",
                            "email": (du or {}).get("email") or "",
                            "peran": "dosen",
                        }
                    )
        except Exception as exc:
            logger.debug("Gagal membaca dosen_kelas: %s", exc)

        # Anggota mahasiswa per kelas (gabungkan anggota_kelas + pengguna.id_kelas)
        members_by_class: dict[str, set[str]] = {}
        try:
            ak_res = self.db.table("anggota_kelas").select("id_kelas, id_mahasiswa").limit(10000).execute()
            for row in ak_res.data or []:
                kid = str(row.get("id_kelas") or "")
                mid = str(row.get("id_mahasiswa") or "")
                if kid and mid:
                    members_by_class.setdefault(kid, set()).add(mid)
        except Exception as exc:
            logger.debug("Gagal membaca anggota_kelas: %s", exc)

        for m in mhs_list:
            kid = str(m.get("id_kelas") or "")
            mid = str(m.get("id") or "")
            if kid and mid:
                members_by_class.setdefault(kid, set()).add(mid)

        # Hitung jumlah tugas praktikum per kelas (untuk proteksi hapus kelas)
        tugas_count_by_class: dict[str, int] = {}
        try:
            tp_res = self.db.table("tugas_praktikum").select("id, id_kelas").limit(5000).execute()
            for row in tp_res.data or []:
                kid = str(row.get("id_kelas") or "")
                if kid:
                    tugas_count_by_class[kid] = tugas_count_by_class.get(kid, 0) + 1
        except Exception as exc:
            logger.debug("Gagal membaca tugas_praktikum untuk hitung relasi kelas: %s", exc)

        items: list[dict[str, Any]] = []
        years_set: set[str] = set()
        for k in kelas_rows:
            kid = str(k["id"])
            ta = str(k.get("tahun_ajaran") or "2026/2027")
            years_set.add(ta)

            lecturers = list(lecturers_by_class.get(kid, []))
            fallback_did = str(k.get("id_dosen") or "")
            if fallback_did and not any(x["id_dosen"] == fallback_did for x in lecturers):
                du = user_by_id.get(fallback_did)
                lecturers.insert(
                    0,
                    {
                        "id_dosen": fallback_did,
                        "nama_lengkap": (du or {}).get("nama_lengkap") or "Dosen",
                        "nomor_induk": (du or {}).get("nomor_induk") or "-",
                        "email": (du or {}).get("email") or "",
                        "peran": "dosen",
                    },
                )

            member_ids = sorted(members_by_class.get(kid, set()))
            tugas_count = tugas_count_by_class.get(kid, 0)
            is_act = self._is_class_active(k)
            st_val = "aktif" if is_act else "arsip"
            items.append(
                {
                    "id": kid,
                    "nama_kelas": k.get("nama_kelas") or "Kelas",
                    "kode_kelas": k.get("kode_kelas") or "",
                    "tahun_ajaran": ta,
                    "status": st_val,
                    "is_active": is_act,
                    "created_at": k.get("created_at"),
                    "lecturers": lecturers,
                    "member_ids": member_ids,
                    "member_count": len(member_ids),
                    "tugas_count": tugas_count,
                    "can_delete": len(member_ids) == 0 and len(lecturers) == 0 and tugas_count == 0,
                }
            )

        return {
            "items": items,
            "tahun_ajaran_list": sorted(years_set, reverse=True),
            "dosen_options": [
                {
                    "id": str(d["id"]),
                    "nama_lengkap": d.get("nama_lengkap") or "Dosen",
                    "nomor_induk": d.get("nomor_induk") or "-",
                    "email": d.get("email") or "",
                    "is_active": d.get("is_active") is not False,
                }
                for d in dosen_list
            ],
            "mahasiswa_options": [
                {
                    "id": str(m["id"]),
                    "nama_lengkap": m.get("nama_lengkap") or "Mahasiswa",
                    "nomor_induk": m.get("nomor_induk") or "-",
                    "email": m.get("email") or "",
                    "id_kelas": m.get("id_kelas"),
                    "is_active": m.get("is_active") is not False,
                }
                for m in mhs_list
            ],
        }

    async def list_classes(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._list_classes_sync)

    @staticmethod
    def _generate_class_code(nama_kelas: str, tahun_ajaran: str) -> str:
        clean_nama = (nama_kelas or "").strip()
        clean_ta = (tahun_ajaran or "").strip()

        # Ambil 4 digit tahun pertama dari tahun_ajaran (mis. "2026/2027" -> "2026")
        year_match = re.search(r"\b(\d{4})\b", clean_ta)
        year_part = year_match.group(1) if year_match else str(datetime.now(timezone.utc).year)

        # Ekstrak identitas kelas (mis. "Kelas A" / "Blok Farmasi — Kelas A" -> "A")
        kelas_match = re.search(r"\bkelas\s+([a-z0-9]{1,6})\b", clean_nama, flags=re.IGNORECASE)
        if kelas_match:
            class_part = kelas_match.group(1).upper()
        else:
            tokens = re.findall(r"[a-z0-9]+", clean_nama, flags=re.IGNORECASE)
            if tokens and len(tokens[-1]) <= 4:
                class_part = tokens[-1].upper()
            else:
                class_part = re.sub(r"[^A-Z0-9]", "", clean_nama.upper())[:12]

        class_part = (class_part or "KLS")[: max(1, 20 - len(year_part))]
        return f"{class_part}{year_part}"

    def _create_class_sync(
        self,
        *,
        nama_kelas: str,
        kode_kelas: str | None,
        tahun_ajaran: str,
        is_active: bool,
        status: str | None = None,
        lecturers: list[dict[str, str]],
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        clean_nama = (nama_kelas or "").strip()
        clean_ta = (tahun_ajaran or "2026/2027").strip()
        if not clean_nama:
            raise ValueError("Nama kelas wajib diisi.")
        explicit_kode = (kode_kelas or "").strip().upper()
        clean_kode = explicit_kode or self._generate_class_code(clean_nama, clean_ta)

        resolved_status = (status or ("aktif" if is_active else "arsip")).strip().lower()
        if resolved_status not in {"aktif", "arsip"}:
            resolved_status = "aktif" if is_active else "arsip"
        resolved_active = resolved_status == "aktif"

        dedup_lecturer_ids = list(
            dict.fromkeys(
                str(l.get("id_dosen") or "").strip()
                for l in (lecturers or [])
                if str(l.get("id_dosen") or "").strip()
            )
        )
        if dedup_lecturer_ids:
            self._assert_valid_lecturers_sync(dedup_lecturer_ids)
        primary_dosen = dedup_lecturer_ids[0] if dedup_lecturer_ids else None

        payload = {
            "nama_kelas": clean_nama,
            "kode_kelas": clean_kode,
            "tahun_ajaran": clean_ta,
            "status": resolved_status,
            "is_active": resolved_active,
            "id_dosen": primary_dosen,
        }
        try:
            res = self.db.table("kelas").insert(payload).execute()
            created = (res.data or [payload])[0]
        except Exception as exc:
            err_msg = str(exc).lower()
            if "status" in err_msg and ("column" in err_msg or "schema" in err_msg):
                logger.warning("Kolom status belum ada di tabel kelas; jalankan migrations/add_status_kelas.sql.")
                fallback_payload = {k: v for k, v in payload.items() if k != "status"}
                try:
                    res = self.db.table("kelas").insert(fallback_payload).execute()
                    created = (res.data or [fallback_payload])[0]
                except Exception as exc2:
                    raise ValueError(_friendly_db_error(exc2)) from exc2
            else:
                raise ValueError(_friendly_db_error(exc)) from exc

        kid = str(created.get("id") or "")
        if kid and lecturers:
            rows_dk = [
                {
                    "id_kelas": kid,
                    "id_dosen": str(l["id_dosen"]),
                }
                for l in lecturers
                if l.get("id_dosen")
            ]
            if rows_dk:
                self.db.table("dosen_kelas").upsert(rows_dk, on_conflict="id_kelas,id_dosen").execute()

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=kid,
            action="create_class",
            title="Buat Kelas Baru",
            detail=f"{clean_nama} ({clean_kode}) · T.A. {clean_ta}",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return created

    async def create_class(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._create_class_sync, **kwargs)

    def _update_class_sync(
        self,
        *,
        class_id: str,
        nama_kelas: str | None,
        kode_kelas: str | None,
        tahun_ajaran: str | None,
        is_active: bool | None,
        status: str | None = None,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        existing_res = (
            self.db.table("kelas")
            .select("id, nama_kelas, kode_kelas, tahun_ajaran")
            .eq("id", class_id)
            .limit(1)
            .execute()
        )
        existing_rows = existing_res.data or []
        if not existing_rows:
            raise LookupError("Kelas tidak ditemukan.")
        existing = existing_rows[0]

        updates: dict[str, Any] = {}
        next_nama = str(existing.get("nama_kelas") or "")
        next_ta = str(existing.get("tahun_ajaran") or "2026/2027")

        if nama_kelas is not None and nama_kelas.strip():
            next_nama = nama_kelas.strip()
            updates["nama_kelas"] = next_nama
        if tahun_ajaran is not None and tahun_ajaran.strip():
            next_ta = tahun_ajaran.strip()
            updates["tahun_ajaran"] = next_ta
        explicit_kode = kode_kelas.strip().upper() if (kode_kelas is not None and kode_kelas.strip()) else ""
        if explicit_kode:
            if explicit_kode != str(existing.get("kode_kelas") or "").upper():
                updates["kode_kelas"] = explicit_kode
        elif not str(existing.get("kode_kelas") or "").strip():
            updates["kode_kelas"] = self._generate_class_code(next_nama, next_ta)
        if status is not None and status.strip().lower() in {"aktif", "arsip"}:
            st = status.strip().lower()
            updates["status"] = st
            updates["is_active"] = st == "aktif"
        elif is_active is not None:
            updates["is_active"] = is_active
            updates["status"] = "aktif" if is_active else "arsip"

        if not updates:
            raise ValueError("Tidak ada perubahan data kelas.")

        try:
            res = self.db.table("kelas").update(updates).eq("id", class_id).execute()
            rows = res.data or []
            if not rows:
                raise LookupError("Kelas tidak ditemukan.")
            updated = rows[0]
        except LookupError:
            raise
        except Exception as exc:
            err_msg = str(exc).lower()
            if "status" in updates and "status" in err_msg and ("column" in err_msg or "schema" in err_msg):
                fallback_updates = {k: v for k, v in updates.items() if k != "status"}
                try:
                    res = self.db.table("kelas").update(fallback_updates).eq("id", class_id).execute()
                    rows = res.data or []
                    if not rows:
                        raise LookupError("Kelas tidak ditemukan.")
                    updated = rows[0]
                except LookupError:
                    raise
                except Exception as exc2:
                    raise ValueError(_friendly_db_error(exc2)) from exc2
            else:
                raise ValueError(_friendly_db_error(exc)) from exc

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=class_id,
            action="update_class",
            title="Perbarui Kelas",
            detail=f"{updated.get('nama_kelas')} ({updated.get('kode_kelas')}) · T.A. {updated.get('tahun_ajaran')}",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return updated

    async def update_class(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._update_class_sync, **kwargs)

    def _set_class_status_sync(
        self,
        *,
        class_id: str,
        status: str,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        clean_status = (status or "").strip().lower()
        if clean_status not in {"aktif", "arsip"}:
            raise ValueError("Status kelas harus 'aktif' atau 'arsip'.")

        is_act = clean_status == "aktif"
        updates = {"status": clean_status, "is_active": is_act}
        try:
            res = self.db.table("kelas").update(updates).eq("id", class_id).execute()
            rows = res.data or []
            if not rows:
                raise LookupError("Kelas tidak ditemukan.")
            updated = rows[0]
        except LookupError:
            raise
        except Exception as exc:
            err_msg = str(exc).lower()
            if "status" in err_msg and ("column" in err_msg or "schema" in err_msg):
                res = self.db.table("kelas").update({"is_active": is_act}).eq("id", class_id).execute()
                rows = res.data or []
                if not rows:
                    raise LookupError("Kelas tidak ditemukan.")
                updated = rows[0]
            else:
                raise ValueError(_friendly_db_error(exc)) from exc

        action = "restore_class" if is_act else "archive_class"
        title = "Pulihkan Kelas" if is_act else "Arsipkan Kelas"
        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=class_id,
            action=action,
            title=title,
            detail=f"{updated.get('nama_kelas')} ({updated.get('kode_kelas')}) kini berstatus {'Aktif' if is_act else 'Arsip'}",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return {"id": class_id, "status": clean_status, "is_active": is_act}

    async def set_class_status(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._set_class_status_sync, **kwargs)

    def _delete_class_sync(
        self,
        *,
        class_id: str,
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        k_res = (
            self.db.table("kelas")
            .select("id, nama_kelas, kode_kelas, id_dosen")
            .eq("id", class_id)
            .limit(1)
            .execute()
        )
        rows = k_res.data or []
        if not rows:
            raise LookupError("Kelas tidak ditemukan.")
        kls = rows[0]

        # Cek 1: Anggota mahasiswa (pengguna.id_kelas + anggota_kelas)
        mhs_ids: set[str] = set()
        m_res = self.db.table("pengguna").select("id").eq("id_kelas", class_id).execute()
        for r in m_res.data or []:
            if r.get("id"):
                mhs_ids.add(str(r["id"]))
        try:
            ak_res = self.db.table("anggota_kelas").select("id_mahasiswa").eq("id_kelas", class_id).execute()
            for r in ak_res.data or []:
                if r.get("id_mahasiswa"):
                    mhs_ids.add(str(r["id_mahasiswa"]))
        except Exception:
            pass

        # Cek 2: Plotting dosen (dosen_kelas + kelas.id_dosen)
        dosen_ids: set[str] = set()
        if kls.get("id_dosen"):
            dosen_ids.add(str(kls["id_dosen"]))
        try:
            dk_res = self.db.table("dosen_kelas").select("id_dosen").eq("id_kelas", class_id).execute()
            for r in dk_res.data or []:
                if r.get("id_dosen"):
                    dosen_ids.add(str(r["id_dosen"]))
        except Exception:
            pass

        # Cek 3: Penugasan praktikum (tugas_praktikum)
        tp_res = self.db.table("tugas_praktikum").select("id").eq("id_kelas", class_id).execute()
        tugas_count = len(tp_res.data or [])

        blockers: list[str] = []
        if len(mhs_ids) > 0:
            blockers.append(f"{len(mhs_ids)} mahasiswa")
        if len(dosen_ids) > 0:
            blockers.append(f"{len(dosen_ids)} dosen")
        if tugas_count > 0:
            blockers.append(f"{tugas_count} tugas praktikum")

        if blockers:
            raise ValueError(
                f"Kelas tidak dapat dihapus karena masih memiliki data terkait ({', '.join(blockers)}). "
                "Gunakan opsi Arsipkan agar riwayat nilai dan audit tetap terjaga."
            )

        try:
            self.db.table("kelas").delete().eq("id", class_id).execute()
        except Exception as exc:
            raise ValueError(_friendly_db_error(exc)) from exc

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=class_id,
            action="delete_class",
            title="Hapus Kelas Kosong",
            detail=f"{kls.get('nama_kelas')} ({kls.get('kode_kelas')}) dihapus permanen",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return {"id": class_id, "deleted": True}

    async def delete_class(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._delete_class_sync, **kwargs)

    def _assert_active_class_sync(self, class_id: str) -> dict[str, Any]:
        try:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, status, is_active")
                .eq("id", class_id)
                .limit(1)
                .execute()
            )
        except Exception:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, is_active")
                .eq("id", class_id)
                .limit(1)
                .execute()
            )
        rows = k_res.data or []
        if not rows:
            raise ValueError("Kelas tujuan tidak ditemukan.")
        kls = rows[0]
        st = str(kls.get("status") or "").strip().lower()
        is_archived = st == "arsip" or (st != "aktif" and kls.get("is_active") is False)
        if is_archived:
            raise ValueError(
                f"Kelas {kls.get('nama_kelas') or ''} sudah diarsipkan sehingga tidak dapat menerima penempatan mahasiswa."
            )
        return kls

    def _assert_valid_lecturers_sync(self, lecturer_ids: list[str]) -> None:
        if not lecturer_ids:
            return
        valid_ids: set[str] = set()
        for i in range(0, len(lecturer_ids), 100):
            chunk = lecturer_ids[i : i + 100]
            rows = (
                self.db.table("pengguna")
                .select("id")
                .eq("peran", "dosen")
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
            valid_ids.update(str(r["id"]) for r in rows if r.get("id"))
        invalid = [did for did in lecturer_ids if did not in valid_ids]
        if invalid:
            raise ValueError("Sebagian ID pengguna yang dipilih bukan akun dosen yang valid.")

    def _set_class_lecturers_sync(
        self,
        *,
        class_id: str,
        lecturers: list[dict[str, str]],
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        k_res = self.db.table("kelas").select("id, nama_kelas, kode_kelas").eq("id", class_id).limit(1).execute()
        if not (k_res.data or []):
            raise LookupError("Kelas tidak ditemukan.")
        kls = k_res.data[0]

        dedup_ids: list[str] = []
        for l in lecturers:
            did = str(l.get("id_dosen") or "").strip()
            if did and did not in dedup_ids:
                dedup_ids.append(did)

        # Validasi seluruh ID adalah akun dosen valid SEBELUM menghapus plotting lama
        self._assert_valid_lecturers_sync(dedup_ids)

        self.db.table("dosen_kelas").delete().eq("id_kelas", class_id).execute()
        if dedup_ids:
            rows_dk = [
                {"id_kelas": class_id, "id_dosen": did}
                for did in dedup_ids
            ]
            self.db.table("dosen_kelas").insert(rows_dk).execute()

        # Sinkronkan kelas.id_dosen ke dosen pertama
        primary_dosen = dedup_ids[0] if dedup_ids else None
        self.db.table("kelas").update({"id_dosen": primary_dosen}).eq("id", class_id).execute()

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=class_id,
            action="plot_lecturers",
            title="Plotting Dosen",
            detail=f"{kls.get('nama_kelas')} ({kls.get('kode_kelas')}): {len(dedup_ids)} dosen diplot",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return {"id_kelas": class_id, "total_dosen": len(dedup_ids)}

    async def set_class_lecturers(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._set_class_lecturers_sync, **kwargs)

    def _set_class_members_sync(
        self,
        *,
        class_id: str,
        mahasiswa_ids: list[str],
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        try:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, status, is_active")
                .eq("id", class_id)
                .limit(1)
                .execute()
            )
        except Exception:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, kode_kelas, is_active")
                .eq("id", class_id)
                .limit(1)
                .execute()
            )
        if not (k_res.data or []):
            raise LookupError("Kelas tidak ditemukan.")
        kls = k_res.data[0]

        clean_ids = list(dict.fromkeys(str(mid).strip() for mid in mahasiswa_ids if str(mid).strip()))
        st_kls = str(kls.get("status") or "").strip().lower()
        is_kls_archived = st_kls == "arsip" or (st_kls != "aktif" and kls.get("is_active") is False)
        if clean_ids and is_kls_archived:
            raise ValueError(
                f"Kelas {kls.get('nama_kelas') or ''} sudah diarsipkan sehingga tidak dapat ditambahkan mahasiswa baru."
            )

        # Validasi seluruh ID adalah akun mahasiswa valid sebelum mengubah keanggotaan kelas
        if clean_ids:
            valid_mhs_ids: set[str] = set()
            for i in range(0, len(clean_ids), 100):
                chunk = clean_ids[i : i + 100]
                v_rows = (
                    self.db.table("pengguna")
                    .select("id")
                    .eq("peran", "mahasiswa")
                    .in_("id", chunk)
                    .execute()
                    .data
                    or []
                )
                valid_mhs_ids.update(str(r["id"]) for r in v_rows if r.get("id"))
            invalid_ids = [mid for mid in clean_ids if mid not in valid_mhs_ids]
            if invalid_ids:
                raise ValueError(
                    "Sebagian ID pengguna yang dipilih bukan akun mahasiswa yang valid."
                )

        # Ambil anggota lama kelas ini agar yang dikeluarkan bisa dikosongkan pengguna.id_kelas-nya
        old_ak = (
            self.db.table("anggota_kelas")
            .select("id_mahasiswa")
            .eq("id_kelas", class_id)
            .execute()
            .data
            or []
        )
        old_pengguna = (
            self.db.table("pengguna")
            .select("id")
            .eq("peran", "mahasiswa")
            .eq("id_kelas", class_id)
            .execute()
            .data
            or []
        )
        old_set = {str(r["id_mahasiswa"]) for r in old_ak if r.get("id_mahasiswa")} | {
            str(r["id"]) for r in old_pengguna if r.get("id")
        }
        new_set = set(clean_ids)
        removed_ids = list(old_set - new_set)

        # Kosongkan plotting kelas ini di anggota_kelas
        self.db.table("anggota_kelas").delete().eq("id_kelas", class_id).execute()

        if removed_ids:
            for i in range(0, len(removed_ids), 100):
                chunk = removed_ids[i : i + 100]
                self.db.table("pengguna").update({"id_kelas": None}).in_("id", chunk).eq(
                    "id_kelas", class_id
                ).execute()

        if clean_ids:
            # Pindahkan mahasiswa terpilih ke kelas ini (hapus keanggotaan kelas sebelumnya agar 1 kelas utama konsisten)
            for i in range(0, len(clean_ids), 100):
                chunk = clean_ids[i : i + 100]
                self.db.table("anggota_kelas").delete().in_("id_mahasiswa", chunk).execute()
                self.db.table("anggota_kelas").insert(
                    [{"id_kelas": class_id, "id_mahasiswa": mid} for mid in chunk]
                ).execute()
                self.db.table("pengguna").update({"id_kelas": class_id}).eq(
                    "peran", "mahasiswa"
                ).in_("id", chunk).execute()

        record_admin_log(
            db=self.db,
            actor_id=actor.get("id"),
            entitas="kelas",
            entitas_id=class_id,
            action="manage_members",
            title="Perbarui Anggota Kelas",
            detail=f"{kls.get('nama_kelas')} ({kls.get('kode_kelas')}): {len(clean_ids)} mahasiswa terdaftar",
            actor_name=str(actor.get("nama_lengkap") or "Admin"),
            actor_email=str(actor.get("email") or ""),
        )
        return {"id_kelas": class_id, "total_mahasiswa": len(clean_ids)}

    async def set_class_members(self, **kwargs: Any) -> dict[str, Any]:
        return await asyncio.to_thread(self._set_class_members_sync, **kwargs)

    # ------------------------------------------------------------------
    # LOG AUDIT & PEMELIHARAAN
    # ------------------------------------------------------------------
    def _fetch_audit_logs_sync(self, limit: int = 200) -> list[dict[str, Any]]:
        try:
            res = (
                self.db.table("log_audit")
                .select(
                    "id, aktor_id, pelaksana, kategori, aksi, rincian, status, "
                    "entitas, entitas_id, detail, created_at"
                )
                .order("created_at", desc=True)
                .limit(limit)
                .execute()
            )
            rows = res.data or []
            if rows:
                out: list[dict[str, Any]] = []
                for r in rows:
                    detail_json = r.get("detail") if isinstance(r.get("detail"), dict) else {}
                    kategori = str(r.get("kategori") or "")
                    action = str(detail_json.get("action") or _KATEGORI_TO_ACTION.get(kategori, kategori))
                    out.append(
                        {
                            "id": str(r.get("id") or ""),
                            "action": action,
                            "kategori": kategori,
                            "title": str(r.get("aksi") or ""),
                            "detail": str(r.get("rincian") or ""),
                            "actor_name": str(r.get("pelaksana") or "Sistem / Admin"),
                            "actor_email": str(detail_json.get("actor_email") or ""),
                            "status": str(r.get("status") or "sukses"),
                            "entitas": r.get("entitas"),
                            "entitas_id": str(r["entitas_id"]) if r.get("entitas_id") else None,
                            "meta": detail_json,
                            "created_at": str(r.get("created_at") or datetime.now(timezone.utc).isoformat()),
                        }
                    )
                return out
        except Exception as exc:
            logger.warning("Gagal membaca tabel log_audit (fallback in-memory): %s", exc)

        return list(_ADMIN_AUDIT_LOGS)[:limit]

    def _get_audit_and_health_sync(self) -> dict[str, Any]:
        logs = self._fetch_audit_logs_sync(limit=200)
        if not logs:
            # Seed ringkas dari aktivitas terakhir di DB jika log_audit masih benar-benar kosong
            users = (
                self.db.table("pengguna")
                .select("id, nama_lengkap, nomor_induk, email, peran, created_at")
                .in_("peran", ["mahasiswa", "dosen"])
                .order("created_at", desc=True)
                .limit(15)
                .execute()
                .data
                or []
            )
            for u in users:
                logs.append(
                    {
                        "id": f"db-user-{u['id']}",
                        "action": "create_user",
                        "kategori": "tambah_pengguna",
                        "title": f"Registrasi {str(u.get('peran') or '').title()}",
                        "detail": f"{u.get('nama_lengkap')} ({u.get('nomor_induk')}) · {u.get('email')}",
                        "actor_name": "Sistem / Admin",
                        "actor_email": "",
                        "status": "sukses",
                        "meta": {},
                        "created_at": u.get("created_at") or datetime.now(timezone.utc).isoformat(),
                    }
                )
        return {
            "logs": logs,
            "health": self._check_service_health_sync(),
        }

    async def get_audit_and_health(self) -> dict[str, Any]:
        return await asyncio.to_thread(self._get_audit_and_health_sync)
