import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.auth import (
    AuthenticatedUser,
    assert_session_access_with_scope,
    assert_student_access_with_scope,
    get_current_user,
    require_dosen,
)
from app.repositories.evaluation_repo import SupabaseEvaluationRepository
from app.services.evaluation.dokumentasi_engine import evaluate_documentation_hybrid
from app.services.evaluation.scoring_engine import (
    _has_meaningful_json,
    evaluate_session_comprehensive,
    stream_evaluate_session_comprehensive,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/evaluation", tags=["evaluation"])

_SESSION_EVAL_LOCKS: dict[str, asyncio.Lock] = {}


def _get_session_eval_lock(key: str) -> asyncio.Lock:
    clean = str(key or "").strip()
    lock = _SESSION_EVAL_LOCKS.get(clean)
    if lock is None:
        if len(_SESSION_EVAL_LOCKS) > 512:
            idle = [k for k, v in _SESSION_EVAL_LOCKS.items() if not v.locked()]
            for k in idle[:256]:
                _SESSION_EVAL_LOCKS.pop(k, None)
        lock = asyncio.Lock()
        _SESSION_EVAL_LOCKS[clean] = lock
    return lock


def get_evaluation_repo(request: Request) -> SupabaseEvaluationRepository:
    supabase_client = getattr(request.app.state, "supabase", None)
    if supabase_client is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Koneksi database belum diinisialisasi.",
        )
    return SupabaseEvaluationRepository(supabase_client)


_HIDE_FOKUS_STATUSES = frozenset(
    {"tidak_cukup_data", "tidak cukup data", "tidak_dapat_dinilai", "tidak dapat dinilai"}
)


def _should_hide_fokus_kie(
    session: dict[str, Any] | None,
    rapor: dict[str, Any] | None = None,
) -> bool:
    sess_st = str((session or {}).get("status_evaluasi") or "").strip().lower()
    rapor_st = str((rapor or {}).get("status_rapor") or "").strip().lower()
    return sess_st in _HIDE_FOKUS_STATUSES or rapor_st in _HIDE_FOKUS_STATUSES


def _build_safe_scenario_summary(
    scenario: dict[str, Any] | None,
    *,
    hide_fokus_kie: bool = False,
) -> dict[str, Any]:
    if not scenario:
        return {}
    profil = scenario.get("profil_pasien") or {}
    return {
        "id": scenario.get("id"),
        "kode_skenario": scenario.get("kode_skenario"),
        "versi": scenario.get("versi") or "0.1",
        "judul": scenario.get("judul"),
        "jenis": scenario.get("jenis"),
        "fokus_kie": None if hide_fokus_kie else scenario.get("fokus_kie"),
        "memuat_ddi": bool(scenario.get("memuat_ddi"))
        or _has_meaningful_json(scenario.get("interaksi_ditanam")),
        "bobot_komunikasi": scenario.get("bobot_komunikasi"),
        "bobot_konten": scenario.get("bobot_konten"),
        "nama_pasien": (
            (profil.get("nama_pasien") or profil.get("nama"))
            if isinstance(profil, dict)
            else None
        ),
    }


def _format_bundle_response(
    bundle: dict[str, Any],
    rapor: dict[str, Any],
) -> dict[str, Any]:
    hide_fokus = _should_hide_fokus_kie(bundle.get("session"), rapor)
    return {
        "rapor": rapor,
        "session": bundle["session"],
        "scenario": _build_safe_scenario_summary(
            bundle.get("scenario"),
            hide_fokus_kie=hide_fokus,
        ),
        "student": bundle.get("student"),
        "reviewer": bundle.get("reviewer"),
        "transcript": bundle.get("transcript") or [],
        "has_documentation": bundle.get("documentation") is not None,
        "documentation": bundle.get("documentation"),
    }


def _assert_session_finished_for_eval(session: dict[str, Any]) -> None:
    if str(session.get("status_evaluasi") or "").strip().lower() == "berjalan":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Sesi simulasi masih berlangsung. Selesaikan sesi terlebih dahulu sebelum membuka rapor.",
        )


