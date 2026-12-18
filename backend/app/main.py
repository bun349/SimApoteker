from contextlib import asynccontextmanager
import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from supabase import create_client

from app.api.routes.admin import router as admin_router
from app.api.routes.evaluation import router as evaluation_router
from app.api.routes.simulation import router as simulation_router
from app.core.config import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    supabase_url = (
        getattr(settings, "supabase_url", None)
        or getattr(settings, "SUPABASE_URL", "")
    )
    supabase_key = (
        getattr(settings, "SUPABASE_SECRET_KEY", None)
        or getattr(settings, "supabase_secret_key", None)
        or getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", None)
        or getattr(settings, "supabase_service_role_key", None)
        or getattr(settings, "SUPABASE_KEY", None)
        or getattr(settings, "supabase_key", "")

    )

    print("[STARTUP] supabase_url present:", bool(supabase_url), "| key present:", bool(supabase_key))

    if supabase_url and supabase_key:
        app.state.supabase = create_client(supabase_url, supabase_key)
    else:
        app.state.supabase = None

    yield
    app.state.supabase = None


app = FastAPI(title="VIKIE API", lifespan=lifespan)

_default_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
_env_origins = [
    o.strip().rstrip("/")
    for o in os.getenv("CORS_ORIGINS", "").split(",")
    if o.strip()
]

app.add_middleware(GZipMiddleware, minimum_size=1000)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(dict.fromkeys([*_default_origins, *_env_origins])),
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", tags=["health"])
async def health_check() -> dict[str, object]:
    return {
        "status": "ok",
        "database_configured": getattr(app.state, "supabase", None) is not None,
    }


app.include_router(simulation_router)
app.include_router(evaluation_router)
app.include_router(admin_router)