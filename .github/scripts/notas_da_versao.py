"""Notas de uma versão para a página de Releases, tiradas do CHANGELOG.md.

O CHANGELOG quebra as linhas em 100 colunas. Na página de Releases, o GitHub mostra cada quebra de
linha como quebra de verdade, e os parágrafos ficam picotados. Aqui as linhas de um mesmo parágrafo
ou item de lista viram uma linha só; títulos, itens, citações, tabelas e blocos de código ficam como
estão.

Uso: python3 .github/scripts/notas_da_versao.py 1.5.14 CHANGELOG.md > notas.md
"""

from __future__ import annotations

import re
import sys

# Linha que começa um bloco novo: item de lista, título, citação, tabela ou cerca de código.
INICIO_DE_BLOCO = re.compile(r"^\s*(?:[-*+]\s|\d+[.)]\s|#|>|\||```|~~~)")


def secao(texto: str, versao: str) -> list[str]:
    """As linhas da versão, do título dela até o próximo título de versão ou os links do fim."""
    linhas = texto.splitlines()
    titulo = re.compile(rf"^## \[{re.escape(versao)}\]")
    inicio = next((i + 1 for i, linha in enumerate(linhas) if titulo.match(linha)), None)
    if inicio is None:
        raise SystemExit(f"A versão {versao} não está no CHANGELOG.")
    fim = len(linhas)
    for i in range(inicio, len(linhas)):
        if linhas[i].startswith("## ") or re.match(r"^\[[^\]]+\]: ", linhas[i]):
            fim = i
            break
    return linhas[inicio:fim]


def juntar(linhas: list[str]) -> str:
    """Junta as linhas que continuam o parágrafo ou o item anterior."""
    saida: list[str] = []
    em_codigo = False
    for linha in linhas:
        cerca = linha.lstrip().startswith(("```", "~~~"))
        anterior = saida[-1] if saida else ""
        continua = (
            not em_codigo
            and not cerca
            and linha.strip()
            and anterior.strip()
            and not INICIO_DE_BLOCO.match(linha)
            and not anterior.lstrip().startswith(("#", "|", "```", "~~~"))
        )
        if continua:
            saida[-1] = f"{anterior.rstrip()} {linha.strip()}"
        else:
            saida.append(linha.rstrip())
        if cerca:
            em_codigo = not em_codigo
    while saida and not saida[0].strip():
        saida.pop(0)
    while saida and not saida[-1].strip():
        saida.pop()
    return "\n".join(saida) + "\n"


def notas(texto: str, versao: str) -> str:
    return juntar(secao(texto, versao))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Uso: notas_da_versao.py VERSÃO CHANGELOG.md")
    with open(sys.argv[2], encoding="utf-8") as arquivo:
        sys.stdout.write(notas(arquivo.read(), sys.argv[1]))
