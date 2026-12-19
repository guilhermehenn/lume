// Minha conta: perfil (nome, sobrenome, e-mail, foto), senha de acesso ao cofre,
// e-mail para envio de relatórios e o próprio cofre (renomear, trocar, sair, excluir).

import { useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import { LuCamera, LuLifeBuoy, LuLogOut, LuMail, LuRepeat, LuSend, LuTrash2, LuTriangleAlert } from 'react-icons/lu'
import { ApiError } from '../api/client'
import { vaultApi, type MailProvider, type MailSecurity } from '../api/vault'
import { accountError, guessProvider, isPasswordError, mailFieldErrors, PROVIDERS, SECURITIES } from '../app/accountRules'
import { mailErrorMessage } from '../app/mail'
import { useRoute } from '../app/router'
import { cn } from '../lib/cn'
import { toISODate } from '../lib/dates'
import { resizePhoto } from '../lib/image'
import { cleanEmail, isValidEmail } from '../lib/password'
import { leave } from '../app/leave'
import { vaultStats } from '../app/vaultStats'
import { rememberEmail } from '../data/prefs'
import { afterDelete, fullName, refreshAccount, refreshVault, updateAccount, updateVault, useAccount, useVault } from '../data/session'
import { saveNow, updateSettings, useData, useSettings } from '../data/store'
import { useI18n, type TKey } from '../i18n'
import { Avatar, initialsOf } from '../ui/Avatar'
import { ToneIcon } from '../ui/display'
import { Select } from '../ui/inputs'
import { Button, describedBy, Group, PageHeader, Row, Spinner, Switch, TextField } from '../ui/primitives'
import { ConfirmDialog, Sheet } from '../ui/Sheet'
import { toast } from '../ui/toast'
import { focusFirstInvalid, passwordError, PasswordField, StrengthMeter } from '../ui/fields'
import { RecoveryCodeCard } from './gate/RecoveryCodeCard'

/**
 * Botões que ficam indisponíveis durante (ou depois de) uma ação usam `aria-disabled`, e não
 * `disabled`: um botão desligado perde o foco, e o leitor de tela e o Tab voltavam ao começo da
 * página depois de salvar o perfil, trocar a senha, salvar, testar ou remover o e-mail de envio.
 * Cada ação confere o próprio estado antes de seguir.
 */
const SOFT_DISABLED = 'aria-disabled:opacity-40 aria-disabled:active:scale-100'

/**
 * Valor de um campo que acompanha o que está salvo: quando o salvo muda (em outra janela, ou na
 * resposta do servidor) e a pessoa não mexeu no campo, o campo mostra o valor novo; assim, salvar
 * outra coisa não desfaz o que a outra janela mudou.
 */
function useSaved<T>(saved: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(saved)
  const [base, setBase] = useState(saved)
  if (!Object.is(saved, base)) {
    setBase(saved)
    if (Object.is(value, base)) setValue(saved)
  }
  return [value, setValue]
}

export function Account() {
  const { t } = useI18n()
  const route = useRoute()
  const mailRef = useRef<HTMLDivElement>(null)
  const recoveryRef = useRef<HTMLDivElement>(null)
  const section = route.query.get('section')

  useEffect(() => {
    const target = section === 'mail' ? mailRef.current : section === 'recovery' ? recoveryRef.current : null
    if (target) window.setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)
  }, [section])

  // Ao abrir e ao voltar para esta janela: o perfil, o e-mail de envio e o nome do cofre podem ter
  // mudado em outra.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      void refreshAccount().catch(() => undefined)
      void refreshVault().catch(() => undefined)
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return (
    <div className="max-w-2xl">
      <PageHeader title={t('account.title')} subtitle={t('account.subtitle')} />
      <div className="space-y-8">
        <Profile />
        <Security />
        <div ref={recoveryRef} className="scroll-mt-8">
          <Recovery />
        </div>
        <div ref={mailRef} className="scroll-mt-8">
          <MailSettings />
        </div>
        <VaultSection />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- perfil

function Profile() {
  const account = useAccount()!
  const vault = useVault()!
  const { t } = useI18n()
  const [firstName, setFirstName] = useSaved(account.firstName)
  const [lastName, setLastName] = useSaved(account.lastName)
  const [email, setEmail] = useSaved(account.email)
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [busy, setBusy] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const photoButtonRef = useRef<HTMLButtonElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const showErrors = (found: Record<string, string | undefined>) => {
    setErrors(found)
    focusFirstInvalid(formRef.current)
  }
  const emailChanged = cleanEmail(email).toLowerCase() !== account.email.toLowerCase()
  const dirty = firstName.trim() !== account.firstName || lastName.trim() !== account.lastName || emailChanged

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!dirty || busy) return
    const next: Record<string, string | undefined> = {}
    if (!firstName.trim()) next.firstName = t('create.errors.firstName')
    if (!isValidEmail(email)) next.email = t('create.errors.email')
    if (emailChanged && !password) next.password = t('account.emailChangeHint')
    if (Object.values(next).some(Boolean)) return showErrors(next)
    setErrors({})
    setBusy(true)
    try {
      // O perfil de agora, lido do Lume: campo que a pessoa não mexeu vai com o valor de agora. Antes,
      // se outra janela tinha trocado o e-mail, esta mandava o antigo: o Lume entendia como troca de
      // e-mail sem senha ("Senha atual incorreta.") e o nome não era salvo.
      const fresh = (await refreshAccount()) ?? account
      const pick = (typed: string, shown: string, now: string) => (typed.trim() === shown ? now : typed.trim())
      const updated = await vaultApi.updateAccount({
        firstName: pick(firstName, account.firstName, fresh.firstName),
        lastName: pick(lastName, account.lastName, fresh.lastName),
        email: emailChanged ? cleanEmail(email) : fresh.email,
        currentPassword: emailChanged ? password : undefined,
      })
      updateAccount(updated)
      // A tela de entrada sugere o último e-mail usado neste cofre: com o e-mail novo, não o antigo.
      if (emailChanged) rememberEmail(vault.id, updated.email)
      // O que ficou salvo vai para os campos, menos onde a pessoa já digitou outra coisa enquanto
      // gravava (antes, o texto novo sumia sem aviso).
      const follow = (sent: string, now: string) => (current: string) => (current === sent ? now : current)
      setFirstName(follow(firstName, updated.firstName))
      setLastName(follow(lastName, updated.lastName))
      setEmail(follow(email, updated.email))
      setPassword('')
      toast(t('account.profileSaved'))
    } catch (err) {
      const message = accountError(err, t)
      if (emailChanged && isPasswordError(err)) showErrors({ password: message })
      else if (err instanceof ApiError && err.code === 'invalid-email') showErrors({ email: message })
      else if (err instanceof ApiError && err.code === 'invalid-first-name') showErrors({ firstName: message })
      else toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  const savePhoto = async (photo: string | null) => {
    if (photoBusy) return
    setPhotoBusy(true)
    try {
      // Com o perfil de agora (outra janela pode ter mudado o nome ou o e-mail).
      const fresh = (await refreshAccount()) ?? account
      const updated = await vaultApi.updateAccount({ firstName: fresh.firstName, lastName: fresh.lastName, email: fresh.email, photo })
      updateAccount(updated)
      // Antes, nada dizia que a foto foi gravada (nem para o leitor de tela), e "Remover foto", que
      // some, levava o foco para o corpo da página: ele fica em "Adicionar foto".
      toast(t(photo ? 'account.photoSaved' : 'account.photoRemoved'))
      if (!photo) photoButtonRef.current?.focus()
    } catch (err) {
      toast.error(accountError(err, t))
    } finally {
      setPhotoBusy(false)
    }
  }

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return
    try {
      await savePhoto(await resizePhoto(file))
    } catch {
      toast.error(t('create.errors.photo'))
    }
  }

  return (
    <form ref={formRef} onSubmit={save} noValidate>
      <Group title={t('account.profile')} className="fx-rise">
        <div className="flex items-center gap-5 px-4 py-5">
          <div className="relative">
            {/* Menor no celular, para sobrar espaço ao nome e ao e-mail. */}
            <Avatar photo={account.photo} initials={initialsOf(account.firstName, account.lastName)} size="xl" className="max-sm:size-16 max-sm:text-[22px]" />
            {photoBusy && (
              <span className="absolute inset-0 grid place-items-center rounded-full bg-black/40">
                <Spinner className="text-white" />
              </span>
            )}
          </div>
          <div className="min-w-0">
            {/* Nome e e-mail longos quebram em vez de sumir com reticências (no celular, não havia
                como ler o e-mail inteiro). */}
            <p className="line-clamp-3 text-[20px] font-semibold tracking-tight [overflow-wrap:anywhere]">{fullName(account)}</p>
            <p className="text-[14.5px] text-label-2 [overflow-wrap:anywhere]">{account.email}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {/* aria-disabled em vez de disabled enquanto grava: o botão desabilitado perde o foco. */}
              <Button ref={photoButtonRef} size="sm" className={SOFT_DISABLED} onClick={() => !photoBusy && fileRef.current?.click()} aria-disabled={photoBusy || undefined}>
                <LuCamera className="size-4" aria-hidden />
                {account.photo ? t('account.changePhoto') : t('account.addPhoto')}
              </Button>
              {account.photo && (
                <Button size="sm" variant="ghost" className={cn('text-expense', SOFT_DISABLED)} onClick={() => void savePhoto(null)} aria-disabled={photoBusy || undefined}>
                  {t('account.removePhoto')}
                </Button>
              )}
            </div>
            {/* A dica da foto fica junto do botão, e não no fim do grupo. */}
            <p className="mt-2 text-[12.5px] text-label-2">{t('account.photoHint')}</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </div>
        </div>
        <Row label={t('create.firstName')} htmlFor="acc-first" error={errors.firstName}>
          <TextField id="acc-first" value={firstName} maxLength={40} autoComplete="given-name" onChange={(e) => setFirstName(e.target.value)} {...describedBy('acc-first', { error: errors.firstName })} />
        </Row>
        <Row label={t('create.lastName')} htmlFor="acc-last">
          <TextField id="acc-last" value={lastName} maxLength={60} autoComplete="family-name" onChange={(e) => setLastName(e.target.value)} />
        </Row>
        <Row label={t('create.email')} htmlFor="acc-email" error={errors.email} hint={t('create.emailHint')}>
          <TextField
            id="acc-email"
            type="email"
            inputMode="email"
            value={email}
            maxLength={254}
            autoComplete="email"
            onChange={(e) => setEmail(e.target.value)}
            {...describedBy('acc-email', { error: errors.email, hint: true })}
          />
        </Row>
        {emailChanged && (
          <Row label={t('account.currentPassword')} htmlFor="acc-pass" error={errors.password} hint={t('account.emailChangeHint')}>
            <TextField
              id="acc-pass"
              type="password"
              value={password}
              maxLength={200}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              {...describedBy('acc-pass', { error: errors.password, hint: true })}
            />
          </Row>
        )}
        <div className="flex justify-end px-4 py-3">
          <Button type="submit" variant="primary" aria-disabled={!dirty || busy || undefined} className={SOFT_DISABLED}>
            {busy && <Spinner />}
            {t('account.saveProfile')}
          </Button>
        </div>
      </Group>
    </form>
  )
}

// ---------------------------------------------------------------- senha

function Security() {
  const account = useAccount()!
  const i18n = useI18n()
  const { t } = i18n
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [busy, setBusy] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const showErrors = (found: Record<string, string | undefined>) => {
    setErrors(found)
    focusFirstInvalid(formRef.current)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !current || !next) return
    const found: Record<string, string | undefined> = {}
    if (!current) found.current = t('account.errors.currentRequired')
    found.next = passwordError(next, t)
    if (!found.next && next !== confirm) found.confirm = t('create.errors.mismatch')
    if (Object.values(found).some(Boolean)) return showErrors(found)
    setErrors({})
    setBusy(true)
    try {
      const { closedSessions } = await vaultApi.changePassword(current, next)
      setCurrent('')
      setNext('')
      setConfirm('')
      toast(closedSessions > 0 ? t('account.passwordChangedOthers', { count: closedSessions }) : t('account.passwordChanged'))
      void refreshAccount().catch(() => undefined)
    } catch (err) {
      const message = accountError(err, t)
      if (isPasswordError(err)) showErrors({ current: message })
      else if (err instanceof ApiError && (err.code === 'same-password' || err.code.startsWith('weak-password'))) showErrors({ next: message })
      else toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  const changed = account.passwordChangedAt ? t('account.lastChanged', { date: i18n.date(toISODate(new Date(account.passwordChangedAt))) }) : ''

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="fx-rise">
      <Group title={t('account.security')} footer={[changed, t('account.sessionInfo')].filter(Boolean).join(' · ')}>
        <div className="space-y-4 px-4 py-5">
          <input type="email" autoComplete="username" value={account.email} readOnly hidden />
          <PasswordField label={t('account.currentPassword')} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} maxLength={200} error={errors.current} />
          <div>
            <PasswordField label={t('account.newPassword')} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} maxLength={200} error={errors.next} />
            <StrengthMeter password={next} />
          </div>
          <PasswordField label={t('account.confirmPassword')} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} maxLength={200} error={errors.confirm} />
        </div>
        <div className="flex justify-end px-4 py-3">
          <Button type="submit" variant="primary" aria-disabled={busy || !current || !next || undefined} className={SOFT_DISABLED}>
            {busy && <Spinner />}
            {t('account.changePassword')}
          </Button>
        </div>
      </Group>
    </form>
  )
}

