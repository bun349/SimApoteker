import asyncio
from datetime import datetime, timezone
import logging
import re
import time
from typing import Any, Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, Field

from app.core.auth import (
    AuthenticatedUser,
    assert_session_access_with_scope,
    assert_session_owner_or_admin,
    get_current_user,
)
from app.models.schemas import (
    ElevenLabsAlignmentSchema,
    EmotionSegmentSchema,
    SaveDocumentationRequest,
    SaveDocumentationResponse,
    SimulationTurnRequest,
    SimulationTurnResponse,
    StartSimulationRequest,
    StartSimulationResponse,
    SimulationFinishRequest,
    SimulationFinishResponse,
    SynthesizeSpeechRequest,
    SynthesizeSpeechResponse,
    TranscribeSpeechResponse,
)
from app.repositories.scenario_repo import SupabaseSimulationRepository
from app.services.simulation.emotion_service import (
    infer_emotion_segments,
    infer_patient_emotion,
    select_dominant_emotion,
)
from app.services.simulation.stt_service import GroqWhisperSTTService
from app.services.simulation.tts_service import ElevenLabsTTSService
from app.services.simulation.turn_service import SimulationTurnService
from app.services.simulation.finish_service import SimulationFinishService, get_finish_service

router = APIRouter(prefix="/api/simulation", tags=["simulation"])
logger = logging.getLogger(__name__)

_SESSION_DOC_LOCKS: dict[str, asyncio.Lock] = {}


def _get_session_doc_lock(session_id: str) -> asyncio.Lock:
    key = str(session_id or "").strip()
    lock = _SESSION_DOC_LOCKS.get(key)
    if lock is None:
        if len(_SESSION_DOC_LOCKS) > 512:
            idle_keys = [k for k, v in _SESSION_DOC_LOCKS.items() if not v.locked()]
            for k in idle_keys[:256]:
                _SESSION_DOC_LOCKS.pop(k, None)
        lock = asyncio.Lock()
        _SESSION_DOC_LOCKS[key] = lock
    return lock

MAX_STT_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB
ALLOWED_AUDIO_EXTENSIONS = {".webm", ".wav", ".mp3", ".m4a", ".ogg", ".opus", ".mp4", ".flac"}
ALLOWED_TTS_MODELS = frozenset(
    {
        "eleven_v4_turbo",
        "eleven_v3_conversational",
        "eleven_v3",
        "eleven_multilingual_v2",
        "eleven_flash_v2_5",
        "eleven_turbo_v2_5",
    }
)
DOC_TRANSITION_GRACE_SEC = 5
STT_RECEIPT_TTL_SEC = 600.0

# Token tanda terima hasil STT server-side agar status_asr_valid & fitur vokal tidak bisa dimanipulasi klien
_STT_RECEIPTS: dict[str, tuple[float, str, bool, dict[str, Any] | None]] = {}


def _store_stt_receipt(
    *,
    user_id: str,
    status_asr_valid: bool,
    vocal_metrics: dict[str, Any] | None,
) -> str:
    now_mono = time.monotonic()
    if len(_STT_RECEIPTS) > 2048:
        expired = [k for k, v in _STT_RECEIPTS.items() if v[0] <= now_mono]
        for k in expired:
            _STT_RECEIPTS.pop(k, None)
        if len(_STT_RECEIPTS) > 2048:
            for k in list(_STT_RECEIPTS.keys())[:512]:
                _STT_RECEIPTS.pop(k, None)
    receipt_id = uuid.uuid4().hex
    _STT_RECEIPTS[receipt_id] = (
        now_mono + STT_RECEIPT_TTL_SEC,
        str(user_id),
        bool(status_asr_valid),
        dict(vocal_metrics) if isinstance(vocal_metrics, dict) else None,
    )
    return receipt_id


def _consume_stt_receipt(
    *,
    receipt_id: str | None,
    user_id: str,
) -> tuple[bool, dict[str, Any] | None] | None:
    key = str(receipt_id or "").strip()
    if not key:
        return None
    entry = _STT_RECEIPTS.get(key)
    if entry is None:
        return None
    expires_at, owner_id, asr_valid, vocal = entry
    if expires_at <= time.monotonic() or owner_id != str(user_id):
        _STT_RECEIPTS.pop(key, None)
        return None
    _STT_RECEIPTS.pop(key, None)
    return asr_valid, vocal


