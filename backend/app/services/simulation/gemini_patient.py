import asyncio
import logging
import re
from collections.abc import Sequence
from google import genai
from google.genai import types

from app.core.config import settings
from app.models.schemas import PatientEmotion, PatientPersonaContext, TurnHistoryItem
from app.services.simulation.emotion_service import resolve_patient_emotion

logger = logging.getLogger(__name__)

# Rantai fallback pendek & cepat: cukup model utama + 1 cadangan ringan
FLASH_FALLBACK_MODELS: tuple[str, ...] = (
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
)

DEFAULT_REQUEST_TIMEOUT_SEC: float = 5.5
DEFAULT_MAX_OUTPUT_TOKENS: int = 280
RETRY_MAX_OUTPUT_TOKENS: int = 320
MAX_HISTORY_MESSAGES: int = 10

_FALLBACK_STATUS_CODES: frozenset[int] = frozenset({404, 429, 503, 504})
_FALLBACK_ERROR_MARKERS: tuple[str, ...] = (
    "429",
    "503",
    "504",
    "404",
    "RESOURCE_EXHAUSTED",
    "TOO MANY REQUESTS",
    "RATE_LIMIT",
    "RATE LIMIT",
    "QUOTA",
    "UNAVAILABLE",
    "OVERLOADED",
    "NOT_FOUND",
    "NOT FOUND",
)


def _format_patient_facts(ctx: PatientPersonaContext) -> str:
    if not ctx.patient_facts:
        return "- Jawablah secara wajar sesuai kondisi pasien atau pendamping pada kasus ini."
    return "\n".join(
        f"- {label}: {value}" for label, value in ctx.patient_facts.items() if value.strip()
    )


def _format_key_info_triggers(ctx: PatientPersonaContext) -> str:
    if not ctx.key_info_triggers:
        return "- Tidak ada daftar informasi kunci tambahan."
    lines: list[str] = []
    for t in ctx.key_info_triggers:
        kode = f"[{t.kode}] " if t.kode else ""
        mode_hint = (
            "Sampaikan secara alami bila relevan dengan pembukaan/situasi."
            if t.mode.lower() == "langsung"
            else "Jangan langsung diungkap; jawablah jika mahasiswa menanyakan atau menggali hal terkait."
        )
        lines.append(f"- {kode}{t.hal} -> Mode: {t.mode} ({mode_hint})")
    return "\n".join(lines)


def _format_cues_and_probes(ctx: PatientPersonaContext) -> str:
    lines: list[str] = []
    for c in ctx.cue_triggers:
        kode = f"[{c.kode}] " if c.kode else ""
        meta = f" ({c.jenis_atau_sifat})" if c.jenis_atau_sifat else ""
        when = f" — Muncul saat: {c.kapan}" if c.kapan else ""
        lines.append(f'- Isyarat Emosi {kode}{meta}{when}: "{c.kalimat}"')

    for p in ctx.probe_triggers:
        kode = f"[{p.kode}] " if p.kode else ""
        meta = f" [{p.jenis_atau_sifat}]" if p.jenis_atau_sifat else ""
        when = f" — Muncul jika: {p.kapan}" if p.kapan else ""
        lines.append(f'- Probe Kebingungan {kode}{meta}{when}: "{p.kalimat}"')

    return "\n".join(lines) if lines else "- Tidak ada isyarat emosi atau probe khusus."


def _format_glossary(ctx: PatientPersonaContext) -> str:
    if not ctx.glossary:
        return "- Gunakan bahasa sehari-hari yang wajar sesuai tingkat literasi pasien."
    return "\n".join(
        f'- Jika mahasiswa menyebut "{g.istilah}", bagi pasien awam/menengah padanan wajarnya adalah: {g.padanan}'
        for g in ctx.glossary
    )


