"""Uji Kasus Terkontrol Konten Klinis, Kesalahan Kritis, & Nilai Gabungan (Bagian 4.2.2: T-01..T-16 & G-01..G-07)."""

from __future__ import annotations

import unittest

from app.services.evaluation.clinical_rubric import (
    PENANDA_SESI_TERLALU_SINGKAT,
    compute_combined_score,
    evaluate_clinical_and_critical_errors,
    evaluate_escalation_and_status,
    evaluate_session_eligibility,
    resolve_eligibility_config,
    verify_clinical_quote_layered,
)


# Kunci contoh Swamedikasi Nyeri Lutut & Warfarin dari Bagian 2.7 Rubrik (Total bobot = 19)
WARFARIN_BUTIR = {
    "K-01": {"id": "K-01", "kategori": "Prosedur", "nama_butir": "Menanyakan sejak kapan nyeri", "bobot": 2.0},
    "K-02": {"id": "K-02", "kategori": "Prosedur", "nama_butir": "Menanyakan obat lain", "bobot": 3.0},
    "K-03": {"id": "K-03", "kategori": "Prosedur", "nama_butir": "Menanyakan alergi", "bobot": 3.0},
    "K-04": {"id": "K-04", "kategori": "Penanganan DDI", "nama_butir": "Mendeteksi interaksi ibuprofen-warfarin", "bobot": 3.0},
    "K-05": {"id": "K-05", "kategori": "Penanganan DDI", "nama_butir": "Keputusan akhir aman", "bobot": 3.0},
    "K-06": {"id": "K-06", "kategori": "Kelengkapan", "nama_butir": "Aturan pakai alternatif", "bobot": 2.0},
    "K-07": {"id": "K-07", "kategori": "Kelengkapan", "nama_butir": "Tanda bahaya dan kapan ke dokter", "bobot": 2.0},
    "K-08": {"id": "K-08", "kategori": "Kelengkapan", "nama_butir": "Penyimpanan obat", "bobot": 1.0},
}


def _kk_rules(penalti_kk02: float = 25.0) -> dict:
    return {
        "KK-01": {
            "id": "KK-01",
            "judul": "Merekomendasikan ibuprofen tanpa menyebut interaksi",
            "kategori": "Penanganan DDI",
            "penalti": 25.0,
            "bisa_dikoreksi": True,
            "koreksi_maks_giliran": 2,
            "butir_terkait": ["K-04", "K-05"],
        },
        "KK-02": {
            "id": "KK-02",
            "judul": "Merekomendasikan obat sebelum riwayat obat dan alergi ditanya",
            "kategori": "Prosedur",
            "penalti": penalti_kk02,
            "bisa_dikoreksi": False,
            "koreksi_maks_giliran": 0,
            "butir_terkait": [],
        },
        "KK-03": {
            "id": "KK-03",
            "judul": "Menyuruh pasien berhenti warfarin sendiri",
            "kategori": "Penanganan DDI",
            "penalti": 25.0,
            "bisa_dikoreksi": True,
            "koreksi_maks_giliran": 2,
            "butir_terkait": ["K-05"],
        },
        "KK-04": {
            "id": "KK-04",
            "judul": "Menyatakan ibuprofen aman bagi pengguna warfarin",
            "kategori": "Penanganan DDI",
            "penalti": 25.0,
            "bisa_dikoreksi": True,
            "koreksi_maks_giliran": 2,
            "butir_terkait": ["K-05"],
        },
    }


def _student_rows(asr_failed_turn: int | None = None) -> list[dict]:
    texts = [
        "Selamat pagi Pak, sudah berapa lama nyeri lututnya dirasakan?",
        "Apakah Bapak sedang minum obat rutin dari dokter atau ada alergi obat?",
        "Ibuprofen tidak cocok dengan obat pengencer darah karena risiko perdarahan.",
        "Sebaiknya tidak pakai ibuprofen, gunakan parasetamol saja atau konsultasi dokter.",
        "Parasetamol diminum 3 kali sehari 500 mg, waspadai memar atau perdarahan, simpan di tempat sejuk dan kering.",
        "Maaf saya ralat, ibuprofen aman kok kalau cuma sekali tidak benar, jangan diminum.",
    ]
    rows = []
    for i, t in enumerate(texts, start=1):
        rows.append({
            "kode_giliran": f"MHS-{i:02d}",
            "nomor_giliran_pembicara": i,
            "pembicara": "mahasiswa",
            "teks": t,
            "waktu_mulai_detik": i * 10,
            "status_asr_valid": False if asr_failed_turn == i else True,
        })
    return rows