def _parse_iso_utc(raw: Any) -> datetime | None:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=timezone.utc)
    s = str(raw).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _compute_authoritative_doc_timing(
    *,
    session: dict[str, Any],
    client_durasi_sec: int,
    doc_limit_active: bool,
    doc_limit_sec: int,
    now: datetime | None = None,
) -> tuple[int, bool]:
    """Hitung durasi dokumentasi & status waktu_habis secara otoritatif di server.

    - Mode praktikum: memaksa batas bawah durasi dari selisih `now - dokumentasi_dibuka_at`
      (mulai saat halaman formulir dokumentasi pertama kali dibuka; fallback ke `waktu_selesai`
      bila belum tercatat), dikurangi masa tenggang 5 detik agar manipulasi payload / reset
      sessionStorage tidak dapat menghapus status lewat waktu.
    - Mode mandiri: memakai durasi klien, dengan fallback ke selisih server bila klien
      mengirim 0 detik dalam rentang 2 jam pasca formulir dibuka/simulasi selesai.
    - Status `waktu_habis` selalu dihitung ulang di server sesuai batas waktu tugas/sesi.
    """
    clean_client = max(0, int(client_durasi_sec or 0))
    now_dt = now or datetime.now(timezone.utc)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=timezone.utc)

    cfg = session.get("konfigurasi_waktu") if isinstance(session.get("konfigurasi_waktu"), dict) else {}
    opened_at = _parse_iso_utc(cfg.get("dokumentasi_dibuka_at"))
    finished_at = _parse_iso_utc(session.get("waktu_selesai"))
    ref_start = opened_at or finished_at
    server_floor: int | None = None
    if ref_start is not None:
        raw_diff = int((now_dt - ref_start).total_seconds())
        server_floor = max(0, raw_diff - DOC_TRANSITION_GRACE_SEC)

    mode = str(session.get("mode") or "mandiri").strip().lower()
    if mode == "praktikum" and server_floor is not None:
        effective_durasi = max(clean_client, server_floor)
    elif clean_client == 0 and server_floor is not None and 0 < server_floor <= 7200:
        effective_durasi = server_floor
    else:
        effective_durasi = clean_client

    waktu_habis = bool(doc_limit_active and doc_limit_sec > 0 and effective_durasi > doc_limit_sec)
    return effective_durasi, waktu_habis


class SyncDurationRequest(BaseModel):
    durasi_detik: int = Field(ge=0)


def get_simulation_repo(request: Request) -> SupabaseSimulationRepository:
    supabase_client = getattr(request.app.state, "supabase", None)
    if supabase_client is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Koneksi database belum diinisialisasi.",
        )
    return SupabaseSimulationRepository(supabase_client)


def get_turn_service(request: Request) -> SimulationTurnService:
    repo = get_simulation_repo(request)
    return SimulationTurnService(repo=repo)


@router.post(
    "/start",
    response_model=StartSimulationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def post_simulation_start(
    payload: StartSimulationRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    turn_service: SimulationTurnService = Depends(get_turn_service),
) -> StartSimulationResponse:
    if not user.is_admin and not user.matches_user_id(payload.id_mahasiswa):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Anda tidak dapat memulai sesi simulasi atas nama pengguna lain.",
        )
    safe_payload = (
        payload.model_copy(update={"id_mahasiswa": user.user_id})
        if not user.is_admin
        else payload
    )
    try:
        return await turn_service.start_session(safe_payload)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        logger.warning("RuntimeError saat memulai sesi simulasi: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Layanan simulasi sementara tidak dapat merespons. Silakan coba lagi beberapa saat.",
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memulai sesi simulasi: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memulai sesi simulasi. Silakan coba lagi.",
        ) from exc


