// Entrar num cofre com e-mail e senha. "Esqueci a senha" troca a senha com o código de
// recuperação (ou mostra o comando do terminal para quem não tem o código).

import { useRef, useState, type FormEvent } from 'react'
import { LuArrowLeft, LuKeyRound } from 'react-icons/lu'
import { ApiError } from '../../api/client'
import { vaultApi, type SessionWithCode, type VaultSummary } from '../../api/vault'
import { lastEmail } from '../../data/prefs'
import { login, openCreated } from '../../data/session'
import { useI18n } from '../../i18n'
import { cleanEmail, isRecoveryCode, isValidEmail } from '../../lib/password'
import { Avatar, initialsOf } from '../../ui/Avatar'
import { Field, focusFirstInvalid, PasswordField, passwordError, StrengthMeter } from '../../ui/fields'
import { Button, Spinner } from '../../ui/primitives'
import { toast } from '../../ui/toast'
import { gateError, passwordServerError } from './errors'
import { RecoveryCodeCard } from './RecoveryCodeCard'
import { useCooldown } from './useCooldown'

type Mode = 'login' | 'recover' | 'code'

/** Botão de enviar: a contagem da espera ("Muitas tentativas. Tente de novo em 30 s.") pode quebrar
 *  em duas linhas no celular em vez de ser cortada. */
const COUNTDOWN_BUTTON = 'h-auto min-h-12 w-full py-2.5 text-center leading-snug whitespace-normal'

export function LoginPanel({ vault, onBack, onGone }: { vault: VaultSummary; onBack: () => void; onGone: () => void }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<Mode>('login')
  /** O cofre sumiu (apagado em outra janela ou pelo terminal): avisa e volta para a lista atualizada. */
  const gone = () => {
    toast.error(t('gate.errors.notFound'))
    onGone()
  }
  const [email, setEmail] = useState(() => lastEmail(vault.id))
  const [recovered, setRecovered] = useState<SessionWithCode | null>(null)
  const owner = `${vault.ownerFirstName} ${vault.ownerLastName}`.trim()

  if (mode === 'code' && recovered) {
    return (
      <section className="fx-pop w-full max-w-[460px] rounded-[20px] bg-surface p-7 shadow-card ring-1 ring-sep/50 sm:p-8" aria-label={t('recovery.title')}>
        <RecoveryCodeCard
          code={recovered.recoveryCode}
          vaultName={recovered.vault.name}
          email={recovered.account.email}
          continueLabel={t('recovery.enter')}
          onContinue={async () => {
            if (await openCreated(recovered, email)) toast(t('account.passwordChanged'))
          }}
        />
      </section>
    )
  }

  return (
    <section className="fx-pop w-full max-w-[420px]" aria-labelledby="login-title">
      <div className="rounded-[20px] bg-surface p-7 shadow-card ring-1 ring-sep/50 sm:p-8">
        <button
          type="button"
          onClick={mode === 'login' ? onBack : () => setMode('login')}
          className="-mt-1 -ml-2 mb-3 flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[14.5px] font-medium text-accent transition-colors hover:bg-fill-2"
        >
          <LuArrowLeft className="size-4" aria-hidden />
          {mode === 'login' ? t('gate.allVaults') : t('create.back')}
        </button>
        <div className="flex flex-col items-center text-center">
          <Avatar
            photo={vault.photo}
            initials={vault.initials || initialsOf(vault.ownerFirstName, vault.ownerLastName)}
            size={mode === 'login' ? 'xl' : 'lg'}
          />
          <h1 id="login-title" className="mt-4 text-[24px] font-semibold tracking-[-0.02em] break-words">
            {mode === 'login' ? vault.name : t('gate.forgotTitle')}
          </h1>
          <p className="text-[15px] text-label-2">{mode === 'login' ? owner : vault.name}</p>
          {mode === 'login' && vault.status === 'needs-update' && (
            <p className="mt-2 rounded-full bg-accent/15 px-3 py-0.5 text-[12.5px] font-medium text-accent-strong">{t('gate.status.needs-update')}</p>
          )}
        </div>
        {mode === 'login' ? (
          <LoginForm vault={vault} email={email} setEmail={setEmail} onForgot={() => setMode('recover')} onGone={gone} />
        ) : (
          <RecoverForm
            vault={vault}
            email={email}
            setEmail={setEmail}
            onGone={gone}
            onDone={(info) => {
              setRecovered(info)
              setMode('code')
            }}
          />
        )}
      </div>
    </section>
  )
}

