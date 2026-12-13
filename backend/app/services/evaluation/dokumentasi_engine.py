"""Mesin Evaluasi Dokumentasi Kefarmasian VIKIE (Hibrida 2 Tahap).

Arsitektur 3 Pilar (Standar Formulir 5 & 7 Permenkes No. 73/2016):
1. Kelengkapan (Completeness)          : 35% (rule-based deterministik)
2. Akurasi Klinis (Clinical Accuracy)  : 35% (LLM-as-a-Judge vs kunci skenario)
3. Konsistensi Transkrip (Fidelity)    : 30% (LLM-as-a-Judge anti-fabrikasi vs transkrip_dialog)

Rumus:
  skor_dokumentasi_mentah = clamp(0..100, 0.35*Kelengkapan + 0.35*Akurasi + 0.30*Konsistensi - TotalPenalti)
  skor_dokumentasi_tampil = round(skor_dokumentasi_mentah)

Aturan Penalti:
- Kelalaian minor         : -3 sampai -5 poin
- Kesalahan klinis tertulis: -10 sampai -15 poin
- Fabrikasi / fiktif      : -15 sampai -20 poin per temuan
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import re
import time
from typing import Any

from app.services.evaluation.scoring_engine import (
    GeminiEvaluationJudge,
    _clamp,
    _extract_kunci_konten,
)

logger = logging.getLogger(__name__)

DOC_ENGINE_VERSION = "vikie-doc-eval-1.1"
DOC_TIME_LIMIT_SEC = 180
DOC_OVERTIME_PENALTY = 3.0

WEIGHT_KELENGKAPAN = 0.35
WEIGHT_AKURASI = 0.35
WEIGHT_KONSISTENSI = 0.30

# Definisi field Formulir 5 & 7 pada tabel dokumentasi_konseling
DOC_FIELD_RULES: list[dict[str, Any]] = [
    {"field": "nama_pasien", "label": "Nama Pasien / Pendamping", "required": True, "min_chars": 2},
    {"field": "usia_pasien", "label": "Usia / Kategori Usia", "required": True, "min_chars": 1},
    {"field": "jenis_kelamin", "label": "Jenis Kelamin", "required": True, "min_chars": 1},
    {"field": "nama_dokter", "label": "Nama Dokter", "required": False, "min_chars": 2},
    {"field": "keluhan_diagnosa", "label": "Keluhan Utama / Diagnosa", "required": True, "min_chars": 5},
    {"field": "riwayat_alergi", "label": "Riwayat Alergi Obat", "required": True, "min_chars": 3},
    {"field": "obat_lain_penyerta", "label": "Obat Lain / Kondisi Penyerta", "required": True, "min_chars": 3},
    {"field": "nama_obat_dosis", "label": "Daftar Obat, Dosis & Aturan Pakai", "required": True, "min_chars": 8},
    {"field": "instruksi_khusus", "label": "Instruksi Khusus & Penyimpanan", "required": True, "min_chars": 8},
    {"field": "edukasi_tindak_lanjut", "label": "Ringkasan Edukasi & Rencana Tindak Lanjut", "required": True, "min_chars": 12},
]

_PLACEHOLDER_VALUES = {
    "-",
    "--",
    "---",
    ".",
    "..",
    "...",
    "n/a",
    "na",
    "null",
    "kosong",
    "belum diisi",
    "tidak diisi",
    "?",
    "x",
}


def _is_meaningless_text(text: str) -> bool:
    clean = re.sub(r"\s+", " ", text or "").strip()
    if not clean:
        return True
    low = clean.lower()
    if low in _PLACEHOLDER_VALUES:
        return True
    if re.fullmatch(r"[\W_]+", clean):
        return True
    return False


def _evaluate_completeness_stage1(
    documentation: dict[str, Any],
    scenario: dict[str, Any],
) -> tuple[float, list[dict[str, Any]], list[str]]:
    """Tahap 1: Validasi deterministik keterisian & kualitas teks minimal."""
    jenis = str(scenario.get("jenis") or "swamedikasi").lower()
    is_resep = "resep" in jenis

    detail_kelengkapan: list[dict[str, Any]] = []
    minor_omissions: list[str] = []
    required_total = 0.0
    required_earned = 0.0

    for rule in DOC_FIELD_RULES:
        field = rule["field"]
        label = rule["label"]
        required = bool(rule["required"])
        min_chars = int(rule["min_chars"])

        # Nama dokter opsional untuk swamedikasi, tetap ditampilkan
        raw_val = str(documentation.get(field) or "").strip()
        is_empty = _is_meaningless_text(raw_val)

        if not required:
            if not is_empty:
                status = "lengkap"
                catatan = "Terisi jelas sesuai format."
            elif is_resep:
                status = "opsional"
                catatan = "Opsional — disarankan mencatat nama dokter penulis resep."
            else:
                status = "opsional"
                catatan = "Opsional untuk kasus swamedikasi."
            detail_kelengkapan.append({
                "field": field,
                "label": label,
                "status": status,
                "catatan": catatan,
            })
            continue

        required_total += 1.0
        if is_empty:
            status = "kosong"
            catatan = "Belum diisi atau hanya berisi tanda strip/placeholder."
            minor_omissions.append(label)
        elif len(raw_val) < min_chars:
            required_earned += 0.5
            status = "kurang_jelas"
            catatan = f"Isian terlalu singkat ({len(raw_val)} karakter); lengkapi detail klinis yang relevan."
        else:
            required_earned += 1.0
            status = "lengkap"
            catatan = "Terisi jelas sesuai format."

        detail_kelengkapan.append({
            "field": field,
            "label": label,
            "status": status,
            "catatan": catatan,
        })

    skor_kelengkapan = round((required_earned / required_total) * 100.0, 2) if required_total > 0 else 0.0
    return skor_kelengkapan, detail_kelengkapan, minor_omissions


def _format_transcript_for_doc_judge(transcript_rows: list[dict[str, Any]]) -> tuple[str, set[str]]:
    lines: list[str] = []
    valid_codes: set[str] = set()
    for idx, row in enumerate(transcript_rows, start=1):
        speaker = "MAHASISWA" if str(row.get("pembicara") or "").lower() == "mahasiswa" else "PASIEN"
        kode = str(row.get("kode_giliran") or f"{'MHS' if speaker == 'MAHASISWA' else 'PSN'}-{idx:02d}").upper()
        waktu = int(row.get("waktu_mulai_detik") or 0)
        teks = str(row.get("teks") or "").strip()
        if teks:
            valid_codes.add(kode)
            lines.append(f"[{kode} | {waktu}s] {speaker}: {teks}")
    return "\n".join(lines), valid_codes


def _build_doc_judge_prompt(
    *,
    documentation: dict[str, Any],
    scenario: dict[str, Any],
    transcript_text: str,
) -> str:
    doc_payload = {
        "nama_pasien": documentation.get("nama_pasien") or "",
        "usia_pasien": documentation.get("usia_pasien") or "",
        "jenis_kelamin": documentation.get("jenis_kelamin") or "",
        "nama_dokter": documentation.get("nama_dokter") or "",
        "keluhan_diagnosa": documentation.get("keluhan_diagnosa") or "",
        "riwayat_alergi": documentation.get("riwayat_alergi") or "",
        "obat_lain_penyerta": documentation.get("obat_lain_penyerta") or "",
        "nama_obat_dosis": documentation.get("nama_obat_dosis") or "",
        "instruksi_khusus": documentation.get("instruksi_khusus") or "",
        "edukasi_tindak_lanjut": documentation.get("edukasi_tindak_lanjut") or "",
    }

    kunci_konten = _extract_kunci_konten(scenario)
    scenario_key = {
        "kode_skenario": scenario.get("kode_skenario"),
        "judul": scenario.get("judul"),
        "jenis": scenario.get("jenis"),
        "profil_pasien": scenario.get("profil_pasien") or {},
        "riwayat_alergi": scenario.get("riwayat_alergi") or "",
        "obat_lain_suplemen": scenario.get("obat_lain_suplemen") or [],
        "kondisi_penyerta": scenario.get("kondisi_penyerta") or "",
        "interaksi_ditanam": scenario.get("interaksi_ditanam") or "",
        "data_klinis_khusus": scenario.get("data_klinis_khusus") or {},
        "kunci_konten": {
            k: {
                "nama_butir": v.get("nama_butir"),
                "kategori": v.get("kategori"),
                "wajib": v.get("wajib") or [],
                "alternatif_diterima": v.get("alternatif_diterima") or [],
                "keliru_atau_tidak_aman": v.get("keliru_atau_tidak_aman") or [],
            }
            for k, v in kunci_konten.items()
        },
    }

    return f"""
