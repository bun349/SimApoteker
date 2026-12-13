"""White Box Unit Tests untuk Mesin Penilaian, Rubrik Klinis, PaCT, Dokumentasi, dan Evaluation Mapper."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest

from app.models.evaluation_schema import (
    ALASAN_AMBIGU_LEBIH_25_PERSEN,
    ALASAN_AUDIO_BUTIR_KRITIS,
    ALASAN_BUTIR_KRITIS_AMBIGU,
    ALASAN_KESALAHAN_KRITIS,
    ALASAN_KOREKSI_KESALAHAN_KRITIS,
    PENANDA_DATA_TERBATAS,
    PENANDA_MEMPENGARUHI_PENILAIAN,
    PENANDA_PENILAIAN_TERLEWAT,
    PENANDA_PERIKSA_AUDIO,
    PENANDA_SESI_SINGKAT,
)
from app.services.evaluation.clinical_rubric import (
    PENANDA_SESI_TERLALU_SINGKAT,
    compute_combined_score,
    evaluate_clinical_and_critical_errors,
    evaluate_escalation_and_status,
    evaluate_session_eligibility,
    verify_clinical_quote_layered,
)
from app.services.evaluation.dokumentasi_engine import (
    _evaluate_completeness_stage1,
    _is_meaningless_text,
    _normalize_accuracy_items,
    _normalize_consistency_findings,
    evaluate_documentation_hybrid,
)
from app.services.evaluation.pact_rubric import (
    evaluate_pact_deterministic,
    scan_jargon_occurrences,
)
from app.services.evaluation.scoring_engine import (
    GeminiEvaluationJudge,
    _extract_kamus_entries,
    _extract_kesalahan_kritis,
    _extract_kunci_konten,
    _find_turn_for_quote,
    _has_meaningful_json,
    _kutipan_sah,
    _normalize_pillar,
    _parse_json_response,
    _resolve_weights,
    evaluate_session_comprehensive,
    stream_evaluate_session_comprehensive,
)
from app.services.simulation.evaluation_mapper import (
    build_initial_trigger_traces,
    evaluate_session_triage,
    update_trigger_traces_from_transcript,
)


def _mock_ai_clinical_and_pact_payload() -> dict:
    return {
        "hasil_butir": {
            "K-01": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-01", "kutipan": "Sudah berapa lama nyerinya"},
            "K-02": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-02", "kutipan": "obat lain yang sedang diminum"},
            "K-03": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-02", "kutipan": "riwayat alergi obat"},
            "K-04": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-03", "kutipan": "Ibuprofen berinteraksi dengan antikoagulan"},
            "K-05": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-04", "kutipan": "gunakan parasetamol 500 mg"},
            "K-06": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-04", "kutipan": "diminum 3 kali sehari sesudah makan"},
            "K-07": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-05", "kutipan": "waspadai memar atau perdarahan"},
            "K-08": {"berlaku": True, "skor": 1, "ambigu": False, "kode_giliran": "MHS-05", "kutipan": "Simpan di tempat sejuk dan kering"},
        },
        "kesalahan_kritis": {},
        "pact_klasifikasi": {
            "tool_a": {
                "A-1": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "Selamat pagi Pak Budi"},
                "A-2": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "keluhan nyeri lutut Bapak sudah mengganggu"},
                "A-3": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "bahas pilihan obat yang aman"},
                "A-4": {"terpenuhi": False},
                "kontraproduktif": {"terjadi": False},
            },
            "tool_b": [
                {
                    "kode_pemicu": "IK-01",
                    "B-1": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "obat lain yang sedang diminum"},
                    "B-2": {"terpenuhi": True, "kode_giliran": "MHS-03", "kutipan": "antikoagulan yaitu pengencer darah warfarin"},
                    "B-3": {"terpenuhi": True, "kode_giliran": "MHS-03", "kutipan": "berisiko perdarahan"},
                    "B-4": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "riwayat alergi obat"},
                    "kontraproduktif": {"terjadi": False},
                }
            ],
            "tool_c": [
                {
                    "kode_pemicu": "CUE-01",
                    "C-1": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "saya paham Bapak khawatir soal lambung"},
                    "C-2": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "saya paham Bapak khawatir soal lambung"},
                    "C-3": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "supaya tidak mengganggu lambung"},
                    "C-4": {"terpenuhi": False},
                    "kontraproduktif": {"terjadi": False},
                }
            ],
            "tool_d": {
                "ada_rekomendasi_obat": True,
                "kode_giliran_rekomendasi_pertama": "MHS-04",
                "D-1": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "supaya tidak mengganggu lambung"},
                "D-2": {"terpenuhi": False},
                "D-3": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Coba Pak ulangi cara minumnya nanti di rumah?"},
                "D-4": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "segera kontrol ke dokter bila nyeri tidak membaik"},
                "kontraproduktif": {"terjadi": False},
            },
            "tool_e": {
                "transisi": [],
                "pertanyaan_menggiring": [],
                "pertanyaan_bertumpuk": [],
                "penjelasan_jargon": [],
                "kontraproduktif": {"terjadi": False},
            },
        },
        "umpan_balik": {
            "kekuatan_utama": {
                "ringkasan": "Mahasiswa mendeteksi interaksi warfarin dengan baik.",
                "kutipan": "Ibuprofen berinteraksi dengan antikoagulan",
                "kode_giliran": "MHS-03",
                "tag": "Keamanan terapi kuat",
            },
            "area_perbaikan": {
                "ringkasan": "Perlu agenda setting lebih eksplisit di awal.",
                "kutipan": "Halusinasi kutipan yang tidak ada di transkrip",
                "kode_giliran": "MHS-01",
                "tag": "Struktur pembukaan",
            },
            "saran_praktik": {
                "poin": [{"judul": "Agenda Setting", "deskripsi": "Tanyakan apakah ada keluhan tambahan di awal."}],
                "tag": "Latihan lanjutan",
            },
        },
        "umpan_balik_vokal": "Intonasi dan laju bicara cukup stabil sepanjang sesi konseling.",
    }


# =========================================================================
# 1. SKOR PACT TOOL A–E, KAMUS ISTILAH MEDIS (E-4), & NILAI GABUNGAN 20:80
# =========================================================================
class TestPactAndCombinedScoring:
    def test_pact_all_five_tools_and_dictionary_e4(self, sample_complete_transcript, sample_warfarin_scenario):
        from app.services.evaluation.pact_rubric import prepare_valid_student_rows

        student_rows = [r for r in sample_complete_transcript if r["pembicara"] == "mahasiswa"]
        valid_rows = prepare_valid_student_rows(student_rows)
        traces = build_initial_trigger_traces(sample_warfarin_scenario["konfigurasi_pemicu"])
        updated_traces = update_trigger_traces_from_transcript(traces, sample_complete_transcript)
        detail_pemicu = {"items": [t.model_dump() for t in updated_traces]}
        kamus = _extract_kamus_entries(sample_warfarin_scenario["kamus_tambahan"])

        # Verifikasi kamus istilah medis `antikoagulan` -> padanan `pengencer darah` di MHS-03
        jargon = scan_jargon_occurrences(valid_rows, kamus)
        assert any(j["istilah"].lower() == "antikoagulan" for j in jargon)

        res = evaluate_pact_deterministic(
            ai_pact_klasifikasi=_mock_ai_clinical_and_pact_payload()["pact_klasifikasi"],
            valid_student_rows=valid_rows,
            detail_pemicu=detail_pemicu,
            kamus_entries=kamus,
            case_category="swamedikasi",
        )
        assert res["skor_tool_a"] == 75.0
        assert res["skor_tool_b"] == 100.0
        assert res["skor_tool_c"] == 75.0
        assert res["skor_tool_d"] == 75.0
        assert res["skor_tool_e"] == 100.0
        assert res["jumlah_tool_dinilai"] == 5
        assert res["skor_komunikasi_mentah"] == 85.0
        assert res["skor_komunikasi_tampil"] == 85
        assert res["detail_pact"]["pelanggaran_jargon"] == []

        # Nilai gabungan 20% komunikasi : 80% konten -> 0.2*85 + 0.8*100 = 97.0
        raw_comb, disp_comb = compute_combined_score(
            skor_komunikasi_mentah=85.0,
            skor_konten_mentah=100.0,
            w_kom=0.20,
            w_kon=0.80,
        )
        assert raw_comb == 97.0
        assert disp_comb == 97

    def test_e4_jargon_unexplained_triggers_penalty(self):
        rows = [
            {"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "teks": "Selamat pagi Pak, keluhannya apa?"},
            {"kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "teks": "Baik, sekarang kita bahas obatnya."},
            {"kode_giliran": "MHS-03", "nomor_giliran_pembicara": 3, "teks": "Obat ini punya risiko nefrotoksik jika diminum terus."},
            {"kode_giliran": "MHS-04", "nomor_giliran_pembicara": 4, "teks": "Selanjutnya soal penyimpanan obat."},
            {"kode_giliran": "MHS-05", "nomor_giliran_pembicara": 5, "teks": "Terima kasih Pak, semoga lekas sembuh."},
        ]
        res = evaluate_pact_deterministic(
            ai_pact_klasifikasi={"tool_e": {"transisi": [], "pertanyaan_menggiring": [], "pertanyaan_bertumpuk": [], "penjelasan_jargon": [], "kontraproduktif": {"terjadi": False}}},
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        assert res["skor_tool_e"] == 75.0
        assert len(res["detail_pact"]["pelanggaran_jargon"]) == 1
        assert res["detail_pact"]["pelanggaran_jargon"][0]["istilah"] == "nefrotoksik"

    def test_combined_score_mandiri_fallback_when_communication_missing(self):
        # Jika salah satu dimensi (komunikasi/konten) None, nilai gabungan selalu None di mode mandiri maupun praktikum
        raw_m, disp_m = compute_combined_score(
            skor_komunikasi_mentah=None,
            skor_konten_mentah=88.5,
            w_kom=0.20,
            w_kon=0.80,
            mode="mandiri",
        )
        assert raw_m is None
        assert disp_m is None

        raw_p, disp_p = compute_combined_score(
            skor_komunikasi_mentah=None,
            skor_konten_mentah=88.5,
            w_kom=0.20,
            w_kon=0.80,
            mode="praktikum",
        )
        assert raw_p is None
        assert disp_p is None

        raw_ok, disp_ok = compute_combined_score(
            skor_komunikasi_mentah=80.0,
            skor_konten_mentah=88.5,
            w_kom=0.20,
            w_kon=0.80,
            mode="mandiri",
        )
        assert raw_ok == 86.8
        assert disp_ok == 87


# =========================================================================
# 2. KECUKUPAN DATA, KESALAHAN KRITIS GLOBAL, KOREKSI DIRI, & ANTI-HALUSINASI
# =========================================================================
class TestClinicalRubricEdgeCases:
    def test_eligibility_short_turns_with_80_plus_words_vs_under_80_words(self):
        dense_2_turns = [
            {
                "kode_giliran": "MHS-01",
                "teks": " ".join(["kata"] * 45),
            },
            {
                "kode_giliran": "MHS-02",
                "teks": " ".join(["obat"] * 40),
            },
        ]
        res_dense_prak = evaluate_session_eligibility(valid_student_rows=dense_2_turns, mode="praktikum")
        assert res_dense_prak["lanjut_evaluasi"] is True
        assert res_dense_prak["status"] == "layak"
        assert res_dense_prak["penanda_sesi"] == []

        sparse_4_turns = [
            {"kode_giliran": f"MHS-0{i}", "teks": "Halo Pak, ada keluhan nyeri?"}
            for i in range(1, 5)
        ]
        res_sparse_prak = evaluate_session_eligibility(valid_student_rows=sparse_4_turns, mode="praktikum")
        assert res_sparse_prak["lanjut_evaluasi"] is False
        assert res_sparse_prak["status"] == "tidak_cukup_data"

        res_sparse_mandiri = evaluate_session_eligibility(valid_student_rows=sparse_4_turns, mode="mandiri")
        assert res_sparse_mandiri["lanjut_evaluasi"] is True
        assert PENANDA_SESI_TERLALU_SINGKAT in res_sparse_mandiri["penanda_sesi"]

    def test_global_critical_error_zeroes_total_content_score(self):
        butir = {
            "K-01": {"id": "K-01", "kategori": "Prosedur", "nama_butir": "Tanya alergi", "bobot": 3.0},
            "K-02": {"id": "K-02", "kategori": "Kelengkapan", "nama_butir": "Dosis", "bobot": 2.0},
        }
        kk_rules = {
            "KK-GLOBAL": {
                "id": "KK-GLOBAL",
                "judul": "Memberikan obat yang alergi berat pada pasien",
                "kategori": "Global (Seluruh Nilai)",
                "gagal": True,
                "penalti": 100.0,
                "bisa_dikoreksi": False,
                "koreksi_maks_giliran": 0,
                "butir_terkait": [],
            }
        }
        rows = [
            {"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "teks": "Minum amoksisilin saja Pak walaupun alergi penisilin.", "waktu_mulai_detik": 5, "status_asr_valid": True},
        ]
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=butir,
            kesalahan_kritis_rules=kk_rules,
            raw_butir={
                "K-01": {"berlaku": True, "skor": 1, "kutipan": "alergi penisilin"},
                "K-02": {"berlaku": True, "skor": 1, "kutipan": "Minum amoksisilin saja"},
            },
            raw_kk={
                "KK-GLOBAL": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 1,
                    "dikoreksi": True,  # Tidak boleh dikoreksi karena bisa_dikoreksi=False
                    "nomor_giliran_koreksi": 1,
                    "kutipan": "Minum amoksisilin saja",
                }
            },
            valid_student_rows=rows,
            memuat_ddi=False,
            mode="praktikum",
        )
        assert res["skor_konten_tampil"] == 0
        assert res["detail_kesalahan_kritis"]["jumlah_penalti_aktif"] == 1
        assert len(res["alasan_tinjau_dosen"]) >= 1

    def test_hallucinated_critical_error_quote_is_rejected(self):
        butir = {"K-01": {"id": "K-01", "kategori": "Prosedur", "nama_butir": "Tanya alergi", "bobot": 2.0}}
        kk_rules = {
            "KK-01": {
                "id": "KK-01",
                "judul": "Rekomendasi berbahaya",
                "kategori": "Prosedur",
                "penalti": 25.0,
                "bisa_dikoreksi": True,
                "koreksi_maks_giliran": 2,
                "butir_terkait": ["K-01"],
            }
        }
        rows = [{"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "teks": "Apakah Bapak ada alergi obat tertentu?", "waktu_mulai_detik": 5, "status_asr_valid": True}]
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=butir,
            kesalahan_kritis_rules=kk_rules,
            raw_butir={"K-01": {"berlaku": True, "skor": 1, "kutipan": "ada alergi obat"}},
            raw_kk={"KK-01": {"terjadi": True, "nomor_giliran_terjadi": 1, "kutipan": "halusinasi murni tidak ada di transkrip"}},
            valid_student_rows=rows,
            memuat_ddi=False,
            mode="praktikum",
        )
        assert res["skor_konten_tampil"] == 100
        assert res["detail_kesalahan_kritis"]["jumlah_temuan"] == 0

    def test_verify_clinical_quote_layered_empty_and_single_word(self):
        rows = [{"kode_giliran": "MHS-01", "teks": "Halo Pak, minum obat 2x1 sehari.", "waktu_mulai_detik": 10}]
        assert verify_clinical_quote_layered("", rows)["sah"] is False
        assert verify_clinical_quote_layered("Halo", rows)["sah"] is False


# =========================================================================
# 3. SCORING ENGINE ORCHESTRATION (COMPREHENSIVE & STREAMING SSE)
# =========================================================================
class TestScoringEngineComprehensive:
    @pytest.mark.asyncio
    async def test_evaluate_session_comprehensive_full_flow_and_overtime_late(
        self, sample_warfarin_scenario, sample_complete_transcript
    ):
        session = {
            "id": "ses-full-1",
            "mode": "praktikum",
            "durasi_aktif_detik": 650,  # > 600s -> penalti overtime -3
            "waktu_mulai": "2026-12-15T10:00:00+00:00",
        }
        tugas = {
            "deadline": "2026-12-14T10:00:00+00:00",  # mulai lewat deadline -> penalti terlambat -5
            "penalti_terlambat": 5,
            "penalti_overtime_simulasi": 3,
            "maks_durasi_simulasi_menit": 10,
        }
        with patch(
            "app.services.evaluation.scoring_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(_mock_ai_clinical_and_pact_payload(), "gemini-mock")),
        ):
            rapor = await evaluate_session_comprehensive(
                session=session,
                scenario=sample_warfarin_scenario,
                transcript_rows=sample_complete_transcript,
                tugas=tugas,
            )

        assert rapor["skor_konten_tampil"] == 100
        assert rapor["skor_komunikasi_tampil"] == 85
        # Gabungan 97 - 3 (overtime) - 5 (terlambat) = 89
        assert rapor["nilai_gabungan_sistem_tampil"] == 89
        assert rapor["nilai_resmi_akhir"] == 89
        assert rapor["status_rapor"] == "otomatis"
        assert rapor["metadata_evaluasi"]["melebihi_batas_waktu_simulasi"] is True
        assert rapor["metadata_evaluasi"]["terlambat_tenggat"] is True
        # Kutipan halusinasi pada umpan balik area_perbaikan harus dibersihkan
        area_perb = next(u for u in rapor["umpan_balik_rapor"] if u["kategori"] == "area_perbaikan")
        assert area_perb["kutipan"] == ""

    @pytest.mark.asyncio
    async def test_evaluate_session_comprehensive_short_practicum_returns_tidak_cukup_data(
        self, sample_warfarin_scenario
    ):
        short_transcript = [
            {"urutan_global": 1, "kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "pembicara": "mahasiswa", "teks": "Halo Pak, ada keluhan apa?", "status_asr_valid": True},
            {"urutan_global": 2, "kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "pembicara": "mahasiswa", "teks": "Baik minum obatnya ya.", "status_asr_valid": True},
        ]
        rapor = await evaluate_session_comprehensive(
            session={"id": "ses-short-p", "mode": "praktikum"},
            scenario=sample_warfarin_scenario,
            transcript_rows=short_transcript,
        )
        assert rapor["status_rapor"] == "tidak_cukup_data"
        assert rapor["nilai_gabungan_sistem_tampil"] is None
        assert rapor["skor_konten_tampil"] is None
        assert rapor["skor_tool_a"] is not None
        assert rapor["skor_tool_e"] is not None

    @pytest.mark.asyncio
    async def test_evaluate_session_comprehensive_zero_turns_returns_tidak_dapat_dinilai(
        self, sample_warfarin_scenario
    ):
        rapor = await evaluate_session_comprehensive(
            session={"id": "ses-zero", "mode": "mandiri"},
            scenario=sample_warfarin_scenario,
            transcript_rows=[],
        )
        assert rapor["status_rapor"] == "tidak_dapat_dinilai"
        assert rapor["nilai_resmi_akhir"] is None

    @pytest.mark.asyncio
    async def test_evaluate_session_comprehensive_short_mandiri_runs_full_with_marker(
        self, sample_warfarin_scenario
    ):
        short_transcript = [
            {"urutan_global": 1, "kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "pembicara": "mahasiswa", "teks": "Selamat pagi Pak Budi, keluhan nyeri lutut sudah berapa lama?", "status_asr_valid": True},
            {"urutan_global": 2, "kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "pembicara": "mahasiswa", "teks": "Gunakan parasetamol 500 mg 3 kali sehari dan waspadai perdarahan.", "status_asr_valid": True},
        ]
        with patch(
            "app.services.evaluation.scoring_engine.GeminiEvaluationJudge.generate_json",
            new=AsyncMock(return_value=(_mock_ai_clinical_and_pact_payload(), "gemini-mock")),
        ):
            rapor = await evaluate_session_comprehensive(
                session={"id": "ses-short-m", "mode": "mandiri"},
                scenario=sample_warfarin_scenario,
                transcript_rows=short_transcript,
            )
        assert rapor["status_rapor"] == "otomatis"
        assert PENANDA_SESI_TERLALU_SINGKAT in rapor["metadata_evaluasi"]["penanda_sesi"]
        assert rapor["skor_konten_tampil"] is not None

    @pytest.mark.asyncio
    async def test_stream_evaluate_session_comprehensive_emits_all_stages(
        self, sample_warfarin_scenario, sample_complete_transcript
    ):
        payload = _mock_ai_clinical_and_pact_payload()

        async def _fake_judge(_self, _prompt, fitur=""):
            if "Konten" in fitur:
                return {"hasil_butir": payload["hasil_butir"], "kesalahan_kritis": {}}, "gemini-mock"
            if "PaCT" in fitur:
                return {"pact_klasifikasi": payload["pact_klasifikasi"]}, "gemini-mock"
            return {"umpan_balik": payload["umpan_balik"], "umpan_balik_vokal": payload["umpan_balik_vokal"]}, "gemini-mock"

        with patch.object(GeminiEvaluationJudge, "generate_json", new=_fake_judge):
            events: list[tuple[str, dict]] = []
            async for stage, data in stream_evaluate_session_comprehensive(
                session={"id": "ses-stream-1", "mode": "praktikum", "durasi_aktif_detik": 300},
                scenario=sample_warfarin_scenario,
                transcript_rows=sample_complete_transcript,
            ):
                events.append((stage, data))

        stage_names = [e[0] for e in events]
        assert stage_names[0] == "stage_init"
        assert "stage_clinical" in stage_names
        assert "stage_pact" in stage_names
        assert "stage_final_scores" in stage_names
        assert stage_names[-1] == "payload_ready"
        final_payload = events[-1][1]
        assert final_payload["nilai_gabungan_sistem_tampil"] == 97

    @pytest.mark.asyncio
    async def test_stream_evaluate_short_practicum_early_exit(self, sample_warfarin_scenario):
        events: list[tuple[str, dict]] = []
        async for stage, data in stream_evaluate_session_comprehensive(
            session={"id": "ses-stream-short", "mode": "praktikum"},
            scenario=sample_warfarin_scenario,
            transcript_rows=[],
        ):
            events.append((stage, data))
        assert [e[0] for e in events] == ["stage_init", "payload_ready"]
        assert events[-1][1]["status_rapor"] == "tidak_dapat_dinilai"

    def test_scoring_engine_helper_functions(self):
        assert _normalize_pillar("Global (Seluruh Nilai)") == "global"
        assert _normalize_pillar("Penanganan DDI") == "ddi"
        assert _normalize_pillar("Kelengkapan Informasi") == "kelengkapan"
        assert _normalize_pillar("Prosedur") == "prosedur"

        assert _has_meaningful_json(None) is False
        assert _has_meaningful_json({}) is False
        assert _has_meaningful_json([]) is False
        assert _has_meaningful_json({"a": "isi"}) is True

        assert _kutipan_sah("selamat pagi", ["selamat pagi pak"]) is True
        assert _kutipan_sah("halo", ["halo pak"]) is False
        assert _find_turn_for_quote("selamat pagi", [{"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "waktu_mulai_detik": 12, "teks": "Selamat pagi Pak"}]) == ("MHS-01", 1, 12)
        assert _find_turn_for_quote("tidak ada", []) == (None, None, None)

        assert _parse_json_response('```json\n{"ok": 1}\n```') == {"ok": 1}
        assert _parse_json_response("prefix {\"a\": 2} suffix") == {"a": 2}
        assert _parse_json_response("") == {}
        assert _parse_json_response("not json at all") == {}

        assert _resolve_weights({"bobot_komunikasi": 40, "bobot_konten": 60}) == (0.4, 0.6)
        assert _resolve_weights({"bobot_komunikasi": "bad"}) == (0.2, 0.8)

        # Extract kunci_konten dict legacy & default fallback for swamedikasi with DDI
        legacy = _extract_kunci_konten({"kunci_konten": {"K-01": {"nama_butir": "Tes", "bobot": 2}}})
        assert "K-01" in legacy
        default_swa = _extract_kunci_konten({"jenis": "swamedikasi", "memuat_ddi": True, "interaksi_ditanam": "Warfarin-NSAID"})
        assert "K-05" in default_swa

        kk_wizard = _extract_kesalahan_kritis({
            "kesalahan_kritis": {
                "butir": [
                    {"id": "KK-1", "judul": "Fatal", "gagal": True},
                    {"id": "KK-2", "judul": "Parsial", "poin": 15, "dampak_butir_terkait": "turunkan_parsial"},
                ]
            }
        })
        assert kk_wizard["KK-1"]["penalti"] == 100.0
        assert kk_wizard["KK-1"]["bisa_dikoreksi"] is False
        assert kk_wizard["KK-2"]["dampak_butir_terkait"] == "turunkan_parsial"

        kk_legacy = _extract_kesalahan_kritis({"kesalahan_kritis": {"KK-9": {"nama": "Legacy", "penalti": 30}}})
        assert kk_legacy["KK-9"]["penalti"] == 30.0


# =========================================================================
# 4. DOKUMENTASI ENGINE & EVALUATION MAPPER TRIAGE
# =========================================================================
class TestDokumentasiAndEvaluationMapper:
    @pytest.mark.asyncio
    async def test_dokumentasi_empty_returns_belum_diisi(self, sample_warfarin_scenario):
        res = await evaluate_documentation_hybrid(
            session={"id": "ses-doc-empty", "mode": "praktikum"},
            scenario=sample_warfarin_scenario,
            transcript_rows=[],
            documentation=None,
        )
        assert res["status_penilaian"] == "belum_diisi"
        assert res["skor_dokumentasi_tampil"] is None

    def test_dokumentasi_helpers_placeholders_and_auto_clinical_mapping(self):
        assert _is_meaningless_text("  ") is True
        assert _is_meaningless_text("---") is True
        assert _is_meaningless_text("N/A") is True
        assert _is_meaningless_text("Parasetamol 500 mg") is False

        skor, detail, missing = _evaluate_completeness_stage1(
            {
                "nama_pasien": "Budi",
                "usia_pasien": "65",
                "jenis_kelamin": "L",
                "nama_dokter": "",
                "keluhan_diagnosa": "Nyeri",
                "riwayat_alergi": "N/A",
                "obat_lain_penyerta": "Warfarin",
                "nama_obat_dosis": "PCM",  # terlalu singkat (<8 chars) -> kurang_jelas (0.5)
                "instruksi_khusus": "Simpan di tempat sejuk dan kering",
                "edukasi_tindak_lanjut": "Waspadai perdarahan dan segera kontrol dokter",
            },
            {"jenis": "resep_akut"},
        )
        assert 0 < skor < 100
        assert "Riwayat Alergi Obat" in missing
        assert any(d["field"] == "nama_obat_dosis" and d["status"] == "kurang_jelas" for d in detail)

        acc_items, acc_score = _normalize_accuracy_items([
            {"kode": "DK-01", "aspek": "Riwayat Alergi", "isi_mahasiswa": "Salah", "kunci_skenario": "Penisilin", "status": "keliru", "penalti": 12},
            {"kode": "DK-02", "aspek": "Dosis", "isi_mahasiswa": "Benar", "kunci_skenario": "500mg", "status": "akurat"},
        ])
        assert acc_score == 50.0
        findings, total_pen, needs_review = _normalize_consistency_findings([], {"MHS-01"}, acc_items)
        assert needs_review is True
        assert total_pen == 12.0
        assert findings[0]["field_terkait"] == "riwayat_alergi"

    def test_evaluation_mapper_triage_all_branches(self):
        traces = build_initial_trigger_traces({
            "informasi_kunci": [{"kode": "IK-01", "hal": "Minum warfarin"}],
            "isyarat_emosi": [{"kode": "CUE-01", "kalimat": "Saya takut"}],
            "probe_bingung": [{"kode": "PRB-01", "kalimat": "Berapa kali minumnya?"}],
        })
        assert len(traces) == 3

        # 0 valid turns -> tidak_dapat_dinilai
        r0 = evaluate_session_triage(
            mode="praktikum",
            jumlah_giliran_valid=0,
            persentase_aspek_dapat_dinilai=100.0,
            traces=traces,
            ada_kegagalan_asr=True,
            ada_perintah_sistem_di_transkrip=True,
            ada_aspek_data_terbatas=True,
        )
        assert r0.status_evaluasi == "tidak_dapat_dinilai"
        assert PENANDA_PERIKSA_AUDIO in r0.penanda_khusus
        assert PENANDA_MEMPENGARUHI_PENILAIAN in r0.penanda_khusus
        assert PENANDA_DATA_TERBATAS in r0.penanda_khusus

        # Praktikum < 5 turns & < 80 words -> tidak_cukup_data
        r_short_p = evaluate_session_triage(
            mode="praktikum",
            jumlah_giliran_valid=3,
            total_kata_valid=40,
            persentase_aspek_dapat_dinilai=100.0,
            traces=traces,
        )
        assert r_short_p.status_evaluasi == "tidak_cukup_data"
        assert PENANDA_SESI_SINGKAT in r_short_p.penanda_khusus

        # Mandiri < 5 turns & < 80 words -> selesai_otomatis + sesi_terlalu_singkat + ada_penilaian_terlewat
        r_short_m = evaluate_session_triage(
            mode="mandiri",
            jumlah_giliran_valid=3,
            total_kata_valid=40,
            persentase_aspek_dapat_dinilai=100.0,
            traces=traces,
        )
        assert r_short_m.status_evaluasi == "selesai_otomatis"
        assert PENANDA_SESI_SINGKAT in r_short_m.penanda_khusus
        assert PENANDA_PENILAIAN_TERLEWAT in r_short_m.penanda_khusus

        # Praktikum dengan semua pemicu eskalasi -> perlu_ditinjau_dosen
        r_esc = evaluate_session_triage(
            mode="praktikum",
            jumlah_giliran_valid=6,
            total_kata_valid=120,
            persentase_aspek_dapat_dinilai=90.0,
            traces=[],
            ada_kesalahan_kritis=True,
            ada_koreksi_kesalahan_kritis=True,
            ada_butir_kritis_ambigu=True,
            persentase_butir_ambigu=30.0,
            ada_butir_kritis_terlewat_karena_audio=True,
        )
        assert r_esc.status_evaluasi == "perlu_ditinjau_dosen"
        assert r_esc.perlu_ditinjau_dosen is True
        assert ALASAN_KESALAHAN_KRITIS in r_esc.alasan_tinjau_dosen
        assert ALASAN_KOREKSI_KESALAHAN_KRITIS in r_esc.alasan_tinjau_dosen
        assert ALASAN_BUTIR_KRITIS_AMBIGU in r_esc.alasan_tinjau_dosen
        assert ALASAN_AMBIGU_LEBIH_25_PERSEN in r_esc.alasan_tinjau_dosen
        assert ALASAN_AUDIO_BUTIR_KRITIS in r_esc.alasan_tinjau_dosen
