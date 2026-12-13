"""Endpoint API Khusus Administrator VIKIE (Manajemen Pengguna, Impor Massal, Kelas, & Audit)."""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field

from app.repositories.admin_repo import SupabaseAdminRepository

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin", tags=["admin"])
MAX_IMPORT_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


def get_admin_repo(request: Request) -> SupabaseAdminRepository:
    supabase_client = getattr(request.app.state, "supabase", None)
    if supabase_client is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Koneksi database belum diinisialisasi.",
        )
    return SupabaseAdminRepository(supabase_client)


async def require_admin(
    authorization: str | None = Header(default=None),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Header Authorization Bearer diperlukan untuk akses Administrator.",
        )
    token = authorization.split(" ", 1)[1].strip()
    try:
        return await repo.verify_admin_token(token)
    except PermissionError as exc:
        msg = str(exc)
        is_auth_err = any(
            kw in msg.lower()
            for kw in (
                "tidak valid",
                "kedaluwarsa",
                "tidak ditemukan pada token",
                "token autentikasi",
                "pengguna autentikasi",
            )
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED if is_auth_err else status.HTTP_403_FORBIDDEN,
            detail=msg,
        ) from exc


# =========================================================================
# SCHEMAS
# =========================================================================
class CreateUserBody(BaseModel):
    role: str = Field(..., pattern="^(mahasiswa|dosen)$")
    nama_lengkap: str = Field(..., min_length=2, max_length=150)
    nomor_induk: str = Field(..., min_length=2, max_length=50)
    email: str = Field(..., min_length=5, max_length=150)
    tanggal_lahir: str = Field(..., min_length=6, max_length=32)
    id_kelas: str | None = None


class UpdateUserBody(BaseModel):
    nama_lengkap: str | None = Field(default=None, min_length=2, max_length=150)
    nomor_induk: str | None = Field(default=None, min_length=2, max_length=50)
    email: str | None = Field(default=None, min_length=5, max_length=150)
    tanggal_lahir: str | None = None
    id_kelas: str | None = None
    update_kelas: bool = False


class ResetPasswordBody(BaseModel):
    tanggal_lahir: str | None = None


class ToggleUserStatusBody(BaseModel):
    is_active: bool


class LecturerPlotItem(BaseModel):
    id_dosen: str = Field(..., min_length=1)
    peran: str = Field(default="dosen")


class CreateClassBody(BaseModel):
    nama_kelas: str = Field(..., min_length=1, max_length=100)
    kode_kelas: str | None = Field(default=None, max_length=20)
    tahun_ajaran: str = Field(default="2026/2027", min_length=4, max_length=20)
    is_active: bool = True
    status: Literal["aktif", "arsip"] | None = None
    lecturers: list[LecturerPlotItem] = Field(default_factory=list)


class UpdateClassBody(BaseModel):
    nama_kelas: str | None = Field(default=None, min_length=1, max_length=100)
    kode_kelas: str | None = Field(default=None, max_length=20)
    tahun_ajaran: str | None = Field(default=None, min_length=4, max_length=20)
    is_active: bool | None = None
    status: Literal["aktif", "arsip"] | None = None


class ToggleClassStatusBody(BaseModel):
    status: Literal["aktif", "arsip"]


class PlotLecturersBody(BaseModel):
    lecturers: list[LecturerPlotItem] = Field(default_factory=list)


class ClassMembersBody(BaseModel):
    mahasiswa_ids: list[str] = Field(default_factory=list)


# =========================================================================
# 1. DASHBOARD OVERVIEW & AUDIT
# =========================================================================
@router.get("/overview", status_code=status.HTTP_200_OK)
async def get_admin_overview(
    _admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.get_overview()
    except Exception as exc:
        logger.exception("Gagal memuat ringkasan dashboard admin")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memuat ringkasan dashboard admin. Silakan coba lagi.",
        ) from exc


@router.get("/audit", status_code=status.HTTP_200_OK)
async def get_admin_audit(
    _admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.get_audit_and_health()
    except Exception as exc:
        logger.exception("Gagal memuat log audit dan status layanan")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memuat log audit dan status layanan. Silakan coba lagi.",
        ) from exc


# =========================================================================
# 2. MANAJEMEN PENGGUNA (SATUAN & IMPOR MASSAL)
# =========================================================================
@router.get("/users", status_code=status.HTTP_200_OK)
async def list_admin_users(
    role: str = Query(default="mahasiswa"),
    id_kelas: str | None = Query(default=None),
    is_active: str | None = Query(default=None),
    password_status: str | None = Query(default=None),
    search: str | None = Query(default=None),
    _admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.list_users(
            role=role,
            id_kelas=id_kelas,
            is_active=is_active,
            password_status=password_status,
            search=search,
        )
    except Exception as exc:
        logger.exception("Gagal memuat daftar pengguna")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memuat daftar pengguna. Silakan coba lagi.",
        ) from exc


