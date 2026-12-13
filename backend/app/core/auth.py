"""Utilitas autentikasi dan otorisasi Bearer token Supabase untuk seluruh endpoint backend."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any

from fastapi import Depends, Header, HTTPException, Request, status


@dataclass(frozen=True)
class AuthenticatedUser:
    auth_user_id: str
    user_id: str
    peran: str
    nama_lengkap: str
    email: str
    id_kelas: str | None = None
    is_active: bool = True

    @property
    def is_admin(self) -> bool:
        return self.peran == "admin"

    @property
    def is_dosen(self) -> bool:
        return self.peran == "dosen"

    @property
    def is_staff(self) -> bool:
        return self.peran in {"dosen", "admin"}

    def matches_user_id(self, candidate_id: str | None) -> bool:
        if not candidate_id:
            return False
        cand = str(candidate_id).strip()
        return cand in {self.user_id, self.auth_user_id}


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentikasi diperlukan. Silakan login terlebih dahulu.",
        )
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token autentikasi kosong atau tidak valid.",
        )
    return token


def verify_bearer_token_sync(supabase_client: Any, token: str) -> AuthenticatedUser:
    try:
        user_resp = supabase_client.auth.get_user(token)
        auth_user = getattr(user_resp, "user", None)
        if auth_user is None and isinstance(user_resp, dict):
            auth_user = user_resp.get("user")
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi login Anda tidak valid atau sudah kedaluwarsa. Silakan login ulang.",
        ) from exc

    auth_uid = getattr(auth_user, "id", None) if auth_user is not None else None
    if not auth_uid and isinstance(auth_user, dict):
        auth_uid = auth_user.get("id")
    if not auth_uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Identitas pengguna tidak ditemukan pada token autentikasi.",
        )

    auth_uid_str = str(auth_uid)
    res = (
        supabase_client.table("pengguna")
        .select("id, auth_user_id, nama_lengkap, email, peran, id_kelas, is_active")
        .eq("auth_user_id", auth_uid_str)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        res_fallback = (
            supabase_client.table("pengguna")
            .select("id, auth_user_id, nama_lengkap, email, peran, id_kelas, is_active")
            .eq("id", auth_uid_str)
            .limit(1)
            .execute()
        )
        rows = res_fallback.data or []

    if not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Profil akun Anda tidak terdaftar di sistem VIKIE.",
        )

    profile = rows[0]
    if profile.get("is_active") is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Akun Anda sedang dinonaktifkan. Hubungi Administrator.",
        )

    peran = str(profile.get("peran") or "mahasiswa").strip().lower()
    return AuthenticatedUser(
        auth_user_id=str(profile.get("auth_user_id") or auth_uid_str),
        user_id=str(profile["id"]),
        peran=peran,
        nama_lengkap=str(profile.get("nama_lengkap") or ""),
        email=str(profile.get("email") or ""),
        id_kelas=str(profile["id_kelas"]) if profile.get("id_kelas") else None,
        is_active=profile.get("is_active") is not False,
    )


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
) -> AuthenticatedUser:
    supabase_client = getattr(request.app.state, "supabase", None)
    if supabase_client is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Koneksi database belum diinisialisasi.",
        )
    token = _extract_bearer_token(authorization)
    return await asyncio.to_thread(verify_bearer_token_sync, supabase_client, token)


async def require_dosen(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    if not user.is_staff:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Akses ditolak. Endpoint ini hanya tersedia untuk Dosen atau Administrator.",
        )
    return user


def assert_student_owner_or_staff(
    target_student_id: str | None,
    user: AuthenticatedUser,
) -> None:
    if user.is_staff:
        return
    if not user.matches_user_id(target_student_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin untuk mengakses data mahasiswa lain.",
        )


def assert_session_access(
    session: dict[str, Any],
    user: AuthenticatedUser,
) -> None:
    if user.is_staff:
        return
    owner_id = str(session.get("id_mahasiswa") or "").strip()
    if not user.matches_user_id(owner_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin untuk mengakses sesi simulasi ini.",
        )


def assert_session_owner_or_admin(
    session: dict[str, Any],
    user: AuthenticatedUser,
) -> None:
    """Hanya pemilik sesi (mahasiswa terkait) atau Admin yang boleh memutasi jalannya sesi simulasi."""
    if user.is_admin:
        return
    owner_id = str(session.get("id_mahasiswa") or "").strip()
    if not user.matches_user_id(owner_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Hanya mahasiswa pemilik sesi yang dapat mengubah atau mengirim data simulasi ini.",
        )


def _dosen_teaches_student_sync(
    supabase_client: Any,
    user: AuthenticatedUser,
    student_id: str,
    session_id: str | None = None,
) -> bool:
    if not student_id:
        return False
    if user.matches_user_id(student_id):
        return True

    kelas_ids: list[str] = []
    m_res = (
        supabase_client.table("pengguna")
        .select("id, id_kelas")
        .eq("id", student_id)
        .limit(1)
        .execute()
    )
    m_row = (m_res.data or [None])[0]
    if m_row and m_row.get("id_kelas"):
        kelas_ids.append(str(m_row["id_kelas"]))

    # Cek juga tabel anggota_kelas agar tetap terbaca bila pengguna.id_kelas belum sinkron / historis
    try:
        ak_res = (
            supabase_client.table("anggota_kelas")
            .select("id_kelas")
            .eq("id_mahasiswa", student_id)
            .limit(20)
            .execute()
        )
        for r in ak_res.data or []:
            kid = str(r.get("id_kelas") or "").strip()
            if kid and kid not in kelas_ids:
                kelas_ids.append(kid)
    except Exception:
        pass

    dosen_candidates = list(dict.fromkeys([user.user_id, user.auth_user_id]))

    if kelas_ids:
        k_res = (
            supabase_client.table("kelas")
            .select("id, id_dosen")
            .in_("id", kelas_ids)
            .execute()
        )
        for k_row in k_res.data or []:
            if str(k_row.get("id_dosen") or "") in dosen_candidates:
                return True

        try:
            dk_res = (
                supabase_client.table("dosen_kelas")
                .select("id_kelas")
                .in_("id_kelas", kelas_ids)
                .in_("id_dosen", dosen_candidates)
                .limit(1)
                .execute()
            )
            if dk_res.data:
                return True
        except Exception:
            pass

    # Fallback historis khusus sesi yang pernah ditinjau dosen ini (mis. mahasiswa sudah pindah/keluar kelas)
    if session_id:
        try:
            rp_res = (
                supabase_client.table("rapor_penilaian")
                .select("id_dosen_peninjau")
                .eq("id_sesi", session_id)
                .limit(1)
                .execute()
            )
            rp_row = (rp_res.data or [None])[0]
            if rp_row and str(rp_row.get("id_dosen_peninjau") or "") in dosen_candidates:
                return True
        except Exception:
            pass
    return False


async def assert_student_access_with_scope(
    supabase_client: Any,
    target_student_id: str | None,
    user: AuthenticatedUser,
) -> None:
    if user.is_admin:
        return
    clean_target = str(target_student_id or "").strip()
    if user.matches_user_id(clean_target):
        return
    if user.is_dosen:
        allowed = await asyncio.to_thread(
            _dosen_teaches_student_sync,
            supabase_client,
            user,
            clean_target,
        )
        if allowed:
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin mengakses data mahasiswa di luar kelas yang Anda ampu.",
        )
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Anda tidak memiliki izin untuk mengakses data mahasiswa lain.",
    )


async def assert_session_access_with_scope(
    supabase_client: Any,
    session: dict[str, Any],
    user: AuthenticatedUser,
) -> None:
    if user.is_admin:
        return
    owner_id = str(session.get("id_mahasiswa") or "").strip()
    session_id = str(session.get("id") or "").strip() or None
    if user.is_dosen:
        allowed = await asyncio.to_thread(
            _dosen_teaches_student_sync,
            supabase_client,
            user,
            owner_id,
            session_id,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Anda hanya dapat mengakses sesi mahasiswa pada kelas yang Anda ampu.",
            )
        return
    assert_session_access(session, user)
