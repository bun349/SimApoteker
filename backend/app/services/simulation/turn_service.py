import asyncio
from datetime import datetime, timezone
from typing import Any, Protocol

from app.models.schemas import (
    ElevenLabsAlignmentSchema,
    SimulationTurnRequest,
    SimulationTurnResponse,
    StartSimulationRequest,
    StartSimulationResponse,
    TurnHistoryItem,
)
from app.services.simulation.context_builder import build_patient_persona_context
from app.services.simulation.emotion_service import infer_patient_emotion
from app.services.simulation.gemini_patient import GeminiPatientService
from app.services.simulation.tts_service import ElevenLabsTTSService, TTSResult
from app.services.vocal.vocal_observer import format_rentang_waktu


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
    ) -> tuple[dict[str, Any], dict[str, Any]]: ...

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
        return persona_context.model_copy(
            update={
                "key_info_triggers": [],
                "cue_triggers": [],
                "probe_triggers": [],
            }
        )
    return persona_context


def _alignment_schema_from_tts(tts: TTSResult) -> ElevenLabsAlignmentSchema | None:
    if not tts.alignment:
        return None
    return ElevenLabsAlignmentSchema(
        characters=tts.alignment.characters,
        character_start_times_seconds=tts.alignment.character_start_times_seconds,
        character_end_times_seconds=tts.alignment.character_end_times_seconds,
    )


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
        scenario_row = await self.repo.get_scenario_for_simulation(
            skenario_id=req.skenario_id,
            mode=req.mode,
        )
        if not scenario_row:
            raise LookupError("Skenario tidak ditemukan atau tidak tersedia untuk mode simulasi ini.")

        persona_context = build_patient_persona_context(scenario_row)
        opening_text = (persona_context.opening_line or "").strip()
        if not opening_text:
            raise ValueError("Kalimat pembuka skenario belum tersedia.")

        active_session = await self.repo.get_active_session(
            id_mahasiswa=req.id_mahasiswa,
            id_skenario=req.skenario_id,
            mode=req.mode,
        )
        if active_session:
            session_id = str(active_session["id"])
            transcript = await self.repo.get_session_transcript(session_id)
            opening_row = transcript[0] if transcript else {}
            safe_persona = _sanitize_persona_for_mode(persona_context, req.mode)
            created_at = _parse_dt(
                active_session.get("waktu_mulai") or active_session.get("created_at")
            )
            extra_resume_fields: dict[str, Any] = {}
            if "is_resumed" in StartSimulationResponse.model_fields:
                extra_resume_fields["is_resumed"] = True
            if "durasi_aktif_detik" in StartSimulationResponse.model_fields:
                extra_resume_fields["durasi_aktif_detik"] = int(
                    active_session.get("durasi_aktif_detik") or 0
                )
            if "transcript" in StartSimulationResponse.model_fields:
                extra_resume_fields["transcript"] = transcript

            last_patient_text = next(
                (str(r.get("teks") or "") for r in reversed(transcript) if r.get("pembicara") == "pasien"),
                opening_text,
            )
            resumed_emotion = infer_patient_emotion(last_patient_text)

            return StartSimulationResponse(
                session_id=session_id,
                skenario_id=req.skenario_id,
                mode=req.mode,
                status_evaluasi=str(active_session.get("status_evaluasi") or "berjalan"),
                opening_turn_id=str(opening_row.get("id") or ""),
                opening_kode_giliran=str(opening_row.get("kode_giliran") or "PSN-01"),
                opening_text=str(opening_row.get("teks") or opening_text),
                persona_context=safe_persona,
                created_at=created_at,
                emotion=resumed_emotion,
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

        created_pair, opening_tts = await asyncio.gather(
            self.repo.create_session_with_opening(
                skenario_id=req.skenario_id,
                mode=req.mode,
                id_mahasiswa=req.id_mahasiswa,
                opening_text=opening_text,
                waktu_mulai_detik=req.waktu_mulai_detik,
            ),
            self.tts_service.synthesize_with_timestamps(
                text=opening_text,
                jenis_kelamin=persona_context.patient.jenis_kelamin,
            ),
        )
        if not created_pair or len(created_pair) < 2 or not created_pair[0] or not created_pair[1]:
            raise RuntimeError("Data sesi atau kalimat pembuka gagal dibuat oleh repository.")

        session_row, opening_row = created_pair
        created_at = _parse_dt(
            session_row.get("waktu_mulai")
            or session_row.get("created_at")
            or opening_row.get("created_at")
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
            opening_turn_id=str(opening_row["id"]),
            opening_kode_giliran="PSN-01",
            opening_text=opening_text,
            persona_context=safe_persona,
            created_at=created_at,
            audio_base64=opening_tts.audio_base64,
            audio_mime_type=opening_tts.audio_mime_type,
            alignment=_alignment_schema_from_tts(opening_tts),
            emotion=infer_patient_emotion(opening_text),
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
            await self.repo.update_active_duration(
                session_id=session_id,
                durasi_aktif_detik=safe_duration,
            )
            return {
                "session_id": session_id,
                "status_evaluasi": status_eval,
                "durasi_aktif_detik": safe_duration,
                "synced": True,
            }

        return {
            "session_id": session_id,
            "status_evaluasi": status_eval,
            "durasi_aktif_detik": int(session_row.get("durasi_aktif_detik") or 0),
            "synced": False,
        }

    async def process_turn(self, req: SimulationTurnRequest) -> SimulationTurnResponse:
        scenario_row = await self.repo.get_scenario_for_simulation(
            skenario_id=req.skenario_id,
            mode=req.mode,
        )
        if not scenario_row:
            raise LookupError("Skenario tidak ditemukan atau tidak tersedia untuk mode simulasi ini.")

        persona_context = build_patient_persona_context(scenario_row)

        db_rows = await self.repo.get_session_transcript(req.session_id)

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
            history = list(req.history)
            last_urutan = len(history)
            last_mhs_num = sum(1 for h in history if h.role == "student")
            last_psn_num = sum(1 for h in history if h.role == "patient")

        clean_student_text = req.student_message.strip()
        reply_text, patient_emotion = await self.patient_service.generate_reply_with_emotion(
            persona_context=persona_context,
            history=history,
            student_message=clean_student_text,
        )

        next_mhs_num = last_mhs_num + 1
        next_psn_num = last_psn_num + 1
        student_kode = _fmt_kode("MHS", next_mhs_num)
        patient_kode = _fmt_kode("PSN", next_psn_num)

        fitur_vokal_payload: dict[str, Any] | None = None
        if isinstance(req.vocal_metrics, dict) and req.vocal_metrics:
            dur_val = req.vocal_metrics.get("durasi_audio_detik") or req.vocal_metrics.get(
                "active_speech_sec"
            )
            fitur_vokal_payload = {
                **req.vocal_metrics,
                "waktu_mulai_detik": req.waktu_mulai_detik,
                "rentang_waktu": req.vocal_metrics.get("rentang_waktu")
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
        patient_payload = {
            "id_sesi": req.session_id,
            "urutan_global": last_urutan + 2,
            "kode_giliran": patient_kode,
            "nomor_giliran_pembicara": next_psn_num,
            "pembicara": "pasien",
            "waktu_mulai_detik": req.waktu_mulai_detik,
            "teks": reply_text,
            "pemicu_terkait": None,
            "status_asr_valid": True,
        }

        saved_pair, reply_tts = await asyncio.gather(
            self.repo.save_turn_pair(
                session_id=req.session_id,
                student_row=student_payload,
                patient_row=patient_payload,
            ),
            self.tts_service.synthesize_with_timestamps(
                text=reply_text,
                jenis_kelamin=persona_context.patient.jenis_kelamin,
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
        )