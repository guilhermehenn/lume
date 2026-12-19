"""Os scripts de configuração e de início (raiz do projeto e scripts/).

Eles não rodam por inteiro nos testes (instalam programas; o CI roda cada um de verdade), mas dá
para conferir o que costuma quebrar: codificação, finais de linha, caminhos entre os
atalhos da raiz e os scripts, a sintaxe e o padrão visual (scripts/lib), que não depende de
internet. No Windows, o próprio Windows PowerShell 5.1 analisa e roda os .ps1; no macOS e no
Linux, o bash do sistema analisa e roda os .sh.
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from app.core.config import PROJECT_ROOT

SCRIPTS = PROJECT_ROOT / "scripts"
LIB = SCRIPTS / "lib"
BOM = b"\xef\xbb\xbf"

PS1 = sorted(SCRIPTS.glob("*.ps1")) + sorted(LIB.glob("*.ps1"))
BAT = sorted(PROJECT_ROOT.glob("*.bat"))
SH = (
    sorted(SCRIPTS.glob("*.sh"))
    + sorted(LIB.glob("*.sh"))
    + sorted(PROJECT_ROOT.glob("*.command"))
    + sorted(PROJECT_ROOT.glob("*.sh"))
)
CONFIGURE_UNIX = [SCRIPTS / "configurar-linux.sh", SCRIPTS / "configurar-macos.sh"]

BASH = shutil.which("bash")
# No Windows, o "bash" do PATH pode ser o do WSL; os .sh são conferidos no macOS e no Linux.
needs_bash = pytest.mark.skipif(
    sys.platform == "win32" or BASH is None, reason="só no macOS e no Linux"
)
POWERSHELL = shutil.which("powershell")
# O alvo é o Windows PowerShell 5.1 do Windows. No macOS do GitHub há um "powershell" (o
# PowerShell 7), que não tem cmd.exe nem as regras do 5.1: lá, estes testes não valem.
needs_powershell = pytest.mark.skipif(
    sys.platform != "win32" or POWERSHELL is None, reason="só no Windows"
)


def test_os_atalhos_e_os_scripts_existem():
    assert [p.name for p in BAT] == [
        "backup-windows.bat",
        "configurar-windows.bat",
        "iniciar-windows.bat",
    ]
    assert [p.name for p in PS1] == [
        "backup-windows.ps1",
        "configurar-windows.ps1",
        "iniciar-windows.ps1",
        "ui.ps1",
    ]
    names = sorted(p.relative_to(PROJECT_ROOT).as_posix() for p in SH)
    assert names == [
        "backup-linux.sh",
        "backup-macos.command",
        "configurar-linux.sh",
        "configurar-macos.command",
        "iniciar-linux.sh",
        "iniciar-macos.command",
        "scripts/backup-linux.sh",
        "scripts/backup-macos.sh",
        "scripts/configurar-linux.sh",
        "scripts/configurar-macos.sh",
        "scripts/iniciar-linux.sh",
        "scripts/iniciar-macos.sh",
        "scripts/lib/lume.sh",
        "scripts/lib/ui.sh",
    ]
    assert not (PROJECT_ROOT / "setup").exists()  # os scripts ficam todos em scripts/


@pytest.mark.parametrize("path", PS1, ids=lambda p: p.name)
def test_ps1_em_utf8_com_bom_e_crlf(path):
    # Sem o BOM, o Windows PowerShell 5.1 lê o arquivo como ANSI: "não" vira "nÃ£o".
    data = path.read_bytes()
    assert data.startswith(BOM)
    # Um BOM só. Um segundo vira texto para o PowerShell: "#Requires" deixa de ser comentário,
    # o param() deixa de ser o bloco de parâmetros e nenhuma opção (-Ajuda, -Porta...) funciona.
    assert "\ufeff" not in data[len(BOM) :].decode("utf-8")
    assert b"\n" not in data.replace(b"\r\n", b"")


@pytest.mark.parametrize("path", BAT, ids=lambda p: p.name)
def test_bat_em_ascii_e_crlf(path):
    # O cmd.exe lê o .bat na página de código do console: acentos saem trocados.
    data = path.read_bytes()
    data.decode("ascii")
    assert b"\n" not in data.replace(b"\r\n", b"")


@pytest.mark.parametrize("path", BAT, ids=lambda p: p.name)
def test_bat_so_pausa_com_alguem_olhando(path):
    # No CI (variável CI definida), um "pause" travaria o job esperando uma tecla.
    for line in path.read_text(encoding="ascii").splitlines():
        if line.strip().lower().endswith("pause"):
            assert "if not defined CI" in line, line


@pytest.mark.parametrize("path", SH, ids=lambda p: p.relative_to(PROJECT_ROOT).as_posix())
def test_sh_e_command_com_lf_e_bash(path):
    data = path.read_bytes()
    assert "\ufeff" not in data.decode("utf-8")
    assert b"\r" not in data
    # macOS: o bash 3.2 do sistema, sempre em /bin/bash. Linux: o bash do PATH (no NixOS, por
    # exemplo, não existe /bin/bash).
    if "linux" in path.name:
        assert data.startswith(b"#!/usr/bin/env bash\n")
    else:
        assert data.startswith(b"#!/bin/bash\n")


TEXT_SUFFIXES = {".py", ".ts", ".tsx", ".js", ".mjs", ".css", ".html", ".md", ".json", ".toml"}
TEXT_SUFFIXES |= {".yml", ".yaml", ".sh", ".command", ".bat", ".ps1", ".txt", ".svg", ".example"}
NOT_SOURCE = {"node_modules", ".venv", "dist", "dist.novo", "dist.anterior", ".git", "logs"}
NOT_SOURCE |= {".ruff_cache", ".pytest_cache", "test-results", "playwright-report"}


def test_nenhum_bom_escondido_no_codigo():
    # U+FEFF é invisível no editor. Fora do começo de um .ps1, onde é obrigatório, ele só
    # atrapalha: num .ps1, um segundo BOM desmonta o script inteiro. Quem precisa do caractere
    # (o CSV para o Excel) escreve o escape \uFEFF.
    found = []
    for folder, dirs, files in os.walk(PROJECT_ROOT):
        dirs[:] = [d for d in dirs if d not in NOT_SOURCE]
        for name in files:
            path = Path(folder) / name
            if path.suffix not in TEXT_SUFFIXES:
                continue
            text = path.read_bytes().decode("utf-8", errors="replace")
            if path.suffix == ".ps1":
                text = text.removeprefix("\ufeff")
            if "\ufeff" in text:
                found.append(path.relative_to(PROJECT_ROOT).as_posix())
    assert found == []


# Espaços e marcas que não aparecem no editor: no código, vão sempre como escape (`\u200b` no
# TypeScript, `\xa0` ou `chr()` no Python), para quem lê saber que estão lá.
INVISIBLE = {chr(c) for c in (0x85, 0xA0, 0xAD, 0x2028, 0x2029, 0x202F, *range(0x200B, 0x2010))}
INVISIBLE |= {chr(c) for c in (*range(0x202A, 0x202F), *range(0x2060, 0x2065))}
CODE_SUFFIXES = {".py", ".ts", ".tsx", ".js", ".mjs", ".css", ".ps1", ".sh", ".command", ".bat"}


def test_nenhum_caractere_invisivel_escrito_direto_no_codigo():
    found = []
    for folder, dirs, files in os.walk(PROJECT_ROOT):
        dirs[:] = [d for d in dirs if d not in NOT_SOURCE]
        for name in files:
            path = Path(folder) / name
            if path.suffix not in CODE_SUFFIXES:
                continue
            lines = path.read_text("utf-8", errors="replace").splitlines()
            for number, line in enumerate(lines, 1):
                if any(ch in INVISIBLE for ch in line):
                    found.append(f"{path.relative_to(PROJECT_ROOT).as_posix()}:{number}")
    assert found == []


def test_scripts_nao_usam_nomes_da_configuracao_do_lume():
    # Uma variável do bash com o nome de uma configuração (LUME_DATA_DIR…) que já veio do
    # ambiente continua exportada, e o valor do script vai para o app. Era o LUME_DATA_DIR="" do
    # lume_init: com a pasta de dados definida no ambiente, configurar, abrir e o backup usavam a
    # pasta padrão. No PowerShell ($env:) e no .bat (set), o mesmo.
    from app.core.config import KNOWN_KEYS

    bash = [*PROJECT_ROOT.glob("*.sh"), *PROJECT_ROOT.glob("*.command"), *SCRIPTS.glob("*.sh")]
    bash += LIB.glob("*.sh")
    found = []
    for path in [*bash, *PS1, *BAT]:
        text = path.read_text(encoding="utf-8-sig")
        for number, line in enumerate(text.splitlines(), 1):
            code = line.split("#", 1)[0] if path.suffix in (".sh", ".command", ".ps1") else line
            for key in KNOWN_KEYS:
                patterns = [
                    rf"(?<![\w$:{{]){key}=",  # bash: LUME_X=… (também local/export)
                    rf"(?i)\$\{{?env:{key}\}}?\s*=",  # PowerShell: $env:LUME_X = …
                    rf"(?i)Env:\\?{key}\b.*-Value|SetEnvironmentVariable\(\s*['\"]{key}",
                    rf"(?i)^\s*@?set\s+\"?{key}=",  # .bat: set LUME_X=…
                ]
                if any(re.search(p, code) for p in patterns):
                    found.append(f"{path.relative_to(PROJECT_ROOT).as_posix()}:{number} {key}")
    assert found == []


def test_atalhos_apontam_para_scripts_que_existem():
    for bat in BAT:
        targets = re.findall(r'"%~dp0([^"]+\.ps1)"', bat.read_text(encoding="ascii"))
        assert targets, bat.name
        for target in targets:
            assert (PROJECT_ROOT / target.replace("\\", "/")).is_file(), target
    for wrapper in [*PROJECT_ROOT.glob("*.command"), *PROJECT_ROOT.glob("*.sh")]:
        targets = re.findall(r"\./(scripts/[\w.-]+\.sh)", wrapper.read_text(encoding="utf-8"))
        assert targets, wrapper.name
        for target in targets:
            assert (PROJECT_ROOT / target).is_file(), target


def test_scripts_usam_o_padrao_visual():
    # O padrão (docs/scripts.md) mora em scripts/lib; os scripts não reinventam a saída.
    for path in [*CONFIGURE_UNIX, SCRIPTS / "iniciar-linux.sh", SCRIPTS / "iniciar-macos.sh"]:
        assert '. "$SCRIPT_DIR/lib/ui.sh"' in path.read_text(encoding="utf-8"), path.name
    for path in CONFIGURE_UNIX:
        assert '. "$SCRIPT_DIR/lib/lume.sh"' in path.read_text(encoding="utf-8"), path.name
    for path in (SCRIPTS / "iniciar-linux.sh", SCRIPTS / "iniciar-macos.sh"):
        assert "lume_start " in path.read_text(encoding="utf-8"), path.name
    for path in (SCRIPTS / "configurar-windows.ps1", SCRIPTS / "iniciar-windows.ps1"):
        assert "lib\\ui.ps1" in path.read_text(encoding="utf-8-sig"), path.name
    assert (PROJECT_ROOT / "docs" / "scripts.md").is_file()


def test_logs_da_configuracao_ficam_fora_do_git():
    ignored = (PROJECT_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert "scripts/logs/" in ignored
    assert "frontend/dist.anterior/" in ignored
    assert "frontend/dist.novo/" in ignored
    ps1 = (SCRIPTS / "configurar-windows.ps1").read_text(encoding="utf-8-sig")
    lume = (LIB / "lume.sh").read_text(encoding="utf-8")
    assert "'scripts\\logs'" in ps1
    assert 'LUME_LOGS="$LUME_ROOT/scripts/logs"' in lume
    for path in CONFIGURE_UNIX:
        assert '"$LUME_LOGS"' in path.read_text(encoding="utf-8"), path.name


def test_configuracao_nao_reescreve_o_uv_lock():
    # "uv lock" atualiza o arquivo de versões travadas; o setup só instala o que está nele.
    for path in (SCRIPTS / "configurar-windows.ps1", *CONFIGURE_UNIX, LIB / "lume.sh"):
        text = path.read_text(encoding="utf-8-sig")
        assert not re.search(r"uv lock\b|@\('lock'\)", text), path.name
    for path in (SCRIPTS / "configurar-windows.ps1", LIB / "lume.sh"):
        text = path.read_text(encoding="utf-8-sig")
        assert "sync" in text and "--locked" in text, path.name


def test_sem_nomes_e_mensagens_antigas():
    for path in [*PS1, *BAT, *SH]:
        text = path.read_text(encoding="utf-8-sig")
        for old in ("financas-app", "passo 2", "setup\\logs", "setup/logs", "setup-windows"):
            assert old not in text, f"{path.name}: {old}"


# ---------------------------------------------------------------------------------------------
# bash: sintaxe e comportamento (macOS e Linux)
# ---------------------------------------------------------------------------------------------


def _bash(code: str, **env: str) -> subprocess.CompletedProcess[str]:
    """Roda um trecho de bash com a biblioteca visual carregada, sem terminal (como no CI)."""
    full_env = {"PATH": os.environ.get("PATH", ""), "HOME": os.environ.get("HOME", "/tmp")}
    full_env.update(env)
    return subprocess.run(  # noqa: S603
        [BASH, "-c", f'. "{LIB / "ui.sh"}"\n{code}'],
        capture_output=True,
        text=True,
        env=full_env,
        stdin=subprocess.DEVNULL,
        timeout=60,
    )


@needs_bash
@pytest.mark.parametrize("path", SH, ids=lambda p: p.relative_to(PROJECT_ROOT).as_posix())
def test_sintaxe_bash(path):
    result = subprocess.run([BASH, "-n", str(path)], capture_output=True, text=True)  # noqa: S603
    assert result.returncode == 0, result.stderr


@needs_bash
@pytest.mark.parametrize("path", CONFIGURE_UNIX, ids=lambda p: p.name)
def test_configuracao_ajuda_e_opcao_desconhecida(path):
    ok = subprocess.run([BASH, str(path), "--ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stderr
    assert "Uso:" in ok.stdout and "--diagnostico" in ok.stdout
    bad = subprocess.run([BASH, str(path), "--xpto"], capture_output=True, text=True)  # noqa: S603
    assert bad.returncode == 2
    assert "Opção desconhecida: --xpto" in bad.stderr
    bad = subprocess.run(  # noqa: S603
        [BASH, str(path), "--modo", "turbo"], capture_output=True, text=True
    )
    assert bad.returncode == 2


START_UNIX = [SCRIPTS / "iniciar-linux.sh", SCRIPTS / "iniciar-macos.sh"]


@needs_bash
@pytest.mark.parametrize("path", START_UNIX, ids=lambda p: p.name)
def test_abrir_ajuda_e_opcoes(path):
    run = [BASH, str(path)]
    ok = subprocess.run([*run, "--ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stderr
    assert "Uso:" in ok.stdout and "--sem-navegador" in ok.stdout
    for bad in (["--xpto"], ["--porta"], ["--porta", "abc"]):
        result = subprocess.run([*run, *bad], capture_output=True, text=True)  # noqa: S603
        assert result.returncode == 2, bad
        assert "Uso:" in result.stderr, bad


@pytest.mark.skipif(sys.platform != "linux" or BASH is None, reason="só no Linux")
def test_abrir_sem_uv_diz_o_que_fazer(tmp_path):
    result = subprocess.run(  # noqa: S603
        [BASH, str(SCRIPTS / "iniciar-linux.sh")],
        capture_output=True,
        text=True,
        env={"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), "LANG": "C.UTF-8"},
        stdin=subprocess.DEVNULL,
    )
    assert result.returncode == 1
    assert "O uv não foi encontrado" in result.stdout
    assert "bash configurar-linux.sh" in result.stdout


BACKUP_UNIX = [SCRIPTS / "backup-linux.sh", SCRIPTS / "backup-macos.sh"]


@needs_bash
@pytest.mark.parametrize("path", BACKUP_UNIX, ids=lambda p: p.name)
def test_backup_ajuda_e_opcoes(path):
    run = [BASH, str(path)]
    ok = subprocess.run([*run, "--ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stderr
    assert "Uso:" in ok.stdout and "--destino" in ok.stdout and "--verificar" in ok.stdout
    for bad in (["--xpto"], ["--modo", "turbo"], ["--destino"]):
        result = subprocess.run([*run, *bad], capture_output=True, text=True)  # noqa: S603
        assert result.returncode == 2, bad
        assert "Uso:" in result.stderr, bad


@pytest.mark.skipif(
    sys.platform == "win32" or BASH is None or not (PROJECT_ROOT / "backend" / ".venv").is_dir(),
    reason="no macOS e no Linux, com o projeto configurado",
)
def test_backup_de_ponta_a_ponta(isolated_settings, tmp_path):
    # O script de verdade, com o app.cli de verdade; só o "uv" é trocado por um que chama este
    # Python (os testes não instalam nada).
    from test_vaults import new_vault

    new_vault("Pessoal", "maria@example.com")
    shim = tmp_path / "bin"
    shim.mkdir()
    uv = shim / "uv"
    uv.write_text(
        "#!/bin/sh\n"
        'case "$1" in\n'
        "  --version) echo 'uv 0.9.0' ;;\n"
        '  run) while [ "$1" != python ]; do shift; done; shift; exec "$LUME_TEST_PY" "$@" ;;\n'
        "esac\n",
        encoding="utf-8",
    )
    uv.chmod(0o755)
    env = {
        **os.environ,
        "PATH": f"{shim}{os.pathsep}/usr/bin{os.pathsep}/bin",
        "HOME": str(tmp_path / "home"),
        "LANG": "C.UTF-8",
        "LUME_TEST_PY": sys.executable,
    }
    script = str(SCRIPTS / "backup-linux.sh")
    pendrive = tmp_path / "pendrive"

    def run(*args):
        return subprocess.run(  # noqa: S603
            [BASH, script, *args], capture_output=True, text=True, env=env, timeout=120
        )

    result = run("--sim", "--destino", str(pendrive))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Backup feito" in result.stdout and 'Cofre "Pessoal" (Maria)' in result.stdout
    assert "[ ok  ]" not in result.stdout  # as linhas do app.cli saem no padrão
    assert len(list(pendrive.glob("Lume-backup_*.zip"))) == 1

    result = run("--verificar")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Backups em dia" in result.stdout


@needs_bash
def test_ui_comparacao_de_versoes():
    result = _bash(
        'for pair in "0.10.0 0.5.0" "2.39 2.28" "22.1.0 22" "1.2.3 1.2.3"; do\n'
        "  ui_version_ge $pair && echo sim || echo nao\n"
        "done\n"
        'for pair in "0.4.9 0.5.0" "2.17 2.28" "21.9.0 22"; do\n'
        "  ui_version_ge $pair && echo sim || echo nao\n"
        "done\n"
        'ui_version "git version 2.43.0"; ui_version "glibc 2.39"; ui_version "v24.11.1"'
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["sim"] * 4 + ["nao"] * 3 + ["2.43.0", "2.39", "24.11.1"]


@needs_bash
def test_ui_alinha_texto_com_acentos_sem_locale_utf8():
    # O printf do bash conta bytes; o padrão conta caracteres (senão "Rápida" desalinha).
    for lang in ("C", "C.UTF-8"):
        result = _bash('ui__len "Rápida"; echo; ui__pad "Só" 6; echo "|"', LANG=lang, LC_ALL=lang)
        assert result.stdout.splitlines() == ["6", "Só    |"], lang


@needs_bash
def test_ui_sem_terminal_nao_tem_cores_nem_perguntas(tmp_path):
    result = _bash(
        f'ui_init teste "{tmp_path}"\n'
        'ui_banner "Lume" "teste"\n'
        "ui_steps 2\n"
        'ui_step "Primeira"\n'
        'ui_ok "pronto"\n'
        'ui_warn "cuidado"\n'
        'ui_confirm "Continuar?" s && echo SIM || echo NAO\n'
        'ui_menu "Modo?" 1 "1|Um|" "2|Dois|"; echo "escolha=$UI_CHOICE"\n'
        'ui_result ok "Fim" "tudo certo"\n',
        LANG="C.UTF-8",
        TERM="xterm-256color",
    )
    assert result.returncode == 0, result.stderr
    out = result.stdout
    assert "\x1b[" not in out  # sem terminal, sem códigos de cor
    assert "1/2" in out and "Primeira" in out and "✓ pronto" in out and "! cuidado" in out
    assert "NAO" in out and "use --sim" in out  # ninguém para responder: "não"
    assert "escolha=1" in out  # o menu fica no padrão
    assert "╭─ ✓ Fim" in out
    log = next(tmp_path.glob("teste_*.log")).read_text(encoding="utf-8")
    assert "ok: pronto" in log and "aviso: cuidado" in log


@needs_bash
def test_ui_ascii_sem_utf8_e_no_color(tmp_path):
    result = _bash(
        'ui_init teste; ui_ok "pronto"; ui_result error "Falhou" "x"',
        LANG="C",
        LC_ALL="C",
        NO_COLOR="1",
        FORCE_COLOR="",
    )
    assert result.returncode == 0, result.stderr
    assert "ok pronto" in result.stdout
    assert "+- x Falhou" in result.stdout
    assert not re.search(r"[^\x00-\x7f]", result.stdout.replace("Falhou", ""))


@needs_bash
def test_ui_run_guarda_a_saida_e_devolve_o_codigo(tmp_path):
    result = _bash(
        f'ui_init teste "{tmp_path}"\n'
        "ui_trap_errors\n"
        'ui_run "Comando que dá certo" bash -c "echo linha-ok" || exit 9\n'
        "code=0\n"
        'ui_run "Comando que falha" bash -c "echo linha-erro; exit 3" || code=$?\n'
        'echo "codigo=$code"\n'
        'echo "seguiu"\n',
        LANG="C.UTF-8",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "✓ Comando que dá certo" in result.stdout
    assert "✗ Comando que falha: falhou (código 3)" in result.stdout
    assert "codigo=3" in result.stdout and "seguiu" in result.stdout
    log = next(tmp_path.glob("teste_*.log")).read_text(encoding="utf-8")
    assert "linha-ok" in log and "linha-erro" in log and "(código de saída 3)" in log


@needs_bash
def test_ui_erro_fora_do_ui_run_mostra_a_etapa_e_o_log(tmp_path):
    result = _bash(
        f'ui_init teste "{tmp_path}"\nui_trap_errors\n'
        'ui_steps 1\nui_step "Etapa X"\nfalse\necho nunca\n',
        LANG="C.UTF-8",
    )
    assert result.returncode == 1
    assert "nunca" not in result.stdout
    assert 'A etapa "Etapa X" falhou' in result.stdout
    assert "O que fazer:" in result.stdout and "Log" in result.stdout


@needs_bash
def test_ui_write_file_troca_de_uma_vez(tmp_path):
    target = tmp_path / "perfil"
    target.write_text("antigo\n", encoding="utf-8")
    target.chmod(0o600)
    real = tmp_path / "dotfiles" / "bashrc"
    real.parent.mkdir()
    real.write_text("antigo\n", encoding="utf-8")
    link = tmp_path / "link"
    link.symlink_to(real)
    result = _bash(
        f'printf "novo\\n" | ui_write_file "{target}" || exit 3\n'
        f'printf "pelo link\\n" | ui_write_file "{link}" || exit 4\n'
        f'printf "x" | ui_write_file "{tmp_path}/nao-existe/arquivo" && exit 5\n'
        "echo pronto\n",
        LANG="C.UTF-8",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert target.read_text(encoding="utf-8") == "novo\n"
    assert target.stat().st_mode & 0o777 == 0o600  # mesmas permissões do arquivo antigo
    assert link.is_symlink() and real.read_text(encoding="utf-8") == "pelo link\n"
    assert not list(tmp_path.rglob("*.ui-tmp"))


@needs_bash
def test_perfil_do_shell_ganha_o_bloco_sem_perder_o_resto(tmp_path):
    real = tmp_path / "dotfiles" / "zprofile"
    real.parent.mkdir()
    real.write_text("export EDITOR=vim\n", encoding="utf-8")
    profile = tmp_path / ".zprofile"
    profile.symlink_to(real)  # perfil de um gerenciador de dotfiles: o link continua
    code = (
        f'. "{LIB / "lume.sh"}"\n'
        f'ui_init teste "{tmp_path / "logs"}"\n'
        f'lume_profile_block "{profile}" "export PATH=\\"$HOME/.local/bin:$PATH\\"\n"\n'
        f'lume_profile_block "{profile}" "export PATH=\\"$HOME/.local/bin:$PATH\\"\n"\n'
    )
    result = _bash(code, LANG="C.UTF-8")
    assert result.returncode == 0, result.stdout + result.stderr
    assert profile.is_symlink()
    text = real.read_text(encoding="utf-8")
    assert text.startswith("export EDITOR=vim\n")
    assert text.count("# >>> lume") == 1 and text.count("# <<< lume <<<") == 1
    assert result.stdout.count("Atualizei") == 1  # a segunda vez não muda nada
    assert (tmp_path / ".zprofile.bak-lume").exists()


def _fake_project(tmp_path):
    root = tmp_path / "projeto"
    (root / "frontend" / "src").mkdir(parents=True)  # um clone do repositório, com o código
    (root / "frontend" / "package.json").write_text("{}", encoding="utf-8")
    (root / "backend" / "app").mkdir(parents=True)
    (root / "backend" / "app" / "__init__.py").write_text('__version__ = "9.9.9"\n')
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    npm = bin_dir / "npm"
    npm.write_text(
        "#!/bin/bash\n"
        'case "$*" in\n'
        '  "ci --no-audit --no-fund" | "run test:unit") exit 0 ;;\n'
        '  "run build:dist-novo")\n'
        "    mkdir -p dist.novo && echo meio > dist.novo/assets.js\n"
        '    [ "${FAKE_BUILD_FAIL:-0}" = 1 ] && { echo quebrou; exit 1; }\n'
        "    echo nova > dist.novo/index.html ;;\n"
        '  *) echo "inesperado: $*"; exit 7 ;;\n'
        "esac\n",
        encoding="utf-8",
    )
    npm.chmod(0o755)
    return root, bin_dir


def _frontend_step(root, bin_dir, tmp_path, **env):
    code = (
        f'. "{LIB / "lume.sh"}"\n'
        f'ui_init teste "{tmp_path / "logs"}"\n'
        f'lume_init "{root}"\n'
        "ui_steps 1\n"
        "lume_step_frontend\n"
        'echo "componentes=$LUME_COMPONENTS"\n'
    )
    path = f"{bin_dir}:{os.environ.get('PATH', '')}"
    return _bash(code, LANG="C.UTF-8", PATH=path, **env)


def _dist_state(root):
    frontend = root / "frontend"
    index = frontend / "dist" / "index.html"
    return (
        index.read_text(encoding="utf-8").strip() if index.exists() else None,
        sorted(p.name for p in frontend.iterdir() if p.name.startswith("dist")),
    )


@needs_bash
def test_interface_nova_so_entra_no_lugar_quando_esta_completa(tmp_path):
    root, bin_dir = _fake_project(tmp_path)
    dist = root / "frontend" / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("antiga\n", encoding="utf-8")

    failed = _frontend_step(root, bin_dir, tmp_path, FAKE_BUILD_FAIL="1")
    assert failed.returncode == 0, failed.stdout + failed.stderr
    assert "mantive a que já estava pronta" in failed.stdout
    assert _dist_state(root) == ("antiga", ["dist"])  # a compilação pela metade foi embora

    ok = _frontend_step(root, bin_dir, tmp_path)
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert _dist_state(root) == ("nova", ["dist"])


@needs_bash
def test_configuracao_fechada_na_troca_da_interface_se_recupera(tmp_path):
    root, bin_dir = _fake_project(tmp_path)
    frontend = root / "frontend"
    # A janela fechou entre "dist -> dist.anterior" e "dist.novo -> dist".
    (frontend / "dist.anterior").mkdir()
    (frontend / "dist.anterior" / "index.html").write_text("antiga\n", encoding="utf-8")
    (frontend / "dist.novo").mkdir()
    (frontend / "dist.novo" / "index.html").write_text("nova\n", encoding="utf-8")

    recovered = _bash(
        f'. "{LIB / "lume.sh"}"\nlume_init "{root}"\nlume_dist_recover\n', LANG="C.UTF-8"
    )
    assert recovered.returncode == 0, recovered.stdout + recovered.stderr
    assert _dist_state(root) == ("antiga", ["dist", "dist.novo"])  # o iniciar já abre o app

    ok = _frontend_step(root, bin_dir, tmp_path)  # a configuração seguinte termina o serviço
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert _dist_state(root) == ("nova", ["dist"])


def _release_project(tmp_path, dist=True):
    """Como o ZIP da página de versões: package.json e a interface pronta, sem frontend/src e sem
    backend/tests. O npm falso anota cada chamada: aqui ninguém deveria chamá-lo."""
    root, bin_dir = _fake_project(tmp_path)
    (root / "frontend" / "src").rmdir()
    if dist:
        (root / "frontend" / "dist").mkdir()
        (root / "frontend" / "dist" / "index.html").write_text("pronta\n", encoding="utf-8")
    calls = tmp_path / "npm-chamado"
    (bin_dir / "npm").write_text(f'#!/bin/bash\necho "$*" >> "{calls}"\nexit 7\n', encoding="utf-8")
    return root, bin_dir, calls


@needs_bash
def test_pacote_da_release_usa_a_interface_pronta_sem_compilar(tmp_path):
    # Sem frontend/src, compilar falhava e a configuração avisava que a compilação falhou.
    root, bin_dir, calls = _release_project(tmp_path)
    result = _frontend_step(root, bin_dir, tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Este pacote traz a interface pronta." in result.stdout
    assert "falhou" not in result.stdout
    assert not calls.exists()  # nem npm ci, nem testes, nem compilação
    assert _dist_state(root) == ("pronta", ["dist"])


@needs_bash
def test_pacote_sem_a_interface_pronta_para_com_o_que_fazer(tmp_path):
    root, bin_dir, calls = _release_project(tmp_path, dist=False)
    result = _frontend_step(root, bin_dir, tmp_path)
    assert result.returncode != 0
    assert "Este pacote veio sem a interface (frontend/dist)." in result.stdout
    assert "Baixe o ZIP de novo" in result.stdout
    assert not calls.exists()


@needs_bash
def test_plano_do_pacote_da_release_sem_compilar_e_sem_testes(tmp_path):
    # Sem backend/tests, o pytest sai com o código 5 e a configuração avisava "algum teste falhou".
    root, bin_dir, _calls = _release_project(tmp_path)
    code = (
        f'. "{LIB / "lume.sh"}"\n'
        f'ui_init teste "{tmp_path / "logs"}"\n'
        f'lume_init "{root}"\n'
        "LUME_TESTS=1 LUME_DIAG=0 LUME_NPM_PLANNED=1\n"
        "lume_plan_project\n"
        'lume_has_tests && echo "testes=sim" || echo "testes=nao"\n'
    )
    result = _bash(code, LANG="C.UTF-8")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "a que veio pronta no pacote" in result.stdout
    assert "não vêm neste pacote" in result.stdout
    assert "npm ci, testes e compilação" not in result.stdout
    assert "back-end e interface" not in result.stdout
    assert "testes=nao" in result.stdout

    (root / "backend" / "tests").mkdir()
    (root / "frontend" / "src").mkdir()
    full = _bash(code, LANG="C.UTF-8")  # no clone do repositório, como antes
    assert "npm ci, testes e compilação" in full.stdout
    assert "back-end e interface" in full.stdout
    assert "testes=sim" in full.stdout


def test_configuracao_so_roda_testes_que_vieram_no_pacote():
    for name in ("configurar-linux.sh", "configurar-macos.sh"):
        text = (SCRIPTS / name).read_text(encoding="utf-8")
        step = '[ "$LUME_TESTS" -eq 0 ] || ! lume_has_tests || steps="$steps lume_step_tests"'
        assert step in text
    windows = (SCRIPTS / "configurar-windows.ps1").read_text(encoding="utf-8-sig")
    assert "if ($script:Tests -and (Test-LumeHasTests)) { $steps.Add('Step-Tests') }" in windows
    assert "if (-not (Test-LumeFrontSource)) {" in windows
    ready = "if (-not $hasSource) { Write-LumeRow 'ok' 'Interface' 'a que veio pronta no pacote' }"
    assert ready in windows


@needs_powershell
def test_pacote_da_release_no_windows_sem_codigo_e_sem_testes(tmp_path):
    root = tmp_path / "projeto"
    (root / "frontend").mkdir(parents=True)
    (root / "frontend" / "package.json").write_text("{}", encoding="utf-8")
    (root / "backend").mkdir()
    script = SCRIPTS / "configurar-windows.ps1"
    names = "'Test-LumeFrontSource', 'Test-LumeHasTests'"
    probe = (
        "$ast = [System.Management.Automation.Language.Parser]::ParseFile("
        f"'{script}', [ref]$null, [ref]$null)\n"
        "$fns = $ast.FindAll({ param($n) $n -is "
        "[System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in @("
        f"{names}) }}, $true)\n"
        "foreach ($f in $fns) { Invoke-Expression $f.Extent.Text }\n"
        f"$Frontend = '{root / 'frontend'}'\n"
        f"$Backend = '{root / 'backend'}'\n"
        'Write-Output "codigo=$(Test-LumeFrontSource) testes=$(Test-LumeHasTests)"\n'
        f"New-Item -ItemType Directory -Path '{root / 'frontend' / 'src'}' | Out-Null\n"
        f"New-Item -ItemType Directory -Path '{root / 'backend' / 'tests'}' | Out-Null\n"
        'Write-Output "codigo=$(Test-LumeFrontSource) testes=$(Test-LumeHasTests)"\n'
    )
    base = [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"]
    result = subprocess.run([*base, probe], capture_output=True, text=True)  # noqa: S603
    assert result.returncode == 0, result.stdout + result.stderr
    lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
    assert lines == ["codigo=False testes=False", "codigo=True testes=True"]


def test_atalhos_usam_o_pacote_de_icones_de_cada_sistema():
    windows = (SCRIPTS / "configurar-windows.ps1").read_text(encoding="utf-8-sig")
    assert "'icones\\windows\\Lume.ico'" in windows and "IconLocation" in windows
    linux = (SCRIPTS / "configurar-linux.sh").read_text(encoding="utf-8")
    assert "lume_install_linux_icons" in linux and "Icon=$icon" in linux
    assert "apple-touch-icon" not in linux
    macos = (SCRIPTS / "configurar-macos.sh").read_text(encoding="utf-8")
    assert '"$LUME_ROOT/icones/macos/Lume.icns"' in macos and "setIconForFileOptions" in macos
    for path in (
        PROJECT_ROOT / "icones" / "windows" / "Lume.ico",
        PROJECT_ROOT / "icones" / "macos" / "Lume.icns",
        PROJECT_ROOT / "icones" / "linux" / "hicolor" / "256x256" / "apps" / "lume.png",
    ):
        assert path.is_file(), path


@needs_bash
def test_icones_do_linux_vao_para_o_tema_do_usuario(tmp_path):
    data_home = tmp_path / "share"
    theme = data_home / "icons" / "hicolor"
    theme.mkdir(parents=True)
    (theme / "icon-theme.cache").write_bytes(b"velho")  # um cache que precisa ser refeito
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "gtk-update-icon-cache"
    fake.write_text(f'#!/bin/bash\necho "$@" > "{tmp_path}/cache-args"\n', encoding="utf-8")
    fake.chmod(0o755)
    code = (
        f'. "{LIB / "lume.sh"}"\n'
        f'lume_init "{PROJECT_ROOT}"\n'
        'lume_install_linux_icons && echo "instalou"\n'
    )
    path = f"{bin_dir}:{os.environ.get('PATH', '')}"
    result = _bash(code, LANG="C.UTF-8", PATH=path, XDG_DATA_HOME=str(data_home))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "instalou" in result.stdout
    source = PROJECT_ROOT / "icones" / "linux" / "hicolor"
    copied = sorted(p.relative_to(source) for p in source.rglob("*") if p.is_file())
    assert len(copied) == 12
    for rel in copied:
        assert (theme / rel).read_bytes() == (source / rel).read_bytes(), rel
    assert (tmp_path / "cache-args").read_text().split() == ["-q", "-f", "-t", str(theme)]
    assert not list(theme.rglob("*.ui-tmp"))

    # Sem como gravar (a pasta é um arquivo): devolve 1, e o atalho aponta direto para o PNG.
    blocked = tmp_path / "bloqueado"
    blocked.write_text("não é pasta", encoding="utf-8")
    failed = _bash(code, LANG="C.UTF-8", PATH=path, XDG_DATA_HOME=str(blocked))
    assert failed.returncode == 1 and "instalou" not in failed.stdout


# ---------------------------------------------------------------------------------------------
# PowerShell: sintaxe e comportamento (Windows)
# ---------------------------------------------------------------------------------------------


def _powershell(code: str) -> subprocess.CompletedProcess[str]:
    # Como o .bat chama: com a política de execução padrão do Windows (Restricted), carregar a
    # biblioteca ui.ps1 com "." falhava no terminal de quem roda os testes.
    return subprocess.run(  # noqa: S603
        [
            POWERSHELL,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            code,
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdin=subprocess.DEVNULL,
        timeout=120,
    )


@needs_powershell
@pytest.mark.parametrize("path", PS1, ids=lambda p: p.name)
def test_sintaxe_e_acentos_no_windows_powershell(path):
    # O mesmo leitor que roda o script (Windows PowerShell 5.1, chamado pelo .bat).
    language = "System.Management.Automation.Language"
    top_param = re.search(r"(?m)^param\(", path.read_text(encoding="utf-8-sig")) is not None
    script = (
        "$t = $null; $e = $null; "
        f"$ast = [{language}.Parser]::ParseFile('{path}', [ref]$t, [ref]$e); "
        "if ($e.Count) { $e | ForEach-Object { $_.ToString() }; exit 1 }; "
        # Script com param() no topo: o PowerShell precisa lê-lo como o bloco de parâmetros.
        + ("if (-not $ast.ParamBlock) { 'param() fora do lugar'; exit 3 }; " if top_param else "")
        + f"$s = $ast.FindAll({{ $args[0] -is [{language}.StringConstantExpressionAst] }}, $true); "
        "if (-not ($s | Where-Object { $_.Value -match 'não' })) { 'acentos lidos errado'; exit 2 }"
    )
    result = _powershell(script)
    assert result.returncode == 0, result.stdout + result.stderr


@needs_powershell
def test_configuracao_windows_ajuda_e_opcao_desconhecida():
    script = SCRIPTS / "configurar-windows.ps1"
    base = [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]
    ok = subprocess.run([*base, str(script), "-Ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert "-Diagnostico" in ok.stdout
    bad = subprocess.run([*base, str(script), "xpto"], capture_output=True, text=True)  # noqa: S603
    assert bad.returncode == 2, bad.stdout + bad.stderr


@needs_powershell
def test_abrir_no_windows_ajuda_e_opcao_desconhecida():
    script = SCRIPTS / "iniciar-windows.ps1"
    base = [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]
    ok = subprocess.run([*base, str(script), "-Ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert "-SemNavegador" in ok.stdout
    # Uma palavra solta cai em -Porta (script simples): sai como opção desconhecida, código 2,
    # e não como erro de conversão do PowerShell (código 1).
    for args in (["xpto"], ["-Porta", "abc"], ["-Porta", "0"], ["-Porta", "70000"], ["-Ajuda2"]):
        bad = subprocess.run(  # noqa: S603
            [*base, str(script), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        assert bad.returncode == 2, f"{args}: {bad.stdout}{bad.stderr}"
        # Só a parte sem acento: a saída não depende da página de código do console.
        assert "desconhecida" in bad.stdout, args


@needs_powershell
def test_backup_no_windows_ajuda_e_opcao_desconhecida():
    script = SCRIPTS / "backup-windows.ps1"
    base = [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]
    ok = subprocess.run([*base, str(script), "-Ajuda"], capture_output=True, text=True)  # noqa: S603
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert "-Destino" in ok.stdout
    bad = subprocess.run([*base, str(script), "xpto"], capture_output=True, text=True)  # noqa: S603
    assert bad.returncode == 2, bad.stdout + bad.stderr


@needs_powershell
def test_ui_ps1_roda_sem_terminal(tmp_path):
    # $c e $g de propósito: no PowerShell, maiúsculas não contam, e a biblioteca já guardou as
    # cores em $script:C (o script que usasse $c apagava as cores no meio da configuração).
    lib = LIB / "ui.ps1"
    result = _powershell(
        "$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest; "
        f". '{lib}'; Initialize-Ui -Name 'teste' -LogDir '{tmp_path}'; $g = 'x'; "
        "Show-UiBanner 'Lume' 'teste'; Set-UiSteps 2; Write-UiStep 'Primeira'; "
        "Write-UiOk 'pronto'; Write-UiWarn 'cuidado'; "
        "$c = Invoke-UiRun 'Eco' 'cmd.exe' @('/c', 'echo linha-ok'); \"codigo=$c\"; "
        "$c = Invoke-UiRun 'Falha' 'cmd.exe' @('/c', 'echo linha-erro & exit 3'); \"codigo=$c\"; "
        "if (Read-UiConfirm 'Continuar?' 's') { 'SIM' } else { 'NAO' }; "
        "\"versao=$(Get-UiVersion 'git version 2.47.1.windows.2')\"; "
        "$code = Invoke-UiMain { Stop-UiWithError 'quebrou' 'arrume' }; \"saida=$code\"; "
        f"Write-UiFile -Path '{tmp_path / 'a.txt'}' -Value 'um'; "
        f"Write-UiFile -Path '{tmp_path / 'a.txt'}' -Value 'dois'; "
        f"\"arquivo=$([IO.File]::ReadAllText('{tmp_path / 'a.txt'}'))\""
    )
    assert result.returncode == 0, result.stdout + result.stderr
    out = result.stdout
    assert "codigo=0" in out and "codigo=3" in out
    assert "NAO" in out and "versao=2.47.1" in out and "saida=1" in out
    assert "quebrou" in out and "arrume" in out
    assert "arquivo=dois" in out and not list(tmp_path.glob("*.ui-tmp"))
    log = next(tmp_path.glob("teste_*.log")).read_text(encoding="utf-8")
    assert "linha-ok" in log and "linha-erro" in log