@router.patch("/{session_id}/pause", status_code=status.HTTP_200_OK)
async def pause_session_duration(
    session_id: str,
    payload: SyncDurationRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseSimulationRepository = Depends(get_simulation_repo),
    turn_service: SimulationTurnService = Depends(get_turn_service),
) -> dict[str, object]:
    try:
        session = await repo.get_session_by_id(session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        assert_session_owner_or_admin(session, user)
        return await turn_service.sync_active_duration(
            session_id=session_id,
            durasi_detik=payload.durasi_detik,
        )
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menyimpan durasi sesi %s: %s", session_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menyinkronkan durasi sesi.",
        ) from exc


@router.post(
    "/turn",
    response_model=SimulationTurnResponse,
    status_code=status.HTTP_200_OK,
)
async def post_simulation_turn(
    payload: SimulationTurnRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseSimulationRepository = Depends(get_simulation_repo),
    turn_service: SimulationTurnService = Depends(get_turn_service),
) -> SimulationTurnResponse:
    try:
        session = await repo.get_session_by_id(payload.session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        assert_session_owner_or_admin(session, user)

        # Cegah spoofing status_asr_valid=false / vocal_metrics mentah dari sisi klien
        verified_receipt = _consume_stt_receipt(
            receipt_id=payload.stt_receipt_id,
            user_id=user.user_id,
        )
        if verified_receipt is not None:
            auth_asr_valid, auth_vocal = verified_receipt
            safe_payload = payload.model_copy(
                update={
                    "status_asr_valid": auth_asr_valid,
                    "vocal_metrics": auth_vocal if auth_vocal is not None else payload.vocal_metrics,
                }
            )
        else:
            mode_val = str(session.get("mode") or payload.mode).strip().lower()
            if mode_val == "praktikum" and not payload.status_asr_valid:
                safe_payload = payload.model_copy(update={"status_asr_valid": True})
            else:
                safe_payload = payload

        return await turn_service.process_turn(safe_payload)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        logger.warning("RuntimeError saat memproses giliran simulasi: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Layanan pasien virtual sedang sibuk. Silakan ulangi ucapan Anda.",
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memproses giliran simulasi: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memproses balasan pasien. Silakan ulangi.",
        ) from exc


@router.post(
    "/stt",
    response_model=TranscribeSpeechResponse,
    status_code=status.HTTP_200_OK,
)
async def post_simulation_stt(
    file: UploadFile = File(...),
    context_hint: Optional[str] = Form(default=None),
    _user: AuthenticatedUser = Depends(get_current_user),
) -> TranscribeSpeechResponse:
    try:
        ctype = (file.content_type or "").lower().split(";")[0].strip()
        fname = (file.filename or "").lower().strip()
        ext = f".{fname.rsplit('.', 1)[-1]}" if "." in fname else ""
        if ctype and not (ctype.startswith("audio/") or ctype in {"video/webm", "application/octet-stream"}):
            if ext not in ALLOWED_AUDIO_EXTENSIONS:
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail="Format file audio tidak didukung untuk transkripsi.",
                )

        audio_bytes = await file.read(MAX_STT_UPLOAD_BYTES + 1)
        if len(audio_bytes) > MAX_STT_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Ukuran rekaman audio melebihi batas maksimal 15 MB.",
            )
        stt_service = GroqWhisperSTTService()
        result = await stt_service.transcribe_audio(
            audio_bytes=audio_bytes,
            filename=file.filename,
            content_type=file.content_type,
            context_hint=context_hint,
        )
        receipt_id = _store_stt_receipt(
            user_id=_user.user_id,
            status_asr_valid=result.status_asr_valid,
            vocal_metrics=result.vocal_metrics,
        )
        return TranscribeSpeechResponse(
            transcript=result.transcript,
            model=result.model,
            status_asr_valid=result.status_asr_valid,
            vocal_metrics=result.vocal_metrics,
            stt_receipt_id=receipt_id,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        logger.warning("RuntimeError saat transkripsi STT: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Layanan pengenalan suara sementara mengalami kendala. Silakan coba rekam ulang.",
        ) from exc
    except Exception as exc:
        logger.exception("Gagal mentranskripsi suara mahasiswa: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat mentranskripsi rekaman suara. Silakan coba rekam ulang.",
        ) from exc


@router.post(
    "/tts",
    response_model=SynthesizeSpeechResponse,
    status_code=status.HTTP_200_OK,
)
async def post_simulation_tts(
    payload: SynthesizeSpeechRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> SynthesizeSpeechResponse:
    try:
        if payload.voice_id and not re.fullmatch(r"[A-Za-z0-9]{10,64}", payload.voice_id.strip()):
            raise ValueError("Format voice_id tidak valid.")
        if payload.model_id and payload.model_id.strip() not in ALLOWED_TTS_MODELS:
            raise ValueError("Model suara yang dipilih tidak didukung.")
        tts_service = ElevenLabsTTSService()
        segments = infer_emotion_segments(payload.text)
        inferred_emotion, inferred_intensity = (
            select_dominant_emotion(segments)
            if segments
            else (infer_patient_emotion(payload.text), 0.72)
        )
        result = await tts_service.synthesize_with_timestamps(
            text=payload.text,
            voice_id=payload.voice_id,
            jenis_kelamin=payload.jenis_kelamin,
            kategori_usia=payload.kategori_usia,
            model_id=payload.model_id,
            emotion=inferred_emotion,
            emotion_intensity=inferred_intensity,
        )
        alignment_schema = (
            ElevenLabsAlignmentSchema(
                characters=result.alignment.characters,
                character_start_times_seconds=result.alignment.character_start_times_seconds,
                character_end_times_seconds=result.alignment.character_end_times_seconds,
            )
            if result.alignment
            else None
        )
        return SynthesizeSpeechResponse(
            audio_base64=result.audio_base64,
            audio_mime_type=result.audio_mime_type,
            alignment=alignment_schema,
            emotion=inferred_emotion,
            emotion_segments=[
                EmotionSegmentSchema(
                    text=seg.text,
                    emotion=seg.emotion,
                    intensity=seg.intensity,
                    char_start=seg.char_start,
                    char_end=seg.char_end,
                )
                for seg in segments
            ],
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except RuntimeError as exc:
        logger.warning("RuntimeError saat menghasilkan suara pasien: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Layanan suara pasien sementara mengalami kendala.",
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menghasilkan suara pasien: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menghasilkan suara pasien.",
        ) from exc


@router.post(
    "/finish",
    response_model=SimulationFinishResponse,
    status_code=status.HTTP_200_OK,
)
async def post_simulation_finish(
    payload: SimulationFinishRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseSimulationRepository = Depends(get_simulation_repo),
    finish_service: SimulationFinishService = Depends(get_finish_service),
) -> SimulationFinishResponse:
    try:
        session = await repo.get_session_by_id(payload.session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        assert_session_owner_or_admin(session, user)
        return await finish_service.finish_session(payload)
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menyelesaikan sesi simulasi: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menyelesaikan sesi simulasi. Silakan coba lagi.",
        ) from exc


@router.post(
    "/{session_id}/documentation",
    response_model=SaveDocumentationResponse,
    status_code=status.HTTP_200_OK,
)
async def save_simulation_documentation(
    session_id: str,
    body: SaveDocumentationRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseSimulationRepository = Depends(get_simulation_repo),
) -> SaveDocumentationResponse:
    try:
        session = await repo.get_session_by_id(session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        assert_session_owner_or_admin(session, user)

        if str(session.get("status_evaluasi") or "").strip().lower() == "berjalan":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Selesaikan sesi simulasi terlebih dahulu sebelum mengisi dokumentasi.",
            )

        async with _get_session_doc_lock(session_id):
            mode = str(session.get("mode") or "mandiri").strip().lower()
            if not user.is_staff:
                if mode == "praktikum":
                    existing_doc = await repo.get_documentation(session_id)
                    if existing_doc is not None:
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail="Dokumentasi praktikum sudah dikumpulkan dan tidak dapat diubah lagi.",
                        )
                locked = await repo.is_documentation_locked_for_student(session_id)
                if locked:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Dokumentasi sesi ini sudah ditinjau dosen sehingga tidak dapat diubah lagi.",
                    )

            tugas = await repo.get_practicum_task_for_session(session)
            scenario_cfg = await repo.get_scenario_eval_config(str(session.get("id_skenario") or ""))
            from app.services.evaluation.dokumentasi_engine import _resolve_doc_time_config

            doc_limit_active, doc_limit_sec, _ = _resolve_doc_time_config(session, scenario_cfg, tugas)
            effective_durasi, effective_waktu_habis = _compute_authoritative_doc_timing(
                session=session,
                client_durasi_sec=body.durasi_pengisian_detik,
                doc_limit_active=doc_limit_active,
                doc_limit_sec=doc_limit_sec,
            )
            doc_payload = body.model_dump()
            doc_payload["durasi_pengisian_detik"] = effective_durasi
            doc_payload["waktu_habis"] = effective_waktu_habis

            saved_row = await repo.save_documentation(
                session_id=session_id,
                payload=doc_payload,
            )
            return SaveDocumentationResponse(
                id=str(saved_row.get("id", "")),
                session_id=session_id,
                saved=True,
            )
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal menyimpan dokumentasi sesi %s: %s", session_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat menyimpan dokumentasi kefarmasian. Silakan coba lagi.",
        ) from exc