Anda adalah Apoteker Penguji Klinis UNPAD yang melakukan audit **Penilaian Dokumentasi Kefarmasian** berdasarkan standar Formulir 5 & 7 Permenkes No. 73/2016.
Anda menilai 2 pilar semantik secara objektif dan ketat:
1. **Akurasi Klinis** (membandingkan isian dokumentasi mahasiswa terhadap KUNCI SKENARIO).
2. **Konsistensi Transkrip & Deteksi Anti-Fabrikasi** (membandingkan klaim yang ditulis di dokumentasi terhadap TRANSKRIP DIALOG nyata).

ATURAN PENILAIAN & PENALTI (WAJIB DIIKUTI):
- **Cek Akurasi Klinis (`detail_akurasi_klinis`)**:
  Evaluasi 4 sampai 7 aspek klinis utama sesuai kasus (misalnya: Identitas & Keluhan, Riwayat Alergi & Obat Penyerta, Pemilihan Obat & Dosis, Aturan Pakai / Rekonstitusi, Penanganan DDI / Efek Samping, Penyimpanan & BUD, Edukasi & Tindak Lanjut).
  Gunakan kode berurutan `DK-01`, `DK-02`, dst.
  Status valid HANYA: `"akurat"`, `"parsial"`, `"keliru"`, `"tidak_ditulis"`.
  - Jika ada **kesalahan klinis tertulis** (salah dosis, salah frekuensi, salah durasi, atau salah aturan pakai yang membahayakan), berikan `status: "keliru"` dan `penalti` antara 10 sampai 15.

