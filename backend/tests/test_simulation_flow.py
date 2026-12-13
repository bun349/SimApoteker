"""White Box Tests untuk Alur Sesi, Finish Service, Turn Service, Isolasi Uji Coba Dosen, Context Builder, & Emotion Service."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.evaluation_schema import PENANDA_PENILAIAN_TERLEWAT, PENANDA_SESI_SINGKAT
from app.models.schemas import (
    SimulationFinishRequest,
    SimulationTurnRequest,
    StartSimulationRequest,
)
from app.repositories.evaluation_repo import SupabaseEvaluationRepository
from app.repositories.scenario_repo import SupabaseSimulationRepository
from app.services.simulation.context_builder import build_patient_persona_context
from app.services.simulation.emotion_service import (
    EmotionSegment,
    extract_emotion_tag,
    infer_emotion_segments,
    infer_patient_emotion,
    normalize_emotion,
    normalize_intensity,
    parse_emotion_segments_json,
    resolve_patient_emotion,
    select_dominant_emotion,
)
from app.services.simulation.finish_service import (
    SimulationFinishService,
    _build_safe_checklist_and_missing,
    _has_follow_up_plan,
    _is_trigger_covered,
    _resolve_evaluation_status,
)
from app.services.simulation.tts_service import TTSResult
from app.services.simulation.turn_service import SimulationTurnService
from tests.conftest import (
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    SKENARIO_AKUT_ID,
    SKENARIO_WARFARIN_ID,
    USER_DOSEN_1,
    USER_MHS_1,
)


# =========================================================================
# 1. FINISH SERVICE (MANDIRI, PRAKTIKUM, >= 1 GILIRAN, IDEMPOTENSI, DISCARD)
# =========================================================================
class TestSimulationFinishFlow:
    @pytest.mark.asyncio
    async def test_finish_mandiri_after_1_turn_confirmation_then_force_finish(
        self, fake_supabase: FakeSupabaseClient
    ):
        repo = SupabaseSimulationRepository(fake_supabase)
        svc = SimulationFinishService(repo=repo)

        # Buat sesi mandiri dengan 1 giliran mahasiswa yang belum lengkap
        ses_row, _ = await repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="mandiri",
            id_mahasiswa=USER_MHS_1,
            opening_text="Halo Apoteker, lutut saya nyeri.",
        )
        sid = ses_row["id"]
        await repo.save_turn_pair(
            session_id=sid,
            student_row={
                "id_sesi": sid,
                "urutan_global": 2,
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "pembicara": "mahasiswa",
                "waktu_mulai_detik": 15,
                "teks": "Selamat pagi Pak, keluhannya sejak kapan?",
                "status_asr_valid": True,
            },
            patient_row={
                "id_sesi": sid,
                "urutan_global": 3,
                "kode_giliran": "PSN-02",
                "nomor_giliran_pembicara": 2,
                "pembicara": "pasien",
                "waktu_mulai_detik": 20,
                "teks": "Sejak kemarin Pak.",
                "status_asr_valid": True,
            },
        )

        # 1) Tanpa force_finish -> minta konfirmasi dulu (can_finish=False)
        res_confirm = await svc.finish_session(
            SimulationFinishRequest(
                session_id=sid,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=45,
                mode="mandiri",
                force_finish=False,
            )
        )
        assert res_confirm.can_finish is False
        assert res_confirm.status_evaluasi == "berjalan"
        assert len(res_confirm.missing_items) > 0

        # 2) Dengan force_finish=True -> tetap selesai & dinilai (status selesai_otomatis + penanda singkat & terlewat)
        res_force = await svc.finish_session(
            SimulationFinishRequest(
                session_id=sid,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=60,
                mode="mandiri",
                force_finish=True,
                discard_on_force_finish=False,
            )
        )
        assert res_force.can_finish is True
        assert res_force.status_evaluasi == "selesai_otomatis"
        assert res_force.farewell_message is not None
        assert res_force.discarded is False

        updated_sess = await repo.get_session_by_id(sid)
        assert PENANDA_SESI_SINGKAT in updated_sess["penanda_khusus"]
        assert PENANDA_PENILAIAN_TERLEWAT in updated_sess["penanda_khusus"]

        # 3) Idempoten: panggil finish ulang langsung kembalikan status tersimpan tanpa pamit ganda
        res_again = await svc.finish_session(
            SimulationFinishRequest(
                session_id=sid,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=70,
                mode="mandiri",
                force_finish=True,
            )
        )
        assert res_again.can_finish is True
        assert res_again.farewell_message is None
        assert res_again.status_evaluasi == "selesai_otomatis"

    @pytest.mark.asyncio
    async def test_finish_praktikum_after_1_turn_short_vs_dense_80_words(
        self, fake_supabase: FakeSupabaseClient
    ):
        repo = SupabaseSimulationRepository(fake_supabase)
        svc = SimulationFinishService(repo=repo)

        # Kasus A: Praktikum 1 giliran singkat (< 80 kata) -> boleh selesai langsung, status tidak_cukup_data, checklist disamarkan
        ses_short, _ = await repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="praktikum",
            id_mahasiswa=USER_MHS_1,
            opening_text="Halo Apoteker.",
        )
        sid_short = ses_short["id"]
        await repo.save_turn_pair(
            session_id=sid_short,
            student_row={
                "id_sesi": sid_short,
                "urutan_global": 2,
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "pembicara": "mahasiswa",
                "waktu_mulai_detik": 10,
                "teks": "Halo Pak, gunakan parasetamol tiga kali sehari ya.",
                "status_asr_valid": True,
            },
            patient_row={
                "id_sesi": sid_short,
                "urutan_global": 3,
                "kode_giliran": "PSN-02",
                "nomor_giliran_pembicara": 2,
                "pembicara": "pasien",
                "waktu_mulai_detik": 15,
                "teks": "Baik.",
                "status_asr_valid": True,
            },
        )
        res_p_short = await svc.finish_session(
            SimulationFinishRequest(
                session_id=sid_short,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=40,
                mode="praktikum",
                force_finish=False,
            )
        )
        assert res_p_short.can_finish is True
        assert res_p_short.status_evaluasi == "tidak_cukup_data"
        # Checklist praktikum tidak membocorkan detail pemicu
        assert {c.key for c in res_p_short.checklist} == {"pemicu_wajib", "rencana_tindak_lanjut"}

        # Kasus B: Praktikum 2 giliran padat (>= 80 kata) -> status selesai_otomatis (dinilai penuh!)
        ses_dense, _ = await repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="praktikum",
            id_mahasiswa=USER_MHS_1,
            opening_text="Halo Apoteker.",
        )
        sid_dense = ses_dense["id"]
        dense_text = (
            "Selamat pagi Bapak, saya apoteker yang bertugas hari ini. Boleh saya tahu sejak kapan nyeri lutut "
            "dirasakan, apakah Bapak rutin minum obat pengencer darah warfarin atau memiliki alergi obat? "
            "Karena warfarin berinteraksi dengan ibuprofen dan meningkatkan risiko perdarahan lambung, sebaiknya "
            "gunakan parasetamol lima ratus miligram diminum tiga kali sehari sesudah makan bila nyeri. "
            "Mohon waspadai tanda bahaya seperti memar, mimisan, atau feses hitam, segera kontrol ke dokter bila "
            "nyeri tidak membaik dalam tiga hari, dan simpan obat di tempat sejuk kering."
        )
        await repo.save_turn_pair(
            session_id=sid_dense,
            student_row={
                "id_sesi": sid_dense,
                "urutan_global": 2,
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "pembicara": "mahasiswa",
                "waktu_mulai_detik": 10,
                "teks": dense_text,
                "status_asr_valid": True,
            },
            patient_row={
                "id_sesi": sid_dense,
                "urutan_global": 3,
                "kode_giliran": "PSN-02",
                "nomor_giliran_pembicara": 2,
                "pembicara": "pasien",
                "waktu_mulai_detik": 30,
                "teks": "Terima kasih atas penjelasannya.",
                "status_asr_valid": True,
            },
        )
        res_p_dense = await svc.finish_session(
            SimulationFinishRequest(
                session_id=sid_dense,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=90,
                mode="praktikum",
                force_finish=False,
            )
        )
        assert res_p_dense.can_finish is True
        assert res_p_dense.status_evaluasi == "selesai_otomatis"

    @pytest.mark.asyncio
    async def test_dosen_trial_session_isolation_discard_and_stats_exclusion(
        self, fake_supabase: FakeSupabaseClient
    ):
        """Uji isolasi sesi Uji Coba Skenario oleh dosen agar tidak mencemari statistik/rapor mahasiswa."""
        sim_repo = SupabaseSimulationRepository(fake_supabase)
        eval_repo = SupabaseEvaluationRepository(fake_supabase)
        finish_svc = SimulationFinishService(repo=sim_repo)

        # 1) Dosen menjalankan Uji Coba Skenario (mode mandiri) lalu buang sesi (discard_on_force_finish=True)
        trial_ses, _ = await sim_repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="mandiri",
            id_mahasiswa=USER_DOSEN_1,
            opening_text="Halo Apoteker.",
        )
        trial_sid = trial_ses["id"]
        res_discard = await finish_svc.finish_session(
            SimulationFinishRequest(
                session_id=trial_sid,
                skenario_id=SKENARIO_WARFARIN_ID,
                durasi_detik=30,
                mode="mandiri",
                force_finish=True,
                discard_on_force_finish=True,
            )
        )
        assert res_discard.discarded is True
        assert await sim_repo.get_session_by_id(trial_sid) is None
        assert await sim_repo.get_session_transcript(trial_sid) == []

        # 2) Bahkan jika dosen menyimpan sesi uji coba (mandiri atau praktikum) dan rapornya di DB,
        #    statistik/rekap kelas & antrean tinjauan & riwayat mahasiswa TETAP terisolasi!
        dosen_kept_ses, _ = await sim_repo.create_session_with_opening(
            skenario_id=SKENARIO_WARFARIN_ID,
            mode="praktikum",
            id_mahasiswa=USER_DOSEN_1,
            opening_text="Halo Apoteker.",
        )
        fake_supabase.table("sesi_simulasi").update(
            {"status_evaluasi": "perlu_ditinjau_dosen", "perlu_ditinjau_dosen": True}
        ).eq("id", dosen_kept_ses["id"]).execute()
        fake_supabase.table("rapor_penilaian").insert(
            {
                "id_sesi": dosen_kept_ses["id"],
                "nilai_gabungan_sistem_tampil": 100,
                "nilai_resmi_akhir": 100,
                "status_rapor": "perlu_ditinjau_dosen",
            }
        ).execute()

        # Rekap dosen hanya menghitung pengguna berperan 'mahasiswa'
        recap = await eval_repo.get_dosen_recap(id_dosen=USER_DOSEN_1, id_kelas=KELAS_AKTIF_1)
        student_ids_in_recap = [s["id_mahasiswa"] for s in recap["students"]]
        assert USER_DOSEN_1 not in student_ids_in_recap
        assert recap["summary"]["total_sesi_dinilai"] == 0
        assert recap["summary"]["rata_rata_nilai"] is None

        # Antrean tinjauan dosen tidak memuat sesi uji coba milik dosen
        queue = await eval_repo.get_dosen_review_queue(id_dosen=USER_DOSEN_1)
        assert all(it.get("id_mahasiswa") != USER_DOSEN_1 for it in queue["items"])

        # Riwayat & rapor terbaru mahasiswa tidak memuat sesi uji coba dosen
        mhs_history = await eval_repo.get_student_history(USER_MHS_1)
        assert all(item["id"] != dosen_kept_ses["id"] for item in mhs_history)
        assert await eval_repo.get_latest_session_id_for_student(USER_MHS_1) is None

    def test_finish_helper_functions(self):
        assert _resolve_evaluation_status(0)[0] == "tidak_dapat_dinilai"
        assert _resolve_evaluation_status(2, mode="praktikum")[0] == "tidak_cukup_data"
        assert _resolve_evaluation_status(2, mode="mandiri")[0] == "selesai_otomatis"
        assert _resolve_evaluation_status(5, mode="praktikum") == ("selesai_otomatis", [])
        assert _is_trigger_covered("warfarin pengencer darah", "Saya minum warfarin pengencer darah") is True
        assert _is_trigger_covered("", "teks apa saja") is True
        assert _has_follow_up_plan([]) is False
        assert _has_follow_up_plan(["Minum obat sesudah makan, segera kontrol ke dokter bila memburuk."]) is True
        chk, miss = _build_safe_checklist_and_missing(
            mode="mandiri",
            full_checklist=[],
            full_missing_items=["x"],
            all_triggers_covered=False,
            follow_up_delivered=False,
        )
        assert chk == [] and miss == ["x"]


# =========================================================================
# 2. TURN SERVICE (START, RESUME, PAUSE, PROCESS TURN END-TO-END)
# =========================================================================
class TestSimulationTurnService:
    @pytest.mark.asyncio
    async def test_start_process_turn_and_pause_end_to_end(
        self, fake_supabase: FakeSupabaseClient, sample_tts_result: TTSResult
    ):
        repo = SupabaseSimulationRepository(fake_supabase)

        fake_patient = MagicMock()
        fake_patient.last_triggered_codes = ["IK-01"]
        fake_patient.generate_reply_with_segments = AsyncMock(
            return_value=(
                "Iya Pak, saya minum warfarin setiap hari.",
                "anxious",
                [EmotionSegment(text="Iya Pak, saya minum warfarin setiap hari.", emotion="anxious", intensity=0.75, char_start=0, char_end=40)],
                0.75,
            )
        )
        fake_tts = MagicMock()
        fake_tts.synthesize_with_timestamps = AsyncMock(return_value=sample_tts_result)

        svc = SimulationTurnService(repo=repo, patient_service=fake_patient, tts_service=fake_tts)

        # 1) Start session swamedikasi
        started = await svc.start_session(
            StartSimulationRequest(
                skenario_id=SKENARIO_WARFARIN_ID,
                mode="mandiri",
                id_mahasiswa=USER_MHS_1,
            )
        )
        assert started.is_resumed is False
        assert started.opening_kode_giliran == "PSN-01"
        assert started.audio_base64 == sample_tts_result.audio_base64

        # 2) Process turn (memastikan bug prev_patient_text pada db_rows sudah benar & tidak NameError)
        turn_resp = await svc.process_turn(
            SimulationTurnRequest(
                session_id=started.session_id,
                skenario_id=SKENARIO_WARFARIN_ID,
                mode="mandiri",
                student_message="Selamat pagi Pak, apakah sedang minum obat rutin?",
                waktu_mulai_detik=15,
                vocal_metrics={"audio_valid": True, "active_speech_sec": 2.4, "durasi_audio_detik": 2.8},
            )
        )
        assert turn_resp.student_kode_giliran == "MHS-01"
        assert turn_resp.patient_kode_giliran == "PSN-02"
        assert turn_resp.reply_text == "Iya Pak, saya minum warfarin setiap hari."
        assert turn_resp.emotion == "anxious"

        # Pastikan previous_text dikirim ke TTS dari balasan pasien sebelumnya (PSN-01)
        last_tts_kwargs = fake_tts.synthesize_with_timestamps.await_args.kwargs
        assert "nyeri" in (last_tts_kwargs.get("previous_text") or "").lower()

        # 3) Sync active duration
        paused = await svc.sync_active_duration(session_id=started.session_id, durasi_detik=120)
        assert paused["synced"] is True
        assert paused["durasi_aktif_detik"] == 120

        # 4) Start session resep_akut (pharmacist opener -> tanpa TTS opening)
        started_akut = await svc.start_session(
            StartSimulationRequest(
                skenario_id=SKENARIO_AKUT_ID,
                mode="mandiri",
                id_mahasiswa=USER_MHS_1,
            )
        )
        assert started_akut.opening_text == ""
        assert started_akut.opening_kode_giliran == ""
        assert started_akut.audio_base64 is None


# =========================================================================
# 3. CONTEXT BUILDER & EMOTION SERVICE
# =========================================================================
class TestContextBuilderAndEmotionService:
    def test_context_builder_all_three_scenario_types(self, sample_warfarin_scenario):
        ctx_swa = build_patient_persona_context(sample_warfarin_scenario)
        assert ctx_swa.jenis == "swamedikasi"
        assert ctx_swa.patient.nama == "Pak Budi"
        assert len(ctx_swa.key_info_triggers) == 1
        assert len(ctx_swa.cue_triggers) == 1
        assert len(ctx_swa.probe_triggers) == 1
        assert len(ctx_swa.glossary) == 1

        ctx_akut = build_patient_persona_context({
            "id": "sc-a",
            "kode_skenario": "RA-1",
            "jenis": "Resep Akut",
            "judul": "Pediatri",
            "kalimat_pembuka": "Harus diabaikan",
            "profil_pasien": {"kategori_khusus": ["pediatri"], "peran_komunikasi": "Pendamping"},
            "data_klinis_khusus": {"resep_akut": {"items": [{"obat": "Amoksisilin Sirup"}], "signa": "3x1 cth", "jumlah": "1 botol", "poli": "Anak", "q_kegunaan": "Untuk radang"}},
        })
        assert ctx_akut.jenis == "resep_akut"
        assert ctx_akut.opening_line == ""
        assert ctx_akut.patient.nama == "Ibu Pasien Anak"
        assert ctx_akut.brief_summary.obat == ["Amoksisilin Sirup"]

        ctx_kronis = build_patient_persona_context({
            "id": "sc-k",
            "kode_skenario": "RK-1",
            "jenis": "resep_kronis",
            "judul": "DM",
            "kalimat_pembuka": "Halo",
            "data_klinis_khusus": {"resep_kronis": {"obat_utama": "Metformin, Amlodipin", "aturan_pakai": "2x1. 1x1.", "diet": "Suka manis"}},
        })
        assert ctx_kronis.jenis == "resep_kronis"
        assert ctx_kronis.brief_summary.obat == ["Metformin", "Amlodipin"]
        assert "Pola makan sehari-hari" in ctx_kronis.patient_facts

    def test_emotion_service_normalization_tags_json_and_dominant(self):
        assert normalize_emotion("cemas") == "anxious"
        assert normalize_emotion("unknown-xyz") is None
        assert normalize_intensity("bad", default=0.6) == 0.6
        assert normalize_intensity(float("nan"), default=0.5) == 0.5
        assert normalize_intensity(1.8) == 1.0

        txt, emo = extract_emotion_tag("[EMOSI: cemas] Saya takut efek sampingnya.")
        assert txt == "Saya takut efek sampingnya."
        assert emo == "anxious"
        txt2, emo2 = extract_emotion_tag("Terima kasih banyak ya. [EMOTION: lega]")
        assert emo2 == "relieved"
        assert "[EMOTION" not in txt2

        assert infer_patient_emotion("Lutut saya nyeri dan perih banget") == "pain"
        assert infer_patient_emotion("Obat ini bikin mual dan rasanya pahit") == "disgust"
        assert infer_patient_emotion("Halo selamat pagi") == "neutral"

        clean, resolved = resolve_patient_emotion("Saya bingung gimana cara minumnya?")
        assert resolved == "confused"

        parsed = parse_emotion_segments_json(
            '```json\n{"segments": [{"text": "Oh begitu ya.", "emotion": "lega", "intensity": 0.6}, {"text": "Tapi saya takut mual.", "emotion": "cemas", "intensity": 0.9}]}\n```'
        )
        assert parsed is not None
        joined, segs = parsed
        assert len(segs) == 2
        assert segs[0].char_start == 0
        assert segs[1].char_start == segs[0].char_end + 1
        dom, _ = select_dominant_emotion(segs)
        assert dom == "anxious"

        # Single-object JSON fallback & invalid JSON
        single = parse_emotion_segments_json('{"text": "Baik terima kasih", "emotion": "relieved"}')
        assert single is not None and len(single[1]) == 1
        assert parse_emotion_segments_json("bukan json") is None

        inferred_segs = infer_emotion_segments("[EMOSI:pain] Kepala saya pusing. Terima kasih sudah membantu.")
        assert len(inferred_segs) == 2
        assert select_dominant_emotion([], fallback="neutral") == ("neutral", 0.7)
