import re
from typing import Any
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
    PENANDA_SESI_PENDEK,
    PENANDA_SESI_SINGKAT,
    SessionTriageResult,
    TriggerTraceItem,
)


def build_initial_trigger_traces(konfigurasi_pemicu: dict[str, Any] | None) -> list[TriggerTraceItem]:
    """Mengubah konfigurasi_pemicu dari skenario_praktikum menjadi daftar trace awal."""
    cfg = konfigurasi_pemicu or {}
    traces: list[TriggerTraceItem] = []

    for idx, item in enumerate(cfg.get("informasi_kunci") or [], start=1):
        if not isinstance(item, dict):
            continue
        kode = str(item.get("kode") or f"IK-{idx:02d}").strip()
        if kode:
            traces.append(
                TriggerTraceItem(
                    kode=kode,
                    kategori="informasi_kunci",
                    mode=item.get("mode"),
                    kutipan_pasien=str(item.get("hal") or item.get("teks") or "").strip() or None,
                )
            )

    raw_cues = cfg.get("isyarat_emosi") or cfg.get("cue") or []
    for idx, item in enumerate(raw_cues, start=1):
        if not isinstance(item, dict):
            continue
        kode = str(item.get("kode") or f"CUE-{idx:02d}").strip()
        if kode:
            traces.append(
                TriggerTraceItem(
                    kode=kode,
                    kategori="cue",
                    mode=item.get("jenis") or item.get("jenis_atau_sifat"),
                    kutipan_pasien=str(item.get("kalimat") or item.get("teks") or "").strip() or None,
                )
            )

    raw_probes = cfg.get("probe_bingung") or cfg.get("probe") or []
    for idx, item in enumerate(raw_probes, start=1):
        if not isinstance(item, dict):
            continue
        kode = str(item.get("kode") or f"PRB-{idx:02d}").strip()
        if kode:
            traces.append(
                TriggerTraceItem(
                    kode=kode,
                    kategori="probe",
                    mode=item.get("sifat") or item.get("jenis_atau_sifat"),
                    kutipan_pasien=str(item.get("kalimat") or item.get("teks") or "").strip() or None,
                )
            )

    return traces


