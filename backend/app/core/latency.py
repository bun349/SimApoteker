"""Utilitas log latensi khusus untuk respons API Gemini, ElevenLabs, dan Groq."""

from __future__ import annotations

import logging
import sys
import time
from typing import Any


def _build_latency_logger() -> logging.Logger:
    logger = logging.getLogger("vikie.latency")
    logger.setLevel(logging.INFO)
    logger.propagate = False

    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setLevel(logging.INFO)
        formatter = logging.Formatter(
            fmt="%(asctime)s.%(msecs)03d %(message)s",
            datefmt="%H:%M:%S",
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)

    return logger


latency_logger = _build_latency_logger()


def elapsed_ms_since(start_perf: float) -> float:
    return (time.perf_counter() - start_perf) * 1000.0


def log_provider_latency(
    provider: str,
    elapsed_ms: float,
    *,
    status: str = "OK",
    level: str = "info",
    **details: Any,
) -> None:
    """Cetak log latensi yang jelas dan rapi untuk GEMINI, ELEVENLABS, dan GROQ."""
    tag = f"[{provider.upper()}]".ljust(12)
    duration = f"{elapsed_ms / 1000.0:.2f}s ({int(round(elapsed_ms))} ms)"
    parts = [f"{tag} {duration}", status]

    for key, val in details.items():
        if val is None:
            continue
        if isinstance(val, float):
            parts.append(f"{key}={val:.1f}")
        else:
            parts.append(f"{key}={val}")

    msg = " | ".join(parts)
    log_fn = getattr(latency_logger, level, latency_logger.info)
    log_fn(msg)
