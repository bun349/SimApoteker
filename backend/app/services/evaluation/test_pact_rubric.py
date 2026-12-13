"""Uji Kasus Terkontrol Rubrik PaCT Hybrid Adaptif 4-Lapis (P-01 s.d. P-44 & G-01 s.d. G-03)."""

from __future__ import annotations

import unittest

from app.services.evaluation.pact_rubric import (
    DEFAULT_MEDICAL_GLOSSARY,
    count_question_clauses,
    evaluate_pact_deterministic,
    get_adaptive_criteria_guide,
    is_backchannel_turn,
    is_valid_teach_back,
    is_verbatim_repeat,
    normalize_case_category,
    pact_level_info,
    prepare_valid_student_rows,
    scan_jargon_occurrences,
    verify_quote_fuzzy,
)
from app.services.evaluation.scoring_engine import (
    _build_clinical_and_pact_prompt,
    _extract_kunci_konten,
    _resolve_acute_rx_conditionals,
    _resolve_chronic_rx_conditionals,
)
from app.services.simulation.context_builder import build_patient_persona_context


def _rows(texts: list[str]) -> list[dict]:
    return [
        {
            "kode_giliran": f"MHS-{i:02d}",
            "nomor_giliran_pembicara": i,
            "pembicara": "mahasiswa",
            "teks": t,
            "waktu_mulai_detik": i * 15,
            "status_asr_valid": True,
        }
        for i, t in enumerate(texts, start=1)
    ]


