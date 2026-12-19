"""Cotações, indicadores e notícias para a tela inicial.

``?refresh=true`` (botão Atualizar) só vale vindo do próprio app, com ``X-App-Request: 1``. Um
site qualquer consegue fazer o navegador pedir este endereço (com um ``<img>``, por exemplo), mas
não consegue mandar o cabeçalho: sem ele, a resposta é o que já está guardado, sem buscar na rede.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.security import CSRF_HEADER
from app.services import market, news

router = APIRouter(tags=["mercado"])


def _from_app(request: Request) -> bool:
    return request.headers.get(CSRF_HEADER) == "1"


@router.get("/market")
def get_market(request: Request, refresh: bool = False):
    return market.get_market(force=refresh and _from_app(request))


@router.get("/news")
def get_news(request: Request, refresh: bool = False):
    return news.get_news(force=refresh and _from_app(request))