def _assert_can_force_reeval(
    existing: dict[str, Any] | None,
    user: AuthenticatedUser,
    status_col: str,
    *,
    session_mode: str | None = None,
) -> None:
    if user.is_staff:
        return
    if str(session_mode or "").strip().lower() == "praktikum":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Evaluasi ulang pada mode Praktikum Terjadwal hanya dapat dilakukan oleh dosen.",
        )
    if not existing:
        return
    if existing.get("is_overridden") or str(existing.get(status_col) or "") == "selesai_ditinjau":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Penilaian ini sudah diverifikasi dosen sehingga tidak dapat dievaluasi ulang oleh mahasiswa.",
        )


@router.post("/session/{session_id}", status_code=status.HTTP_200_OK)
async def evaluate_session_endpoint(
    session_id: str,
    force: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    try:
        async with _get_session_eval_lock(f"rapor:{session_id}"):
            bundle = await repo.get_session_bundle(session_id)
            if not bundle:
                raise LookupError("Sesi simulasi tidak ditemukan.")
            await assert_session_access_with_scope(repo.db, bundle["session"], user)
            _assert_session_finished_for_eval(bundle["session"])
            if not bundle.get("scenario"):
                raise LookupError("Data skenario untuk sesi ini tidak ditemukan.")

            existing_rapor = bundle.get("rapor")
            if existing_rapor and not force:
                return _format_bundle_response(bundle, existing_rapor)
            if force:
                _assert_can_force_reeval(
                    existing_rapor,
                    user,
                    "status_rapor",
                    session_mode=bundle["session"].get("mode"),
                )

            rapor_payload = await evaluate_session_comprehensive(
                session=bundle["session"],
                scenario=bundle["scenario"],
                transcript_rows=bundle.get("transcript") or [],
                existing_rapor=existing_rapor,
                kamus_umum=bundle.get("kamus_umum"),
                tugas=bundle.get("tugas"),
            )
            saved_rapor = await repo.upsert_rapor(
                session_id=session_id,
                payload=rapor_payload,
                existing_rapor=existing_rapor,
            )
            return _format_bundle_response(bundle, saved_rapor)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal mengevaluasi sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat mengevaluasi sesi. Silakan coba beberapa saat lagi.",
        ) from exc


def _sse_event(event: str, data: dict[str, Any]) -> str:
    payload = json.dumps(data, ensure_ascii=False, default=str)
    return f"event: {event}\ndata: {payload}\n\n"


