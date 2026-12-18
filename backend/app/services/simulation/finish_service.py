import re
from datetime import datetime, timezone
from typing import Any, Protocol

from fastapi import HTTPException, Request, status

from app.models.evaluation_schema import (
    PENANDA_PENILAIAN_TERLEWAT,
    PENANDA_SESI_PENDEK,
    PENANDA_SESI_SINGKAT,
)
from app.models.schemas import (
    FinishChecklistItem,
    SimulationFinishRequest,
    SimulationFinishResponse,
)
from app.repositories.scenario_repo import SupabaseSimulationRepository
from app.services.evaluation.clinical_rubric import (
    DEFAULT_MIN_VALID_TURNS,
    evaluate_session_eligibility,
    resolve_eligibility_config,
)
from app.services.evaluation.pact_rubric import prepare_valid_student_rows
from app.services.simulation.turn_service import _get_session_turn_lock


class FinishSimulationRepository(Protocol):
    async def get_session_by_id(self, session_id: str) -> dict[str, Any] | None: ...

    async def get_scenario_finish_data(self, skenario_id: str) -> dict[str, Any] | None: ...

    async def get_session_transcript(self, session_id: str) -> list[dict[str, Any]]: ...

    async def mark_session_finished(
        self,
        *,
        session_id: str,
        durasi_detik: int,
        status_evaluasi: str,
        farewell_row: dict[str, Any] | None = None,
        extra_session_updates: dict[str, Any] | None = None,
    ) -> dict[str, Any]: ...

    async def discard_session_and_transcript(self, session_id: str) -> bool: ...


MIN_VALID_STUDENT_TURNS = DEFAULT_MIN_VALID_TURNS

_FOLLOW_UP_PATTERNS = [
    r"\b(aturan pakai|dosis|minum obat|dikonsumsi|sesudah makan|sebelum makan|pagi|siang|malam|hari)\b",
    r"\b(jeda|jarak waktu|jangan diminum bersamaan|terpisah)\b",
    r"\b(rencana tindak lanjut|tindak lanjut|kontrol|periksa ke dokter|dokter|puskesmas|rumah sakit|rs)\b",
    r"\b(pantau|perhatikan|waspada|jika muncul|efek samping|tanda bahaya|memburuk|tidak membaik)\b",
]


def _resolve_evaluation_status(
    valid_student_turn_count: int,
    *,
    valid_student_rows: list[dict[str, Any]] | None = None,
    mode: str = "praktikum",
    scenario: dict[str, Any] | None = None,
) -> tuple[str, list[str]]:
    if valid_student_rows is not None:
        min_turns, min_words = resolve_eligibility_config(scenario)
        elig = evaluate_session_eligibility(
            valid_student_rows=valid_student_rows,
            mode=mode,
            min_valid_turns=min_turns,
            min_total_words=min_words,
        )
        if not elig["lanjut_evaluasi"]:
            return elig["status"], list(elig["penanda_sesi"])
        return "selesai_otomatis", list(elig["penanda_sesi"])

    if valid_student_turn_count == 0:
        return "tidak_dapat_dinilai", []
    if valid_student_turn_count < MIN_VALID_STUDENT_TURNS and mode == "praktikum":
        return "tidak_cukup_data", [PENANDA_SESI_SINGKAT]
    if valid_student_turn_count < MIN_VALID_STUDENT_TURNS:
        return "selesai_otomatis", [PENANDA_SESI_SINGKAT]
    return "selesai_otomatis", []


def _tokenize_keywords(text: str) -> set[str]:
    tokens = re.findall(r"[a-zA-Z0-9\u00C0-\u024F]{3,}", text.lower())
    stopwords = {
        "yang", "dan", "atau", "dengan", "untuk", "pada", "dari", "ke", "di", "ini", "itu",
        "saya", "anda", "pasien", "obat", "bila", "jika", "kalau", "saat", "ketika", "sudah",
        "belum", "tidak", "ada", "apa", "bagaimana", "berapa", "lama", "kapan", "dimana",
    }
    return {t for t in tokens if t not in stopwords}


