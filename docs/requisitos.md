# Requisitos do sistema

Tudo o que o Lume precisa para rodar, por sistema, e o que os scripts de configuração verificam,
instalam e mudam no computador. Para instalar, veja [Operação](operacao.md#instalar); para o
padrão visual dos scripts, [Scripts de terminal](scripts.md).

## Sumário

- [Resumo por sistema](#resumo-por-sistema)
- [Componentes](#componentes)
- [Computador e rede](#computador-e-rede)
- [Pastas](#pastas)
- [Detalhes por sistema](#detalhes-por-sistema)
- [O que a configuração verifica](#o-que-a-configuração-verifica)
- [O que a configuração muda no computador](#o-que-a-configuração-muda-no-computador)
- [Para abrir o app](#para-abrir-o-app)
- [Para fazer backup](#para-fazer-backup)

## Resumo por sistema

| | Windows | macOS | Linux |
|---|---|---|---|
| Versão mínima | Windows 10 versão 1809 (build 17763) ou Windows 11 | macOS 12 (Monterey) | distribuição de 64 bits com glibc 2.28 ou mais nova (Ubuntu 20.04+, Debian 10+, Fedora, RHEL/Rocky 8+, Arch, openSUSE) |
| Processador | 64 bits (x64 ou ARM64) | Apple Silicon ou Intel | x86_64 ou arm64 |
| Configurar | `configurar-windows.bat` | `bash configurar-macos.command` | `bash configurar-linux.sh` |
| Abrir | `iniciar-windows.bat` | `iniciar-macos.command` | `./iniciar-linux.sh` |
| Instala programas com | winget | Homebrew | gerenciador da distribuição (apt, dnf, yum, pacman, zypper, apk) e instaladores oficiais |
| Pasta de dados | `%LOCALAPPDATA%\Lume\` | `~/Library/Application Support/Lume/` | `~/.local/share/Lume/` |
| Testado no CI | `windows-latest` | `macos-latest` | `ubuntu-latest` |

## Componentes

| Componente | Versão | Para quê | Obrigatório | Quem instala |
|---|---|---|---|---|
| Python | 3.13 | roda o back-end (API local e banco) | sim | o uv, numa cópia própria, separada do Python do sistema |
| SQLite | 3.35 ou mais novo | banco de cada cofre | sim | vem junto com o Python do uv |
| [uv](https://docs.astral.sh/uv/) | 0.5.0 ou mais novo | instala o Python e as dependências com as versões travadas no `uv.lock` | sim | winget, Homebrew ou o instalador oficial (astral.sh) |
| Node.js e npm | 22 ou mais novo (LTS) | só para compilar a interface (`frontend/dist`) | não: o ZIP de cada versão traz a interface pronta | winget, Homebrew ou nodejs.org (Linux) |
| Git | qualquer recente | versionar o código e atualizar com `git pull` | não | winget, Ferramentas de Linha de Comando da Apple/Homebrew, gerenciador da distribuição |
| curl, tar e xz | os da distribuição | baixar o uv e o Node.js no Linux | só no Linux | gerenciador da distribuição |
| bash | 3.2 ou mais novo | rodar os scripts no macOS e no Linux | sim (macOS e Linux) | já vem no sistema (no Alpine: `apk add bash`) |
| Windows PowerShell | 5.1 (modo de linguagem completo) | rodar os scripts no Windows | sim (Windows) | já vem no Windows 10 e 11 |
| Navegador | Edge, Chrome, Firefox ou Safari atualizados | mostrar a interface | sim | já vem no sistema |
| VS Code | qualquer recente | editar o código | não (`-InstalarVSCode` / `--com-vscode`) | winget, Homebrew ou snap |

As dependências do back-end (FastAPI, SQLAlchemy e as demais) ficam em `backend/.venv` e as da
interface em `frontend/node_modules`. As versões exatas estão em `backend/uv.lock` e
`frontend/package-lock.json`, e a configuração nunca as atualiza: só instala o que está travado.

## Computador e rede

| Recurso | Necessário |
|---|---|
| Espaço em disco | cerca de 2 GB livres (ferramentas, Python, dependências, interface e dados) |
| Memória | o app usa pouco; qualquer computador que rode um navegador atual serve |
| Internet na instalação | `pypi.org` e `files.pythonhosted.org` (dependências), `github.com` (Python do uv), `astral.sh` (uv), `nodejs.org` e `registry.npmjs.org` (interface), além de winget ou Homebrew |
| Internet depois | só para cotações, notícias e envio de e-mail; o resto funciona sem internet |
| Rede local | o app escuta só no próprio computador (`127.0.0.1` e `::1`), porta 8765 (ou a próxima livre); nada fica acessível de fora do computador |
| Navegador | Chrome, Edge, Brave, Opera, Vivaldi, Arc ou Firefox abrem `http://lume.localhost:8765`; o Safari abre `http://localhost:8765` (o Lume escolhe sozinho, pelo navegador padrão) |
| Proxy | as ferramentas usam as variáveis `HTTPS_PROXY` e `HTTP_PROXY` do sistema |

## Pastas

| O quê | Onde |
|---|---|
| Projeto | onde você extraiu o ZIP ou clonou; precisa de permissão de escrita. Evite pastas sincronizadas com a nuvem (OneDrive, iCloud Drive, Dropbox, Google Drive): `.venv` e `node_modules` deixam a sincronização lenta. No Windows, prefira um caminho curto, como `C:\Projetos\lume` |
| Dados | a pasta de dados do sistema (tabela acima) ou a de `LUME_DATA_DIR` no `.env`. Também não deve ser sincronizada; para cópias na nuvem, use `LUME_BACKUP_EXTRA_DIR` |
| Logs da configuração | `scripts/logs/` no projeto (um arquivo por execução) |
| Ferramentas no Windows | onde o winget instala; o uv em `%USERPROFILE%\.local\bin` |
| Ferramentas no macOS | Homebrew (`/opt/homebrew` ou `/usr/local`); o uv do instalador oficial em `~/.local/bin` |
| Ferramentas no Linux | uv em `~/.local/bin`; Node.js em `~/.local/opt/node`, com atalhos em `~/.local/bin` |

## Detalhes por sistema

### Windows

- O PowerShell precisa estar no modo de linguagem completo (`FullLanguage`). Em computadores de
  empresa com o modo restrito, peça a liberação ao suporte de TI.
- O winget vem com o **Instalador de Aplicativo** da Microsoft Store. Sem ele, o uv vem do
  instalador oficial, e Git e Node.js ficam para instalar à mão (o app usa a interface pronta).
- Git e Node.js podem pedir permissão de administrador (UAC). Rodar como administrador não é
  necessário.
- Com caminhos longos desativados no Windows, um projeto numa pasta funda pode dar erro de
  caminho: a configuração avisa quando o caminho passa de 80 caracteres.

### macOS

- O Terminal não pode estar rodando pelo Rosetta (modo Intel) num Mac com Apple Silicon.
- O Homebrew é recomendado e instalado só com sua confirmação (pede a senha de administrador).
  Sem ele, o uv vem do instalador oficial e o app usa a interface pronta.
- Arquivos baixados ficam em quarentena (Gatekeeper); a configuração libera os do projeto.
- No macOS 12 e 13, o Homebrew pode compilar alguns pacotes, o que leva mais tempo.

### Linux

- Os programas do sistema que faltarem (git, curl, tar, xz) são instalados pelo gerenciador da
  distribuição, com `sudo` e sua confirmação. Sem `sudo`, a configuração avisa o que pedir a quem
  administra o computador.
- O Node.js vem do nodejs.org (a versão LTS mais nova), conferido pela lista oficial de SHA-256 e
  instalado na sua pasta, sem `sudo`. Exige glibc 2.28 ou mais nova; no Alpine (musl), vem do `apk`.
- Rode com o seu usuário, não com `sudo`. Como root (containers), a configuração pede confirmação.
- **WSL 2:** funciona; o app abre no navegador do Windows pelo endereço que aparece. Deixe o
  projeto numa pasta do Linux (como `~/lume`), não em `/mnt/c`, que é bem mais lento.
- O atalho no menu de aplicativos segue o padrão freedesktop (GNOME, KDE, Xfce e outros) e abre
  um terminal com o app.

## O que a configuração verifica

| Verificação | Se não passar |
|---|---|
| Sistema e versão mínima | para, explicando o que é preciso |
| Rodando com o usuário certo (sem `sudo`; no macOS, sem root) | para e diz como rodar |
| Modo de linguagem do PowerShell (Windows) e Rosetta (macOS) | para e diz como resolver |
| Espaço livre (2 GB) | avisa |
| Pasta sincronizada com a nuvem, caminho longo (Windows), pasta do Windows no WSL | avisa |
| Acesso a `pypi.org` | para: sem internet não dá para instalar |
| O Lume fechado (`app.cli aberto`) | para e pede para fechá-lo |
| Versões de uv (0.5.0+), Node.js (22+) e npm | instala ou atualiza; sem como instalar o Node.js, avisa e usa a interface pronta |
| Compilação da interface | só com o código dela (`frontend/src`, num clone do repositório); compila em `frontend/dist.novo` e só troca pela atual no fim, já completa; se falhar, mantém a interface que já estava pronta e avisa. Sem o código (o ZIP da página de versões), usa a interface pronta; sem ela também, para e pede para baixar o ZIP de novo |
| Testes automáticos (modo completo) | só quando o pacote traz `backend/tests` (o ZIP da página de versões não traz: o plano diz "não vêm neste pacote"); se um falhar, avisa, com as últimas linhas do erro, e termina com a caixa amarela: o app funciona, mas o log deve ir para quem mantém o projeto |
| Verificação final (`app.cli doctor`): Python, SQLite, pasta de dados gravável, banco, backups e porta | para, apontando o item |

## O que a configuração muda no computador

| Sistema | Muda |
|---|---|
| Todos | cria `backend/.venv`, `frontend/node_modules`, `frontend/dist` e `scripts/logs/` no projeto; cria a pasta de dados, o `.env` (a partir do `.env.example`) e o primeiro backup. Nunca apaga a pasta de dados |
| Windows | instala programas pelo winget (ou o uv pelo instalador oficial); desbloqueia os scripts do projeto baixados da internet; cria o atalho **Lume** na Área de Trabalho, com o ícone de `icones/windows/Lume.ico`, se você aceitar |
| macOS | instala programas pelo Homebrew (ou o uv pelo instalador oficial); tira a quarentena dos arquivos do projeto; mantém um bloco marcado no `~/.zprofile` (com cópia em `~/.zprofile.bak-lume`) para os terminais novos acharem o Homebrew e o Node.js; cria `Lume.command` na Mesa, com o ícone de `icones/macos/Lume.icns`, se você aceitar |
| Linux | instala pacotes pelo gerenciador da distribuição (com `sudo`); instala o uv e o Node.js na sua pasta; se `~/.local/bin` não estiver no PATH, mantém um bloco marcado no `~/.profile`; cria o atalho em `~/.local/share/applications/lume.desktop`, se você aceitar, e copia o ícone (`icones/linux/hicolor`) para `~/.local/share/icons/hicolor`, onde o menu e o dock escolhem o tamanho certo |

A configuração não muda configurações de segurança do sistema. No Windows, a política de execução
do PowerShell é liberada só para o processo do `.bat`, não para o sistema.

Fechar a janela da configuração no meio não estraga nada: o perfil do shell e os atalhos são
trocados de uma vez (o arquivo antigo fica inteiro até o novo estar pronto, e um perfil que é link
simbólico continua link), a interface nova só entra no lugar da atual completa, e o que ficou pela
metade é refeito ao rodar a configuração de novo.

## Para abrir o app

O que precisa estar pronto toda vez que o Lume abre (pelo `iniciar-*` ou pelo atalho), na ordem em
que é conferido. As três primeiras conferências não abrem o Python, então são instantâneas.

| Requisito | Quem confere | Se faltar |
|---|---|---|
| uv no PATH (inclui `~/.local/bin`, o Homebrew e os atalhos do winget) | script | para: "O uv não foi encontrado", com o comando da configuração |
| `backend/.venv` e `backend/uv.lock` | script | para: "O Lume ainda não foi configurado neste computador" |
| `frontend/dist/index.html` (a interface compilada) | script | se a configuração foi fechada bem na troca da interface, volta com a anterior (`dist.anterior`); sem nenhuma, para, a não ser com `--dev` (interface pelo `npm run dev`) |
| Interface compilada depois da última mudança no código (só num clone do Git) | script | avisa e abre assim mesmo |
| Bibliotecas do back-end iguais às do `uv.lock` (`uv sync --frozen`) | script | instala as que faltarem (precisa de internet só nesse caso); sem conseguir, para |
| Bibliotecas que a versão exige (por exemplo, `cryptography`) | app | para: "Faltam bibliotecas desta versão" |
| Arquivo `.env` válido (se existir) | app | para: "Erro de configuração", apontando a opção |
| Um Lume por pasta de dados | app | se já está aberto, abre o navegador nele; se outra janela está abrindo ou configurando, espera até 90 s |
| Pasta de dados gravável, banco íntegro, backup do dia e cofres atualizados | app | para com a mensagem (nada é alterado); um cofre com problema vira aviso |
| Porta 8765 em `127.0.0.1` e, se o navegador chega pelo nome, em `::1` (ou `LUME_PORT`) | app | usa a próxima livre nos dois (até 20 tentativas) e avisa |
| Navegador padrão do sistema | app | se não abrir, mostra o endereço para abrir à mão |

Enquanto o app roda, a janela do terminal precisa ficar aberta: fechar a janela (ou `Ctrl+C`)
encerra o app. Fechar de repente não quebra nada: toda gravação é uma transação, e o que estava
pela metade é desfeito ou apagado na abertura seguinte ([Modelo de dados](dados.md#fechar-de-repente)).
A internet só é usada pelas cotações, pelas notícias e pelo envio de e-mail.

| Registro | Onde |
|---|---|
| Conferências da última abertura | `scripts/logs/iniciar-<sistema>.log` no projeto (um arquivo só, reescrito a cada abertura) |
| O que o app fez | `logs/app.log` na pasta de dados (até 5 arquivos de 1 MB) |

## Para fazer backup

O que o script de backup (`backup-windows.bat`, `backup-macos.command`, `backup-linux.sh`) precisa
e o que ele garante. As cópias usam a API de backup do próprio SQLite, então **o Lume pode estar
aberto**.

| Requisito | Se faltar |
|---|---|
| uv e o Lume configurado (`backend/.venv`) | para, com o comando da configuração |
| Um `.env` válido (se existir) | para: "Não consegui ler a configuração do Lume" |
| Pelo menos um cofre ou o banco interno | o backup avisa; o pacote para ("Ainda não há dados para copiar") |
| Pacote: uma pasta **fora** da pasta de dados (pendrive, HD externo, pasta da nuvem) | para: "Escolha uma pasta fora da pasta de dados" |
| Pacote: espaço livre de até 1,2 vez o tamanho dos bancos na pasta de destino | para, dizendo quanto precisa e quanto há |
| Pacote: a pasta de destino acessível (pendrive conectado, permissão de escrita) | para, com o motivo |

| Garantia | Como |
|---|---|
| Cópia consistente, mesmo com o app gravando | API de backup do SQLite, num arquivo só (sem `-wal`) |
| Toda cópia com o nome final é íntegra | grava como `.partial`, roda `integrity_check`, manda para o disco e só então renomeia; fechar a janela no meio deixa só o `.partial`, apagado depois |
| O pacote é completo | o `.zip` também é gravado como `.partial` e conferido inteiro: o zip, o SHA-256 de cada banco (no `manifesto.json`) e o `integrity_check` de cada um. As cópias de trabalho ficam na pasta de dados (`tmp/`), nunca no temporário do sistema |
| Um cofre com problema não derruba os outros | ele fica de fora, marcado, e o resto segue |
| Os backups antigos não se acumulam | a mesma retenção dos automáticos: os 3 mais recentes, o último de cada um dos 7 dias e o de cada uma das 4 semanas |

| O que | Onde |
|---|---|
| Backups de cada cofre | `backups/cofres/<id>/` na pasta de dados |
| Backups do banco interno | `backups/` na pasta de dados |
| Cópia extra (se `LUME_BACKUP_EXTRA_DIR` estiver no `.env`) | a pasta escolhida, com a mesma retenção |
| Pacote | `Lume-backup_<data>_<hora>.zip`, na pasta escolhida, com `LEIA-ME.txt` (como restaurar) e `manifesto.json` |
| Registro de cada execução | `scripts/logs/backup-<sistema>_<data>_<hora>.log` no projeto |

Os bancos e o pacote **não são criptografados** (veja [Segurança](seguranca.md#limites-conhecidos)):
guarde o pacote num lugar só seu.