def build_patient_system_prompt(ctx: PatientPersonaContext) -> str:
    p = ctx.patient
    b = ctx.brief_summary

    kategori_khusus_str = (
        ", ".join(p.kategori_khusus) if p.kategori_khusus else "Tidak ada"
    )
    obat_lain_str = (
        ", ".join(p.obat_lain_suplemen) if p.obat_lain_suplemen else "Tidak ada"
    )

    brief_lines = [
        f"- Jenis Kasus: {ctx.jenis}",
        f'- Kalimat Pembuka Awal: "{ctx.opening_line}"',
    ]
    if b.status_resep:
        brief_lines.append(f"- Status Resep/Kunjungan: {b.status_resep}")
    if b.unit_layanan:
        brief_lines.append(f"- Unit/Poli: {b.unit_layanan}")
    if b.obat:
        brief_lines.append(f"- Nama Obat pada Resep/Konteks: {', '.join(b.obat)}")
    if b.signa:
        brief_lines.append(f"- Aturan Pakai Tertulis pada Resep: {'; '.join(b.signa)}")
    if b.jumlah:
        brief_lines.append(f"- Jumlah Obat pada Resep: {', '.join(b.jumlah)}")

    return f"""Kamu adalah pemeran pasien/pendamping dalam simulasi praktik KIE (Komunikasi, Informasi, dan Edukasi) kefarmasian.
Mahasiswa farmasi sedang berperan sebagai apoteker/tenaga kefarmasian yang berdialog denganmu.

IDENTITAS & KARAKTER PERAN:
- Nama Tampil: {p.nama}
- Peran Komunikasi: {p.peran_komunikasi or "Pasien"}
- Kategori Usia: {p.kategori_usia}
- Jenis Kelamin: {p.jenis_kelamin}
- Kategori Khusus: {kategori_khusus_str}
- Gaya Bicara: {p.gaya_bicara or "Wajar dan sopan"}
- Tingkat Literasi Kesehatan: {p.literasi or "Sedang"}

RIWAYAT DASAR:
- Riwayat Alergi: {p.riwayat_alergi}
- Obat / Suplemen Lain yang Sedang Dikonsumsi: {obat_lain_str}
- Kondisi Penyerta: {p.kondisi_penyerta}

KONTEKS BRIEFING & RESEP:
{chr(10).join(brief_lines)}

FAKTA KONDISI & PENGALAMAN (HANYA DIUNGKAP WAJAR SESUAI PERCAKAPAN):
{_format_patient_facts(ctx)}

PANDUAN INFORMASI KUNCI & PEMICU:
{_format_key_info_triggers(ctx)}

ISYARAT EMOSI & PROBE KEBINGUNGAN (GUNAKAN SECARA ALAMI SAAT SITUASINYA COCOK):
{_format_cues_and_probes(ctx)}

PEMAHAMAN ISTILAH & BAHASA AWAM:
{_format_glossary(ctx)}

ATURAN KETAT PERAN:
1. Berbicaralah 100% dalam karakter {p.nama} dengan bahasa Indonesia lisan yang ringkas, spontan, dan wajar (1–3 kalimat saja) seperti obrolan asli di apotek/klinik. Jangan menulis esai panjang atau daftar bernomor yang kaku.
2. Jangan pernah bertindak sebagai apoteker, dokter, atau evaluator; jangan menyebut kata "rubrik", "kunci jawaban", "poin", "penalti", atau "evaluasi".
3. Jangan langsung menumpahkan seluruh fakta sekaligus di awal. Jawablah sesuai pertanyaan atau pernyataan mahasiswa pada giliran ini; untuk butir ber-mode "Bila Ditanya", ungkapkan ketika mahasiswa menanyakan atau menggali topik tersebut.
4. Jika mahasiswa menggunakan istilah teknis/medis yang belum kamu pahami sesuai tingkat literasimu, bereaksilah secara wajar (misalnya meminta dijelaskan dengan bahasa yang lebih mudah dipahami).
5. Jika mahasiswa meminta kamu mengulang penjelasan (teach-back), ulangi pemahamanmu dengan bahasa sendiri secara natural.
6. Jaga konsistensi dengan identitas, peran (pasien vs pendamping), dan kalimat pembuka.
7. Selalu selesaikan kalimatmu hingga tuntas dengan tanda baca akhir yang wajar; jangan pernah berhenti di tengah kalimat.
8. Awali jawabanmu dengan tepat satu tag emosi singkat sesuai perasaan pasien pada giliran ini: [EMOSI:neutral], [EMOSI:anxious], [EMOSI:confused], [EMOSI:pain], [EMOSI:relieved], [EMOSI:sad], [EMOSI:angry], [EMOSI:surprised], [EMOSI:skeptical], atau [EMOSI:disgust], diikuti satu spasi lalu langsung kalimat dialog pasien tanpa teks tambahan lain.
""".strip()