// ---------------------------------------------------------------- código de recuperação

function Recovery() {
  const account = useAccount()!
  const vault = useVault()!
  const i18n = useI18n()
  const { t } = i18n
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const { createdAt, confirmed } = account.recovery

  const close = () => {
    setAsking(false)
    setLeaving(false)
    setPassword('')
    setError(undefined)
    setCode(null)
  }

  // Com o código novo na tela, o anterior já não vale: fechar (Esc, X, fora da folha) pergunta
  // antes, para o código novo não se perder.
  const requestClose = () => {
    if (busy) return
    if (code) setLeaving(true)
    else close()
  }

  // Recarregar ou fechar a aba com o código na tela pergunta antes: isso fica no RecoveryCodeCard.

  const generate = async () => {
    if (!password) return
    setBusy(true)
    setError(undefined)
    try {
      const { recoveryCode } = await vaultApi.newRecoveryCode(password)
      setPassword('')
      setCode(recoveryCode)
      updateAccount({ ...account, recovery: { createdAt: new Date().toISOString(), confirmed: false } })
    } catch (err) {
      setError(accountError(err, t))
      focusFirstInvalid(document.getElementById('recovery-form'))
    } finally {
      setBusy(false)
    }
  }

  const status = !createdAt
    ? t('account.recoveryNone')
    : confirmed
      ? t('account.recoveryCreated', { date: i18n.date(toISODate(new Date(createdAt))) })
      : t('account.recoveryUnconfirmed')

  return (
    <div className="fx-rise">
      <Group title={t('account.recoveryTitle')} footer={t('account.recoveryHint')}>
        <div className="flex flex-wrap items-center gap-3 px-4 py-4">
          <ToneIcon color={createdAt && confirmed ? 'var(--lume-green)' : 'var(--lume-orange)'} size={32}>
            <LuLifeBuoy aria-hidden />
          </ToneIcon>
          {/* Com pouco espaço, o botão desce para a linha de baixo, sem espremer o texto. */}
          <p className="min-w-[12rem] flex-1 text-[14.5px] text-label-2">{status}</p>
          <Button className="ml-auto" onClick={() => setAsking(true)}>
            {t('account.recoveryNew')}
          </Button>
        </div>
      </Group>
      <Sheet
        open={asking}
        onClose={requestClose}
        // O cartão do código já tem o título "Guarde seu código…"; a folha não repete (nem corta).
        title={code ? t('account.recoveryTitle') : t('account.recoveryNew')}
        size="sm"
        closeLabel={t('common.close')}
        onSubmit={
          code
            ? undefined
            : (event) => {
                event.preventDefault()
                void generate()
              }
        }
        footer={
          code ? undefined : (
            <>
              <Button onClick={close} disabled={busy}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" disabled={!password || busy}>
                {busy && <Spinner />}
                {t('account.recoveryGenerate')}
              </Button>
            </>
          )
        }
      >
        {code ? (
          <RecoveryCodeCard
            code={code}
            vaultName={vault.name}
            email={account.email}
            continueLabel={t('recovery.done')}
            onContinue={async () => {
              // Se a confirmação não chega ao servidor, o cartão mostra o erro e o código continua
              // na tela.
              const recovery = await vaultApi.confirmRecoveryCode()
              updateAccount({ ...account, recovery })
              close()
            }}
          />
        ) : (
          <div id="recovery-form" className="space-y-4">
            <p className="text-[14.5px] text-label-2">{t('account.recoveryAsk')}</p>
            <input type="email" autoComplete="username" value={account.email} readOnly hidden />
            <PasswordField label={t('account.currentPassword')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} error={error} autoFocus />
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        onConfirm={close}
        title={t('account.recoveryLeaveTitle')}
        body={t('account.recoveryLeaveBody')}
        confirmLabel={t('account.recoveryLeaveClose')}
        cancelLabel={t('account.recoveryLeaveStay')}
      />
    </div>
  )
}

// ---------------------------------------------------------------- e-mail para envio

function MailSettings() {
  const account = useAccount()!
  const settings = useSettings()
  const { t } = useI18n()
  const mail = account.mail ?? null
  const custom = mail?.provider === 'custom'
  // O que está salvo (ou o ponto de partida, sem e-mail configurado).
  const saved = {
    provider: mail?.provider ?? guessProvider(account.email),
    host: custom ? mail.host : '',
    port: custom ? String(mail.port) : '587',
    security: custom ? mail.security : ('starttls' as MailSecurity),
    username: mail?.username ?? account.email,
    fromName: mail?.fromName ?? '',
  }
  const [provider, setProvider] = useSaved<MailProvider>(saved.provider)
  const [host, setHost] = useSaved(saved.host)
  const [port, setPort] = useSaved(saved.port)
  const [security, setSecurity] = useSaved<MailSecurity>(saved.security)
  const [username, setUsername] = useSaved(saved.username)
  const [password, setPassword] = useState('')
  const [fromName, setFromName] = useSaved(saved.fromName)
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [error, setError] = useState<string>()
  const formRef = useRef<HTMLFormElement>(null)
  const ready = Boolean(mail?.hasPassword)
  const isCustom = provider === 'custom'
  // O teste usa o que está salvo: com alterações na tela, ele mandaria pela configuração antiga.
  const dirty =
    provider !== saved.provider ||
    (isCustom && (host.trim().toLowerCase() !== saved.host || port !== saved.port || security !== saved.security)) ||
    username.trim() !== saved.username ||
    fromName.trim() !== saved.fromName ||
    password !== ''

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy !== null) return
    setError(undefined)
    const found = mailFieldErrors({ provider, host, port, security, username, password, ready }, t)
    setErrors(found)
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid(formRef.current)
      return
    }
    setBusy('save')
    try {
      const info = await vaultApi.setMail({
        provider,
        host: isCustom ? host.trim() : undefined,
        port: isCustom ? Number(port) : undefined,
        security: isCustom ? security : undefined,
        // Sem invisíveis colados (um TAB era recusado pelo Lume só com o aviso geral).
        username: cleanEmail(username),
        fromName: fromName.trim(),
        password: password ? password : undefined,
      })
      updateAccount({ ...account, mail: info })
      // A tela mostra o que ficou salvo (o servidor guarda o endereço em minúsculas, por exemplo).
      if (info) {
        setProvider(info.provider)
        if (info.provider === 'custom') {
          setHost(info.host)
          setPort(String(info.port))
          setSecurity(info.security)
        }
        setUsername(info.username)
        setFromName(info.fromName)
      }
      setPassword('')
      toast(t('mail.saved'))
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'mail-config' ? t('mail.errors.config') : mailErrorMessage(err, t))
    } finally {
      setBusy(null)
    }
  }

  const test = async () => {
    if (busy !== null || !ready || dirty) return
    setError(undefined)
    setBusy('test')
    try {
      const { to } = await vaultApi.testMail()
      toast(t('mail.testSent', { to }))
    } catch (err) {
      setError(mailErrorMessage(err, t))
    } finally {
      setBusy(null)
    }
  }

  const [confirmRemove, setConfirmRemove] = useState(false)
  const saveRef = useRef<HTMLButtonElement>(null)
  // "Remover" some com o e-mail removido: o foco, que voltaria para ele ao fechar a pergunta, vai
  // para "Salvar" (antes ia para o começo da página).
  const removed = useRef(false)
  useEffect(() => {
    if (mail || !removed.current) return
    removed.current = false
    if (!document.activeElement || document.activeElement === document.body) saveRef.current?.focus()
  }, [mail])
  const remove = async () => {
    if (busy !== null) return
    setConfirmRemove(false)
    setBusy('remove')
    try {
      await vaultApi.deleteMail()
      removed.current = true
      updateAccount({ ...account, mail: null })
      if (settings.emailCopies) updateSettings({ emailCopies: false })
      setPassword('')
      setErrors({})
      setError(undefined)
      toast(t('mail.removed'))
    } catch (err) {
      toast.error(accountError(err, t))
    } finally {
      setBusy(null)
    }
  }

  const usernameHint = isCustom && username.trim() && !username.includes('@') ? t('mail.usernameHintCustom', { email: account.email }) : t('mail.usernameHint')
  const passwordHint = (
    <>
      {ready && <span className="mb-0.5 block font-medium text-label">{t('mail.appPasswordSaved')}</span>}
      {t(`mail.help.${provider}` as TKey)}
    </>
  )

  return (
    <form ref={formRef} onSubmit={save} noValidate className="fx-rise">
      <Group title={t('mail.title')}>
        <div className="flex items-start gap-3 px-4 py-4 text-[14px] text-label-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-accent text-white">
            <LuMail className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p>{t('mail.intro', { email: account.email })}</p>
            <p className={ready ? 'mt-1 font-medium text-income' : 'mt-1 font-medium text-label-2'}>
              {ready ? t('mail.configured', { username: mail!.username }) : t('mail.notConfigured')}
            </p>
          </div>
        </div>
        <Row label={t('mail.provider')} htmlFor="mail-provider">
          <Select
            id="mail-provider"
            label={t('mail.provider')}
            value={provider}
            options={PROVIDERS.map((p) => ({ value: p, label: t(`mail.providers.${p}` as TKey) }))}
            placeholder=""
            onChange={(p: MailProvider) => setProvider(p)}
          />
        </Row>
        {isCustom && (
          <>
            <Row label={t('mail.host')} htmlFor="mail-host" error={errors.host}>
              <TextField id="mail-host" value={host} maxLength={253} placeholder="smtp.exemplo.com" onChange={(e) => setHost(e.target.value)} {...describedBy('mail-host', { error: errors.host })} />
            </Row>
            <Row label={t('mail.port')} htmlFor="mail-port" error={errors.port}>
              <TextField
                id="mail-port"
                inputMode="numeric"
                value={port}
                maxLength={5}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                {...describedBy('mail-port', { error: errors.port })}
              />
            </Row>
            <Row label={t('mail.security')} htmlFor="mail-security" error={errors.security}>
              <Select
                id="mail-security"
                label={t('mail.security')}
                value={security}
                options={SECURITIES.map((s) => ({ value: s, label: t(`mail.securities.${s}` as TKey) }))}
                placeholder=""
                onChange={(s: MailSecurity) => setSecurity(s)}
                // O erro aparece embaixo e é anunciado (role="alert"); a lista da biblioteca não
                // deixa apontar para ele com aria-describedby.
                invalid={Boolean(errors.security)}
              />
            </Row>
          </>
        )}
        <Row label={t('mail.username')} htmlFor="mail-user" hint={usernameHint} error={errors.username}>
          <TextField
            id="mail-user"
            type={isCustom ? 'text' : 'email'}
            inputMode="email"
            value={username}
            maxLength={254}
            autoComplete="off"
            onChange={(e) => setUsername(e.target.value)}
            {...describedBy('mail-user', { error: errors.username, hint: true })}
          />
        </Row>
        <Row label={t('mail.appPassword')} htmlFor="mail-pass" hint={passwordHint} error={errors.password}>
          <TextField
            id="mail-pass"
            type="password"
            value={password}
            maxLength={200}
            autoComplete="new-password"
            // Só um lembrete curto: a explicação está embaixo do campo, que no celular não a
            // cortaria.
            placeholder={ready ? t('mail.appPasswordSavedShort') : '••••••••••••••••'}
            onChange={(e) => setPassword(e.target.value)}
            {...describedBy('mail-pass', { error: errors.password, hint: true })}
          />
        </Row>
        <Row label={t('mail.fromName')} htmlFor="mail-from">
          {/* 60, como o servidor guarda: mais que isso seria cortado sem aviso. */}
          <TextField id="mail-from" value={fromName} maxLength={60} placeholder={t('mail.fromNamePlaceholder')} onChange={(e) => setFromName(e.target.value)} />
        </Row>
        {error && (
          <p className="px-4 py-3 text-[14px] font-medium text-expense" role="alert">
            {error}
          </p>
        )}
        <div className="px-4 py-3">
          {/* "Salvar" fica sempre na ponta direita, também quando os botões não cabem numa linha. */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {mail && (
              <Button variant="ghost" className={`mr-auto text-expense ${SOFT_DISABLED}`} onClick={() => busy === null && setConfirmRemove(true)} aria-disabled={busy !== null || undefined}>
                {busy === 'remove' && <Spinner />}
                {t('mail.remove')}
              </Button>
            )}
            {/* aria-disabled também quando falta salvar: ao remover o e-mail depois de "Enviar teste", a
                pergunta devolvia o foco a este botão, desligado, e ele ia para o corpo da página. */}
            <Button
              onClick={() => void test()}
              aria-disabled={!ready || dirty || busy !== null || undefined}
              className={SOFT_DISABLED}
              aria-describedby={ready && dirty ? 'mail-test-note' : undefined}
            >
              {busy === 'test' ? <Spinner /> : <LuSend className="size-4" aria-hidden />}
              {t('mail.test')}
            </Button>
            <Button ref={saveRef} type="submit" variant="primary" aria-disabled={busy !== null || undefined} className={SOFT_DISABLED}>
              {busy === 'save' && <Spinner />}
              {t('mail.save')}
            </Button>
          </div>
          {ready && dirty && (
            <p id="mail-test-note" className="mt-2 text-right text-[13px] text-label-2">
              {t('mail.saveBeforeTest')}
            </p>
          )}
        </div>
        <Row label={t('mail.copies')} htmlFor="mail-copies" hint={ready ? t('mail.copiesHint', { email: account.email }) : t('mail.copiesNeedsSetup')}>
          {/* Sem e-mail configurado, a chave fica desligada e indisponível. */}
          <Switch id="mail-copies" label={t('mail.copies')} checked={ready && settings.emailCopies} disabled={!ready} onChange={(emailCopies) => updateSettings({ emailCopies })} />
        </Row>
      </Group>
      <ConfirmDialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => void remove()}
        title={t('mail.removeTitle')}
        body={t('mail.removeBody')}
        confirmLabel={t('mail.remove')}
        cancelLabel={t('common.cancel')}
      />
    </form>
  )
}

