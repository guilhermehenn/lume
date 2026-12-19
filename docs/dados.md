# Modelo de dados

Como o Lume guarda os dados: a pasta de dados, o arquivo do cofre, os formatos de valores, os
limites, o formato do backup e como o esquema evolui.

## Sumário

- [Pasta de dados](#pasta-de-dados)
- [O arquivo do cofre](#o-arquivo-do-cofre)
- [Tabelas](#tabelas)
- [Formatos](#formatos)
- [Limites](#limites)
- [Configurações do cofre](#configurações-do-cofre)
- [Formato do backup (JSON)](#formato-do-backup-json)
- [Backups automáticos](#backups-automáticos)
- [Migrações](#migrações)
- [Fechar de repente](#fechar-de-repente)
- [O que fica no navegador](#o-que-fica-no-navegador)
- [Banco interno legado (lume.db)](#banco-interno-legado-lumedb)

## Pasta de dados

| Sistema | Pasta padrão |
|---|---|
| Windows | `%LOCALAPPDATA%\Lume\` |
| macOS | `~/Library/Application Support/Lume/` |
| Linux | `~/.local/share/Lume/` (ou `$XDG_DATA_HOME/Lume/`) |

A pasta pode ser trocada com `LUME_DATA_DIR` no `.env` (veja [Operação](operacao.md#configuração-env)).
O app **recusa** pastas sincronizadas (OneDrive, iCloud Drive, Dropbox, Google Drive): a
sincronização pode corromper um SQLite aberto.

```text
Lume/
├── cofres/
│   ├── <id>.db              um arquivo por cofre
│   ├── <id>.db-wal, -shm    arquivos temporários do SQLite (modo WAL) enquanto o cofre está aberto
│   └── lixeira/             cofres excluídos pelo app (nada é apagado de verdade)
├── backups/
│   ├── cofres/<id>/         backups de cada cofre
│   └── *.db                 backups do banco interno legado
├── lume.db                  banco interno legado (v0.2)
├── cache/                   cotações e notícias
├── tmp/                     cópias de trabalho do pacote de backup (somem ao terminar)
├── logs/                    registros do servidor
├── instancia.lock           trava: um processo por vez nesta pasta (o app, o setup, um restore)
└── instancia.json           porta do app aberto (some ao fechar)
```

A trava é do sistema operacional e some sozinha quando o processo termina, mesmo se ele cair. Um
segundo clique no iniciar vê a trava e abre o navegador no app que já está rodando, e o setup, o
`restore` e o `redefinir-senha` param com o aviso de que o Lume está aberto
(`backend/app/core/instance.py`).

`<id>` é um UUID em hexadecimal, sem hífens (32 caracteres). O servidor confere esse formato
(`^[0-9a-f]{32}$`) antes de usar o id num caminho.

## O arquivo do cofre

Cada cofre é um banco **SQLite** autocontido, acessado com o módulo `sqlite3` da biblioteca
padrão do Python (`backend/app/vaults/store.py`).

| Propriedade | Valor |
|---|---|
| Diário | `journal_mode=WAL`: leituras não esperam gravações |
| Durabilidade | `synchronous=FULL`: uma gravação confirmada sobrevive a queda de energia |
| Integridade | `foreign_keys=ON` em toda conexão; chaves estrangeiras conferidas no `COMMIT` |
| Concorrência | `busy_timeout` de 10 s; gravações com `BEGIN IMMEDIATE` |
| Marca do arquivo | `PRAGMA application_id = 0x4C554D45` ("LUME") |
| Versão do esquema | `PRAGMA user_version` (atual: **5**) |
| Permissão | só o usuário dono do arquivo (macOS) |
| Criação | atômica: grava `<id>.creating`, manda o arquivo inteiro para o disco e só então renomeia para `<id>.db` (e grava a pasta, no macOS e no Linux) |

Um cofre é um documento: copiar, mover ou fazer backup é mexer num arquivo. Qualquer ferramenta
de SQLite consegue abri-lo (veja [Segurança](seguranca.md#limites-conhecidos)).

## Tabelas

### `meta`

Pares chave → valor sobre o próprio arquivo.

| Chave | Conteúdo |
|---|---|
| `vault_id` | id do cofre |
| `name` | nome do cofre |
| `created_at`, `last_opened_at` | datas em UTC (ISO 8601) |
| `revision` | número da última gravação (veja [API](api.md#lote-de-mudanças)) |

### `owner`

O dono do cofre (uma linha).

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | TEXT PK | |
| `first_name`, `last_name` | TEXT | |
| `email` | TEXT | e-mail de acesso |
| `photo` | TEXT | imagem JPEG, PNG ou WebP em `data:` URL, até 300 KB; o conteúdo tem de ser do tipo declarado |
| `password_hash` | TEXT | scrypt, com sal e parâmetros |
| `key_wrap` | TEXT | chave de dados embrulhada pela senha (AES-GCM) |
| `recovery_hash`, `recovery_wrap` | TEXT | hash do código de recuperação e a chave de dados embrulhada por ele |
| `recovery_created_at`, `recovery_confirmed_at` | TEXT | quando o código foi gerado e quando o dono confirmou que guardou |
| `created_at`, `updated_at`, `password_changed_at` | TEXT | UTC |

### `settings`

Chave → valor em JSON. Uma linha por configuração (veja [Configurações do cofre](#configurações-do-cofre)).

### `mail_settings`

E-mail de envio de relatórios (no máximo uma linha, `id = 1`): `provider`, `host`, `port`,
`security` (`starttls`, `ssl` ou `none`), `username`, `from_name` (até 60), `password_enc` (senha de
app criptografada com a chave de dados) e `updated_at`. Remover o e-mail apaga a linha e grava
`email_copies = false` em `settings`, na mesma transação.

### `banks`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `name` | TEXT | 1 a 60 caracteres, único sem diferenciar acentos e maiúsculas |
| `code` | TEXT | código COMPE, 3 dígitos (opcional) |
| `kind` | TEXT | `checking`, `digital`, `savings`, `broker`, `cash`, `other` |
| `color` | TEXT | cor de destaque |
| `initial_balance` | INTEGER | centavos; pode ser negativo |
| `is_primary` | INTEGER | 0/1; índice único parcial `ux_banks_one_primary` garante um só |
| `created_at`, `updated_at` | TEXT | |

### `categories`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `kind` | TEXT | `expense` ou `income` (`CHECK`) |
| `name_key` | TEXT | chave do catálogo (uma das 24 prontas), traduzida na tela |
| `name` | TEXT | nome dado pelo usuário (até 60); usado quando não há `name_key` |
| `icon`, `color` | TEXT | |
| `created_at`, `updated_at` | TEXT | |

### `transactions`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `kind` | TEXT | `expense` ou `income` |
| `amount` | INTEGER | centavos, maior que zero (`CHECK`) |
| `date` | TEXT | `AAAA-MM-DD`, de 1900 a 2199 |
| `bank_id` | TEXT FK → `banks` | |
| `category_id` | TEXT FK → `categories` | categoria do mesmo tipo do lançamento |
| `counterparty` | TEXT | quem pagou ou recebeu, até 120 caracteres |
| `payment_method` | TEXT | só em despesa: `pix`, `debit`, `credit`, `boleto`, `cash`, `transfer` |
| `note` | TEXT | até 500 caracteres |
| `purchase_id` | TEXT FK → `purchases` | só nas parcelas de uma compra no cartão (v1.2.0) |
| `installment` | INTEGER | só nas parcelas: o número da parcela (1 a 48); vem junto com `purchase_id` |
| `created_at`, `updated_at` | TEXT | |

Índices: `date`, `bank_id`, `category_id` e um único em (`purchase_id`, `installment`), para a
mesma parcela não aparecer duas vezes. Uma parcela é sempre uma despesa.

### `investments`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `operation` | TEXT | `contribution` (aplicação), `redemption` (resgate), `earning` (rendimento) |
| `type` | TEXT | `savings`, `cdb`, `lci_lca`, `cri_cra`, `debenture`, `treasury`, `stock`, `fii`, `fiagro`, `etf`, `bdr`, `fund`, `pension`, `crypto`, `gold`, `other` |
| `amount` | INTEGER | centavos, maior que zero |
| `date` | TEXT | `AAAA-MM-DD` |
| `bank_id` | TEXT FK → `banks` | banco ou corretora |
| `asset` | TEXT | nome ou código do ativo, até 80 caracteres |
| `quantity` | REAL | cotas; obrigatória nos tipos por cotas; de 0,00000001 até abaixo de 1 quatrilhão (`MIN_QUANTITY` e `MAX_QUANTITY`, os mesmos no navegador) |
| `unit_price`, `fees`, `tax_withheld` | INTEGER | centavos |
| `issuer`, `issuer_cnpj` | TEXT | emissor e CNPJ (numérico ou alfanumérico) |
| `indexer`, `rate`, `maturity` | TEXT | renda fixa: `cdi`, `ipca`, `prefixed`, `selic`, `other`; taxa; vencimento |
| `daily_liquidity`, `incentivized`, `fixed_income_etf` | INTEGER | 0/1 |
| `fund_class`, `plan`, `crypto_class`, `treasury_title`, `earning_kind` | TEXT | detalhes por tipo |
| `note` | TEXT | até 500 caracteres |
| `created_at`, `updated_at` | TEXT | |

Índices: `date`, `bank_id`.

### `reports`

Relatórios salvos: `id`, `name` (até 60, único), `filters` (JSON: período, `preset`, tipos,
bancos, categorias, texto), `group_by` (`category`, `bank`, `month`, `counterparty`) e
`created_at`. Os bancos e categorias do filtro existem: o servidor recusa gravar um relatório com
o que não existe e excluir um banco ou uma categoria que um relatório ainda filtra (fora de
restaurações, para backups antigos voltarem como eram).

### `reminders`

Lembretes de contas a pagar e a receber (v1.1.0). Não apontam para banco nem categoria: viram
lançamento só quando são pagos (o lançamento e o lembrete mudam na mesma gravação).

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT | UUID |
| `kind` | TEXT | `expense` (a pagar) ou `income` (a receber) |
| `title` | TEXT | 1 a 60 caracteres |
| `counterparty` | TEXT | opcional, até 120 caracteres |
| `amount` | INTEGER | centavos, maior que zero; vazio = valor a definir |
| `paid_amount` | INTEGER | só na conta única com valor: o que já foi pago por partes (até `amount`) |
| `repeat` | TEXT | `once`, `monthly` ou `installments` |
| `due_date` | TEXT | próximo vencimento (`AAAA-MM-DD`); obrigatório fora de `once` |
| `due_day` | INTEGER | dia combinado (1 a 31): o vencimento num mês curto cai no último dia |
| `installments` | INTEGER | só no parcelado: 2 a 420 |
| `paid` | INTEGER | só no parcelado: parcelas pagas (0 ao total) |
| `note` | TEXT | até 500 caracteres |
| `done_at` | TEXT | concluído (pago, recebido ou encerrado) |
| `created_at`, `updated_at` | TEXT | |

As regras de forma (vencimento no que se repete, parcelas só no parcelado, `paid_amount` só na
conta única) valem sempre, inclusive em backups; a do dia combinado bater com o vencimento vale nas
gravações novas.

### `transfers`

Transferências entre contas (v1.3.0): saque (banco → carteira), depósito (carteira → banco) ou entre
contas. Não são despesa nem receita: o saldo de cada banco conta a saída e a entrada.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `amount` | INTEGER | centavos, maior que zero (`CHECK`) |
| `date` | TEXT | `AAAA-MM-DD`, de 1900 a 2199 |
| `from_bank_id` | TEXT FK → `banks` | de onde sai |
| `to_bank_id` | TEXT FK → `banks` | para onde vai; diferente de `from_bank_id` (`CHECK`) |
| `note` | TEXT | até 500 caracteres |
| `created_at`, `updated_at` | TEXT | |

Índices: `date`, `from_bank_id`, `to_bank_id`. Excluir um banco com transferências é recusado; o
app faz a junção antes (veja [Funcionalidades](funcionalidades.md#bancos)). A Carteira é um banco
comum do tipo `cash` (dinheiro em espécie), sem código.

### `cards`

Cartões de crédito (v1.2.0).

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `name` | TEXT | 1 a 60 caracteres, único (sem diferenciar acentos e maiúsculas) |
| `bank_id` | TEXT FK → `banks` | banco que paga a fatura; as parcelas são lançadas nele |
| `closing_day`, `due_day` | INTEGER | dia do fechamento e do vencimento, de 1 a 31 |
| `credit_limit` | INTEGER | centavos; opcional |
| `color` | TEXT | `#RRGGBB` |
| `created_at`, `updated_at` | TEXT | |

### `purchases`

Compras no cartão, à vista ou parceladas (v1.2.0). As parcelas são lançamentos em `transactions`
com `purchase_id` e `installment`.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT PK | |
| `card_id` | TEXT FK → `cards` | |
| `counterparty` | TEXT | até 120 caracteres |
| `category_id` | TEXT FK → `categories` | categoria de despesa |
| `amount` | INTEGER | total em centavos, maior que zero; precisa dar pelo menos 1 centavo por parcela |
| `installments` | INTEGER | 1 a 48 |
| `first_installment` | INTEGER | a primeira parcela lançada (as anteriores foram pagas antes do Lume): 1 ao total |
| `purchase_date` | TEXT | `AAAA-MM-DD` |
| `invoice` | TEXT | `AAAA-MM`: a fatura (mês do vencimento) da parcela 1. O app não grava uma fatura que fechou antes de `purchase_date` (a anterior à da data só no dia do fechamento); o servidor não confere isso, para cofres e backups antigos com esse caso continuarem abrindo |
| `anticipated` | TEXT | `AAAA-MM`: fatura para onde as parcelas seguintes foram antecipadas; vazio se não houve |
| `note` | TEXT | até 500 caracteres |
| `created_at`, `updated_at` | TEXT | |

Índice: `card_id`. O servidor confere, em toda gravação e em backups, que as parcelas de cada
compra ficam entre `first_installment` e `installments`, sem repetir (índice único), todas
despesas, e que nenhuma parcela aponta para uma compra que não existe. Que não falte nenhuma
parcela, quem garante é o app: o servidor não confere. Excluir um cartão com compras, uma compra com
parcelas ou o banco de um cartão é recusado; o app faz isso antes (as parcelas viram despesas
comuns, ou vão para o banco escolhido).

## Formatos

| Dado | Formato | Por quê |
|---|---|---|
| Dinheiro | **centavos inteiros** (`INTEGER`) | sem erro de arredondamento; `float` nunca é usado para dinheiro |
| Data de lançamento | texto `AAAA-MM-DD` | o dia do lançamento não depende de fuso horário |
| Carimbos de tempo | ISO 8601 em UTC | |
| Ids | UUID | podem ser criados no navegador e facilitam mesclar dados |
| Booleanos | `0`/`1` no SQLite, `true`/`false` na API | |
| Nomes na API | `camelCase` (`bankId`); no SQLite, `snake_case` (`bank_id`) | conversão automática |

## Limites

Os mesmos tetos valem ao gravar, ao criar um cofre com dados e ao restaurar um backup, para que
todo cofre possa ser exportado e restaurado (`MAX_ITEMS` em `backend/app/vaults/models.py` e em
`frontend/src/data/backup.ts`). As folhas conferem o teto antes de gravar (`LIMITS` em
`frontend/src/data/model.ts`, com um teste no back-end que compara os números; as parcelas de uma
compra no cartão contam como lançamentos): no teto, avisam e não gravam, em vez de mostrar "salvo" e
perder o registro quando o servidor recusa.

| Coleção | Máximo por cofre |
|---|---|
| Bancos | 500 |
| Categorias | 500 |
| Lançamentos | 200.000 |
| Operações de investimento | 100.000 |
| Relatórios salvos | 200 |
| Lembretes | 2.000 |
| Cartões | 50 |
| Compras no cartão | 20.000 (cada uma com até 48 parcelas) |
| Transferências | 100.000 |

| Outro limite | Valor |
|---|---|
| Valor de um lançamento | 99.999.999.999,99 (`MAX_CENTS`) |
| Datas | anos de 1900 a 2199 |
| Arquivo de backup (`.json`) | 256 MB (um cofre cheio tem cerca de 120 MB) |
| Corpo de uma requisição | 256 MB |
| Foto do dono | 300 KB |

## Configurações do cofre

Guardadas na tabela `settings`, uma linha por chave, com o valor em JSON. Na leitura, cada valor
é conferido sozinho: um valor estragado volta ao padrão sem levar os outros; chaves desconhecidas
ficam no arquivo e não aparecem.

| Chave no arquivo | Na API e no backup | Valores | Padrão |
|---|---|---|---|
| `language` | `language` | `pt`, `en`, `es` | `pt` |
| `currency` | `currency` | `BRL`, `USD`, `EUR` (só a exibição) | `BRL` |
| `theme` | `theme` | `dark`, `light`, `system` | `dark` |
| `hide_values` | `hideValues` | booleano | `false` |
| `onboarding_done` | `onboardingDone` | booleano | `false` |
| `email_copies` | `emailCopies` | booleano: manda por e-mail cada arquivo exportado | `false` |

## Formato do backup (JSON)

Gerado em **Configurações → Fazer backup** ou **Exportar → Cópia de segurança**
(`lume-backup-AAAA-MM-DD.json`), e lido por **Restaurar backup**.

```json
{
  "app": "lume",
  "format": 1,
  "exportedAt": "2026-11-21T18:30:00.000Z",
  "data": {
    "version": 1,
    "banks": [],
    "categories": [],
    "transactions": [],
    "investments": [],
    "reports": [],
    "reminders": [],
    "cards": [],
    "purchases": [],
    "transfers": []
  },
  "settings": {
    "language": "pt",
    "currency": "BRL",
    "theme": "dark",
    "hideValues": false,
    "onboardingDone": true,
    "emailCopies": false
  }
}
```

- Os registros seguem as colunas das [tabelas](#tabelas), em `camelCase`.
- `format` só muda se o arquivo deixar de ser compatível. A leitura exige `"app": "lume"`.
- Backups de antes da v1.1.0 não têm `reminders`, os de antes da v1.2.0 não têm `cards` nem
  `purchases`, e os de antes da v1.3.0 não têm `transfers`: restauram com essas listas vazias.
- O arquivo é conferido inteiro (tipos, limites, referências entre bancos, categorias e
  lançamentos) antes de qualquer gravação. Antes de trocar os dados, o servidor faz uma cópia
  verificada do cofre.
- O backup **não** contém o dono, a senha, o código de recuperação nem o e-mail de envio: ele
  pode ser restaurado em qualquer cofre. Uma configuração inválida no arquivo é ignorada sozinha
  (as outras valem); os dados, não: um arquivo com dados inválidos é recusado inteiro.

## Backups automáticos

Feitos pela API de backup do SQLite, conferidos com `PRAGMA integrity_check` e só então
renomeados para o nome final.

| Quando | Motivo no nome do arquivo |
|---|---|
| Ao abrir o app, uma vez por dia, para cada cofre | `auto` |
| Pelo terminal (`backup`) | `manual` |
| Antes de migrar o esquema | `pre-migration` |
| Antes de criar uma senha nova com o código de recuperação | `before-recovery` |
| Antes de redefinir a senha pelo terminal ou de apagar tudo pelo app | `before-reset` |
| Antes de restaurar um backup ou carregar o exemplo pelo app | `before-restore`, `before-sample` |
| Antes de restaurar um backup pelo terminal | `pre-restore` |
| Antes de excluir o cofre | `before-delete` |

**Retenção:** os 3 mais recentes, mais o último de cada um dos 7 últimos dias e o último de cada
uma das 4 últimas semanas (`LUME_BACKUP_KEEP_DAILY`, `LUME_BACKUP_KEEP_WEEKLY`). Uma cópia extra
pode ir para outra pasta (`LUME_BACKUP_EXTRA_DIR`). Cópias no mesmo segundo levam um número no fim
do motivo (`-2`, `-3`…), em sequência entre todos os motivos; a ordem (a mais recente, a
retenção) segue a hora e esse número, nunca a ordem alfabética do nome.

## Migrações

O esquema evolui por migrações numeradas no dicionário `_MIGRATIONS` de
`backend/app/vaults/store.py`, aplicadas em ordem até `SCHEMA_VERSION`:

| Versão | Lume | Mudança |
|---|---|---|
| 1 | 0.3.0 | Esquema inicial |
| 2 | 0.3.1 | Colunas do código de recuperação, índice do banco principal único, `application_id` |
| 3 | 1.1.0 | Tabela `reminders` (lembretes de contas a pagar e a receber) |
| 4 | 1.2.0 | Tabelas `cards` e `purchases`; colunas `purchase_id` e `installment` em `transactions` |
| 5 | 1.3.0 | Tabela `transfers` (saques, depósitos e transferências entre contas) |

Regras:

- a senha do dono é conferida **antes** de migrar;
- o app faz um backup antes de migrar;
- cada migração roda numa transação; se falhar, o arquivo fica como estava;
- um cofre com `user_version` maior que o do app é recusado (`too-new`), sem alterações.

Como escrever uma migração: [Desenvolvimento](desenvolvimento.md#mudar-o-formato-do-cofre).

## Fechar de repente

Fechar a janela do terminal, matar o processo, desligar o computador pelo botão ou a energia
cair, em qualquer momento, não quebra nada. Na volta, o Lume abre normalmente e os dados estão
como na última gravação confirmada. Cada caso tem um teste que mata um processo de verdade no
ponto exato (`backend/tests/test_crash.py`).

| No meio de… | O que garante | O que sobra, e quem limpa |
|---|---|---|
| Uma gravação num cofre | cada gravação é uma transação do SQLite (`BEGIN IMMEDIATE`) em modo WAL com `synchronous=FULL`: ou entra inteira, ou nada entra. Uma gravação confirmada já está no disco | nada; o SQLite descarta a parte não confirmada ao abrir |
| Uma migração de cofre | cada versão (os comandos e o `user_version`) é uma transação só | nada; na abertura seguinte a migração roda de novo, com backup antes |
| Uma migração do `lume.db` | a atualização inteira é uma transação, inclusive `CREATE`/`ALTER` (o `app/data/db.py` abre a transação de verdade no SQLite) | nada; a abertura seguinte migra de novo |
| A criação de um cofre | o arquivo é montado como `<id>.creating` e só vira `<id>.db` completo | o `.creating`, apagado ao abrir o Lume |
| Um backup ou a cópia extra | gravados como `.partial`, conferidos, mandados para o disco e só então renomeados | o `.partial`, apagado ao abrir o Lume (depois de uma hora) |
| O pacote de backup | o `.zip.partial` só ganha o nome final depois de conferido; as cópias de trabalho ficam em `tmp/`, dentro da pasta de dados | o `.zip.partial` e a pasta de `tmp/`, apagados no pacote seguinte e ao abrir o Lume (depois de uma hora) |
| A restauração de um backup | a cópia sobre o arquivo atual é uma transação do SQLite; antes, o estado atual vira um backup `pre-restore` | nada |
| A gravação do cache, do `.env` ou de `instancia.json` | arquivo temporário completo e troca de nome (para arquivos novos, `backend/app/core/files.py`) | o `.tmp`, apagado ao abrir o Lume (depois de uma hora) |
| A trava `instancia.lock` | é do sistema operacional e some com o processo | o próximo iniciar assume a pasta |

Sobras com menos de uma hora ficam: podem ser de outro processo trabalhando agora (o script de
backup com o app aberto). Elas nunca são lidas como dados; só ocupam espaço até a limpeza.

No macOS e no Linux, fechar a janela do terminal (o sinal `SIGHUP`) ou um `kill` (`SIGTERM`)
encerra o servidor como o Ctrl+C: o que está em andamento termina (até 10 s) antes de sair, e a
trava e o `instancia.json` são liberados. No Windows, o sistema encerra o
processo logo depois de a janela fechar; ali vale a garantia das transações.

**No navegador**, cada mudança vai para o servidor na hora. Se o Lume fechar com uma aba aberta,
a aba guarda o que ainda não foi gravado, avisa que o Lume não responde e tenta de novo, cada vez
mais devagar. Quando o Lume volta, a aba pede para entrar de novo no cofre (as sessões ficam só na
memória do servidor) e, ao entrar, grava o que faltava. Fechar a aba com algo pendente pede
confirmação. O que se perde é só o que foi digitado depois de o Lume fechar, se o navegador também
fechar sem dar tempo de avisar (o computador desligado, por exemplo).

## O que fica no navegador

O navegador (`localStorage`) guarda só o que é útil antes de entrar num cofre:

| Chave | Conteúdo |
|---|---|
| `lume.prefs.v1` | idioma e tema da tela de entrada (também a que aparece quando a sessão vence) |
| `lume.lastEmail.<id>` | último e-mail usado em cada cofre; sai ao excluir o cofre por esta aba |
| `lume.data.v1`, `lume.settings.v1` | dados da v0.2, nunca apagados; usados só para importar ao criar um cofre |
| `lume.data.v1.importedTo` | para qual cofre os dados da v0.2 já foram trazidos |
| `lume.data.corrupt.<…>` | cópias que a v0.2 guardava quando não conseguia ler os dados; lidas na importação |

As abas abertas se avisam pelos canais `lume.vault` e `lume.session` (`BroadcastChannel`), que não
guardam nada.

O navegador guarda isso **por endereço**. Desde a versão 1.4.0 o Lume abre em
`http://lume.localhost:8765` (ou `http://localhost:8765`, no Safari), então, na primeira vez, a tela
de entrada começa com o idioma e o tema padrão e sem o último e-mail. Os dados da v0.2 continuam
no endereço em que foram gravados: quem ainda não os trouxe para um cofre deve abrir
`http://127.0.0.1:8765` (que continua abrindo o Lume) e criar o cofre por lá.

## Banco interno legado (`lume.db`)

O `lume.db` (SQLModel + Alembic, em `backend/app/data/`) vem da v0.2 e continua sendo criado,
migrado e copiado como antes, com as mesmas garantias dos cofres: WAL, `synchronous=FULL` e
migrações numa transação só (veja [Fechar de repente](#fechar-de-repente)). **Os dados do app não ficam nele**: ficam nos cofres. Ele guarda
modelos de compras parceladas e transferências que ainda não chegaram aos cofres e será revisto
quando essas funções entrarem no [roteiro](../README.md#roteiro).