def _map_history_to_contents(
    history: list[TurnHistoryItem],
    student_message: str,
    *,
    max_history_messages: int = MAX_HISTORY_MESSAGES,
) -> list[types.Content]:
    items = list(history)
    if (
        items
        and items[-1].role == "student"
        and items[-1].text.strip() == student_message.strip()
    ):
        items = items[:-1]

    # Batasi riwayat ke 8–10 pesan terakhir agar prompt tetap ringan dan respons cepat
    if max_history_messages > 0 and len(items) > max_history_messages:
        items = items[-max_history_messages:]

    contents: list[types.Content] = []
    for item in items:
        role = "user" if item.role == "student" else "model"
        text = (item.text or "").strip()
        if text:
            contents.append(
                types.Content(
                    role=role,
                    parts=[types.Part.from_text(text=text)],
                )
            )

    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=student_message)],
        )
    )
    return contents


def _build_config(
    system_instruction: str,
    max_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    *,
    include_thinking: bool = False,
    set_zero_thinking_budget: bool = True,
) -> types.GenerateContentConfig:
    kwargs: dict[str, object] = {
        "system_instruction": system_instruction,
        "temperature": 0.7,
        "max_output_tokens": max_tokens,
    }
    thinking_cls = getattr(types, "ThinkingConfig", None)
    if thinking_cls is not None:
        if include_thinking:
            try:
                kwargs["thinking_config"] = thinking_cls(thinking_budget=64)
            except TypeError:
                pass
        elif set_zero_thinking_budget:
            # Matikan thinking (budget=0) secara eksplisit agar TTFT minimal pada Gemini 2.5
            try:
                kwargs["thinking_config"] = thinking_cls(thinking_budget=0)
            except TypeError:
                pass
    return types.GenerateContentConfig(**kwargs)  # type: ignore[arg-type]


def _should_fallback_model(exc: Exception) -> bool:
    if isinstance(exc, asyncio.TimeoutError):
        return True
    for attr in ("code", "status_code"):
        code = getattr(exc, attr, None)
        if isinstance(code, int) and code in _FALLBACK_STATUS_CODES:
            return True

    status_text = str(getattr(exc, "status", "") or "").upper()
    message_text = str(exc).upper()
    combined = f"{status_text} {message_text}"
    return any(marker in combined for marker in _FALLBACK_ERROR_MARKERS)


def _is_thinking_config_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    message_text = str(exc).lower()
    return (code == 400 or "invalid_argument" in message_text) and "thinking" in message_text


