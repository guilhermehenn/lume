# Desenvolvimento

Guia para quem vai mexer no código: ambiente, estrutura, convenções, testes, traduções,
integração contínua e como lançar uma versão. Antes de abrir um pull request, leia também o
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Sumário

- [Ambiente](#ambiente)
- [Rodar em modo de desenvolvimento](#rodar-em-modo-de-desenvolvimento)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Convenções de código](#convenções-de-código)
- [Testes](#testes)
- [Traduções](#traduções)
- [Ícones e imagens](#ícones-e-imagens)
- [Mudar o formato do cofre](#mudar-o-formato-do-cofre)
- [Adicionar uma rota na API](#adicionar-uma-rota-na-api)
- [Dependências](#dependências)
- [Integração contínua](#integração-contínua)
- [Lançar uma versão](#lançar-uma-versão)

## Ambiente

| Ferramenta | Versão | Para quê |
|---|---|---|
| Git | qualquer recente | código |
| [uv](https://docs.astral.sh/uv/) | recente | Python 3.13, dependências e execução do back-end |
| Node.js | 22 LTS ou mais novo | interface, testes de regras e testes no navegador |
| Edge ou Chrome | atualizado | testes no navegador (Playwright usa o navegador instalado) |
| Editor | VS Code recomendado | o repositório traz `.vscode/` e `.editorconfig` |

Os scripts `configurar-windows.bat`, `configurar-macos.command` e `configurar-linux.sh` instalam
tudo isso ([requisitos](requisitos.md)). Para preparar à mão:

```bash
git clone https://github.com/guilhermehenn/lume.git
cd lume
cp .env.example .env            # Windows: copy .env.example .env

cd backend
uv sync                          # cria .venv com Python 3.13 e as dependências travadas
uv run python -m app.cli setup   # pasta de dados, banco interno e primeiro backup
cd ../frontend
npm ci                           # as versões travadas no package-lock.json
npm run build                    # gera frontend/dist, servido pelo back-end
```

> Para não misturar os dados de desenvolvimento com os seus, use outra pasta de dados no `.env`
> (`LUME_DATA_DIR`) ou outro `LUME_NAME`.

## Rodar em modo de desenvolvimento

Dois terminais:

```bash
# 1) Back-end (na raiz do projeto)
./iniciar-macos.command          # ou iniciar-windows.bat, ./iniciar-linux.sh; ou, em backend/: uv run python -m app

# 2) Interface com recarga automática (em frontend/)
npm run dev                      # http://localhost:5173, repassa /api para 127.0.0.1:8765
```

A documentação interativa da API fica em `http://127.0.0.1:8765/api/docs`. O app aberto pelo
`python -m app` aparece no navegador em `http://lume.localhost:8765` (veja `app/core/address.py`).

## Estrutura do repositório

```text
lume/
├── .github/              CI, modelos de issue e PR, Dependabot
├── backend/              API local (Python 3.13 + FastAPI + SQLite)
│   ├── app/
│   │   ├── api/          rotas HTTP e o middleware de segurança
│   │   ├── vaults/       cofres: arquivo, senhas, sessões, validação, casos de uso
│   │   ├── services/     backup, cotações, notícias, e-mail, acesso remoto
│   │   ├── core/         configuração (.env), caminhos, gravação segura de arquivos, logs
│   │   ├── domain/       regras puras (dinheiro)
│   │   ├── data/         banco interno legado (SQLModel + Alembic)
│   │   ├── web/          página de espera quando a interface não foi montada (com os ícones)
│   │   ├── cli.py        linha de comando (doctor, backup, restore, redefinir-senha…)
│   │   └── main.py       criação do app FastAPI
│   ├── tests/            pytest
│   ├── pyproject.toml    dependências e configuração do ruff e do pytest
│   └── uv.lock           versões travadas (vai para o Git)
├── frontend/             interface (React 19 + TypeScript + Vite + Tailwind CSS 4)
│   ├── src/
│   │   ├── app/          estrutura, rotas, atalhos, saída e troca de cofre, versão
│   │   ├── screens/      telas
│   │   ├── ui/           componentes (folhas, campos, gráficos, avisos)
│   │   ├── api/          chamadas ao back-end
│   │   ├── data/         modelo, regras, cálculos, exportação, sessão, gravação
│   │   ├── i18n/         pt, en, es
│   │   ├── lib/          dinheiro, datas, CSV, XLSX, períodos, texto, foto, senha
│   │   └── styles/       tema, fontes e animações (index.css)
│   ├── public/           ícones da aba (favicon.svg, favicon.ico, apple-touch-icon.png)
│   ├── public/fonts/     fonte Inter (vai no build)
│   ├── tests/unit/       testes de regras (node --test)
│   ├── tests/e2e/        testes no navegador (Playwright) e os ajudantes (fixtures.ts)
│   └── scripts/          executor dos testes de regras, servidor dos E2E
├── scripts/              configuração e inicialização (PowerShell e Bash); lib/ com o padrão
│                         visual (docs/scripts.md); logs em scripts/logs/
├── icones/               ícone do app por sistema: macos/ (.icns e .iconset), windows/ (.ico) e
│                         linux/ (tema hicolor, escalável e simbólico), usados pelos atalhos
└── docs/                 esta documentação
```

A arquitetura (camadas, fluxo de dados, decisões) está em [arquitetura.md](arquitetura.md).

## Convenções de código

### Gerais

- **Dinheiro em centavos inteiros.** Nunca `float` (no Python, `Decimal` só para converter).
- **Datas de lançamento** como texto `AAAA-MM-DD`; carimbos de tempo em UTC, ISO 8601.
- **Ids** UUID, criados no navegador.
- **Comentários em português**, explicando o porquê (o quê o código já diz).
- **Mesma regra nos dois lados:** validações do navegador (`src/data/backup.ts`, `model.ts`) e do
  servidor (`app/vaults/models.py`) andam juntas, com teste que confere constantes iguais (por
  exemplo `MAX_ITEMS`, `MAIL_MAX_BYTES`, `CATEGORY_KEYS`).

### Back-end (Python)

- `ruff format` (linha de 100) e `ruff check` com as regras `E, F, I, UP, B, SIM, S`.
- Camadas: `api` só traduz HTTP; regras e casos de uso ficam em `vaults/` e `services/`.
- Erros de negócio levantam `VaultError(code, message)`; a rota converte o `code` em status HTTP
  (veja [API](api.md#erros)).
- SQL com parâmetros (`?`), nunca com texto montado a partir de dados do usuário.
- Acesso à internet só por `services/remote.py`, que confere a lista de endereços.

### Front-end (TypeScript/React)

- TypeScript `strict`; sem `any` sem justificativa.
- Estilo do código existente: 2 espaços, aspas simples, sem ponto e vírgula.
- **Estado:** as telas leem com `useData()`/`useSettings()` e alteram só pelas `actions` do store
  (`src/data/store.ts`). Toda alteração passa por uma função pura de `model.ts`.
- **Regras sem React:** cálculos e filtros em módulos puros (`list.ts`, `selectors.ts`,
  `exporters.ts`, `lib/period.ts`), testáveis com `node --test`.
- **Formatação por idioma** pelo `i18n` (datas, números, moeda). Formatadores do `Intl` são
  reaproveitados (`lib/intl.ts`).
- **Acessibilidade:** botões com nome, campos com rótulo, foco visível, teclado em tudo e
  animações desligadas com "reduzir movimento".
- **Visual:** cores só pelas variáveis de `styles/index.css` (fundo grafite, superfícies em
  degraus, texto com pelo menos 4,5:1, que os testes conferem). Sem degradê, brilho, desfoque,
  sombra colorida ou entrada em cascata. Ícone com cor vai em `ToneIcon` (`ui/display.tsx`), num
  fundo leve da cor; menus e avisos usam `bg-popover`.
- **Campos do Lume, não do navegador:** data com `DateField` (`ui/inputs.tsx`: texto no formato do
  idioma do Lume e o calendário de `ui/calendar.tsx`), escolhas com `Select`, `MultiSelect` e
  `Autocomplete`, caixa de seleção com `CheckBox` (`ui/primitives.tsx`) e busca com `SearchField`.
  Nada de `<input type="date">`, `<select>` ou caixa de seleção nativa à vista: cada navegador
  desenha de um jeito, no idioma dele. O `DateField` entrega AAAA-MM-DD, '' ou o texto digitado que
  não forma data (a validação do formulário mostra o erro).
- **Nada de fora:** sem CDN, fontes externas ou chamadas a outros sites (a CSP bloqueia e os
  testes falham).
- **Sem `(?:` no código da interface:** o Tailwind lê `src/` à procura de classes, e uma expressão
  regular com `(?:` e colchetes vira CSS inválido (um teste confere). Use um grupo comum.

### Commits e branches

[Conventional Commits](https://www.conventionalcommits.org/pt-br/) em português
(`feat(relatorios): …`, `fix: …`), com `Signed-off-by` (`git commit -s`). Branches a partir do
`main`: `feat/…`, `fix/…`, `docs/…`.

## Testes

| Suíte | Onde | Comando |
|---|---|---|
| Servidor | `backend/tests/` | `uv run pytest` |
| Lint | `backend/` | `uv run ruff check .` e `uv run ruff format --check .` |
| Tipos | `frontend/` | `npm run typecheck` |
| Regras | `frontend/tests/unit/` | `npm run test:unit` |
| Navegador | `frontend/tests/e2e/` | `npm run build && npm run test:e2e` |

Como cada suíte funciona, os ajudantes dos testes, as regras para escrever um teste novo, como
provar que um teste pega o erro e as armadilhas conhecidas estão em [Testes](testes.md).

Em resumo:

- Toda correção de erro vem com um teste que falhava antes.
- Regra nova: teste de regra (rápido) e, se tiver tela, um teste no navegador do fluxo principal.
- Mudança no servidor que grava dados: teste de API **e** teste direto no arquivo do cofre.
- Mudança de formato: teste abrindo um cofre da versão anterior.
- Regras que dependem da data passam também com o relógio fixo (`LUME_E2E_NOW`).

## Traduções

Os textos ficam em `frontend/src/i18n/`: `pt.ts` (referência), `en.ts` e `es.ts`. Um teste
confere que os três têm **as mesmas chaves**.

- Toda frase nova entra nos três arquivos no mesmo pull request.
- Variáveis entre chaves: `'{count} lançamentos'`.
- Plurais com sufixos `_zero`, `_one` e `_other`. Em português, 0 usa a forma do singular nas regras
  do `Intl`, então frases com zero precisam de `_zero` ("Nenhum banco", não "0 banco").
- Datas, números e moeda são formatados pelo idioma; nunca monte "R$" à mão.
- Escreva como quem usa fala: direto, sem jargão, sem "por favor" demais. Mensagens de erro dizem o
  que aconteceu e o que fazer.

Quer traduzir para um idioma novo? Abra uma issue antes: além do arquivo de textos, o idioma
precisa entrar nas configurações (`language`), no servidor (`models.py`) e nos testes.

## Ícones e imagens

Os arquivos de marca que o app e a documentação usam:

| Arquivo | Para quê |
|---|---|
| `frontend/public/favicon.svg` | aba do navegador (Chrome, Edge, Firefox); versão sem o anel, que vira um borrão em 16 px |
| `frontend/public/favicon.ico` | aba no Safari e em quem não lê SVG (16, 32 e 48 px) |
| `frontend/public/apple-touch-icon.png` | atalho na tela de início do iPhone e do iPad (180 px, sem transparência) |
| `backend/app/web/favicon.*` | os mesmos dois, na página de espera (um teste confere que são iguais) |
| `docs/img/icone.svg` | o ícone completo, no topo do README |
| `docs/img/*.png` (as outras) | capturas da tela em 1440 × 900, tema escuro, com os dados de exemplo |

O app não tem manifesto nem ícones de instalação: ele abre num endereço local (`lume.localhost`),
numa porta que pode mudar, e não foi feito para ser instalado como app do navegador. Os testes `icons.spec.ts` (front-end)
e `test_icons.py` (back-end) conferem os links do `index.html`, os tamanhos do `.ico` e os
identificadores do SVG.

Ao trocar um ícone, substitua os arquivos acima pelos de mesmo nome e mantenha os identificadores do
SVG começando com `lume-`, para não colidir quando o SVG é embutido em outra página.

## Mudar o formato do cofre

O esquema do cofre é versionado por `PRAGMA user_version` e evolui por migrações em
`backend/app/vaults/store.py`.

1. Some 1 a `SCHEMA_VERSION` e acrescente a migração em `_MIGRATIONS`:

   ```python
   SCHEMA_VERSION = 4

   _MIGRATIONS: dict[int, str] = {
       1: """...""",
       2: """...""",
       3: """...""",
       # v1.2: comentário dizendo o que muda e por quê.
       4: """
       ALTER TABLE transactions ADD COLUMN tags TEXT;
       """,
   }
   ```

2. Prefira mudanças **aditivas** (colunas novas com valor padrão, tabelas novas). Para mudar uma
   coluna, crie a nova, copie os dados e deixe a antiga, ou recrie a tabela na mesma migração.
3. Atualize as leituras e gravações em `store.py`, a validação em `models.py` e, no front, os tipos
   (`types.ts`), a validação do backup (`backup.ts`) e a gravação (`sync.ts`). Uma coleção nova
   (como `reminders`, na v1.1.0) entra também em `ENTITY_MODELS`, `MAX_ITEMS`, `DataState` e
   `CollectionName` (`models.py`), na ordem de gravação (`_DELETE_ORDER` e `_UPSERT_ORDER` em
   `store.py`), em `Collection` (`api/vault.ts`), em `COLLECTIONS` e `emptyPending` (`sync.ts`) e
   em `emptyState` (`model.ts`); no backup, com `.default([])`, para os arquivos antigos.
4. Escreva testes: um cofre criado na versão anterior abre, migra e mantém os dados; a migração
   roda só uma vez; um backup `.json` antigo continua restaurando.
5. Registre a mudança em [dados.md](dados.md#migrações) e no `CHANGELOG.md`. Mudança de formato
   pede versão **MENOR** (ou **MAIOR**, se backups antigos deixarem de restaurar).

O Lume já faz backup antes de migrar, confere a senha antes de mexer no arquivo e recusa cofres de
versões mais novas (`too-new`).

Cada migração roda numa transação só, junto com o `user_version`: se o app fechar no meio, nada
dela fica. Por isso a migração não pode ter comandos que o SQLite não aceita dentro de uma
transação (`VACUUM`, `PRAGMA journal_mode`, `PRAGMA foreign_keys`). O mesmo vale para as migrações
do Alembic no `lume.db`: a atualização inteira é uma transação (`app/data/db.py` abre a transação
de verdade no SQLite, inclusive para `CREATE` e `ALTER`).

Arquivos fora do banco (cache, configuração, cópias) são gravados com `app/core/files.py`
(`write_text_atomic`, `copy_atomic`, `replace_durably`): temporário completo e troca de nome. Uma
sobra nova (outro sufixo, outra pasta) entra em `bootstrap.remove_leftovers`, e o teste dela, em
`tests/test_crash.py`.

## Adicionar uma rota na API

1. Caso de uso em `app/vaults/service.py` (ou num serviço), levantando `VaultError` com um `code`.
2. Rota em `app/api/routes/`, com corpo pydantic `extra="forbid"` e `max_length` em todo texto.
3. Se o `code` for novo, inclua-o em `_STATUS` (senão vira `422`) e na tradução das mensagens de
   erro no front.
4. Chamada em `frontend/src/api/` (o `client.ts` já manda `X-App-Request` e trata erros).
5. Testes de API em `backend/tests/` e o fluxo em `frontend/tests/e2e/`.
6. Documente em [api.md](api.md).

## Dependências

- Toda dependência nova precisa de uma issue antes, com o motivo e o peso que ela traz.
- Licença compatível com a AGPL-3.0: MIT, BSD, ISC, Apache-2.0, OFL (fontes) e similares.
- Back-end: `uv add <pacote>` (ou `uv add --dev`), que atualiza `pyproject.toml` e `uv.lock`.
- Front-end: `npm install <pacote>`; prefira o que o navegador já faz.
- Atualize [licencas-de-terceiros.md](licencas-de-terceiros.md).

## Integração contínua

`.github/workflows/ci.yml` roda em todo push no `main` e em todo pull request:

| Job | O quê |
|---|---|
| Back-end | `uv sync --locked`, `ruff check`, `ruff format --check` e `pytest`, em Ubuntu, Windows e macOS |
| Front-end | `npm ci`, `typecheck`, `test:unit` e `build` |
| Testes no navegador | E2E com o Chrome do Ubuntu, usando o build do job anterior; guarda os resultados se falhar |
| Configuração | os scripts de configuração de verdade, do zero, no modo rápido, em Ubuntu, macOS e Windows, seguidos do diagnóstico; guarda os logs |

O Dependabot (`.github/dependabot.yml`) abre PRs mensais para as dependências do front-end
(npm), do back-end (uv) e das actions. Uma versão nova só é proposta 7 dias depois de sair
(`cooldown`); as atualizações de segurança não esperam e vêm agrupadas. No back-end, ele também
sobe a versão mínima no `pyproject.toml`: confira se faz sentido antes de aprovar.

O `main` só recebe mudanças por pull request, com os jobs Back-end e Configuração (nos três
sistemas), Front-end e Testes no navegador verdes e o CodeQL sem alerta de erro ou de gravidade
alta. O merge é só por squash, com o título do PR.

## Lançar uma versão

O Lume segue o [Versionamento Semântico](https://semver.org/lang/pt-BR/).

1. Atualize a versão em **todos** estes arquivos:

   | Arquivo | Campo |
   |---|---|
   | `frontend/src/app/version.ts` | `APP_VERSION` |
   | `frontend/package.json` | `version` |
   | `backend/app/__init__.py` | `__version__` |
   | `backend/pyproject.toml` | `version` |
   | `frontend/package-lock.json` | os dois `version` do topo, logo abaixo de `"name": "lume-frontend"` |
   | `backend/uv.lock` | rode `uv lock` em `backend/` depois de mudar o `pyproject.toml` |
   | `.github/ISSUE_TEMPLATE/bug_report.yml` | o exemplo do campo de versão (`placeholder`) |

   O selo de versão do README lê a última release do GitHub sozinho.

2. No `CHANGELOG.md`, mova o que está em **Não lançado** para uma seção nova
   `## [X.Y.Z] - AAAA-MM-DD`, com a data em que a versão vai ser publicada, e atualize os links no
   fim do arquivo. As notas da release saem dessa seção, inteira, com cada parágrafo e item numa
   linha só (`.github/scripts/notas_da_versao.py`).
3. Rode todas as suítes, como em [Testes](testes.md#antes-de-lançar-uma-versão) (inclusive E2E
   com `LUME_E2E_NOW` em datas difíceis).
4. Abra um PR com essas mudanças (`chore: versão X.Y.Z`) e faça o merge depois do CI.
5. Em **Actions → Release → Run workflow**, no branch `main`, rode **com a versão em branco**. O
   workflow roda os testes, monta a interface, empacota o ZIP, instala e abre o app a partir dele e
   guarda o resultado no artefato `lume-zip-de-teste`, sem publicar. Baixe o artefato e teste o ZIP.
6. Rode de novo com a versão preenchida (`X.Y.Z`). O workflow confere a versão no código, no
   `package-lock.json` e no `CHANGELOG.md`, repete o pacote, gera o atestado de procedência do ZIP, cria a tag `vX.Y.Z`
   e publica a release com o `lume-vX.Y.Z.zip`, o `.sha256` e as notas do `CHANGELOG.md`. A
   release sai imutável: o ZIP publicado não pode ser trocado. Pelo terminal, enviar a tag
   (`git tag -a vX.Y.Z -m "Lume X.Y.Z"` e `git push origin vX.Y.Z`) dá o mesmo resultado.

   O ZIP leva só o que o app precisa: os atalhos dos três sistemas, `scripts/`, `icones/`, o
   back-end sem os testes, a interface já montada (`frontend/dist`) e os documentos de uso
   (`operacao`, `requisitos`, `scripts`, `seguranca` e `licencas-de-terceiros`). A lista fica no
   passo "Empacotar" do `release.yml`: um arquivo novo na raiz precisa entrar nela.
7. Confira a release no GitHub e teste o ZIP numa máquina limpa (Windows, macOS e Linux).
