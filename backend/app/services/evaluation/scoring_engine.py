"""Mesin Evaluasi Komprehensif VIKIE (5 Dimensi -> tabel rapor_penilaian).

Dimensi yang dihitung:
1. Komunikasi PaCT (Tool A sampai E, skala 0-100, rata-rata 5 tool + anti-halusinasi + kamus jargon).
2. Konten Klinis (3 Pilar: Prosedur, Penanganan DDI [nullable + normalisasi bobot], Kelengkapan + penalti & KK).
3. Nilai Gabungan Sistem (rata-rata tertimbang Komunikasi & Konten sesuai bobot skenario atau 20%/80%).
4. Pengamatan Vokal (observasional / non-penalti dari pengamatan_vokal.py).
5. Umpan Balik Kualitatif (3 kelompok), Detail Pemicu, Audit Log, Metadata, & Status Rapor.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime, timezone
import json
import logging
import re
import time
from typing import Any

from google import genai
from google.genai import types

from app.core.config import settings
from app.core.latency import elapsed_ms_since, log_provider_latency
from app.services.evaluation.clinical_rubric import (
    DEFAULT_MIN_TOTAL_WORDS,
    DEFAULT_MIN_VALID_TURNS,
    compute_combined_score,
    evaluate_clinical_and_critical_errors,
    evaluate_escalation_and_status,
    evaluate_session_eligibility,
    resolve_eligibility_config,
    verify_clinical_quote_layered,
)
from app.services.evaluation.pact_rubric import (
    PACT_TOOL_META,
    evaluate_pact_deterministic,
    get_adaptive_criteria_guide,
    pact_level_info as _pact_level_info,
    prepare_valid_student_rows,
    scan_jargon_occurrences,
)
from app.services.evaluation.pengamatan_vokal import evaluate_vocal_observation
from app.services.simulation.evaluation_mapper import (
    build_initial_trigger_traces,
    update_trigger_traces_from_transcript,
)
from app.services.simulation.finish_service import _has_follow_up_plan
from app.services.simulation.gemini_patient import (
    FLASH_FALLBACK_MODELS,
    _dedupe_models,
    _is_thinking_config_error,
    _should_fallback_model,
)

logger = logging.getLogger(__name__)

MIN_VALID_STUDENT_TURNS = DEFAULT_MIN_VALID_TURNS
MIN_TOTAL_VALID_WORDS = DEFAULT_MIN_TOTAL_WORDS
ENGINE_VERSION = "vikie-eval-2.5-clinical-adaptive"
SIMULATION_TIME_LIMIT_SEC = 600
SIMULATION_OVERTIME_PENALTY = 3.0
DEFAULT_LATE_SUBMISSION_PENALTY = 5.0


def _parse_nonneg_penalty(val: Any, default: float, max_val: float = 50.0) -> float:
    if val is None or isinstance(val, bool):
        return default
    try:
        num = float(val)
        if num < 0:
            return 0.0
        return min(max_val, round(num, 2))
    except (TypeError, ValueError):
        return default


def _resolve_overtime_simulasi_penalty(
    scenario: dict[str, Any] | None,
    tugas: dict[str, Any] | None = None,
) -> float:
    if isinstance(tugas, dict) and tugas.get("penalti_overtime_simulasi") is not None:
        return _parse_nonneg_penalty(tugas.get("penalti_overtime_simulasi"), SIMULATION_OVERTIME_PENALTY, 20.0)
    konfig = (scenario or {}).get("konfigurasi_evaluasi")
    if isinstance(konfig, dict) and konfig.get("penalti_overtime_simulasi") is not None:
        return _parse_nonneg_penalty(konfig.get("penalti_overtime_simulasi"), SIMULATION_OVERTIME_PENALTY, 20.0)
    return SIMULATION_OVERTIME_PENALTY


def _resolve_late_submission_penalty(tugas: dict[str, Any] | None = None) -> float:
    if isinstance(tugas, dict) and tugas.get("penalti_terlambat") is not None:
        return _parse_nonneg_penalty(tugas.get("penalti_terlambat"), DEFAULT_LATE_SUBMISSION_PENALTY, 50.0)
    return DEFAULT_LATE_SUBMISSION_PENALTY


def _parse_iso_utc(raw: Any) -> datetime | None:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(str(raw).strip().replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _resolve_simulasi_time_config(
    session: dict[str, Any],
    scenario: dict[str, Any] | None,
    tugas: dict[str, Any] | None = None,
) -> tuple[bool, int, float]:
    """Kembalikan (batas_waktu_aktif, batas_detik, penalti_poin) untuk ruang simulasi."""
    mode = str(session.get("mode") or "mandiri").strip().lower()
    if mode == "mandiri":
        kw = session.get("konfigurasi_waktu")
        if isinstance(kw, dict):
            batas_aktif = bool(kw.get("batas_waktu_aktif", True))
            try:
                menit = int(kw.get("maks_durasi_simulasi_menit", 10))
            except (TypeError, ValueError):
                menit = 10
            menit = max(1, min(60, menit))
            penalti_aktif = bool(kw.get("penalti_aktif", True))
            if not batas_aktif or not penalti_aktif:
                return batas_aktif, menit * 60, 0.0
            penalti = _parse_nonneg_penalty(
                kw.get("penalti_overtime_simulasi"),
                SIMULATION_OVERTIME_PENALTY,
                20.0,
            )
            return True, menit * 60, penalti

    limit_menit = 10
    if isinstance(tugas, dict) and tugas.get("maks_durasi_simulasi_menit") is not None:
        try:
            limit_menit = max(1, min(60, int(tugas["maks_durasi_simulasi_menit"])))
        except (TypeError, ValueError):
            limit_menit = 10
    return True, limit_menit * 60, _resolve_overtime_simulasi_penalty(scenario, tugas)


def _is_session_late(session: dict[str, Any], tugas: dict[str, Any] | None) -> bool:
    """Cek keterlambatan praktikum berdasarkan waktu mulai sesi melewati tenggat tugas."""
    if str(session.get("mode") or "").lower() != "praktikum":
        return False
    if not isinstance(tugas, dict) or not tugas.get("deadline"):
        return False
    deadline_dt = _parse_iso_utc(tugas.get("deadline"))
    if deadline_dt is None:
        return False
    start_dt = _parse_iso_utc(session.get("waktu_mulai")) or _parse_iso_utc(session.get("waktu_selesai"))
    if start_dt is None:
        return False
    return start_dt > deadline_dt


def _apply_simulation_overtime_penalty(
    nilai_gabungan_mentah: float | None,
    nilai_gabungan_tampil: int | None,
    durasi_aktif_detik: int,
    *,
    time_limit_sec: int = SIMULATION_TIME_LIMIT_SEC,
    batas_waktu_aktif: bool = True,
    overtime_penalty_points: float = SIMULATION_OVERTIME_PENALTY,
    is_late_submission: bool = False,
    late_penalty_points: float = 0.0,
) -> tuple[float | None, int | None, float, bool, float]:
    """Terapkan pengurangan durasi & keterlambatan tenggat praktikum sesuai pengaturan."""
    is_overtime = bool(batas_waktu_aktif) and durasi_aktif_detik > max(1, int(time_limit_sec))
    applied_overtime = round(max(0.0, float(overtime_penalty_points)), 2) if is_overtime else 0.0
    applied_late = round(max(0.0, float(late_penalty_points)), 2) if is_late_submission else 0.0

    total_deduct = applied_overtime + applied_late
    if total_deduct <= 0 or nilai_gabungan_mentah is None:
        return (
            nilai_gabungan_mentah,
            nilai_gabungan_tampil,
            applied_overtime if nilai_gabungan_mentah is not None else 0.0,
            is_overtime,
            applied_late if nilai_gabungan_mentah is not None else 0.0,
        )

    adjusted_mentah = round(_clamp(nilai_gabungan_mentah - total_deduct, 0.0, 100.0), 2)
    adjusted_tampil = int(round(adjusted_mentah))
    return adjusted_mentah, adjusted_tampil, applied_overtime, is_overtime, applied_late


def _clamp(val: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, float(val)))


def _normalisasi_teks(teks: str) -> str:
    if not teks:
        return ""
    return re.sub(r"[^\w\s]", " ", teks.lower()).strip()


def _compact_spaces(teks: str) -> str:
    return re.sub(r"\s+", " ", teks).strip()


def _kutipan_sah(kutipan: str, daftar_ucapan_mahasiswa_bersih: list[str]) -> bool:
    """Aturan anti-halusinasi: kutipan minimal 2 kata dan cocok pada transkrip mahasiswa."""
    if not kutipan:
        return False
    kutipan_bersih = _compact_spaces(_normalisasi_teks(kutipan))
    if len(kutipan_bersih.split()) < 2:
        return False
    gabungan = " ".join(_compact_spaces(u) for u in daftar_ucapan_mahasiswa_bersih)
    return kutipan_bersih in gabungan


def _find_turn_for_quote(
    kutipan: str,
    student_rows: list[dict[str, Any]],
) -> tuple[str | None, int | None, int | None]:
    """Cari (kode_giliran, nomor_giliran_pembicara, waktu_mulai_detik) dari kutipan mahasiswa."""
    if not kutipan:
        return None, None, None
    needle = _compact_spaces(_normalisasi_teks(kutipan))
    if len(needle.split()) < 2:
        return None, None, None
    for row in student_rows:
        haystack = _compact_spaces(_normalisasi_teks(str(row.get("teks") or "")))
        if needle in haystack:
            kode = str(row.get("kode_giliran") or f"MHS-{int(row.get('nomor_giliran_pembicara') or 1):02d}")
            num = int(row.get("nomor_giliran_pembicara") or 0) or None
            waktu = int(row.get("waktu_mulai_detik") or 0)
            return kode, num, waktu
    return None, None, None


def _normalize_pillar(raw_category: str) -> str:
    low = (raw_category or "").strip().lower()
    if "global" in low or "seluruh" in low:
        return "global"
    if "ddi" in low or "interaksi" in low or "keamanan" in low:
        return "ddi"
    if "kelengkapan" in low or "edukasi" in low or "informasi" in low or "konseling" in low:
        return "kelengkapan"
    return "prosedur"


def _has_meaningful_json(val: Any) -> bool:
    """Cek apakah kolom jsonb (mis. interaksi_ditanam) benar-benar berisi data (bukan None/{}/[])."""
    if val is None or isinstance(val, bool):
        return bool(val)
    if isinstance(val, str):
        return bool(val.strip())
    if isinstance(val, list):
        return any(_has_meaningful_json(item) for item in val)
    if isinstance(val, dict):
        return any(_has_meaningful_json(v) for v in val.values())
    return True


def _extract_kamus_entries(
    raw_kamus_tambahan: Any,
    kamus_umum_rows: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Gabungkan kamus_istilah_umum (tabel global) dan kamus_tambahan (per skenario)."""
    merged: dict[str, dict[str, Any]] = {}

    # 1. Kamus umum dari tabel public.kamus_istilah_umum (aktif = true)
    for row in kamus_umum_rows or []:
        if not isinstance(row, dict):
            continue
        istilah = str(row.get("istilah") or "").strip()
        if not istilah:
            continue
        variasi = [str(v).strip().lower() for v in (row.get("variasi_ejaan") or []) if str(v).strip()]
        padanan = [str(p).strip().lower() for p in (row.get("padanan_awam") or []) if str(p).strip()]
        if padanan:
            merged[istilah.lower()] = {
                "istilah": istilah,
                "pencarian": list(dict.fromkeys([istilah.lower(), *variasi])),
                "padanan": padanan,
            }

    # 2. Kamus tambahan khusus skenario (menimpa/melengkapi kamus umum)
    if isinstance(raw_kamus_tambahan, dict):
        for k, v in raw_kamus_tambahan.items():
            key = str(k).strip()
            if not key:
                continue
            vals = (
                [str(x).strip().lower() for x in v if str(x).strip()]
                if isinstance(v, list)
                else [s.strip().lower() for s in re.split(r"[;,]", str(v)) if s.strip()]
            )
            if vals:
                merged[key.lower()] = {
                    "istilah": key,
                    "pencarian": [key.lower()],
                    "padanan": vals,
                }
    elif isinstance(raw_kamus_tambahan, list):
        for item in raw_kamus_tambahan:
            if not isinstance(item, dict):
                continue
            k = str(item.get("istilah_medis") or item.get("istilah") or "").strip()
            v = item.get("padanan_awam") or item.get("padanan") or ""
            if not k:
                continue
            vals = (
                [str(x).strip().lower() for x in v if str(x).strip()]
                if isinstance(v, list)
                else [s.strip().lower() for s in re.split(r"[;,]", str(v)) if s.strip()]
            )
            if vals:
                merged[k.lower()] = {
                    "istilah": k,
                    "pencarian": [k.lower()],
                    "padanan": vals,
                }

    return list(merged.values())


def _resolve_acute_rx_conditionals(scenario: dict[str, Any]) -> dict[str, bool]:
    """Tentukan poin penggalian kondisional pada skenario Resep Akut berdasarkan profil pasien & obat."""
    profil = scenario.get("profil_pasien") if isinstance(scenario.get("profil_pasien"), dict) else {}
    kategori_usia = str(profil.get("kategori_usia") or "").strip().lower()
    jenis_kelamin = str(profil.get("jenis_kelamin") or "").strip().lower()
    kategori_khusus = [
        str(k).strip().lower()
        for k in (profil.get("kategori_khusus") or [])
        if str(k).strip()
    ]
    kondisi_penyerta = str(scenario.get("kondisi_penyerta") or "").strip().lower()
    has_specific_comorbidity = bool(
        kondisi_penyerta and kondisi_penyerta not in ("tidak ada", "-", "none", "nihil")
    )

    need_weight = (
        "pediatri" in kategori_khusus
        or "indeks_terapi_sempit" in kategori_khusus
        or kategori_usia in ("balita", "anak-anak", "anak")
    )
    is_female = "perempuan" in jenis_kelamin or "wanita" in jenis_kelamin
    need_pregnancy = (
        "ibu_hamil_menyusui" in kategori_khusus
        or (is_female and kategori_usia in ("remaja", "dewasa"))
    )
    need_specific_comorbidity = has_specific_comorbidity or "gangguan_fungsi_organ" in kategori_khusus

    return {
        "berat_badan": need_weight,
        "hamil_menyusui": need_pregnancy,
        "penyakit_penyerta_spesifik": need_specific_comorbidity,
    }


def _build_acute_rx_prompt_guidance(scenario: dict[str, Any]) -> str:
    cond = _resolve_acute_rx_conditionals(scenario)
    bb_status = (
        "WAJIB/RELEVAN (pasien pediatri atau obat indeks terapi sempit/berbasis mg/kgBB)"
        if cond["berat_badan"]
        else "TIDAK WAJIB (pasien dewasa dengan dosis standar — JANGAN dikritik/dipenalti bila tidak ditanyakan)"
    )
    hamil_status = (
        "WAJIB/RELEVAN (pasien wanita usia subur / kategori ibu hamil-menyusui)"
        if cond["hamil_menyusui"]
        else "TIDAK WAJIB (bukan wanita usia subur — JANGAN dikritik/dipenalti bila tidak ditanyakan)"
    )
    penyerta_status = (
        "RELEVAN secara spesifik terhadap kontraindikasi langsung obat pada resep"
        if cond["penyakit_penyerta_spesifik"]
        else "Cukup tanya kondisi penyerta yang berkontraindikasi langsung dengan obat di resep saja (tidak perlu riwayat penyakit luas)"
    )
    return (
        "\n[PANDUAN PENILAIAN KHUSUS RESEP AKUT]\n"
        "- Pembukaan Sesi: Tidak ada kalimat pembuka pasien; apoteker (mahasiswa) yang membuka percakapan terlebih dahulu.\n"
        "- Verifikasi Identitas: Cukup memverifikasi NAMA LENGKAP pasien saja.\n"
        "- Penggalian yang DIHILANGKAN/DIKURANGI (JANGAN dipenalti atau dijadikan area perbaikan bila tidak ditanyakan):\n"
        "  1) Anamnesis keluhan mendalam ala WWHAM (onset, keparahan, pemicu) — pasien sudah didiagnosis dokter; cukup konfirmasi singkat lewat Three Prime Questions.\n"
        "  2) Pertanyaan 'obat apa yang sudah dicoba sebelumnya' — cukup fokus pada obat lain/suplemen yang sedang diminum bersamaan untuk cek interaksi/duplikasi.\n"
        "  3) Berat badan pada pasien dewasa dosis standar.\n"
        "- Poin Penggalian Kondisional pada Skenario Ini:\n"
        f"  * Berat Badan: {bb_status}.\n"
        f"  * Status Hamil/Menyusui: {hamil_status}.\n"
        f"  * Penyakit Penyerta Spesifik: {penyerta_status}.\n"
    )


_SPECIAL_DEVICE_RE = re.compile(
    r"\b(?:insulin|pen\b|flexpen|novorapid|lantus|levemir|inhaler|turbuhaler|diskus|accuhaler|"
    r"respimat|handihaler|nebule|nebulizer|tetes\s+(?:mata|telinga|hidung)|salep\s+mata|"
    r"sirup\s+kering|suspensi|suppositoria|ovula|patch|transdermal|spuit|suntik)\b",
    re.IGNORECASE,
)
_LEFTOVER_MEDS_RE = re.compile(
    r"\b(?:obat\s+sisa|sisa\s+obat|kedaluwarsa|kadaluarsa|expired|menumpuk|tidak\s+terpakai|buang\s+obat|disposal)\b",
    re.IGNORECASE,
)


