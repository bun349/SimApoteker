import asyncio
from datetime import datetime, timezone
from typing import Any, Protocol

from app.models.schemas import (
    ElevenLabsAlignmentSchema,
    EmotionSegmentSchema,
    SimulationTurnRequest,
    SimulationTurnResponse,
    StartSimulationRequest,
    StartSimulationResponse,
    TurnHistoryItem,
)
from app.services.simulation.context_builder import build_patient_persona_context
from app.services.simulation.emotion_service import (
    EmotionSegment,
    infer_emotion_segments,
    infer_patient_emotion,
    select_dominant_emotion,
)
from app.services.simulation.gemini_patient import GeminiPatientService
from app.services.simulation.tts_service import ElevenLabsTTSService, TTSResult
from app.services.vocal.vocal_observer import format_rentang_waktu

_SESSION_TURN_LOCKS: dict[str, asyncio.Lock] = {}
_SESSION_START_LOCKS: dict[str, asyncio.Lock] = {}


def _get_session_turn_lock(session_id: str) -> asyncio.Lock:
    key = str(session_id or "").strip()
    lock = _SESSION_TURN_LOCKS.get(key)
    if lock is None:
        if len(_SESSION_TURN_LOCKS) > 512:
            idle_keys = [k for k, v in _SESSION_TURN_LOCKS.items() if not v.locked()]
            for k in idle_keys[:256]:
                _SESSION_TURN_LOCKS.pop(k, None)
        lock = asyncio.Lock()
        _SESSION_TURN_LOCKS[key] = lock
    return lock


def _get_session_start_lock(id_mahasiswa: str, skenario_id: str, mode: str) -> asyncio.Lock:
    key = f"{str(id_mahasiswa or '').strip()}::{str(skenario_id or '').strip()}::{str(mode or '').strip().lower()}"
    lock = _SESSION_START_LOCKS.get(key)
    if lock is None:
        if len(_SESSION_START_LOCKS) > 512:
            idle_keys = [k for k, v in _SESSION_START_LOCKS.items() if not v.locked()]
            for k in idle_keys[:256]:
                _SESSION_START_LOCKS.pop(k, None)
        lock = asyncio.Lock()
        _SESSION_START_LOCKS[key] = lock
    return lock


