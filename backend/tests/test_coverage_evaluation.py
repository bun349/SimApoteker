"""Targeted coverage tests for app/repositories/evaluation_repo.py and app/api/routes/evaluation.py."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi.testclient import TestClient
import pytest

from app.api.routes import evaluation as eval_routes
from app.repositories.evaluation_repo import SupabaseEvaluationRepository
from tests.conftest import (
    FakeSupabaseClient,
    KELAS_AKTIF_1,
    KELAS_ARSIP_3,
    KELAS_LAIN_2,
    SKENARIO_AKUT_ID,
    SKENARIO_WARFARIN_ID,
    TOKEN_DOSEN,
    TOKEN_DOSEN_LAIN,
    TOKEN_MAHASISWA,
    TUGAS_AKTIF_1,
    USER_DOSEN_1,
    USER_MHS_1,
    USER_MHS_2,
    auth_header,
)


def _now_iso(offset_min: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=offset_min)).isoformat()


def _seed_session(
    fake_supabase: FakeSupabaseClient,
    *,
    sid: str,
    student_id: str = USER_MHS_1,
    scenario_id: str = SKENARIO_WARFARIN_ID,
    mode: str = "praktikum",
    status_evaluasi: str = "selesai_otomatis",
    perlu_ditinjau: bool = False,
    alasan: list[str] | None = None,
    valid_turns: int = 6,
    offset_min: int = 0,
) -> dict[str, Any]:
    row = {
        "id": sid,
        "kode_sesi": f"SES-{sid[:6].upper()}",
        "id_mahasiswa": student_id,
        "id_skenario": scenario_id,
        "mode": mode,
        "jumlah_giliran_mahasiswa": valid_turns,
        "jumlah_giliran_valid": valid_turns,
        "status_evaluasi": status_evaluasi,
        "perlu_ditinjau_dosen": perlu_ditinjau,
        "alasan_tinjau_dosen": alasan or [],
        "penanda_khusus": [],
        "waktu_mulai": _now_iso(offset_min - 5),
        "waktu_selesai": _now_iso(offset_min),
        "durasi_aktif_detik": 300,
    }
    fake_supabase.tables["sesi_simulasi"].append(row)
    return row


def _seed_rapor(
    fake_supabase: FakeSupabaseClient,
    *,
    sid: str,
    status_rapor: str = "otomatis",
    nilai_sistem: int | None = 82,
    nilai_resmi: int | None = None,
    is_overridden: bool = False,
    kk_items: list[dict[str, Any]] | None = None,
    butir_items: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    row = {
        "id": f"rp-{sid}",
        "id_sesi": sid,
        "skor_tool_a": 80,
        "skor_tool_b": 75,
        "skor_tool_c": None,
        "skor_tool_d": 85,
        "skor_tool_e": 70,
        "detail_pact": {"tools": {"C": {"skor": 65}}},
        "skor_komunikasi_mentah": 75.0,
        "skor_komunikasi_tampil": 75,
        "skor_prosedur": 80.0,
        "skor_penanganan_ddi": 90.0,
        "skor_kelengkapan": 80.0,
        "skor_konten_mentah": 84.0,
        "skor_konten_tampil": 84,
        "nilai_gabungan_sistem_mentah": float(nilai_sistem) if nilai_sistem is not None else None,
        "nilai_gabungan_sistem_tampil": nilai_sistem,
        "nilai_resmi_akhir": nilai_resmi,
        "is_overridden": is_overridden,
        "status_rapor": status_rapor,
        "detail_kesalahan_kritis": {"items": kk_items or []},
        "detail_butir_konten": {"items": butir_items or []},
        "log_audit_sistem": [],
        "metadata_evaluasi": meta or {},
    }
    fake_supabase.tables["rapor_penilaian"].append(row)
    return row


# ---------------------------------------------------------------------------
# evaluation_repo.py: _get_dosen_recap_sync & _get_dosen_review_queue_sync
# ---------------------------------------------------------------------------


class TestEvaluationRepoRecapAndQueue:
    def test_get_dosen_recap_active_vs_archived_status_and_radar(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseEvaluationRepository(fake_supabase)

        # Add extra students: one in KELAS_AKTIF_1, one in KELAS_ARSIP_3
        mhs_aktif_2 = "11111111-1111-4111-8111-111111111191"
        mhs_aktif_3 = "11111111-1111-4111-8111-111111111192"
        mhs_arsip = "11111111-1111-4111-8111-111111111193"
        fake_supabase.tables["pengguna"].extend(
            [
                {
                    "id": mhs_aktif_2,
                    "nama_lengkap": "Dina Aktif",
                    "nomor_induk": "260110220091",
                    "email": "dina@mail.unpad.ac.id",
                    "peran": "mahasiswa",
                    "id_kelas": KELAS_AKTIF_1,
                    "is_active": True,
                },
                {
                    "id": mhs_aktif_3,
                    "nama_lengkap": "Eka Aktif",
                    "nomor_induk": "260110220092",
                    "email": "eka@mail.unpad.ac.id",
                    "peran": "mahasiswa",
                    "id_kelas": KELAS_AKTIF_1,
                    "is_active": True,
                },
                {
                    "id": mhs_arsip,
                    "nama_lengkap": "Fajar Arsip",
                    "nomor_induk": "260110220093",
                    "email": "fajar@mail.unpad.ac.id",
                    "peran": "mahasiswa",
                    "id_kelas": KELAS_ARSIP_3,
                    "is_active": True,
                },
            ]
        )

        # Add a second task on KELAS_ARSIP_3
        tugas_arsip = "66666666-6666-4666-8666-666666666699"
        fake_supabase.tables["tugas_praktikum"].append(
            {
                "id": tugas_arsip,
                "id_kelas": KELAS_ARSIP_3,
                "id_skenario": SKENARIO_AKUT_ID,
                "id_dosen_penugasan": USER_DOSEN_1,
                "deadline": _now_iso(-120),
                "status": "Diarsipkan",
                "created_at": _now_iso(-200),
            }
        )

        # USER_MHS_1: two attempts on same scenario (older berjalan without rapor vs newer selesai_ditinjau with rapor)
        _seed_session(
            fake_supabase,
            sid="s-old-berjalan",
            student_id=USER_MHS_1,
            status_evaluasi="berjalan",
            offset_min=-30,
        )
        _seed_session(
            fake_supabase,
            sid="s-m1-done",
            student_id=USER_MHS_1,
            status_evaluasi="selesai_ditinjau",
            offset_min=-10,
        )
        _seed_rapor(
            fake_supabase,
            sid="s-m1-done",
            status_rapor="selesai_ditinjau",
            nilai_sistem=78,
            nilai_resmi=85,
            is_overridden=True,
            kk_items=[
                {
                    "id": "KK-01",
                    "judul": "Rekomendasi ibuprofen tanpa cek warfarin",
                    "kategori": "Penanganan DDI",
                    "dikoreksi": False,
                },
                {
                    "id": "KK-02",
                    "judul": "Sudah dikoreksi",
                    "kategori": "Prosedur",
                    "dikoreksi": True,
                },
            ],
            butir_items=[
                {"kode": "K-07", "parameter": "Tanda bahaya", "kategori": "Kelengkapan", "status": "terlewat", "berlaku": True},
                {"kode": "K-08", "parameter": "Tidak berlaku", "kategori": "Kelengkapan", "status": "terlewat", "berlaku": False},
            ],
        )

        # mhs_aktif_2: perlu_ditinjau_dosen
        _seed_session(
            fake_supabase,
            sid="s-m2-review",
            student_id=mhs_aktif_2,
            status_evaluasi="perlu_ditinjau_dosen",
            perlu_ditinjau=True,
            offset_min=-5,
        )
        _seed_rapor(
            fake_supabase,
            sid="s-m2-review",
            status_rapor="perlu_ditinjau_dosen",
            nilai_sistem=62,
            butir_items=[
                {"kode": "K-07", "parameter": "Tanda bahaya", "kategori": "Kelengkapan", "status": "parsial", "berlaku": True},
            ],
        )

        # mhs_aktif_3: tidak_cukup_data
        _seed_session(
            fake_supabase,
            sid="s-m3-tcd",
            student_id=mhs_aktif_3,
            status_evaluasi="tidak_cukup_data",
            valid_turns=2,
            offset_min=-2,
        )
        _seed_rapor(
            fake_supabase,
            sid="s-m3-tcd",
            status_rapor="tidak_cukup_data",
            nilai_sistem=None,
        )

        # 1. only_active_classes=True excludes KELAS_ARSIP_3 & Fajar Arsip
        recap_active = repo._get_dosen_recap_sync(
            id_dosen=USER_DOSEN_1,
            only_active_classes=True,
        )
        kelas_ids_active = {k["id"] for k in recap_active["filters"]["kelas_list"]}
        assert KELAS_AKTIF_1 in kelas_ids_active
        assert KELAS_ARSIP_3 not in kelas_ids_active
        assert recap_active["summary"]["perlu_ditinjau_count"] == 1
        assert recap_active["summary"]["tidak_cukup_data_count"] == 1
        assert recap_active["weakest_pillar"] == "C"  # fallback from detail_pact.tools.C.skor = 65

        # Clinical error radar: KK-01 ranked before K-07 (kesalahan_kritis first)
        radar = recap_active["clinical_error_radar"]
        assert len(radar) == 2
        assert radar[0]["kode"] == "KK-01"
        assert radar[0]["tipe"] == "kesalahan_kritis"
        assert radar[1]["kode"] == "K-07"
        assert radar[1]["jumlah_praktikan"] == 2

        # 2. only_active_classes=False includes KELAS_ARSIP_3
        recap_all = repo._get_dosen_recap_sync(
            id_dosen=USER_DOSEN_1,
            only_active_classes=False,
        )
        kelas_ids_all = {k["id"] for k in recap_all["filters"]["kelas_list"]}
        assert KELAS_ARSIP_3 in kelas_ids_all

        # 3. Filter by status_filter, search, id_tugas, and out-of-scope id_kelas
        recap_filtered = repo._get_dosen_recap_sync(
            id_dosen=USER_DOSEN_1,
            id_kelas=KELAS_AKTIF_1,
            id_tugas=TUGAS_AKTIF_1,
            status_filter="perlu_ditinjau",
            search="Dina",
        )
        assert len(recap_filtered["students"]) == 1
        assert recap_filtered["students"][0]["id_mahasiswa"] == mhs_aktif_2

        recap_out_of_scope = repo._get_dosen_recap_sync(
            id_dosen=USER_DOSEN_1,
            id_kelas=KELAS_LAIN_2,
        )
        assert recap_out_of_scope["students"] == []

    def test_get_dosen_review_queue_oral_doc_and_filters(
        self, fake_supabase: FakeSupabaseClient
    ) -> None:
        repo = SupabaseEvaluationRepository(fake_supabase)

        # S1: Oral critical error + doc review -> priority 1 + "+ Dokumentasi"
        _seed_session(
            fake_supabase,
            sid="q-s1-both",
            student_id=USER_MHS_1,
            status_evaluasi="perlu_ditinjau_dosen",
            perlu_ditinjau=True,
            alasan=["Kesalahan kritis terdeteksi"],
            offset_min=-10,
        )
        _seed_rapor(
            fake_supabase,
            sid="q-s1-both",
            status_rapor="perlu_ditinjau_dosen",
            nilai_sistem=55,
            kk_items=[{"id": "KK-01", "judul": "NSAID + Warfarin", "dikoreksi": False}],
        )
        fake_supabase.tables["penilaian_dokumentasi"].append(
            {
                "id": "de-1",
                "id_sesi": "q-s1-both",
                "status_penilaian": "perlu_ditinjau_dosen",
                "skor_dokumentasi_tampil": 60,
                "detail_konsistensi_fabrikasi": [{"jenis": "fabrikasi", "alasan": "Data tidak diucapkan"}],
                "metadata_evaluasi": {},
            }
        )

        # S2: Oral done, ONLY doc review with fabrikasi -> priority 1, target_tab="dokumentasi"
        _seed_session(
            fake_supabase,
            sid="q-s2-doc-fab",
            student_id=USER_MHS_1,
            status_evaluasi="selesai_ditinjau",
            perlu_ditinjau=False,
            offset_min=-8,
        )
        _seed_rapor(
            fake_supabase,
            sid="q-s2-doc-fab",
            status_rapor="selesai_ditinjau",
            nilai_sistem=85,
            nilai_resmi=85,
        )
        fake_supabase.tables["penilaian_dokumentasi"].append(
            {
                "id": "de-2",
                "id_sesi": "q-s2-doc-fab",
                "status_penilaian": "perlu_ditinjau_dosen",
                "skor_dokumentasi_tampil": 50,
                "detail_konsistensi_fabrikasi": [{"jenis": "fabrikasi", "alasan": "Fabrikasi catatan"}],
                "metadata_evaluasi": {},
            }
        )

        # S3: Oral late self-correction -> priority 2
        _seed_session(
            fake_supabase,
            sid="q-s3-late",
            student_id=USER_MHS_1,
            status_evaluasi="perlu_ditinjau_dosen",
            perlu_ditinjau=True,
            offset_min=-6,
        )
        _seed_rapor(
            fake_supabase,
            sid="q-s3-late",
            status_rapor="perlu_ditinjau_dosen",
            nilai_sistem=70,
            kk_items=[{"id": "KK-01", "judul": "Koreksi telat", "dikoreksi": False, "status_koreksi": "Terlambat"}],
        )

        # S4: Oral ambiguous item -> priority 3
        _seed_session(
            fake_supabase,
            sid="q-s4-ambig",
            student_id=USER_MHS_1,
            status_evaluasi="perlu_ditinjau_dosen",
            perlu_ditinjau=True,
            offset_min=-4,
        )
        _seed_rapor(
            fake_supabase,
            sid="q-s4-ambig",
            status_rapor="perlu_ditinjau_dosen",
            nilai_sistem=76,
            butir_items=[{"kode": "K-04", "parameter": "Deteksi DDI", "ambigu": True}],
        )

        # S5: Doc-only fallback review -> priority 2
        _seed_session(
            fake_supabase,
            sid="q-s5-doc-fb",
            student_id=USER_MHS_1,
            status_evaluasi="selesai_otomatis",
            perlu_ditinjau=False,
            offset_min=-2,
        )
        _seed_rapor(fake_supabase, sid="q-s5-doc-fb", status_rapor="otomatis", nilai_sistem=88)
        fake_supabase.tables["penilaian_dokumentasi"].append(
            {
                "id": "de-5",
                "id_sesi": "q-s5-doc-fb",
                "status_penilaian": "perlu_ditinjau_dosen",
                "skor_dokumentasi_tampil": 72,
                "detail_konsistensi_fabrikasi": [],
                "metadata_evaluasi": {"fallback_used": True},
            }
        )

        queue = repo._get_dosen_review_queue_sync(
            id_dosen=USER_DOSEN_1,
            id_kelas=KELAS_AKTIF_1,
            id_tugas=TUGAS_AKTIF_1,
            search="Budi",
        )
        assert queue["total_antrean"] == 5
        by_sid = {item["id_sesi"]: item for item in queue["items"]}

        assert "+ Dokumentasi" in by_sid["q-s1-both"]["pemicu_judul"]
        assert by_sid["q-s1-both"]["priority_rank"] == 1
        assert by_sid["q-s1-both"]["target_tab"] == "klinis"

        assert by_sid["q-s2-doc-fab"]["target_tab"] == "dokumentasi"
        assert by_sid["q-s2-doc-fab"]["prioritas"] == "tinggi"

        assert by_sid["q-s3-late"]["prioritas"] == "sedang"
        assert by_sid["q-s4-ambig"]["prioritas"] == "rendah"
        assert by_sid["q-s5-doc-fb"]["prioritas"] == "sedang"
        assert by_sid["q-s5-doc-fb"]["target_tab"] == "dokumentasi"

        # Non-matching search returns empty queue
        empty_q = repo._get_dosen_review_queue_sync(id_dosen=USER_DOSEN_1, search="TidakAdaNamaIni")
        assert empty_q["total_antrean"] == 0


# ---------------------------------------------------------------------------
# evaluation.py router tests (SSE stream, dosen review, documentation eval)
# ---------------------------------------------------------------------------


class TestEvaluationRouterEndpoints:
    def test_stream_session_rapor_endpoint_stages_cached_and_errors(
        self,
        client: TestClient,
        fake_supabase: FakeSupabaseClient,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        mhs_headers = auth_header(TOKEN_MAHASISWA)

        # 404 missing session
        assert client.get("/api/evaluation/rapor/missing-sid/stream", headers=mhs_headers).status_code == 404

        # 409 running session
        _seed_session(fake_supabase, sid="sse-running", mode="mandiri", status_evaluasi="berjalan")
        assert client.get("/api/evaluation/rapor/sse-running/stream", headers=mhs_headers).status_code == 409

        # 403 mahasiswa cannot force re-eval on praktikum
        _seed_session(fake_supabase, sid="sse-prak", mode="praktikum", status_evaluasi="selesai_otomatis")
        assert client.get("/api/evaluation/rapor/sse-prak/stream?force=true", headers=mhs_headers).status_code == 403

        # Happy path streaming stages + persisting payload_ready
        _seed_session(fake_supabase, sid="sse-fresh", mode="mandiri", status_evaluasi="selesai_otomatis")

        async def _fake_stream_eval(**_kwargs: Any):
            yield ("stage_init", {"audio_memadai": True})
            yield ("stage_klinis", {"skor_konten_tampil": 88})
            yield ("stage_komunikasi", {"skor_komunikasi_tampil": 80})
            yield (
                "payload_ready",
                {
                    "skor_komunikasi_tampil": 80,
                    "skor_konten_tampil": 88,
                    "nilai_gabungan_sistem_tampil": 86,
                    "status_rapor": "otomatis",
                    "metadata_evaluasi": {"alasan_tinjau_dosen": [], "penanda_sesi": []},
                },
            )

        monkeypatch.setattr(eval_routes, "stream_evaluate_session_comprehensive", _fake_stream_eval)

        r_stream = client.get("/api/evaluation/rapor/sse-fresh/stream", headers=mhs_headers)
        assert r_stream.status_code == 200
        body = r_stream.text
        assert "event: stage_init" in body
        assert "event: stage_klinis" in body
        assert "event: stage_komunikasi" in body
        assert "event: stage_complete" in body
        # Persisted to rapor_penilaian
        assert any(r["id_sesi"] == "sse-fresh" for r in fake_supabase.tables["rapor_penilaian"])

        # Cached stream returns stage_complete directly without calling stream_evaluate_session_comprehensive
        async def _should_not_run(**_kwargs: Any):
            raise AssertionError("Should use cached rapor")
            yield  # pragma: no cover

        monkeypatch.setattr(eval_routes, "stream_evaluate_session_comprehensive", _should_not_run)
        r_cached = client.get("/api/evaluation/rapor/sse-fresh/stream", headers=mhs_headers)
        assert r_cached.status_code == 200
        assert "event: stage_complete" in r_cached.text

        # Exception inside stream emits event: error
        _seed_session(fake_supabase, sid="sse-err", mode="mandiri", status_evaluasi="selesai_otomatis")

        async def _failing_stream(**_kwargs: Any):
            raise RuntimeError("gemini exploded")
            yield  # pragma: no cover

        monkeypatch.setattr(eval_routes, "stream_evaluate_session_comprehensive", _failing_stream)
        r_err = client.get("/api/evaluation/rapor/sse-err/stream", headers=mhs_headers)
        assert r_err.status_code == 200
        assert "event: error" in r_err.text

    def test_put_dosen_rapor_review_endpoint(
        self, client: TestClient, fake_supabase: FakeSupabaseClient
    ) -> None:
        dosen_headers = auth_header(TOKEN_DOSEN)
        dosen_lain_headers = auth_header(TOKEN_DOSEN_LAIN)
        mhs_headers = auth_header(TOKEN_MAHASISWA)

        payload = {
            "id_dosen": USER_DOSEN_1,
            "is_overridden": True,
            "skor_komunikasi_dosen": 80,
            "skor_konten_dosen": 90,
            "nilai_resmi_akhir": 88,
            "catatan_override_butir": {"K-04": "Sudah dijelaskan"},
            "komentar_dosen_untuk_mahasiswa": "Bagus, pertahankan.",
            "alasan_perubahan": "Mahasiswa menyampaikan secara implisit.",
        }

        # 403 mahasiswa cannot call dosen review
        assert client.put("/api/evaluation/dosen/rapor/any/review", json=payload, headers=mhs_headers).status_code == 403

        # 404 missing session
        assert client.put("/api/evaluation/dosen/rapor/missing/review", json=payload, headers=dosen_headers).status_code == 404

        # 400 mandiri session rejected
        _seed_session(fake_supabase, sid="rev-mandiri", mode="mandiri", status_evaluasi="selesai_otomatis")
        assert client.put("/api/evaluation/dosen/rapor/rev-mandiri/review", json=payload, headers=dosen_headers).status_code == 400

        # 403 out-of-scope dosen (USER_MHS_1 is in KELAS_AKTIF_1 owned by DOSEN_1, not DOSEN_2)
        _seed_session(fake_supabase, sid="rev-prak", mode="praktikum", status_evaluasi="perlu_ditinjau_dosen")
        assert client.put("/api/evaluation/dosen/rapor/rev-prak/review", json=payload, headers=dosen_lain_headers).status_code == 403

        # 404 rapor not yet created
        assert client.put("/api/evaluation/dosen/rapor/rev-prak/review", json=payload, headers=dosen_headers).status_code == 404

        # 400 tidak_dapat_dinilai with 0 valid turns
        _seed_session(
            fake_supabase,
            sid="rev-zero",
            mode="praktikum",
            status_evaluasi="tidak_dapat_dinilai",
            valid_turns=0,
        )
        _seed_rapor(fake_supabase, sid="rev-zero", status_rapor="tidak_dapat_dinilai", nilai_sistem=None)
        assert client.put("/api/evaluation/dosen/rapor/rev-zero/review", json=payload, headers=dosen_headers).status_code == 400

        # 200 success via PUT /dosen/rapor/{sid}/review (dipakai frontend antrean.ts)
        _seed_rapor(fake_supabase, sid="rev-prak", status_rapor="perlu_ditinjau_dosen", nilai_sistem=74)
        r_put = client.put("/api/evaluation/dosen/rapor/rev-prak/review", json=payload, headers=dosen_headers)
        assert r_put.status_code == 200
        body = r_put.json()
        assert body["rapor"]["nilai_resmi_akhir"] == 88
        assert body["rapor"]["nilai_gabungan_sistem_tampil"] == 74  # system score untouched
        assert body["rapor"]["status_rapor"] == "selesai_ditinjau"
        assert any("[TINJAUAN DOSEN]" in entry for entry in body["rapor"]["log_audit_sistem"])

    def test_documentation_evaluation_and_dosen_doc_review_endpoints(
        self,
        client: TestClient,
        fake_supabase: FakeSupabaseClient,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        mhs_headers = auth_header(TOKEN_MAHASISWA)
        dosen_headers = auth_header(TOKEN_DOSEN)
        dosen_lain_headers = auth_header(TOKEN_DOSEN_LAIN)

        # 404 missing session
        assert client.get("/api/evaluation/dokumentasi/missing", headers=mhs_headers).status_code == 404
        assert client.post("/api/evaluation/dokumentasi/missing", headers=mhs_headers).status_code == 404

        # 409 running session
        _seed_session(fake_supabase, sid="doc-run", mode="praktikum", status_evaluasi="berjalan")
        assert client.get("/api/evaluation/dokumentasi/doc-run", headers=mhs_headers).status_code == 409

        # Session without documentation -> exists=False
        _seed_session(fake_supabase, sid="doc-prak", mode="praktikum", status_evaluasi="selesai_otomatis")

        async def _fake_doc_eval(**kwargs: Any) -> dict[str, Any]:
            doc = kwargs.get("documentation")
            if not doc:
                return {"status_penilaian": "belum_diisi", "skor_dokumentasi_tampil": 0}
            return {
                "id_dokumentasi": doc["id"],
                "status_penilaian": "otomatis",
                "skor_kelengkapan": 85.0,
                "skor_akurasi_klinis": 80.0,
                "skor_konsistensi_transkrip": 90.0,
                "skor_dokumentasi_mentah": 85.0,
                "skor_dokumentasi_tampil": 85,
                "detail_kelengkapan": [],
                "detail_akurasi_klinis": [],
                "detail_konsistensi_fabrikasi": [],
                "umpan_balik_dokumentasi": "Sudah baik.",
                "log_audit_sistem": [],
                "metadata_evaluasi": {},
            }

        monkeypatch.setattr(eval_routes, "evaluate_documentation_hybrid", _fake_doc_eval)

        r_empty = client.get("/api/evaluation/dokumentasi/doc-prak", headers=mhs_headers)
        assert r_empty.status_code == 200
        assert r_empty.json()["exists"] is False
        assert r_empty.json()["evaluation"]["status_penilaian"] == "belum_diisi"

        # Insert documentation row
        fake_supabase.tables["dokumentasi_konseling"].append(
            {
                "id": "dok-1",
                "id_sesi": "doc-prak",
                "keluhan_utama": "Nyeri lutut",
                "updated_at": _now_iso(-1),
            }
        )

        # GET with auto_evaluate=False returns exists=True, evaluation=None
        r_no_auto = client.get("/api/evaluation/dokumentasi/doc-prak?auto_evaluate=false", headers=mhs_headers)
        assert r_no_auto.status_code == 200
        assert r_no_auto.json()["exists"] is True
        assert r_no_auto.json()["evaluation"] is None

        # POST evaluates & persists
        r_eval = client.post("/api/evaluation/dokumentasi/doc-prak", headers=mhs_headers)
        assert r_eval.status_code == 200
        assert r_eval.json()["persisted"] is True
        assert r_eval.json()["evaluation"]["skor_dokumentasi_tampil"] == 85

        # Subsequent GET returns cached
        r_cached = client.get("/api/evaluation/dokumentasi/doc-prak", headers=mhs_headers)
        assert r_cached.status_code == 200
        assert r_cached.json()["evaluation"]["skor_dokumentasi_tampil"] == 85

        # Mahasiswa force=true on praktikum -> 403
        assert client.post("/api/evaluation/dokumentasi/doc-prak?force=true", headers=mhs_headers).status_code == 403

        # PUT dosen documentation review error branches
        doc_review_body = {
            "id_dosen": USER_DOSEN_1,
            "skor_kelengkapan_dosen": 90,
            "skor_akurasi_dosen": 85,
            "skor_konsistensi_dosen": 90,
            "nilai_resmi_dokumentasi": 89,
            "komentar_dosen_dokumentasi": "Catatan rapi.",
            "alasan_perubahan": "Penyesuaian kelengkapan.",
        }
        assert client.put("/api/evaluation/dosen/dokumentasi/missing/review", json=doc_review_body, headers=dosen_headers).status_code == 404
        assert client.put("/api/evaluation/dosen/dokumentasi/doc-prak/review", json=doc_review_body, headers=mhs_headers).status_code == 403
        assert client.put("/api/evaluation/dosen/dokumentasi/doc-prak/review", json=doc_review_body, headers=dosen_lain_headers).status_code == 403

        # 400 on mandiri session
        _seed_session(fake_supabase, sid="doc-mandiri", mode="mandiri", status_evaluasi="selesai_otomatis")
        assert client.put("/api/evaluation/dosen/dokumentasi/doc-mandiri/review", json=doc_review_body, headers=dosen_headers).status_code == 400

        # 400 when status_penilaian == belum_diisi
        _seed_session(fake_supabase, sid="doc-belum", mode="praktikum", status_evaluasi="selesai_otomatis")
        fake_supabase.tables["penilaian_dokumentasi"].append(
            {"id": "pd-belum", "id_sesi": "doc-belum", "status_penilaian": "belum_diisi"}
        )
        assert client.put("/api/evaluation/dosen/dokumentasi/doc-belum/review", json=doc_review_body, headers=dosen_headers).status_code == 400

        # 200 success on doc-prak
        r_doc_rev = client.put(
            "/api/evaluation/dosen/dokumentasi/doc-prak/review",
            json=doc_review_body,
            headers=dosen_headers,
        )
        assert r_doc_rev.status_code == 200
        ev_out = r_doc_rev.json()["evaluation"]
        assert ev_out["nilai_resmi_dokumentasi"] == 89
        assert ev_out["is_overridden"] is True
        assert ev_out["skor_kelengkapan_dosen"] == 90
        assert ev_out["skor_konsistensi_dosen"] is None  # unchanged (90 vs 90)
        assert ev_out["status_penilaian"] == "selesai_ditinjau"