@router.get("/rapor/{session_id}/stream")
async def stream_session_rapor_endpoint(
    session_id: str,
    force: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> StreamingResponse:
    bundle = await repo.get_session_bundle(session_id)
    if not bundle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Sesi simulasi tidak ditemukan.",
        )
    await assert_session_access_with_scope(repo.db, bundle["session"], user)
    _assert_session_finished_for_eval(bundle["session"])
    if not bundle.get("scenario"):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Data skenario untuk sesi ini tidak ditemukan.",
        )

    existing_rapor = bundle.get("rapor")
    if force:
        _assert_can_force_reeval(
            existing_rapor,
            user,
            "status_rapor",
            session_mode=bundle["session"].get("mode"),
        )

    event_queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()

    async def _run_eval_and_persist() -> None:
        try:
            async with _get_session_eval_lock(f"rapor:{session_id}"):
                fresh_bundle = (
                    bundle
                    if (existing_rapor is not None and not force)
                    else (await repo.get_session_bundle(session_id) or bundle)
                )
                fresh_existing = fresh_bundle.get("rapor")
                if force:
                    _assert_can_force_reeval(
                        fresh_existing,
                        user,
                        "status_rapor",
                        session_mode=fresh_bundle["session"].get("mode"),
                    )
                if fresh_existing and not force:
                    await event_queue.put(
                        ("stage_complete", _format_bundle_response(fresh_bundle, fresh_existing))
                    )
                    return

                # Selama evaluasi berjalan, sembunyikan fokus_kie dulu sampai status final diketahui
                base_meta = {
                    "session": fresh_bundle["session"],
                    "scenario": _build_safe_scenario_summary(
                        fresh_bundle.get("scenario"),
                        hide_fokus_kie=True,
                    ),
                    "student": fresh_bundle.get("student"),
                    "reviewer": fresh_bundle.get("reviewer"),
                    "transcript": fresh_bundle.get("transcript") or [],
                    "has_documentation": fresh_bundle.get("documentation") is not None,
                    "documentation": fresh_bundle.get("documentation"),
                }

                async for stage_name, stage_data in stream_evaluate_session_comprehensive(
                    session=fresh_bundle["session"],
                    scenario=fresh_bundle["scenario"],
                    transcript_rows=fresh_bundle.get("transcript") or [],
                    existing_rapor=fresh_existing,
                    kamus_umum=fresh_bundle.get("kamus_umum"),
                    tugas=fresh_bundle.get("tugas"),
                ):
                    if stage_name == "stage_init":
                        await event_queue.put(("stage_init", {**base_meta, "init": stage_data}))
                    elif stage_name == "payload_ready":
                        saved_rapor = await repo.upsert_rapor(
                            session_id=session_id,
                            payload=stage_data,
                            existing_rapor=fresh_existing,
                        )
                        await event_queue.put(
                            ("stage_complete", _format_bundle_response(fresh_bundle, saved_rapor))
                        )
                    else:
                        await event_queue.put((stage_name, stage_data))
        except HTTPException as exc:
            await event_queue.put(("error", {"detail": str(exc.detail)}))
        except Exception:
            logger.exception("Gagal streaming rapor sesi %s", session_id)
            await event_queue.put(
                (
                    "error",
                    {"detail": "Terjadi kendala saat memuat rapor penilaian. Silakan coba muat ulang."},
                )
            )
        finally:
            await event_queue.put(None)

    # Jalankan evaluasi & simpan DB dalam task terpisah agar tetap tersimpan meski browser terputus
    worker_task = asyncio.create_task(_run_eval_and_persist())

    async def _event_generator():
        try:
            while True:
                item = await event_queue.get()
                if item is None:
                    break
                ev_name, ev_data = item
                yield _sse_event(ev_name, ev_data)
        except asyncio.CancelledError:
            if not worker_task.done():
                logger.info("Klien SSE terputus pada sesi %s; evaluasi dilanjutkan hingga tersimpan.", session_id)
            raise

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/rapor/{session_id}", status_code=status.HTTP_200_OK)
async def get_session_rapor_endpoint(
    session_id: str,
    auto_evaluate: bool = Query(default=True),
    force: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    try:
        async with _get_session_eval_lock(f"rapor:{session_id}"):
            bundle = await repo.get_session_bundle(session_id)
            if not bundle:
                raise LookupError("Sesi simulasi tidak ditemukan.")
            await assert_session_access_with_scope(repo.db, bundle["session"], user)
            _assert_session_finished_for_eval(bundle["session"])
            if not bundle.get("scenario"):
                raise LookupError("Data skenario untuk sesi ini tidak ditemukan.")

            existing_rapor = bundle.get("rapor")
            if existing_rapor and not force:
                return _format_bundle_response(bundle, existing_rapor)
            if force:
                _assert_can_force_reeval(
                    existing_rapor,
                    user,
                    "status_rapor",
                    session_mode=bundle["session"].get("mode"),
                )

            if not auto_evaluate:
                raise LookupError("Rapor penilaian untuk sesi ini belum tersedia.")

            rapor_payload = await evaluate_session_comprehensive(
                session=bundle["session"],
                scenario=bundle["scenario"],
                transcript_rows=bundle.get("transcript") or [],
                existing_rapor=existing_rapor,
                kamus_umum=bundle.get("kamus_umum"),
                tugas=bundle.get("tugas"),
            )
            saved_rapor = await repo.upsert_rapor(
                session_id=session_id,
                payload=rapor_payload,
                existing_rapor=existing_rapor,
            )
            return _format_bundle_response(bundle, saved_rapor)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memuat rapor sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat rapor penilaian. Silakan coba lagi.",
        ) from exc