@router.get(
    "/{session_id}/documentation",
    status_code=status.HTTP_200_OK,
)
async def get_simulation_documentation(
    session_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: SupabaseSimulationRepository = Depends(get_simulation_repo),
) -> dict[str, object]:
    try:
        session = await repo.get_session_by_id(session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")
        await assert_session_access_with_scope(repo.db, session, user)

        doc = await repo.get_documentation(session_id)
        sess_status = str(session.get("status_evaluasi") or "").strip().lower()
        opened_at_iso: str | None = None
        cfg_existing = (
            session.get("konfigurasi_waktu")
            if isinstance(session.get("konfigurasi_waktu"), dict)
            else {}
        )
        if cfg_existing.get("dokumentasi_dibuka_at"):
            opened_at_iso = str(cfg_existing.get("dokumentasi_dibuka_at"))
        elif (
            doc is None
            and not user.is_staff
            and user.matches_user_id(session.get("id_mahasiswa"))
            and sess_status not in ("berjalan", "tidak_cukup_data", "tidak cukup data", "tidak_dapat_dinilai", "tidak dapat dinilai")
        ):
            opened_at_iso = await repo.record_documentation_opened(
                session_id=session_id,
                current_config=cfg_existing,
            )

        tugas = await repo.get_practicum_task_for_session(session)
        scenario_cfg = await repo.get_scenario_eval_config(str(session.get("id_skenario") or ""))
        from app.services.evaluation.dokumentasi_engine import _resolve_doc_time_config

        doc_limit_active, doc_limit_sec, doc_penalty = _resolve_doc_time_config(
            session, scenario_cfg, tugas
        )
        raw_forms = (
            scenario_cfg.get("formulir_dokumentasi")
            if isinstance(scenario_cfg, dict)
            else []
        )
        valid_forms = [
            f
            for f in (raw_forms if isinstance(raw_forms, list) else [])
            if f in ("Formulir 5", "Formulir 7")
        ]
        wajib_dok = bool(
            (scenario_cfg.get("wajib_dokumentasi") if isinstance(scenario_cfg, dict) else False)
            or len(valid_forms) > 0
        )
        return {
            "session_id": session_id,
            "exists": doc is not None,
            "documentation": doc,
            "session": session,
            "documentation_config": {
                "wajib_dokumentasi": wajib_dok,
                "formulir_dokumentasi": valid_forms,
            },
            "timer_config": {
                "batas_waktu_aktif": bool(doc_limit_active),
                "maks_durasi_dokumentasi_menit": max(1, int(round(doc_limit_sec / 60))),
                "penalti_overtime_dokumentasi": float(doc_penalty),
                "dokumentasi_dibuka_at": opened_at_iso,
            },
        }
    except HTTPException:
        raise
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Gagal memuat dokumentasi sesi %s: %s", session_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kendala saat memuat data dokumentasi kefarmasian.",
        ) from exc