function LoginForm({
  vault,
  email,
  setEmail,
  onForgot,
  onGone,
}: {
  vault: VaultSummary
  email: string
  setEmail: (email: string) => void
  onForgot: () => void
  onGone: () => void
}) {
  const { t } = useI18n()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  // Erro de cada campo; o da senha também mostra o que o servidor respondeu.
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  /** Aviso para leitores de tela quando o servidor impõe espera (o botão mostra a contagem). */
  const [waitNotice, setWaitNotice] = useState('')
  const cooldown = useCooldown()
  const formRef = useRef<HTMLFormElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting.current || cooldown.seconds > 0) return
    const found = {
      email: isValidEmail(email) ? undefined : t('create.errors.email'),
      password: password ? undefined : t('gate.errors.passwordRequired'),
    }
    setErrors(found)
    if (found.email || found.password) {
      focusFirstInvalid(formRef.current)
      return
    }
    submitting.current = true
    setBusy(true)
    setWaitNotice('')
    try {
      await login(vault.id, cleanEmail(email), password)
    } catch (err) {
      submitting.current = false
      setBusy(false)
      if (err instanceof ApiError && err.code === 'not-found') {
        onGone()
        return
      }
      setPassword('')
      const wait = cooldown.start(err)
      // Com espera imposta, o próprio botão mostra a contagem; a mensagem fica só para o resto.
      const throttled = err instanceof ApiError && err.code === 'throttled'
      setErrors({ password: throttled ? undefined : gateError(err, t) })
      if (wait > 0) setWaitNotice(t('gate.errors.throttled', { seconds: wait }))
      window.setTimeout(() => passwordRef.current?.focus(), 30)
    }
  }

  return (
    <>
      <form ref={formRef} onSubmit={submit} className="mt-7 space-y-4" noValidate>
        <Field
          label={t('gate.email')}
          type="email"
          inputMode="email"
          autoComplete="username"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            // O erro "e-mail ou senha incorretos" vale para os dois campos: some ao corrigir qualquer um.
            setErrors({})
          }}
          placeholder={vault.emailHint}
          autoFocus={!email}
          maxLength={254}
          error={errors.email}
        />
        <PasswordField
          ref={passwordRef}
          label={t('gate.password')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            setErrors((current) => (current.password ? { ...current, password: undefined } : current))
          }}
          autoFocus={Boolean(email)}
          maxLength={200}
          error={errors.password}
        />
        <p className="sr-only" role="status">
          {waitNotice}
        </p>
        <Button type="submit" variant="primary" size="lg" className={COUNTDOWN_BUTTON} disabled={busy || cooldown.seconds > 0}>
          {busy ? <Spinner /> : <LuKeyRound className="size-4" aria-hidden />}
          {busy ? t('gate.signingIn') : cooldown.seconds > 0 ? t('gate.errors.throttled', { seconds: cooldown.seconds }) : t('gate.signIn')}
        </Button>
      </form>
      <div className="mt-4 text-center">
        <button type="button" onClick={onForgot} className="min-h-9 rounded-full px-3 py-1 text-[14px] font-medium text-accent transition-colors hover:bg-fill-2">
          {t('gate.forgot')}
        </button>
      </div>
    </>
  )
}