@router.get("/latest", status_code=status.HTTP_200_OK)
async def get_latest_rapor_endpoint(
    id_mahasiswa: str = Query(..., min_length=1),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    await assert_student_access_with_scope(repo.db, id_mahasiswa, user)
    target_student_id = user.user_id if not user.is_staff else id_mahasiswa
    try:
        latest_sid = await repo.get_latest_session_id_for_student(target_student_id)
        if not latest_sid:
            raise LookupError("Belum ada sesi simulasi yang selesai untuk ditampilkan di rapor.")

        async with _get_session_eval_lock(f"rapor:{latest_sid}"):
            bundle = await repo.get_session_bundle(latest_sid)
            if not bundle or not bundle.get("scenario"):
                raise LookupError("Data sesi atau skenario terakhir tidak ditemukan.")
            _assert_session_finished_for_eval(bundle["session"])

            existing_rapor = bundle.get("rapor")
            if existing_rapor:
                return _format_bundle_response(bundle, existing_rapor)

            rapor_payload = await evaluate_session_comprehensive(
                session=bundle["session"],
                scenario=bundle["scenario"],
                transcript_rows=bundle.get("transcript") or [],
                existing_rapor=None,
                kamus_umum=bundle.get("kamus_umum"),
                tugas=bundle.get("tugas"),
            )
            saved_rapor = await repo.upsert_rapor(
                session_id=latest_sid,
                payload=rapor_payload,
                existing_rapor=None,
            )
            return _format_bundle_response(bundle, saved_rapor)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memuat rapor terakhir untuk mahasiswa %s", target_student_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat rapor terakhir. Silakan coba lagi.",
        ) from exc