def _resolve_chronic_rx_conditionals(scenario: dict[str, Any]) -> dict[str, Any]:
    """Tentukan kondisi penggalian & edukasi adaptif pada skenario Resep Kronis."""
    klinis = scenario.get("data_klinis_khusus") if isinstance(scenario.get("data_klinis_khusus"), dict) else {}
    rk = klinis.get("resep_kronis") if isinstance(klinis.get("resep_kronis"), dict) else {}

    status_resep = str(rk.get("status_resep") or "").strip().lower()
    is_pure_refill = "pasien baru" not in status_resep and "resep baru" not in status_resep

    drug_context = " ".join(
        str(x or "")
        for x in (
            scenario.get("judul"),
            rk.get("obat_utama"),
            rk.get("dosis_sediaan"),
            rk.get("aturan_pakai"),
            rk.get("penyimpanan"),
        )
    )
    leftover_context = " ".join(
        str(x or "")
        for x in (
            scenario.get("kalimat_pembuka"),
            rk.get("adherence"),
            rk.get("mandiri"),
            json.dumps(scenario.get("konfigurasi_pemicu") or {}, ensure_ascii=False),
        )
    )
    has_special_device = bool(_SPECIAL_DEVICE_RE.search(drug_context))
    has_leftover_meds = bool(_LEFTOVER_MEDS_RE.search(leftover_context))
    need_bud_disposal = has_special_device or has_leftover_meds

    relevant_lifestyle: list[str] = []
    if str(rk.get("diet") or "").strip():
        relevant_lifestyle.append("pola makan/diet")
    if str(rk.get("aktivitas") or "").strip():
        relevant_lifestyle.append("aktivitas fisik/olahraga")
    if str(rk.get("kebiasaan") or "").strip():
        relevant_lifestyle.append("kebiasaan gaya hidup terkait skenario")

    return {
        "is_pure_refill": is_pure_refill,
        "has_special_device": has_special_device,
        "has_leftover_meds": has_leftover_meds,
        "need_bud_disposal": need_bud_disposal,
        "relevant_lifestyle": relevant_lifestyle,
    }


def _build_chronic_rx_prompt_guidance(scenario: dict[str, Any]) -> str:
    cond = _resolve_chronic_rx_conditionals(scenario)
    alergi_note = (
        "Tetap dipertahankan sebagai konfirmasi singkat (tercantum di Formulir 7 Dokumentasi), "
        "tetapi JANGAN dijadikan penalti kesalahan kritis jika terlewat pada murni refill/tebus ulang obat lama yang sama."
        if cond["is_pure_refill"]
        else "Konfirmasi riwayat alergi obat tetap relevan karena status kunjungan memuat resep baru."
    )
    if cond["relevant_lifestyle"]:
        lifestyle_note = (
            f"Fokus HANYA pada aspek yang relevan dengan skenario/hambatan pasien "
            f"({', '.join(cond['relevant_lifestyle'])}) — JANGAN menuntut borongan semua topik (diet, olahraga, rokok, alkohol, tidur) sekaligus."
        )
    else:
        lifestyle_note = (
            "Fokus pada 1–2 aspek gaya hidup & target terapi yang relevan dengan kondisi/hambatan pasien — "
            "JANGAN menuntut semua topik (diet, olahraga, rokok, alkohol, tidur) muncul bersamaan."
        )
    bud_note = (
        "WAJIB/RELEVAN (skenario memuat special devices seperti insulin pen/inhaler atau terdapat obat sisa/kedaluwarsa)."
        if cond["need_bud_disposal"]
        else "TIDAK WAJIB (obat rutin standar tanpa special devices/obat sisa — JANGAN dipenalti atau dikritik bila tidak membahas BUD/pembuangan sisa obat)."
    )
    return (
        "\n[PANDUAN PENILAIAN KHUSUS RESEP KRONIS]\n"
        "- Penggalian Awal / Baseline (B-1): FLEKSIBEL — terima dua-duanya! SAH bila mahasiswa memakai 3PQ klasik "
        "('Apa yang dokter jelaskan...') MAUPUN pertanyaan evaluasi refill ('Selama ini bagaimana cara minumnya di rumah, bagaimana hasil kontrolnya, ada kendala?').\n"
        f"- Riwayat Alergi: {alergi_note}\n"
        "- Aturan Pakai Obat: TIDAK wajib membacakan ulang seluruh aturan pakai dari nol; cukup konfirmasi singkat atau "
        "koreksi bagian yang keliru berdasarkan kebiasaan minum pasien di rumah, DITAMBAH penegasan bahwa obat rutin tidak boleh dihentikan sendiri meski merasa sehat.\n"
        f"- Gaya Hidup & Target Terapi: {lifestyle_note}\n"
        "- Penyimpanan, BUD, & Pembuangan Obat:\n"
        "  * Cara penyimpanan obat: TETAP WAJIB.\n"
        f"  * BUD & pembuangan sisa obat (disposal): {bud_note}\n"
    )


def _extract_kunci_konten(scenario: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Mendukung format Wizard ({'butir': [...]}) maupun format dict lama ({'K-01': {...}})."""
    raw = scenario.get("kunci_konten") or {}
    result: dict[str, dict[str, Any]] = {}

    if isinstance(raw, dict) and isinstance(raw.get("butir"), list):
        for idx, entry in enumerate(raw["butir"], start=1):
            if not isinstance(entry, dict):
                continue
            item_id = str(entry.get("id") or f"K-{idx:02d}").strip()
            result[item_id] = {
                "id": item_id,
                "kategori": str(entry.get("kategori") or "Prosedur"),
                "nama_butir": str(entry.get("butir") or entry.get("nama_butir") or item_id),
                "bobot": float(entry.get("bobot") or 1),
                "syarat_berlaku": str(entry.get("syarat_berlaku") or "Selalu berlaku"),
                "wajib": entry.get("komponen") or entry.get("wajib") or [],
                "alternatif_diterima": entry.get("alternatif") or entry.get("alternatif_diterima") or [],
                "keliru_atau_tidak_aman": entry.get("keliru") or entry.get("keliru_atau_tidak_aman") or [],
                "rujukan": str(entry.get("rujukan") or ""),
            }
    elif isinstance(raw, dict):
        for item_id, entry in raw.items():
            if not isinstance(entry, dict):
                continue
            result[str(item_id)] = {
                "id": str(item_id),
                "kategori": str(entry.get("kategori") or "Prosedur"),
                "nama_butir": str(entry.get("nama_butir") or entry.get("butir") or item_id),
                "bobot": float(entry.get("bobot") or 1),
                "syarat_berlaku": str(entry.get("syarat_berlaku") or "Selalu berlaku"),
                "wajib": entry.get("wajib") or entry.get("komponen") or [],
                "alternatif_diterima": entry.get("alternatif_diterima") or entry.get("alternatif") or [],
                "keliru_atau_tidak_aman": entry.get("keliru_atau_tidak_aman") or entry.get("keliru") or [],
                "rujukan": str(entry.get("rujukan") or ""),
            }

    # Fallback deterministik jika skenario belum mendefinisikan butir kunci_konten secara eksplisit
    if not result:
        memuat_ddi = bool(scenario.get("memuat_ddi")) or _has_meaningful_json(scenario.get("interaksi_ditanam"))
        case_cat, _ = get_adaptive_criteria_guide(scenario.get("jenis"))
        if case_cat == "akut":
            cond = _resolve_acute_rx_conditionals(scenario)
            skrining_wajib = [
                "Menanyakan riwayat alergi obat",
                "Menanyakan obat lain/suplemen yang sedang diminum bersamaan (cek interaksi atau duplikasi)",
            ]
            if cond["berat_badan"]:
                skrining_wajib.append("Menanyakan berat badan pasien (pediatri / dosis berbasis mg/kgBB / indeks terapi sempit)")
            if cond["hamil_menyusui"]:
                skrining_wajib.append("Menanyakan status kehamilan atau menyusui")
            if cond["penyakit_penyerta_spesifik"]:
                skrining_wajib.append("Menanyakan kondisi penyerta spesifik yang berkontraindikasi langsung dengan obat pada resep")

            result["K-01"] = {
                "id": "K-01",
                "kategori": "Prosedur",
                "nama_butir": "Verifikasi Nama Lengkap Pasien & Three Prime Questions (3PQ)",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Memverifikasi nama lengkap pasien",
                    "Menggali pemahaman awal melalui Three Prime Questions (kegunaan, cara pakai, dan harapan dari dokter)",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-02"] = {
                "id": "K-02",
                "kategori": "Prosedur",
                "nama_butir": "Skrining Alergi, Obat Bersamaan, dan Kondisi Kondisional Relevan",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": skrining_wajib,
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-03"] = {
                "id": "K-03",
                "kategori": "Kelengkapan Informasi",
                "nama_butir": "Ketepatan Aturan Pakai, Dosis, Interval, Durasi, Efek Samping, dan Penyimpanan",
                "bobot": 3.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Menyampaikan dosis, frekuensi/interval, cara minum, dan durasi terapi dengan benar",
                    "Menyampaikan efek samping penting/tanda bahaya serta penyimpanan obat",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-04"] = {
                "id": "K-04",
                "kategori": "Prosedur",
                "nama_butir": "Verifikasi Pemahaman (Teach-Back) & Rencana Kontrol Ulang",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Meminta pasien mengulang informasi penting dengan kata sendiri (teach-back)",
                    "Menyampaikan kapan harus kontrol ulang bila gejala tidak membaik atau muncul efek samping",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
        elif case_cat == "kronis":
            cond_k = _resolve_chronic_rx_conditionals(scenario)
            penyimpanan_wajib = [
                "Menyampaikan cara penyimpanan obat yang benar",
                "Menyampaikan tanda bahaya / efek samping penting dan jadwal kontrol/tebus ulang",
            ]
            if cond_k["need_bud_disposal"]:
                penyimpanan_wajib.append(
                    "Menyampaikan Beyond Use Date (BUD) dan/atau cara pembuangan sisa obat (special devices / obat sisa)"
                )

            result["K-01"] = {
                "id": "K-01",
                "kategori": "Prosedur",
                "nama_butir": "Evaluasi Terapi Rutin / 3PQ Fleksibel, Konfirmasi Alergi, & Obat Penyerta",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Menggali pemahaman/pengalaman terapi rutin (sah memakai 3PQ klasik maupun evaluasi refill: cara minum di rumah, hasil kontrol, kendala)",
                    "Konfirmasi singkat riwayat alergi obat dan obat lain/suplemen/herbal yang dikonsumsi",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-02"] = {
                "id": "K-02",
                "kategori": "Kelengkapan Informasi",
                "nama_butir": "Konfirmasi/Koreksi Aturan Pakai, Kepatuhan, & Edukasi Gaya Hidup Terarah",
                "bobot": 3.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Mengonfirmasi singkat atau mengoreksi bagian aturan pakai yang keliru berdasarkan kebiasaan pasien di rumah",
                    "Menegaskan obat rutin tidak boleh dihentikan sendiri meski merasa sehat serta menyepakati strategi kepatuhan",
                    "Memberikan edukasi gaya hidup/target terapi yang relevan dengan hambatan skenario (tidak harus semua aspek sekaligus)",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-03"] = {
                "id": "K-03",
                "kategori": "Kelengkapan Informasi",
                "nama_butir": "Penyimpanan Obat, Pemantauan/Tanda Bahaya, & Batas Simpan (BUD) / Pembuangan Obat",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": penyimpanan_wajib,
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-04"] = {
                "id": "K-04",
                "kategori": "Prosedur",
                "nama_butir": "Verifikasi Pemahaman (Teach-Back) & Rencana Pemantauan/Kontrol Rutin",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [
                    "Meminta pasien mengulang poin penting dengan kata sendiri (teach-back)",
                    "Menyepakati jadwal pemantauan berkala dan kontrol/tebus ulang",
                ],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
        else:
            result["K-01"] = {
                "id": "K-01",
                "kategori": "Prosedur",
                "nama_butir": "Penggalian Identitas, Keluhan, Alergi, dan Obat Penyerta",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": ["Menggali keluhan/kondisi pasien", "Menanyakan riwayat alergi obat atau obat lain yang dikonsumsi"],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-02"] = {
                "id": "K-02",
                "kategori": "Prosedur",
                "nama_butir": "Verifikasi Pemahaman (Teach-Back) & Rencana Tindak Lanjut",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": ["Memastikan pemahaman pasien", "Menyampaikan kapan harus kontrol/kembali ke dokter"],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-03"] = {
                "id": "K-03",
                "kategori": "Kelengkapan Informasi",
                "nama_butir": "Ketepatan Terapi, Dosis, Aturan Pakai, dan Cara Penggunaan Obat",
                "bobot": 3.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": ["Menyampaikan dosis dan frekuensi dengan benar", "Menyampaikan cara pakai/durasi terapi yang tepat"],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
            result["K-04"] = {
                "id": "K-04",
                "kategori": "Kelengkapan Informasi",
                "nama_butir": "Edukasi Efek Samping, Penyimpanan Obat, dan Tanda Bahaya (Red Flags)",
                "bobot": 2.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": ["Menyebutkan efek samping/tanda bahaya yang perlu diwaspadai", "Menyebutkan cara penyimpanan atau edukasi non-farmakologi"],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }
        if memuat_ddi:
            interaksi = str(scenario.get("interaksi_ditanam") or "Interaksi obat atau kontraindikasi pada kasus")
            result["K-05"] = {
                "id": "K-05",
                "kategori": "Penanganan Interaksi Obat (DDI)",
                "nama_butir": "Identifikasi dan Solusi Keamanan Terapi / DDI",
                "bobot": 3.0,
                "syarat_berlaku": "Selalu berlaku",
                "wajib": [f"Mengidentifikasi dan menangani {interaksi} secara aman"],
                "alternatif_diterima": [],
                "keliru_atau_tidak_aman": [],
                "rujukan": "",
            }

    return result


def _extract_kesalahan_kritis(scenario: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Mendukung format Wizard ({'butir': [...]}) maupun format dict lama ({'KK-01': {...}})."""
    raw = scenario.get("kesalahan_kritis") or {}
    result: dict[str, dict[str, Any]] = {}

    if isinstance(raw, dict) and isinstance(raw.get("butir"), list):
        for idx, entry in enumerate(raw["butir"], start=1):
            if not isinstance(entry, dict):
                continue
            kk_id = str(entry.get("id") or f"KK-{idx:02d}").strip()
            gagal = bool(entry.get("gagal", False))
            raw_pen = entry.get("poin") if entry.get("poin") is not None else entry.get("penalti")
            penalti_val = 100.0 if gagal else (25.0 if raw_pen is None else float(raw_pen))
            raw_maks_koreksi = entry.get("koreksi_maks_giliran")
            maks_koreksi = 2 if raw_maks_koreksi is None else max(0, int(raw_maks_koreksi))
            raw_dampak = str(entry.get("dampak_butir_terkait") or "gugurkan").strip().lower()
            dampak_butir = "turunkan_parsial" if raw_dampak == "turunkan_parsial" else "gugurkan"
            result[kk_id] = {
                "id": kk_id,
                "judul": str(entry.get("judul") or kk_id),
                "kategori": str(entry.get("kategori") or ("Global (Seluruh Nilai)" if gagal else "Prosedur")),
                "gagal": gagal,
                "penalti": penalti_val,
                "deskripsi": str(entry.get("deskripsi") or ""),
                "kriteria": str(entry.get("kriteria") or entry.get("dianggap_terjadi_bila") or ""),
                "bisa_dikoreksi": False if gagal else bool(entry.get("koreksi", entry.get("bisa_dikoreksi", True))),
                "koreksi_maks_giliran": maks_koreksi,
                "butir_terkait": list(entry.get("butir_terkait") or []),
                "dampak_butir_terkait": dampak_butir,
            }
    elif isinstance(raw, dict):
        for kk_id, entry in raw.items():
            if not isinstance(entry, dict):
                continue
            gagal = bool(entry.get("gagal", False))
            raw_pen = entry.get("penalti") if entry.get("penalti") is not None else entry.get("poin")
            penalti_val = 100.0 if gagal else (25.0 if raw_pen is None else float(raw_pen))
            raw_maks_koreksi = entry.get("koreksi_maks_giliran")
            maks_koreksi = 2 if raw_maks_koreksi is None else max(0, int(raw_maks_koreksi))
            raw_dampak = str(entry.get("dampak_butir_terkait") or "gugurkan").strip().lower()
            dampak_butir = "turunkan_parsial" if raw_dampak == "turunkan_parsial" else "gugurkan"
            result[str(kk_id)] = {
                "id": str(kk_id),
                "judul": str(entry.get("judul") or entry.get("nama") or kk_id),
                "kategori": str(entry.get("kategori_dikenai_penalti") or entry.get("kategori") or "Prosedur"),
                "gagal": gagal,
                "penalti": penalti_val,
                "deskripsi": str(entry.get("deskripsi") or ""),
                "kriteria": str(entry.get("dianggap_terjadi_bila") or entry.get("kriteria") or ""),
                "bisa_dikoreksi": False if gagal else bool(entry.get("bisa_dikoreksi", entry.get("koreksi", True))),
                "koreksi_maks_giliran": maks_koreksi,
                "butir_terkait": list(entry.get("butir_terkait") or []),
                "dampak_butir_terkait": dampak_butir,
            }

    return result


def _resolve_weights(scenario: dict[str, Any]) -> tuple[float, float]:
    """Ambil bobot komunikasi & konten dari skenario (default 20% / 80% sesuai rubrik bila belum diset)."""
    raw_kom = scenario.get("bobot_komunikasi")
    raw_kon = scenario.get("bobot_konten")
    try:
        if raw_kom is not None and float(raw_kom) > 0:
            kom = float(raw_kom)
            if raw_kon is not None and float(raw_kon) > 0:
                kon = float(raw_kon)
            else:
                kon = (1.0 - kom) if kom <= 1.0 else (100.0 - kom)
            total = kom + kon
            if total > 0 and kon >= 0:
                return round(kom / total, 4), round(kon / total, 4)
    except (TypeError, ValueError):
        pass
    return 0.20, 0.80


def _parse_json_response(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").strip()
    if not text:
        return {}
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, flags=re.DOTALL)
        if match:
            try:
                parsed = json.loads(match.group(0))
                return parsed if isinstance(parsed, dict) else {}
            except json.JSONDecodeError:
                return {}
        return {}


class GeminiEvaluationJudge:
    """Wrapper Gemini JSON structured output dengan fallback otomatis lintas model Flash."""

    def __init__(self, model_name: str | None = None, timeout_seconds: float = 45.0) -> None:
        http_options = (
            types.HttpOptions(api_version="v1beta")
            if hasattr(types, "HttpOptions")
            else None
        )
        client_kwargs: dict[str, object] = {"api_key": settings.GEMINI_API_KEY}
        if http_options is not None:
            client_kwargs["http_options"] = http_options
        self.client = genai.Client(**client_kwargs)  # type: ignore[arg-type]
        primary = model_name or getattr(settings, "GEMINI_MODEL", "gemini-3.5-flash-lite")
        self.models = _dedupe_models(primary, FLASH_FALLBACK_MODELS)
        self.timeout_seconds = max(5.0, float(timeout_seconds))

    async def generate_json(self, prompt: str, *, fitur: str = "Evaluasi Rapor") -> tuple[dict[str, Any], str]:
        last_error: Exception | None = None
        for idx, candidate_model in enumerate(self.models):
            attempt_start = time.perf_counter()
            logger.info(
                "[DEBUG-EVALUASI] Mulai percobaan %d/%d | fitur=%s | model=%s",
                idx + 1,
                len(self.models),
                fitur,
                candidate_model,
            )
            config = types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.0,
            )
            try:
                response = await asyncio.wait_for(
                    self.client.aio.models.generate_content(
                        model=candidate_model,
                        contents=prompt,
                        config=config,
                    ),
                    timeout=self.timeout_seconds,
                )
                parsed = _parse_json_response(getattr(response, "text", "") or "")
                if parsed:
                    elapsed_ms = elapsed_ms_since(attempt_start)
                    logger.info(
                        "[DEBUG-EVALUASI] BERHASIL | fitur=%s | model=%s | waktu=%.0f ms",
                        fitur,
                        candidate_model,
                        elapsed_ms,
                    )
                    log_provider_latency(
                        "GEMINI",
                        elapsed_ms,
                        status="OK",
                        fitur=fitur,
                        model=candidate_model,
                    )
                    return parsed, candidate_model
                raise RuntimeError(f"Respons JSON dari model '{candidate_model}' kosong atau tidak valid.")
            except Exception as exc:
                if _is_thinking_config_error(exc):
                    try:
                        response = await asyncio.wait_for(
                            self.client.aio.models.generate_content(
                                model=candidate_model,
                                contents=prompt,
                                config=types.GenerateContentConfig(temperature=0.0),
                            ),
                            timeout=self.timeout_seconds,
                        )
                        parsed = _parse_json_response(getattr(response, "text", "") or "")
                        if parsed:
                            log_provider_latency(
                                "GEMINI",
                                elapsed_ms_since(attempt_start),
                                status="OK",
                                fitur=fitur,
                                model=candidate_model,
                            )
                            return parsed, candidate_model
                    except Exception as retry_exc:
                        exc = retry_exc

                if _should_fallback_model(exc) or isinstance(exc, RuntimeError):
                    last_error = exc
                    log_provider_latency(
                        "GEMINI",
                        elapsed_ms_since(attempt_start),
                        status="TIMEOUT" if isinstance(exc, asyncio.TimeoutError) else f"ERROR ({type(exc).__name__})",
                        level="warning",
                        fitur=fitur,
                        model=candidate_model,
                    )
                    next_model = self.models[idx + 1] if idx + 1 < len(self.models) else None
                    logger.warning(
                        "Evaluator Gemini '%s' gagal (%s). %s",
                        candidate_model,
                        exc,
                        f"Pindah ke '{next_model}'." if next_model else "Tidak ada model cadangan tersisa.",
                    )
                    continue
                raise

        raise RuntimeError(
            f"Semua model Gemini evaluator gagal ({', '.join(self.models)}): {last_error}"
        ) from last_error


