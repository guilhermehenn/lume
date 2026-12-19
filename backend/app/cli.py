"""Ferramentas de manutenção.

Uso (a partir de backend/):
    uv run python -m app.cli setup              prepara pastas, .env, banco e backup
    uv run python -m app.cli doctor             verifica se está tudo saudável
    uv run python -m app.cli info               mostra caminhos e configurações
    uv run python -m app.cli backup             cria um backup agora
    uv run python -m app.cli backup --todos     backup do banco interno e de todos os cofres
    uv run python -m app.cli pacote --destino D um .zip verificado com tudo, para fora do computador
    uv run python -m app.cli verificar-backups  confere os backups que existem (não muda nada)
    uv run python -m app.cli backups            lista os backups
    uv run python -m app.cli restore --latest   restaura o backup mais recente
    uv run python -m app.cli restore ARQUIVO    restaura um backup específico
    uv run python -m app.cli cofres             lista os cofres
    uv run python -m app.cli redefinir-senha --cofre ID   nova senha para um cofre (app fechado)
    uv run python -m app.cli aberto             diz se o app está aberto (código 3 se estiver)

    backup, backups e restore aceitam --cofre ID para trabalhar com um cofre.
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
import tempfile
from datetime import datetime
from pathlib import Path

from app import __version__
from app.core.config import PROJECT_ROOT, ConfigError, ensure_env_file, get_settings

MIN_PYTHON = (3, 13)
MIN_SQLITE = (3, 35, 0)


def _line(state: str, text: str) -> None:
    print(f"  [{state:^5}] {text}")


def _size(num: int) -> str:
    value = float(num)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024 or unit == "GB":
            return f"{value:.0f} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1024
    return f"{num} B"


# Código de saída quando o app (ou outra janela do Lume) está usando a pasta de dados.
EXIT_IN_USE = 3


def _browser_url(port: int | None) -> str:
    """O endereço que a pessoa abre no navegador (lume.localhost, ou 127.0.0.1 no Safari)."""
    from app.core import address

    return address.url_for(address.browser_host(get_settings()), port or get_settings().port)


def _in_use(action: str) -> int:
    from app.core.instance import published_port
    from app.launcher import is_app_running

    port = published_port(get_settings().data_dir)
    if port is not None and is_app_running(port, timeout=0.5):
        url = _browser_url(port)
        print(f"  O Lume está aberto em {url}. Feche a janela dele antes de {action}.")
    else:
        print(f"  Outra janela do Lume está usando a pasta de dados. Feche-a antes de {action}.")
    return EXIT_IN_USE


def cmd_in_use(_args: argparse.Namespace) -> int:
    from app.core.instance import is_in_use

    if is_in_use(get_settings().data_dir):
        return _in_use("continuar")
    print("  O Lume está fechado.")
    return 0


def cmd_setup(_args: argparse.Namespace) -> int:
    if ensure_env_file():
        print("  .env criado a partir do .env.example")
    from app.core.instance import InstanceLock

    with InstanceLock(get_settings().data_dir) as lock:
        if not lock.acquire():
            return _in_use("rodar a configuração")
        return _setup()


def _setup() -> int:
    from app.bootstrap import StartupError, prepare
    from app.core import paths

    try:
        report = prepare(run_backup=True)
    except StartupError as exc:
        print(f"  ERRO: {exc}", file=sys.stderr)
        return 1
    settings = get_settings()
    print(f"  Pasta de dados: {settings.data_dir}")
    state = "criado agora" if report.created_db else "já existia"
    print(f"  Banco:          {report.db_path} ({state})")
    print(f"  Backups:        {paths.backups_dir()}")
    if report.migrated:
        print("  Esquema do banco atualizado (migrations aplicadas).")
    if report.daily_backup:
        print(f"  Backup do dia:  {report.daily_backup.path.name}")
    if report.vaults:
        problems = [v for v in report.vaults if v.status in ("damaged", "too-new")]
        print(f"  Cofres:         {len(report.vaults)} ({len(problems)} com problema)")
        for v in problems:
            print(f"    {v.vault_id}: {v.message}")
    return 0


def cmd_info(_args: argparse.Namespace) -> int:
    from app.core import paths

    s = get_settings()
    print(f"  App:            {s.display_name} {__version__} (id: {s.app_name})")
    print(f"  Projeto:        {PROJECT_ROOT}")
    print(f"  Endereço:       {_browser_url(s.port)}")
    print(f"  Pasta de dados: {s.data_dir}")
    print(f"  Banco:          {paths.db_file()}")
    print(f"  Backups:        {paths.backups_dir()}")
    print(f"  Cópia extra:    {s.backup_extra_dir or 'desativada'}")
    print(f"  Retenção:       {s.backup_keep_daily} diários + {s.backup_keep_weekly} semanais")
    print(f"  Logs:           {paths.logs_dir()}")
    return 0


def _vault_target(args: argparse.Namespace):  # noqa: ANN202 - (Path, Path, Path | None) | None
    """Para --cofre: (arquivo do cofre, pasta de backups, cópia extra). None sem --cofre."""
    ident = getattr(args, "cofre", None)
    if not ident:
        return None
    from app.vaults import maintenance, registry

    matches = [
        v
        for v in registry.list_vaults()
        if v.id == ident or v.id.startswith(ident) or v.name.lower() == ident.lower()
    ]
    if len(matches) != 1:
        raise SystemExit(
            f"  Cofre não encontrado ou ambíguo: {ident}."
            " Veja a lista com: uv run python -m app.cli cofres"
        )
    vault_id = matches[0].id
    return (
        registry.vaults_dir() / f"{vault_id}.db",
        registry.vault_backups_dir(vault_id),
        maintenance._extra(vault_id),
    )


def _when(moment: datetime, now: datetime | None = None) -> str:
    """ "hoje às 08:30", "ontem às 21:10" ou "há 9 dias (29/11/2026)"."""
    now = now or datetime.now()
    days = (now.date() - moment.date()).days
    if days <= 0:
        return f"hoje às {moment:%H:%M}"
    if days == 1:
        return f"ontem às {moment:%H:%M}"
    return f"há {days} dias ({moment:%d/%m/%Y})"


def _internal_db_ready() -> bool:
    from app.core import paths

    db = paths.db_file()
    return db.is_file() and db.stat().st_size > 0


def _backup_all() -> int:
    """Backup verificado do banco interno e de cada cofre (o que o script de backup chama)."""
    from app.services import backup
    from app.vaults import maintenance, registry

    failures = 0
    copied = 0
    if _internal_db_ready():
        try:
            info = backup.create_backup("manual")
        except backup.BackupError as exc:
            failures += 1
            _line("falha", f"Banco interno: {exc}")
        else:
            if info is not None:
                copied += 1
                _line("ok", f"Banco interno: copiado e verificado ({_size(info.size_bytes)})")
    vaults = registry.list_vaults()
    for vault in vaults:
        owner = f" ({vault.owner_first_name})" if vault.owner_first_name else ""
        label = f'Cofre "{vault.name}"{owner}'
        try:
            info = backup.create_backup(
                "manual",
                db_path=registry.vaults_dir() / f"{vault.id}.db",
                backups_dir=registry.vault_backups_dir(vault.id),
                extra_dir=maintenance._extra(vault.id),
            )
        except backup.BackupError as exc:
            failures += 1
            _line("falha", f"{label}: {exc}")
            continue
        if info is not None:
            copied += 1
            _line("ok", f"{label}: copiado e verificado ({_size(info.size_bytes)})")
    if not vaults:
        _line("aviso", "Ainda não há cofres: crie o primeiro no Lume.")
    settings = get_settings()
    if copied and settings.backup_extra_dir is not None:
        _line("info", f"Cópia extra também em {settings.backup_extra_dir}")
    _line("info", f"Pasta dos backups: {settings.data_dir / 'backups'}")
    return 1 if failures else 0


def cmd_backup(args: argparse.Namespace) -> int:
    from app.services import backup

    if args.todos:
        return _backup_all()
    target = _vault_target(args)
    try:
        if target:
            info = backup.create_backup(
                "manual", db_path=target[0], backups_dir=target[1], extra_dir=target[2]
            )
        else:
            info = backup.create_backup("manual")
    except backup.BackupError as exc:
        print(f"  ERRO: {exc}", file=sys.stderr)
        return 1
    if info is None:
        print("  Ainda não há banco de dados para copiar.")
        return 0
    print(f"  Backup criado: {info.path} ({_size(info.size_bytes)})")
    return 0


def cmd_backups(args: argparse.Namespace) -> int:
    from app.services import backup

    target = _vault_target(args)
    items = backup.list_backups(target[1] if target else None)
    if not items:
        print("  Nenhum backup ainda.")
        return 0
    for b in items:
        when = b.created_at.strftime("%d/%m/%Y %H:%M:%S")
        print(f"  {when}  {b.reason:<14} {_size(b.size_bytes):>9}  {b.path.name}")
    return 0


def cmd_package(args: argparse.Namespace) -> int:
    from app.services import package

    try:
        result = package.build_package(Path(args.destino))
    except package.PackageError as exc:
        _line("falha", str(exc))
        return 1
    for item in result.items:
        _line("ok", f"{item.label}: {_size(item.size_bytes)}, verificado")
    for failure in result.failures:
        _line("falha", f"Ficou de fora: {failure}")
    _line("ok", "Pacote conferido: o zip, o SHA-256 e a integridade de cada banco")
    _line("ok", f"Pacote salvo: {result.path} ({_size(result.size_bytes)})")
    _line("info", "O pacote não é criptografado: guarde-o num lugar só seu.")
    # 3: o pacote foi salvo, mas algum cofre ficou de fora (o script mostra como aviso).
    return 3 if result.failures else 0


def cmd_check_backups(args: argparse.Namespace) -> int:
    """Confere os backups que existem, sem mudar nada."""
    from app.core import paths
    from app.services import backup
    from app.vaults import registry

    now = datetime.now()
    failures = 0
    groups: list[tuple[str, Path]] = []
    if _internal_db_ready():
        groups.append(("Banco interno", paths.backups_dir()))
    vaults = registry.list_vaults()
    for vault in vaults:
        owner = f" ({vault.owner_first_name})" if vault.owner_first_name else ""
        groups.append((f'Cofre "{vault.name}"{owner}', registry.vault_backups_dir(vault.id)))
    if not vaults:
        _line("aviso", "Ainda não há cofres: crie o primeiro no Lume.")
    for label, folder in groups:
        items = backup.list_backups(folder)
        if not items:
            _line(
                "aviso", f"{label}: nenhum backup ainda (o Lume faz um ao abrir, uma vez por dia)"
            )
            continue
        latest = items[0]
        total = sum(b.size_bytes for b in items)
        status = backup.check_integrity(latest.path, quick=True)
        when = _when(latest.created_at, now)
        count = f"{len(items)} backup{'s' if len(items) != 1 else ''} ({_size(total)})"
        if status != "ok":
            failures += 1
            _line(
                "falha",
                f"{label}: o backup mais recente ({latest.path.name}) não passou na verificação:"
                f" {status}",
            )
        elif (now.date() - latest.created_at.date()).days > args.dias:
            _line(
                "aviso",
                f"{label}: {count}, mas o mais recente é de {when}. O Lume faz um por dia ao "
                "abrir; faça um backup agora.",
            )
        else:
            _line("ok", f"{label}: {count}, o mais recente {when}, íntegro")
    extra = get_settings().backup_extra_dir
    if extra is None:
        _line(
            "info",
            "Cópia extra fora do computador: desativada (LUME_BACKUP_EXTRA_DIR no .env). "
            "Um pacote num pendrive ou numa pasta da nuvem também serve.",
        )
    elif not extra.is_dir():
        _line("aviso", f"A cópia extra está configurada, mas a pasta não está acessível: {extra}")
    else:
        copies = sum(1 for p in extra.rglob("*.db") if backup.parse_backup_name(p))
        _line("ok", f"Cópia extra em {extra}: {copies} arquivo{'s' if copies != 1 else ''}")
    return 1 if failures else 0


def cmd_vaults(_args: argparse.Namespace) -> int:
    from app.vaults import registry

    items = registry.list_vaults()
    if not items:
        print("  Nenhum cofre ainda. Crie o primeiro na tela inicial do Lume.")
        return 0
    for v in items:
        owner = f"{v.owner_first_name} {v.owner_last_name}".strip() or "?"
        state = {
            "ok": "",
            "needs-update": " (será atualizado)",
            "too-new": " (versão mais nova)",
            "error": " (ILEGÍVEL)",
        }
        print(
            f"  {v.id}  {v.name:<24} {owner:<24} {v.entries:>6} lançamentos"
            f"{state.get(v.status, '')}"
        )
    print(f"\n  Pasta: {registry.vaults_dir()}")
    return 0


#: Mensagem de cada regra da senha, como na tela (`create.errors.password*`). São só textos fixos:
#: nada que a pessoa digitou vai para a tela.
_RULE_MESSAGES = {
    "weak-password-short": "A senha precisa ter pelo menos 8 caracteres.",
    "weak-password-long": "Senha longa demais (máximo de 200 caracteres).",
    "weak-password-spaces": "A senha não pode começar nem terminar com espaço.",
}
_RESET_FAILED = (
    "Não deu para trocar a senha. Confira se o Lume está fechado e se há espaço no disco, e rode"
    " de novo."
)
_BACKUP_FAILED = (
    "Não deu para fazer o backup do cofre antes de trocar a senha. Confira o espaço no disco e a"
    " pasta de backups (app.cli info), e rode de novo."
)


def cmd_reset_password(args: argparse.Namespace) -> int:
    from app.core.instance import InstanceLock

    with InstanceLock(get_settings().data_dir) as lock:
        if not lock.acquire():
            return _in_use("trocar a senha")
        return _reset_password(args)


def _reset_password(args: argparse.Namespace) -> int:
    import getpass

    from app.services import backup
    from app.vaults import registry, service

    target = _vault_target(args)
    assert target is not None  # noqa: S101 - --cofre é obrigatório neste comando
    vault_id = target[0].stem
    summary = registry.summary(target[0])
    print(f"  Cofre: {summary.name} ({summary.owner_first_name} · {summary.email_hint})")
    print("  A senha do e-mail de envio (se houver) precisará ser digitada de novo em Minha conta.")
    if args.senha is not None:
        new = args.senha
    else:
        if not sys.stdin.isatty():
            print("  Rode num terminal interativo ou use --senha.")
            return 1
        new = getpass.getpass("  Nova senha: ")
        # A regra antes de pedir de novo: antes, a senha fraca só era recusada depois de repetida.
        problem = _rule_problem(new)
        if problem:
            print(f"  ERRO: {problem} Nada foi alterado.", file=sys.stderr)
            return 1
        if getpass.getpass("  Repita a nova senha: ") != new:
            print("  As senhas não conferem. Nada foi alterado.")
            return 1
    try:
        service.reset_password_offline(vault_id, new)
    except Exception as exc:  # noqa: BLE001 - mensagem amigável para qualquer falha
        # Uma mensagem por regra (as mesmas da tela): antes, espaço nas pontas e senha longa demais
        # também diziam "pelo menos 8 caracteres". Nunca o texto da exceção: ela vem de onde a
        # senha passou.
        msg = _rule_message(getattr(exc, "code", ""))
        if not msg:
            msg = _BACKUP_FAILED if isinstance(exc, backup.BackupError) else _RESET_FAILED
        print(f"  ERRO: {msg} Nada foi alterado.", file=sys.stderr)
        return 1
    print("  Senha trocada. Um backup do cofre foi feito antes.")
    # A chave do cofre é outra: o código de recuperação antigo deixou de valer.
    print("  O código de recuperação antigo não vale mais: gere outro em Minha conta.")
    return 0


def _rule_problem(candidate: str) -> str:
    """A mensagem da regra que a nova senha não cumpre ("" se ela serve)."""
    from app.vaults import registry

    try:
        registry.validate_password(candidate)
    except registry.RegistryError as exc:
        return _rule_message(exc.code) or "A senha não segue as regras."
    return ""


def _rule_message(code: str) -> str:
    """A mensagem fixa de uma regra da senha ("" se o código não é de uma regra).

    Só textos de _RULE_MESSAGES vão para a tela, nunca o texto de uma exceção: ela vem de onde a
    senha passou e poderia trazer a própria senha.
    """
    for rule, message in _RULE_MESSAGES.items():
        if code == rule:
            return message
    return ""


def cmd_restore(args: argparse.Namespace) -> int:
    from app.core.instance import InstanceLock

    with InstanceLock(get_settings().data_dir) as lock:
        if not lock.acquire():
            return _in_use("restaurar um backup")
        return _restore(args)


def _restore(args: argparse.Namespace) -> int:
    from app.services import backup

    target = _vault_target(args)
    folder = target[1] if target else None
    if args.latest:
        items = backup.list_backups(folder)
        if not items:
            print("  Nenhum backup encontrado.")
            return 1
        chosen = items[0].path
    else:
        try:
            chosen = backup.resolve_backup(args.arquivo, folder)
        except backup.BackupError as exc:
            print(f"  ERRO: {exc}", file=sys.stderr)
            return 1

    print(f"  Backup escolhido: {chosen.name}")
    print("  O banco atual será salvo antes como backup 'pre-restore'.")
    if not args.yes:
        if not sys.stdin.isatty():
            print("  Use --yes para confirmar em modo não interativo.")
            return 1
        answer = input("  Confirmar restauração? Digite SIM: ").strip().upper()
        if answer != "SIM":
            print("  Cancelado. Nada foi alterado.")
            return 1

    db_module = sys.modules.get("app.data.db")
    if db_module is not None:  # fecha conexões abertas antes de sobrescrever o banco
        db_module.reset_engine()
    try:
        if target:
            safety = backup.restore_backup(
                chosen, db_path=target[0], backups_dir=target[1], extra_dir=target[2]
            )
        else:
            safety = backup.restore_backup(chosen)
    except backup.BackupError as exc:
        print(f"  ERRO: {exc}", file=sys.stderr)
        return 1
    if isinstance(safety, Path):
        print(f"  O arquivo danificado foi guardado como está em: {safety.name}")
    elif safety:
        print(f"  Estado anterior salvo em: {safety.path.name}")
    print("  Restauração concluída.")
    return 0


def cmd_doctor(_args: argparse.Namespace) -> int:
    from app.core import paths
    from app.core.instance import is_in_use, published_port
    from app.launcher import is_app_running, is_port_free
    from app.services import backup

    failures = 0
    s = get_settings()

    if sys.version_info[:2] >= MIN_PYTHON:
        _line("ok", f"Python {sys.version.split()[0]}")
    else:
        failures += 1
        _line("falha", f"Python {sys.version.split()[0]} (precisa de 3.13+)")

    sqlite_version = tuple(int(p) for p in sqlite3.sqlite_version.split("."))
    if sqlite_version >= MIN_SQLITE:
        _line("ok", f"SQLite {sqlite3.sqlite_version}")
    else:
        failures += 1
        _line("falha", f"SQLite {sqlite3.sqlite_version} (precisa de 3.35+)")

    try:
        paths.ensure_dirs()
        with tempfile.NamedTemporaryFile(dir=s.data_dir, prefix=".write-test-", delete=True):
            pass
        _line("ok", f"Pasta de dados gravável: {s.data_dir}")
    except OSError as exc:
        failures += 1
        _line("falha", f"Não consigo gravar na pasta de dados: {exc}")

    db = paths.db_file()
    if db.exists():
        status = backup.check_integrity(db)
        if status == "ok":
            _line("ok", "Banco íntegro (integrity_check)")
        else:
            failures += 1
            _line("falha", f"Banco com problema: {status}")
        from app.data import migrate
        from app.data.db import get_engine

        with get_engine().connect() as conn:
            mode = conn.exec_driver_sql("PRAGMA journal_mode").scalar()
            fks = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()
        _line("ok" if mode == "wal" else "aviso", f"Modo do diário: {mode}")
        if fks:
            _line("ok", "Chaves estrangeiras ativas")
        else:
            failures += 1
            _line("falha", "Chaves estrangeiras desligadas")
        if migrate.is_pending():
            _line("aviso", "Há migrations pendentes (serão aplicadas ao iniciar o app)")
        else:
            _line("ok", f"Esquema do banco atualizado (revisão {migrate.current_revision()})")
    else:
        _line("aviso", "Banco ainda não criado (rode o setup ou inicie o app)")

    items = backup.list_backups()
    if items:
        age_days = (datetime.now() - items[0].created_at).days
        state = "ok" if age_days <= 1 else "aviso"
        _line(state, f"{len(items)} backup(s); o mais recente tem {age_days} dia(s)")
    else:
        _line("aviso", "Nenhum backup ainda")

    if s.backup_extra_dir:
        writable = s.backup_extra_dir.is_dir() and os.access(s.backup_extra_dir, os.W_OK)
        _line("ok" if writable else "aviso", f"Cópia extra de backup: {s.backup_extra_dir}")

    if is_in_use(s.data_dir):
        port = published_port(s.data_dir)
        running = port is not None and is_app_running(port, timeout=0.5)
        state = f"App aberto em {_browser_url(port)}" if running else "Pasta de dados em uso"
        _line("info", state)
    elif is_port_free(s.port):
        _line("ok", f"Porta {s.port} livre")
    else:
        _line("aviso", f"Porta {s.port} ocupada por outro programa (o app usará a próxima livre)")

    dist = PROJECT_ROOT / "frontend" / "dist" / "index.html"
    front = "Front-end compilado encontrado" if dist.is_file() else "Front-end ainda não criado"
    _line("info", front)

    print()
    print("  Tudo certo." if failures == 0 else f"  {failures} problema(s) encontrado(s).")
    return 0 if failures == 0 else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="Manutenção do app.")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("setup", help="prepara pastas, .env, banco e backup").set_defaults(fn=cmd_setup)
    sub.add_parser("aberto", help="diz se o app está aberto (código 3)").set_defaults(fn=cmd_in_use)
    sub.add_parser("doctor", help="verifica se está tudo saudável").set_defaults(fn=cmd_doctor)
    sub.add_parser("info", help="mostra caminhos e configurações").set_defaults(fn=cmd_info)
    backup_cmd = sub.add_parser("backup", help="cria um backup agora")
    backup_target = backup_cmd.add_mutually_exclusive_group()
    backup_target.add_argument("--cofre", help="id ou nome do cofre")
    backup_target.add_argument(
        "--todos", action="store_true", help="o banco interno e todos os cofres"
    )
    backup_cmd.set_defaults(fn=cmd_backup)
    package_cmd = sub.add_parser(
        "pacote", help="um .zip verificado com todos os cofres, para guardar fora do computador"
    )
    package_cmd.add_argument("--destino", required=True, help="pasta onde salvar o .zip")
    package_cmd.set_defaults(fn=cmd_package)
    check_cmd = sub.add_parser("verificar-backups", help="confere os backups (não muda nada)")
    check_cmd.add_argument(
        "--dias", type=int, default=7, help="avisa se o mais recente for mais velho (padrão: 7)"
    )
    check_cmd.set_defaults(fn=cmd_check_backups)
    backups_cmd = sub.add_parser("backups", help="lista os backups")
    backups_cmd.add_argument("--cofre", help="id ou nome do cofre")
    backups_cmd.set_defaults(fn=cmd_backups)
    sub.add_parser("cofres", help="lista os cofres").set_defaults(fn=cmd_vaults)
    reset = sub.add_parser("redefinir-senha", help="nova senha para um cofre (com o app fechado)")
    reset.add_argument("--cofre", required=True, help="id ou nome do cofre")
    reset.add_argument(
        "--senha", help="nova senha (sem perguntar; evite, fica no histórico do terminal)"
    )
    reset.set_defaults(fn=cmd_reset_password)
    restore = sub.add_parser("restore", help="restaura um backup (com o app fechado)")
    target = restore.add_mutually_exclusive_group(required=True)
    target.add_argument("arquivo", nargs="?", help="nome do arquivo de backup ou caminho completo")
    target.add_argument("--latest", action="store_true", help="usa o backup mais recente")
    restore.add_argument("--yes", action="store_true", help="não pede confirmação")
    restore.add_argument("--cofre", help="id ou nome do cofre")
    restore.set_defaults(fn=cmd_restore)

    args = parser.parse_args(argv)
    try:
        return args.fn(args)
    except ConfigError as exc:
        print(f"Erro de configuração: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
