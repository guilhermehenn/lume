"""Aplicação FastAPI.

Serve a API em /api e, na raiz (/), o front-end compilado (frontend/dist).
Enquanto o front-end não foi montado (frontend/dist), serve uma página de status (app/web).
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.api.routes import backups, market, system, vaults
from app.api.security import DEFAULT_ALLOWED_HOSTS, LocalSecurityMiddleware
from app.bootstrap import prepare
from app.core import paths
from app.core.config import APP_DIR, get_settings
from app.core.log_setup import setup_logging

PLACEHOLDER_DIR = APP_DIR / "web"


def static_dir() -> Path:
    """A interface compilada. Se a configuração foi fechada bem na troca da interface nova pela
    antiga (``dist`` já fora do lugar), usa a anterior, que a configuração guarda até o fim."""
    frontend = get_settings().project_root / "frontend"
    for candidate in (frontend / "dist", frontend / "dist.anterior"):
        if (candidate / "index.html").is_file():
            return candidate
    return PLACEHOLDER_DIR


def create_app(*, extra_allowed_hosts: tuple[str, ...] = ()) -> FastAPI:
    settings = get_settings()
    paths.ensure_dirs()
    setup_logging(settings.log_level, paths.logs_dir())

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        prepare(run_backup=False)  # idempotente: o launcher já fez backup e migrations
        yield

    app = FastAPI(
        title=settings.display_name,
        version=__version__,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.add_middleware(
        LocalSecurityMiddleware,
        allowed_hosts=DEFAULT_ALLOWED_HOSTS + tuple(extra_allowed_hosts),
    )
    app.include_router(system.router, prefix="/api")
    app.include_router(backups.router, prefix="/api")
    app.include_router(market.router, prefix="/api")
    app.include_router(vaults.router, prefix="/api")

    @app.exception_handler(RequestValidationError)
    async def invalid_body(_request: Request, exc: RequestValidationError) -> JSONResponse:
        # O formato de `docs/api.md` (`invalid`), só com o lugar do erro: a resposta padrão do
        # FastAPI devolvia o valor recebido, até uma senha longa demais.
        # Num JSON quebrado, o "lugar" é a posição do erro no texto, não um campo.
        fields = sorted(
            {
                ".".join(str(p) for p in err.get("loc", ())[1:])
                for err in exc.errors()
                if err.get("type") != "json_invalid"
            }
        )
        named = [f for f in fields if f]
        message = f"Dados inválidos: {', '.join(named)}." if named else "Dados inválidos."
        return JSONResponse({"detail": {"code": "invalid", "message": message}}, status_code=422)

    @app.exception_handler(sqlite3.OperationalError)
    async def storage_error(_request: Request, exc: sqlite3.OperationalError) -> JSONResponse:
        # Disco cheio, arquivo travado por outro programa (antivírus, sincronizador)...
        logging.getLogger("app.vaults").error("Erro de armazenamento: %s", exc)
        return JSONResponse(
            {
                "detail": {
                    "code": "storage",
                    "message": "Não foi possível gravar no disco agora. Tente de novo.",
                }
            },
            status_code=503,
        )

    app.mount("/", StaticFiles(directory=static_dir(), html=True), name="web")
    return app