@router.get("/history", status_code=status.HTTP_200_OK)
async def get_student_history_endpoint(
    id_mahasiswa: str = Query(..., min_length=1),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    await assert_student_access_with_scope(repo.db, id_mahasiswa, user)
    target_student_id = user.user_id if not user.is_staff else id_mahasiswa
    try:
        items = await repo.get_student_history(target_student_id)

        completed_items = [x for x in items if x.get("status_evaluasi") != "berjalan"]
        mandiri_count = sum(1 for x in completed_items if x.get("mode") == "mandiri")
        praktikum_count = sum(1 for x in completed_items if x.get("mode") == "praktikum")

        official_scores: list[float] = []
        ddi_scores: list[float] = []
        doc_scores: list[float] = []
        durations: list[int] = []

        for x in completed_items:
            dur = int(x.get("durasi_aktif_detik") or 0)
            if dur > 0:
                durations.append(dur)
            st_eval = str(x.get("status_evaluasi") or "").strip().lower()
            is_ungradable = st_eval in ("tidak_cukup_data", "tidak_dapat_dinilai", "tidak cukup data", "tidak dapat dinilai")
            dscore = x.get("dokumentasi_score")
            if isinstance(dscore, (int, float)) and not is_ungradable:
                doc_scores.append(float(dscore))
            rapor = x.get("rapor")
            if isinstance(rapor, dict) and not is_ungradable:
                rp_st = str(rapor.get("status_rapor") or "").strip().lower()
                if rp_st not in ("tidak_cukup_data", "tidak_dapat_dinilai"):
                    if str(x.get("mode") or "").strip().lower() == "praktikum":
                        score = rapor.get("nilai_resmi_akhir")
                        if score is None:
                            score = rapor.get("nilai_gabungan_sistem_tampil")
                        if isinstance(score, (int, float)):
                            official_scores.append(float(score))

                ddi = rapor.get("skor_penanganan_ddi")
                if isinstance(ddi, (int, float)):
                    ddi_scores.append(float(ddi))

        avg_official = (
            round(sum(official_scores) / len(official_scores), 1)
            if official_scores
            else None
        )
        avg_ddi = round(sum(ddi_scores) / len(ddi_scores), 1) if ddi_scores else None

        avg_dokumentasi = (
            round(sum(doc_scores) / len(doc_scores), 1)
            if doc_scores
            else None
        )
        avg_duration_sec = int(round(sum(durations) / len(durations))) if durations else 0

        return {
            "summary": {
                "total_sessions": len(completed_items),
                "total_all": len(items),
                "mandiri_count": mandiri_count,
                "praktikum_count": praktikum_count,
                "avg_official_score": avg_official,
                "avg_ddi_detection": avg_ddi,
                "avg_dokumentasi": avg_dokumentasi,
                "avg_duration_sec": avg_duration_sec,
            },
            "items": items,
        }
    except Exception as exc:
        logger.exception("Gagal memuat riwayat simulasi untuk mahasiswa %s", target_student_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat riwayat simulasi. Silakan coba lagi.",
        ) from exc


@router.get("/dosen/rekap", status_code=status.HTTP_200_OK)
async def get_dosen_rekap_endpoint(
    id_dosen: str = Query(..., min_length=1),
    id_kelas: str | None = Query(default=None),
    id_tugas: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    only_active_classes: bool = Query(default=False),
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    if not user.is_admin and not user.matches_user_id(id_dosen):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin melihat rekap dosen lain.",
        )
    target_dosen_id = user.user_id if not user.is_admin else id_dosen
    try:
        return await repo.get_dosen_recap(
            id_dosen=target_dosen_id,
            id_kelas=id_kelas,
            id_tugas=id_tugas,
            status_filter=status_filter,
            search=search,
            only_active_classes=only_active_classes,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Gagal memuat rekap kelas dosen %s", target_dosen_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat rekap kelas dan analitik. Silakan coba lagi.",
        ) from exc


@router.get("/dosen/antrean", status_code=status.HTTP_200_OK)
async def get_dosen_antrean_endpoint(
    id_dosen: str = Query(..., min_length=1),
    id_kelas: str | None = Query(default=None),
    id_tugas: str | None = Query(default=None),
    search: str | None = Query(default=None),
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    if not user.is_admin and not user.matches_user_id(id_dosen):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin melihat antrean tinjauan dosen lain.",
        )
    target_dosen_id = user.user_id if not user.is_admin else id_dosen
    try:
        return await repo.get_dosen_review_queue(
            id_dosen=target_dosen_id,
            id_kelas=id_kelas,
            id_tugas=id_tugas,
            search=search,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Gagal memuat antrean tinjauan dosen %s", target_dosen_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat antrean tinjauan. Silakan coba lagi.",
        ) from exc


@router.get("/dosen/sesi-terbaru", status_code=status.HTTP_200_OK)
async def get_dosen_sesi_terbaru_endpoint(
    id_dosen: str = Query(..., min_length=1),
    limit: int = Query(default=30, ge=1, le=100),
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    if not user.is_admin and not user.matches_user_id(id_dosen):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak memiliki izin melihat sesi terbaru dosen lain.",
        )
    target_dosen_id = user.user_id if not user.is_admin else id_dosen
    try:
        return await repo.get_dosen_recent_sessions(
            id_dosen=target_dosen_id,
            limit=limit,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Gagal memuat sesi terbaru dosen %s", target_dosen_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat daftar sesi terbaru mahasiswa. Silakan coba lagi.",
        ) from exc


class DosenReviewSubmitBody(BaseModel):
    id_dosen: str = Field(..., min_length=1)
    is_overridden: bool = True
    skor_komunikasi_dosen: float | None = Field(default=None, ge=0, le=100)
    skor_konten_dosen: float | None = Field(default=None, ge=0, le=100)
    nilai_resmi_akhir: int = Field(..., ge=0, le=100)
    catatan_override_butir: dict[str, Any] | None = None
    komentar_dosen_untuk_mahasiswa: str | None = None
    alasan_perubahan: str | None = None


async def _handle_dosen_review_save(
    session_id: str,
    body: DosenReviewSubmitBody,
    user: AuthenticatedUser,
    repo: SupabaseEvaluationRepository,
) -> dict[str, Any]:
    reviewer_id = user.user_id if not user.is_admin else (body.id_dosen or user.user_id)
    try:
        async with _get_session_eval_lock(f"rapor:{session_id}"):
            pre_bundle = await repo.get_session_bundle(session_id)
            if not pre_bundle:
                raise LookupError("Sesi simulasi tidak ditemukan.")
            await assert_session_access_with_scope(repo.db, pre_bundle["session"], user)
            if str(pre_bundle["session"].get("mode") or "").strip().lower() != "praktikum":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Peninjauan dan penyesuaian nilai dosen hanya berlaku untuk sesi Praktikum Terjadwal.",
                )

            updated_rapor = await repo.submit_dosen_review(
                session_id=session_id,
                id_dosen=reviewer_id,
                is_overridden=body.is_overridden,
                skor_komunikasi_dosen=body.skor_komunikasi_dosen,
                skor_konten_dosen=body.skor_konten_dosen,
                nilai_resmi_akhir=body.nilai_resmi_akhir,
                catatan_override_butir=body.catatan_override_butir,
                komentar_dosen_untuk_mahasiswa=body.komentar_dosen_untuk_mahasiswa,
                alasan_perubahan=body.alasan_perubahan,
            )
            bundle = await repo.get_session_bundle(session_id)
            if bundle:
                return _format_bundle_response(bundle, updated_rapor)
            return {"rapor": updated_rapor}
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menyimpan tinjauan dosen sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menyimpan tinjauan dosen. Silakan coba lagi.",
        ) from exc