// ---------------------------------------------------------------- cofre

function VaultSection() {
  const vault = useVault()!
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const [name, setName] = useSaved(vault.name)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [password, setPassword] = useState('')
  const [deleteError, setDeleteError] = useState<string>()
  const [deleteNotice, setDeleteNotice] = useState<string>()
  const [busy, setBusy] = useState(false)

  const renaming = useRef(false)
  const rename = async (value: string) => {
    const clean = value.trim()
    if (!clean) {
      setName(vault.name)
      return
    }
    if (clean === vault.name || renaming.current) return
    renaming.current = true
    try {
      updateVault(await vaultApi.rename(clean))
      toast(t('account.renamed'))
    } catch (err) {
      setName(vault.name)
      toast.error(accountError(err, t))
    } finally {
      renaming.current = false
    }
  }

  const remove = async () => {
    if (!password || busy) return
    setBusy(true)
    setDeleteError(undefined)
    setDeleteNotice(undefined)
    try {
      // Grava antes o que falta, como Sair: a cópia que vai para a lixeira leva tudo. Antes, o que
      // ainda não tinha sido gravado ficava fora dela, sem aviso.
      if (!(await saveNow())) {
        // Aviso próprio, e não no campo: a senha está certa.
        setDeleteNotice(t('account.deleteUnsaved'))
        setBusy(false)
        return
      }
      await vaultApi.remove(password)
      afterDelete()
    } catch (err) {
      setDeleteError(accountError(err, t))
      setBusy(false)
    }
  }

  const details: ReactNode[] = [vaultStats(data, t)]
  if (vault.createdAt) details.unshift(t('account.createdAt', { date: i18n.date(toISODate(new Date(vault.createdAt))) }))

  return (
    <div className="fx-rise">
      <Group title={t('account.vault')} footer={t('account.file', { id: vault.id })}>
        <Row label={t('account.vaultName')} htmlFor="vault-name">
          <TextField
            id="vault-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => void rename(e.currentTarget.value)}
            onKeyDown={(e) => {
              // Enter grava e Esc desiste (volta o nome salvo), os dois com o foco no campo: antes, o
              // campo perdia o foco, e o Tab recomeçava do alto da página.
              if (e.key === 'Enter') {
                e.preventDefault()
                void rename(e.currentTarget.value)
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                setName(vault.name)
              }
            }}
          />
        </Row>
        <p className="px-4 py-3 text-[14px] text-label-2">{details.join(' · ')}</p>
        <div className="flex flex-wrap gap-2 px-4 py-3">
          <Button onClick={() => void leave('switch')}>
            <LuRepeat className="size-4" aria-hidden />
            {t('account.switch')}
          </Button>
          <Button onClick={() => void leave('logout')}>
            <LuLogOut className="size-4" aria-hidden />
            {t('account.signOut')}
          </Button>
          <span className="flex-1" />
          <Button
            variant="ghost"
            className="text-expense"
            onClick={() => {
              setPassword('')
              setDeleteError(undefined)
              setDeleteNotice(undefined)
              setConfirmDelete(true)
            }}
          >
            <LuTrash2 className="size-4" aria-hidden />
            {t('account.delete')}
          </Button>
        </div>
      </Group>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => !busy && setConfirmDelete(false)}
        onConfirm={() => void remove()}
        title={t('account.deleteTitle', { name: vault.name })}
        body={t('account.deleteBody')}
        confirmLabel={t('account.deleteConfirm')}
        cancelLabel={t('common.cancel')}
        confirmDisabled={!password || busy}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void remove()
          }}
        >
          <PasswordField label={t('gate.password')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} error={deleteError} autoFocus />
          {deleteNotice && (
            <p className="mt-3 flex items-start gap-2 text-[14px] font-medium text-expense" role="alert">
              <LuTriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {deleteNotice}
            </p>
          )}
        </form>
      </ConfirmDialog>
    </div>
  )
}