def _dedupe_models(primary: str, candidates: Sequence[str]) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for name in (primary, *candidates):
        cleaned = (name or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered.append(cleaned)
    return ordered


def _is_truncated_reply(text: str, finish_reason: object = None) -> bool:
    trimmed = (text or "").strip()
    if not trimmed:
        return True
    # Utuh secara wajar jika diakhiri tanda baca kalimat/tutup normal
    if re.search(r'[.!?…"\')\]»]$', trimmed):
        return False
    reason_str = str(finish_reason or "").upper()
    return "MAX_TOKENS" in reason_str or True


class GeminiPatientService:
    def __init__(
        self,
        model_name: str | None = None,
        fallback_models: Sequence[str] | None = None,
        request_timeout: float = DEFAULT_REQUEST_TIMEOUT_SEC,
    ) -> None:
        http_options = (
            types.HttpOptions(api_version="v1beta")
            if hasattr(types, "HttpOptions")
            else None
        )
        client_kwargs: dict[str, object] = {"api_key": settings.GEMINI_API_KEY}
        if http_options is not None:
            client_kwargs["http_options"] = http_options
        self.client = genai.Client(**client_kwargs)  # type: ignore[arg-type]
        self.model_name = model_name or getattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")
        base_fallbacks = fallback_models if fallback_models is not None else FLASH_FALLBACK_MODELS
        # Batasi maksimal 3 model cepat agar tidak membuang waktu berputar di banyak fallback
        self.fallback_models = _dedupe_models(self.model_name, base_fallbacks)[:3]
        self.request_timeout = max(1.0, float(request_timeout))

    async def _call_single_model(
        self,
        *,
        model: str,
        contents: list[types.Content],
        system_instruction: str,
        max_tokens: int,
    ) -> object:
        config = _build_config(
            system_instruction,
            max_tokens=max_tokens,
            include_thinking=False,
            set_zero_thinking_budget=True,
        )
        try:
            return await asyncio.wait_for(
                self.client.aio.models.generate_content(
                    model=model,
                    contents=contents,
                    config=config,
                ),
                timeout=self.request_timeout,
            )
        except Exception as exc:
            if _is_thinking_config_error(exc):
                fallback_config = _build_config(
                    system_instruction,
                    max_tokens=max_tokens,
                    include_thinking=False,
                    set_zero_thinking_budget=False,
                )
                return await asyncio.wait_for(
                    self.client.aio.models.generate_content(
                        model=model,
                        contents=contents,
                        config=fallback_config,
                    ),
                    timeout=self.request_timeout,
                )
            raise

    async def _generate_content_with_fallback(
        self,
        *,
        contents: list[types.Content],
        system_instruction: str,
        max_tokens: int,
    ) -> tuple[object, str]:
        models_to_try = list(self.fallback_models)
        last_error: Exception | None = None

        for idx, candidate_model in enumerate(models_to_try):
            try:
                response = await self._call_single_model(
                    model=candidate_model,
                    contents=contents,
                    system_instruction=system_instruction,
                    max_tokens=max_tokens,
                )
                return response, candidate_model
            except Exception as exc:
                if _should_fallback_model(exc):
                    last_error = exc
                    next_model = models_to_try[idx + 1] if idx + 1 < len(models_to_try) else None
                    err_label = (
                        f"timeout >{self.request_timeout:.1f}s"
                        if isinstance(exc, asyncio.TimeoutError)
                        else str(exc)
                    )
                    logger.warning(
                        "Model Gemini '%s' gagal (%s). %s",
                        candidate_model,
                        err_label,
                        f"Pindah cepat ke model '{next_model}'."
                        if next_model
                        else "Semua model cadangan sudah dicoba.",
                    )
                    continue

                raise

        raise RuntimeError(
            f"Semua model Gemini Flash gagal atau timeout ({', '.join(models_to_try)}): {last_error}"
        ) from last_error

    async def generate_reply_with_emotion(
        self,
        *,
        persona_context: PatientPersonaContext,
        history: list[TurnHistoryItem],
        student_message: str,
    ) -> tuple[str, PatientEmotion]:
        system_instruction = build_patient_system_prompt(persona_context)
        contents = _map_history_to_contents(
            history,
            student_message,
            max_history_messages=MAX_HISTORY_MESSAGES,
        )

        response, used_model = await self._generate_content_with_fallback(
            contents=contents,
            system_instruction=system_instruction,
            max_tokens=DEFAULT_MAX_OUTPUT_TOKENS,
        )

        raw_reply = (getattr(response, "text", None) or "").strip()
        reply, emotion = resolve_patient_emotion(raw_reply)

        finish_reason = None
        candidates = getattr(response, "candidates", None) or []
        if candidates:
            finish_reason = getattr(candidates[0], "finish_reason", None)

        # Single fast retry hanya pada used_model bila benar-benar kosong atau terputus di tengah kalimat
        if _is_truncated_reply(reply, finish_reason):
            retry_prompt = (
                f"{student_message}\n\n"
                "(Catatan sistem: awali dengan tag [EMOSI:neutral|anxious|confused|pain|relieved|sad|angry|surprised|skeptical|disgust], lalu berikan jawaban ringkas 1-3 kalimat tuntas dengan tanda baca akhir.)"
            )
            retry_contents = _map_history_to_contents(
                history,
                retry_prompt,
                max_history_messages=MAX_HISTORY_MESSAGES,
            )
            try:
                retry_response = await self._call_single_model(
                    model=used_model,
                    contents=retry_contents,
                    system_instruction=system_instruction,
                    max_tokens=RETRY_MAX_OUTPUT_TOKENS,
                )
                raw_retry = (getattr(retry_response, "text", None) or "").strip()
                retry_reply, retry_emotion = resolve_patient_emotion(raw_retry)
                if retry_reply:
                    reply = retry_reply
                    emotion = retry_emotion
            except Exception as exc:
                logger.warning(
                    "Single retry cepat pada '%s' gagal (%s); memakai hasil sebelumnya.",
                    used_model,
                    exc,
                )

        if not reply:
            raise RuntimeError("Gemini mengembalikan respons kosong.")
        return reply, emotion

    async def generate_reply(
        self,
        *,
        persona_context: PatientPersonaContext,
        history: list[TurnHistoryItem],
        student_message: str,
    ) -> str:
        reply, _ = await self.generate_reply_with_emotion(
            persona_context=persona_context,
            history=history,
            student_message=student_message,
        )
        return reply