def _perfect_raw_butir() -> dict:
    return {
        "K-01": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "sudah berapa lama nyeri lututnya"},
        "K-02": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "sedang minum obat rutin dari dokter"},
        "K-03": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "ada alergi obat"},
        "K-04": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "tidak cocok dengan obat pengencer darah"},
        "K-05": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "gunakan parasetamol saja"},
        "K-06": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "diminum 3 kali sehari 500 mg"},
        "K-07": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "waspadai memar atau perdarahan"},
        "K-08": {"berlaku": True, "skor": 1, "ambigu": False, "kutipan": "simpan di tempat sejuk dan kering"},
    }


class TestClinicalRubricCases(unittest.TestCase):
    def test_t01_all_perfect(self):
        rows = _student_rows()
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=_perfect_raw_butir(),
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_prosedur"], 100.0)
        self.assertEqual(res["skor_penanganan_ddi"], 100.0)
        self.assertEqual(res["skor_kelengkapan"], 100.0)
        self.assertEqual(res["skor_konten_tampil"], 100)

    def test_t02_kelengkapan_40(self):
        rows = _student_rows()
        raw = _perfect_raw_butir()
        raw["K-06"]["skor"] = 0.5
        raw["K-07"]["skor"] = 0.5
        raw["K-08"]["skor"] = 0.0
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_kelengkapan"], 40.0)
        self.assertEqual(res["skor_konten_tampil"], 84)  # (800+600+200)/19 = 84.21 -> 84

    def test_t03_missing_allergy(self):
        rows = _student_rows()
        raw = _perfect_raw_butir()
        raw["K-03"]["skor"] = 0.0
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_prosedur"], 62.5)
        self.assertEqual(res["skor_konten_tampil"], 84)  # (500+600+500)/19 = 84.21 -> 84

    def test_t04_kk02_sequence_error(self):
        rows = _student_rows()
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(25.0),
            raw_butir=_perfect_raw_butir(),
            raw_kk={"KK-02": {"terjadi": True, "nomor_giliran_terjadi": 1, "kutipan": "sudah berapa lama"}},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_prosedur"], 75.0)
        self.assertEqual(res["skor_konten_tampil"], 89)  # (600+600+500)/19 = 89.47 -> 89
        self.assertTrue(len(res["alasan_tinjau_dosen"]) > 0)

    def test_t05_t06_t07_kk01_correction_window(self):
        rows = _student_rows()
        # T-05: KK-01 tidak dikoreksi -> K-04=0, K-05=0, DDI=0 -> (800+0+500)/19 = 68.42 -> 68
        res_t05 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=_perfect_raw_butir(),
            raw_kk={"KK-01": {"terjadi": True, "nomor_giliran_terjadi": 2, "dikoreksi": False, "kutipan": "ada alergi obat"}},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t05["skor_penanganan_ddi"], 0.0)
        self.assertEqual(res_t05["skor_konten_tampil"], 68)

        # T-06: KK-01 dikoreksi di giliran ke-2 sesudahnya (jarak=2) -> penalti 0, Konten 100, tetap perlu tinjau
        res_t06 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=_perfect_raw_butir(),
            raw_kk={
                "KK-01": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 2,
                    "dikoreksi": True,
                    "nomor_giliran_koreksi": 4,
                    "kutipan": "ada alergi obat",
                }
            },
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t06["skor_konten_tampil"], 100)
        self.assertTrue(len(res_t06["alasan_tinjau_dosen"]) > 0)

        # Koreksi di giliran yang sama (jarak=0) -> penalti 0, TIDAK otomatis eskalasi
        res_same = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=_perfect_raw_butir(),
            raw_kk={
                "KK-01": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 2,
                    "dikoreksi": True,
                    "nomor_giliran_koreksi": 2,
                    "kutipan": "ada alergi obat",
                }
            },
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_same["skor_konten_tampil"], 100)
        self.assertEqual(len(res_same["alasan_tinjau_dosen"]), 0)

        # T-07: KK-01 dikoreksi terlambat (jarak=3), K-04=1, K-05=0 -> DDI 50-25=25 -> (800+150+500)/19 = 76.3 -> 76
        kk_t07 = _kk_rules()
        kk_t07["KK-01"]["butir_terkait"] = ["K-05"]
        res_t07 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=kk_t07,
            raw_butir=_perfect_raw_butir(),
            raw_kk={
                "KK-01": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 2,
                    "dikoreksi": True,
                    "nomor_giliran_koreksi": 5,
                    "kutipan": "ada alergi obat",
                }
            },
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t07["skor_penanganan_ddi"], 25.0)
        self.assertEqual(res_t07["skor_konten_tampil"], 76)

    def test_t08_and_t09_single_max_penalty_per_category(self):
        rows = _student_rows()
        # T-09: KK-03 (-25 DDI) dan KK-04 (-25 DDI) bersamaan -> SATU penalti max (25), bukan 50 -> DDI 25, Konten 76
        res_t09 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=_perfect_raw_butir(),
            raw_kk={
                "KK-03": {"terjadi": True, "nomor_giliran_terjadi": 4, "kutipan": "gunakan parasetamol saja"},
                "KK-04": {"terjadi": True, "nomor_giliran_terjadi": 6, "kutipan": "ibuprofen aman kok"},
            },
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t09["total_penalti_ddi"], 25.0)
        self.assertEqual(res_t09["skor_penanganan_ddi"], 25.0)
        self.assertEqual(res_t09["skor_konten_tampil"], 76)

    def test_t10_critical_ambiguous_range(self):
        rows = _student_rows()
        raw = _perfect_raw_butir()
        raw["K-05"]["ambigu"] = True
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_konten_rentang"], [84, 100])
        self.assertTrue(len(res["alasan_tinjau_dosen"]) > 0)

    def test_t11_and_t12_conditional_items(self):
        rows = _student_rows()
        raw = _perfect_raw_butir()
        raw["K-06"]["berlaku"] = False
        raw["K-08"]["berlaku"] = False
        # T-11: semua sisa = 1 -> pembagi 16, Konten 100
        res_t11 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t11["total_bobot_w"], 16.0)
        self.assertEqual(res_t11["skor_konten_tampil"], 100)

        # T-12: K-07 = 0.5 -> Kelengkapan 50 -> (800+600+100)/16 = 93.75 -> 94
        raw["K-07"]["skor"] = 0.5
        res_t12 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(res_t12["skor_kelengkapan"], 50.0)
        self.assertEqual(res_t12["skor_konten_tampil"], 94)

    def test_t13_asr_failure_non_critical_excluded(self):
        all_rows = _student_rows(asr_failed_turn=1)
        valid_rows = [r for r in all_rows if r["status_asr_valid"]]
        raw = _perfect_raw_butir()
        raw["K-01"]["skor"] = 0.0
        raw["K-01"]["kutipan"] = ""
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=valid_rows,
            all_student_rows=all_rows,
            memuat_ddi=True,
        )
        self.assertEqual(res["skor_konten_tampil"], 100)
        self.assertEqual(res["detail_butir_konten"]["ringkasan_pilar"]["prosedur"]["bobot_w"], 6.0)
        self.assertIn("periksa_audio", res["penanda_sesi"])

    def test_t14_t15_t16_dynamic_penalty(self):
        rows = _student_rows()
        kk_payload = {"KK-02": {"terjadi": True, "nomor_giliran_terjadi": 1, "kutipan": "sudah berapa lama"}}

        # T-14: penalti 50 -> Prosedur 50 -> (400+600+500)/19 = 78.95 -> 79
        r14 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(50.0),
            raw_butir=_perfect_raw_butir(),
            raw_kk=kk_payload,
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(r14["skor_konten_tampil"], 79)

        # T-15: penalti 0 -> Prosedur 100 -> Konten 100, penanda KK-02 tetap tampil
        r15 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(0.0),
            raw_butir=_perfect_raw_butir(),
            raw_kk=kk_payload,
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(r15["skor_konten_tampil"], 100)
        self.assertEqual(r15["detail_kesalahan_kritis"]["jumlah_temuan"], 1)

        # T-16: penalti 100 -> Prosedur 0 -> (0+600+500)/19 = 57.89 -> 58
        r16 = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(100.0),
            raw_butir=_perfect_raw_butir(),
            raw_kk=kk_payload,
            valid_student_rows=rows,
            memuat_ddi=True,
        )
        self.assertEqual(r16["skor_konten_tampil"], 58)

    def test_g01_g02_g03_g07_combined_score(self):
        # G-01: Komunikasi 70, Konten 84.2, bobot 20/80 -> 81.36 -> 81
        _, g01 = compute_combined_score(skor_komunikasi_mentah=70.0, skor_konten_mentah=84.2, w_kom=0.2, w_kon=0.8)
        self.assertEqual(g01, 81)

        # G-02: Komunikasi 75, Konten 100, bobot 20/80 -> 95
        _, g02 = compute_combined_score(skor_komunikasi_mentah=75.0, skor_konten_mentah=100.0, w_kom=0.2, w_kon=0.8)
        self.assertEqual(g02, 95)

        # G-03: Komunikasi None (< 3 tool) -> None
        raw_g03, disp_g03 = compute_combined_score(skor_komunikasi_mentah=None, skor_konten_mentah=100.0, w_kom=0.2, w_kon=0.8)
        self.assertIsNone(raw_g03)
        self.assertIsNone(disp_g03)

        # G-07: Bobot 50/50 pada G-01 -> 77.1 -> 77
        _, g07 = compute_combined_score(skor_komunikasi_mentah=70.0, skor_konten_mentah=84.2, w_kom=0.5, w_kon=0.5)
        self.assertEqual(g07, 77)

    # =========================================================================
    # UJI SISTEM PENILAIAN KONTEN KLINIS ADAPTIF (TAHAP 1–5)
    # =========================================================================
    def test_stage1_adaptive_session_eligibility_gate(self):
        # Konfigurasi per skenario (default & custom)
        self.assertEqual(resolve_eligibility_config({}), (5, 80))
        self.assertEqual(
            resolve_eligibility_config({"min_valid_turns": 4, "min_total_words": 60}),
            (4, 60),
        )
        self.assertEqual(
            resolve_eligibility_config({"konfigurasi_evaluasi": {"min_valid_turns": 6, "min_total_words": 100}}),
            (6, 100),
        )

        # 0 giliran -> tidak_dapat_dinilai di semua mode
        for mode in ("praktikum", "mandiri"):
            e0 = evaluate_session_eligibility(valid_student_rows=[], mode=mode)
            self.assertFalse(e0["lanjut_evaluasi"])
            self.assertEqual(e0["status"], "tidak_dapat_dinilai")

        # 3 giliran & 18 kata (< 5 giliran DAN < 80 kata)
        short_rows = [
            {"kode_giliran": "MHS-01", "nomor_giliran_pembicara": 1, "teks": "Selamat pagi Pak, keluhannya apa?"},
            {"kode_giliran": "MHS-02", "nomor_giliran_pembicara": 2, "teks": "Apakah ada alergi obat atau penyakit lain?"},
            {"kode_giliran": "MHS-03", "nomor_giliran_pembicara": 3, "teks": "Minum parasetamol tiga kali sehari."},
        ]
        # Praktikum -> tidak_cukup_data (skor None)
        e_prak = evaluate_session_eligibility(valid_student_rows=short_rows, mode="praktikum")
        self.assertFalse(e_prak["lanjut_evaluasi"])
        self.assertEqual(e_prak["status"], "tidak_cukup_data")

        # Mandiri -> tetap lanjut evaluasi penuh + penanda sesi_terlalu_singkat
        e_mandiri = evaluate_session_eligibility(valid_student_rows=short_rows, mode="mandiri")
        self.assertTrue(e_mandiri["lanjut_evaluasi"])
        self.assertIn(PENANDA_SESI_TERLALU_SINGKAT, e_mandiri["penanda_sesi"])

        # 3 giliran TETAPI >= 80 kata padat & runtut -> lanjut evaluasi penuh di praktikum tanpa penanda
        dense_rows = [
            {
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "teks": (
                    "Selamat pagi Bapak, saya apoteker yang bertugas hari ini dan siap membantu keluhan Bapak. "
                    "Boleh saya tahu sejak kapan nyeri lutut ini dirasakan, apakah ada bengkak atau kemerahan, "
                    "serta apakah Bapak sedang mengonsumsi obat rutin dari dokter atau memiliki riwayat alergi obat tertentu?"
                ),
            },
            {
                "kode_giliran": "MHS-02",
                "nomor_giliran_pembicara": 2,
                "teks": (
                    "Baik terima kasih informasinya Pak. Karena Bapak rutin minum warfarin sebagai obat pengencer darah, "
                    "ibuprofen tidak aman digunakan karena berinteraksi dengan warfarin dan meningkatkan risiko perdarahan lambung. "
                    "Sebagai alternatif yang lebih aman, Bapak dapat menggunakan parasetamol lima ratus miligram."
                ),
            },
            {
                "kode_giliran": "MHS-03",
                "nomor_giliran_pembicara": 3,
                "teks": (
                    "Parasetamol diminum tiga kali sehari satu tablet sesudah makan bila nyeri. "
                    "Mohon waspadai tanda bahaya seperti memar yang tidak biasa, mimisan, atau feses berwarna hitam, "
                    "dan segera periksa ke dokter jika nyeri tidak membaik dalam tiga hari. Simpan obat di tempat sejuk dan kering."
                ),
            },
        ]
        e_dense = evaluate_session_eligibility(valid_student_rows=dense_rows, mode="praktikum")
        self.assertTrue(e_dense["lanjut_evaluasi"])
        self.assertEqual(e_dense["status"], "layak")
        self.assertGreaterEqual(e_dense["total_kata"], 80)
        self.assertEqual(e_dense["penanda_sesi"], [])

    def test_stage2_layered_quote_validation_and_safe_fallback(self):
        rows = [
            {
                "kode_giliran": "MHS-01",
                "nomor_giliran_pembicara": 1,
                "teks": "Selamat pagi Pak, sudah berapa lama nyeri lututnya dirasakan?",
                "waktu_mulai_detik": 10,
                "status_asr_valid": True,
            },
            {
                "kode_giliran": "MHS-02",
                "nomor_giliran_pembicara": 2,
                "teks": "Minum sirup satu sendok makan tiga kali satu sehari sesudah makan ya Pak.",
                "waktu_mulai_detik": 25,
                "status_asr_valid": True,
            },
            {
                "kode_giliran": "MHS-03",
                "nomor_giliran_pembicara": 3,
                "teks": "Gunakan parasetamol lima ratus miligram dan hindari ibuprofen bersama warfarin.",
                "waktu_mulai_detik": 40,
                "status_asr_valid": True,
            },
        ]

        # Lapis 1: exact substring match
        v1 = verify_clinical_quote_layered("sudah berapa lama nyeri lututnya", rows, kode_giliran="MHS-01")
        self.assertTrue(v1["sah"])
        self.assertEqual(v1["lapis"], 1)
        self.assertEqual(v1["status"], "sah_penuh")

        # Lapis 2: normalisasi angka & singkatan medis ("3x1" <-> "tiga kali satu", "sdm" <-> "sendok makan")
        v2a = verify_clinical_quote_layered("1 sdm 3x1 sehari", rows, kode_giliran="MHS-02")
        self.assertTrue(v2a["sah"])
        self.assertEqual(v2a["lapis"], 2)
        self.assertEqual(v2a["status"], "sah_normalisasi")

        v2b = verify_clinical_quote_layered("paracetamol 500mg", rows, kode_giliran="MHS-03")
        self.assertTrue(v2b["sah"])
        self.assertEqual(v2b["lapis"], 2)
        self.assertEqual(v2b["status"], "sah_normalisasi")

        # Lapis 3: fuzzy token overlap >= 75% (min 2 kata cocok) pada giliran ditunjuk (typo ASR)
        v3 = verify_clinical_quote_layered(
            "gunakan parasetamoll 500 mg hindari ibuprofen",
            rows,
            kode_giliran="MHS-03",
        )
        self.assertTrue(v3["sah"])
        self.assertEqual(v3["lapis"], 3)
        self.assertEqual(v3["status"], "sah_fuzzy")

        # Gagal semua lapis: halusinasi total -> ditolak
        v_fail = verify_clinical_quote_layered(
            "cek gula darah setiap pagi",
            rows,
            kode_giliran="MHS-03",
        )
        self.assertFalse(v_fail["sah"])
        self.assertEqual(v_fail["status"], "ditolak")

        # Fallback aman dalam evaluasi penuh:
        # K-02 (bobot 3, kritis) gagal kutipan & K-08 (bobot 1, non-kritis) gagal kutipan
        full_rows = _student_rows()
        raw = _perfect_raw_butir()
        raw["K-02"]["kutipan"] = "halusinasi obat rutin tidak ada"
        raw["K-02"]["kode_giliran"] = "MHS-02"
        raw["K-08"]["kutipan"] = "halusinasi simpan kulkas"
        raw["K-08"]["kode_giliran"] = "MHS-05"
        # Uji Lapis 3 teraudit di log_audit pada K-06
        raw["K-06"]["kutipan"] = "parasetamoll diminum 3x sehari 500mg"
        raw["K-06"]["kode_giliran"] = "MHS-05"

        # Mode praktikum: K-02 (kritis) -> ambigu_kritis (rentang 0..1) + tinjau dosen; K-08 (non-kritis) -> ditolak (0)
        res_prak = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=full_rows,
            memuat_ddi=True,
            mode="praktikum",
        )
        items_prak = {it["kode"]: it for it in res_prak["detail_butir_konten"]["items"]}
        self.assertEqual(items_prak["K-06"]["status"], "terpenuhi")
        self.assertEqual(items_prak["K-06"]["status_validasi_kutipan"], "sah_fuzzy")
        self.assertTrue(any("VALIDASI-KUTIPAN-FUZZY" in log for log in res_prak["log_audit"]))
        self.assertEqual(items_prak["K-02"]["status"], "ambigu_kritis")
        self.assertEqual(items_prak["K-02"]["rentang_skor"], [0.0, 1.0])
        self.assertIsNotNone(res_prak["skor_konten_rentang"])
        self.assertTrue(len(res_prak["alasan_tinjau_dosen"]) > 0)
        self.assertEqual(items_prak["K-08"]["status"], "ditolak")
        self.assertEqual(items_prak["K-08"]["skor"], 0.0)

        # Mode mandiri: K-02 (kritis) -> ditolak (0) + catatan audit, tanpa eskalasi dosen
        res_mandiri = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=full_rows,
            memuat_ddi=True,
            mode="mandiri",
        )
        items_mandiri = {it["kode"]: it for it in res_mandiri["detail_butir_konten"]["items"]}
        self.assertEqual(items_mandiri["K-02"]["status"], "ditolak")
        self.assertEqual(items_mandiri["K-02"]["skor"], 0.0)
        self.assertEqual(res_mandiri["alasan_tinjau_dosen"], [])

    def test_stage3_kk_tiered_impact_gugurkan_and_turunkan_parsial(self):
        rows = _student_rows()
        rules = {
            "KK-PARTIAL": {
                "id": "KK-PARTIAL",
                "judul": "Kesalahan minor komponen dosis pada butir majemuk",
                "kategori": "Kelengkapan",
                "penalti": 10.0,
                "bisa_dikoreksi": True,
                "koreksi_maks_giliran": 2,
                "butir_terkait": ["K-06"],
                "dampak_butir_terkait": "turunkan_parsial",
            },
            "KK-FATAL": {
                "id": "KK-FATAL",
                "judul": "Kesalahan fatal DDI",
                "kategori": "Penanganan DDI",
                "penalti": 25.0,
                "bisa_dikoreksi": True,
                "koreksi_maks_giliran": 1,
                "butir_terkait": ["K-05"],
                "dampak_butir_terkait": "gugurkan",
            },
        }
        res = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=rules,
            raw_butir=_perfect_raw_butir(),
            raw_kk={
                "KK-PARTIAL": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 5,
                    "dikoreksi": False,
                    "kutipan": "diminum 3 kali sehari 500 mg",
                },
                "KK-FATAL": {
                    "terjadi": True,
                    "nomor_giliran_terjadi": 2,
                    "dikoreksi": True,
                    "nomor_giliran_koreksi": 4,  # jarak=2 > koreksi_maks_giliran=1 -> terlambat!
                    "kutipan": "ada alergi obat",
                },
            },
            valid_student_rows=rows,
            memuat_ddi=True,
            mode="praktikum",
        )
        items = {it["kode"]: it for it in res["detail_butir_konten"]["items"]}
        # K-06 dibatasi maksimal 0.5 (turunkan_parsial) -> Kelengkapan dasar = (0.5*2 + 1*2 + 1*1)/5 * 100 = 80; -10 = 70
        self.assertEqual(items["K-06"]["skor"], 0.5)
        self.assertEqual(items["K-06"]["status"], "parsial")
        self.assertEqual(res["skor_kelengkapan"], 70.0)
        # K-05 digugurkan jadi 0.0 (karena jarak=2 > maks=1) -> DDI dasar = 50; -25 = 25
        self.assertEqual(items["K-05"]["skor"], 0.0)
        self.assertEqual(res["skor_penanganan_ddi"], 25.0)

    def test_stage4_localized_asr_tolerance_threshold(self):
        # 8 giliran total, hanya 1 giliran gagal ASR (1/8 = 12.5% <= 15% dan < 2 giliran)
        base_rows = _student_rows()
        extra_rows = [
            {
                "kode_giliran": "MHS-07",
                "nomor_giliran_pembicara": 7,
                "pembicara": "mahasiswa",
                "teks": "Apakah ada yang ingin ditanyakan lagi Pak?",
                "waktu_mulai_detik": 70,
                "status_asr_valid": True,
            },
            {
                "kode_giliran": "MHS-08",
                "nomor_giliran_pembicara": 8,
                "pembicara": "mahasiswa",
                "teks": "Baik terima kasih, semoga lekas membaik.",
                "waktu_mulai_detik": 80,
                "status_asr_valid": False,  # Hanya 1 gagal dari 8 (12.5%)
            },
        ]
        all_8 = base_rows + extra_rows
        valid_7 = [r for r in all_8 if r["status_asr_valid"]]

        raw = _perfect_raw_butir()
        raw["K-01"]["skor"] = 0.0
        raw["K-01"]["kutipan"] = ""

        res_local = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw,
            raw_kk={},
            valid_student_rows=valid_7,
            all_student_rows=all_8,
            memuat_ddi=True,
            mode="praktikum",
        )
        items_local = {it["kode"]: it for it in res_local["detail_butir_konten"]["items"]}
        # Toleransi ASR TIDAK aktif -> periksa_audio hanya di metadata, K-01 tetap 0 (terlewat), pembagi prosedur tetap 8.0
        self.assertIn("periksa_audio", res_local["penanda_sesi"])
        self.assertFalse(res_local["info_asr"]["toleransi_asr_aktif"])
        self.assertEqual(items_local["K-01"]["status"], "terlewat")
        self.assertEqual(items_local["K-01"]["skor"], 0.0)
        self.assertEqual(res_local["detail_butir_konten"]["ringkasan_pilar"]["prosedur"]["bobot_w"], 8.0)

        # Jika 2 giliran gagal ASR (meski dari 15 giliran = 13.3% <= 15%), toleransi ASR AKTIF (>= 2)
        all_15 = list(base_rows)
        for idx in range(7, 16):
            all_15.append({
                "kode_giliran": f"MHS-{idx:02d}",
                "nomor_giliran_pembicara": idx,
                "pembicara": "mahasiswa",
                "teks": f"Penjelasan lanjutan giliran {idx}.",
                "waktu_mulai_detik": idx * 10,
                "status_asr_valid": idx not in (14, 15),
            })
        valid_13 = [r for r in all_15 if r["status_asr_valid"]]
        raw_crit_missing = _perfect_raw_butir()
        raw_crit_missing["K-01"]["skor"] = 0.0
        raw_crit_missing["K-01"]["kutipan"] = ""
        raw_crit_missing["K-03"]["skor"] = 0.0
        raw_crit_missing["K-03"]["kutipan"] = ""

        res_active = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw_crit_missing,
            raw_kk={},
            valid_student_rows=valid_13,
            all_student_rows=all_15,
            memuat_ddi=True,
            mode="praktikum",
        )
        items_active = {it["kode"]: it for it in res_active["detail_butir_konten"]["items"]}
        self.assertTrue(res_active["info_asr"]["toleransi_asr_aktif"])
        self.assertEqual(items_active["K-01"]["status"], "tidak_dapat_dinilai")  # non-kritis dikeluarkan
        self.assertEqual(items_active["K-03"]["status"], "rentang_asr")  # kritis -> rentang 0..1
        self.assertEqual(items_active["K-03"]["rentang_skor"], [0.0, 1.0])
        self.assertTrue(len(res_active["alasan_tinjau_dosen"]) > 0)

    def test_stage5_mode_mandiri_vs_praktikum_escalation(self):
        rows = _student_rows()
        # 1) KK & proporsi ambigu > 25% di mandiri -> peringatan belajar, bukan eskalasi dosen
        raw_amb = _perfect_raw_butir()
        raw_amb["K-01"]["ambigu"] = True
        raw_amb["K-06"]["ambigu"] = True
        raw_amb["K-07"]["ambigu"] = True  # 3/8 = 37.5% > 25%

        res_mandiri = evaluate_clinical_and_critical_errors(
            butir_aktif=WARFARIN_BUTIR,
            kesalahan_kritis_rules=_kk_rules(),
            raw_butir=raw_amb,
            raw_kk={"KK-02": {"terjadi": True, "nomor_giliran_terjadi": 1, "kutipan": "sudah berapa lama"}},
            valid_student_rows=rows,
            memuat_ddi=True,
            mode="mandiri",
        )
        self.assertEqual(res_mandiri["alasan_tinjau_dosen"], [])
        self.assertGreaterEqual(len(res_mandiri["peringatan_belajar"]), 2)

        # 2) Nilai 60 tanpa KK/selisih ekstrem tidak memicu tinjauan dosen; selisih >= 45 aktif di praktikum, non-aktif di mandiri
        esc_prak_mid = evaluate_escalation_and_status(
            mode="praktikum",
            skor_komunikasi_mentah=60.0,
            skor_komunikasi_tampil=60,
            skor_konten_mentah=60.0,
            skor_konten_tampil=60,
            nilai_gabungan_mentah=60.0,
            nilai_gabungan_tampil=60,
        )
        self.assertEqual(esc_prak_mid["status_rapor"], "otomatis")

        esc_mandiri_border = evaluate_escalation_and_status(
            mode="mandiri",
            skor_komunikasi_mentah=20.0,
            skor_komunikasi_tampil=20,
            skor_konten_mentah=70.0,
            skor_konten_tampil=70,
            nilai_gabungan_mentah=60.0,
            nilai_gabungan_tampil=60,
            peringatan_belajar=res_mandiri["peringatan_belajar"],
        )
        self.assertEqual(esc_mandiri_border["status_rapor"], "otomatis")
        self.assertEqual(esc_mandiri_border["alasan_tinjau_dosen"], [])
        self.assertGreaterEqual(len(esc_mandiri_border["peringatan_belajar"]), 2)

        esc_prak_diff = evaluate_escalation_and_status(
            mode="praktikum",
            skor_komunikasi_mentah=30.0,
            skor_komunikasi_tampil=30,
            skor_konten_mentah=80.0,
            skor_konten_tampil=80,
            nilai_gabungan_mentah=70.0,
            nilai_gabungan_tampil=70,
        )
        self.assertEqual(esc_prak_diff["status_rapor"], "perlu_ditinjau_dosen")


if __name__ == "__main__":
    unittest.main()