def _extract_required_triggers(scenario: dict[str, Any]) -> list[dict[str, str]]:
    excluded_text = " ".join(
        str(x).lower() for x in (scenario.get("butir_tidak_berlaku") or []) if isinstance(x, str)
    )
    items: list[dict[str, str]] = []

    profil = scenario.get("profil_pasien") or {}
    if isinstance(profil, dict) and profil.get("kalimat_memuat_ik") is True:
        opening = str(scenario.get("kalimat_pembuka") or "").strip()
        if opening:
            items.append({
                "key": "ik_pembuka",
                "label": f"Informasi Kunci Pembuka: {opening[:60]}",
                "reference_text": opening,
            })

    pemicu = scenario.get("konfigurasi_pemicu") or {}
    if isinstance(pemicu, dict):
        raw_list = (
            pemicu.get("items")
            or pemicu.get("pemicu")
            or [
                *(pemicu.get("informasi_kunci") or []),
                *(pemicu.get("isyarat_emosi") or pemicu.get("cue") or []),
                *(pemicu.get("probe_bingung") or pemicu.get("probe") or []),
            ]
        )
        for idx, raw_entry in enumerate(raw_list):
            if not isinstance(raw_entry, dict):
                continue
            sifat_raw = str(raw_entry.get("sifat") or "").strip().lower()
            if sifat_raw == "opsional":
                continue
            kode = str(raw_entry.get("kode") or raw_entry.get("id") or f"PMC-{idx + 1:02d}")
            jenis_pemicu = str(raw_entry.get("jenis") or raw_entry.get("tipe") or "Pemicu").upper()
            deskripsi = str(
                raw_entry.get("hal")
                or raw_entry.get("kalimat")
                or raw_entry.get("informasi_kunci")
                or raw_entry.get("probe")
                or raw_entry.get("cue")
                or raw_entry.get("deskripsi")
                or raw_entry.get("teks")
                or ""
            ).strip()
            if not deskripsi:
                continue
            if kode.lower() in excluded_text:
                continue
            items.append({
                "key": kode,
                "label": f"[{jenis_pemicu}] {deskripsi[:70]}",
                "reference_text": deskripsi,
            })

    return items


def _is_trigger_covered(trigger_text: str, conversation_text: str) -> bool:
    kw = _tokenize_keywords(trigger_text)
    if not kw:
        return True
    conv_tokens = _tokenize_keywords(conversation_text)
    overlap = len(kw & conv_tokens)
    needed = 1 if len(kw) <= 2 else max(1, (len(kw) + 1) // 2)
    return overlap >= needed


def _has_follow_up_plan(student_turns: list[str]) -> bool:
    if not student_turns:
        return False
    combined = "\n".join(student_turns).lower()
    matched_groups = sum(
        1 for pat in _FOLLOW_UP_PATTERNS if re.search(pat, combined, flags=re.IGNORECASE)
    )
    return matched_groups >= 2


def _build_safe_checklist_and_missing(
    *,
    mode: str,
    full_checklist: list[FinishChecklistItem],
    full_missing_items: list[str],
    all_triggers_covered: bool,
    follow_up_delivered: bool,
) -> tuple[list[FinishChecklistItem], list[str]]:
    if mode != "praktikum":
        return full_checklist, full_missing_items

    safe_checklist = [
        FinishChecklistItem(
            key="pemicu_wajib",
            label="Seluruh informasi kunci dan pemicu skenario tergali",
            satisfied=all_triggers_covered,
        ),
        FinishChecklistItem(
            key="rencana_tindak_lanjut",
            label="Rencana tindak lanjut dan pemantauan tersampaikan",
            satisfied=follow_up_delivered,
        ),
    ]
    safe_missing = [item.label for item in safe_checklist if not item.satisfied]
    return safe_checklist, safe_missing


def _parse_utc_dt(raw: Any) -> datetime | None:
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


def _compute_authoritative_sim_duration(
    session: dict[str, Any],
    client_durasi_sec: int,
    *,
    now: datetime | None = None,
) -> int:
    """Hitung durasi simulasi secara otoritatif.

    Pada mode praktikum, batas bawah durasi dihitung dari selisih waktu server (`now - waktu_mulai`)
    sehingga pindah tab, minimize browser, atau manipulasi payload klien tidak dapat menghentikan timer.
    Pada mode mandiri, tetap mengikuti durasi aktif dari klien.
    """
    clean_client = max(0, int(client_durasi_sec or 0))
    mode = str(session.get("mode") or "mandiri").strip().lower()
    if mode != "praktikum":
        return clean_client

    started_at = _parse_utc_dt(session.get("waktu_mulai") or session.get("created_at"))
    if started_at is None:
        return clean_client

    now_dt = now or datetime.now(timezone.utc)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=timezone.utc)
    server_elapsed = max(0, int((now_dt - started_at).total_seconds()))
    return max(clean_client, server_elapsed)