@router.put("/dosen/rapor/{session_id}/review", status_code=status.HTTP_200_OK)
async def put_dosen_rapor_review_endpoint(
    session_id: str,
    body: DosenReviewSubmitBody,
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    return await _handle_dosen_review_save(session_id, body, user, repo)


def _parse_utc_ts(raw: Any) -> datetime | None:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=timezone.utc)
    try:
        s = str(raw).strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _is_doc_eval_stale(
    documentation: dict[str, Any] | None,
    existing_eval: dict[str, Any] | None,
) -> bool:
    """Cek apakah formulir dokumentasi diperbarui lebih baru dari evaluasi yang belum ditinjau dosen."""
    if not documentation or not existing_eval:
        return False
    if existing_eval.get("is_overridden") or str(existing_eval.get("status_penilaian") or "") == "selesai_ditinjau":
        return False
    doc_id = str(documentation.get("id") or "")
    eval_doc_id = str(existing_eval.get("id_dokumentasi") or "")
    if doc_id and eval_doc_id and doc_id != eval_doc_id:
        return True
    doc_ts = _parse_utc_ts(documentation.get("updated_at"))
    eval_ts = _parse_utc_ts(existing_eval.get("updated_at"))
    return doc_ts is not None and eval_ts is not None and doc_ts > eval_ts