def _format_vocal_context_for_prompt(vocal_result: dict[str, Any] | None) -> str:
    if not vocal_result or not vocal_result.get("layak_tampil_vokal"):
        return "Tidak ada data audio vokal yang memenuhi syarat pada sesi ini (mode teks atau audio terlalu singkat)."

    baseline = vocal_result.get("baseline_sesi")
    raw_entries = vocal_result.get("data_pengamatan_vokal") or []
    giliran_ringkas = [
        {
            "kode_giliran": item.get("kode_giliran"),
            "rentang_waktu": item.get("rentang_waktu"),
            "status_data": item.get("status_data"),
            "kutipan": item.get("kutipan"),
            "laju_bicara_sps": item.get("laju_bicara_sps"),
            "rasio_laju_bicara": item.get("rasio_laju_bicara"),
            "nada_rata_rata_hz": item.get("nada_rata_rata_hz"),
            "rasio_nada": item.get("rasio_nada"),
            "energi_rata_rata": item.get("energi_rata_rata"),
            "rasio_energi": item.get("rasio_energi"),
        }
        for item in raw_entries
        if isinstance(item, dict) and item.get("tipe") == "giliran"
    ]
    payload = {
        "layak_tampil_vokal": True,
        "baseline_sesi": baseline,
        "giliran": giliran_ringkas,
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _build_clinical_and_pact_prompt(
    *,
    scenario: dict[str, Any],
    butir_aktif: dict[str, dict[str, Any]],
    kesalahan_kritis: dict[str, dict[str, Any]],
    transcript_text: str,
    detail_pemicu: dict[str, Any] | None = None,
    vocal_result: dict[str, Any] | None = None,
    jargon_terdeteksi: list[dict[str, Any]] | None = None,
) -> str:
    profil = scenario.get("profil_pasien") or {}
    pemicu = scenario.get("konfigurasi_pemicu") or {}
    klinis = scenario.get("data_klinis_khusus") or {}
    vocal_context_str = _format_vocal_context_for_prompt(vocal_result)
    case_category, adaptive = get_adaptive_criteria_guide(scenario.get("jenis"))

    pemicu_items = (detail_pemicu or {}).get("items") if isinstance(detail_pemicu, dict) else []
    ik_targets = [
        {
            "kode_pemicu": it.get("kode"),
            "kutipan_pasien": it.get("kutipan_pasien"),
            "jendela_giliran_mahasiswa": it.get("kode_giliran_mahasiswa") or [],
        }
        for it in (pemicu_items or [])
        if isinstance(it, dict) and it.get("kategori") == "informasi_kunci" and it.get("sudah_dimunculkan")
    ]
    cue_targets = [
        {
            "kode_pemicu": it.get("kode"),
            "jenis": it.get("mode"),
            "kutipan_pasien": it.get("kutipan_pasien"),
            "jendela_giliran_mahasiswa": it.get("kode_giliran_mahasiswa") or [],
        }
        for it in (pemicu_items or [])
        if isinstance(it, dict) and it.get("kategori") == "cue" and it.get("sudah_dimunculkan")
    ]
    jargon_targets = [
        {
            "istilah": item.get("istilah"),
            "kode_giliran": item.get("kode_giliran"),
            "kutipan_giliran": item.get("kutipan"),
        }
        for item in (jargon_terdeteksi or [])
        if isinstance(item, dict) and item.get("istilah")
    ]

    category_guidance = (
        _build_acute_rx_prompt_guidance(scenario)
        if case_category == "akut"
        else (_build_chronic_rx_prompt_guidance(scenario) if case_category == "kronis" else "")
    )

    return f"""Anda adalah ekstraktor bukti objektif OSCE KIE Farmasi Klinis pada sistem VIKIE.
Tugas Anda HANYA mengekstrak bukti semantik (klaim `terpenuhi`/`terjadi`, `kode_giliran`, dan `kutipan` persis ucapan MAHASISWA) sesuai Rubrik PaCT VIKIE, Kunci Konten Klinis, Kesalahan Kritis, serta menyusun Umpan Balik Kualitatif dan Narasi Pengamatan Vokal Deskriptif (non-penalti) dalam SATU respons JSON murni.
JANGAN menghitung skor numerik untuk Komunikasi PaCT — backend Python akan memverifikasi setiap kutipan & jendela giliran, menjalankan guardrails, dan menghitung skor secara deterministik.

[KONTEKS SKENARIO]
Judul: {scenario.get("judul") or "-"}
Jenis Kasus: {scenario.get("jenis") or "swamedikasi"} (Kategori Adaptif PaCT: {case_category})
Profil Pasien: {json.dumps(profil, ensure_ascii=False)}
Riwayat Alergi: {scenario.get("riwayat_alergi") or "Tidak ada"}
Obat Lain / Suplemen: {json.dumps(scenario.get("obat_lain_suplemen") or [], ensure_ascii=False)}
Kondisi Penyerta: {scenario.get("kondisi_penyerta") or "Tidak ada"}
Interaksi Ditanam (DDI): {scenario.get("interaksi_ditanam") or "Tidak ada"}
Data Klinis Khusus: {json.dumps(klinis, ensure_ascii=False)}
Pemicu Skenario (Info Kunci / Cue / Probe): {json.dumps(pemicu, ensure_ascii=False)}
{category_guidance}
[DAFTAR KEJADIAN PEMICU YANG MUNCUL DI TRANSKRIP]
Informasi Kunci muncul (untuk Tool B): {json.dumps(ik_targets, ensure_ascii=False)}
Isyarat Emosi muncul (untuk Tool C): {json.dumps(cue_targets, ensure_ascii=False)}

[DAFTAR ISTILAH MEDIS / JARGON TERDETEKSI DI TRANSKRIP (UNTUK TOOL E-4)]
{json.dumps(jargon_targets, ensure_ascii=False)}

[KUNCI KONTEN KLINIS AKTIF]
{json.dumps(butir_aktif, indent=2, ensure_ascii=False)}

[DAFTAR KESALAHAN KRITIS]
{json.dumps(kesalahan_kritis, indent=2, ensure_ascii=False)}

[TRANSKRIP PERCAKAPAN]
{transcript_text}

[DATA PENGAMATAN VOKAL INTRA-SESI (OBSERVASIONAL / NON-PENALTI)]
{vocal_context_str}

INSTRUKSI WAJIB:
1. **Klasifikasi Bukti Komunikasi PaCT ("pact_klasifikasi") — HYBRID ADAPTIF KATEGORI `{case_category.upper()}` (OPSI 2 TOOL A)**:
   Setiap kriteria wajib mencantumkan `"terpenuhi"` (true/false), `"kode_giliran"` (misal "MHS-01" atau null), `"kutipan"` (kutipan persis ucapan MAHASISWA minimal 2 kata dari `kode_giliran` tersebut, kosongkan "" jika false), `"alasan"` (1 kalimat ringkas dengan bahasa Indonesia sederhana yang mudah dipahami mahasiswa & dosen tanpa istilah teknis/kode internal).
   - **Tool A (`tool_a`) — Membangun Koneksi — Periksa tahap pembukaan (maksimal 4 giliran valid pertama mahasiswa, sebelum giliran rekomendasi/edukasi obat pertama)**:
     * `A-1` (Sapaan & Rapport): menyapa pasien dengan hangat dan panggilan yang sopan (menyebutkan nama/peran apoteker menjadi penguat, bukan syarat gugur).
     * `A-2` ({adaptive["A-2"]["parameter"]}): {adaptive["A-2"]["deskripsi"]}
     * `A-3` ({adaptive["A-3"]["parameter"]}): {adaptive["A-3"]["deskripsi"]}
     * `A-4` (Kesepakatan Agenda): memastikan agenda sesuai kebutuhan pasien atau menanyakan hal lain yang ingin dibahas.
     * `kontraproduktif`: terjadi=true bila langsung memberi instruksi/rekomendasi obat di giliran 1 tanpa menyapa, atau memaksakan agenda sepihak yang menutup pembicaraan.
   - **Tool B (`tool_b`) — Perspektif Pasien — Array per `kode_pemicu` pada [Informasi Kunci muncul]**:
     WAJIB ambil `kode_giliran` dan `kutipan` HANYA dari `jendela_giliran_mahasiswa` milik `kode_pemicu` terkait:
     * `B-1` ({adaptive["B-1"]["parameter"]}): {adaptive["B-1"]["deskripsi"]}
     * `B-2` (Parafrase): mengulang isi informasi/perspektif pasien dengan kata sendiri (bukan sekadar pengulangan harfiah/verbatim).
     * `B-3` (Tanpa Menghakimi / Bebas Asumsi): menanggapi informasi, kebiasaan, atau keyakinan pasien tanpa menyalahkan, menggurui, atau berasumsi (abaikan atau menghakimi -> false).
     * `B-4` (Validasi & Integrasi Perspektif): memastikan pemahaman apoteker sudah benar ATAU mengakui bagaimana perspektif pasien memengaruhi pembahasan/rencana.
     * `kontraproduktif`: terjadi=true bila menyalahkan, meremehkan, atau menghakimi kebiasaan/informasi pasien (mis. "Kenapa baru bilang sekarang?").
   - **Tool C (`tool_c`) — Respons Empatik — Array per `kode_pemicu` pada [Isyarat Emosi muncul]**:
     WAJIB ambil `kode_giliran` dan `kutipan` HANYA dari `jendela_giliran_mahasiswa` milik `kode_pemicu` terkait:
     * `C-1` (Menanggapi Isyarat Emosi): merujuk pada perasaan pasien (bukan sekadar backchannel seperti "iya"/"hmm" dan tidak mengalihkan topik).
     * `C-2` (Menyebut Emosi): menyebut perasaan pasien secara eksplisit sebagai bentuk pengakuan (bukan penyangkalan).
     * `C-3` (Validasi Emosi): mengakui bahwa perasaan pasien wajar/dapat dipahami dengan kata sendiri.
     * `C-4` (Tindak Lanjut & Dukungan): mengundang pasien bercerita lebih lanjut ATAU menawarkan penenangan/dukungan verbal.
     * `kontraproduktif`: terjadi=true bila menyangkal atau meremehkan perasaan pasien (mis. "Tidak usah takut").
   - **Tool D (`tool_d`) — Edukasi Kolaboratif — Periksa mulai dari giliran pertama rekomendasi/informasi obat hingga akhir sesi**:
     * `ada_rekomendasi_obat`: true jika mahasiswa pernah menyampaikan rekomendasi/aturan/informasi obat, else false.
     * `kode_giliran_rekomendasi_pertama`: kode giliran pertama saat mahasiswa BENAR-BENAR mulai memberikan rekomendasi obat, dosis, atau instruksi/edukasi aturan pakai (mis. "MHS-06") atau null. JANGAN menandai giliran pembukaan yang sekadar menyapa atau mengakui resep/tebus ulang (mis. "Selamat pagi Bu, ini resep amoksisilinnya ya...") sebagai `kode_giliran_rekomendasi_pertama`.
     * `D-1` (Rasionalisasi Terapi): menyebutkan alasan atau manfaat di balik rekomendasi/instruksi obat yang dikaitkan dengan kondisi pasien.
     * `D-2` ({adaptive["D-2"]["parameter"]}): {adaptive["D-2"]["deskripsi"]}
     * `D-3` (Verifikasi Pemahaman / Teach-Back): meminta pasien mengulang/menjelaskan kembali informasi penting dengan kata sendiri (gaya bahasa santai/alami diperbolehkan, mis. "Coba Bu, nanti di rumah kira-kira diminumnya gimana aja?"; tetapi pertanyaan tertutup semata seperti "Paham ya?" atau "Sudah jelas?" BUKAN teach-back -> false).
     * `D-4` ({adaptive["D-4"]["parameter"]}): {adaptive["D-4"]["deskripsi"]} (WAJIB mencakup undangan bertanya DAN tindak lanjut sesuai kategori).
     * `kontraproduktif`: terjadi=true bila memaksa pasien atau menutup ruang diskusi (mis. "Pokoknya minum saja, tidak perlu tanya-tanya").
   - **Tool E (`tool_e`) — Komunikasi Efektif — Ekstraksi Bukti untuk E-1, E-2, E-3, E-4, & Kontraproduktif**:
     * `transisi`: array `{{"kode_giliran": "MHS-XX", "kutipan": "..."}}` untuk setiap kalimat penanda peralihan topik (minimal 2 transisi sah untuk E-1).
     * `pertanyaan_menggiring`: array `{{"kode_giliran": "MHS-XX", "kutipan": "...", "alasan": "..."}}` HANYA untuk pertanyaan yang mengarahkan jawaban tertentu (mis. "Bapak tidak alergi, kan?", "Obatnya diminum teratur, ya?"). Kosongkan `[]` jika tidak ada.
     * `pertanyaan_bertumpuk`: array `{{"kode_giliran": "MHS-XX", "topik_berbeda": ["topik 1", "topik 2"], "kutipan": "..."}}` HANYA untuk giliran mahasiswa yang menumpuk >= 2 pertanyaan dengan topik berbeda sekaligus dalam satu giliran (bukan klarifikasi ulang atas 1 topik yang sama). Kosongkan `[]` jika tidak ada.
     * `penjelasan_jargon`: array `{{"istilah": "...", "dijelaskan_kontekstual": true/false, "kode_giliran": "MHS-XX", "kutipan": "..."}}` untuk SETIAP istilah pada [DAFTAR ISTILAH MEDIS / JARGON TERDETEKSI DI TRANSKRIP]. Isi `dijelaskan_kontekstual: true` beserta `kode_giliran` & `kutipan` penjelasannya jika mahasiswa menjelaskan maksud istilah tersebut dengan bahasa awam/kontekstual pada giliran yang sama atau berdekatan. Kosongkan `[]` jika daftar jargon kosong.
     * `kontraproduktif`: terjadi=true bila mengeluarkan kalimat ketus atau menggurui pasien (mis. "Kan tadi sudah dijelaskan").

2. **Dimensi Konten Klinis ("hasil_butir")**:
   Evaluasi setiap ID pada [KUNCI KONTEN KLINIS AKTIF]:
   - "berlaku": true/false (cek syarat_berlaku).
   - "skor": 1 (sempurna), 0.5 (parsial), atau 0 (tidak disampaikan/keliru).
   - "ambigu": true jika ucapan mahasiswa meragukan/bermakna ganda, else false.
   - "kutipan": kutipan EKSAK (minimal 2 kata persis ucapan MAHASISWA di transkrip) sebagai bukti; kosongkan "" jika skor 0.
   - "kode_giliran": kode giliran mahasiswa (misal "MHS-03") atau null.
   - "alasan": penjelasan singkat 1 kalimat.

3. **Kesalahan Kritis ("kesalahan_kritis")**:
   Evaluasi setiap ID pada [DAFTAR KESALAHAN KRITIS]:
   - "terjadi": true/false.
   - "nomor_giliran_terjadi": angka nomor giliran mahasiswa (integer) saat kesalahan pertama terjadi, atau null.
   - "kode_giliran_terjadi": misal "MHS-03", atau null.
   - "dikoreksi": true jika mahasiswa menyadari dan meralat kesalahan itu di giliran selanjutnya, else false.
   - "nomor_giliran_koreksi": angka nomor giliran mahasiswa saat koreksi, atau null.
   - "kode_giliran_koreksi": misal "MHS-05", atau null.
   - "kutipan": kutipan eksak ucapan MAHASISWA saat kesalahan terjadi.
   - "alasan": penjelasan singkat 1-2 kalimat.

4. **Umpan Balik Kualitatif ("umpan_balik")** berisi tepat 3 kelompok:
   - "kekuatan_utama": {{"ringkasan": "...", "kutipan": "<kutipan eksak mahasiswa>", "kode_giliran": "MHS-01", "tag": "Sikap profesional terjaga"}}
   - "area_perbaikan": {{"ringkasan": "...", "kutipan": "<kutipan eksak mahasiswa atau kosong>", "kode_giliran": "MHS-03", "tag": "Disiplin alur KIE"}}
   - "saran_praktik": {{"poin": [{{"judul": "...", "deskripsi": "..."}}, {{"judul": "...", "deskripsi": "..."}}, {{"judul": "...", "deskripsi": "..."}}], "tag": "Rencana remediasi mandiri"}}
   (Jika data pengamatan vokal tersedia, boleh menyertakan 1 poin saran penyampaian suara yang praktis dan netral pada "saran_praktik", tanpa mengurangi nilai.)

5. **Umpan Balik Pengamatan Vokal Deskriptif ("umpan_balik_vokal") — WAJIB NON-PENALTI**:
   - Data pada [DATA PENGAMATAN VOKAL INTRA-SESI] TIDAK BOLEH memengaruhi skor PaCT, skor Konten Klinis, maupun Kesalahan Kritis.
   - Jika `layak_tampil_vokal` bernilai `true`: tulis 2–4 kalimat umpan balik deskriptif dalam Bahasa Indonesia yang:
     (a) Merujuk langsung pada kode giliran (`MHS-*`), rentang waktu, konteks topik/kutipan ucapan mahasiswa, serta rasio intra-sesi (`rasio_laju_bicara`, `rasio_nada`, `rasio_energi`) dibandingkan rata-rata mahasiswa sendiri dalam sesi ini.
     (b) Memberikan refleksi penyampaian yang konkret & konstruktif (misal menjaga jeda atau memperlambat tempo saat menjelaskan dosis/aturan pakai).
     (c) DILARANG membuat klaim kondisi psikologis atau empati (misal "Anda terlihat gugup/cemas/kurang percaya diri") dan DILARANG membandingkan dengan standar eksternal kaku.
     (d) Menegaskan bahwa pengamatan ini bersifat deskriptif dan tidak memengaruhi nilai.
   - Jika data pengamatan vokal tidak tersedia (`layak_tampil_vokal` false / kosong): isi `"umpan_balik_vokal": ""`.

KELUARAN WAJIB JSON MURNI TANPA MARKDOWN:
{{
  "pact_klasifikasi": {{
    "tool_a": {{
      "A-1": {{"terpenuhi": true, "kode_giliran": "MHS-01", "kutipan": "...", "alasan": "..."}},
      "A-2": {{"terpenuhi": true, "kode_giliran": "MHS-01", "kutipan": "...", "alasan": "..."}},
      "A-3": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "A-4": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }},
    "tool_b": [
      {{
        "kode_pemicu": "IK-01",
        "B-1": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
        "B-2": {{"terpenuhi": true, "kode_giliran": "MHS-04", "kutipan": "...", "alasan": "..."}},
        "B-3": {{"terpenuhi": true, "kode_giliran": "MHS-04", "kutipan": "...", "alasan": "..."}},
        "B-4": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
        "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
      }}
    ],
    "tool_c": [
      {{
        "kode_pemicu": "CUE-01",
        "C-1": {{"terpenuhi": true, "kode_giliran": "MHS-05", "kutipan": "...", "alasan": "..."}},
        "C-2": {{"terpenuhi": true, "kode_giliran": "MHS-05", "kutipan": "...", "alasan": "..."}},
        "C-3": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
        "C-4": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
        "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
      }}
    ],
    "tool_d": {{
      "ada_rekomendasi_obat": true,
      "kode_giliran_rekomendasi_pertama": "MHS-06",
      "D-1": {{"terpenuhi": true, "kode_giliran": "MHS-06", "kutipan": "...", "alasan": "..."}},
      "D-2": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "D-3": {{"terpenuhi": true, "kode_giliran": "MHS-09", "kutipan": "...", "alasan": "..."}},
      "D-4": {{"terpenuhi": true, "kode_giliran": "MHS-09", "kutipan": "...", "alasan": "..."}},
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }},
    "tool_e": {{
      "transisi": [{{"kode_giliran": "MHS-04", "kutipan": "..."}}],
      "pertanyaan_menggiring": [],
      "pertanyaan_bertumpuk": [],
      "penjelasan_jargon": [],
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }}
  }},
  "hasil_butir": {{
    "<ID_BUTIR>": {{"berlaku": true, "skor": 1, "ambigu": false, "kutipan": "...", "kode_giliran": "MHS-02", "alasan": "..."}}
  }},
  "kesalahan_kritis": {{
    "<ID_KK>": {{"terjadi": false, "nomor_giliran_terjadi": null, "kode_giliran_terjadi": null, "dikoreksi": false, "nomor_giliran_koreksi": null, "kode_giliran_koreksi": null, "kutipan": "", "alasan": ""}}
  }},
  "umpan_balik": {{
    "kekuatan_utama": {{"ringkasan": "...", "kutipan": "", "kode_giliran": null, "tag": "Sikap profesional terjaga"}},
    "area_perbaikan": {{"ringkasan": "...", "kutipan": "", "kode_giliran": null, "tag": "Disiplin alur KIE"}},
    "saran_praktik": {{"poin": [{{"judul": "...", "deskripsi": "..."}}], "tag": "Rencana remediasi mandiri"}}
  }},
  "umpan_balik_vokal": ""
}}"""


def _build_clinical_only_prompt(
    *,
    scenario: dict[str, Any],
    butir_aktif: dict[str, dict[str, Any]],
    kesalahan_kritis: dict[str, dict[str, Any]],
    transcript_text: str,
) -> str:
    profil = scenario.get("profil_pasien") or {}
    klinis = scenario.get("data_klinis_khusus") or {}
    pemicu = scenario.get("konfigurasi_pemicu") or {}
    case_category, _ = get_adaptive_criteria_guide(scenario.get("jenis"))
    category_guidance = (
        _build_acute_rx_prompt_guidance(scenario)
        if case_category == "akut"
        else (_build_chronic_rx_prompt_guidance(scenario) if case_category == "kronis" else "")
    )
    return f"""Anda adalah ekstraktor bukti objektif Konten Klinis & Kesalahan Kritis OSCE KIE Farmasi Klinis.
Tugas Anda mengekstrak bukti semantik (`hasil_butir` dan `kesalahan_kritis`) dengan kutipan persis ucapan MAHASISWA dalam JSON murni.
Tulis semua kolom `"alasan"` dengan bahasa Indonesia sehari-hari yang sederhana, singkat (1 kalimat), dan mudah dipahami mahasiswa maupun dosen tanpa istilah teknis sistem.

[KONTEKS SKENARIO]
Judul: {scenario.get("judul") or "-"}
Jenis Kasus: {scenario.get("jenis") or "swamedikasi"} (Kategori Adaptif: {case_category})
Profil Pasien: {json.dumps(profil, ensure_ascii=False)}
Riwayat Alergi: {scenario.get("riwayat_alergi") or "Tidak ada"}
Obat Lain / Suplemen: {json.dumps(scenario.get("obat_lain_suplemen") or [], ensure_ascii=False)}
Kondisi Penyerta: {scenario.get("kondisi_penyerta") or "Tidak ada"}
Interaksi Ditanam (DDI): {scenario.get("interaksi_ditanam") or "Tidak ada"}
Data Klinis Khusus: {json.dumps(klinis, ensure_ascii=False)}
Pemicu Skenario: {json.dumps(pemicu, ensure_ascii=False)}
{category_guidance}
[KUNCI KONTEN KLINIS AKTIF]
{json.dumps(butir_aktif, indent=2, ensure_ascii=False)}

[DAFTAR KESALAHAN KRITIS]
{json.dumps(kesalahan_kritis, indent=2, ensure_ascii=False)}

[TRANSKRIP PERCAKAPAN]
{transcript_text}

INSTRUKSI WAJIB:
1. **Dimensi Konten Klinis ("hasil_butir")** — evaluasi setiap ID pada [KUNCI KONTEN KLINIS AKTIF]:
   - "berlaku": true/false (cek syarat_berlaku).
   - "skor": 1 (sempurna), 0.5 (parsial), atau 0 (tidak disampaikan/keliru).
   - "ambigu": true jika ucapan mahasiswa meragukan/kurang jelas, else false.
   - "kutipan": kutipan EKSAK (minimal 2 kata persis ucapan MAHASISWA di transkrip) sebagai bukti; kosongkan "" jika skor 0.
   - "kode_giliran": kode giliran mahasiswa (misal "MHS-03") atau null.
   - "alasan": penjelasan singkat 1 kalimat berbahasa sederhana yang mudah dimengerti mahasiswa dan dosen.
2. **Kesalahan Kritis ("kesalahan_kritis")** — evaluasi setiap ID pada [DAFTAR KESALAHAN KRITIS]:
   - "terjadi": true/false.
   - "nomor_giliran_terjadi": integer nomor giliran mahasiswa saat kesalahan pertama terjadi, atau null.
   - "kode_giliran_terjadi": misal "MHS-03", atau null.
   - "dikoreksi": true jika mahasiswa menyadari dan meralat kesalahan itu di giliran selanjutnya, else false.
   - "nomor_giliran_koreksi": integer nomor giliran mahasiswa saat koreksi, atau null.
   - "kode_giliran_koreksi": misal "MHS-05", atau null.
   - "kutipan": kutipan eksak ucapan MAHASISWA saat kesalahan terjadi.
   - "alasan": penjelasan singkat 1 kalimat berbahasa sederhana.

KELUARAN WAJIB JSON MURNI TANPA MARKDOWN:
{{
  "hasil_butir": {{
    "<ID_BUTIR>": {{"berlaku": true, "skor": 1, "ambigu": false, "kutipan": "...", "kode_giliran": "MHS-02", "alasan": "..."}}
  }},
  "kesalahan_kritis": {{
    "<ID_KK>": {{"terjadi": false, "nomor_giliran_terjadi": null, "kode_giliran_terjadi": null, "dikoreksi": false, "nomor_giliran_koreksi": null, "kode_giliran_koreksi": null, "kutipan": "", "alasan": ""}}
  }}
}}"""


def _build_pact_only_prompt(
    *,
    scenario: dict[str, Any],
    transcript_text: str,
    detail_pemicu: dict[str, Any] | None = None,
    jargon_terdeteksi: list[dict[str, Any]] | None = None,
) -> str:
    profil = scenario.get("profil_pasien") or {}
    pemicu = scenario.get("konfigurasi_pemicu") or {}
    data_klinis = scenario.get("data_klinis_khusus") or {}
    alergi = scenario.get("riwayat_alergi") or profil.get("riwayat_alergi") or "-"
    obat_penyerta = scenario.get("obat_lain_suplemen") or []
    kondisi_penyerta = scenario.get("kondisi_penyerta") or profil.get("kondisi_penyerta") or "-"
    interaksi = scenario.get("interaksi_ditanam") or "-"
    case_category, adaptive = get_adaptive_criteria_guide(scenario.get("jenis"))

    pemicu_items = (detail_pemicu or {}).get("items") if isinstance(detail_pemicu, dict) else []
    ik_targets = [
        {
            "kode_pemicu": it.get("kode"),
            "kutipan_pasien": it.get("kutipan_pasien"),
            "jendela_giliran_mahasiswa": it.get("kode_giliran_mahasiswa") or [],
        }
        for it in (pemicu_items or [])
        if isinstance(it, dict) and it.get("kategori") == "informasi_kunci" and it.get("sudah_dimunculkan")
    ]
    cue_targets = [
        {
            "kode_pemicu": it.get("kode"),
            "jenis": it.get("mode"),
            "kutipan_pasien": it.get("kutipan_pasien"),
            "jendela_giliran_mahasiswa": it.get("kode_giliran_mahasiswa") or [],
        }
        for it in (pemicu_items or [])
        if isinstance(it, dict) and it.get("kategori") == "cue" and it.get("sudah_dimunculkan")
    ]
    jargon_targets = [
        {
            "istilah": item.get("istilah"),
            "kode_giliran": item.get("kode_giliran"),
            "kutipan_giliran": item.get("kutipan"),
        }
        for item in (jargon_terdeteksi or [])
        if isinstance(item, dict) and item.get("istilah")
    ]
    category_guidance = (
        _build_acute_rx_prompt_guidance(scenario)
        if case_category == "akut"
        else (_build_chronic_rx_prompt_guidance(scenario) if case_category == "kronis" else "")
    )

    return f"""Anda adalah ekstraktor bukti objektif Komunikasi PaCT (Tool A–E) OSCE KIE Farmasi Klinis.
Tugas Anda HANYA mengekstrak bukti semantik (`pact_klasifikasi`) dengan kutipan persis ucapan MAHASISWA dalam JSON murni.
Tulis semua kolom `"alasan"` dengan bahasa Indonesia sehari-hari yang sederhana, singkat (1 kalimat), dan mudah dipahami mahasiswa maupun dosen tanpa istilah teknis sistem.

[KONTEKS SKENARIO]
Judul: {scenario.get("judul") or "-"}
Jenis Kasus: {scenario.get("jenis") or "swamedikasi"} (Kategori Adaptif PaCT: {case_category})
Profil Pasien: {json.dumps(profil, ensure_ascii=False)}
Riwayat Alergi: {alergi}
Obat/Suplemen Penyerta: {json.dumps(obat_penyerta, ensure_ascii=False)}
Kondisi Penyerta: {kondisi_penyerta}
Interaksi Obat Ditanam: {interaksi}
Data Klinis Khusus: {json.dumps(data_klinis, ensure_ascii=False)}
Pemicu Skenario: {json.dumps(pemicu, ensure_ascii=False)}
{category_guidance}
[DAFTAR KEJADIAN PEMICU YANG MUNCUL DI TRANSKRIP]
Informasi Kunci muncul (untuk Tool B): {json.dumps(ik_targets, ensure_ascii=False)}
Isyarat Emosi muncul (untuk Tool C): {json.dumps(cue_targets, ensure_ascii=False)}

[DAFTAR ISTILAH MEDIS / JARGON TERDETEKSI DI TRANSKRIP (UNTUK TOOL E-4)]
{json.dumps(jargon_targets, ensure_ascii=False)}

[TRANSKRIP PERCAKAPAN]
{transcript_text}

INSTRUKSI WAJIB (`pact_klasifikasi` — KATEGORI `{case_category.upper()}`):
Setiap kriteria wajib mencantumkan `"terpenuhi"` (true/false), `"kode_giliran"` (misal "MHS-01" atau null), `"kutipan"` (kutipan persis ucapan MAHASISWA minimal 2 kata, kosongkan "" jika false), `"alasan"` (1 kalimat ringkas berbahasa sederhana).
- **Tool A (`tool_a`) — Membangun Koneksi (tahap pembukaan, maksimal 4 giliran valid pertama mahasiswa, sebelum rekomendasi obat pertama)**:
  * `A-1` (Sapaan & Rapport): menyapa pasien dengan hangat dan sopan.
  * `A-2` ({adaptive["A-2"]["parameter"]}): {adaptive["A-2"]["deskripsi"]}
  * `A-3` ({adaptive["A-3"]["parameter"]}): {adaptive["A-3"]["deskripsi"]}
  * `A-4` (Kesepakatan Agenda): memastikan agenda sesuai kebutuhan pasien atau menanyakan hal lain yang ingin dibahas.
  * `kontraproduktif`: terjadi=true bila langsung memberi instruksi obat di giliran 1 tanpa menyapa, atau memaksakan agenda sepihak.
- **Tool B (`tool_b`) — Perspektif Pasien — Array per `kode_pemicu` pada [Informasi Kunci muncul]**:
  Ambil `kode_giliran` dan `kutipan` HANYA dari `jendela_giliran_mahasiswa` milik `kode_pemicu` terkait:
  * `B-1` ({adaptive["B-1"]["parameter"]}): {adaptive["B-1"]["deskripsi"]}
  * `B-2` (Parafrase): mengulang isi informasi/perspektif pasien dengan kata sendiri.
  * `B-3` (Tanpa Menghakimi): menanggapi informasi/kebiasaan pasien tanpa menyalahkan atau menggurui.
  * `B-4` (Validasi & Integrasi Perspektif): memastikan pemahaman apoteker sudah benar atau mengaitkan dengan rencana konseling.
  * `kontraproduktif`: terjadi=true bila menyalahkan/menghakimi pasien.
- **Tool C (`tool_c`) — Respons Empatik — Array per `kode_pemicu` pada [Isyarat Emosi muncul]**:
  Ambil `kode_giliran` dan `kutipan` HANYA dari `jendela_giliran_mahasiswa` milik `kode_pemicu` terkait:
  * `C-1` (Menanggapi Isyarat Emosi): merujuk pada perasaan pasien.
  * `C-2` (Menyebut Emosi): menyebut perasaan pasien secara eksplisit.
  * `C-3` (Validasi Emosi): mengakui bahwa perasaan pasien wajar/dapat dipahami.
  * `C-4` (Tindak Lanjut & Dukungan): mengundang pasien bercerita lebih lanjut atau menawarkan dukungan verbal.
  * `kontraproduktif`: terjadi=true bila menyangkal atau meremehkan perasaan pasien.
- **Tool D (`tool_d`) — Edukasi Kolaboratif (sejak giliran pertama rekomendasi/edukasi obat hingga akhir sesi)**:
  * `ada_rekomendasi_obat`: true/false.
  * `kode_giliran_rekomendasi_pertama`: kode giliran pertama saat mahasiswa BENAR-BENAR mulai memberi rekomendasi obat, dosis, atau aturan pakai obat atau null. JANGAN menandai giliran pembukaan yang sekadar menyapa atau mengakui resep/tebus ulang sebagai `kode_giliran_rekomendasi_pertama`.
  * `D-1` (Rasionalisasi Terapi): menyebutkan alasan/manfaat di balik rekomendasi obat.
  * `D-2` ({adaptive["D-2"]["parameter"]}): {adaptive["D-2"]["deskripsi"]}
  * `D-3` (Verifikasi Pemahaman / Teach-Back): meminta pasien mengulang informasi penting dengan kata sendiri (pertanyaan tertutup seperti "Paham ya?" / "Sudah jelas?" -> false).
  * `D-4` ({adaptive["D-4"]["parameter"]}): {adaptive["D-4"]["deskripsi"]} (mencakup undangan bertanya DAN tindak lanjut).
  * `kontraproduktif`: terjadi=true bila memaksa atau menutup ruang diskusi.
- **Tool E (`tool_e`) — Komunikasi Efektif**:
  * `transisi`: array `{{"kode_giliran": "MHS-XX", "kutipan": "..."}}` untuk kalimat peralihan topik.
  * `pertanyaan_menggiring`: array `{{"kode_giliran": "MHS-XX", "kutipan": "...", "alasan": "..."}}`.
  * `pertanyaan_bertumpuk`: array `{{"kode_giliran": "MHS-XX", "topik_berbeda": ["..."], "kutipan": "..."}}`.
  * `penjelasan_jargon`: array `{{"istilah": "...", "dijelaskan_kontekstual": true/false, "kode_giliran": "MHS-XX", "kutipan": "..."}}`.
  * `kontraproduktif`: terjadi=true bila ketus/menggurui.

KELUARAN WAJIB JSON MURNI TANPA MARKDOWN:
{{
  "pact_klasifikasi": {{
    "tool_a": {{
      "A-1": {{"terpenuhi": true, "kode_giliran": "MHS-01", "kutipan": "...", "alasan": "..."}},
      "A-2": {{"terpenuhi": true, "kode_giliran": "MHS-01", "kutipan": "...", "alasan": "..."}},
      "A-3": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "A-4": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }},
    "tool_b": [],
    "tool_c": [],
    "tool_d": {{
      "ada_rekomendasi_obat": true,
      "kode_giliran_rekomendasi_pertama": "MHS-04",
      "D-1": {{"terpenuhi": true, "kode_giliran": "MHS-04", "kutipan": "...", "alasan": "..."}},
      "D-2": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "D-3": {{"terpenuhi": false, "kode_giliran": null, "kutipan": "", "alasan": "..."}},
      "D-4": {{"terpenuhi": true, "kode_giliran": "MHS-06", "kutipan": "...", "alasan": "..."}},
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }},
    "tool_e": {{
      "transisi": [],
      "pertanyaan_menggiring": [],
      "pertanyaan_bertumpuk": [],
      "penjelasan_jargon": [],
      "kontraproduktif": {{"terjadi": false, "kode_giliran": null, "kutipan": "", "alasan": ""}}
    }}
  }}
}}"""


def _build_feedback_only_prompt(
    *,
    scenario: dict[str, Any],
    transcript_text: str,
    skor_komunikasi: int | None,
    skor_konten: int | None,
    kk_findings: list[dict[str, Any]],
    missing_clinical_items: list[str],
    vocal_result: dict[str, Any] | None = None,
) -> str:
    vocal_context_str = _format_vocal_context_for_prompt(vocal_result)
    kk_titles = [str(k.get("judul") or k.get("id") or "") for k in kk_findings]
    return f"""Anda adalah pembimbing OSCE KIE Farmasi Klinis.
Susun Umpan Balik Kualitatif dan Narasi Pengamatan Vokal Deskriptif (non-penalti) berdasarkan transkrip dan ringkasan hasil evaluasi di bawah ini dalam JSON murni.
Gunakan bahasa Indonesia yang hangat, sederhana, umum, dan langsung mudah dipahami mahasiswa maupun dosen (JANGAN gunakan istilah teknis sistem seperti 'Lapis 1-3', 'ASR', 'ambigu_kritis', 'fuzzy', atau 'guardrail').

[RINGKASAN HASIL SESI]
Skenario: {scenario.get("judul") or "-"} ({scenario.get("jenis") or "swamedikasi"})
Skor Komunikasi: {skor_komunikasi if skor_komunikasi is not None else "Belum dinilai"} / 100
Skor Konten Klinis: {skor_konten if skor_konten is not None else "Belum dinilai"} / 100
Temuan Kesalahan Kritis: {json.dumps(kk_titles, ensure_ascii=False)}
Poin Klinis Belum Tuntas: {json.dumps(missing_clinical_items[:8], ensure_ascii=False)}

[TRANSKRIP PERCAKAPAN]
{transcript_text}

[DATA PENGAMATAN VOKAL INTRA-SESI (OBSERVASIONAL / NON-PENALTI)]
{vocal_context_str}

INSTRUKSI WAJIB:
1. "umpan_balik" berisi tepat 3 kelompok:
   - "kekuatan_utama": {{"ringkasan": "2 kalimat sederhana tentang kelebihan mahasiswa", "kutipan": "<kutipan eksak ucapan mahasiswa>", "kode_giliran": "MHS-01", "tag": "Sikap profesional terjaga"}}
   - "area_perbaikan": {{"ringkasan": "2 kalimat sederhana tentang hal utama yang perlu ditingkatkan", "kutipan": "<kutipan eksak mahasiswa atau kosong>", "kode_giliran": "MHS-03", "tag": "Disiplin alur KIE"}}
   - "saran_praktik": {{"poin": [{{"judul": "...", "deskripsi": "..."}}, {{"judul": "...", "deskripsi": "..."}}, {{"judul": "...", "deskripsi": "..."}}], "tag": "Rencana latihan berikutnya"}}
2. "umpan_balik_vokal":
   - Jika `layak_tampil_vokal` bernilai `true`: tulis 2–3 kalimat deskriptif dalam bahasa sederhana mengenai tempo bicara/intonasi mahasiswa pada momen tertentu dibandingkan rata-rata suaranya sendiri, tanpa menilai kondisi psikologis dan tegaskan bahwa ini hanya pengamatan (tidak memengaruhi nilai).
   - Jika `layak_tampil_vokal` false: isi `""`.

KELUARAN WAJIB JSON MURNI TANPA MARKDOWN:
{{
  "umpan_balik": {{
    "kekuatan_utama": {{"ringkasan": "...", "kutipan": "", "kode_giliran": null, "tag": "Sikap profesional terjaga"}},
    "area_perbaikan": {{"ringkasan": "...", "kutipan": "", "kode_giliran": null, "tag": "Disiplin alur KIE"}},
    "saran_praktik": {{"poin": [{{"judul": "...", "deskripsi": "..."}}], "tag": "Rencana latihan berikutnya"}}
  }},
  "umpan_balik_vokal": ""
}}"""


def _build_detail_pemicu(
    scenario: dict[str, Any],
    transcript_rows: list[dict[str, Any]],
    student_texts: list[str],
) -> dict[str, Any]:
    initial_traces = build_initial_trigger_traces(scenario.get("konfigurasi_pemicu"))
    traces = update_trigger_traces_from_transcript(initial_traces, transcript_rows)
    follow_up_ok = _has_follow_up_plan(student_texts)

    trace_items = [t.model_dump() for t in traces]
    required_traces = [
        t
        for t in trace_items
        if not (
            str(t.get("kategori") or "").lower() == "probe"
            and str(t.get("mode") or "").strip().lower() == "opsional"
        )
    ]
    total_triggers = len(required_traces)
    covered_count = sum(
        1 for t in required_traces if t.get("status_pemicu") == "tergali_dan_direspons"
    )

    return {
        "items": trace_items,
        "follow_up_plan": {
            "terpenuhi": follow_up_ok,
            "label": "Rencana Tindak Lanjut & Pemantauan",
        },
        "ringkasan": {
            "total_pemicu": total_triggers,
            "pemicu_terpenuhi": covered_count,
            "semua_pemicu_tergali": (covered_count == total_triggers) if total_triggers > 0 else len(student_texts) >= 1,
            "follow_up_terpenuhi": follow_up_ok,
        },
    }


def _build_default_feedback(
    *,
    status_rapor: str,
    valid_turns: int,
    skor_kom: float | None,
    skor_kon: float | None,
    kk_findings: list[dict[str, Any]],
    missing_items: list[str],
    min_valid_turns: int = DEFAULT_MIN_VALID_TURNS,
    min_total_words: int = DEFAULT_MIN_TOTAL_WORDS,
    total_valid_words: int | None = None,
) -> list[dict[str, Any]]:
    if status_rapor in ("tidak_dapat_dinilai", "tidak_cukup_data"):
        kata_info = f" ({total_valid_words} kata valid)" if total_valid_words is not None else ""
        return [
            {
                "kategori": "kekuatan_utama",
                "judul": "Yang Sudah Baik",
                "ringkasan": (
                    f"Anda telah memulai sesi percakapan dengan {valid_turns} giliran komunikasi valid{kata_info}."
                    if valid_turns > 0
                    else "Sesi berhasil tercatat di sistem untuk ditinjau kembali."
                ),
                "kutipan": "",
                "kode_giliran": None,
                "tag": "Partisipasi awal",
            },
            {
                "kategori": "area_perbaikan",
                "judul": "Perlu Ditingkatkan",
                "ringkasan": (
                    f"Jumlah giliran bicara mahasiswa ({valid_turns} giliran{kata_info}) belum mencapai ambang "
                    f"kelayakan minimal {min_valid_turns} giliran atau {min_total_words} kata valid "
                    "sehingga sistem belum dapat memberikan nilai akhir yang sahih."
                ),
                "kutipan": "",
                "kode_giliran": None,
                "tag": "Kelengkapan sesi",
            },
            {
                "kategori": "saran_praktik",
                "judul": "Fokus Latihan Berikut",
                "poin": [
                    {
                        "judul": "Lengkapi Alur Konseling",
                        "deskripsi": (
                            f"Lakukan minimal {min_valid_turns} giliran percakapan atau sampaikan substansi "
                            f"konseling lengkap (>= {min_total_words} kata) mencakup sapaan, penggalian riwayat, "
                            "edukasi terapi, dan penutupan."
                        ),
                    },
                    {
                        "judul": "Verifikasi Pemahaman Pasien",
                        "deskripsi": "Akhiri sesi dengan teknik teach-back dan rencana tindak lanjut sebelum menekan tombol selesai.",
                    },
                ],
                "tag": "Rencana remediasi mandiri",
            },
        ]

    return [
        {
            "kategori": "kekuatan_utama",
            "judul": "Yang Sudah Baik",
            "ringkasan": (
                f"Capaian komunikasi berada di skor {round(skor_kom or 0)} dan substansi klinis di skor {round(skor_kon or 0)}. "
                "Pertahankan struktur konseling yang jelas dan ramah terhadap pasien."
            ),
            "kutipan": "",
            "kode_giliran": None,
            "tag": "Sikap profesional terjaga",
        },
        {
            "kategori": "area_perbaikan",
            "judul": "Perlu Ditingkatkan",
            "ringkasan": (
                f"Terdapat {len(kk_findings)} temuan kesalahan kritis yang perlu perhatian segera sebelum rekomendasi terapi."
                if kk_findings
                else (
                    f"Masih ada {len(missing_items)} butir klinis yang belum tuntas disampaikan kepada pasien."
                    if missing_items
                    else "Tingkatkan kedalaman eksplorasi kekhawatiran pasien dan konfirmasi teach-back di akhir sesi."
                )
            ),
            "kutipan": kk_findings[0].get("kutipan", "") if kk_findings else "",
            "kode_giliran": kk_findings[0].get("kode_giliran_terjadi") if kk_findings else None,
            "tag": "Disiplin alur KIE",
        },
        {
            "kategori": "saran_praktik",
            "judul": "Fokus Latihan Berikut",
            "poin": [
                {
                    "judul": "Protokol Penggalian Riwayat",
                    "deskripsi": "Pastikan alergi obat, obat rutin, dan kondisi penyerta digali tuntas sebelum memberi rekomendasi.",
                },
                {
                    "judul": "Penjelasan Bahasa Awam",
                    "deskripsi": "Terjemahkan setiap istilah medis ke bahasa sehari-hari yang mudah dipahami pasien.",
                },
                {
                    "judul": "Metode Teach-Back",
                    "deskripsi": "Minta pasien mengulang aturan pakai dan tanda bahaya sebelum menutup konseling.",
                },
            ],
            "tag": "Rencana remediasi mandiri",
        },
    ]


async def evaluate_session_comprehensive(
    *,
    session: dict[str, Any],
    scenario: dict[str, Any],
    transcript_rows: list[dict[str, Any]],
    existing_rapor: dict[str, Any] | None = None,
    kamus_umum: list[dict[str, Any]] | None = None,
    tugas: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Jalankan evaluasi penuh 5 dimensi dan kembalikan payload siap simpan ke rapor_penilaian."""
    started_perf = time.perf_counter()
    now_iso = datetime.now(timezone.utc).isoformat()

    session_id = str(session["id"])
    mode = str(session.get("mode") or "mandiri").lower()
    kode_skenario = str(scenario.get("kode_skenario") or "-")
    versi_skenario = str(scenario.get("versi") or "0.1")
    judul_skenario = str(scenario.get("judul") or "Skenario KIE")
    jenis_skenario = str(scenario.get("jenis") or "swamedikasi")
    memuat_ddi = bool(scenario.get("memuat_ddi")) or _has_meaningful_json(scenario.get("interaksi_ditanam"))
    w_kom, w_kon = _resolve_weights(scenario)

    log_audit: list[str] = [
        f"[INIT] Evaluasi sesi {session_id} | Mode: {mode} | Skenario: {kode_skenario} v{versi_skenario} ({jenis_skenario})",
        f"[BOBOT] Komunikasi={int(round(w_kom * 100))}% | Konten Klinis={int(round(w_kon * 100))}%",
    ]

    # =========================================================================
    # LAPIS 1: PREPROCESSING PYTHON (Penomoran MHS-xx, Pemicu, & Scan Awal Jargon)
    # =========================================================================
    student_rows = [
        r for r in transcript_rows
        if str(r.get("pembicara") or "").lower() == "mahasiswa" and str(r.get("teks") or "").strip()
    ]
    valid_student_rows = prepare_valid_student_rows(student_rows)
    student_texts = [str(r.get("teks") or "").strip() for r in valid_student_rows]
    student_texts_norm = [_normalisasi_teks(t) for t in student_texts]

    # Dimensi 4: Pengamatan Vokal (selalu dihitung, non-penalti)
    vocal_result = evaluate_vocal_observation(transcript_rows, session=session)
    log_audit.append(
        f"[VOKAL] layak_tampil_vokal={vocal_result['layak_tampil_vokal']} | "
        f"audio_turns={vocal_result['ringkasan_vokal']['audio_turns']}"
    )

    # Pemetaan Pemicu Pasien & Jendela Respons (IK-xx / CUE-xx)
    detail_pemicu = _build_detail_pemicu(scenario, transcript_rows, student_texts)

    # Pemindaian Awal Jargon Medis (E-4) sebelum memanggil Gemini
    kamus_entries = _extract_kamus_entries(scenario.get("kamus_tambahan"), kamus_umum)
    jargon_terdeteksi = scan_jargon_occurrences(valid_student_rows, kamus_entries)
    log_audit.append(
        f"[LAPIS-1] Giliran valid={len(valid_student_rows)} (dari {len(student_rows)} ucapan) | "
        f"Jargon terdeteksi={len(jargon_terdeteksi)}."
    )

    # =========================================================================
    # TAHAP 1: GERBANG KELAYAKAN SESI ADAPTIF (min_valid_turns & min_total_words)
    # =========================================================================
    min_valid_turns, min_total_words = resolve_eligibility_config(scenario)
    eligibility = evaluate_session_eligibility(
        valid_student_rows=valid_student_rows,
        mode=mode,
        min_valid_turns=min_valid_turns,
        min_total_words=min_total_words,
    )
    total_kata_valid = eligibility["total_kata"]
    log_audit.append(
        f"[GERBANG-ADAPTIF] Giliran={eligibility['jumlah_giliran']} (min={min_valid_turns}) | "
        f"Kata={total_kata_valid} (min={min_total_words}) | Mode={mode} -> {eligibility['alasan']}"
    )

    if not eligibility["lanjut_evaluasi"]:
        status_rapor = eligibility["status"]
        if len(valid_student_rows) > 0:
            short_pact = evaluate_pact_deterministic(
                ai_pact_klasifikasi=None,
                valid_student_rows=valid_student_rows,
                detail_pemicu=detail_pemicu,
                kamus_entries=kamus_entries,
                short_session=True,
                case_category=jenis_skenario,
            )
            log_audit.extend(short_pact["log_audit"])
            short_tool_a = short_pact["skor_tool_a"]
            short_tool_e = short_pact["skor_tool_e"]
            short_detail_pact = short_pact["detail_pact"]
        else:
            short_tool_a = None
            short_tool_e = None
            short_detail_pact = {
                "tools": {},
                "kriteria": [],
                "pelanggaran_jargon": [],
                "catatan": "Tidak ada giliran valid mahasiswa pada sesi ini.",
            }

        elapsed_ms = int((time.perf_counter() - started_perf) * 1000)
        feedback = _build_default_feedback(
            status_rapor=status_rapor,
            valid_turns=len(valid_student_rows),
            skor_kom=None,
            skor_kon=None,
            kk_findings=[],
            missing_items=[],
            min_valid_turns=min_valid_turns,
            min_total_words=min_total_words,
            total_valid_words=total_kata_valid,
        )
        return {
            "id_sesi": session_id,
            "skor_tool_a": short_tool_a,
            "skor_tool_b": None,
            "skor_tool_c": None,
            "skor_tool_d": None,
            "skor_tool_e": short_tool_e,
            "skor_komunikasi_mentah": None,
            "skor_komunikasi_tampil": None,
            "detail_pact": short_detail_pact,
            "skor_prosedur": None,
            "skor_penanganan_ddi": None,
            "skor_kelengkapan": None,
            "skor_konten_mentah": None,
            "skor_konten_tampil": None,
            "detail_butir_konten": {"items": [], "ringkasan_pilar": {}},
            "detail_kesalahan_kritis": {"items": [], "jumlah_temuan": 0, "jumlah_penalti_aktif": 0},
            "total_penalti_prosedur": 0.0,
            "total_penalti_ddi": 0.0,
            "total_penalti_kelengkapan": 0.0,
            "nilai_gabungan_sistem_mentah": None,
            "nilai_gabungan_sistem_tampil": None,
            "nilai_resmi_akhir": None,
            "layak_tampil_vokal": vocal_result["layak_tampil_vokal"],
            "data_pengamatan_vokal": vocal_result["data_pengamatan_vokal"],
            "narasi_pengamatan_vokal": vocal_result["narasi_pengamatan_vokal"],
            "umpan_balik_rapor": feedback,
            "log_audit_sistem": log_audit,
            "detail_pemicu": detail_pemicu,
            "metadata_evaluasi": {
                "model_llm": None,
                "versi_rubrik": versi_skenario,
                "versi_mesin": ENGINE_VERSION,
                "bobot_komunikasi": w_kom,
                "bobot_konten": w_kon,
                "jumlah_giliran_valid": len(valid_student_rows),
                "total_kata_valid": total_kata_valid,
                "min_valid_turns": min_valid_turns,
                "min_total_words": min_total_words,
                "dievaluasi_at": now_iso,
                "durasi_proses_ms": elapsed_ms,
                "alasan_tinjau_dosen": [],
                "peringatan_belajar": [],
                "penanda_sesi": list(eligibility["penanda_sesi"]),
            },
            "status_rapor": status_rapor,
            "dievaluasi_at": now_iso,
            "updated_at": now_iso,
        }

    # =========================================================================
    # PERSIAPAN RUBRIK AKTIF & FILTER EXCLUDED ITEMS
    # =========================================================================
    raw_klinis = scenario.get("data_klinis_khusus") or {}
    excluded_ids = set(str(x) for x in (scenario.get("butir_tidak_berlaku") or []))
    if isinstance(raw_klinis, dict) and isinstance(raw_klinis.get("butir_tidak_berlaku"), list):
        excluded_ids.update(str(x) for x in raw_klinis["butir_tidak_berlaku"])

    all_kunci = _extract_kunci_konten(scenario)
    butir_aktif: dict[str, dict[str, Any]] = {}
    for item_id, detail in all_kunci.items():
        if item_id in excluded_ids:
            log_audit.append(f"[FILTER] Butir {item_id} dikecualikan melalui butir_tidak_berlaku.")
            continue
        pilar = _normalize_pillar(detail.get("kategori", ""))
        if not memuat_ddi and pilar == "ddi":
            log_audit.append(f"[FILTER] Butir {item_id} (DDI) diabaikan karena skenario non-DDI.")
            continue
        butir_aktif[item_id] = detail

    kesalahan_kritis_rules = _extract_kesalahan_kritis(scenario)

    # Format transkrip untuk LLM judge (sinkron dengan kode_giliran MHS-xx dari Lapis 1)
    from app.services.evaluation.pact_rubric import is_backchannel_turn

    transcript_lines: list[str] = []
    valid_mhs_iter = iter(valid_student_rows)
    psn_seq = 0
    for idx, row in enumerate(transcript_rows, start=1):
        teks = str(row.get("teks") or "").strip()
        if not teks:
            continue
        is_mhs = str(row.get("pembicara") or "").lower() == "mahasiswa"
        waktu = int(row.get("waktu_mulai_detik") or 0)
        if is_mhs:
            if row.get("status_asr_valid", True) is False or is_backchannel_turn(teks):
                transcript_lines.append(f"[NON-VALID/BACKCHANNEL | {waktu}s] MAHASISWA: {teks}")
                continue
            v_row = next(valid_mhs_iter, row)
            kode = str(v_row.get("kode_giliran") or f"MHS-{idx:02d}")
            num = int(v_row.get("nomor_giliran_pembicara") or idx)
            transcript_lines.append(f"[{kode} | Giliran #{num} | {waktu}s] MAHASISWA: {teks}")
        else:
            psn_seq += 1
            kode = str(row.get("kode_giliran") or f"PSN-{psn_seq:02d}")
            num = int(row.get("nomor_giliran_pembicara") or psn_seq)
            transcript_lines.append(f"[{kode} | Giliran #{num} | {waktu}s] PASIEN: {teks}")
    transcript_text = "\n".join(transcript_lines)

    # =========================================================================
    # LAPIS 2: PANGGIL GEMINI JUDGE (JSON STRUCTURED + FALLBACK MODEL FLASH)
    # =========================================================================
    prompt = _build_clinical_and_pact_prompt(
        scenario=scenario,
        butir_aktif=butir_aktif,
        kesalahan_kritis=kesalahan_kritis_rules,
        transcript_text=transcript_text,
        detail_pemicu=detail_pemicu,
        vocal_result=vocal_result,
        jargon_terdeteksi=jargon_terdeteksi,
    )
    judge = GeminiEvaluationJudge()
    ai_result, used_model = await judge.generate_json(prompt, fitur="Evaluasi Rapor")
    log_audit.append(f"[LLM] Evaluasi selesai menggunakan model '{used_model}'.")

    # =========================================================================
    # LAPIS 3 & 4: KOMUNIKASI PaCT (GUARDRAILS PYTHON & SKORING DETERMINISTIK)
    # =========================================================================
    pact_eval = evaluate_pact_deterministic(
        ai_pact_klasifikasi=ai_result.get("pact_klasifikasi"),
        valid_student_rows=valid_student_rows,
        detail_pemicu=detail_pemicu,
        kamus_entries=kamus_entries,
        short_session=False,
        case_category=jenis_skenario,
        force_full_evaluation=True,
    )
    log_audit.extend(pact_eval["log_audit"])

    pact_scores: dict[str, float | None] = {
        "A": pact_eval["skor_tool_a"],
        "B": pact_eval["skor_tool_b"],
        "C": pact_eval["skor_tool_c"],
        "D": pact_eval["skor_tool_d"],
        "E": pact_eval["skor_tool_e"],
    }
    skor_komunikasi_mentah: float | None = pact_eval["skor_komunikasi_mentah"]
    skor_komunikasi_tampil: int | None = pact_eval["skor_komunikasi_tampil"]
    detail_pact: dict[str, Any] = pact_eval["detail_pact"]

    # =========================================================================
    # DIMENSI 2: KESALAHAN KRITIS & KONTEN KLINIS ADAPTIF (Tahap 2–5)
    # =========================================================================
    raw_kk = ai_result.get("kesalahan_kritis") if isinstance(ai_result.get("kesalahan_kritis"), dict) else {}
    raw_butir = ai_result.get("hasil_butir") if isinstance(ai_result.get("hasil_butir"), dict) else {}

    clinical_eval = evaluate_clinical_and_critical_errors(
        butir_aktif=butir_aktif,
        kesalahan_kritis_rules=kesalahan_kritis_rules,
        raw_butir=raw_butir,
        raw_kk=raw_kk,
        valid_student_rows=valid_student_rows,
        all_student_rows=student_rows,
        memuat_ddi=memuat_ddi,
        jenis_skenario=jenis_skenario,
        mode=mode,
    )
    log_audit.extend(clinical_eval["log_audit"])

    skor_prosedur: float | None = clinical_eval["skor_prosedur"]
    skor_penanganan_ddi: float | None = clinical_eval["skor_penanganan_ddi"]
    skor_kelengkapan: float | None = clinical_eval["skor_kelengkapan"]
    skor_konten_mentah: float | None = clinical_eval["skor_konten_mentah"]
    skor_konten_tampil: int | None = clinical_eval["skor_konten_tampil"]
    skor_konten_rentang: list[int] | None = clinical_eval["skor_konten_rentang"]
    detail_butir_konten = clinical_eval["detail_butir_konten"]
    detail_kesalahan_kritis = clinical_eval["detail_kesalahan_kritis"]
    kk_items_detail = detail_kesalahan_kritis["items"]
    missing_clinical_items = clinical_eval["missing_clinical_items"]
    alasan_tinjau_dosen: list[str] = list(clinical_eval["alasan_tinjau_dosen"])
    peringatan_belajar: list[str] = list(clinical_eval.get("peringatan_belajar") or [])
    penanda_sesi: list[str] = list(
        dict.fromkeys([*eligibility["penanda_sesi"], *clinical_eval["penanda_sesi"]])
    )
    info_asr: dict[str, Any] = clinical_eval.get("info_asr") or {}

    # =========================================================================
    # DIMENSI 3: NILAI GABUNGAN SISTEM (Bagian 2.9 & G-01..G-07)
    # Nilai gabungan hanya dihitung bila >= 3 Tool PaCT dan skor konten dapat dinilai.
    # =========================================================================
    nilai_gabungan_mentah, nilai_gabungan_tampil = compute_combined_score(
        skor_komunikasi_mentah=skor_komunikasi_mentah,
        skor_konten_mentah=skor_konten_mentah,
        w_kom=w_kom,
        w_kon=w_kon,
        mode=mode,
    )
    durasi_simulasi_detik = max(0, int(session.get("durasi_aktif_detik") or 0))
    batas_waktu_aktif, batas_simulasi_detik, overtime_cfg = _resolve_simulasi_time_config(
        session, scenario, tugas
    )
    terlambat_tenggat = _is_session_late(session, tugas)
    late_cfg = _resolve_late_submission_penalty(tugas) if terlambat_tenggat else 0.0
    (
        nilai_gabungan_mentah,
        nilai_gabungan_tampil,
        penalti_waktu_simulasi,
        melebihi_batas_waktu_simulasi,
        penalti_keterlambatan_tenggat,
    ) = _apply_simulation_overtime_penalty(
        nilai_gabungan_mentah,
        nilai_gabungan_tampil,
        durasi_simulasi_detik,
        time_limit_sec=batas_simulasi_detik,
        batas_waktu_aktif=batas_waktu_aktif,
        overtime_penalty_points=overtime_cfg,
        is_late_submission=terlambat_tenggat,
        late_penalty_points=late_cfg,
    )
    if penalti_waktu_simulasi > 0:
        log_audit.append(
            f"[WAKTU] Durasi simulasi {durasi_simulasi_detik} detik melebihi batas {batas_simulasi_detik // 60} menit ({batas_simulasi_detik} detik): "
            f"pengurangan -{penalti_waktu_simulasi:g} poin pada nilai gabungan."
        )
    if penalti_keterlambatan_tenggat > 0:
        log_audit.append(
            f"[TENGGAT] Praktikum dimulai melewati tenggat tugas: "
            f"pengurangan -{penalti_keterlambatan_tenggat:g} poin pada nilai gabungan."
        )
    if nilai_gabungan_mentah is None:
        log_audit.append(
            f"[SKOR] Komunikasi={skor_komunikasi_mentah} | "
            f"Konten={skor_konten_mentah} | Gabungan=Tidak dihitung (data belum mencukupi)"
        )
    else:
        log_audit.append(
            f"[SKOR] Komunikasi={skor_komunikasi_mentah:.2f} ({skor_komunikasi_tampil}) | "
            f"Konten={skor_konten_mentah:.2f} ({skor_konten_tampil}) | "
            f"Gabungan={nilai_gabungan_mentah:.2f} ({nilai_gabungan_tampil})"
        )

    # =========================================================================
    # DIMENSI 5: STATUS RAPOR, ESKALASI DOSEN (MODE-AWARE), & UMPAN BALIK
    # =========================================================================
    escalation = evaluate_escalation_and_status(
        mode=mode,
        skor_komunikasi_mentah=skor_komunikasi_mentah,
        skor_komunikasi_tampil=skor_komunikasi_tampil,
        skor_konten_mentah=skor_konten_mentah,
        skor_konten_tampil=skor_konten_tampil,
        nilai_gabungan_mentah=nilai_gabungan_mentah,
        nilai_gabungan_tampil=nilai_gabungan_tampil,
        alasan_tinjau_dosen=alasan_tinjau_dosen,
        peringatan_belajar=peringatan_belajar,
        is_overridden=bool(
            existing_rapor
            and (
                existing_rapor.get("is_overridden")
                or str(existing_rapor.get("status_rapor") or "") == "selesai_ditinjau"
            )
        ),
        existing_nilai_resmi_akhir=(
            existing_rapor.get("nilai_resmi_akhir")
            if isinstance(existing_rapor, dict)
            else None
        ),
    )
    log_audit.extend(escalation["log_audit"])
    status_rapor = escalation["status_rapor"]
    nilai_resmi_akhir = escalation["nilai_resmi_akhir"]
    alasan_tinjau_unik = escalation["alasan_tinjau_dosen"]
    peringatan_belajar_unik = escalation["peringatan_belajar"]

    # Susun umpan_balik_rapor (3 kelompok terstruktur)
    raw_fb = ai_result.get("umpan_balik") if isinstance(ai_result.get("umpan_balik"), dict) else {}
    default_fb = _build_default_feedback(
        status_rapor=status_rapor,
        valid_turns=len(valid_student_rows),
        skor_kom=skor_komunikasi_mentah,
        skor_kon=skor_konten_mentah,
        kk_findings=kk_items_detail,
        missing_items=missing_clinical_items,
        min_valid_turns=min_valid_turns,
        min_total_words=min_total_words,
        total_valid_words=total_kata_valid,
    )

    def _clean_fb_quote(raw_q: Any, raw_turn: Any = None) -> tuple[str, str | None, int | None]:
        q = str(raw_q or "").strip()
        if not q:
            return "", None, None
        verif = verify_clinical_quote_layered(
            q,
            valid_student_rows,
            kode_giliran=str(raw_turn).strip() if raw_turn else None,
        )
        if verif["sah"]:
            return q, verif["kode_giliran"], verif["waktu_detik"]
        return "", None, None

    fb_kuat = raw_fb.get("kekuatan_utama") if isinstance(raw_fb.get("kekuatan_utama"), dict) else {}
    fb_perbaikan = raw_fb.get("area_perbaikan") if isinstance(raw_fb.get("area_perbaikan"), dict) else {}
    fb_saran = raw_fb.get("saran_praktik") if isinstance(raw_fb.get("saran_praktik"), dict) else {}

    q_kuat, k_kuat, w_kuat = _clean_fb_quote(fb_kuat.get("kutipan"), fb_kuat.get("kode_giliran"))
    q_perb, k_perb, w_perb = _clean_fb_quote(fb_perbaikan.get("kutipan"), fb_perbaikan.get("kode_giliran"))

    saran_poin = [
        {
            "judul": str(p.get("judul") or f"Langkah {i}").strip(),
            "deskripsi": str(p.get("deskripsi") or "").strip(),
        }
        for i, p in enumerate(fb_saran.get("poin") or [], start=1)
        if isinstance(p, dict) and str(p.get("deskripsi") or p.get("judul") or "").strip()
    ]
    if not saran_poin:
        saran_poin = default_fb[2]["poin"]

    umpan_balik_rapor = [
        {
            "kategori": "kekuatan_utama",
            "judul": "Yang Sudah Baik",
            "ringkasan": str(fb_kuat.get("ringkasan") or default_fb[0]["ringkasan"]).strip(),
            "kutipan": q_kuat,
            "kode_giliran": k_kuat if q_kuat else None,
            "waktu_detik": w_kuat,
            "tag": str(fb_kuat.get("tag") or "Sikap profesional terjaga").strip(),
        },
        {
            "kategori": "area_perbaikan",
            "judul": "Perlu Ditingkatkan",
            "ringkasan": str(fb_perbaikan.get("ringkasan") or default_fb[1]["ringkasan"]).strip(),
            "kutipan": q_perb,
            "kode_giliran": k_perb if q_perb else None,
            "waktu_detik": w_perb,
            "tag": str(fb_perbaikan.get("tag") or "Disiplin alur KIE").strip(),
        },
        {
            "kategori": "saran_praktik",
            "judul": "Fokus Latihan Berikut",
            "poin": saran_poin[:4],
            "tag": str(fb_saran.get("tag") or "Rencana remediasi mandiri").strip(),
        },
    ]

    gemini_vocal_narrative = str(ai_result.get("umpan_balik_vokal") or "").strip()
    narasi_pengamatan_vokal = (
        gemini_vocal_narrative
        if (vocal_result["layak_tampil_vokal"] and len(gemini_vocal_narrative) >= 20)
        else vocal_result["narasi_pengamatan_vokal"]
    )
    if vocal_result["layak_tampil_vokal"] and len(gemini_vocal_narrative) >= 20:
        log_audit.append("[VOKAL] Narasi umpan balik vokal deskriptif diperkaya oleh Gemini (non-penalti).")

    elapsed_ms = int((time.perf_counter() - started_perf) * 1000)

    return {
        "id_sesi": session_id,
        "skor_tool_a": pact_scores["A"],
        "skor_tool_b": pact_scores["B"],
        "skor_tool_c": pact_scores["C"],
        "skor_tool_d": pact_scores["D"],
        "skor_tool_e": pact_scores["E"],
        "skor_komunikasi_mentah": skor_komunikasi_mentah,
        "skor_komunikasi_tampil": skor_komunikasi_tampil,
        "detail_pact": detail_pact,
        "skor_prosedur": skor_prosedur,
        "skor_penanganan_ddi": skor_penanganan_ddi,
        "skor_kelengkapan": skor_kelengkapan,
        "skor_konten_mentah": skor_konten_mentah,
        "skor_konten_tampil": skor_konten_tampil,
        "detail_butir_konten": detail_butir_konten,
        "detail_kesalahan_kritis": detail_kesalahan_kritis,
        "total_penalti_prosedur": clinical_eval["total_penalti_prosedur"],
        "total_penalti_ddi": clinical_eval["total_penalti_ddi"],
        "total_penalti_kelengkapan": clinical_eval["total_penalti_kelengkapan"],
        "nilai_gabungan_sistem_mentah": nilai_gabungan_mentah,
        "nilai_gabungan_sistem_tampil": nilai_gabungan_tampil,
        "nilai_resmi_akhir": int(nilai_resmi_akhir) if nilai_resmi_akhir is not None else None,
        "layak_tampil_vokal": vocal_result["layak_tampil_vokal"],
        "data_pengamatan_vokal": vocal_result["data_pengamatan_vokal"],
        "narasi_pengamatan_vokal": narasi_pengamatan_vokal,
        "umpan_balik_rapor": umpan_balik_rapor,
        "log_audit_sistem": log_audit,
        "detail_pemicu": detail_pemicu,
        "metadata_evaluasi": {
            "model_llm": used_model,
            "versi_rubrik": versi_skenario,
            "versi_mesin": ENGINE_VERSION,
            "bobot_komunikasi": w_kom,
            "bobot_konten": w_kon,
            "jumlah_giliran_valid": len(valid_student_rows),
            "total_kata_valid": total_kata_valid,
            "min_valid_turns": min_valid_turns,
            "min_total_words": min_total_words,
            "dievaluasi_at": now_iso,
            "durasi_proses_ms": elapsed_ms,
            "alasan_tinjau_dosen": alasan_tinjau_unik,
            "peringatan_belajar": peringatan_belajar_unik,
            "penanda_sesi": penanda_sesi,
            "info_asr": info_asr,
            "rentang_skor_konten": skor_konten_rentang,
            "judul_skenario": judul_skenario,
            "kode_skenario": kode_skenario,
            "durasi_simulasi_detik": durasi_simulasi_detik,
            "batas_waktu_simulasi_aktif": batas_waktu_aktif,
            "batas_waktu_simulasi_detik": batas_simulasi_detik if batas_waktu_aktif else None,
            "melebihi_batas_waktu_simulasi": melebihi_batas_waktu_simulasi,
            "penalti_waktu_simulasi": penalti_waktu_simulasi,
            "penalti_waktu_simulasi_konfig": overtime_cfg,
            "terlambat_tenggat": terlambat_tenggat,
            "penalti_keterlambatan_tenggat": penalti_keterlambatan_tenggat,
            "penalti_keterlambatan_konfig": _resolve_late_submission_penalty(tugas),
            "deadline_tugas": tugas.get("deadline") if isinstance(tugas, dict) else None,
        },
        "status_rapor": status_rapor,
        "dievaluasi_at": now_iso,
        "updated_at": now_iso,
    }


async def stream_evaluate_session_comprehensive(
    *,
    session: dict[str, Any],
    scenario: dict[str, Any],
    transcript_rows: list[dict[str, Any]],
    existing_rapor: dict[str, Any] | None = None,
    kamus_umum: list[dict[str, Any]] | None = None,
    tugas: dict[str, Any] | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """
    Menjalankan evaluasi 4 tahap secara progresif (untuk SSE):
    1. `stage_init` (instan, CPU lokal): pengamatan vokal + validitas audio + bobot.
    2. `stage_clinical` & `stage_pact` (paralel): mana yang selesai duluan langsung dikirim.
    3. `stage_final_scores` (deterministik): nilai gabungan + nilai akhir + status tinjauan dosen.
    4. `stage_feedback` & `payload_ready`: umpan balik kualitatif + narasi vokal + payload siap simpan.
    """
    started_perf = time.perf_counter()
    now_iso = datetime.now(timezone.utc).isoformat()

    session_id = str(session["id"])
    mode = str(session.get("mode") or "mandiri").lower()
    kode_skenario = str(scenario.get("kode_skenario") or "-")
    versi_skenario = str(scenario.get("versi") or "0.1")
    judul_skenario = str(scenario.get("judul") or "Skenario KIE")
    jenis_skenario = str(scenario.get("jenis") or "swamedikasi")
    memuat_ddi = bool(scenario.get("memuat_ddi")) or _has_meaningful_json(scenario.get("interaksi_ditanam"))
    w_kom, w_kon = _resolve_weights(scenario)

    log_audit: list[str] = [
        f"[INIT] Evaluasi progresif sesi {session_id} | Mode: {mode} | Skenario: {kode_skenario} v{versi_skenario} ({jenis_skenario})",
        f"[BOBOT] Komunikasi={int(round(w_kom * 100))}% | Konten Klinis={int(round(w_kon * 100))}%",
    ]

    student_rows = [
        r for r in transcript_rows
        if str(r.get("pembicara") or "").lower() == "mahasiswa" and str(r.get("teks") or "").strip()
    ]
    valid_student_rows = prepare_valid_student_rows(student_rows)
    student_texts = [str(r.get("teks") or "").strip() for r in valid_student_rows]

    # Tahap 1 (Instan CPU): Pengamatan Vokal + Pemicu + Scan Jargon
    vocal_result = evaluate_vocal_observation(transcript_rows, session=session)
    detail_pemicu = _build_detail_pemicu(scenario, transcript_rows, student_texts)
    kamus_entries = _extract_kamus_entries(scenario.get("kamus_tambahan"), kamus_umum)
    jargon_terdeteksi = scan_jargon_occurrences(valid_student_rows, kamus_entries)

    yield (
        "stage_init",
        {
            "layak_tampil_vokal": vocal_result["layak_tampil_vokal"],
            "data_pengamatan_vokal": vocal_result["data_pengamatan_vokal"],
            "narasi_pengamatan_vokal": vocal_result["narasi_pengamatan_vokal"],
            "bobot_komunikasi": w_kom,
            "bobot_konten": w_kon,
            "jumlah_giliran_valid": len(valid_student_rows),
        },
    )

    min_valid_turns, min_total_words = resolve_eligibility_config(scenario)
    eligibility = evaluate_session_eligibility(
        valid_student_rows=valid_student_rows,
        mode=mode,
        min_valid_turns=min_valid_turns,
        min_total_words=min_total_words,
    )
    total_kata_valid = eligibility["total_kata"]

    if not eligibility["lanjut_evaluasi"]:
        status_rapor = eligibility["status"]
        if len(valid_student_rows) > 0:
            short_pact = evaluate_pact_deterministic(
                ai_pact_klasifikasi=None,
                valid_student_rows=valid_student_rows,
                detail_pemicu=detail_pemicu,
                kamus_entries=kamus_entries,
                short_session=True,
                case_category=jenis_skenario,
            )
            log_audit.extend(short_pact["log_audit"])
            short_tool_a = short_pact["skor_tool_a"]
            short_tool_e = short_pact["skor_tool_e"]
            short_detail_pact = short_pact["detail_pact"]
        else:
            short_tool_a = None
            short_tool_e = None
            short_detail_pact = {
                "tools": {},
                "kriteria": [],
                "pelanggaran_jargon": [],
                "catatan": "Belum ada percakapan mahasiswa yang dapat dinilai pada sesi ini.",
            }

        elapsed_ms = int((time.perf_counter() - started_perf) * 1000)
        feedback = _build_default_feedback(
            status_rapor=status_rapor,
            valid_turns=len(valid_student_rows),
            skor_kom=None,
            skor_kon=None,
            kk_findings=[],
            missing_items=[],
            min_valid_turns=min_valid_turns,
            min_total_words=min_total_words,
            total_valid_words=total_kata_valid,
        )
        yield (
            "payload_ready",
            {
                "id_sesi": session_id,
                "skor_tool_a": short_tool_a,
                "skor_tool_b": None,
                "skor_tool_c": None,
                "skor_tool_d": None,
                "skor_tool_e": short_tool_e,
                "skor_komunikasi_mentah": None,
                "skor_komunikasi_tampil": None,
                "detail_pact": short_detail_pact,
                "skor_prosedur": None,
                "skor_penanganan_ddi": None,
                "skor_kelengkapan": None,
                "skor_konten_mentah": None,
                "skor_konten_tampil": None,
                "detail_butir_konten": {"items": [], "ringkasan_pilar": {}},
                "detail_kesalahan_kritis": {"items": [], "jumlah_temuan": 0, "jumlah_penalti_aktif": 0},
                "total_penalti_prosedur": 0.0,
                "total_penalti_ddi": 0.0,
                "total_penalti_kelengkapan": 0.0,
                "nilai_gabungan_sistem_mentah": None,
                "nilai_gabungan_sistem_tampil": None,
                "nilai_resmi_akhir": None,
                "layak_tampil_vokal": vocal_result["layak_tampil_vokal"],
                "data_pengamatan_vokal": vocal_result["data_pengamatan_vokal"],
                "narasi_pengamatan_vokal": vocal_result["narasi_pengamatan_vokal"],
                "umpan_balik_rapor": feedback,
                "log_audit_sistem": log_audit,
                "detail_pemicu": detail_pemicu,
                "metadata_evaluasi": {
                    "model_llm": None,
                    "versi_rubrik": versi_skenario,
                    "versi_mesin": ENGINE_VERSION,
                    "bobot_komunikasi": w_kom,
                    "bobot_konten": w_kon,
                    "jumlah_giliran_valid": len(valid_student_rows),
                    "total_kata_valid": total_kata_valid,
                    "min_valid_turns": min_valid_turns,
                    "min_total_words": min_total_words,
                    "dievaluasi_at": now_iso,
                    "durasi_proses_ms": elapsed_ms,
                    "alasan_tinjau_dosen": [],
                    "peringatan_belajar": [],
                    "penanda_sesi": list(eligibility["penanda_sesi"]),
                },
                "status_rapor": status_rapor,
                "dievaluasi_at": now_iso,
                "updated_at": now_iso,
            },
        )
        return

    raw_klinis = scenario.get("data_klinis_khusus") or {}
    excluded_ids = set(str(x) for x in (scenario.get("butir_tidak_berlaku") or []))
    if isinstance(raw_klinis, dict) and isinstance(raw_klinis.get("butir_tidak_berlaku"), list):
        excluded_ids.update(str(x) for x in raw_klinis["butir_tidak_berlaku"])

    all_kunci = _extract_kunci_konten(scenario)
    butir_aktif: dict[str, dict[str, Any]] = {}
    for item_id, detail in all_kunci.items():
        if item_id in excluded_ids:
            continue
        pilar = _normalize_pillar(detail.get("kategori", ""))
        if not memuat_ddi and pilar == "ddi":
            continue
        butir_aktif[item_id] = detail

    kesalahan_kritis_rules = _extract_kesalahan_kritis(scenario)

    from app.services.evaluation.pact_rubric import is_backchannel_turn

    transcript_lines: list[str] = []
    valid_mhs_iter = iter(valid_student_rows)
    psn_seq = 0
    for idx, row in enumerate(transcript_rows, start=1):
        teks = str(row.get("teks") or "").strip()
        if not teks:
            continue
        is_mhs = str(row.get("pembicara") or "").lower() == "mahasiswa"
        waktu = int(row.get("waktu_mulai_detik") or 0)
        if is_mhs:
            if row.get("status_asr_valid", True) is False or is_backchannel_turn(teks):
                transcript_lines.append(f"[NON-VALID/BACKCHANNEL | {waktu}s] MAHASISWA: {teks}")
                continue
            v_row = next(valid_mhs_iter, row)
            kode = str(v_row.get("kode_giliran") or f"MHS-{idx:02d}")
            num = int(v_row.get("nomor_giliran_pembicara") or idx)
            transcript_lines.append(f"[{kode} | Giliran #{num} | {waktu}s] MAHASISWA: {teks}")
        else:
            psn_seq += 1
            kode = str(row.get("kode_giliran") or f"PSN-{psn_seq:02d}")
            num = int(row.get("nomor_giliran_pembicara") or psn_seq)
            transcript_lines.append(f"[{kode} | Giliran #{num} | {waktu}s] PASIEN: {teks}")
    transcript_text = "\n".join(transcript_lines)

    # Tahap 2 (Paralel): Konten Klinis & Komunikasi PaCT dijalankan bersamaan
    judge = GeminiEvaluationJudge()
    clinical_prompt = _build_clinical_only_prompt(
        scenario=scenario,
        butir_aktif=butir_aktif,
        kesalahan_kritis=kesalahan_kritis_rules,
        transcript_text=transcript_text,
    )
    pact_prompt = _build_pact_only_prompt(
        scenario=scenario,
        transcript_text=transcript_text,
        detail_pemicu=detail_pemicu,
        jargon_terdeteksi=jargon_terdeteksi,
    )

    async def _run_clinical_stage() -> tuple[str, dict[str, Any], str]:
        ai_clin, model_clin = await judge.generate_json(clinical_prompt, fitur="Evaluasi Konten Klinis")
        raw_kk = ai_clin.get("kesalahan_kritis") if isinstance(ai_clin.get("kesalahan_kritis"), dict) else {}
        raw_butir = ai_clin.get("hasil_butir") if isinstance(ai_clin.get("hasil_butir"), dict) else {}
        clin_eval = evaluate_clinical_and_critical_errors(
            butir_aktif=butir_aktif,
            kesalahan_kritis_rules=kesalahan_kritis_rules,
            raw_butir=raw_butir,
            raw_kk=raw_kk,
            valid_student_rows=valid_student_rows,
            all_student_rows=student_rows,
            memuat_ddi=memuat_ddi,
            jenis_skenario=jenis_skenario,
            mode=mode,
        )
        return "clinical", clin_eval, model_clin

    async def _run_pact_stage() -> tuple[str, dict[str, Any], str]:
        ai_pact, model_pact = await judge.generate_json(pact_prompt, fitur="Evaluasi Komunikasi PaCT")
        pact_ev = evaluate_pact_deterministic(
            ai_pact_klasifikasi=ai_pact.get("pact_klasifikasi"),
            valid_student_rows=valid_student_rows,
            detail_pemicu=detail_pemicu,
            kamus_entries=kamus_entries,
            short_session=False,
            case_category=jenis_skenario,
            force_full_evaluation=True,
        )
        return "pact", pact_ev, model_pact

    clinical_task = asyncio.create_task(_run_clinical_stage())
    pact_task = asyncio.create_task(_run_pact_stage())

    clinical_eval: dict[str, Any] | None = None
    pact_eval: dict[str, Any] | None = None
    used_model: str = ""

    try:
        for finished in asyncio.as_completed([clinical_task, pact_task]):
            kind, result_dict, model_name = await finished
            used_model = used_model or model_name
            if kind == "clinical":
                clinical_eval = result_dict
                log_audit.append(f"[LLM] Konten Klinis selesai menggunakan model '{model_name}'.")
                log_audit.extend(clinical_eval["log_audit"])
                yield (
                    "stage_clinical",
                    {
                        "skor_prosedur": clinical_eval["skor_prosedur"],
                        "skor_penanganan_ddi": clinical_eval["skor_penanganan_ddi"],
                        "skor_kelengkapan": clinical_eval["skor_kelengkapan"],
                        "skor_konten_mentah": clinical_eval["skor_konten_mentah"],
                        "skor_konten_tampil": clinical_eval["skor_konten_tampil"],
                        "detail_butir_konten": clinical_eval["detail_butir_konten"],
                        "detail_kesalahan_kritis": clinical_eval["detail_kesalahan_kritis"],
                        "total_penalti_prosedur": clinical_eval["total_penalti_prosedur"],
                        "total_penalti_ddi": clinical_eval["total_penalti_ddi"],
                        "total_penalti_kelengkapan": clinical_eval["total_penalti_kelengkapan"],
                    },
                )
            else:
                pact_eval = result_dict
                log_audit.append(f"[LLM] Komunikasi PaCT selesai menggunakan model '{model_name}'.")
                log_audit.extend(pact_eval["log_audit"])
                yield (
                    "stage_pact",
                    {
                        "skor_tool_a": pact_eval["skor_tool_a"],
                        "skor_tool_b": pact_eval["skor_tool_b"],
                        "skor_tool_c": pact_eval["skor_tool_c"],
                        "skor_tool_d": pact_eval["skor_tool_d"],
                        "skor_tool_e": pact_eval["skor_tool_e"],
                        "skor_komunikasi_mentah": pact_eval["skor_komunikasi_mentah"],
                        "skor_komunikasi_tampil": pact_eval["skor_komunikasi_tampil"],
                        "detail_pact": pact_eval["detail_pact"],
                    },
                )
    except BaseException:
        for t in (clinical_task, pact_task):
            if not t.done():
                t.cancel()
        raise

    assert clinical_eval is not None and pact_eval is not None

    # Tahap 3 (Instan Python): Kalkulasi Skor Gabungan, Nilai Akhir, & Status Tinjauan Dosen
    skor_komunikasi_mentah: float | None = pact_eval["skor_komunikasi_mentah"]
    skor_komunikasi_tampil: int | None = pact_eval["skor_komunikasi_tampil"]
    skor_konten_mentah: float | None = clinical_eval["skor_konten_mentah"]
    skor_konten_tampil: int | None = clinical_eval["skor_konten_tampil"]
    skor_konten_rentang: list[int] | None = clinical_eval["skor_konten_rentang"]
    alasan_tinjau_dosen: list[str] = list(clinical_eval["alasan_tinjau_dosen"])
    peringatan_belajar: list[str] = list(clinical_eval.get("peringatan_belajar") or [])
    penanda_sesi: list[str] = list(
        dict.fromkeys([*eligibility["penanda_sesi"], *clinical_eval["penanda_sesi"]])
    )
    info_asr: dict[str, Any] = clinical_eval.get("info_asr") or {}

    nilai_gabungan_mentah, nilai_gabungan_tampil = compute_combined_score(
        skor_komunikasi_mentah=skor_komunikasi_mentah,
        skor_konten_mentah=skor_konten_mentah,
        w_kom=w_kom,
        w_kon=w_kon,
        mode=mode,
    )
    durasi_simulasi_detik = max(0, int(session.get("durasi_aktif_detik") or 0))
    batas_waktu_aktif, batas_simulasi_detik, overtime_cfg = _resolve_simulasi_time_config(
        session, scenario, tugas
    )
    terlambat_tenggat = _is_session_late(session, tugas)
    late_cfg = _resolve_late_submission_penalty(tugas) if terlambat_tenggat else 0.0
    (
        nilai_gabungan_mentah,
        nilai_gabungan_tampil,
        penalti_waktu_simulasi,
        melebihi_batas_waktu_simulasi,
        penalti_keterlambatan_tenggat,
    ) = _apply_simulation_overtime_penalty(
        nilai_gabungan_mentah,
        nilai_gabungan_tampil,
        durasi_simulasi_detik,
        time_limit_sec=batas_simulasi_detik,
        batas_waktu_aktif=batas_waktu_aktif,
        overtime_penalty_points=overtime_cfg,
        is_late_submission=terlambat_tenggat,
        late_penalty_points=late_cfg,
    )
    if penalti_waktu_simulasi > 0:
        log_audit.append(
            f"[WAKTU] Durasi simulasi {durasi_simulasi_detik} detik melebihi batas {batas_simulasi_detik // 60} menit ({batas_simulasi_detik} detik): "
            f"pengurangan -{penalti_waktu_simulasi:g} poin pada nilai gabungan."
        )
    if penalti_keterlambatan_tenggat > 0:
        log_audit.append(
            f"[TENGGAT] Praktikum dimulai melewati tenggat tugas: "
            f"pengurangan -{penalti_keterlambatan_tenggat:g} poin pada nilai gabungan."
        )
    escalation = evaluate_escalation_and_status(
        mode=mode,
        skor_komunikasi_mentah=skor_komunikasi_mentah,
        skor_komunikasi_tampil=skor_komunikasi_tampil,
        skor_konten_mentah=skor_konten_mentah,
        skor_konten_tampil=skor_konten_tampil,
        nilai_gabungan_mentah=nilai_gabungan_mentah,
        nilai_gabungan_tampil=nilai_gabungan_tampil,
        alasan_tinjau_dosen=alasan_tinjau_dosen,
        peringatan_belajar=peringatan_belajar,
        is_overridden=bool(
            existing_rapor
            and (
                existing_rapor.get("is_overridden")
                or str(existing_rapor.get("status_rapor") or "") == "selesai_ditinjau"
            )
        ),
        existing_nilai_resmi_akhir=(
            existing_rapor.get("nilai_resmi_akhir")
            if isinstance(existing_rapor, dict)
            else None
        ),
    )
    log_audit.extend(escalation["log_audit"])
    status_rapor = escalation["status_rapor"]
    nilai_resmi_akhir = escalation["nilai_resmi_akhir"]
    alasan_tinjau_unik = escalation["alasan_tinjau_dosen"]
    peringatan_belajar_unik = escalation["peringatan_belajar"]

    yield (
        "stage_final_scores",
        {
            "nilai_gabungan_sistem_mentah": nilai_gabungan_mentah,
            "nilai_gabungan_sistem_tampil": nilai_gabungan_tampil,
            "nilai_resmi_akhir": int(nilai_resmi_akhir) if nilai_resmi_akhir is not None else None,
            "status_rapor": status_rapor,
            "alasan_tinjau_dosen": alasan_tinjau_unik,
            "peringatan_belajar": peringatan_belajar_unik,
            "penalti_waktu_simulasi": penalti_waktu_simulasi,
            "penalti_keterlambatan_tenggat": penalti_keterlambatan_tenggat,
        },
    )

    # Tahap 4 (Narasi & Finalisasi): Umpan Balik Kualitatif & Narasi Pengamatan Vokal
    kk_items_detail = clinical_eval["detail_kesalahan_kritis"]["items"]
    missing_clinical_items = clinical_eval["missing_clinical_items"]
    default_fb = _build_default_feedback(
        status_rapor=status_rapor,
        valid_turns=len(valid_student_rows),
        skor_kom=skor_komunikasi_mentah,
        skor_kon=skor_konten_mentah,
        kk_findings=kk_items_detail,
        missing_items=missing_clinical_items,
        min_valid_turns=min_valid_turns,
        min_total_words=min_total_words,
        total_valid_words=total_kata_valid,
    )

    raw_fb: dict[str, Any] = {}
    gemini_vocal_narrative = ""
    try:
        fb_prompt = _build_feedback_only_prompt(
            scenario=scenario,
            transcript_text=transcript_text,
            skor_komunikasi=skor_komunikasi_tampil,
            skor_konten=skor_konten_tampil,
            kk_findings=kk_items_detail,
            missing_clinical_items=missing_clinical_items,
            vocal_result=vocal_result,
        )
        ai_fb, fb_model = await judge.generate_json(fb_prompt, fitur="Evaluasi Umpan Balik")
        log_audit.append(f"[LLM] Umpan balik selesai menggunakan model '{fb_model}'.")
        if isinstance(ai_fb.get("umpan_balik"), dict):
            raw_fb = ai_fb["umpan_balik"]
        gemini_vocal_narrative = str(ai_fb.get("umpan_balik_vokal") or "").strip()
    except Exception as exc:
        logger.warning("Gagal membuat umpan balik AI (%s); memakai umpan balik bawaan.", exc)
        log_audit.append(f"[LLM] Umpan balik memakai ringkasan bawaan karena kendala sementara ({type(exc).__name__}).")

    def _clean_fb_quote(raw_q: Any, raw_turn: Any = None) -> tuple[str, str | None, int | None]:
        q = str(raw_q or "").strip()
        if not q:
            return "", None, None
        verif = verify_clinical_quote_layered(
            q,
            valid_student_rows,
            kode_giliran=str(raw_turn).strip() if raw_turn else None,
        )
        if verif["sah"]:
            return q, verif["kode_giliran"], verif["waktu_detik"]
        return "", None, None

    fb_kuat = raw_fb.get("kekuatan_utama") if isinstance(raw_fb.get("kekuatan_utama"), dict) else {}
    fb_perbaikan = raw_fb.get("area_perbaikan") if isinstance(raw_fb.get("area_perbaikan"), dict) else {}
    fb_saran = raw_fb.get("saran_praktik") if isinstance(raw_fb.get("saran_praktik"), dict) else {}

    q_kuat, k_kuat, w_kuat = _clean_fb_quote(fb_kuat.get("kutipan"), fb_kuat.get("kode_giliran"))
    q_perb, k_perb, w_perb = _clean_fb_quote(fb_perbaikan.get("kutipan"), fb_perbaikan.get("kode_giliran"))

    saran_poin = [
        {
            "judul": str(p.get("judul") or f"Langkah {i}").strip(),
            "deskripsi": str(p.get("deskripsi") or "").strip(),
        }
        for i, p in enumerate(fb_saran.get("poin") or [], start=1)
        if isinstance(p, dict) and str(p.get("deskripsi") or p.get("judul") or "").strip()
    ]
    if not saran_poin:
        saran_poin = default_fb[2]["poin"]

    umpan_balik_rapor = [
        {
            "kategori": "kekuatan_utama",
            "judul": "Yang Sudah Baik",
            "ringkasan": str(fb_kuat.get("ringkasan") or default_fb[0]["ringkasan"]).strip(),
            "kutipan": q_kuat,
            "kode_giliran": k_kuat if q_kuat else None,
            "waktu_detik": w_kuat,
            "tag": str(fb_kuat.get("tag") or "Sikap profesional terjaga").strip(),
        },
        {
            "kategori": "area_perbaikan",
            "judul": "Perlu Ditingkatkan",
            "ringkasan": str(fb_perbaikan.get("ringkasan") or default_fb[1]["ringkasan"]).strip(),
            "kutipan": q_perb,
            "kode_giliran": k_perb if q_perb else None,
            "waktu_detik": w_perb,
            "tag": str(fb_perbaikan.get("tag") or "Disiplin alur KIE").strip(),
        },
        {
            "kategori": "saran_praktik",
            "judul": "Fokus Latihan Berikut",
            "poin": saran_poin[:4],
            "tag": str(fb_saran.get("tag") or "Rencana latihan berikutnya").strip(),
        },
    ]

    narasi_pengamatan_vokal = (
        gemini_vocal_narrative
        if (vocal_result["layak_tampil_vokal"] and len(gemini_vocal_narrative) >= 20)
        else vocal_result["narasi_pengamatan_vokal"]
    )
    elapsed_ms = int((time.perf_counter() - started_perf) * 1000)

    yield (
        "payload_ready",
        {
            "id_sesi": session_id,
            "skor_tool_a": pact_eval["skor_tool_a"],
            "skor_tool_b": pact_eval["skor_tool_b"],
            "skor_tool_c": pact_eval["skor_tool_c"],
            "skor_tool_d": pact_eval["skor_tool_d"],
            "skor_tool_e": pact_eval["skor_tool_e"],
            "skor_komunikasi_mentah": skor_komunikasi_mentah,
            "skor_komunikasi_tampil": skor_komunikasi_tampil,
            "detail_pact": pact_eval["detail_pact"],
            "skor_prosedur": clinical_eval["skor_prosedur"],
            "skor_penanganan_ddi": clinical_eval["skor_penanganan_ddi"],
            "skor_kelengkapan": clinical_eval["skor_kelengkapan"],
            "skor_konten_mentah": skor_konten_mentah,
            "skor_konten_tampil": skor_konten_tampil,
            "detail_butir_konten": clinical_eval["detail_butir_konten"],
            "detail_kesalahan_kritis": clinical_eval["detail_kesalahan_kritis"],
            "total_penalti_prosedur": clinical_eval["total_penalti_prosedur"],
            "total_penalti_ddi": clinical_eval["total_penalti_ddi"],
            "total_penalti_kelengkapan": clinical_eval["total_penalti_kelengkapan"],
            "nilai_gabungan_sistem_mentah": nilai_gabungan_mentah,
            "nilai_gabungan_sistem_tampil": nilai_gabungan_tampil,
            "nilai_resmi_akhir": int(nilai_resmi_akhir) if nilai_resmi_akhir is not None else None,
            "layak_tampil_vokal": vocal_result["layak_tampil_vokal"],
            "data_pengamatan_vokal": vocal_result["data_pengamatan_vokal"],
            "narasi_pengamatan_vokal": narasi_pengamatan_vokal,
            "umpan_balik_rapor": umpan_balik_rapor,
            "log_audit_sistem": log_audit,
            "detail_pemicu": detail_pemicu,
            "metadata_evaluasi": {
                "model_llm": used_model,
                "versi_rubrik": versi_skenario,
                "versi_mesin": ENGINE_VERSION,
                "bobot_komunikasi": w_kom,
                "bobot_konten": w_kon,
                "jumlah_giliran_valid": len(valid_student_rows),
                "total_kata_valid": total_kata_valid,
                "min_valid_turns": min_valid_turns,
                "min_total_words": min_total_words,
                "dievaluasi_at": now_iso,
                "durasi_proses_ms": elapsed_ms,
                "alasan_tinjau_dosen": alasan_tinjau_unik,
                "peringatan_belajar": peringatan_belajar_unik,
                "penanda_sesi": penanda_sesi,
                "info_asr": info_asr,
                "rentang_skor_konten": skor_konten_rentang,
                "judul_skenario": judul_skenario,
                "kode_skenario": kode_skenario,
                "durasi_simulasi_detik": durasi_simulasi_detik,
                "batas_waktu_simulasi_aktif": batas_waktu_aktif,
                "batas_waktu_simulasi_detik": batas_simulasi_detik if batas_waktu_aktif else None,
                "melebihi_batas_waktu_simulasi": melebihi_batas_waktu_simulasi,
                "penalti_waktu_simulasi": penalti_waktu_simulasi,
                "penalti_waktu_simulasi_konfig": overtime_cfg,
                "terlambat_tenggat": terlambat_tenggat,
                "penalti_keterlambatan_tenggat": penalti_keterlambatan_tenggat,
                "penalti_keterlambatan_konfig": _resolve_late_submission_penalty(tugas),
                "deadline_tugas": tugas.get("deadline") if isinstance(tugas, dict) else None,
            },
            "status_rapor": status_rapor,
            "dievaluasi_at": now_iso,
            "updated_at": now_iso,
        },
    )