def update_trigger_traces_from_transcript(
    traces: list[TriggerTraceItem],
    transcript_rows: list[dict[str, Any]],
) -> list[TriggerTraceItem]:
    """
    Memetakan kemunculan pemicu dari transkrip_dialog dan menandai jendela respons
    mahasiswa (giliran langsung + 2 giliran mahasiswa sesudahnya sesuai rubrik).
    """
    from app.services.evaluation.pact_rubric import is_backchannel_turn

    student_turns = [
        r for r in transcript_rows
        if str(r.get("pembicara")).lower() == "mahasiswa"
        and r.get("status_asr_valid", True) is not False
        and not is_backchannel_turn(str(r.get("teks") or ""))
    ]
    patient_turns = [
        r for r in transcript_rows if str(r.get("pembicara")).lower() == "pasien"
    ]

    trace_map = {t.kode.strip().upper(): t.model_copy(deep=True) for t in traces}

    for p_row in patient_turns:
        raw_pemicu = str(p_row.get("pemicu_terkait") or "").strip()
        if not raw_pemicu:
            continue

        codes = [
            part.strip().upper()
            for part in re.split(r"[,;]+", raw_pemicu)
            if part.strip()
        ]
        matched_codes = [c for c in codes if c in trace_map]
        if not matched_codes:
            continue

        p_urutan = int(p_row.get("urutan_global") or 0)
        following_student = [
            s for s in student_turns if int(s.get("urutan_global") or 0) > p_urutan
        ][:3]

        for pemicu_kode in matched_codes:
            tr = trace_map[pemicu_kode]
            tr.sudah_dimunculkan = True
            tr.giliran_pasien_muncul = p_urutan
            tr.kode_giliran_pasien = p_row.get("kode_giliran")
            tr.kutipan_pasien = p_row.get("teks")

            if following_student:
                tr.sudah_direspons = True
                tr.giliran_mahasiswa_respons = [
                    int(s.get("nomor_giliran_pembicara") or 0) for s in following_student
                ]
                tr.kode_giliran_mahasiswa = [
                    str(s.get("kode_giliran") or "") for s in following_student if s.get("kode_giliran")
                ]
                tr.kutipan_mahasiswa = [
                    str(s.get("teks") or "") for s in following_student if s.get("teks")
                ]
                tr.status_pemicu = "tergali_dan_direspons"
            else:
                tr.status_pemicu = "muncul_belum_direspons"

    # Fallback pencocokan berbasis kata kunci bila kolom pemicu_terkait pada transkrip kosong
    # Hanya memindai giliran PASIEN agar ucapan mahasiswa tidak salah dianggap pemicu pasien (IK/CUE/PRB).
    import re as _re

    def _kw(text: str) -> set[str]:
        stops = {
            "yang", "dan", "atau", "dengan", "untuk", "pada", "dari", "saya",
            "anda", "pasien", "obat", "tidak", "sudah", "belum", "kalau", "jika",
        }
        return {t for t in _re.findall(r"[a-zA-Z0-9\u00C0-\u024F]{3,}", text.lower()) if t not in stops}

    for tr in trace_map.values():
        if tr.sudah_dimunculkan or not tr.kutipan_pasien:
            continue
        target_kw = _kw(tr.kutipan_pasien)
        if not target_kw:
            continue
        needed = 1 if len(target_kw) <= 2 else max(2, (len(target_kw) + 1) // 2)

        for row in patient_turns:
            row_text = str(row.get("teks") or "")
            if len(target_kw & _kw(row_text)) >= needed:
                row_urutan = int(row.get("urutan_global") or 0)
                tr.sudah_dimunculkan = True
                tr.giliran_pasien_muncul = row_urutan
                tr.kode_giliran_pasien = row.get("kode_giliran")
                tr.kutipan_pasien = row_text
                following = [
                    s for s in student_turns if int(s.get("urutan_global") or 0) > row_urutan
                ][:3]
                if following:
                    tr.sudah_direspons = True
                    tr.giliran_mahasiswa_respons = [
                        int(s.get("nomor_giliran_pembicara") or 0) for s in following
                    ]
                    tr.kode_giliran_mahasiswa = [
                        str(s.get("kode_giliran") or "") for s in following if s.get("kode_giliran")
                    ]
                    tr.kutipan_mahasiswa = [
                        str(s.get("teks") or "") for s in following if s.get("teks")
                    ]
                    tr.status_pemicu = "tergali_dan_direspons"
                else:
                    tr.status_pemicu = "muncul_belum_direspons"
                break

    return list(trace_map.values())


def evaluate_session_triage(
    *,
    mode: str,
    jumlah_giliran_valid: int,
    persentase_aspek_dapat_dinilai: float,
    traces: list[TriggerTraceItem],
    total_kata_valid: int | None = None,
    min_valid_turns: int = 5,
    min_total_words: int = 80,
    ada_kesalahan_kritis: bool = False,
    ada_koreksi_kesalahan_kritis: bool = False,
    ada_butir_kritis_ambigu: bool = False,
    persentase_butir_ambigu: float = 0.0,
    ada_butir_kritis_terlewat_karena_audio: bool = False,
    ada_kegagalan_asr: bool = False,
    ada_perintah_sistem_di_transkrip: bool = False,
    ada_aspek_data_terbatas: bool = False,
    gagal_total_tanpa_data_layak: bool = False,
) -> SessionTriageResult:
    """
    Menentukan status_evaluasi, perlu_ditinjau_dosen, alasan_tinjau_dosen,
    dan penanda_khusus secara deterministik berdasarkan Pedoman Penilaian VIKIE Adaptif.
    """
    penanda: list[str] = []
    alasan_tinjau: list[str] = []

    semua_tergali = (
        all(t.status_pemicu == "tergali_dan_direspons" for t in traces) if traces else True
    )

    if ada_kegagalan_asr:
        penanda.append(PENANDA_PERIKSA_AUDIO)
    if ada_perintah_sistem_di_transkrip:
        penanda.append(PENANDA_MEMPENGARUHI_PENILAIAN)
    if ada_aspek_data_terbatas:
        penanda.append(PENANDA_DATA_TERBATAS)

    # Seluruh sesi tidak dapat dinilai sama sekali (gagal total / tidak ada giliran valid)
    if gagal_total_tanpa_data_layak or jumlah_giliran_valid <= 0:
        return SessionTriageResult(
            status_evaluasi="tidak_dapat_dinilai",
            perlu_ditinjau_dosen=False,
            alasan_tinjau_dosen=[],
            penanda_khusus=penanda,
            semua_pemicu_tergali=semua_tergali,
        )

    # Gerbang kelayakan sesi adaptif (Tahap 1)
    kata_kurang = total_kata_valid is None or total_kata_valid < min_total_words
    sesi_singkat = jumlah_giliran_valid < min_valid_turns and kata_kurang
    if sesi_singkat or persentase_aspek_dapat_dinilai < 60.0:
        if sesi_singkat and PENANDA_SESI_SINGKAT not in penanda:
            penanda.append(PENANDA_SESI_SINGKAT)
        if mode == "praktikum":
            return SessionTriageResult(
                status_evaluasi="tidak_cukup_data",
                perlu_ditinjau_dosen=False,
                alasan_tinjau_dosen=[],
                penanda_khusus=penanda,
                semua_pemicu_tergali=semua_tergali,
            )

    # Mode Latihan Mandiri: tidak masuk antrean tinjau dosen, cek kelengkapan penggalian
    if mode != "praktikum":
        if not semua_tergali and PENANDA_PENILAIAN_TERLEWAT not in penanda:
            penanda.append(PENANDA_PENILAIAN_TERLEWAT)
        return SessionTriageResult(
            status_evaluasi="selesai_otomatis",
            perlu_ditinjau_dosen=False,
            alasan_tinjau_dosen=[],
            penanda_khusus=penanda,
            semua_pemicu_tergali=semua_tergali,
        )

    # Mode Praktikum: evaluasi pemicu status "perlu_ditinjau_dosen"
    if ada_kesalahan_kritis:
        alasan_tinjau.append(ALASAN_KESALAHAN_KRITIS)
    if ada_koreksi_kesalahan_kritis:
        alasan_tinjau.append(ALASAN_KOREKSI_KESALAHAN_KRITIS)
    if ada_butir_kritis_ambigu:
        alasan_tinjau.append(ALASAN_BUTIR_KRITIS_AMBIGU)
    if persentase_butir_ambigu > 25.0:
        alasan_tinjau.append(ALASAN_AMBIGU_LEBIH_25_PERSEN)
    if ada_butir_kritis_terlewat_karena_audio:
        alasan_tinjau.append(ALASAN_AUDIO_BUTIR_KRITIS)

    perlu_tinjau = len(alasan_tinjau) > 0
    status_akhir = "perlu_ditinjau_dosen" if perlu_tinjau else "selesai_otomatis"

    return SessionTriageResult(
        status_evaluasi=status_akhir,
        perlu_ditinjau_dosen=perlu_tinjau,
        alasan_tinjau_dosen=alasan_tinjau,
        penanda_khusus=penanda,
        semua_pemicu_tergali=semua_tergali,
    )