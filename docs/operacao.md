# Operação

Guia para instalar, abrir, atualizar, configurar, fazer backup, restaurar, desinstalar e
resolver problemas.

## Sumário

- [Requisitos](#requisitos)
- [Instalar](#instalar)
- [Abrir o app](#abrir-o-app)
- [Primeiro uso](#primeiro-uso)
- [Atualizar](#atualizar)
- [Configuração (.env)](#configuração-env)
- [Onde ficam os dados](#onde-ficam-os-dados)
- [Backups e restauração](#backups-e-restauração)
- [Linha de comando](#linha-de-comando)
- [E-mail para envio de relatórios](#e-mail-para-envio-de-relatórios)
- [Cotações e notícias](#cotações-e-notícias)
- [Registros (logs)](#registros-logs)
- [Desinstalar](#desinstalar)
- [Problemas comuns](#problemas-comuns)

## Requisitos

| Item | Mínimo |
|---|---|
| Sistema | Windows 10 (1809+) ou 11; macOS 12 (Monterey) ou mais novo; Linux de 64 bits com glibc 2.28+ |
| Espaço | cerca de 2 GB livres (ferramentas, dependências e dados) |
| Internet | na instalação; depois, só para cotações, notícias e envio de e-mail |
| Navegador | Edge, Chrome, Firefox ou Safari atualizados |

O script de configuração instala o que faltar: Git, [uv](https://docs.astral.sh/uv/) (que traz
o Python 3.13) e Node.js LTS. Ele usa só fontes oficiais (winget, Homebrew, gerenciador de pacotes
da distribuição, astral.sh, nodejs.org) e não muda configurações de segurança do sistema. O mapa
completo, com o que é verificado e o que muda no computador, está em [Requisitos](requisitos.md).

## Instalar

Baixe o ZIP da [última versão](https://github.com/guilhermehenn/lume/releases/latest) ou clone o
repositório:

```bash
git clone https://github.com/guilhermehenn/lume.git
```

O script de configuração instala as dependências, monta a interface, prepara a pasta de dados,
faz o primeiro backup, roda os testes e verifica tudo. Pode rodar de novo quando quiser: o que já
existe é mantido. Cada execução grava um log em `scripts/logs/`. Com o Lume aberto, o script para
e pede para fechá-lo antes: ele atualiza a pasta de dados e as bibliotecas que o app usa.

O ZIP da página de versões traz a interface pronta (`frontend/dist`), sem o código dela
(`frontend/src`) e sem os testes automáticos (`backend/tests`): com ele, a configuração usa a
interface que veio pronta e pula os testes (o plano mostra "não vêm neste pacote"). Compilar e testar
é para quem clonou o repositório.

Ao começar, o script pergunta o modo e mostra **o que vai acontecer** (o que já está pronto, o que
vai instalar ou atualizar) antes de mudar qualquer coisa. As perguntas vêm todas no começo; depois,
pode deixar rodando. No fim, um resumo mostra a versão de cada componente e o que fazer a seguir.

| Modo | O que faz |
|---|---|
| **Completa** (padrão) | instala o que faltar, prepara o projeto, roda os testes e verifica |
| **Rápida** | o mesmo, sem os testes automáticos |
| **Só o projeto** | não instala programas; prepara o projeto com o que já existe (precisa do uv) |
| **Diagnóstico** | só confere: o que está instalado, o que falta e a verificação do app, sem mudar nada |

As opções são as mesmas nos três sistemas (no Windows, no formato do PowerShell):

| macOS e Linux | Windows | Efeito |
|---|---|---|
| `--modo M` | `-Modo M` | `completa`, `rapida`, `projeto` ou `diagnostico`, sem o menu |
| `--rapida`, `--diagnostico` | `-Rapida`, `-Diagnostico` | atalhos para os modos |
| `--sim` | `-Sim` | responde "sim" a tudo e não mostra o menu (para automação) |
| `--atalho`, `--sem-atalho` | `-Atalho`, `-SemAtalho` | cria (ou não) o atalho do Lume sem perguntar |
| `--com-vscode` | `-InstalarVSCode` | também instala o VS Code |
| `--pular-testes` | `-PularTestes` | não roda os testes |
| `--sem-ferramentas` | `-SemFerramentas` | não instala programas |
| `--detalhes` | `-Detalhes` | mostra a saída completa dos comandos (sempre vai para o log) |
| `--sem-cor` | `-SemCor` | sem cores (também com a variável `NO_COLOR`) |
| `--ajuda` | `-Ajuda` | mostra a ajuda |

### Windows 10/11

1. Se baixou o ZIP: antes de extrair, clique com o botão direito nele → **Propriedades** →
   marque **Desbloquear** → OK. Isso evita alertas do Windows nos scripts.
2. Extraia (ou clone) numa pasta curta e **fora do OneDrive**, por exemplo `C:\Projetos\lume`.
3. Clique duas vezes em **`configurar-windows.bat`**.
   - Pode aparecer o pedido de permissão de administrador (UAC) para instalar Git e Node.js.
   - Se aparecer "O Windows protegeu o computador", clique em **Mais informações → Executar
     assim mesmo**.

Com opções (no Prompt de Comando, na pasta do projeto):

```bat
configurar-windows.bat -Modo rapida
configurar-windows.bat -Diagnostico
```

No Windows Terminal, a configuração usa os símbolos completos; no console clássico, uma versão
simplificada que as fontes dele mostram.

### macOS

1. Extraia (ou clone) numa pasta **fora do iCloud Drive**, por exemplo `~/Projetos/lume`.
2. **Na primeira vez**, rode pelo Terminal:

   ```bash
   cd ~/Projetos/lume
   bash configurar-macos.command
   ```

   O macOS bloqueia o clique duplo em scripts baixados da internet; o setup tira esse bloqueio
   dos scripts do projeto e, depois disso, o clique duplo funciona.
3. Se o Homebrew não estiver instalado, o script pergunta antes de instalar (pede a senha do Mac).
   Sem ele, o uv vem do instalador oficial e o app usa a interface pronta do ZIP.

Com opções:

```bash
bash configurar-macos.command --rapida
bash configurar-macos.command --diagnostico
```

### Linux

1. Extraia (ou clone) numa pasta sua, por exemplo `~/Projetos/lume`. No WSL, use uma pasta do
   Linux, não `/mnt/c/...`.
2. No terminal, na pasta do projeto:

   ```bash
   bash configurar-linux.sh
   ```

   Rode com o seu usuário, **sem `sudo`**: se faltar algum programa do sistema (git, curl, tar,
   xz), o script diz quais são e pede a senha do `sudo` só para instalá-los, pelo gerenciador da
   distribuição (apt, dnf, yum, pacman, zypper ou apk).
3. O uv e o Node.js LTS são instalados na sua pasta (`~/.local/bin` e `~/.local/opt/node`), sem
   `sudo`. O Node.js vem do nodejs.org e é conferido pela lista oficial de SHA-256.
4. Se você usa um ambiente gráfico, o script oferece criar o atalho **Lume** no menu de
   aplicativos.

Com opções:

```bash
bash configurar-linux.sh --rapida
bash configurar-linux.sh --diagnostico
```

Alguns programas de ZIP tiram a permissão de execução dos scripts; a configuração devolve, e
depois dela `./iniciar-linux.sh` (e `./configurar-linux.sh`) funcionam direto.

> Se a montagem da interface falhar, o setup avisa e usa a versão já montada que vem no ZIP de
> cada versão (`frontend/dist`), então o app abre mesmo assim.

## Abrir o app

| Sistema | Como abrir |
|---|---|
| Windows | clique duas vezes em **`iniciar-windows.bat`** |
| macOS | clique duas vezes em **`iniciar-macos.command`** |
| Linux | no terminal, na pasta do projeto: **`./iniciar-linux.sh`** |

Ou use o atalho **Lume** que a configuração oferece criar (Área de Trabalho no Windows, Mesa no
macOS, menu de aplicativos no Linux).

A janela confere o ambiente (uv, configuração, interface e bibliotecas), faz o backup do dia e
mostra a caixa **Lume aberto** com o endereço, a pasta de dados e como encerrar. O navegador abre
em **http://lume.localhost:8765** (no macOS com o Safari como navegador padrão, em
**http://localhost:8765**). Embaixo, em **Registros**, aparece o que acontece enquanto você usa
(um cofre aberto, um backup feito ou uma cotação que não veio, por exemplo). Se algo impedir a abertura, uma caixa vermelha
diz o porquê e o que fazer.

Para encerrar, feche a janela do terminal (ou `Ctrl+C`). Não precisa esperar nada nem fechar o
navegador antes: fechar de repente (até o computador desligar) não quebra os dados, e o que
estava pela metade é desfeito ou apagado na abertura seguinte (detalhes em
[Modelo de dados](dados.md#fechar-de-repente)). Se o app já estiver aberto, o atalho só abre o navegador nele, mesmo que esteja em
outra porta. Se a porta estiver ocupada por outro programa, o Lume usa a próxima livre e mostra o
endereço. Um só Lume usa a pasta de dados por vez: dois cliques seguidos não abrem dois servidores.

| macOS e Linux | Windows | Efeito |
|---|---|---|
| `--sem-navegador` | `-SemNavegador` | não abre o navegador (o endereço aparece na janela) |
| `--porta N` | `-Porta N` | tenta abrir nesta porta (padrão: 8765, ou a próxima livre) |
| `--dev` | `-Dev` | recarrega o servidor ao salvar o código (para quem desenvolve) |
| `--detalhes` | `-Detalhes` | mostra a saída completa das conferências |
| `--sem-cor` | `-SemCor` | sem cores (também com a variável `NO_COLOR`) |
| `--ajuda` | `-Ajuda` | mostra a ajuda |

Por exemplo: `./iniciar-linux.sh --sem-navegador` ou `iniciar-windows.bat -Porta 8770`. As opções
antigas (`--dev`, `--no-browser`, `--port N`) continuam valendo. O que está por trás de cada
conferência está em [Requisitos](requisitos.md#para-abrir-o-app).

## Primeiro uso

1. O Lume pede para criar o primeiro **cofre**: nome do cofre, seu nome, e-mail e uma senha.
2. Escolha como começar: **Trazer os dados deste navegador** (aparece se você usou a v0.2 neste
   navegador), **Começar do zero** ou **Dados de exemplo**.
3. Guarde o **código de recuperação** que aparece ao criar (copie, baixe o `.txt` ou anote) **fora
   do computador**. Com ele você cria uma senha nova em **Esqueci a senha**, sem perder nada.

Nas próximas vezes, aparece a lista de cofres: clique no seu e entre com e-mail e senha. Por
segurança, o Lume pede a senha de novo depois de 2 horas sem uso (nada se perde).

## Atualizar

Feche o Lume, troque os arquivos do projeto (`git pull` ou o ZIP novo por cima) e rode o script de
configuração de novo. Seus dados ficam na pasta de dados, não na do projeto. Se uma versão nova
mudar o formato do cofre, o Lume faz um backup (`pre-migration`) e atualiza o cofre na primeira
entrada.

### Voltar para uma versão anterior

Um cofre aberto por uma versão mais nova pode ter sido atualizado e não abrir na antiga (o Lume
avisa "versão mais nova"). Para voltar: instale a versão antiga e restaure um backup do cofre
feito antes da atualização (`pre-migration`), como em [Restaurar](#restaurar-pelo-terminal).

## Outros apps locais no mesmo navegador

O navegador separa o que guarda pelo endereço: o ícone da aba, os dados de cada site, os service
workers, as senhas salvas e os cookies (estes valem para o nome inteiro, em qualquer porta). Dois
apps locais em `127.0.0.1` (o Lume e outro app que você usa no mesmo computador) dividiam isso: um
aparecia com o ícone do outro, a página do outro abria no lugar do Lume quando os dois usavam a
mesma porta em dias diferentes, o navegador oferecia a senha errada.

Desde a versão 1.4.0, o Lume tem um endereço só dele, **http://lume.localhost:8765**. Chrome, Edge,
Brave, Opera, Vivaldi, Arc e Firefox levam qualquer `*.localhost` para o próprio computador sem
perguntar a ninguém, então esse endereço é o Lume em qualquer porta. O Safari é a exceção (ele não
abre endereços `.localhost`): no macOS com o Safari como navegador padrão, o Lume abre em
**http://localhost:8765**, que ainda é um endereço diferente de `127.0.0.1`.

Além disso:

- os favoritos antigos em `http://127.0.0.1:8765` continuam abrindo o Lume;
- se outro app deixou um service worker no endereço antigo, o Lume o desliga no primeiro acesso, e
  a página recarrega já com o Lume;
- uma página de outro app guardada pelo navegador no mesmo endereço não é confirmada pelo Lume
  como se fosse dele, e o ícone da aba tem um endereço que só o Lume usa (`/favicon.svg?lume`);
- outro programa escutando a mesma porta no endereço IPv6 do computador (`::1`) faz o Lume usar a
  próxima porta livre, porque o navegador tentaria esse endereço primeiro;
- as variáveis de ambiente do Lume começam com `LUME_` (veja [Configuração](#configuração-env)).

Na primeira vez no endereço novo, a tela de entrada aparece com o idioma e o tema padrão e sem o
último e-mail preenchido: esses detalhes ficam guardados por endereço. Depois de entrar no cofre,
o idioma e o tema voltam.

## Configuração (.env)

O setup copia `.env.example` para `.env` na pasta do projeto. Depois de mudar algo, feche e abra o
Lume de novo.

Os nomes começam com `LUME_`. Num `.env` de antes da versão 1.4.0, os nomes com `APP_` continuam
valendo. Uma variável de ambiente do sistema com o mesmo nome vence o `.env`, mas só com `LUME_`:
`APP_PORT` ou `APP_DATA_DIR` no ambiente podem ser de outro programa, e o Lume não usa a porta nem
a pasta de dados de outro programa por causa disso.

| Chave | Padrão | O que faz |
|---|---|---|
| `LUME_NAME` | `Lume` | Identificador do app e nome da pasta de dados. Só letras sem acento, números, espaço, ponto, hífen ou sublinhado. **Mudar este nome faz o app usar uma pasta de dados nova (vazia).** |
| `LUME_DISPLAY_NAME` | `Lume` | Nome mostrado na tela |
| `LUME_PORT` | `8765` | Porta local. O servidor escuta só no próprio computador (127.0.0.1 e ::1) |
| `LUME_BROWSER_HOST` | `auto` | Endereço que o navegador abre: `auto` (`lume.localhost`; no macOS com o Safari como navegador padrão, `localhost`), `lume.localhost`, `localhost` ou `127.0.0.1`. Veja [Outros apps locais](#outros-apps-locais-no-mesmo-navegador) |
| `LUME_DATA_DIR` | vazio | Pasta de dados. Vazio = padrão do sistema. Pastas sincronizadas são recusadas |
| `LUME_BACKUP_EXTRA_DIR` | vazio | Pasta extra que recebe uma cópia de cada backup (nuvem, pendrive). Vazio = desligado |
| `LUME_BACKUP_KEEP_DAILY` | `7` | Quantos dias guardam o último backup do dia |
| `LUME_BACKUP_KEEP_WEEKLY` | `4` | Quantas semanas guardam o último backup da semana |
| `LUME_OPEN_BROWSER` | `true` | Abrir o navegador ao iniciar |
| `LUME_LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING` ou `ERROR` |

Exemplos de `LUME_BACKUP_EXTRA_DIR`:

```ini
# Windows (OneDrive)
LUME_BACKUP_EXTRA_DIR=C:\Users\voce\OneDrive\Backups-Lume
# macOS (iCloud Drive)
LUME_BACKUP_EXTRA_DIR=~/Library/Mobile Documents/com~apple~CloudDocs/Backups-Lume
```

## Onde ficam os dados

| Sistema | Pasta de dados |
|---|---|
| Windows | `%LOCALAPPDATA%\Lume\` |
| macOS | `~/Library/Application Support/Lume/` |
| Linux | `~/.local/share/Lume/` (ou `$XDG_DATA_HOME/Lume/`) |

| Caminho | O que é |
|---|---|
| `cofres/<id>.db` | um arquivo por cofre |
| `cofres/lixeira/` | cofres excluídos pelo app |
| `backups/cofres/<id>/` | backups de cada cofre |
| `lume.db`, `backups/` | banco interno legado (v0.2) e os backups dele |
| `cache/`, `logs/` | cotações e notícias em cache; registros |

O formato de cada arquivo está em [Modelo de dados](dados.md).

## Backups e restauração

### Automáticos

- **Quando:** ao abrir o app, uma vez por dia, de cada cofre; e antes de migrar o formato, de
  redefinir a senha, de excluir um cofre, de restaurar um backup, de carregar o exemplo ou de
  apagar tudo (sem a cópia, nada é trocado).
- **Retenção:** os 3 mais recentes, mais o último de cada um dos 7 dias e o último de cada uma
  das 4 semanas.
- **Verificação:** cada backup é conferido (`integrity_check`) antes de valer.
- **Fora do computador:** defina `LUME_BACKUP_EXTRA_DIR`.
- **Configurações** mostra a data da última cópia do cofre aberto e quantas há.

### Pelo script de backup

Para uma cópia agora, para levar os dados para fora do computador ou para conferir os backups. Pode
rodar com o Lume aberto.

| Sistema | Como rodar |
|---|---|
| Windows | clique duas vezes em **`backup-windows.bat`** |
| macOS | clique duas vezes em **`backup-macos.command`** (na primeira vez, pelo Terminal: `bash backup-macos.command`) |
| Linux | no terminal, na pasta do projeto: **`bash backup-linux.sh`** |

O script pergunta o que você quer fazer:

| Modo | O que faz |
|---|---|
| **Backup agora** (padrão) | uma cópia verificada de cada cofre e do banco interno, na pasta de backups do Lume (e na cópia extra, se houver) |
| **Pacote** | o mesmo, mais um `Lume-backup_<data>_<hora>.zip` verificado na pasta que você escolher: um pendrive, um HD externo ou uma pasta da nuvem. Dentro dele, o `LEIA-ME.txt` explica como restaurar |
| **Verificar** | confere os backups que já existem: a integridade do mais recente de cada cofre, a idade dele (avisa com mais de 7 dias) e a cópia extra. Não muda nada |

| macOS e Linux | Windows | Efeito |
|---|---|---|
| `--modo M` | `-Modo M` | `agora`, `pacote` ou `verificar`, sem o menu |
| `--pacote`, `--verificar` | `-Pacote`, `-Verificar` | atalhos para os modos |
| `--destino PASTA` | `-Destino PASTA` | onde salvar o pacote (implica o modo pacote) |
| `--sim` | `-Sim` | sem menu e sem perguntas (para agendar) |
| `--detalhes` | `-Detalhes` | mostra a saída completa dos comandos |
| `--sem-cor` | `-SemCor` | sem cores |
| `--ajuda` | `-Ajuda` | mostra a ajuda |

**Agendar** um pacote para um HD externo ou uma pasta da nuvem, por exemplo toda sexta às 20h:

- **Windows (Agendador de Tarefas):** crie uma tarefa que rode `C:\Projetos\lume\backup-windows.bat`
  com os argumentos `-Sim -Destino "D:\Backups Lume"`. Com `-Sim`, a janela não espera uma tecla.
- **macOS e Linux (cron):** `crontab -e` e a linha
  `0 20 * * 5 bash "$HOME/Projetos/lume/backup-linux.sh" --sim --destino "/media/HD/Backups Lume"`
  (no macOS, `backup-macos.command`).

**Restaurar um pacote** num computador onde o cofre ainda não existe: instale e configure o Lume,
feche o app, copie os arquivos da pasta `cofres` do pacote para a pasta `cofres` da pasta de dados
e abra o Lume. Onde o cofre já existe, use o [restore pelo terminal](#restaurar-pelo-terminal) com o
caminho do arquivo do pacote. O `LEIA-ME.txt` do pacote traz os dois caminhos.

### Manual, pelo app

**Configurações → Fazer backup** (ou **Exportar → Cópia de segurança**) baixa
`lume-backup-AAAA-MM-DD.json`, com todos os dados e configurações do cofre. Para restaurar:
**Configurações → Restaurar backup**, em qualquer cofre. Aceita arquivos de até 256 MB (um cofre
cheio, com 200 mil lançamentos e 100 mil operações, tem cerca de 120 MB). A restauração pode ser
desfeita pelo aviso na tela, e o Lume guarda uma cópia do cofre antes.

### Restaurar pelo terminal

Use quando o cofre não abre ou para voltar a um backup automático (`.db`). **Feche o Lume antes.**
Na pasta `backend/`:

```bash
uv run python -m app.cli backups --cofre "Pessoal"                # lista os backups do cofre
uv run python -m app.cli restore --latest --cofre "Pessoal"       # volta para o mais recente
uv run python -m app.cli restore <arquivo.db> --cofre "Pessoal"   # volta para um backup escolhido
```

- O cofre pode ser indicado pelo nome ou pelo começo do id.
- Antes de restaurar, o estado atual é salvo como backup `pre-restore`. Se o arquivo atual está
  danificado (a lista de cofres mostra "Cofre ilegível" e o começo do id para o `--cofre`), ele é
  guardado como está, na pasta de backups do cofre, com a extensão `.danificado` (fora da lista de
  backups), e o backup é restaurado num arquivo novo.
- O comando pede que você digite `SIM` para confirmar (`--yes` pula a pergunta).
- **Sem `--cofre`**, `restore` e `backups` agem sobre o banco interno legado (`lume.db`), não
  sobre os cofres.

## Linha de comando

Todos os comandos rodam na pasta `backend/`, com `uv run python -m app.cli <comando>`.

| Comando | O que faz |
|---|---|
| `doctor` | Verifica se está tudo saudável: versões do Python e do SQLite, pasta de dados gravável, banco interno, backups e porta |
| `info` | Mostra caminhos e configurações em uso |
| `setup` | Prepara pastas, `.env`, banco interno e primeiro backup (o script de configuração já roda) |
| `aberto` | Diz se o Lume está aberto e em que endereço (código de saída 3 se estiver) |
| `cofres` | Lista os cofres com id, nome, dono, número de lançamentos e estado |
| `backup [--cofre X \| --todos]` | Cria um backup agora (de um cofre, do banco interno ou de tudo) |
| `pacote --destino PASTA` | Cria um `.zip` verificado com todos os cofres, para guardar fora do computador |
| `verificar-backups [--dias N]` | Confere os backups que existem (avisa se o mais recente tiver mais de N dias; padrão 7) |
| `backups [--cofre X]` | Lista os backups |
| `restore (<arquivo> \| --latest) [--cofre X] [--yes]` | Restaura um backup (app fechado) |
| `redefinir-senha --cofre X` | Cria uma senha nova sem a antiga (app fechado) |

**Esqueci a senha e não tenho o código de recuperação:** feche o Lume e rode o comando que a tela
**Esqueci a senha → Não tenho o código** mostra, já com o id do cofre
(`uv run python -m app.cli redefinir-senha --cofre <id>`; o nome também vale, entre aspas, e
`uv run python -m app.cli cofres` lista os ids). O comando faz backup, pede a senha nova
duas vezes (uma senha que não vale é recusada logo na primeira) e gera uma chave nova para o cofre;
o código de recuperação antigo deixa de valer. Depois, entre no Lume, gere um código de
recuperação novo em **Minha conta** e digite de novo a senha de app do e-mail de envio, se usar.
(Existe a opção `--senha`, que evita a pergunta, mas deixa a senha no histórico do terminal.)

## E-mail para envio de relatórios

Em **Minha conta → E-mail para envio de relatórios**, o Lume usa a **sua conta de e-mail** (SMTP)
para mandar os arquivos para o e-mail do cofre. Nada passa por servidores do Lume.

| Serviço | O que fazer |
|---|---|
| Gmail | Ative a verificação em duas etapas e crie uma **senha de app** em myaccount.google.com/apppasswords. Use essa senha, não a normal |
| Outlook.com / Hotmail | Ative a verificação em duas etapas e crie uma senha de app em account.microsoft.com/security. A Microsoft vem desligando o SMTP em contas pessoais; se o teste falhar, use outro serviço |
| Microsoft 365 (trabalho) | A empresa pode bloquear o SMTP. Se o teste falhar, fale com a TI |
| Yahoo, iCloud | Gere uma senha de app nas configurações de segurança da conta |
| Outro | Informe o servidor (só o nome, como `smtp.exemplo.com`), a porta e a segurança (STARTTLS ou SSL/TLS). O usuário pode não ser um e-mail (ex.: `apikey`); nesse caso, os arquivos saem com o e-mail do cofre como remetente |

Salve e use **Enviar teste** para conferir (o teste usa o que está salvo). Depois, ligue **Cópia por
e-mail**, logo abaixo, se quiser receber automaticamente cada arquivo que baixar. Remover o e-mail
de envio desliga a cópia.

Limites: 20 e-mails a cada 10 minutos por cofre; anexos de até 15 MB somados (codificados, ficam
abaixo dos 25 MB por mensagem do Gmail e do Yahoo).

## Cotações e notícias

O back-end busca os dados, guarda em cache e entrega à interface. Várias abas abertas fazem uma
busca só.

| Dado | Fonte | Atualiza | Sem internet |
|---|---|---|---|
| Dólar, euro, Bitcoin, Ethereum | AwesomeAPI | a cada 1 min | último valor, marcado como desatualizado; nova tentativa em 30 s |
| Selic meta, CDI, IPCA 12 meses | Banco Central (SGS) | a cada 1 min (o BC publica uma vez por dia) | idem |
| Notícias | RSS do InfoMoney e do Money Times | a cada 15 min | últimas notícias ou um aviso; nova tentativa em 2 min |

O resto do app funciona normalmente sem internet.

## Registros (logs)

| Onde | O quê |
|---|---|
| `logs/` na pasta de dados | registros do servidor (nível em `LUME_LOG_LEVEL`) |
| `scripts/logs/` na pasta do projeto | um log por execução da configuração e do backup, e o da última abertura (`iniciar-<sistema>.log`) |
| Janela do terminal do Lume | o mesmo que vai para `logs/`, ao vivo |

Antes de anexar um registro a uma issue, confira se não há e-mails, nomes ou caminhos pessoais.

## Desinstalar

1. Feche o Lume.
2. Faça um backup (`.json`) de cada cofre que quiser guardar.
3. Apague a pasta do projeto.
4. Para apagar também os dados, apague a pasta de dados (`%LOCALAPPDATA%\Lume`,
   `~/Library/Application Support/Lume` ou `~/.local/share/Lume`). **Isso apaga cofres e backups
   para sempre.**
5. Se criou o atalho, apague-o: `Lume` na Área de Trabalho (Windows), `Lume.command` na Mesa
   (macOS) ou `~/.local/share/applications/lume.desktop` (Linux). No Linux, apague também o ícone:
   `rm ~/.local/share/icons/hicolor/*/apps/lume.* ~/.local/share/icons/hicolor/*/apps/lume-symbolic.svg`.

Git, uv, Node.js e VS Code continuam instalados; remova-os pelo sistema se não for usá-los. No
Linux, o Node.js que a configuração instalou fica em `~/.local/opt/node` (apague a pasta e os
links `node`, `npm` e `npx` de `~/.local/bin`). No macOS e no Linux, a configuração pode ter
deixado um bloco marcado `# >>> lume` no `~/.zprofile` ou no `~/.profile`: apague-o também.

## Problemas comuns

| Sintoma | Solução |
|---|---|
| "uv não encontrado" ao abrir | Rode o script de configuração de novo; se persistir, reinicie o computador |
| "Faltam bibliotecas" ou "Não foi possível conferir as bibliotecas" ao abrir | Depois de atualizar o Lume, a primeira abertura instala as bibliotecas novas: conecte-se à internet e abra de novo, ou rode a configuração |
| "A interface ainda não foi compilada" ao abrir | Rode a configuração (ela compila a interface). Num clone do Git, `npm ci` e `npm run build` em `frontend/` também resolvem |
| "O código da interface mudou depois da última compilação" | Você atualizou pelo Git e não compilou: rode a configuração para ver a interface nova |
| A porta 8765 está ocupada | O Lume usa a próxima livre e mostra o endereço. Os dados ficam nos cofres, então nada muda |
| Esqueci a senha do cofre | Na entrada, **Esqueci a senha**: e-mail + código de recuperação + senha nova. Sem o código: [`redefinir-senha`](#linha-de-comando) |
| "Sua sessão expirou" | O Lume pede a senha depois de 2 horas sem uso. Entre de novo; nada se perde |
| "Muitas tentativas" | Espere o tempo indicado; ele cresce a cada erro, até 5 minutos |
| "Este cofre foi criado por uma versão mais nova" | Atualize o Lume |
| "Sem conexão com o Lume" na barra lateral | A janela do terminal foi fechada ou o computador dormiu. Não feche a aba: abra o Lume de novo e entre no mesmo cofre; o que estava pendente é gravado |
| A configuração, o backup ou o app foram fechados no meio | Abra (ou rode) de novo. Nada fica pela metade: a interface anterior volta para o lugar, backups e pacotes pela metade nunca aparecem com nome de arquivo pronto, e as sobras (`.partial`, `.tmp`, `tmp/` na pasta de dados) são apagadas sozinhas |
| O teste de e-mail falha | Confira a senha **de app** (não a normal), o servidor e a porta. Outlook.com pode não aceitar SMTP |
| Cotações não aparecem | Verifique a internet. O Lume tenta de novo sozinho |
| Meus lançamentos sumiram | Confira se entrou no cofre certo (menu da conta → Trocar de cofre). Os backups ficam em `backups/cofres/` |
| macOS: "não é possível abrir" no clique duplo | Rode uma vez pelo Terminal: `bash configurar-macos.command` |
| Linux: "Permissão negada" ao rodar `./iniciar-linux.sh` | Rode `bash configurar-linux.sh`; ele devolve a permissão de execução aos scripts (ou abra com `bash iniciar-linux.sh`) |
| Linux: "Não rode a configuração com sudo" | Rode com o seu usuário; o script pede a senha do `sudo` só se precisar instalar programas do sistema |
| Linux: `node` ou `uv` não são encontrados num terminal novo | Abra um terminal novo (ou saia e entre de novo na sessão): `~/.local/bin` entra no PATH no login |
| Quero saber o que está faltando sem mudar nada | Rode a configuração no modo **Diagnóstico** (`--diagnostico` ou `-Diagnostico`) |
| A interface não montou no setup | O setup usa a versão pronta do ZIP. Veja o log em `scripts/logs/` |
| "A pasta de dados parece estar sincronizada com a nuvem" | Mude `LUME_DATA_DIR` para uma pasta local; use `LUME_BACKUP_EXTRA_DIR` para mandar cópias à nuvem |
| "O Lume está aberto… Feche a janela dele" no setup ou no terminal | Feche a janela do Lume (ou Ctrl+C nela) e rode o comando de novo |
| Erro durante o setup | A caixa vermelha diz a causa e o que fazer; o log completo está em `scripts/logs/`. Rode o script de novo depois de resolver. Persistiu? [Abra uma issue](https://github.com/guilhermehenn/lume/issues/new?template=bug_report.yml) com o log |