# =========================================================================
# PENILAIAN DOKUMENTASI KEFARMASIAN (TERPISAH DARI RAPOR KIE LISAN)
# =========================================================================
async def _resolve_documentation_eval(
    *,
    session_id: str,
    auto_evaluate: bool,
    force: bool,
    user: AuthenticatedUser,
    repo: SupabaseEvaluationRepository,
) -> dict[str, Any]:
    async with _get_session_eval_lock(f"doc:{session_id}"):
        bundle = await repo.get_session_bundle(session_id)
        if not bundle:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        await assert_session_access_with_scope(repo.db, bundle["session"], user)
        _assert_session_finished_for_eval(bundle["session"])

        documentation = bundle.get("documentation")
        existing_eval, reviewer = await repo.get_documentation_evaluation(session_id)

        sess_summary = {
            "id": session_id,
            "mode": bundle["session"].get("mode"),
            "status_evaluasi": bundle["session"].get("status_evaluasi"),
        }
        hide_fokus = _should_hide_fokus_kie(bundle["session"], bundle.get("rapor"))

        # Jika belum diisi mahasiswa, langsung kembalikan status belum_diisi
        if not documentation:
            empty_eval = await evaluate_documentation_hybrid(
                session=bundle["session"],
                scenario=bundle.get("scenario") or {},
                transcript_rows=bundle.get("transcript") or [],
                documentation=None,
                existing_eval=None,
            )
            return {
                "session_id": session_id,
                "exists": False,
                "persisted": False,
                "session": sess_summary,
                "documentation": None,
                "evaluation": empty_eval,
                "reviewer": None,
                "scenario": _build_safe_scenario_summary(bundle.get("scenario"), hide_fokus_kie=hide_fokus),
            }

        if force:
            _assert_can_force_reeval(
                existing_eval,
                user,
                "status_penilaian",
                session_mode=bundle["session"].get("mode"),
            )

        is_stale = _is_doc_eval_stale(documentation, existing_eval)

        # Jika sudah dievaluasi, masih mutakhir, bukan force, & bukan belum_diisi, kembalikan yang tersimpan
        if (
            existing_eval
            and not force
            and not is_stale
            and str(existing_eval.get("status_penilaian") or "") != "belum_diisi"
        ):
            return {
                "session_id": session_id,
                "exists": True,
                "persisted": True,
                "session": sess_summary,
                "documentation": documentation,
                "evaluation": existing_eval,
                "reviewer": reviewer,
                "scenario": _build_safe_scenario_summary(bundle.get("scenario"), hide_fokus_kie=hide_fokus),
            }

        if not auto_evaluate and not force:
            return {
                "session_id": session_id,
                "exists": True,
                "persisted": existing_eval is not None,
                "session": sess_summary,
                "documentation": documentation,
                "evaluation": existing_eval,
                "reviewer": reviewer,
                "scenario": _build_safe_scenario_summary(bundle.get("scenario"), hide_fokus_kie=hide_fokus),
            }

        computed = await evaluate_documentation_hybrid(
            session=bundle["session"],
            scenario=bundle.get("scenario") or {},
            transcript_rows=bundle.get("transcript") or [],
            documentation=documentation,
            existing_eval=existing_eval,
            tugas=bundle.get("tugas"),
        )
        saved, persisted = await repo.upsert_documentation_evaluation(
            session_id=session_id,
            payload=computed,
        )
        return {
            "session_id": session_id,
            "exists": True,
            "persisted": persisted,
            "session": sess_summary,
            "documentation": documentation,
            "evaluation": saved,
            "reviewer": reviewer,
            "scenario": _build_safe_scenario_summary(bundle.get("scenario"), hide_fokus_kie=hide_fokus),
        }


@router.get("/dokumentasi/{session_id}", status_code=status.HTTP_200_OK)
async def get_documentation_evaluation_endpoint(
    session_id: str,
    auto_evaluate: bool = Query(default=True),
    force: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    try:
        return await _resolve_documentation_eval(
            session_id=session_id,
            auto_evaluate=auto_evaluate,
            force=force,
            user=user,
            repo=repo,
        )
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memuat penilaian dokumentasi sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat penilaian dokumentasi. Silakan coba lagi.",
        ) from exc


@router.post("/dokumentasi/{session_id}", status_code=status.HTTP_200_OK)
async def evaluate_documentation_endpoint(
    session_id: str,
    force: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    try:
        return await _resolve_documentation_eval(
            session_id=session_id,
            auto_evaluate=True,
            force=force,
            user=user,
            repo=repo,
        )
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal mengevaluasi dokumentasi sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat mengevaluasi dokumentasi. Silakan coba lagi.",
        ) from exc