class SimulationFinishService:
    def __init__(self, *, repo: FinishSimulationRepository) -> None:
        self.repo = repo

    async def finish_session(self, req: SimulationFinishRequest) -> SimulationFinishResponse:
        lock = _get_session_turn_lock(req.session_id)
        async with lock:
            return await self._finish_session_locked(req)

    async def _finish_session_locked(self, req: SimulationFinishRequest) -> SimulationFinishResponse:
        session = await self.repo.get_session_by_id(req.session_id)
        if not session:
            raise LookupError("Sesi simulasi tidak ditemukan.")

        db_skenario_id = str(session.get("id_skenario") or "").strip()
        if db_skenario_id and req.skenario_id and str(req.skenario_id).strip() != db_skenario_id:
            raise PermissionError("Skenario tidak sesuai dengan sesi simulasi.")
        effective_skenario_id = db_skenario_id or req.skenario_id

        scenario = await self.repo.get_scenario_finish_data(effective_skenario_id)
        if not scenario:
            raise LookupError("Data skenario tidak ditemukan.")

        transcript = await self.repo.get_session_transcript(req.session_id)
        student_rows = [
            r for r in transcript
            if r.get("pembicara") == "mahasiswa" and str(r.get("teks") or "").strip()
        ]
        student_turns = [str(r.get("teks") or "").strip() for r in student_rows]
        valid_student_turns = prepare_valid_student_rows(student_rows)
        all_conversation_text = "\n".join(str(r.get("teks") or "") for r in transcript)

        triggers = _extract_required_triggers(scenario)
        full_checklist: list[FinishChecklistItem] = []

        for trg in triggers:
            covered = _is_trigger_covered(trg["reference_text"], all_conversation_text)
            full_checklist.append(
                FinishChecklistItem(
                    key=trg["key"],
                    label=trg["label"],
                    satisfied=covered,
                )
            )

        all_triggers_covered = (
            all(item.satisfied for item in full_checklist) if full_checklist else len(student_turns) >= 1
        )
        follow_up_delivered = _has_follow_up_plan(student_turns)

        full_checklist.append(
            FinishChecklistItem(
                key="rencana_tindak_lanjut",
                label="Rencana Tindak Lanjut (aturan pakai, pemantauan/efek samping, atau rujukan/kontrol)",
                satisfied=follow_up_delivered,
            )
        )

        full_missing_items = [c.label for c in full_checklist if not c.satisfied]
        is_complete = all_triggers_covered and follow_up_delivered
        # Selalu gunakan mode sesi dari database agar tidak dapat dimanipulasi dari klien
        mode_str = str(session.get("mode") or getattr(req, "mode", None) or "mandiri").lower()

        checklist_out, missing_out = _build_safe_checklist_and_missing(
            mode=mode_str,
            full_checklist=full_checklist,
            full_missing_items=full_missing_items,
            all_triggers_covered=all_triggers_covered,
            follow_up_delivered=follow_up_delivered,
        )

        raw_forms = scenario.get("formulir_dokumentasi") if isinstance(scenario, dict) else []
        formulir_dok = [
            f
            for f in (raw_forms if isinstance(raw_forms, list) else [])
            if f in ("Formulir 5", "Formulir 7")
        ]
        wajib_dok = bool(
            (scenario.get("wajib_dokumentasi") if isinstance(scenario, dict) else False)
            or len(formulir_dok) > 0
        )

        # Idempoten: jika sesi sudah selesai sebelumnya, langsung kembalikan status tersimpan
        current_status = str(session.get("status_evaluasi") or "berjalan")
        if current_status != "berjalan":
            existing_finished_raw = session.get("waktu_selesai") or session.get("updated_at")
            existing_finished_at = (
                datetime.fromisoformat(str(existing_finished_raw).replace("Z", "+00:00"))
                if existing_finished_raw
                else datetime.now(timezone.utc)
            )
            return SimulationFinishResponse(
                session_id=req.session_id,
                skenario_id=req.skenario_id,
                can_finish=True,
                status_evaluasi=current_status,
                all_triggers_covered=all_triggers_covered,
                follow_up_plan_delivered=follow_up_delivered,
                missing_items=full_missing_items if mode_str != "praktikum" else missing_out,
                checklist=full_checklist if mode_str != "praktikum" else checklist_out,
                farewell_message=None,
                finished_at=existing_finished_at,
                discarded=False,
                wajib_dokumentasi=wajib_dok,
                formulir_dokumentasi=formulir_dok,
            )

        discard_on_force_finish = bool(getattr(req, "discard_on_force_finish", False))

        # 1. Khusus mode mandiri: jika belum lengkap dan belum force_finish, tampilkan konfirmasi dulu
        if mode_str == "mandiri" and not req.force_finish and not is_complete:
            return SimulationFinishResponse(
                session_id=req.session_id,
                skenario_id=req.skenario_id,
                can_finish=False,
                status_evaluasi=current_status,
                all_triggers_covered=all_triggers_covered,
                follow_up_plan_delivered=follow_up_delivered,
                missing_items=missing_out,
                checklist=checklist_out,
                farewell_message=None,
                finished_at=None,
                discarded=False,
            )

        # 2. Khusus mode mandiri dengan opsi buang sesi
        if mode_str == "mandiri" and req.force_finish and discard_on_force_finish:
            deleted = await self.repo.discard_session_and_transcript(req.session_id)
            return SimulationFinishResponse(
                session_id=req.session_id,
                skenario_id=req.skenario_id,
                can_finish=bool(deleted),
                status_evaluasi="tidak_dapat_dinilai",
                all_triggers_covered=all_triggers_covered,
                follow_up_plan_delivered=follow_up_delivered,
                missing_items=missing_out,
                checklist=checklist_out,
                farewell_message=None,
                finished_at=datetime.now(timezone.utc),
                discarded=bool(deleted),
            )

        # 3. Mode praktikum atau mode mandiri (lengkap / tetap selesaikan):
        #    selalu boleh diselesaikan meski ada pemicu/rencana tindak lanjut yang terlewat
        farewell_message: str | None = (
            "Baik, terima kasih banyak atas penjelasannya ya. Saya pamit dulu."
            if len(valid_student_turns) > 0
            else None
        )

        effective_durasi_detik = _compute_authoritative_sim_duration(session, req.durasi_detik)

        farewell_row: dict[str, Any] | None = None
        if farewell_message is not None:
            last_urutan = max((int(r["urutan_global"]) for r in transcript), default=0)
            last_psn_num = max(
                (int(r["nomor_giliran_pembicara"]) for r in transcript if r.get("pembicara") == "pasien"),
                default=0,
            )
            next_psn_num = last_psn_num + 1

            farewell_row = {
                "id_sesi": req.session_id,
                "urutan_global": last_urutan + 1,
                "kode_giliran": f"PSN-{next_psn_num:02d}",
                "nomor_giliran_pembicara": next_psn_num,
                "pembicara": "pasien",
                "waktu_mulai_detik": effective_durasi_detik,
                "teks": farewell_message,
                "pemicu_terkait": "PAMIT_SESI",
                "status_asr_valid": True,
            }

        now_iso = datetime.now(timezone.utc).isoformat()
        existing_penanda = list(session.get("penanda_khusus") or [])

        status_akhir, penanda_gerbang = _resolve_evaluation_status(
            len(valid_student_turns),
            valid_student_rows=valid_student_turns,
            mode=mode_str,
            scenario=scenario,
        )
        for tag in penanda_gerbang:
            if tag not in existing_penanda:
                existing_penanda.append(tag)

        if mode_str == "mandiri" and not is_complete and PENANDA_PENILAIAN_TERLEWAT not in existing_penanda:
            existing_penanda.append(PENANDA_PENILAIAN_TERLEWAT)

        extra_updates: dict[str, Any] = {
            "waktu_selesai": now_iso,
            "jumlah_giliran_mahasiswa": len(student_rows),
            "jumlah_giliran_valid": len(valid_student_turns),
            "semua_pemicu_tergali": all_triggers_covered,
            "penanda_khusus": existing_penanda,
        }
        if mode_str == "praktikum" and status_akhir in ("tidak_cukup_data", "tidak_dapat_dinilai"):
            extra_updates["perlu_ditinjau_dosen"] = True

        updated_session = await self.repo.mark_session_finished(
            session_id=req.session_id,
            durasi_detik=effective_durasi_detik,
            status_evaluasi=status_akhir,
            farewell_row=farewell_row,
            extra_session_updates=extra_updates,
        )

        finished_at_raw = (
            updated_session.get("waktu_selesai")
            or updated_session.get("finished_at")
            or updated_session.get("updated_at")
        )
        finished_at = (
            datetime.fromisoformat(str(finished_at_raw).replace("Z", "+00:00"))
            if finished_at_raw
            else datetime.now(timezone.utc)
        )

        return SimulationFinishResponse(
            session_id=req.session_id,
            skenario_id=req.skenario_id,
            can_finish=True,
            status_evaluasi=status_akhir,
            all_triggers_covered=all_triggers_covered,
            follow_up_plan_delivered=follow_up_delivered,
            missing_items=full_missing_items if mode_str != "praktikum" else missing_out,
            checklist=full_checklist if mode_str != "praktikum" else checklist_out,
            farewell_message=farewell_message,
            finished_at=finished_at,
            discarded=False,
            wajib_dokumentasi=wajib_dok,
            formulir_dokumentasi=formulir_dok,
        )


def get_finish_service(request: Request) -> SimulationFinishService:
    supabase_client = getattr(request.app.state, "supabase", None)
    if supabase_client is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Koneksi database belum diinisialisasi.",
        )
    repo = SupabaseSimulationRepository(supabase_client)
    return SimulationFinishService(repo=repo)