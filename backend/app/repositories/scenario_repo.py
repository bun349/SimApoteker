import asyncio
from datetime import datetime, timezone
import logging
import time
from typing import Any
import uuid

logger = logging.getLogger(__name__)

# Cache ringan di memori untuk skenario berstatus 'rilis' (TTL 5 menit) agar tidak di-query ulang tiap giliran
_SCENARIO_CACHE_TTL_SEC = 300.0
_SCENARIO_CACHE: dict[tuple[str, str], tuple[float, dict[str, Any]]] = {}


class SupabaseSimulationRepository:
    def __init__(self, supabase_client: Any) -> None:
        self.db = supabase_client

    def _fetch_scenario_sync(self, skenario_id: str, mode: str) -> dict[str, Any] | None:
        cache_key = (str(skenario_id), str(mode or "mandiri").strip().lower())
        cached = _SCENARIO_CACHE.get(cache_key)
        now = time.monotonic()
        if cached and (now - cached[0]) < _SCENARIO_CACHE_TTL_SEC:
            return dict(cached[1])

        res = (
            self.db.table("skenario_praktikum")
            .select(
                "id, kode_skenario, versi, status_rilis, judul, jenis, "
                "profil_pasien, kalimat_pembuka, riwayat_alergi, "
                "obat_lain_suplemen, kondisi_penyerta, data_klinis_khusus, "
                "konfigurasi_pemicu, kamus_tambahan, mode_rilis, "
                "wajib_dokumentasi, formulir_dokumentasi"
            )
            .eq("id", skenario_id)
            .eq("status_rilis", "rilis")
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            return None

        row = rows[0]
        # Seluruh skenario berstatus 'rilis' otomatis tersedia di katalog latihan mandiri.
        # Untuk mode 'praktikum', izinkan jika mode_rilis memuat 'praktikum', kosong, atau ada tugas_praktikum aktif.
        if mode != "mandiri":
            allowed_modes = row.get("mode_rilis") or []
            if isinstance(allowed_modes, list) and allowed_modes and mode not in allowed_modes:
                tugas_res = (
                    self.db.table("tugas_praktikum")
                    .select("id")
                    .eq("id_skenario", skenario_id)
                    .eq("status", "Aktif")
                    .limit(1)
                    .execute()
                )
                if not (tugas_res.data or []):
                    return None

        _SCENARIO_CACHE[cache_key] = (now, dict(row))
        return row

    def _fetch_transcript_sync(self, session_id: str) -> list[dict[str, Any]]:
        res = (
            self.db.table("transkrip_dialog")
            .select(
                "id, id_sesi, urutan_global, kode_giliran, nomor_giliran_pembicara, "
                "pembicara, waktu_mulai_detik, teks, pemicu_terkait, status_asr_valid, created_at"
            )
            .eq("id_sesi", session_id)
            .order("urutan_global", desc=False)
            .execute()
        )
        return res.data or []

    def _insert_turn_pair_sync(
        self,
        *,
        session_id: str,
        student_row: dict[str, Any],
        patient_row: dict[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        has_fitur_vokal = "fitur_vokal" in student_row
        fitur_vokal_persisted = has_fitur_vokal
        try:
            res = (
                self.db.table("transkrip_dialog")
                .insert([student_row, patient_row])
                .execute()
            )
        except Exception as exc:
            err_msg = str(exc).lower()
            if has_fitur_vokal and ("fitur_vokal" in err_msg or "column" in err_msg or "schema" in err_msg):
                logger.warning(
                    "Kolom fitur_vokal belum tersedia di transkrip_dialog (%s). "
                    "Menyimpan giliran tanpa fitur_vokal; jalankan migrations/add_fitur_vokal_transkrip.sql.",
                    exc,
                )
                fitur_vokal_persisted = False
                fallback_student = {k: v for k, v in student_row.items() if k != "fitur_vokal"}
                res = (
                    self.db.table("transkrip_dialog")
                    .insert([fallback_student, patient_row])
                    .execute()
                )
            else:
                raise

        inserted = res.data or []
        if len(inserted) < 2:
            raise RuntimeError("Gagal menyimpan giliran percakapan ke transkrip_dialog.")

        # Sinkronkan jumlah giliran mahasiswa, giliran valid, & segmen vokal valid di sesi_simulasi
        try:
            mhs_num = int(student_row.get("nomor_giliran_pembicara") or 0)
            if mhs_num > 0:
                valid_flag = student_row.get("status_asr_valid", True) is not False
                fv = student_row.get("fitur_vokal") if fitur_vokal_persisted else None
                is_vocal_valid = isinstance(fv, dict) and fv.get("audio_valid") is True

                cur_sess = (
                    self.db.table("sesi_simulasi")
                    .select("jumlah_giliran_valid, jumlah_segmen_vokal_valid")
                    .eq("id", session_id)
                    .limit(1)
                    .execute()
                )
                cur_row = (cur_sess.data or [{}])[0]
                cur_valid_turns = int(cur_row.get("jumlah_giliran_valid") or 0)
                cur_vocal_count = int(cur_row.get("jumlah_segmen_vokal_valid") or 0)

                next_valid_turns = min(mhs_num, cur_valid_turns + (1 if valid_flag else 0))
                next_vocal_count = cur_vocal_count + (1 if is_vocal_valid else 0)

                update_fields: dict[str, Any] = {
                    "jumlah_giliran_mahasiswa": mhs_num,
                    "jumlah_giliran_valid": next_valid_turns,
                    "jumlah_segmen_vokal_valid": next_vocal_count,
                }
                if next_vocal_count > 0:
                    update_fields["persentase_audio_valid"] = round(
                        min(100.0, (next_vocal_count / float(mhs_num)) * 100.0), 1
                    )

                self.db.table("sesi_simulasi").update(update_fields).eq("id", session_id).execute()
        except Exception as exc:
            logger.debug("Sinkronisasi jumlah giliran pada sesi_simulasi dilewati: %s", exc)

        return inserted[0], inserted[1]

    async def get_scenario_for_simulation(
        self,
        *,
        skenario_id: str,
        mode: str,
    ) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._fetch_scenario_sync, skenario_id, mode)

    async def get_session_transcript(self, session_id: str) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self._fetch_transcript_sync, session_id)

    async def save_turn_pair(
        self,
        *,
        session_id: str,
        student_row: dict[str, Any],
        patient_row: dict[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        return await asyncio.to_thread(
            self._insert_turn_pair_sync,
            session_id=session_id,
            student_row=student_row,
            patient_row=patient_row,
        )

    def _get_active_session_sync(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
        mode: str,
    ) -> dict[str, Any] | None:
        res = (
            self.db.table("sesi_simulasi")
            .select("*")
            .eq("id_mahasiswa", id_mahasiswa)
            .eq("id_skenario", id_skenario)
            .eq("mode", mode)
            .eq("status_evaluasi", "berjalan")
            .order("waktu_mulai", desc=True)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else None

    async def get_active_session(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
        mode: str,
    ) -> dict[str, Any] | None:
        return await asyncio.to_thread(
            self._get_active_session_sync,
            id_mahasiswa=id_mahasiswa,
            id_skenario=id_skenario,
            mode=mode,
        )

    def _collect_student_class_ids_sync(self, *, id_mahasiswa: str, user_kelas_id: Any) -> list[str]:
        kelas_ids: list[str] = []
        if user_kelas_id:
            kelas_ids.append(str(user_kelas_id).strip())
        try:
            ak_res = (
                self.db.table("anggota_kelas")
                .select("id_kelas")
                .eq("id_mahasiswa", id_mahasiswa)
                .limit(20)
                .execute()
            )
            for row in ak_res.data or []:
                kid = str(row.get("id_kelas") or "").strip()
                if kid and kid not in kelas_ids:
                    kelas_ids.append(kid)
        except Exception:
            pass
        return kelas_ids

    def _check_student_class_active_sync(self, *, id_mahasiswa: str) -> tuple[bool, str | None]:
        u_res = (
            self.db.table("pengguna")
            .select("id, peran, id_kelas")
            .eq("id", id_mahasiswa)
            .limit(1)
            .execute()
        )
        u_rows = u_res.data or []
        if not u_rows:
            return False, "Akun mahasiswa tidak ditemukan."
        user_row = u_rows[0]
        if str(user_row.get("peran") or "").lower() != "mahasiswa":
            return True, None

        kelas_ids = self._collect_student_class_ids_sync(
            id_mahasiswa=id_mahasiswa,
            user_kelas_id=user_row.get("id_kelas"),
        )
        if not kelas_ids:
            return (
                False,
                "Anda belum terdaftar di kelas aktif. Hubungi Admin untuk penempatan kelas agar dapat mengerjakan praktikum.",
            )

        try:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, status, is_active")
                .in_("id", kelas_ids)
                .execute()
            )
        except Exception:
            k_res = (
                self.db.table("kelas")
                .select("id, nama_kelas, is_active")
                .in_("id", kelas_ids)
                .execute()
            )
        k_rows = k_res.data or []
        if not k_rows:
            return (
                False,
                "Data kelas Anda tidak ditemukan. Hubungi Admin untuk memastikan penempatan kelas aktif.",
            )

        active_found = False
        archived_name = "kelas Anda"
        for kls in k_rows:
            st = str(kls.get("status") or "").strip().lower()
            is_archived = st == "arsip" or (st != "aktif" and kls.get("is_active") is False)
            if not is_archived:
                active_found = True
                break
            archived_name = str(kls.get("nama_kelas") or archived_name)

        if not active_found:
            return (
                False,
                f"Kelas {archived_name} sudah diarsipkan. Anda tetap bisa melihat riwayat rapor dan dokumentasi, tetapi tidak dapat mengerjakan praktikum baru sebelum ditempatkan ke kelas aktif.",
            )
        return True, None

    async def check_student_class_active_for_practicum(
        self,
        *,
        id_mahasiswa: str,
    ) -> tuple[bool, str | None]:
        return await asyncio.to_thread(
            self._check_student_class_active_sync,
            id_mahasiswa=id_mahasiswa,
        )

    def _check_practicum_deadline_sync(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> tuple[bool, str | None]:
        u_res = (
            self.db.table("pengguna")
            .select("id, peran, id_kelas")
            .eq("id", id_mahasiswa)
            .limit(1)
            .execute()
        )
        u_rows = u_res.data or []
        if not u_rows:
            return False, "Akun mahasiswa tidak ditemukan."
        user_row = u_rows[0]
        if str(user_row.get("peran") or "").lower() != "mahasiswa":
            return True, None
        kelas_ids = self._collect_student_class_ids_sync(
            id_mahasiswa=id_mahasiswa,
            user_kelas_id=user_row.get("id_kelas"),
        )
        if not kelas_ids:
            return (
                False,
                "Anda belum terdaftar di kelas aktif sehingga tidak memiliki penugasan praktikum.",
            )

        try:
            t_res = (
                self.db.table("tugas_praktikum")
                .select("id, deadline, status, izinkan_terlambat")
                .in_("id_kelas", kelas_ids)
                .eq("id_skenario", str(id_skenario))
                .eq("status", "Aktif")
                .order("deadline", desc=True, nullsfirst=False)
                .limit(1)
                .execute()
            )
            t_rows = t_res.data or []
        except Exception:
            try:
                t_res = (
                    self.db.table("tugas_praktikum")
                    .select("id, deadline, status")
                    .in_("id_kelas", kelas_ids)
                    .eq("id_skenario", str(id_skenario))
                    .eq("status", "Aktif")
                    .order("deadline", desc=True, nullsfirst=False)
                    .limit(1)
                    .execute()
                )
                t_rows = t_res.data or []
            except Exception:
                return (
                    False,
                    "Gagal memverifikasi status penugasan praktikum. Silakan coba beberapa saat lagi.",
                )

        if not t_rows:
            return (
                False,
                "Skenario ini tidak sedang ditugaskan sebagai praktikum aktif untuk kelas Anda.",
            )

        tugas = t_rows[0]
        deadline_raw = tugas.get("deadline")
        if not deadline_raw:
            return True, None

        try:
            deadline_dt = datetime.fromisoformat(str(deadline_raw).replace("Z", "+00:00"))
            if deadline_dt.tzinfo is None:
                deadline_dt = deadline_dt.replace(tzinfo=timezone.utc)
        except Exception:
            return True, None

        if datetime.now(timezone.utc) > deadline_dt and not bool(tugas.get("izinkan_terlambat", False)):
            return (
                False,
                "Tenggat waktu pengerjaan tugas praktikum ini telah berakhir dan tidak mengizinkan pengerjaan terlambat. Hubungi dosen pengampu bila diperlukan.",
            )
        return True, None

    async def check_practicum_deadline_allowed(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> tuple[bool, str | None]:
        return await asyncio.to_thread(
            self._check_practicum_deadline_sync,
            id_mahasiswa=id_mahasiswa,
            id_skenario=id_skenario,
        )

    def _has_completed_practicum_attempt_sync(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> bool:
        blocking_statuses = ["selesai_otomatis", "perlu_ditinjau_dosen", "selesai_ditinjau"]
        res = (
            self.db.table("sesi_simulasi")
            .select("id, status_evaluasi")
            .eq("id_mahasiswa", id_mahasiswa)
            .eq("id_skenario", id_skenario)
            .eq("mode", "praktikum")
            .in_("status_evaluasi", blocking_statuses)
            .limit(1)
            .execute()
        )
        return bool(res.data)

    async def has_completed_practicum_attempt(
        self,
        *,
        id_mahasiswa: str,
        id_skenario: str,
    ) -> bool:
        return await asyncio.to_thread(
            self._has_completed_practicum_attempt_sync,
            id_mahasiswa=id_mahasiswa,
            id_skenario=id_skenario,
        )

    def _update_active_duration_sync(
        self,
        *,
        session_id: str,
        durasi_aktif_detik: int,
    ) -> tuple[bool, int]:
        safe_duration = max(0, int(durasi_aktif_detik))
        try:
            cur_res = (
                self.db.table("sesi_simulasi")
                .select("durasi_aktif_detik")
                .eq("id", session_id)
                .limit(1)
                .execute()
            )
            cur_val = int(((cur_res.data or [{}])[0]).get("durasi_aktif_detik") or 0)
            next_val = max(cur_val, safe_duration)
            self.db.table("sesi_simulasi").update(
                {"durasi_aktif_detik": next_val}
            ).eq("id", session_id).eq("status_evaluasi", "berjalan").execute()
            return True, next_val
        except Exception as exc:
            logger.debug(
                "update_active_duration dilewati (cek kolom durasi_aktif_detik): %s",
                exc,
            )
            return False, safe_duration

    async def update_active_duration(
        self,
        *,
        session_id: str,
        durasi_aktif_detik: int,
    ) -> tuple[bool, int]:
        return await asyncio.to_thread(
            self._update_active_duration_sync,
            session_id=session_id,
            durasi_aktif_detik=durasi_aktif_detik,
        )

    def _create_session_with_opening_sync(
        self,
        *,
        skenario_id: str,
        mode: str,
        id_mahasiswa: str,
        opening_text: str,
        waktu_mulai_detik: int,
        konfigurasi_waktu: dict[str, Any] | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any] | None]:
        now_utc = datetime.now(timezone.utc)
        kode_sesi = f"SES-{now_utc.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6].upper()}"

        session_payload: dict[str, Any] = {
            "kode_sesi": kode_sesi,
            "id_skenario": skenario_id,
            "id_mahasiswa": id_mahasiswa,
            "mode": mode,
            "status_evaluasi": "berjalan",
        }
        if konfigurasi_waktu is not None:
            session_payload["konfigurasi_waktu"] = konfigurasi_waktu
        try:
            ses_res = self.db.table("sesi_simulasi").insert(session_payload).execute()
        except Exception as exc:
            if konfigurasi_waktu is not None and (
                "konfigurasi_waktu" in str(exc).lower()
                or "column" in str(exc).lower()
                or "schema" in str(exc).lower()
            ):
                fallback_payload = {k: v for k, v in session_payload.items() if k != "konfigurasi_waktu"}
                ses_res = self.db.table("sesi_simulasi").insert(fallback_payload).execute()
            else:
                raise
        ses_rows = ses_res.data or []
        if not ses_rows:
            fallback_ses = (
                self.db.table("sesi_simulasi")
                .select("*")
                .eq("kode_sesi", kode_sesi)
                .limit(1)
                .execute()
            )
            ses_rows = fallback_ses.data or []

        if not ses_rows:
            raise RuntimeError(
                f"Insert sesi_simulasi tidak mengembalikan baris (kode_sesi={kode_sesi})."
            )

        session_row = ses_rows[0]
        session_id = session_row.get("id")
        if not session_id:
            raise RuntimeError("Baris sesi_simulasi tidak memiliki kolom 'id'.")

        clean_opening = (opening_text or "").strip()
        if not clean_opening:
            # Untuk kasus tanpa kalimat pembuka pasien (mis. resep_akut), apoteker yang membuka percakapan.
            return session_row, None

        opening_payload = {
            "id_sesi": session_id,
            "urutan_global": 1,
            "kode_giliran": "PSN-01",
            "nomor_giliran_pembicara": 1,
            "pembicara": "pasien",
            "waktu_mulai_detik": int(waktu_mulai_detik),
            "teks": clean_opening,
            "pemicu_terkait": None,
            "status_asr_valid": True,
        }
        tr_res = self.db.table("transkrip_dialog").insert(opening_payload).execute()
        tr_rows = tr_res.data or []
        if not tr_rows:
            fallback_tr = (
                self.db.table("transkrip_dialog")
                .select("*")
                .eq("id_sesi", session_id)
                .eq("kode_giliran", "PSN-01")
                .limit(1)
                .execute()
            )
            tr_rows = fallback_tr.data or []

        if not tr_rows:
            raise RuntimeError(
                f"Insert transkrip_dialog gagal mengembalikan baris untuk id_sesi={session_id}."
            )

        return session_row, tr_rows[0]

    async def create_session_with_opening(
        self,
        *,
        skenario_id: str,
        mode: str,
        id_mahasiswa: str,
        opening_text: str,
        waktu_mulai_detik: int = 0,
        konfigurasi_waktu: dict[str, Any] | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any] | None]:
        return await asyncio.to_thread(
            self._create_session_with_opening_sync,
            skenario_id=skenario_id,
            mode=mode,
            id_mahasiswa=id_mahasiswa,
            opening_text=opening_text,
            waktu_mulai_detik=waktu_mulai_detik,
            konfigurasi_waktu=konfigurasi_waktu,
        )

    def _get_session_sync(self, session_id: str) -> dict[str, Any] | None:
        base_cols = (
            "id, kode_sesi, id_skenario, id_mahasiswa, mode, "
            "jumlah_giliran_mahasiswa, jumlah_giliran_valid, "
            "persentase_audio_valid, jumlah_segmen_vokal_valid, "
            "semua_pemicu_tergali, status_evaluasi, perlu_ditinjau_dosen, "
            "alasan_tinjau_dosen, penanda_khusus, waktu_mulai, waktu_selesai, "
            "durasi_aktif_detik"
        )
        try:
            res = (
                self.db.table("sesi_simulasi")
                .select(f"{base_cols}, konfigurasi_waktu")
                .eq("id", session_id)
                .limit(1)
                .execute()
            )
        except Exception:
            res = (
                self.db.table("sesi_simulasi")
                .select(base_cols)
                .eq("id", session_id)
                .limit(1)
                .execute()
            )
        rows = res.data or []
        return rows[0] if rows else None

    async def get_session_by_id(self, session_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_session_sync, session_id)

    def _get_scenario_finish_sync(self, skenario_id: str) -> dict[str, Any] | None:
        try:
            res = (
                self.db.table("skenario_praktikum")
                .select(
                    "id, profil_pasien, kalimat_pembuka, konfigurasi_pemicu, "
                    "butir_tidak_berlaku, data_klinis_khusus, kunci_konten, "
                    "wajib_dokumentasi, formulir_dokumentasi"
                )
                .eq("id", skenario_id)
                .limit(1)
                .execute()
            )
        except Exception:
            res = (
                self.db.table("skenario_praktikum")
                .select(
                    "id, profil_pasien, kalimat_pembuka, konfigurasi_pemicu, "
                    "butir_tidak_berlaku, data_klinis_khusus, kunci_konten"
                )
                .eq("id", skenario_id)
                .limit(1)
                .execute()
            )
        rows = res.data or []
        return rows[0] if rows else None

    async def get_scenario_finish_data(self, skenario_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_scenario_finish_sync, skenario_id)

    def _mark_session_finished_sync(
        self,
        *,
        session_id: str,
        durasi_detik: int,
        status_evaluasi: str,
        farewell_row: dict[str, Any] | None = None,
        extra_session_updates: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        allowed_columns = {
            "status_evaluasi",
            "waktu_selesai",
            "durasi_aktif_detik",
            "jumlah_giliran_mahasiswa",
            "jumlah_giliran_valid",
            "semua_pemicu_tergali",
            "penanda_khusus",
            "perlu_ditinjau_dosen",
            "alasan_tinjau_dosen",
            "persentase_audio_valid",
            "jumlah_segmen_vokal_valid",
        }

        # Pastikan durasi tidak pernah lebih kecil dari durasi tersimpan sebelumnya
        existing_dur = 0
        try:
            cur_s = (
                self.db.table("sesi_simulasi")
                .select("durasi_aktif_detik")
                .eq("id", session_id)
                .limit(1)
                .execute()
            )
            if cur_s.data:
                existing_dur = int(cur_s.data[0].get("durasi_aktif_detik") or 0)
        except Exception:
            pass

        payload: dict[str, Any] = {
            "status_evaluasi": status_evaluasi,
            "waktu_selesai": datetime.now(timezone.utc).isoformat(),
            "durasi_aktif_detik": max(existing_dur, max(0, int(durasi_detik))),
        }
        if extra_session_updates:
            for key, val in extra_session_updates.items():
                if key in allowed_columns:
                    payload[key] = val

        # Update kondisional pada status 'berjalan' terlebih dahulu untuk mencegah race condition / pamit ganda
        res = (
            self.db.table("sesi_simulasi")
            .update(payload)
            .eq("id", session_id)
            .eq("status_evaluasi", "berjalan")
            .execute()
        )
        rows = res.data or []
        if rows and farewell_row:
            self.db.table("transkrip_dialog").insert(farewell_row).execute()
        return rows[0] if rows else {"id": session_id, **payload}

    async def mark_session_finished(
        self,
        *,
        session_id: str,
        durasi_detik: int,
        status_evaluasi: str,
        farewell_row: dict[str, Any] | None = None,
        extra_session_updates: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._mark_session_finished_sync,
            session_id=session_id,
            durasi_detik=durasi_detik,
            status_evaluasi=status_evaluasi,
            farewell_row=farewell_row,
            extra_session_updates=extra_session_updates,
        )

    def _discard_session_and_transcript_sync(self, session_id: str) -> bool:
        try:
            self.db.table("dokumentasi_konseling").delete().eq("id_sesi", session_id).execute()
        except Exception:
            pass
        self.db.table("transkrip_dialog").delete().eq("id_sesi", session_id).execute()
        res = self.db.table("sesi_simulasi").delete().eq("id", session_id).execute()
        deleted = bool(res.data)
        if not deleted:
            logger.warning(
                "discard_session_and_transcript: tidak ada baris sesi terhapus untuk session_id=%s (cek RLS/service key atau id sesi)",
                session_id,
            )
        return deleted

    async def discard_session_and_transcript(self, session_id: str) -> bool:
        return await asyncio.to_thread(self._discard_session_and_transcript_sync, session_id)

    def _is_documentation_locked_sync(self, session_id: str) -> bool:
        try:
            res = (
                self.db.table("penilaian_dokumentasi")
                .select("status_penilaian, is_overridden")
                .eq("id_sesi", session_id)
                .limit(1)
                .execute()
            )
            row = (res.data or [None])[0]
            if not row:
                return False
            return (
                bool(row.get("is_overridden"))
                or str(row.get("status_penilaian") or "") == "selesai_ditinjau"
            )
        except Exception:
            return False

    async def is_documentation_locked_for_student(self, session_id: str) -> bool:
        return await asyncio.to_thread(self._is_documentation_locked_sync, session_id)

    def _get_scenario_eval_config_sync(self, skenario_id: str) -> dict[str, Any] | None:
        if not skenario_id:
            return None
        try:
            res = (
                self.db.table("skenario_praktikum")
                .select(
                    "id, wajib_dokumentasi, formulir_dokumentasi, "
                    "data_klinis_khusus, kunci_konten"
                )
                .eq("id", skenario_id)
                .limit(1)
                .execute()
            )
            rows = res.data or []
            return rows[0] if rows else None
        except Exception:
            try:
                res = (
                    self.db.table("skenario_praktikum")
                    .select("id, wajib_dokumentasi, formulir_dokumentasi")
                    .eq("id", skenario_id)
                    .limit(1)
                    .execute()
                )
                rows = res.data or []
                return rows[0] if rows else None
            except Exception:
                return None

    async def get_scenario_eval_config(self, skenario_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_scenario_eval_config_sync, skenario_id)

    def _get_practicum_task_for_session_sync(
        self, session: dict[str, Any]
    ) -> dict[str, Any] | None:
        if str(session.get("mode") or "").lower() != "praktikum":
            return None
        id_mhs = str(session.get("id_mahasiswa") or "").strip()
        id_sken = str(session.get("id_skenario") or "").strip()
        if not id_mhs or not id_sken:
            return None
        cols = (
            "id, deadline, status, izinkan_terlambat, penalti_terlambat, "
            "penalti_overtime_simulasi, penalti_overtime_dokumentasi, "
            "maks_durasi_simulasi_menit, maks_durasi_dokumentasi_menit"
        )
        try:
            kelas_candidates: list[str] = []
            u_res = (
                self.db.table("pengguna")
                .select("id_kelas")
                .eq("id", id_mhs)
                .limit(1)
                .execute()
            )
            kelas_id = ((u_res.data or [{}])[0]).get("id_kelas")
            if kelas_id:
                kelas_candidates.append(str(kelas_id))
            try:
                ak_res = (
                    self.db.table("anggota_kelas")
                    .select("id_kelas")
                    .eq("id_mahasiswa", id_mhs)
                    .limit(20)
                    .execute()
                )
                for row in ak_res.data or []:
                    kid = str(row.get("id_kelas") or "").strip()
                    if kid and kid not in kelas_candidates:
                        kelas_candidates.append(kid)
            except Exception:
                pass
            if not kelas_candidates:
                return None

            # Utamakan tugas non-arsip terlebih dahulu (selaras dengan evaluation_repo)
            t_res = (
                self.db.table("tugas_praktikum")
                .select(cols)
                .in_("id_kelas", kelas_candidates)
                .eq("id_skenario", id_sken)
                .neq("status", "Diarsipkan")
                .order("deadline", desc=True, nullsfirst=False)
                .limit(1)
                .execute()
            )
            rows = t_res.data or []
            if rows:
                return rows[0]

            # Fallback historis bila tugas sudah diarsipkan
            t_arch = (
                self.db.table("tugas_praktikum")
                .select(cols)
                .in_("id_kelas", kelas_candidates)
                .eq("id_skenario", id_sken)
                .order("deadline", desc=True, nullsfirst=False)
                .limit(1)
                .execute()
            )
            arch_rows = t_arch.data or []
            return arch_rows[0] if arch_rows else None
        except Exception:
            try:
                u_res2 = (
                    self.db.table("pengguna")
                    .select("id_kelas")
                    .eq("id", id_mhs)
                    .limit(1)
                    .execute()
                )
                kelas_id2 = ((u_res2.data or [{}])[0]).get("id_kelas")
                if not kelas_id2:
                    return None
                t_fb = (
                    self.db.table("tugas_praktikum")
                    .select("id, deadline, status")
                    .eq("id_kelas", str(kelas_id2))
                    .eq("id_skenario", id_sken)
                    .neq("status", "Diarsipkan")
                    .order("deadline", desc=True, nullsfirst=False)
                    .limit(1)
                    .execute()
                )
                fb_rows = t_fb.data or []
                return fb_rows[0] if fb_rows else None
            except Exception:
                return None

    async def get_practicum_task_for_session(
        self, session: dict[str, Any]
    ) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_practicum_task_for_session_sync, session)

    def _save_documentation_sync(
        self,
        *,
        session_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        record: dict[str, Any] = {
            "id_sesi": session_id,
            **payload,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        res = (
            self.db.table("dokumentasi_konseling")
            .upsert(record, on_conflict="id_sesi")
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else {}

    async def save_documentation(
        self,
        *,
        session_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return await asyncio.to_thread(
            self._save_documentation_sync,
            session_id=session_id,
            payload=payload,
        )

    def _get_documentation_sync(self, session_id: str) -> dict[str, Any] | None:
        res = (
            self.db.table("dokumentasi_konseling")
            .select("*")
            .eq("id_sesi", session_id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else None

    async def get_documentation(self, session_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_documentation_sync, session_id)

    def _record_documentation_opened_sync(
        self,
        *,
        session_id: str,
        current_config: dict[str, Any] | None,
    ) -> str:
        existing_cfg = dict(current_config) if isinstance(current_config, dict) else {}
        existing_ts = str(existing_cfg.get("dokumentasi_dibuka_at") or "").strip()
        if existing_ts:
            return existing_ts
        opened_iso = datetime.now(timezone.utc).isoformat()
        existing_cfg["dokumentasi_dibuka_at"] = opened_iso
        try:
            self.db.table("sesi_simulasi").update(
                {"konfigurasi_waktu": existing_cfg}
            ).eq("id", session_id).execute()
        except Exception:
            pass
        return opened_iso

    async def record_documentation_opened(
        self,
        *,
        session_id: str,
        current_config: dict[str, Any] | None,
    ) -> str:
        return await asyncio.to_thread(
            self._record_documentation_opened_sync,
            session_id=session_id,
            current_config=current_config,
        )