class DosenDocReviewSubmitBody(BaseModel):
    id_dosen: str = Field(..., min_length=1)
    is_overridden: bool | None = None
    skor_kelengkapan_dosen: float | None = Field(default=None, ge=0, le=100)
    skor_akurasi_dosen: float | None = Field(default=None, ge=0, le=100)
    skor_konsistensi_dosen: float | None = Field(default=None, ge=0, le=100)
    nilai_resmi_dokumentasi: int = Field(..., ge=0, le=100)
    catatan_override_butir: list[dict[str, Any]] | None = None
    komentar_dosen_dokumentasi: str | None = None
    alasan_perubahan: str | None = None


@router.put("/dosen/dokumentasi/{session_id}/review", status_code=status.HTTP_200_OK)
async def put_dosen_documentation_review_endpoint(
    session_id: str,
    body: DosenDocReviewSubmitBody,
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    reviewer_id = user.user_id if not user.is_admin else (body.id_dosen or user.user_id)
    try:
        async with _get_session_eval_lock(f"doc:{session_id}"):
            pre_bundle = await repo.get_session_bundle(session_id)
            if not pre_bundle:
                raise LookupError("Sesi simulasi tidak ditemukan.")
            await assert_session_access_with_scope(repo.db, pre_bundle["session"], user)
            if str(pre_bundle["session"].get("mode") or "").strip().lower() != "praktikum":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Peninjauan dan penyesuaian nilai dokumentasi dosen hanya berlaku untuk sesi Praktikum Terjadwal.",
                )

            updated = await repo.submit_dosen_documentation_review(
                session_id=session_id,
                id_dosen=reviewer_id,
                is_overridden=body.is_overridden,
                skor_kelengkapan_dosen=body.skor_kelengkapan_dosen,
                skor_akurasi_dosen=body.skor_akurasi_dosen,
                skor_konsistensi_dosen=body.skor_konsistensi_dosen,
                nilai_resmi_dokumentasi=body.nilai_resmi_dokumentasi,
                catatan_override_butir=body.catatan_override_butir,
                komentar_dosen_dokumentasi=body.komentar_dosen_dokumentasi,
                alasan_perubahan=body.alasan_perubahan,
            )
            _, reviewer = await repo.get_documentation_evaluation(session_id)
            return {
                "session_id": session_id,
                "evaluation": updated,
                "reviewer": reviewer,
            }
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menyimpan tinjauan dokumentasi dosen sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menyimpan tinjauan dokumentasi dosen. Silakan coba lagi.",
        ) from exc


class ReopenPracticumAttemptBody(BaseModel):
    alasan: str | None = Field(default=None, max_length=500)


@router.post("/dosen/sessions/{session_id}/reopen-attempt", status_code=status.HTTP_200_OK)
async def post_dosen_reopen_practicum_attempt_endpoint(
    session_id: str,
    body: ReopenPracticumAttemptBody | None = None,
    user: AuthenticatedUser = Depends(require_dosen),
    repo: SupabaseEvaluationRepository = Depends(get_evaluation_repo),
) -> dict[str, Any]:
    try:
        async with _get_session_eval_lock(f"reopen:{session_id}"):
            bundle = await repo.get_session_bundle(session_id)
            if not bundle:
                raise LookupError("Sesi simulasi tidak ditemukan.")
            await assert_session_access_with_scope(repo.db, bundle["session"], user)
            result = await repo.reopen_practicum_attempt(
                session_id=session_id,
                id_dosen=user.user_id,
                alasan=body.alasan if body else None,
            )
            return {
                **result,
                "message": "Percobaan praktikum berhasil dibuka kembali. Mahasiswa kini dapat mengerjakan skenario ini ulang.",
            }
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal membuka ulang percobaan praktikum untuk sesi %s", session_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat membuka ulang percobaan praktikum. Silakan coba lagi.",
        ) from exc
