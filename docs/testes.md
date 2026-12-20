# Testes

Como o Lume é testado, como rodar cada suíte, como os testes estão organizados e as regras para
escrever um teste novo. Para o ambiente e o resto do fluxo de trabalho, veja
[Desenvolvimento](desenvolvimento.md).

## Sumário

- [Estratégia](#estratégia)
- [Rodar os testes](#rodar-os-testes)
- [Servidor (pytest)](#servidor-pytest)
- [Regras da interface (node --test)](#regras-da-interface-node---test)
- [Navegador (Playwright)](#navegador-playwright)
- [Organização dos arquivos](#organização-dos-arquivos)
- [Regras para escrever testes](#regras-para-escrever-testes)
- [Provar uma correção](#provar-uma-correção)
- [Armadilhas conhecidas](#armadilhas-conhecidas)
- [Antes de lançar uma versão](#antes-de-lançar-uma-versão)

## Estratégia

Três camadas, cada uma no lugar mais barato em que o problema aparece:

| Camada | Onde | Para quê |
|---|---|---|
| Servidor | `backend/tests/` | Regras de gravação, integridade no SQLite, API, segurança, backups, migrações, e-mail, cotações e notícias com a rede simulada, volume com tempo limite, scripts de configuração |
| Regras da interface | `frontend/tests/unit/` | Funções puras: modelo, cálculos, listas, períodos, exportação, mensagens de erro, traduções |
| Navegador | `frontend/tests/e2e/` (e `fixtures.ts`) | Fluxos completos no build final, servido pelo servidor de verdade |

Além delas: `ruff check` e `ruff format --check` no Python, e a checagem de tipos do TypeScript
(`strict`).

Princípios:

- **Regra nova, teste de regra.** Uma regra que dá para testar sem navegador (uma função pura em
  `model.ts`, `list.ts`, `selectors.ts`, `exporters.ts`, `app/accountRules.ts`…) é testada em
  `tests/unit`, que roda em segundos.
- **Fluxo na tela, teste no navegador.** O que depende da tela (foco, avisos, celular, contraste,
  leitores de tela, duas janelas) vai para `tests/e2e`, sempre contra o servidor de verdade.
- **Gravação no servidor, dois testes.** Toda mudança no que o servidor grava tem um teste pela API
  e um teste direto no arquivo do cofre (SQL), para conferir que o que a API devolve é o que está
  gravado.
- **Correção, teste que falhava.** Todo erro corrigido ganha um teste que falha sem a correção
  (veja [Provar uma correção](#provar-uma-correção)).

## Rodar os testes

```bash
# Servidor (em backend/)
uv run pytest                                   # tudo
uv run pytest tests/test_account.py -k foto    # um arquivo, só os testes com "foto" no nome
uv run ruff check . && uv run ruff format --check .

# Interface (em frontend/)
npm run typecheck
npm run test:unit                               # tudo
npm run test:unit -- account                    # só os arquivos com "account" no nome
npm run build && npm run test:e2e               # o navegador testa o build: monte antes
npx playwright test tests/e2e/banks.spec.ts -g "junção"    # um arquivo, um teste
npx playwright test --repeat-each=3             # caçar testes instáveis
```

Variáveis dos testes no navegador:

| Variável | Efeito |
|---|---|
| `LUME_BROWSER` | `msedge` ou `chrome` (padrão: Edge no Windows, Chrome nos demais) |
| `LUME_CHROME_PATH` | caminho de um navegador específico |
| `LUME_E2E_NOW` | fixa a data e a hora do navegador, por exemplo `2027-01-01T10:00:00` |
| `LUME_E2E_PYTHON` | usa este Python em vez de `uv run` para subir o servidor |

## Servidor (pytest)

- **Isolamento:** `tests/conftest.py` dá a cada teste uma pasta de dados temporária
  (`LUME_DATA_DIR`), ignora o `.env` do projeto e não abre o navegador.
- **Ajudantes:**
  - `test_vaults.py`: `new_vault()` cria um cofre e devolve a sessão; `state()`, `tx()` e `reminder()` montam
    dados; `old_vault(versão)` cria um cofre num formato antigo para testar a migração; `PASSWORD` é a senha desses cofres;
  - `test_vault_api.py`: `create(client)` cria um cofre pela API; `H` é o cabeçalho do app
    (`X-App-Request: 1`); `LOCAL` é o endereço aceito pelo middleware. Atenção: o `PASSWORD` daqui é
    outro.
- **API:** `TestClient(create_app(), base_url=LOCAL)`; o cookie de sessão fica no cliente.
- **Direto no arquivo:** abra o cofre com `sqlite3.connect(registry.path_for(vault_id))` e confira
  as linhas, coluna por coluna.
- **Limite de tentativas:** `LOGIN_THROTTLE` é global ao processo. Um teste que erra a senha de
  propósito termina com `LOGIN_THROTTLE.success(vault_id)`.
- **Volume:** testes com 100 mil lançamentos ou operações medem o tempo e falham acima de um limite
  folgado (para não ficarem instáveis em máquinas lentas). O tempo medido aparece com `pytest -s`.
  Todo limite passa por `limite()` (`tests/desempenho.py`), que o multiplica pela variável
  `FOLGA_DE_TEMPO_DOS_TESTES`: os workflows usam 3, porque os executores do GitHub são
  compartilhados (no Windows, desfazer uma junção de 50 mil lançamentos já levou 7,3 s, cinco
  vezes a própria junção, que grava o mesmo tanto); sem a variável, vale o limite escrito.
  `test_desempenho.py` procura limites de tempo escritos sem `limite()`.

## Regras da interface (node --test)

- `scripts/run-unit-tests.mjs` empacota cada `tests/unit/*.test.ts` com o esbuild numa pasta
  temporária e roda com `node --test`. Os argumentos filtram pelo nome do arquivo.
- Os testes rodam da pasta `frontend/` (`process.cwd()`), sem navegador: nada de `window` nem
  `localStorage` (o código já se protege disso).
- Textos: `translate('pt', chave, parâmetros)` devolve a frase como a tela mostra; um teste confere
  que pt, en e es têm as mesmas chaves.
- **Volume:** a mesma regra do back-end. Todo limite de tempo passa por `limite(ms)`
  (`tests/unit/desempenho.ts`), com a folga de `FOLGA_DE_TEMPO_DOS_TESTES`. Uma comparação entre
  dois tempos (“5 vezes mais rápido que ordenar tudo”) não usa folga: mede os dois com
  `menorTempo()`, a rodada mais rápida de cinco depois de uma de aquecimento, porque o ruído da
  máquina só soma tempo (no CI do PR #23, a média de três rodadas deu 4,98 vezes e o teste falhou).
  `desempenho.test.ts` procura limites de tempo escritos sem `limite()`.

## Navegador (Playwright)

- **Servidor de verdade:** `scripts/e2e-server.mjs` sobe o FastAPI na porta 4173, servindo
  `frontend/dist`, numa pasta de dados temporária apagada ao sair. Os cofres dos testes nunca tocam
  nos seus dados.
- **Configuração** (`playwright.config.ts`): computador de 1440 × 900, português do Brasil, fuso de
  São Paulo (`FUSO_DOS_TESTES`, no navegador e no processo dos testes), tema escuro; 60 s por teste e 7 s por conferência; rastro guardado quando falha
  (`test-results/`). O celular é testado com `page.setViewportSize({ width: 390, height: 844 })`.
- **`fixtures.ts`** (importe `test` e `expect` daqui, não do Playwright):

| Ajudante | O que faz |
|---|---|
| `test` | Fixa o relógio quando há `LUME_E2E_NOW`; `page.goto` e `page.reload` esperam a tela de verdade; **falha o teste** com qualquer erro no console ou violação de CSP |
| `createVault(page, opções)` | Cria um cofre pela API e já entra nele, com o código de recuperação marcado como guardado. Opções: `data`, `settings`, `firstName`, `email`, `name`, `keepRecoveryReminder` |
| `mockApi(page, { offline })` | Simula cotações e notícias (os testes não dependem da internet) |
| `loadSample`, `skipOnboarding`, `pretendNoVaults` | Atalhos para dados de exemplo, boas-vindas e lista de cofres vazia |
| `contrastRatio(locator)` | Contraste do texto com o fundo, com as cores convertidas pelo próprio navegador |
| `PASSWORD`, `EMAIL`, `TODAY`, `YEAR`, `PREVIOUS_MONTH`, `DATA_YEAR`, `brl()` | Dados de teste e datas no relógio dos testes |

- **Cada teste cria o seu cofre.** Nenhum teste depende de outro nem da ordem em que rodam (eles
  rodam em paralelo).
- **Dados da API:** `page.request` usa o mesmo cookie da página; mande `X-App-Request: 1` nas
  escritas.

## Organização dos arquivos

Um arquivo por tela (ou assunto) em cada camada, com o mesmo nome em inglês. O cabeçalho de cada
arquivo diz o que ele cobre:

| Tela ou assunto | Navegador | Regras | Servidor |
|---|---|---|---|
| Entrada (escolher cofre, criar, entrar) | `gate.spec.ts`, `vaults.spec.ts` | `gate.test.ts` | `test_gate.py`, `test_vaults.py`, `test_vault_api.py` |
| Início | `home.spec.ts` | `home.test.ts` | `test_home.py`, `test_market.py`, `test_news.py` |
| Lançamentos e folha "Novo" | `transactions.spec.ts`, `entry.spec.ts` | `transactions.test.ts`, `entry-form.test.ts` | `test_transactions.py`, `test_entries_db.py` |
| Lembretes | `reminders.spec.ts` | `reminders.test.ts` | `test_reminders.py` |
| Cartões e parcelas | `cards.spec.ts` | `cards.test.ts` | `test_cards.py` |
| Transferências e Carteira | `transfers.spec.ts` | `transfers.test.ts` | `test_transfers.py` |
| Investimentos | `investments.spec.ts` | `investments.test.ts` | `test_investments.py` |
| Bancos | `banks.spec.ts` | `banks.test.ts` | `test_banks.py` |
| Categorias | `categories.spec.ts` | `categories.test.ts` | `test_categories.py` |
| Relatórios | `reports.spec.ts` | `reports.test.ts` | `test_reports.py` |
| Exportar e e-mail | `export.spec.ts` | `export.test.ts`, `i18n-export.test.ts` | `test_export.py` |
| Configurações | `settings.spec.ts` | `settings.test.ts` | `test_settings.py` |
| Minha conta | `account.spec.ts` | `account.test.ts` | `test_account.py` |
| Fluxos entre telas e telas em geral (menu lateral incluído) | `flows.spec.ts`, `screens.spec.ts` | `model.test.ts`, `selectors.test.ts`, `sync.test.ts`, `money-dates.test.ts`, `nav.test.ts`, `view-transition.test.ts` | `test_api.py`, `test_money.py` |
| Ícones | `icons.spec.ts` | — | `test_icons.py` |
| Campo de data e calendário (todas as folhas e o período dos relatórios) | `calendar.spec.ts` | `money-dates.test.ts` | — |
| Escolhas no estilo do Lume (busca, caixa de seleção, listas e menus) | `choices.spec.ts` | — | — |
| Cofre no disco, backups e migrações | — | — | `test_vault_db.py`, `test_backup.py`, `test_migrations.py` |
| Fechar de repente (processo morto no meio de cada gravação) | — | — | `test_crash.py`, `test_vault_db.py` |
| Segurança, configuração e subida do app | — | — | `test_security.py`, `test_config.py`, `test_launcher.py`, `test_instance.py`, `test_scripts.py` |

Um teste novo entra no arquivo da tela dele.

## Regras para escrever testes

- **Procure como a pessoa usa:** `getByRole`, `getByLabel` e `getByText`, nessa ordem de
  preferência. Assim o teste também confere a acessibilidade (nomes, papéis, descrições). Use
  `toHaveAccessibleDescription` para dicas e erros ligados ao campo.
- **Nomes que se repetem:** o Playwright compara nomes por trecho, sem diferenciar maiúsculas
  ("Código de recuperação" também acha "Guarde seu código de recuperação"). Use `exact: true`.
- **Datas:** nunca escreva o dia de hoje à mão; use `TODAY` ou a data do navegador. Uma regra que
  depende da data precisa passar também com o relógio fixo (veja abaixo).
  Quando as contas do teste dependem do dia (as faturas do cartão, por exemplo), pare o relógio
  do navegador num dia escolhido com `page.clock.setFixedTime(...)` antes de abrir a página, como
  em `cards.spec.ts` (05/01/2027) e `transfers.spec.ts` (07/12/2026), e confira os números escritos à mão.
- **Confira o que ficou gravado,** não só a tela: depois de salvar, leia pela API (ou pelo SQL, no
  servidor).
- **Um comentário curto** perto da conferência que pega o erro, dizendo o que ela garante (não a
  história da correção, que fica no commit).
- **Volume com folga:** o limite de tempo de um teste de volume é várias vezes o medido, escrito
  como `limite(segundos)`.
- **Nada de espera fixa** (`waitForTimeout`) para esperar a tela: use as conferências do Playwright,
  que esperam sozinhas. Espera fixa só quando o teste precisa que o tempo passe (o aviso de 10 s
  sumir, por exemplo) ou para medir.

## Provar uma correção

Um teste que prova uma correção precisa falhar com o código de antes. Com os testes novos no lugar,
volte só o código do app para a versão anterior (uma tag ou um commit), rode, e restaure:

```bash
git checkout v1.0.12 -- frontend/src     # ou backend/app para o servidor
cd frontend && npm run build && npx playwright test tests/e2e/account.spec.ts
cd .. && git checkout HEAD -- frontend/src && cd frontend && npm run build
```

Se o teste passar com o código antigo, ele não prova a correção: ajuste-o. Um teste que já passava
antes também é útil (ele protege contra regressão), mas deve ser apresentado assim no pull request.
Quando a primeira falha esconde as seguintes, rode também uma variante sem a primeira conferência,
para ver as outras falharem.

## Armadilhas conhecidas

| Armadilha | Como evitar |
|---|---|
| **Último dia do mês:** "amanhã" cai no mês seguinte e some da tela do mês | Fixe o relógio no meio do mês quando o teste precisa de hoje e amanhã juntos (veja `transactions.spec.ts`) |
| **Noite no Brasil:** em UTC já é o dia seguinte | Rode com `LUME_E2E_NOW=2026-06-15T21:30:00` |
| **Fuso do processo dos testes:** `TODAY`, `new Date()` e as funções de `src/lib/dates` nos testes usam o fuso do Node; o app, o do navegador. Com fusos diferentes (o CI roda em UTC), das 21h à meia-noite de Brasília os testes já estão no dia seguinte | `playwright.config.ts` põe os dois em `FUSO_DOS_TESTES`, e `timezone.spec.ts` confere a qualquer hora. Para testar outro fuso, mude a constante, nunca só o `timezoneId` |
| **Duas medidas separadas** logo depois de `setViewportSize`: a lista ainda se move, e o segundo `boundingBox()` sai de outro quadro | Compare posições numa `evaluate` só e espere com `expect.poll` (veja `banks.spec.ts`, 390 px) |
| **Avisos com "Desfazer"** ficam 10 s na tela (no máximo 3 ao mesmo tempo; o que está saindo depois de um clique em "Desfazer" não conta) | Deixe rápidos os passos entre a ação e o clique em "Desfazer" |
| **Janelas de aviso** do Headless UI: o elemento raiz tem tamanho zero e conta como invisível | Espere um botão dentro do aviso, não o aviso |
| **Animações** mudam medidas (a mola do aviso passa do tamanho final) | `page.emulateMedia({ reducedMotion: 'reduce' })` antes de medir |
| **Tailwind lê o código à procura de classes:** uma expressão regular com `(?:` vira CSS inválido e tira o estilo do app | Não use `(?:` no código da interface; um teste em `account.test.ts` confere |
| **Limite de tentativas** no servidor é global ao processo | Termine com `LOGIN_THROTTLE.success(vault_id)` |
| **Lista de opções** do Headless UI descarta `aria-describedby` | O erro ao lado é anunciado como alerta (`role="alert"`); confira `aria-invalid` e o texto |
| **Calendário aberto numa folha:** o painel também é `role="dialog"` e fica dentro da folha; `page.getByRole('dialog')` acha os dois, e "Hoje" aparece duas vezes | Chame a folha pelo nome (`getByRole('dialog', { name: 'Nova despesa' })`) e espere o painel sumir (`toHaveCount(0)`) antes de usar um botão da folha com o mesmo nome |
| **Campo de data** mostra o texto do idioma (dd/mm/aaaa) | `fill('2026-09-15')` continua valendo (o campo aceita AAAA-MM-DD); `toHaveValue` compara com o texto mostrado ("15/09/2026") |
| **Cores com transição** (o fundo ao passar o mouse, a caixa marcada) | Meça o contraste com `expect.poll(() => contrastRatio(…))`, que espera a transição terminar |
| **Fechar no meio da animação de entrada:** numa máquina carregada, um aviso ou folha do Headless UI fechado enquanto ainda abre pode ficar montado e tapar os cliques; uma lista aberta com a folha ainda subindo pode abrir para o lado errado | Espere a entrada terminar antes de clicar (`await expect(page.locator('[data-enter]')).toHaveCount(0)`). O calendário não tem esse problema: ele só anima a entrada, com CSS |

## Antes de lançar uma versão

1. Servidor: `pytest`, `ruff check` e `ruff format --check`.
2. Interface: `typecheck`, `test:unit` e `build`.
3. Navegador: a suíte completa **duas vezes seguidas** e, depois, com o relógio em datas difíceis:

   ```bash
   npm run test:e2e
   npm run test:e2e
   LUME_E2E_NOW=2027-01-01T10:00:00 npm run test:e2e   # primeiro dia do ano
   LUME_E2E_NOW=2026-06-15T21:30:00 npm run test:e2e   # noite (UTC já é o dia seguinte)
   ```

   Com o relógio fixo, um teste é pulado de propósito (`home.spec.ts`, que controla o próprio
   relógio). Em 31 de dezembro, outro também é pulado (`export.spec.ts`: não há o que agendar no
   ano).
4. As áreas que mudaram com `--repeat-each=3`.

A integração contínua roda os passos 1 e 2 e uma vez a suíte do navegador (sem as datas fixas) a cada
push no `main` e a cada pull request; veja [Desenvolvimento](desenvolvimento.md#integração-contínua).
