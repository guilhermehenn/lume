"""Envio de e-mail pela conta do próprio usuário (SMTP), com anexos.

O Lume não tem servidor de e-mail: usa a conta que a pessoa configurar (Gmail,
Outlook, Yahoo, iCloud ou outra), normalmente com uma "senha de app". A conexão
é sempre cifrada (STARTTLS ou SSL); sem cifra só para servidores no próprio computador.
"""

from __future__ import annotations

import ipaddress
import logging
import re
import smtplib
import socket
import ssl
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

log = logging.getLogger(__name__)

Security = str  # "starttls" | "ssl" | "none"

PRESETS: dict[str, tuple[str, int, Security]] = {
    "gmail": ("smtp.gmail.com", 587, "starttls"),
    "outlook": ("smtp-mail.outlook.com", 587, "starttls"),
    "office365": ("smtp.office365.com", 587, "starttls"),
    "yahoo": ("smtp.mail.yahoo.com", 465, "ssl"),
    "icloud": ("smtp.mail.me.com", 587, "starttls"),
}
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
#: Nome de servidor (letras, números e hífen entre pontos). Com ":", é IPv6 (veja `_is_host`).
_HOST_RE = re.compile(
    r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$",
    # Só ASCII: com IGNORECASE, o Python casa "ſ" com "s" e "ı" com "i" ("ſmtp.x.com" passava).
    re.IGNORECASE | re.ASCII,
)


def _is_host(value: str) -> bool:
    """Como `isHost` em `frontend/src/app/accountRules.ts` (os dois testes usam a mesma lista)."""
    if ":" not in value:
        return bool(_HOST_RE.match(value))
    # Um IPv6 de verdade ("::1", "fe80::1"): antes, qualquer mistura de ":", "." e hexadecimal
    # passava (":", "1.2.3:"), e o erro só aparecia no envio, como "não foi possível conectar".
    # Sem zona ("fe80::1%eth0"), que a tela também não aceita.
    if not re.fullmatch(r"[0-9a-f:.]+", value, re.IGNORECASE | re.ASCII):
        return False
    try:
        ipaddress.IPv6Address(value)
    except ValueError:
        return False
    return True


#: Soma dos anexos de um e-mail. Codificados (base64) eles crescem cerca de 37%: 15 MB viram uns
#: 20 MB, abaixo dos 25 MB por mensagem do Gmail e do Yahoo. O navegador usa o mesmo número
#: (MAIL_MAX_BYTES em frontend/src/app/mail.ts) para nem enviar um arquivo maior.
MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024


class MailError(Exception):
    """Falha no envio. ``code``: auth, connect, tls, timeout, rejected, config, too-big, other."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class MailConfig:
    host: str
    port: int
    security: Security
    username: str
    password: str
    from_address: str
    from_name: str = ""

    def validate(self) -> None:
        # Só o nome do servidor (ou um IP): nada de "smtp://", espaços, barras ou porta junto.
        if not _is_host(self.host or "") or not (0 < self.port < 65536):
            raise MailError("config", "Servidor ou porta inválidos.")
        if self.security not in ("starttls", "ssl", "none"):
            raise MailError("config", "Tipo de segurança inválido.")
        if self.security == "none" and self.host.lower() not in LOCAL_HOSTS:
            raise MailError(
                "config", "Envio sem criptografia só é permitido para um servidor neste computador."
            )
        # Pela API, um usuário com quebra de linha era salvo, e o envio dava erro 500.
        if any(unicodedata.category(ch) == "Cc" for ch in self.username + self.from_name):
            raise MailError("config", "Usuário inválido.")


@dataclass(frozen=True)
class Attachment:
    filename: str
    content_type: str
    data: bytes


@dataclass
class Outgoing:
    to: str
    subject: str
    text: str
    html: str | None = None
    attachments: list[Attachment] = field(default_factory=list)


def build_message(config: MailConfig, mail: Outgoing) -> EmailMessage:
    message = EmailMessage()
    message["From"] = formataddr((config.from_name or "Lume", config.from_address))
    message["To"] = mail.to
    message["Subject"] = mail.subject
    message["Date"] = formatdate(localtime=True)
    message["Message-ID"] = make_msgid(domain="lume.local")
    message["X-Mailer"] = "Lume"
    message.set_content(mail.text)
    if mail.html:
        message.add_alternative(mail.html, subtype="html")
    total = 0
    for item in mail.attachments:
        total += len(item.data)
        if total > MAX_ATTACHMENTS_BYTES:
            raise MailError("too-big", "Os anexos passam de 15 MB.")
        maintype, _, subtype = item.content_type.partition("/")
        message.add_attachment(
            item.data,
            maintype=maintype or "application",
            subtype=subtype or "octet-stream",
            filename=item.filename,
        )
    return message


SmtpFactory = Callable[..., smtplib.SMTP]


def send(
    config: MailConfig,
    mail: Outgoing,
    *,
    timeout: float = 20,
    smtp: SmtpFactory | None = None,
    smtp_ssl: SmtpFactory | None = None,
) -> None:
    """Envia ou lança ``MailError`` com um código que a interface traduz."""
    config.validate()
    try:
        message = build_message(config, mail)
    except UnicodeEncodeError as exc:
        # Remetente com acento (o e-mail do dono pode ter): o cabeçalho não se monta, e era um
        # erro 500 ("Não deu para enviar").
        raise MailError("rejected", "O servidor recusou a mensagem.") from exc
    context = ssl.create_default_context()
    smtp = smtp or smtplib.SMTP
    smtp_ssl = smtp_ssl or smtplib.SMTP_SSL
    try:
        if config.security == "ssl":
            client = smtp_ssl(config.host, config.port, timeout=timeout, context=context)
        else:
            client = smtp(config.host, config.port, timeout=timeout)
        with client:
            client.ehlo()
            if config.security == "starttls":
                client.starttls(context=context)
                client.ehlo()
            if config.username and config.password:
                try:
                    client.login(config.username, config.password)
                except UnicodeEncodeError as exc:
                    # O SMTP só manda usuário e senha sem acento: era um erro 500 ("Não deu para
                    # enviar") em vez de dizer que o servidor não aceita o usuário ou a senha.
                    raise MailError("auth", "O servidor recusou o usuário ou a senha.") from exc
            try:
                client.send_message(message)
            except smtplib.SMTPNotSupportedError as exc:
                # E-mail com acento num servidor sem SMTPUTF8: não é a conexão segura que falhou.
                raise MailError("rejected", "O servidor recusou a mensagem.") from exc
    except MailError:
        raise
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("auth", "O servidor recusou o usuário ou a senha.") from exc
    except (smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused, smtplib.SMTPDataError) as exc:
        raise MailError("rejected", "O servidor recusou a mensagem.") from exc
    except (ssl.SSLError, smtplib.SMTPNotSupportedError) as exc:
        raise MailError("tls", "Não foi possível abrir uma conexão segura.") from exc
    except TimeoutError as exc:
        raise MailError("timeout", "O servidor demorou demais para responder.") from exc
    except (
        smtplib.SMTPConnectError,
        smtplib.SMTPServerDisconnected,
        ConnectionError,
        socket.gaierror,
        OSError,
    ) as exc:
        raise MailError("connect", "Não foi possível conectar ao servidor de e-mail.") from exc
    except smtplib.SMTPException as exc:
        raise MailError("other", str(exc)) from exc
    log.info("E-mail enviado (%d anexo(s))", len(mail.attachments))