class SimulationRepository(Protocol):
    async def get_scenario_for_simulation(
        self,
        *,
        skenario_id: str,
        mode: str,
    ) -> dict[str, Any] | None: ...

    async def get_active_session(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
        mode: str,
    ) -> dict[str, Any] | None: ...

    async def check_student_class_active_for_practicum(
        self,
        *,
        id_mahasiswa: str,
    ) -> tuple[bool, str | None]: ...

    async def check_practicum_deadline_allowed(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> tuple[bool, str | None]: ...

    async def has_completed_practicum_attempt(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> bool: ...

    async def get_session_by_id(self, session_id: str) -> dict[str, Any] | None: ...

    async def update_active_duration(
        self,
        *,
        session_id: str,
        durasi_aktif_detik: int,
    ) -> None: ...

    async def create_session_with_opening(
        self,
        *,
        skenario_id: str,
        mode: str,
        id_mahasiswa: str,
        opening_text: str,
        waktu_mulai_detik: int = 0,
        konfigurasi_waktu: dict[str, Any] | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any] | None]: ...

    async def get_session_transcript(self, session_id: str) -> list[dict[str, Any]]: ...

    async def save_turn_pair(
        self,
        *,
        session_id: str,
        student_row: dict[str, Any],
        patient_row: dict[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any]]: ...


def _fmt_kode(prefix: str, num: int) -> str:
    return f"{prefix}-{num:02d}"


def _parse_dt(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        return datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    return datetime.now(timezone.utc)


def _sanitize_persona_for_mode(persona_context: Any, mode: str) -> Any:
    if mode != "praktikum" or persona_context is None:
        return persona_context
    if hasattr(persona_context, "model_copy"):
        updates: dict[str, Any] = {
            "key_info_triggers": [],
            "cue_triggers": [],
            "probe_triggers": [],
            "patient_facts": {},
        }
        patient = getattr(persona_context, "patient", None)
        if patient is not None and hasattr(patient, "model_copy"):
            updates["patient"] = patient.model_copy(
                update={
                    "riwayat_alergi": "Tidak diketahui",
                    "obat_lain_suplemen": [],
                    "kondisi_penyerta": "Tidak diketahui",
                }
            )
        return persona_context.model_copy(update=updates)
    return persona_context


def _alignment_schema_from_tts(tts: TTSResult) -> ElevenLabsAlignmentSchema | None:
    if not tts.alignment:
        return None
    return ElevenLabsAlignmentSchema(
        characters=tts.alignment.characters,
        character_start_times_seconds=tts.alignment.character_start_times_seconds,
        character_end_times_seconds=tts.alignment.character_end_times_seconds,
    )


def _segment_schemas_from_segments(
    segments: list[EmotionSegment],
) -> list[EmotionSegmentSchema]:
    return [
        EmotionSegmentSchema(
            text=seg.text,
            emotion=seg.emotion,
            intensity=seg.intensity,
            char_start=seg.char_start,
            char_end=seg.char_end,
        )
        for seg in segments
    ]


class SimulationTurnService:
    def __init__(
        self,
        *,
        repo: SimulationRepository,
        patient_service: GeminiPatientService | None = None,
        tts_service: ElevenLabsTTSService | None = None,
    ) -> None:
        self.repo = repo
        self.patient_service = patient_service or GeminiPatientService()
        self.tts_service = tts_service or ElevenLabsTTSService()

    async def start_session(self, req: StartSimulationRequest) -> StartSimulationResponse:
        lock = _get_session_start_lock(req.id_mahasiswa, req.skenario_id, req.mode)
        async with lock:
            return await self._start_session_locked(req)

    async def _start_session_locked(self, req: StartSimulationRequest) -> StartSimulationResponse:
        if req.mode == "praktikum":
            class_ok, class_msg = await self.repo.check_student_class_active_for_practicum(
                id_mahasiswa=req.id_mahasiswa,
            )
            if not class_ok:
                raise PermissionError(
                    class_msg
                    or "Kelas Anda sudah diarsipkan sehingga tidak dapat memulai praktikum baru."
                )

        scenario_row = await self.repo.get_scenario_for_simulation(
            skenario_id=req.skenario_id,
            mode=req.mode,
        )
        if not scenario_row:
            raise LookupError("Skenario tidak ditemukan atau tidak tersedia untuk mode simulasi ini.")

        persona_context = build_patient_persona_context(scenario_row)
        is_pharmacist_opener = persona_context.jenis == "resep_akut"
        opening_text = "" if is_pharmacist_opener else (persona_context.opening_line or "").strip()
        if not is_pharmacist_opener and not opening_text:
            raise ValueError("Kalimat pembuka skenario belum tersedia.")

        active_session = await self.repo.get_active_session(
            id_mahasiswa=req.id_mahasiswa,
            id_skenario=req.skenario_id,
            mode=req.mode,
        )
        if active_session:
            session_id = str(active_session["id"])
            transcript = await self.repo.get_session_transcript(session_id)
            opening_row = (
                transcript[0]
                if (
                    not is_pharmacist_opener
                    and transcript
                    and str(transcript[0].get("pembicara") or "").lower() == "pasien"
                )
                else {}
            )
            safe_persona = _sanitize_persona_for_mode(persona_context, req.mode)
            created_at = _parse_dt(
                active_session.get("waktu_mulai") or active_session.get("created_at")
            )
            extra_resume_fields: dict[str, Any] = {}
            if "is_resumed" in StartSimulationResponse.model_fields:
                extra_resume_fields["is_resumed"] = True
            if "durasi_aktif_detik" in StartSimulationResponse.model_fields:
                stored_dur = int(active_session.get("durasi_aktif_detik") or 0)
                if req.mode == "praktikum":
                    wall_elapsed = max(
                        0,
                        int((datetime.now(timezone.utc) - created_at).total_seconds()),
                    )
                    extra_resume_fields["durasi_aktif_detik"] = max(stored_dur, wall_elapsed)
                else:
                    extra_resume_fields["durasi_aktif_detik"] = stored_dur
            if "transcript" in StartSimulationResponse.model_fields:
                extra_resume_fields["transcript"] = transcript

            last_patient_text = next(
                (str(r.get("teks") or "") for r in reversed(transcript) if r.get("pembicara") == "pasien"),
                opening_text,
            )
            resumed_emotion = infer_patient_emotion(last_patient_text) if last_patient_text else "neutral"

            return StartSimulationResponse(
                session_id=session_id,
                skenario_id=req.skenario_id,
                mode=req.mode,
                status_evaluasi=str(active_session.get("status_evaluasi") or "berjalan"),
                opening_turn_id=str(opening_row.get("id") or ""),
                opening_kode_giliran=str(opening_row.get("kode_giliran") or ("" if is_pharmacist_opener else "PSN-01")),
                opening_text=str(opening_row.get("teks") or opening_text),
                persona_context=safe_persona,
                created_at=created_at,
                emotion=resumed_emotion,
                konfigurasi_waktu=(
                    active_session.get("konfigurasi_waktu")
                    if isinstance(active_session.get("konfigurasi_waktu"), dict)
                    else None
                ),
                **extra_resume_fields,
            )

        if req.mode == "praktikum":
            already_completed = await self.repo.has_completed_practicum_attempt(
                id_mahasiswa=req.id_mahasiswa,
                id_skenario=req.skenario_id,
            )
            if already_completed:
                raise PermissionError(
                    "Percobaan mode praktikum untuk skenario ini sudah selesai."
                )

            if hasattr(self.repo, "check_practicum_deadline_allowed"):
                deadline_ok, deadline_msg = await self.repo.check_practicum_deadline_allowed(
                    id_mahasiswa=req.id_mahasiswa,
                    id_skenario=req.skenario_id,
                )
                if not deadline_ok:
                    raise PermissionError(
                        deadline_msg
                        or "Tenggat waktu pengerjaan tugas praktikum ini telah berakhir."
                    )

        mandiri_time_cfg = (
            req.konfigurasi_waktu.model_dump()
            if (req.mode == "mandiri" and req.konfigurasi_waktu is not None)
            else None
        )

        opening_segments = infer_emotion_segments(opening_text) if opening_text else []
        opening_emotion, opening_intensity = (
            select_dominant_emotion(opening_segments)
            if opening_segments
            else (infer_patient_emotion(opening_text) if opening_text else "neutral", 0.7)
        )
        if is_pharmacist_opener:
            created_pair = await self.repo.create_session_with_opening(
                skenario_id=req.skenario_id,
                mode=req.mode,
                id_mahasiswa=req.id_mahasiswa,
                opening_text="",
                waktu_mulai_detik=req.waktu_mulai_detik,
                konfigurasi_waktu=mandiri_time_cfg,
            )
            opening_tts: TTSResult | None = None
        else:
            created_pair, opening_tts = await asyncio.gather(
                self.repo.create_session_with_opening(
                    skenario_id=req.skenario_id,
                    mode=req.mode,
                    id_mahasiswa=req.id_mahasiswa,
                    opening_text=opening_text,
                    waktu_mulai_detik=req.waktu_mulai_detik,
                    konfigurasi_waktu=mandiri_time_cfg,
                ),
                self.tts_service.synthesize_with_timestamps(
                    text=opening_text,
                    jenis_kelamin=persona_context.patient.jenis_kelamin,
                    kategori_usia=persona_context.patient.kategori_usia,
                    emotion=opening_emotion,
                    emotion_intensity=opening_intensity,
                ),
            )

        if not created_pair or not created_pair[0]:
            raise RuntimeError("Data sesi gagal dibuat oleh repository.")
        if not is_pharmacist_opener and (len(created_pair) < 2 or not created_pair[1]):
            raise RuntimeError("Data sesi atau kalimat pembuka gagal dibuat oleh repository.")

        session_row, opening_row = created_pair
        created_at = _parse_dt(
            session_row.get("waktu_mulai")
            or session_row.get("created_at")
            or (opening_row.get("created_at") if opening_row else None)
        )
        safe_persona = _sanitize_persona_for_mode(persona_context, req.mode)
        extra_new_fields: dict[str, Any] = {}
        if "is_resumed" in StartSimulationResponse.model_fields:
            extra_new_fields["is_resumed"] = False
        if "durasi_aktif_detik" in StartSimulationResponse.model_fields:
            extra_new_fields["durasi_aktif_detik"] = int(
                session_row.get("durasi_aktif_detik") or 0
            )

        return StartSimulationResponse(
            session_id=str(session_row["id"]),
            skenario_id=req.skenario_id,
            mode=req.mode,
            status_evaluasi="berjalan",
            opening_turn_id=str(opening_row["id"]) if opening_row else "",
            opening_kode_giliran="" if is_pharmacist_opener else "PSN-01",
            opening_text=opening_text,
            persona_context=safe_persona,
            created_at=created_at,
            audio_base64=opening_tts.audio_base64 if opening_tts else None,
            audio_mime_type=opening_tts.audio_mime_type if opening_tts else "audio/mpeg",
            alignment=_alignment_schema_from_tts(opening_tts) if opening_tts else None,
            emotion=opening_emotion,
            emotion_segments=_segment_schemas_from_segments(opening_segments),
            konfigurasi_waktu=mandiri_time_cfg,
            **extra_new_fields,
        )

    async def sync_active_duration(
        self,
        *,
        session_id: str,
        durasi_detik: int,
    ) -> dict[str, Any]:
        session_row = await self.repo.get_session_by_id(session_id)
        if not session_row:
            raise LookupError("Sesi simulasi tidak ditemukan.")

        status_eval = str(session_row.get("status_evaluasi") or "")
        safe_duration = max(0, int(durasi_detik))
        if status_eval == "berjalan":
            result = await self.repo.update_active_duration(
                session_id=session_id,
                durasi_aktif_detik=safe_duration,
            )
            synced, stored_duration = (
                result if isinstance(result, tuple) else (True, safe_duration)
            )
            return {
                "session_id": session_id,
                "status_evaluasi": status_eval,
                "durasi_aktif_detik": int(stored_duration),
                "synced": bool(synced),
            }

        return {
            "session_id": session_id,
            "status_evaluasi": status_eval,
            "durasi_aktif_detik": int(session_row.get("durasi_aktif_detik") or 0),
            "synced": False,
        }

    async def process_turn(self, req: SimulationTurnRequest) -> SimulationTurnResponse:
        lock = _get_session_turn_lock(req.session_id)
        async with lock:
            return await self._process_turn_locked(req)

    async def _process_turn_locked(self, req: SimulationTurnRequest) -> SimulationTurnResponse:
        session_row = await self.repo.get_session_by_id(req.session_id)
        if not session_row:
            raise LookupError("Sesi simulasi tidak ditemukan.")

        status_eval = str(session_row.get("status_evaluasi") or "berjalan")
        if status_eval != "berjalan":
            raise PermissionError(
                "Sesi simulasi sudah selesai dan tidak dapat menerima percakapan baru."
            )

        db_skenario_id = str(session_row.get("id_skenario") or "").strip()
        if db_skenario_id and str(req.skenario_id).strip() != db_skenario_id:
            raise PermissionError("Skenario tidak sesuai dengan sesi simulasi.")

        effective_mode = str(session_row.get("mode") or req.mode)
        effective_skenario_id = db_skenario_id or req.skenario_id

        scenario_row, db_rows = await asyncio.gather(
            self.repo.get_scenario_for_simulation(
                skenario_id=effective_skenario_id,
                mode=effective_mode,
            ),
            self.repo.get_session_transcript(req.session_id),
        )
        if not scenario_row:
            raise LookupError("Skenario tidak ditemukan atau tidak tersedia untuk mode simulasi ini.")

        persona_context = build_patient_persona_context(scenario_row)

        if db_rows:
            history = [
                TurnHistoryItem(
                    role="student" if r["pembicara"] == "mahasiswa" else "patient",
                    text=r["teks"],
                )
                for r in db_rows
            ]
            last_urutan = max(int(r["urutan_global"]) for r in db_rows)
            last_mhs_num = max(
                (int(r["nomor_giliran_pembicara"]) for r in db_rows if r["pembicara"] == "mahasiswa"),
                default=0,
            )
            last_psn_num = max(
                (int(r["nomor_giliran_pembicara"]) for r in db_rows if r["pembicara"] == "pasien"),
                default=0,
            )
        else:
            # Selalu percaya riwayat server (db_rows) agar klien tidak dapat menyisipkan riwayat palsu pada giliran 1 resep_akut
            history = []
            last_urutan = 0
            last_mhs_num = 0
            last_psn_num = 0

        clean_student_text = req.student_message.strip()
        reply_result = await self.patient_service.generate_reply_with_segments(
            persona_context=persona_context,
            history=history,
            student_message=clean_student_text,
        )
        if isinstance(reply_result, tuple):
            reply_text, patient_emotion, emotion_segments, dominant_intensity = reply_result
            triggered_codes = getattr(self.patient_service, "last_triggered_codes", None) or []
            patient_departed = bool(getattr(self.patient_service, "last_patient_departed", False))
        else:
            reply_text = reply_result.reply
            patient_emotion = reply_result.emotion
            emotion_segments = reply_result.segments
            dominant_intensity = reply_result.intensity
            triggered_codes = reply_result.triggered_codes
            patient_departed = reply_result.patient_departed

        next_mhs_num = last_mhs_num + 1
        next_psn_num = last_psn_num + 1
        student_kode = _fmt_kode("MHS", next_mhs_num)
        patient_kode = _fmt_kode("PSN", next_psn_num)

        _ALLOWED_VOCAL_KEYS = frozenset(
            {
                "durasi_audio_detik",
                "active_speech_sec",
                "silence_sec",
                "wpm",
                "speech_rate_wpm",
                "articulation_rate_wpm",
                "pause_count",
                "long_pause_count",
                "pause_ratio",
                "mean_pause_sec",
                "max_pause_sec",
                "pitch_mean_hz",
                "pitch_std_hz",
                "pitch_range_hz",
                "energy_mean",
                "energy_std",
                "rms_mean",
                "rms_std",
                "snr_db",
                "vad_speech_ratio",
                "word_count",
                "rentang_waktu",
                "waktu_mulai_detik",
                "status_kualitas",
                "catatan",
            }
        )
        fitur_vokal_payload: dict[str, Any] | None = None
        if isinstance(req.vocal_metrics, dict) and req.vocal_metrics:
            sanitized_vocal: dict[str, Any] = {}
            for k, v in req.vocal_metrics.items():
                if k not in _ALLOWED_VOCAL_KEYS:
                    continue
                if isinstance(v, (bool, int, float)) or v is None:
                    sanitized_vocal[k] = v
                elif isinstance(v, str):
                    sanitized_vocal[k] = v[:120]
            if sanitized_vocal:
                dur_val = sanitized_vocal.get("durasi_audio_detik") or sanitized_vocal.get(
                    "active_speech_sec"
                )
                fitur_vokal_payload = {
                    **sanitized_vocal,
                    "waktu_mulai_detik": req.waktu_mulai_detik,
                    "rentang_waktu": sanitized_vocal.get("rentang_waktu")
                    or format_rentang_waktu(
                        req.waktu_mulai_detik,
                        float(dur_val) if isinstance(dur_val, (int, float)) else None,
                    ),
                }

        student_payload: dict[str, Any] = {
            "id_sesi": req.session_id,
            "urutan_global": last_urutan + 1,
            "kode_giliran": student_kode,
            "nomor_giliran_pembicara": next_mhs_num,
            "pembicara": "mahasiswa",
            "waktu_mulai_detik": req.waktu_mulai_detik,
            "teks": clean_student_text,
            "pemicu_terkait": None,
            "status_asr_valid": req.status_asr_valid,
        }
        if fitur_vokal_payload is not None:
            student_payload["fitur_vokal"] = fitur_vokal_payload
        pemicu_terkait_val = ", ".join(triggered_codes) if triggered_codes else None
        patient_payload = {
            "id_sesi": req.session_id,
            "urutan_global": last_urutan + 2,
            "kode_giliran": patient_kode,
            "nomor_giliran_pembicara": next_psn_num,
            "pembicara": "pasien",
            "waktu_mulai_detik": req.waktu_mulai_detik,
            "teks": reply_text,
            "pemicu_terkait": pemicu_terkait_val,
            "status_asr_valid": True,
        }

        prev_patient_text = next(
            (
                str(r.get("teks") or "").strip()
                for r in reversed(db_rows)
                if str(r.get("pembicara") or "").lower() == "pasien"
                and str(r.get("teks") or "").strip()
            ),
            None,
        )
        saved_pair, reply_tts = await asyncio.gather(
            self.repo.save_turn_pair(
                session_id=req.session_id,
                student_row=student_payload,
                patient_row=patient_payload,
            ),
            self.tts_service.synthesize_with_timestamps(
                text=reply_text,
                jenis_kelamin=persona_context.patient.jenis_kelamin,
                kategori_usia=persona_context.patient.kategori_usia,
                emotion=patient_emotion,
                emotion_intensity=dominant_intensity,
                previous_text=prev_patient_text,
            ),
        )
        if not saved_pair or len(saved_pair) < 2 or not saved_pair[0] or not saved_pair[1]:
            raise RuntimeError("Pasangan giliran percakapan gagal disimpan oleh repository.")

        saved_student, saved_patient = saved_pair
        created_at = _parse_dt(saved_patient.get("created_at"))

        return SimulationTurnResponse(
            session_id=req.session_id,
            status_evaluasi="berjalan",
            student_turn_id=str(saved_student["id"]),
            student_kode_giliran=student_kode,
            turn_id=str(saved_patient["id"]),
            patient_kode_giliran=patient_kode,
            reply_text=reply_text,
            student_turn_count=next_mhs_num,
            created_at=created_at,
            audio_base64=reply_tts.audio_base64,
            audio_mime_type=reply_tts.audio_mime_type,
            alignment=_alignment_schema_from_tts(reply_tts),
            emotion=patient_emotion,
            emotion_segments=_segment_schemas_from_segments(emotion_segments),
            patient_departed=patient_departed,
        )