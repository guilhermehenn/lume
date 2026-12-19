// Regras de Minha conta que não dependem da tela: as mensagens de erro do servidor e a conferência
// do e-mail para envio antes de salvar (as mesmas regras do servidor, para o erro aparecer no campo).

import { ApiError } from '../api/client'
import type { MailProvider, MailSecurity } from '../api/vault'
import type { TKey } from '../i18n'
import { isValidEmail } from '../lib/password'
import { passwordServerError } from '../screens/gate/errors'

type T = (key: TKey, params?: Record<string, string | number>) => string

export function accountError(err: unknown, t: T): string {
  const code = err instanceof ApiError ? err.code : ''
  if (code === 'bad-password') return t('account.errors.badPassword')
  if (code === 'same-password') return t('account.errors.samePassword')
  if (code === 'invalid-email') return t('create.errors.email')
  if (code === 'invalid-first-name') return t('create.errors.firstName')
  if (code === 'invalid-name') return t('create.errors.name')
  if (code === 'name-taken') return t('create.errors.nameTaken')
  if (code === 'invalid-photo') return t('create.errors.photo')
  if (code === 'photo-too-big') return t('create.errors.photoTooBig')
  // Depois de várias senhas erradas, o servidor pede uma espera (o mesmo limite da tela de
  // entrada); a mensagem diz quanto tempo falta.
  if (code === 'throttled') return t('gate.errors.throttled', { seconds: (err as ApiError).retryAfter ?? 30 })
  // Senha nova recusada pelo servidor: curta, longa ou com espaço nas pontas, cada uma com sua mensagem.
  const weak = passwordServerError(err, t)
  if (weak) return weak
  if (err instanceof ApiError && err.status === 0) return t('sync.offline')
  return t('errors.generic')
}

/** Erros que dizem respeito ao campo de senha (senha errada ou espera depois de várias). */
export const isPasswordError = (err: unknown): boolean => err instanceof ApiError && (err.code === 'bad-password' || err.code === 'throttled')

// ---------------------------------------------------------------- e-mail para envio

export const PROVIDERS: MailProvider[] = ['gmail', 'outlook', 'office365', 'yahoo', 'icloud', 'custom']
export const SECURITIES: MailSecurity[] = ['starttls', 'ssl', 'none']
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']

export function guessProvider(email: string): MailProvider {
  const domain = email.split('@')[1]?.toLowerCase() ?? ''
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail'
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return 'outlook'
  if (domain.startsWith('yahoo.')) return 'yahoo'
  if (['icloud.com', 'me.com', 'mac.com'].includes(domain)) return 'icloud'
  return 'gmail'
}

/**
 * Como o servidor: só o nome do servidor (letras, números e hífen entre pontos) ou um IPv6, sem
 * "smtp://", espaço, barra ou porta. Sem expressão regular com grupos: o Tailwind lê o código à
 * procura de classes, e uma expressão assim virou uma regra de CSS inválida que quebrava o estilo.
 */
export function isHost(value: string): boolean {
  if (!value || value.length > 253) return false
  if (value.includes(':')) return isIPv6(value)
  return value.split('.').every((label) => label.length >= 1 && label.length <= 63 && /^[a-z\d-]+$/i.test(label) && !label.startsWith('-') && !label.endsWith('-'))
}

/**
 * Um IPv6 de verdade ("::1", "fe80::1"), conferido pelo próprio navegador. Antes, qualquer mistura
 * de ":", "." e hexadecimal passava (":", "1.2.3:"), e o erro só aparecia no envio. Sem zona
 * ("%eth0"), como o servidor (`_is_host` em `backend/app/services/mailer.py`).
 */
function isIPv6(value: string): boolean {
  if (!/^[\da-f:.]+$/i.test(value)) return false
  try {
    new URL(`http://[${value}]/`)
    return true
  } catch {
    return false
  }
}

export interface MailForm {
  provider: MailProvider
  host: string
  port: string
  security: MailSecurity
  username: string
  /** O que foi digitado no campo da senha de app (vazio mantém a guardada). */
  password: string
  /** Já há uma senha de app guardada. */
  ready: boolean
}

/** Erro de cada campo do e-mail para envio (vazio quando está tudo certo). */
export function mailFieldErrors(form: MailForm, t: T): Partial<Record<'host' | 'port' | 'security' | 'username' | 'password', string>> {
  const found: Partial<Record<'host' | 'port' | 'security' | 'username' | 'password', string>> = {}
  const user = form.username.trim()
  if (form.provider === 'custom') {
    const server = form.host.trim()
    if (!server) found.host = t('mail.errors.host')
    else if (!isHost(server)) found.host = t('mail.errors.hostFormat')
    const port = Number(form.port)
    if (!form.port || !Number.isInteger(port) || port < 1 || port > 65535) found.port = t('mail.errors.port')
    if (form.security === 'none' && server && !LOCAL_HOSTS.includes(server.toLowerCase())) found.security = t('mail.errors.noneRemote')
    // Num servidor próprio, o usuário pode não ser um e-mail (ex.: "apikey"); o servidor aceita e
    // usa o e-mail do cofre como remetente.
    if (!user) found.username = t('mail.errors.username')
  } else if (!isValidEmail(user)) {
    found.username = t('create.errors.email')
  }
  if (!form.password && !form.ready) found.password = t('mail.errors.password')
  // O SMTP só manda a senha sem acento: com um, o envio falhava dizendo que o servidor recusou a
  // senha, sem ela ter sido mandada.
  else if (/[^\x20-\x7e]/.test(form.password)) found.password = t('mail.errors.passwordAscii')
  return found
}