@router.post("/users", status_code=status.HTTP_201_CREATED)
async def create_admin_user(
    body: CreateUserBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.create_single_user(
            role=body.role,
            nama_lengkap=body.nama_lengkap,
            nomor_induk=body.nomor_induk,
            email=body.email,
            tanggal_lahir=body.tanggal_lahir,
            id_kelas=body.id_kelas,
            actor=admin,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal membuat akun pengguna")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal membuat akun pengguna. Silakan coba lagi.",
        ) from exc


@router.post("/users/import", status_code=status.HTTP_200_OK)
async def import_admin_users(
    file: UploadFile = File(...),
    role: str = Form(...),
    dry_run: bool = Form(default=False),
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        content = await file.read(MAX_IMPORT_UPLOAD_BYTES + 1)
        if len(content) > MAX_IMPORT_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Ukuran file impor melebihi batas maksimal 10 MB.",
            )
        if not content:
            raise ValueError("File yang diunggah kosong.")
        return await repo.import_users(
            role=role,
            filename=file.filename or "import.csv",
            content=content,
            dry_run=dry_run,
            actor=admin,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal memproses impor pengguna")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memproses impor pengguna. Silakan coba lagi.",
        ) from exc


@router.put("/users/{user_id}", status_code=status.HTTP_200_OK)
async def update_admin_user(
    user_id: str,
    body: UpdateUserBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.update_user(
            user_id=user_id,
            nama_lengkap=body.nama_lengkap,
            nomor_induk=body.nomor_induk,
            email=body.email,
            tanggal_lahir=body.tanggal_lahir,
            id_kelas=body.id_kelas,
            update_kelas=body.update_kelas,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal memperbarui data pengguna %s", user_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memperbarui data pengguna. Silakan coba lagi.",
        ) from exc


@router.post("/users/{user_id}/reset-password", status_code=status.HTTP_200_OK)
async def reset_admin_user_password(
    user_id: str,
    body: ResetPasswordBody | None = None,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.reset_password_to_dob(
            user_id=user_id,
            override_tanggal_lahir=body.tanggal_lahir if body else None,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal mereset kata sandi pengguna %s", user_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal mereset kata sandi pengguna. Silakan coba lagi.",
        ) from exc


@router.patch("/users/{user_id}/status", status_code=status.HTTP_200_OK)
async def toggle_admin_user_status(
    user_id: str,
    body: ToggleUserStatusBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.set_user_active_status(
            user_id=user_id,
            is_active=body.is_active,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal mengubah status akun %s", user_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal mengubah status akun. Silakan coba lagi.",
        ) from exc


# =========================================================================
# 3. MANAJEMEN TAHUN AJARAN, BLOK & KELAS
# =========================================================================
@router.get("/classes", status_code=status.HTTP_200_OK)
async def list_admin_classes(
    _admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.list_classes()
    except Exception as exc:
        logger.exception("Gagal memuat daftar kelas")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memuat daftar kelas. Silakan coba lagi.",
        ) from exc


@router.post("/classes", status_code=status.HTTP_201_CREATED)
async def create_admin_class(
    body: CreateClassBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.create_class(
            nama_kelas=body.nama_kelas,
            kode_kelas=body.kode_kelas,
            tahun_ajaran=body.tahun_ajaran,
            is_active=body.is_active,
            status=body.status,
            lecturers=[l.model_dump() for l in body.lecturers],
            actor=admin,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal membuat kelas baru")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal membuat kelas baru. Silakan coba lagi.",
        ) from exc


@router.put("/classes/{class_id}", status_code=status.HTTP_200_OK)
async def update_admin_class(
    class_id: str,
    body: UpdateClassBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.update_class(
            class_id=class_id,
            nama_kelas=body.nama_kelas,
            kode_kelas=body.kode_kelas,
            tahun_ajaran=body.tahun_ajaran,
            is_active=body.is_active,
            status=body.status,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal memperbarui kelas %s", class_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memperbarui kelas. Silakan coba lagi.",
        ) from exc


@router.put("/classes/{class_id}/lecturers", status_code=status.HTTP_200_OK)
async def plot_admin_class_lecturers(
    class_id: str,
    body: PlotLecturersBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.set_class_lecturers(
            class_id=class_id,
            lecturers=[l.model_dump() for l in body.lecturers],
            actor=admin,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal menyimpan plotting dosen kelas %s", class_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal menyimpan plotting dosen. Silakan coba lagi.",
        ) from exc


@router.put("/classes/{class_id}/members", status_code=status.HTTP_200_OK)
async def update_admin_class_members(
    class_id: str,
    body: ClassMembersBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.set_class_members(
            class_id=class_id,
            mahasiswa_ids=body.mahasiswa_ids,
            actor=admin,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal memperbarui anggota kelas %s", class_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memperbarui anggota kelas. Silakan coba lagi.",
        ) from exc


@router.patch("/classes/{class_id}/status", status_code=status.HTTP_200_OK)
async def set_admin_class_status(
    class_id: str,
    body: ToggleClassStatusBody,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.set_class_status(
            class_id=class_id,
            status=body.status,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal mengubah status kelas %s", class_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal mengubah status kelas. Silakan coba lagi.",
        ) from exc


@router.delete("/classes/{class_id}", status_code=status.HTTP_200_OK)
async def delete_admin_class(
    class_id: str,
    admin: dict[str, Any] = Depends(require_admin),
    repo: SupabaseAdminRepository = Depends(get_admin_repo),
) -> dict[str, Any]:
    try:
        return await repo.delete_class(
            class_id=class_id,
            actor=admin,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Gagal menghapus kelas %s", class_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal menghapus kelas. Silakan coba lagi.",
        ) from exc