function RecoverForm({
  vault,
  email,
  setEmail,
  onDone,
  onGone,
}: {
  vault: VaultSummary
  email: string
  setEmail: (email: string) => void
  onDone: (info: SessionWithCode) => void
  onGone: () => void
}) {
  const { t } = useI18n()
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [busy, setBusy] = useState(false)
  const [noCode, setNoCode] = useState(false)
  const [waitNotice, setWaitNotice] = useState('')
  const cooldown = useCooldown()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const clearError = (key: string) => setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting.current || cooldown.seconds > 0) return
    const found: Record<string, string | undefined> = {}
    if (!isValidEmail(email)) found.email = t('create.errors.email')
    if (!isRecoveryCode(code)) found.code = t('gate.errors.codeFormat')
    found.password = passwordError(password, t)
    if (!found.password && password !== confirm) found.confirm = t('create.errors.mismatch')
    setErrors(found)
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid(formRef.current)
      return
    }
    submitting.current = true
    setBusy(true)
    // Limpa o aviso da espera: o mesmo texto de novo (a espera máxima) não seria anunciado.
    setWaitNotice('')
    try {
      const info = await vaultApi.recover(vault.id, { email: cleanEmail(email), recoveryCode: code, newPassword: password })
      onDone(info)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not-found') {
        onGone()
        return
      }
      const weak = passwordServerError(err, t)
      // Com espera imposta, só o botão conta, como em Entrar: a mensagem no campo do código ficava
      // parada em "Tente de novo em 29 s", também depois de a espera acabar. O leitor de tela ouve uma vez.
      const throttled = err instanceof ApiError && err.code === 'throttled'
      setErrors(weak ? { password: weak } : { code: throttled ? undefined : gateError(err, t) })
      const wait = cooldown.start(err)
      if (wait > 0) setWaitNotice(t('gate.errors.throttled', { seconds: wait }))
      // Na espera, nenhum campo tem erro e o botão se desliga: o foco ia para o corpo da página. Fica
      // no código, como em Entrar fica na senha.
      if (throttled) window.setTimeout(() => formRef.current?.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')?.focus(), 30)
      else focusFirstInvalid(formRef.current)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <p className="mt-5 text-center text-[14.5px] text-label-2">{t('gate.recoverBody')}</p>
      <form ref={formRef} onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <Field
          label={t('gate.email')}
          type="email"
          inputMode="email"
          autoComplete="username"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            clearError('email')
          }}
          placeholder={vault.emailHint}
          maxLength={254}
          autoFocus={!email}
          error={errors.email}
        />
        <Field
          label={t('gate.recoveryCode')}
          value={code}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase())
            clearError('code')
          }}
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          maxLength={40}
          autoFocus={Boolean(email)}
          className="[&_input]:font-mono [&_input]:tracking-wider"
          error={errors.code}
        />
        <div>
          <PasswordField
            label={t('gate.newPassword')}
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              clearError('password')
            }}
            maxLength={200}
            error={errors.password}
          />
          <StrengthMeter password={password} />
        </div>
        <PasswordField
          label={t('gate.confirmPassword')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value)
            clearError('confirm')
          }}
          maxLength={200}
          error={errors.confirm}
        />
        <p className="sr-only" role="status">
          {waitNotice}
        </p>
        <Button type="submit" variant="primary" size="lg" className={COUNTDOWN_BUTTON} disabled={busy || cooldown.seconds > 0}>
          {busy && <Spinner />}
          {cooldown.seconds > 0 ? t('gate.errors.throttled', { seconds: cooldown.seconds }) : t('gate.recover')}
        </Button>
      </form>
      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={() => setNoCode((v) => !v)}
          aria-expanded={noCode}
          aria-controls="no-code-help"
          className="min-h-9 rounded-full px-3 py-1 text-[14px] font-medium text-accent transition-colors hover:bg-fill-2"
        >
          {t('gate.noCode')}
        </button>
      </div>
      {noCode && (
        <div id="no-code-help" className="fx-rise mt-3 rounded-2xl bg-fill-2 p-4 text-[13.5px] text-label-2">
          <p>{t('gate.forgotBody')}</p>
          <pre className="mt-2 rounded-xl bg-bg/70 px-3 py-2.5 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-label select-all">
            {/* O id (só 0-9 e a-f) e não o nome: um nome com aspas, $ ou acento quebraria o comando no terminal. */}
            {`cd backend\nuv run python -m app.cli redefinir-senha --cofre ${vault.id}`}
          </pre>
          <p className="mt-2">{t('gate.forgotNote')}</p>
        </div>
      )}
    </>
  )
}