- **Cek Konsistensi & Anti-Fabrikasi (`detail_konsistensi_fabrikasi`)**:
  Periksa apakah setiap klaim kritis di formulir (penggalian alergi, obat penyerta/DDI, edukasi cara pakai/rekonstitusi, penyimpanan/BUD, tanda bahaya/tindak lanjut) BENAR-BENAR terjadi di TRANSKRIP DIALOG.
  - **Fabrikasi (`jenis: "fabrikasi"`, `tingkat: "berat"`, `penalti: 15` sampai `20`)**: Mahasiswa mengklaim di form telah menanyakan alergi/obat lain atau telah mengedukasi suatu hal kritis (mis. "sudah diedukasi kocok botol", "pasien tidak alergi penisilin", "simpan di kulkas 14 hari"), PADAHAL di seluruh transkrip tidak pernah dibahas/ditanyakan! Set `bukti_transkrip: null` dan `kode_giliran: null`.
  - **Kesalahan Klinis Tertulis (`jenis: "kesalahan_klinis"`, `tingkat: "berat"`, `penalti: 10` sampai `15`)**: Di form tertulis dosis/frekuensi/aturan pakai yang keliru secara medis (meskipun di lisan mungkin benar atau salah).
  - **Kelalaian Minor (`jenis: "kelalaian_minor"`, `tingkat: "minor"`, `penalti: 3` sampai `5`)**: Lupa mencatat detail pendukung penting (mis. lupa usia/cara penyimpanan/efek samping di form padahal di lisan sudah disampaikan).
  - JANGAN membuat temuan fabrikasi palsu jika bukti memang ada di transkrip. Jika tidak ada temuan pelanggaran, kembalikan array kosong `[]`.

- **Skor Konsistensi Transkrip (`skor_konsistensi_transkrip`, 0 sampai 100)**:
  Nilai seberapa jujur dan konsisten seluruh isi formulir terhadap percakapan nyata (100 = seluruh isi form konsisten penuh dengan transkrip; turun signifikan bila ada klaim tanpa bukti atau kontradiksi dengan ucapan di transkrip).

- **Umpan Balik Dokumentasi (`umpan_balik_dokumentasi`)**:
  Berisi 3 array kalimat singkat bahasa Indonesia yang konstruktif: `yang_sudah_baik`, `perlu_dilengkapi`, `saran_perbaikan`.

=== KONTEKS 1: ISIAN DOKUMENTASI MAHASISWA ===
{json.dumps(doc_payload, ensure_ascii=False, indent=2)}

=== KONTEKS 2: KUNCI SKENARIO ===
{json.dumps(scenario_key, ensure_ascii=False, indent=2)}

=== KONTEKS 3: TRANSKRIP DIALOG ===
{transcript_text or "(Transkrip kosong)"}