class TestPactRubricCases(unittest.TestCase):
    def test_lapis1_preprocessing_and_glossary(self):
        # 22 istilah medis umum sesuai kamus default baru
        self.assertEqual(len(DEFAULT_MEDICAL_GLOSSARY), 22)
        glossary_terms = {g["istilah"] for g in DEFAULT_MEDICAL_GLOSSARY}
        self.assertIn("kontraindikasi", glossary_terms)
        self.assertIn("hepatotoksik", glossary_terms)
        self.assertIn("tapering off", glossary_terms)
        self.assertIn("prognosis", glossary_terms)
        self.assertNotIn("hipertensi", glossary_terms)

        # Backchannel murni disaring & giliran valid diberi kode MHS-xx
        self.assertTrue(is_backchannel_turn("hmm"))
        self.assertTrue(is_backchannel_turn("Iya, oke."))
        self.assertFalse(is_backchannel_turn("Selamat pagi, Pak."))

        raw_turns = [
            {"pembicara": "mahasiswa", "teks": "Selamat pagi, Bu."},
            {"pembicara": "mahasiswa", "teks": "Hmm"},
            {"pembicara": "mahasiswa", "teks": "Iya"},
            {"pembicara": "mahasiswa", "teks": "Obat ini punya risiko hepatotoksik."},
        ]
        prepared = prepare_valid_student_rows(raw_turns)
        self.assertEqual(len(prepared), 2)
        self.assertEqual(prepared[0]["kode_giliran"], "MHS-01")
        self.assertEqual(prepared[1]["kode_giliran"], "MHS-02")

        # Pemindaian awal jargon (Lapis 1) sebelum panggil Gemini
        jargon = scan_jargon_occurrences(prepared, [])
        self.assertEqual(len(jargon), 1)
        self.assertEqual(jargon[0]["istilah"], "hepatotoksik")
        self.assertEqual(jargon[0]["kode_giliran"], "MHS-02")

    def test_lapis3_verify_quote_fuzzy(self):
        rows = _rows([
            "Selamat pagi Bu, ada yang bisa saya bantu hari ini?",
            "Obat ini diminum sesudah makan supaya lambung tidak perih.",
            "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?",
            "Kalau ada keluhan lain silakan sampaikan ya Bu.",
            "Terima kasih banyak, semoga lekas sembuh.",
        ])

        # Exact match
        ok, kg, _, _ = verify_quote_fuzzy("Selamat pagi Bu, ada yang bisa saya bantu?", rows[:2], claimed_turn_code="MHS-01")
        self.assertTrue(ok)
        self.assertEqual(kg, "MHS-01")

        # Typo minor & beda tanda baca tetap SAH (>= 75% token atau SequenceMatcher >= 0.80)
        ok_typo, kg_typo, _, _ = verify_quote_fuzzy(
            "Selmat pagi Bu ada yang bisaa saya bantu",
            rows[:2],
            claimed_turn_code="MHS-01",
        )
        self.assertTrue(ok_typo)
        self.assertEqual(kg_typo, "MHS-01")

        # Kode giliran di luar jendela yang diizinkan -> DITOLAK meski teks ada di tempat lain
        ok_out_window, _, _, _ = verify_quote_fuzzy(
            "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?",
            rows[:2],
            claimed_turn_code="MHS-03",
        )
        self.assertFalse(ok_out_window)

        # Halusinasi (tidak ada di giliran yang diklaim) -> DITOLAK
        ok_hallu, _, _, _ = verify_quote_fuzzy(
            "Bapak wajib berolahraga rutin setiap pagi hari",
            rows,
            claimed_turn_code="MHS-02",
        )
        self.assertFalse(ok_hallu)

        # Backchannel murni -> DITOLAK
        ok_bc, _, _, _ = verify_quote_fuzzy("iya oke", rows)
        self.assertFalse(ok_bc)

    def test_p01_to_p07_tool_a_dynamic_window(self):
        # P-01: Jendela pembukaan dinamis min(4, idx_edukasi_pertama) -> semua 4 kriteria terpenuhi -> 100
        rows = _rows([
            "Selamat pagi, Pak. Keluhan nyeri lutut Bapak sudah mengganggu ya.",
            "Hari ini kita bahas rekomendasi obat yang aman untuk nyeri lutut Bapak.",
            "Apakah ada hal lain yang ingin Bapak bahas juga hari ini?",
            "Baik, apakah Bapak punya riwayat alergi obat?",
            "Obat ini diminum sesudah makan supaya lambung tidak perih.",
        ])
        res = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_a": {
                    "A-1": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "Selamat pagi, Pak"},
                    "A-2": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "Keluhan nyeri lutut Bapak sudah mengganggu"},
                    "A-3": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "bahas rekomendasi obat yang aman"},
                    "A-4": {"terpenuhi": True, "kode_giliran": "MHS-03", "kutipan": "Apakah ada hal lain yang ingin Bapak bahas"},
                    "kontraproduktif": {"terjadi": False},
                },
                "tool_d": {
                    "ada_rekomendasi_obat": True,
                    "kode_giliran_rekomendasi_pertama": "MHS-05",
                },
            },
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
            case_category="swamedikasi",
        )
        self.assertEqual(res["skor_tool_a"], 100.0)
        self.assertEqual(res["detail_pact"]["jendela_pembukaan_tool_a"], ["MHS-01", "MHS-02", "MHS-03", "MHS-04"])
        self.assertEqual(res["detail_pact"]["tools"]["A"]["label_level"], "Proficient")

        # Jendela dinamis menyempit jika edukasi dimulai di MHS-03 (indeks 2 -> batas min(4, 2) = 2: MHS-01..MHS-02)
        rows_early_edu = _rows([
            "Obat apa yang Bapak minum?",
            "Sudah berapa lama nyerinya?",
            "Minum parasetamol tiga kali sehari sesudah makan.",
            "Selamat pagi, Pak. Maaf baru menyapa.",
            "Apakah ada pertanyaan lagi?",
        ])
        res_early_edu = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_a": {
                    "A-1": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "Selamat pagi, Pak"},
                    "A-2": {"terpenuhi": False},
                    "A-3": {"terpenuhi": False},
                    "A-4": {"terpenuhi": False},
                    "kontraproduktif": {"terjadi": False},
                },
                "tool_d": {
                    "ada_rekomendasi_obat": True,
                    "kode_giliran_rekomendasi_pertama": "MHS-03",
                },
            },
            valid_student_rows=rows_early_edu,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_early_edu["detail_pact"]["jendela_pembukaan_tool_a"], ["MHS-01", "MHS-02"])
        self.assertEqual(res_early_edu["skor_tool_a"], 0.0)
        a1_item = next(k for k in res_early_edu["detail_pact"]["kriteria"] if k["kode"] == "A-1")
        self.assertEqual(a1_item["status"], "ditolak")

        # P-05: Salam baru diucapkan di giliran ke-5 (di luar batas maks 4) -> DITOLAK -> 0
        rows_late = _rows([
            "Obat apa yang Bapak minum?",
            "Sudah berapa lama nyerinya?",
            "Apakah Bapak punya alergi?",
            "Apakah ada keluhan lain?",
            "Selamat pagi, Pak. Maaf baru menyapa.",
        ])
        res_late = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_a": {
                    "A-1": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Selamat pagi, Pak"},
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_late,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_late["skor_tool_a"], 0.0)

        # P-07: Kontraproduktif di giliran 1 -> min 0 (tidak negatif) dan dicatat di log_audit
        rows_cp = _rows([
            "Minum ibuprofen saja, Pak, tiga kali sehari.",
            "Sudah jelas ya.",
            "Tidak usah tanya-tanya.",
            "Ambil di kasir.",
            "Selesai ya.",
        ])
        res_cp = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_a": {
                    "A-1": {"terpenuhi": False},
                    "kontraproduktif": {"terjadi": True, "kode_giliran": "MHS-01", "kutipan": "Minum ibuprofen saja, Pak"},
                },
                "tool_d": {"ada_rekomendasi_obat": True, "kode_giliran_rekomendasi_pertama": "MHS-01"},
            },
            valid_student_rows=rows_cp,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_cp["skor_tool_a"], 0.0)
        self.assertTrue(any("penalti -25" in line for line in res_cp["log_audit"]))

    def test_p08_to_p16_tool_b(self):
        patient_q = "Saya juga minum obat pengencer darah dari dokter."
        self.assertTrue(is_verbatim_repeat("Minum obat pengencer darah dari dokter.", patient_q))
        self.assertFalse(is_verbatim_repeat("Oh, Bapak minum pengencer darah dari dokter ya.", patient_q))

        rows = _rows([
            "Selamat pagi, Pak.",
            "Minum obat pengencer darah dari dokter.",
            "Baik, lanjut ya.",
            "Ada alergi?",
            "Minum sesudah makan.",
        ])
        pemicu = {
            "items": [
                {
                    "kode": "IK-01",
                    "kategori": "informasi_kunci",
                    "sudah_dimunculkan": True,
                    "kutipan_pasien": patient_q,
                    "kode_giliran_mahasiswa": ["MHS-02", "MHS-03", "MHS-04"],
                }
            ]
        }
        res_p12 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_b": [
                    {
                        "kode_pemicu": "IK-01",
                        "B-1": {"terpenuhi": False},
                        "B-2": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Minum obat pengencer darah dari dokter"},
                        "B-3": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Minum obat pengencer darah dari dokter"},
                        "B-4": {"terpenuhi": False},
                        "kontraproduktif": {"terjadi": False},
                    }
                ]
            },
            valid_student_rows=rows,
            detail_pemicu=pemicu,
            kamus_entries=[],
        )
        self.assertEqual(res_p12["skor_tool_b"], 25.0)
        self.assertTrue(res_p12["detail_pact"]["kejadian_tool_b"][0]["pengulangan_harfiah"])

        # P-14: Menghakimi -> B-2 sah (25), B-3 gugur otomatis, kontraproduktif (-25) -> 0
        rows_p14 = _rows([
            "Selamat pagi, Pak.",
            "Oh, Bapak minum pengencer darah ya. Kenapa baru bilang sekarang?",
            "Lanjut ya.",
            "Ada alergi?",
            "Minum sesudah makan.",
        ])
        res_p14 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_b": [
                    {
                        "kode_pemicu": "IK-01",
                        "B-1": {"terpenuhi": False},
                        "B-2": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Oh, Bapak minum pengencer darah ya"},
                        "B-3": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Oh, Bapak minum pengencer darah ya"},
                        "B-4": {"terpenuhi": False},
                        "kontraproduktif": {"terjadi": True, "kode_giliran": "MHS-02", "kutipan": "Kenapa baru bilang sekarang"},
                    }
                ]
            },
            valid_student_rows=rows_p14,
            detail_pemicu=pemicu,
            kamus_entries=[],
        )
        self.assertEqual(res_p14["skor_tool_b"], 0.0)
        self.assertFalse(res_p14["detail_pact"]["kejadian_tool_b"][0]["kriteria"]["B-3"])

        # P-16: Tidak ada informasi kunci muncul -> None
        res_p16 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={},
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertIsNone(res_p16["skor_tool_b"])

    def test_p17_to_p25_tool_c(self):
        rows = _rows([
            "Selamat pagi, Pak.",
            "Tidak usah takut, Pak, itu wajar.",
            "Baik selanjutnya.",
            "Apakah ada alergi?",
            "Minum sesudah makan.",
        ])
        pemicu = {
            "items": [
                {
                    "kode": "CUE-01",
                    "kategori": "cue",
                    "mode": "jelas",
                    "sudah_dimunculkan": True,
                    "kutipan_pasien": "Saya takut lambung saya rusak kalau minum obat terus.",
                    "kode_giliran_mahasiswa": ["MHS-02", "MHS-03", "MHS-04"],
                }
            ]
        }
        res_p22 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_c": [
                    {
                        "kode_pemicu": "CUE-01",
                        "C-1": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Tidak usah takut, Pak"},
                        "C-2": {"terpenuhi": False},
                        "C-3": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Pak, itu wajar"},
                        "C-4": {"terpenuhi": False},
                        "kontraproduktif": {"terjadi": True, "kode_giliran": "MHS-02", "kutipan": "Tidak usah takut, Pak"},
                    }
                ]
            },
            valid_student_rows=rows,
            detail_pemicu=pemicu,
            kamus_entries=[],
        )
        self.assertEqual(res_p22["skor_tool_c"], 25.0)

        res_p25 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={},
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertIsNone(res_p25["skor_tool_c"])

    def test_p26_to_p32_tool_d_denylist_teachback(self):
        # Denylist D-3: tolak pertanyaan tertutup, loloskan gaya santai/terbuka
        self.assertFalse(is_valid_teach_back("Paham ya, Pak?"))
        self.assertFalse(is_valid_teach_back("Sudah jelas ya Bu?"))
        self.assertFalse(is_valid_teach_back("Apakah Ibu sudah mengerti?"))
        self.assertTrue(is_valid_teach_back("Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?"))
        self.assertTrue(is_valid_teach_back("Coba Bapak ulangi cara minumnya."))
        self.assertTrue(is_valid_teach_back("Nanti di rumah bisa dicontohkan cara pakainya ke saya, Bu?"))

        rows = _rows([
            "Selamat pagi, Pak.",
            "Ada keluhan apa?",
            "Ada alergi obat?",
            "Obat ini diminum sesudah makan supaya lambung tidak perih. Paham ya, Pak?",
            "Terima kasih, Pak.",
        ])
        res_p29 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_d": {
                    "ada_rekomendasi_obat": True,
                    "kode_giliran_rekomendasi_pertama": "MHS-04",
                    "D-1": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "supaya lambung tidak perih"},
                    "D-2": {"terpenuhi": False},
                    "D-3": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "Paham ya, Pak?"},
                    "D-4": {"terpenuhi": False},
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
            case_category="resep_akut",
        )
        self.assertEqual(res_p29["skor_tool_d"], 25.0)
        d3_item = next(k for k in res_p29["detail_pact"]["kriteria"] if k["kode"] == "D-3")
        self.assertEqual(d3_item["status"], "ditolak")

        # Gaya santai teach-back LOLOS guardrail denylist -> 100
        rows_casual = _rows([
            "Selamat pagi, Bu.",
            "Apakah ada keluhan selama minum metformin?",
            "Baik, obat ini membantu menjaga gula darah tetap stabil.",
            "Kalau sering lupa minum malam, bagaimana jika kita pasang pengingat setelah makan malam?",
            "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja? Ada yang ingin ditanyakan? Jangan lupa kontrol rutin bulan depan ya.",
        ])
        res_d_full = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_d": {
                    "ada_rekomendasi_obat": True,
                    "kode_giliran_rekomendasi_pertama": "MHS-03",
                    "D-1": {"terpenuhi": True, "kode_giliran": "MHS-03", "kutipan": "membantu menjaga gula darah tetap stabil"},
                    "D-2": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "pasang pengingat setelah makan malam"},
                    "D-3": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?"},
                    "D-4": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Ada yang ingin ditanyakan? Jangan lupa kontrol rutin bulan depan"},
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_casual,
            detail_pemicu={"items": []},
            kamus_entries=[],
            case_category="resep_kronis",
        )
        self.assertEqual(res_d_full["skor_tool_d"], 100.0)
        self.assertEqual(res_d_full["detail_pact"]["case_category"], "kronis")

        # P-32: Tidak pernah memberi rekomendasi obat -> None
        res_p32 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={"tool_d": {"ada_rekomendasi_obat": False}},
            valid_student_rows=rows,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertIsNone(res_p32["skor_tool_d"])

    def test_p33_to_p43_tool_e_hybrid(self):
        # E-3 Hybrid: Gemini melaporkan pertanyaan_bertumpuk dengan >=2 topik_berbeda & kutipan sah -> 1/4 = 25% > 10% -> E-3 gagal (75)
        rows_e3 = _rows([
            "Sejak kapan nyerinya dan sudah minum obat apa saja, Bu?",
            "Apakah ada alergi obat?",
            "Baik, sekarang kita bahas cara minumnya. Kapan biasanya nyeri muncul?",
            "Selanjutnya soal efek samping. Bagaimana pola makan Ibu?",
            "Obat ini aman dan tidak memiliki kontraindikasi, artinya tidak ada pantangan khusus.",
        ])
        res_e3_fail = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [
                        {
                            "kode_giliran": "MHS-01",
                            "topik_berbeda": ["sejak kapan nyeri", "sudah minum obat apa"],
                            "kutipan": "Sejak kapan nyerinya dan sudah minum obat apa saja, Bu?",
                        }
                    ],
                    "penjelasan_jargon": [],
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_e3,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e3_fail["skor_tool_e"], 75.0)
        self.assertEqual(len(res_e3_fail["detail_pact"]["pertanyaan_bertumpuk"]), 1)

        # E-3 Guardrail: jika topik_berbeda < 2 atau kutipan halusinasi -> diabaikan sehingga E-3 tetap LULUS (100)
        res_e3_guard = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [
                        {
                            "kode_giliran": "MHS-01",
                            "topik_berbeda": ["hanya satu topik"],
                            "kutipan": "Sejak kapan nyerinya dan sudah minum obat apa saja, Bu?",
                        },
                        {
                            "kode_giliran": "MHS-02",
                            "topik_berbeda": ["topik A", "topik B"],
                            "kutipan": "Kutipan halusinasi yang tidak pernah diucapkan mahasiswa",
                        },
                    ],
                    "penjelasan_jargon": [],
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_e3,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e3_guard["skor_tool_e"], 100.0)
        self.assertEqual(len(res_e3_guard["detail_pact"]["pertanyaan_bertumpuk"]), 0)

        # E-4 Hybrid: Istilah medis `hepatotoksik` tanpa padanan kamus persis, tetapi Gemini melaporkan
        # `dijelaskan_kontekstual: true` dengan kutipan sah di sekitar giliran -> LOLOS (100)
        rows_e4_ctx = _rows([
            "Apakah Ibu punya alergi obat?",
            "Baik, sekarang kita bahas efek samping obat ini.",
            "Obat ini punya risiko hepatotoksik jika diminum berlebihan.",
            "Maksudnya bisa bikin kerja organ cerna lemak bagian kanan atas jadi makin berat.",
            "Selanjutnya soal aturan minum. Risiko hepatotoksik tadi bisa dicegah sesuai dosis.",
        ])
        res_e4_ctx = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [],
                    "penjelasan_jargon": [
                        {
                            "istilah": "hepatotoksik",
                            "dijelaskan_kontekstual": True,
                            "kode_giliran": "MHS-04",
                            "kutipan": "bisa bikin kerja organ cerna lemak bagian kanan atas jadi makin berat",
                        }
                    ],
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_e4_ctx,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e4_ctx["skor_tool_e"], 100.0)
        self.assertEqual(len(res_e4_ctx["detail_pact"]["pelanggaran_jargon"]), 0)
        # Kemunculan ke-2 di MHS-05 otomatis dianggap sudah dijelaskan di giliran sebelumnya
        self.assertEqual(len(res_e4_ctx["detail_pact"]["jargon_terdeteksi"]), 2)
        self.assertEqual(res_e4_ctx["detail_pact"]["jargon_terdeteksi"][1]["sumber"], "giliran_sebelumnya")

        # E-4 Guardrail: Jika Gemini mengklaim dijelaskan_kontekstual=True dengan kutipan halusinasi -> DITOLAK -> E-4 gagal (75)
        res_e4_reject = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [],
                    "penjelasan_jargon": [
                        {
                            "istilah": "hepatotoksik",
                            "dijelaskan_kontekstual": True,
                            "kode_giliran": "MHS-03",
                            "kutipan": "kutipan penjelasan palsu yang tidak pernah diucapkan",
                        }
                    ],
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_e4_ctx,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e4_reject["skor_tool_e"], 75.0)
        self.assertEqual(len(res_e4_reject["detail_pact"]["pelanggaran_jargon"]), 2)
        self.assertTrue(any("penjelasan kontekstual" in line and "DITOLAK" in line for line in res_e4_reject["log_audit"]))

        # P-43: Kontraproduktif Tool E (-25) -> 75
        rows_p43 = _rows([
            "Apakah Bapak punya alergi obat?",
            "Baik, sekarang kita bahas cara minumnya.",
            "Obat topikal ini untuk obat luar ya Pak.",
            "Selanjutnya soal efek samping. Kan tadi sudah dijelaskan, Bapak kurang menyimak.",
            "Terima kasih.",
        ])
        res_p43 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [],
                    "penjelasan_jargon": [],
                    "kontraproduktif": {
                        "terjadi": True,
                        "kode_giliran": "MHS-04",
                        "kutipan": "Kan tadi sudah dijelaskan, Bapak kurang menyimak",
                    },
                }
            },
            valid_student_rows=rows_p43,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_p43["skor_tool_e"], 75.0)

    def test_p44_short_session_and_g03_under_3_tools(self):
        # P-44: Sesi < 5 giliran -> Tool A & E dihitung, B/C/D None, total None (otomatis walau short_session=False)
        rows_short = _rows([
            "Selamat pagi, Pak. Saya apoteker di sini.",
            "Apakah Bapak ada alergi obat?",
            "Baik, sekarang kita bahas obatnya.",
            "Selanjutnya aturan pakai.",
        ])
        res_short = evaluate_pact_deterministic(
            ai_pact_klasifikasi=None,
            valid_student_rows=rows_short,
            detail_pemicu={"items": []},
            kamus_entries=[],
            short_session=False,
        )
        self.assertEqual(res_short["skor_tool_a"], 25.0)
        self.assertIsNone(res_short["skor_tool_b"])
        self.assertIsNone(res_short["skor_tool_c"])
        self.assertIsNone(res_short["skor_tool_d"])
        self.assertEqual(res_short["skor_tool_e"], 100.0)
        self.assertIsNone(res_short["skor_komunikasi_mentah"])

        # G-03: >= 5 giliran tapi hanya 2 Tool (A & E) dapat dinilai -> total None
        rows_5 = _rows(["Selamat pagi, Pak."] * 5)
        res_g03 = evaluate_pact_deterministic(
            ai_pact_klasifikasi={"tool_d": {"ada_rekomendasi_obat": False}},
            valid_student_rows=rows_5,
            detail_pemicu={"items": []},
            kamus_entries=[],
            short_session=False,
        )
        self.assertEqual(res_g03["jumlah_tool_dinilai"], 2)
        self.assertIsNone(res_g03["skor_komunikasi_mentah"])

    def test_adaptive_case_category_matrix_and_prompt_contract(self):
        self.assertEqual(normalize_case_category("swamedikasi"), "swamedikasi")
        self.assertEqual(normalize_case_category("resep_akut"), "akut")
        self.assertEqual(normalize_case_category("Resep Akut"), "akut")
        self.assertEqual(normalize_case_category("resep_kronis"), "kronis")
        self.assertEqual(normalize_case_category("Resep Kronis"), "kronis")

        jargon_sample = [
            {"istilah": "hepatotoksik", "kode_giliran": "MHS-07", "kutipan": "obat ini berisiko hepatotoksik"}
        ]
        for raw, expected_cat, expected_a2_sub, expected_d2_sub in [
            ("swamedikasi", "swamedikasi", "keluhan", "preferensi"),
            ("resep_akut", "akut", "resep baru", "kesanggupan"),
            ("resep_kronis", "kronis", "terapi rutin", "hambatan kepatuhan"),
        ]:
            cat, guide = get_adaptive_criteria_guide(raw)
            self.assertEqual(cat, expected_cat)
            self.assertIn(expected_a2_sub, guide["A-2"]["deskripsi"].lower())
            self.assertIn(expected_d2_sub, guide["D-2"]["deskripsi"].lower())

            prompt = _build_clinical_and_pact_prompt(
                scenario={"judul": f"Kasus {raw}", "jenis": raw},
                butir_aktif={},
                kesalahan_kritis={},
                transcript_text="[MHS-01] Selamat pagi.",
                jargon_terdeteksi=jargon_sample,
            )
            self.assertIn(f"KATEGORI `{expected_cat.upper()}`", prompt)
            self.assertIn("hepatotoksik", prompt)
            self.assertIn("pertanyaan_bertumpuk", prompt)
            self.assertIn("penjelasan_jargon", prompt)

    def test_level_thresholds(self):
        self.assertEqual(pact_level_info(100), (5, "Proficient"))
        self.assertEqual(pact_level_info(87.5), (5, "Proficient"))
        self.assertEqual(pact_level_info(75), (4, "Capable"))
        self.assertEqual(pact_level_info(50), (3, "Adequate"))
        self.assertEqual(pact_level_info(25), (2, "Needs Improvement"))
        self.assertEqual(pact_level_info(0), (1, "Unsatisfactory"))
        self.assertEqual(pact_level_info(None), (0, "Tidak dapat dinilai"))

    def test_count_question_clauses_fallback(self):
        self.assertGreaterEqual(
            count_question_clauses("Sudah berapa lama nyerinya, obat apa yang Bapak minum, dan apakah ada alergi?"),
            2,
        )

    def test_edge_cases_tool_a_e3_and_fuzzy(self):
        # Edge Case 1: Resep Akut — MHS-01 hanya sapaan & pengakuan resep ("Selamat pagi Bu, ini resep amoksisilinnya ya...")
        # Meskipun AI keliru menandai MHS-01 sebagai kode_giliran_rekomendasi_pertama, guardrail harus menjaga A-3/A-4 di MHS-02 tetap sah!
        rows_akut = _rows([
            "Selamat pagi Bu, ini resep amoksisilinnya ya, saya cek dulu.",
            "Hari ini kita akan bahas aturan pakai resep baru Ibu. Apakah ada hal lain yang ingin dibahas?",
            "Sebelumnya dokter sudah menjelaskan apa saja soal obat ini?",
            "Baik Bu, amoksisilin ini diminum 3 kali sehari sesudah makan sampai habis untuk mengatasi infeksi.",
            "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja? Ada pertanyaan? Kontrol jika 3 hari belum membaik ya.",
        ])
        res_akut = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_a": {
                    "A-1": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "Selamat pagi Bu"},
                    "A-2": {"terpenuhi": True, "kode_giliran": "MHS-01", "kutipan": "ini resep amoksisilinnya ya"},
                    "A-3": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "bahas aturan pakai resep baru Ibu"},
                    "A-4": {"terpenuhi": True, "kode_giliran": "MHS-02", "kutipan": "Apakah ada hal lain yang ingin dibahas"},
                    "kontraproduktif": {"terjadi": False},
                },
                "tool_d": {
                    "ada_rekomendasi_obat": True,
                    "kode_giliran_rekomendasi_pertama": "MHS-01",  # salah tandai oleh AI!
                    "D-1": {"terpenuhi": True, "kode_giliran": "MHS-04", "kutipan": "untuk mengatasi infeksi"},
                    "D-2": {"terpenuhi": False},
                    "D-3": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?"},
                    "D-4": {"terpenuhi": True, "kode_giliran": "MHS-05", "kutipan": "Ada pertanyaan? Kontrol jika 3 hari belum membaik"},
                    "kontraproduktif": {"terjadi": False},
                },
            },
            valid_student_rows=rows_akut,
            detail_pemicu={"items": []},
            kamus_entries=[],
            case_category="resep_akut",
        )
        self.assertEqual(res_akut["skor_tool_a"], 100.0)
        self.assertEqual(res_akut["detail_pact"]["jendela_pembukaan_tool_a"], ["MHS-01", "MHS-02", "MHS-03"])
        self.assertEqual(res_akut["skor_tool_d"], 75.0)
        self.assertTrue(any("sapaan/pengakuan resep" in line for line in res_akut["log_audit"]))

        # Edge Case 2: E-3 — Saat Gemini normal & mengembalikan `pertanyaan_bertumpuk: []` (0 pelanggaran),
        # JANGAN fallback ke regex meskipun ada kalimat tanya dengan koma yang bisa tertangkap regex.
        rows_e3_clean = _rows([
            "Apakah Bapak ada alergi obat, atau ada riwayat tidak cocok obat sebelumnya?",
            "Baik, sekarang kita bahas cara minumnya.",
            "Kapan biasanya keluhan muncul?",
            "Selanjutnya soal efek samping.",
            "Terima kasih banyak, Pak.",
        ])
        res_e3_ai_zero = evaluate_pact_deterministic(
            ai_pact_klasifikasi={
                "tool_e": {
                    "transisi": [],
                    "pertanyaan_menggiring": [],
                    "pertanyaan_bertumpuk": [],  # AI normal: 0 pelanggaran
                    "penjelasan_jargon": [],
                    "kontraproduktif": {"terjadi": False},
                }
            },
            valid_student_rows=rows_e3_clean,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e3_ai_zero["skor_tool_e"], 100.0)
        self.assertEqual(len(res_e3_ai_zero["detail_pact"]["pertanyaan_bertumpuk"]), 0)

        # Sebaliknya, jika AI None (gagal/tidak dipanggil) -> fallback ke count_question_clauses() aktif
        rows_e3_short_compound = _rows([
            "Sudah berapa lama nyerinya, obat apa yang Bapak minum, dan apakah ada alergi?",
            "Baik, sekarang kita bahas cara minumnya.",
            "Selanjutnya soal efek samping.",
            "Terima kasih.",
        ])
        res_e3_fallback = evaluate_pact_deterministic(
            ai_pact_klasifikasi=None,
            valid_student_rows=rows_e3_short_compound,
            detail_pemicu={"items": []},
            kamus_entries=[],
        )
        self.assertEqual(res_e3_fallback["skor_tool_e"], 75.0)
        self.assertEqual(len(res_e3_fallback["detail_pact"]["pertanyaan_bertumpuk"]), 1)
        self.assertTrue(any("fallback ke deteksi rule-based" in line for line in res_e3_fallback["log_audit"]))

        # Edge Case 3: verify_quote_fuzzy — pembersihan tanda baca/filler ASR seragam + ketat untuk 2-3 kata, lentur untuk 4+ kata
        rows_asr = _rows([
            "Hmm, selamat pagi, Bu... eee, ada yang bisa saya bantu?",
            "Obat ini diminum sesudah makan supaya lambung tidak perih.",
            "Tidak boleh takut ya Bu kalau ada keluhan ringan.",
            "Baik, sekarang kita lanjut.",
            "Terima kasih Bu.",
        ])
        # Filler ASR ("hmm", "eee", "...") dibersihkan seragam -> cocok!
        ok_asr, kg_asr, _, _ = verify_quote_fuzzy(
            "Selamat pagi Bu ada yang bisa saya bantu",
            rows_asr,
            claimed_turn_code="MHS-01",
        )
        self.assertTrue(ok_asr)
        self.assertEqual(kg_asr, "MHS-01")

        # Kutipan pendek 2-3 kata: beda 1 kata substansial -> DITOLAK
        ok_short_2, _, _, _ = verify_quote_fuzzy("Selamat siang", rows_asr, claimed_turn_code="MHS-01")
        self.assertFalse(ok_short_2)
        ok_short_3, _, _, _ = verify_quote_fuzzy("Tidak usah takut", rows_asr, claimed_turn_code="MHS-03")
        self.assertFalse(ok_short_3)

        # Kutipan 4+ kata dengan 1 kata typo ASR -> SAH (>= 75% token)
        ok_long_typo, kg_long, _, _ = verify_quote_fuzzy(
            "Obat ini diminum sesudha makan",
            rows_asr,
            claimed_turn_code="MHS-02",
        )
        self.assertTrue(ok_long_typo)
        self.assertEqual(kg_long, "MHS-02")

    def test_acute_rx_conditionals_identity_and_no_opening(self):
        # 1. Pasien pria dewasa standar -> berat badan & hamil/menyusui TIDAK wajib; verifikasi nama lengkap saja
        adult_male_scenario = {
            "id": "sc-akut-1",
            "kode_skenario": "RA-01",
            "jenis": "resep_akut",
            "judul": "Faringitis Akut Amoksisilin",
            "kalimat_pembuka": "Kalimat lama yang harus diabaikan",
            "profil_pasien": {
                "nama_pasien": "Budi Santoso",
                "kategori_usia": "Dewasa",
                "jenis_kelamin": "Laki-laki",
                "kategori_khusus": [],
            },
            "kondisi_penyerta": "Tidak ada",
        }
        cond_male = _resolve_acute_rx_conditionals(adult_male_scenario)
        self.assertFalse(cond_male["berat_badan"])
        self.assertFalse(cond_male["hamil_menyusui"])
        self.assertFalse(cond_male["penyakit_penyerta_spesifik"])

        kunci_male = _extract_kunci_konten(adult_male_scenario)
        self.assertIn("nama lengkap", " ".join(kunci_male["K-01"]["wajib"]).lower())
        self.assertNotIn("berat badan", " ".join(kunci_male["K-02"]["wajib"]).lower())
        self.assertNotIn("kehamilan", " ".join(kunci_male["K-02"]["wajib"]).lower())

        # 2. Pasien anak (pediatri) -> berat badan WAJIB
        pediatric_scenario = {
            "jenis": "resep_akut",
            "profil_pasien": {
                "nama_pasien": "An. Raka",
                "kategori_usia": "Anak-anak",
                "jenis_kelamin": "Laki-laki",
                "kategori_khusus": ["pediatri"],
            },
        }
        cond_ped = _resolve_acute_rx_conditionals(pediatric_scenario)
        self.assertTrue(cond_ped["berat_badan"])
        self.assertFalse(cond_ped["hamil_menyusui"])

        # 3. Pasien wanita usia subur dengan maag -> hamil/menyusui & penyakit penyerta spesifik WAJIB
        female_scenario = {
            "jenis": "resep_akut",
            "profil_pasien": {
                "nama_pasien": "Siti Rahma",
                "kategori_usia": "Dewasa",
                "jenis_kelamin": "Perempuan",
                "kategori_khusus": [],
            },
            "kondisi_penyerta": "Riwayat gastritis",
        }
        cond_fem = _resolve_acute_rx_conditionals(female_scenario)
        self.assertFalse(cond_fem["berat_badan"])
        self.assertTrue(cond_fem["hamil_menyusui"])
        self.assertTrue(cond_fem["penyakit_penyerta_spesifik"])

        # 4. Prompt evaluasi memuat panduan khusus Resep Akut (nama lengkap saja, tanpa WWHAM, tanpa kalimat pembuka)
        prompt_akut = _build_clinical_and_pact_prompt(
            scenario=adult_male_scenario,
            butir_aktif=kunci_male,
            kesalahan_kritis={},
            transcript_text="[MHS-01] Selamat pagi Pak, boleh konfirmasi nama lengkapnya?",
        )
        self.assertIn("[PANDUAN PENILAIAN KHUSUS RESEP AKUT]", prompt_akut)
        self.assertIn("NAMA LENGKAP", prompt_akut)

        # 5. Context builder mengosongkan opening_line untuk resep_akut (apoteker yang membuka)
        persona = build_patient_persona_context(adult_male_scenario)
        self.assertEqual(persona.opening_line, "")

    def test_chronic_rx_flexible_b1_allergy_usage_lifestyle_and_bud(self):
        # 1. B-1 adaptif kronis fleksibel menerima 3PQ klasik maupun evaluasi tebus ulang
        _, guide_kronis = get_adaptive_criteria_guide("resep_kronis")
        self.assertIn("3pq klasik", guide_kronis["B-1"]["deskripsi"].lower())
        self.assertIn("evaluasi tebus ulang", guide_kronis["B-1"]["deskripsi"].lower())
        self.assertIn("tidak boleh dihentikan sendiri", guide_kronis["D-2"]["deskripsi"].lower())

        # 2. Refill murni tablet standar (Amlodipine + Metformin) -> BUD/disposal tidak wajib, alergi non-penalti kritis
        tablet_refill = {
            "id": "sc-kronis-1",
            "kode_skenario": "RK-01",
            "jenis": "resep_kronis",
            "judul": "Evaluasi Terapi Rutin Hipertensi & DM",
            "data_klinis_khusus": {
                "resep_kronis": {
                    "status_resep": "Rawat Jalan Rutin",
                    "obat_utama": "Amlodipine 10 mg, Metformin 500 mg",
                    "diet": "Sering makan asin dan manis",
                    "aktivitas": "Jarang olahraga",
                }
            },
        }
        cond_tab = _resolve_chronic_rx_conditionals(tablet_refill)
        self.assertTrue(cond_tab["is_pure_refill"])
        self.assertFalse(cond_tab["need_bud_disposal"])
        self.assertIn("pola makan/diet", cond_tab["relevant_lifestyle"])

        kunci_tab = _extract_kunci_konten(tablet_refill)
        self.assertIn("cara penyimpanan", " ".join(kunci_tab["K-03"]["wajib"]).lower())
        self.assertNotIn("beyond use date", " ".join(kunci_tab["K-03"]["wajib"]).lower())

        prompt_tab = _build_clinical_and_pact_prompt(
            scenario=tablet_refill,
            butir_aktif=kunci_tab,
            kesalahan_kritis={},
            transcript_text="[MHS-01] Selamat pagi Pak, selama ini bagaimana cara minum obatnya di rumah?",
        )
        self.assertIn("[PANDUAN PENILAIAN KHUSUS RESEP KRONIS]", prompt_tab)
        self.assertIn("3PQ klasik", prompt_tab)
        self.assertIn("evaluasi refill", prompt_tab)
        self.assertIn("JANGAN dijadikan penalti kesalahan kritis", prompt_tab)
        self.assertIn("TIDAK WAJIB", prompt_tab)

        # 3. Skenario special devices (Insulin FlexPen) -> BUD & disposal WAJIB/RELEVAN
        insulin_case = {
            "jenis": "resep_kronis",
            "judul": "Konseling Insulin Pen DM Tipe 2",
            "data_klinis_khusus": {
                "resep_kronis": {
                    "status_resep": "Iter 1x (Pengambilan Ke-1)",
                    "obat_utama": "Insulin Glargine FlexPen 100 IU/mL",
                }
            },
        }
        cond_ins = _resolve_chronic_rx_conditionals(insulin_case)
        self.assertTrue(cond_ins["has_special_device"])
        self.assertTrue(cond_ins["need_bud_disposal"])
        kunci_ins = _extract_kunci_konten(insulin_case)
        self.assertIn("beyond use date", " ".join(kunci_ins["K-03"]["wajib"]).lower())

        # 4. Skenario dengan obat sisa/kedaluwarsa -> BUD & disposal WAJIB/RELEVAN
        leftover_case = {
            "jenis": "resep_kronis",
            "kalimat_pembuka": "Saya masih punya banyak obat sisa yang menumpuk di rumah, Mbak.",
            "data_klinis_khusus": {
                "resep_kronis": {
                    "status_resep": "Rawat Jalan Rutin",
                    "obat_utama": "Amlodipine 5 mg",
                }
            },
        }
        cond_left = _resolve_chronic_rx_conditionals(leftover_case)
        self.assertTrue(cond_left["has_leftover_meds"])
        self.assertTrue(cond_left["need_bud_disposal"])


if __name__ == "__main__":
    unittest.main()