Kembalikan HANYA JSON murni yang valid dengan skema PERSIS berikut (tanpa teks tambahan):
{{
  "skor_konsistensi_transkrip": 85,
  "detail_akurasi_klinis": [
    {{
      "kode": "DK-01",
      "aspek": "Nama Aspek Klinis",
      "isi_mahasiswa": "Ringkasan yang ditulis mahasiswa di form (atau Kosong)",
      "kunci_skenario": "Ringkasan kunci jawaban farmakoterapi skenario",
      "status": "akurat",
      "penalti": 0
    }}
  ],
  "detail_konsistensi_fabrikasi": [
    {{
      "jenis": "fabrikasi",
      "tingkat": "berat",
      "field_terkait": "edukasi_tindak_lanjut",
      "klaim_di_form": "Kutipan klaim di form mahasiswa",
      "bukti_transkrip": null,
      "kode_giliran": null,
      "penalti": 15,
      "alasan": "Penjelasan singkat mengapa temuan ini diklasifikasikan demikian."
    }}
  ],
  "umpan_balik_dokumentasi": {{
    "yang_sudah_baik": ["..."],
    "perlu_dilengkapi": ["..."],
    "saran_perbaikan": ["..."]
  }}
}}
""".strip()


def _normalize_accuracy_items(raw_items: Any) -> tuple[list[dict[str, Any]], float]:
    if not isinstance(raw_items, list):
        return [], 0.0

    valid_statuses = {"akurat", "parsial", "keliru", "tidak_ditulis"}
    cleaned: list[dict[str, Any]] = []
    earned = 0.0

    for idx, item in enumerate(raw_items, start=1):
        if not isinstance(item, dict):
            continue
        status = str(item.get("status") or "tidak_ditulis").strip().lower()
        if status not in valid_statuses:
            status = "parsial" if "parsial" in status else ("akurat" if "akurat" in status else "tidak_ditulis")

        raw_penalti = item.get("penalti", 0)
        try:
            penalti = float(raw_penalti or 0)
        except (TypeError, ValueError):
            penalti = 0.0

        if status == "keliru":
            penalti = _clamp(penalti if penalti > 0 else 10.0, 10.0, 15.0)
        else:
            penalti = 0.0

        if status == "akurat":
            earned += 1.0
        elif status == "parsial":
            earned += 0.5

        cleaned.append({
            "kode": str(item.get("kode") or f"DK-{idx:02d}"),
            "aspek": str(item.get("aspek") or f"Aspek Klinis {idx}"),
            "isi_mahasiswa": str(item.get("isi_mahasiswa") or "Tidak ditulis"),
            "kunci_skenario": str(item.get("kunci_skenario") or "-"),
            "status": status,
            "penalti": int(round(penalti)),
        })

    skor_akurasi = round((earned / len(cleaned)) * 100.0, 2) if cleaned else 0.0
    return cleaned, skor_akurasi


_DOC_STOPWORDS = frozenset(
    {
        "yang", "dan", "atau", "dengan", "untuk", "pada", "dari", "di", "ke", "tidak",
        "ada", "pasien", "obat", "sudah", "belum", "harus", "agar", "bila", "jika",
        "saat", "setelah", "sebelum", "minum", "hari", "kali", "sehari", "makan",
    }
)


def _claim_supported_by_transcript(
    claim_text: str,
    transcript_rows: list[dict[str, Any]] | None,
) -> bool:
    """Verifikasi Python agar klaim yang jelas-jelas dibahas di transkrip tidak salah ditandai fabrikasi."""
    if not transcript_rows:
        return False
    clean_claim = re.sub(r"[^a-z0-9\s]", " ", (claim_text or "").lower())
    tokens = [t for t in clean_claim.split() if len(t) >= 3 and t not in _DOC_STOPWORDS]
    if len(tokens) < 2:
        return False
    joined_transcript = " ".join(
        re.sub(r"[^a-z0-9\s]", " ", str(r.get("teks") or "").lower())
        for r in transcript_rows
        if str(r.get("teks") or "").strip()
    )
    if not joined_transcript.strip():
        return False
    if clean_claim.strip() and clean_claim.strip() in joined_transcript:
        return True
    transcript_tokens = set(joined_transcript.split())
    matched = sum(1 for t in tokens if t in transcript_tokens)
    return (matched / len(tokens)) >= 0.75


def _normalize_consistency_findings(
    raw_findings: Any,
    valid_turn_codes: set[str],
    accuracy_items: list[dict[str, Any]],
    transcript_rows: list[dict[str, Any]] | None = None,
    log_audit: list[str] | None = None,
) -> tuple[list[dict[str, Any]], float, bool]:
    findings: list[dict[str, Any]] = []
    total_penalti = 0.0
    needs_dosen_review = False

    if isinstance(raw_findings, list):
        for f in raw_findings:
            if not isinstance(f, dict):
                continue
            jenis_raw = str(f.get("jenis") or "").strip().lower()
            klaim_text = str(f.get("klaim_di_form") or "-")
            if "fabrikasi" in jenis_raw or "fiktif" in jenis_raw:
                # Guardrail Python: tolak tuduhan fabrikasi jika klaimnya nyata ada di transkrip
                if _claim_supported_by_transcript(klaim_text, transcript_rows):
                    if log_audit is not None:
                        log_audit.append(
                            f"[ANTI-FALSE-FABRIKASI] Klaim '{klaim_text[:80]}' ditemukan di transkrip; penalti fabrikasi dibatalkan."
                        )
                    continue
                jenis = "fabrikasi"
                tingkat = "berat"
                min_p, max_p, default_p = 15.0, 20.0, 15.0
                needs_dosen_review = True
            elif "klinis" in jenis_raw or "dosis" in jenis_raw or "keliru" in jenis_raw:
                jenis = "kesalahan_klinis"
                tingkat = "berat"
                min_p, max_p, default_p = 10.0, 15.0, 12.0
                needs_dosen_review = True
            else:
                jenis = "kelalaian_minor"
                tingkat = "minor"
                min_p, max_p, default_p = 3.0, 5.0, 4.0

            try:
                p_val = float(f.get("penalti") or default_p)
            except (TypeError, ValueError):
                p_val = default_p
            p_clamped = _clamp(p_val, min_p, max_p)

            raw_code = f.get("kode_giliran")
            kode_giliran: str | None = None
            if isinstance(raw_code, str) and raw_code.strip():
                cand = raw_code.strip().upper()
                if cand in valid_turn_codes:
                    kode_giliran = cand

            bukti = f.get("bukti_transkrip")
            bukti_clean = str(bukti).strip() if isinstance(bukti, str) and bukti.strip() else None
            if jenis == "fabrikasi":
                bukti_clean = None
                kode_giliran = None

            total_penalti += p_clamped
            findings.append({
                "jenis": jenis,
                "tingkat": tingkat,
                "field_terkait": str(f.get("field_terkait") or "dokumentasi"),
                "klaim_di_form": str(f.get("klaim_di_form") or "-"),
                "bukti_transkrip": bukti_clean,
                "kode_giliran": kode_giliran,
                "penalti": int(round(p_clamped)),
                "alasan": str(f.get("alasan") or "Perlu verifikasi kesesuaian dengan transkrip."),
            })

    # Pastikan bila ada butir akurasi berstatus "keliru" yang belum masuk temuan kesalahan_klinis, tetap tercatat & eskalasi dosen
    existing_clinical_findings = [x for x in findings if x["jenis"] == "kesalahan_klinis"]
    for acc in accuracy_items:
        if acc["status"] == "keliru":
            needs_dosen_review = True
            aspek_low = str(acc.get("aspek") or "").lower()
            already_covered = any(
                aspek_low in str(f.get("alasan") or "").lower()
                or str(acc.get("isi_mahasiswa") or "").lower() in str(f.get("klaim_di_form") or "").lower()
                for f in existing_clinical_findings
            )
            if not already_covered:
                if "alergi" in aspek_low:
                    mapped_field = "riwayat_alergi"
                elif "penyerta" in aspek_low or "interaksi" in aspek_low or "ddi" in aspek_low:
                    mapped_field = "obat_lain_penyerta"
                elif "keluhan" in aspek_low or "diagnos" in aspek_low:
                    mapped_field = "keluhan_diagnosa"
                elif "simpan" in aspek_low or "bud" in aspek_low or "instruksi" in aspek_low:
                    mapped_field = "instruksi_khusus"
                elif "edukasi" in aspek_low or "tindak" in aspek_low:
                    mapped_field = "edukasi_tindak_lanjut"
                else:
                    mapped_field = "nama_obat_dosis"
                p = _clamp(float(acc.get("penalti") or 12.0), 10.0, 15.0)
                total_penalti += p
                new_finding = {
                    "jenis": "kesalahan_klinis",
                    "tingkat": "berat",
                    "field_terkait": mapped_field,
                    "klaim_di_form": acc["isi_mahasiswa"],
                    "bukti_transkrip": None,
                    "kode_giliran": None,
                    "penalti": int(round(p)),
                    "alasan": f"Kesalahan klinis tertulis pada aspek {acc['aspek']} (kunci: {acc['kunci_skenario']}).",
                }
                findings.append(new_finding)
                existing_clinical_findings.append(new_finding)

    return findings, round(total_penalti, 2), needs_dosen_review


def _normalize_feedback(raw_fb: Any, minor_omissions: list[str], findings: list[dict[str, Any]]) -> dict[str, list[str]]:
    fb = raw_fb if isinstance(raw_fb, dict) else {}

    def _str_list(val: Any) -> list[str]:
        if not isinstance(val, list):
            return []
        return [str(x).strip() for x in val if str(x).strip()]

    baik = _str_list(fb.get("yang_sudah_baik"))
    lengkapi = _str_list(fb.get("perlu_dilengkapi"))
    saran = _str_list(fb.get("saran_perbaikan"))

    if not baik:
        baik = ["Formulir dokumentasi konseling telah disubmit dan terekam di sistem."]
    if not lengkapi and minor_omissions:
        lengkapi = [f"Lengkapi kolom wajib berikut: {', '.join(minor_omissions[:4])}."]
    if not saran:
        if any(f["jenis"] == "fabrikasi" for f in findings):
            saran = ["Pastikan hanya mencatat penggalian dan edukasi yang benar-benar dilakukan selama konseling."]
        else:
            saran = ["Tulis dosis, frekuensi, durasi, dan instruksi penyimpanan secara spesifik agar siap dijadikan rujukan klinis."]

    return {
        "yang_sudah_baik": baik[:4],
        "perlu_dilengkapi": lengkapi[:4],
        "saran_perbaikan": saran[:4],
    }


def _resolve_doc_overtime_penalty(
    scenario: dict[str, Any] | None,
    tugas: dict[str, Any] | None = None,
) -> float:
    raw: Any = None
    if isinstance(tugas, dict) and tugas.get("penalti_overtime_dokumentasi") is not None:
        raw = tugas.get("penalti_overtime_dokumentasi")
    else:
        konfig = (scenario or {}).get("konfigurasi_evaluasi")
        if isinstance(konfig, dict) and konfig.get("penalti_overtime_dokumentasi") is not None:
            raw = konfig.get("penalti_overtime_dokumentasi")
    if raw is None or isinstance(raw, bool):
        return DOC_OVERTIME_PENALTY
    try:
        val = float(raw)
        return min(20.0, max(0.0, round(val, 2)))
    except (TypeError, ValueError):
        return DOC_OVERTIME_PENALTY


def _resolve_doc_time_config(
    session: dict[str, Any],
    scenario: dict[str, Any] | None,
    tugas: dict[str, Any] | None = None,
) -> tuple[bool, int, float]:
    """Kembalikan (batas_waktu_aktif, batas_detik, penalti_poin) untuk pengisian dokumentasi."""
    mode = str(session.get("mode") or "mandiri").strip().lower()
    if mode == "mandiri":
        kw = session.get("konfigurasi_waktu")
        if isinstance(kw, dict):
            batas_aktif = bool(kw.get("batas_waktu_aktif", True))
            try:
                menit = max(1, min(30, int(kw.get("maks_durasi_dokumentasi_menit", 3))))
            except (TypeError, ValueError):
                menit = 3
            penalti_aktif = bool(kw.get("penalti_aktif", True))
            if not batas_aktif or not penalti_aktif:
                return batas_aktif, menit * 60, 0.0
            raw_p = kw.get("penalti_overtime_dokumentasi")
            try:
                pen = min(20.0, max(0.0, round(float(raw_p), 2))) if raw_p is not None else DOC_OVERTIME_PENALTY
            except (TypeError, ValueError):
                pen = DOC_OVERTIME_PENALTY
            return True, menit * 60, pen

    limit_menit = 3
    if isinstance(tugas, dict) and tugas.get("maks_durasi_dokumentasi_menit") is not None:
        try:
            limit_menit = max(1, min(30, int(tugas["maks_durasi_dokumentasi_menit"])))
        except (TypeError, ValueError):
            limit_menit = 3
    return True, limit_menit * 60, _resolve_doc_overtime_penalty(scenario, tugas)


async def evaluate_documentation_hybrid(
    *,
    session: dict[str, Any],
    scenario: dict[str, Any],
    transcript_rows: list[dict[str, Any]],
    documentation: dict[str, Any] | None,
    existing_eval: dict[str, Any] | None = None,
    tugas: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Jalankan evaluasi dokumentasi hibrida 2 tahap dan kembalikan payload siap simpan."""
    started_perf = time.perf_counter()
    now_iso = datetime.now(timezone.utc).isoformat()
    session_id = str(session["id"])

    # Gerbang Tahap 1: Belum diisi
    if not documentation:
        return {
            "id_sesi": session_id,
            "id_dokumentasi": None,
            "status_penilaian": "belum_diisi",
            "skor_kelengkapan": None,
            "skor_akurasi_klinis": None,
            "skor_konsistensi_transkrip": None,
            "total_penalti_minor": 0.0,
            "total_penalti_klinis": 0.0,
            "total_penalti_fabrikasi": 0.0,
            "total_penalti": 0.0,
            "skor_dokumentasi_mentah": None,
            "skor_dokumentasi_tampil": None,
            "detail_kelengkapan": [
                {
                    "field": r["field"],
                    "label": r["label"],
                    "status": "kosong" if r["required"] else "opsional",
                    "catatan": "Formulir dokumentasi belum dikumpulkan.",
                }
                for r in DOC_FIELD_RULES
            ],
            "detail_akurasi_klinis": [],
            "detail_konsistensi_fabrikasi": [],
            "umpan_balik_dokumentasi": {
                "yang_sudah_baik": [],
                "perlu_dilengkapi": ["Formulir dokumentasi Formulir 5 & 7 belum diisi untuk sesi ini."],
                "saran_perbaikan": ["Lengkapi formulir dokumentasi segera setelah sesi konseling selesai."],
            },
            "is_overridden": False,
            "catatan_override_butir": [],
            "log_audit_sistem": [
                f"[INIT] Sesi {session_id}: formulir dokumentasi belum diisi (status: belum_diisi)."
            ],
            "metadata_evaluasi": {
                "model_llm": None,
                "versi_mesin": DOC_ENGINE_VERSION,
                "bobot": {
                    "kelengkapan": WEIGHT_KELENGKAPAN,
                    "akurasi_klinis": WEIGHT_AKURASI,
                    "konsistensi_transkrip": WEIGHT_KONSISTENSI,
                },
                "dievaluasi_at": now_iso,
            },
            "updated_at": now_iso,
        }

    # Tahap 1: Rule-based Kelengkapan
    skor_kelengkapan, detail_kelengkapan, minor_omissions = _evaluate_completeness_stage1(
        documentation, scenario
    )
    log_audit: list[str] = [
        f"[TAHAP-1] Validasi deterministik selesai | skor_kelengkapan={skor_kelengkapan:.2f} | kosong={len(minor_omissions)}"
    ]

    # Tahap 2: LLM-as-a-Judge (Akurasi Klinis + Konsistensi Anti-Fabrikasi)
    transcript_text, valid_turn_codes = _format_transcript_for_doc_judge(transcript_rows)
    prompt = _build_doc_judge_prompt(
        documentation=documentation,
        scenario=scenario,
        transcript_text=transcript_text,
    )

    used_model: str | None = None
    fallback_used = False
    ai_result: dict[str, Any] = {}
    try:
        judge = GeminiEvaluationJudge()
        ai_result, used_model = await judge.generate_json(prompt, fitur="Evaluasi Dokumentasi")
        log_audit.append(f"[TAHAP-2] Verifikasi semantik & anti-fabrikasi selesai menggunakan model '{used_model}'.")
    except Exception as exc:
        fallback_used = True
        logger.warning("Gemini documentation judge gagal (%s), menggunakan fallback deterministik.", exc)
        log_audit.append(f"[TAHAP-2] Fallback deterministik digunakan karena LLM tidak tersedia ({type(exc).__name__}); ditandai perlu tinjauan dosen pada mode praktikum.")
        ai_result = {
            "skor_konsistensi_transkrip": skor_kelengkapan,
            "detail_akurasi_klinis": [
                {
                    "kode": "DK-01",
                    "aspek": "Keterisian Substansi Klinis",
                    "isi_mahasiswa": str(documentation.get("nama_obat_dosis") or "Kosong"),
                    "kunci_skenario": str(scenario.get("judul") or "Sesuai kunci skenario"),
                    "status": "parsial" if skor_kelengkapan >= 50 else "tidak_ditulis",
                    "penalti": 0,
                }
            ],
            "detail_konsistensi_fabrikasi": [],
            "umpan_balik_dokumentasi": {
                "perlu_dilengkapi": [
                    "Evaluasi otomatis AI sempat terkendala sehingga hasil sementara ini menggunakan pemeriksaan kelengkapan dasar; silakan evaluasi ulang atau tunggu verifikasi dosen."
                ],
            },
        }

    detail_akurasi, skor_akurasi = _normalize_accuracy_items(ai_result.get("detail_akurasi_klinis"))
    detail_fabrikasi, total_penalti, needs_review = _normalize_consistency_findings(
        ai_result.get("detail_konsistensi_fabrikasi"),
        valid_turn_codes,
        detail_akurasi,
        transcript_rows=transcript_rows,
        log_audit=log_audit,
    )
    if fallback_used:
        needs_review = True

    # Jika ada kelalaian minor dari Tahap 1 yang belum tercatat sebagai kelalaian_minor di temuan
    if minor_omissions and not any(f["jenis"] == "kelalaian_minor" for f in detail_fabrikasi):
        minor_penalty = min(5.0, max(3.0, float(len(minor_omissions)) * 1.5))
        total_penalti = round(total_penalti + minor_penalty, 2)
        first_missing_field = next(
            (
                item["field"]
                for item in detail_kelengkapan
                if item.get("status") in ("kosong", "kurang_jelas")
            ),
            detail_kelengkapan[0]["field"] if detail_kelengkapan else "identitas",
        )
        detail_fabrikasi.append({
            "jenis": "kelalaian_minor",
            "tingkat": "minor",
            "field_terkait": first_missing_field,
            "klaim_di_form": "(Kosong)",
            "bukti_transkrip": None,
            "kode_giliran": None,
            "penalti": int(round(minor_penalty)),
            "alasan": f"Terdapat {len(minor_omissions)} kolom wajib belum terisi lengkap ({', '.join(minor_omissions[:3])}).",
        })

    # Pengurangan durasi sesuai konfigurasi dosen (praktikum) atau mahasiswa (mandiri)
    durasi_doc_detik = max(0, int(documentation.get("durasi_pengisian_detik") or 0))
    batas_doc_aktif, batas_doc_detik, penalti_waktu_doc_cfg = _resolve_doc_time_config(
        session, scenario, tugas
    )
    melebihi_batas_doc = bool(batas_doc_aktif) and (
        durasi_doc_detik > batas_doc_detik or (bool(documentation.get("waktu_habis")) and durasi_doc_detik >= batas_doc_detik)
    )
    penalti_waktu_doc = (
        int(round(penalti_waktu_doc_cfg))
        if (melebihi_batas_doc and penalti_waktu_doc_cfg > 0)
        else 0
    )
    if penalti_waktu_doc > 0:
        detail_fabrikasi.append({
            "jenis": "kelalaian_minor",
            "tingkat": "minor",
            "field_terkait": "waktu_pengisian",
            "klaim_di_form": f"Durasi {durasi_doc_detik} detik",
            "bukti_transkrip": None,
            "kode_giliran": None,
            "penalti": penalti_waktu_doc,
            "alasan": f"Pengisian formulir melebihi batas waktu {batas_doc_detik // 60} menit (pengurangan -{penalti_waktu_doc} poin).",
        })
        log_audit.append(
            f"[WAKTU] Durasi dokumentasi {durasi_doc_detik} detik melebihi batas {batas_doc_detik // 60} menit ({batas_doc_detik} detik): "
            f"pengurangan -{penalti_waktu_doc} poin."
        )

    raw_konsistensi = ai_result.get("skor_konsistensi_transkrip")
    try:
        skor_konsistensi = _clamp(float(raw_konsistensi)) if raw_konsistensi is not None else 75.0
    except (TypeError, ValueError):
        skor_konsistensi = 75.0

    # Pastikan skor konsistensi juga mencerminkan adanya temuan fabrikasi
    fabrikasi_count = sum(1 for f in detail_fabrikasi if f["jenis"] == "fabrikasi")
    if fabrikasi_count > 0:
        skor_konsistensi = min(skor_konsistensi, _clamp(100.0 - fabrikasi_count * 25.0))
    skor_konsistensi = round(skor_konsistensi, 2)

    # Hitung rincian penalti per kategori sesuai kolom DB
    total_penalti_minor = round(
        sum(float(f.get("penalti") or 0) for f in detail_fabrikasi if f["jenis"] == "kelalaian_minor"),
        2,
    )
    total_penalti_klinis = round(
        sum(float(f.get("penalti") or 0) for f in detail_fabrikasi if f["jenis"] == "kesalahan_klinis"),
        2,
    )
    total_penalti_fabrikasi = round(
        sum(float(f.get("penalti") or 0) for f in detail_fabrikasi if f["jenis"] == "fabrikasi"),
        2,
    )
    total_penalti = round(total_penalti_minor + total_penalti_klinis + total_penalti_fabrikasi, 2)

    # Rumus resmi: (0.35 * Kelengkapan) + (0.35 * Akurasi) + (0.30 * Konsistensi) - Total Penalti
    weighted_base = (
        (WEIGHT_KELENGKAPAN * skor_kelengkapan)
        + (WEIGHT_AKURASI * skor_akurasi)
        + (WEIGHT_KONSISTENSI * skor_konsistensi)
    )
    skor_mentah = round(_clamp(weighted_base - total_penalti, 0.0, 100.0), 2)
    skor_tampil = int(round(skor_mentah))

    session_mode = str(session.get("mode") or "mandiri").strip().lower()
    status_penilaian = (
        "perlu_ditinjau_dosen"
        if (needs_review and session_mode == "praktikum")
        else "otomatis"
    )
    umpan_balik = _normalize_feedback(
        ai_result.get("umpan_balik_dokumentasi"),
        minor_omissions,
        detail_fabrikasi,
    )

    elapsed_ms = int((time.perf_counter() - started_perf) * 1000)
    log_audit.append(
        f"[SKOR] Kelengkapan={skor_kelengkapan:.1f} (35%) | Akurasi={skor_akurasi:.1f} (35%) | "
        f"Konsistensi={skor_konsistensi:.1f} (30%) | Penalti=-{total_penalti:.1f} "
        f"(minor={total_penalti_minor:.0f}, klinis={total_penalti_klinis:.0f}, fabrikasi={total_penalti_fabrikasi:.0f}) | "
        f"Mentah={skor_mentah:.2f} | Tampil={skor_tampil} | Status={status_penilaian}"
    )

    # Pertahankan jejak log [TINJAUAN DOSEN] dari evaluasi sebelumnya bila ada
    if existing_eval and isinstance(existing_eval.get("log_audit_sistem"), list):
        prior_dosen_logs = [
            str(entry)
            for entry in existing_eval["log_audit_sistem"]
            if "[TINJAUAN DOSEN]" in str(entry)
        ]
        if prior_dosen_logs:
            log_audit.extend(prior_dosen_logs)

    payload: dict[str, Any] = {
        "id_sesi": session_id,
        "id_dokumentasi": str(documentation["id"]) if documentation.get("id") else None,
        "status_penilaian": status_penilaian,
        "skor_kelengkapan": skor_kelengkapan,
        "skor_akurasi_klinis": skor_akurasi,
        "skor_konsistensi_transkrip": skor_konsistensi,
        "total_penalti_minor": total_penalti_minor,
        "total_penalti_klinis": total_penalti_klinis,
        "total_penalti_fabrikasi": total_penalti_fabrikasi,
        "total_penalti": total_penalti,
        "skor_dokumentasi_mentah": skor_mentah,
        "skor_dokumentasi_tampil": skor_tampil,
        "detail_kelengkapan": detail_kelengkapan,
        "detail_akurasi_klinis": detail_akurasi,
        "detail_konsistensi_fabrikasi": detail_fabrikasi,
        "umpan_balik_dokumentasi": umpan_balik,
        "log_audit_sistem": log_audit,
        "metadata_evaluasi": {
            "model_llm": used_model,
            "fallback_used": fallback_used,
            "versi_mesin": DOC_ENGINE_VERSION,
            "bobot": {
                "kelengkapan": WEIGHT_KELENGKAPAN,
                "akurasi_klinis": WEIGHT_AKURASI,
                "konsistensi_transkrip": WEIGHT_KONSISTENSI,
            },
            "jumlah_fabrikasi": fabrikasi_count,
            "durasi_pengisian_detik": durasi_doc_detik,
            "batas_waktu_dokumentasi_aktif": batas_doc_aktif,
            "batas_waktu_dokumentasi_detik": batas_doc_detik if batas_doc_aktif else None,
            "melebihi_batas_waktu_dokumentasi": melebihi_batas_doc,
            "penalti_waktu_dokumentasi": float(penalti_waktu_doc),
            "penalti_waktu_dokumentasi_konfig": penalti_waktu_doc_cfg,
            "durasi_proses_ms": elapsed_ms,
            "dievaluasi_at": now_iso,
        },
        "updated_at": now_iso,
    }

    # Pertahankan hasil tinjauan dosen bila sebelumnya sudah ditinjau dosen (baik dengan maupun tanpa perubahan nilai)
    if existing_eval and (
        existing_eval.get("is_overridden")
        or str(existing_eval.get("status_penilaian") or "") == "selesai_ditinjau"
    ):
        payload["is_overridden"] = bool(existing_eval.get("is_overridden"))
        payload["status_penilaian"] = "selesai_ditinjau"
        for col in (
            "skor_kelengkapan_dosen",
            "skor_akurasi_dosen",
            "skor_konsistensi_dosen",
            "nilai_resmi_dokumentasi",
            "catatan_override_butir",
            "komentar_dosen_dokumentasi",
            "id_dosen_peninjau",
            "waktu_ditinjau",
        ):
            if existing_eval.get(col) is not None:
                payload[col] = existing_eval[col]
    else:
        payload["nilai_resmi_dokumentasi"] = skor_tampil

    return payload
