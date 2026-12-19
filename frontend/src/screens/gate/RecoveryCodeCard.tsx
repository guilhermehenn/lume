// Mostra o código de recuperação uma única vez: copiar, baixar e confirmar que guardou.

import { useEffect, useRef, useState } from 'react'
import { LuCheck, LuCopy, LuDownload, LuLifeBuoy, LuTriangleAlert } from 'react-icons/lu'
import { useI18n } from '../../i18n'
import { cn } from '../../lib/cn'
import { todayISO } from '../../lib/dates'
import { downloadText } from '../../lib/download'
import { slugify } from '../../lib/text'
import { Button, CheckBox, Spinner } from '../../ui/primitives'
import { toast } from '../../ui/toast'
import { gateError } from './errors'

export function RecoveryCodeCard({
  code,
  vaultName,
  email,
  continueLabel,
  onContinue,
}: {
  code: string
  vaultName: string
  email: string
  continueLabel: string
  /** Chamado depois de o dono marcar que guardou o código. */
  onContinue: () => Promise<void> | void
}) {
  const i18n = useI18n()
  const { t } = i18n
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const titleRef = useRef<HTMLHeadingElement>(null)

  // O código aparece no lugar do botão que o pediu ("Criar cofre", "Trocar a senha e entrar",
  // "Gerar"), que some: o foco ia para o corpo da página, e o leitor de tela não dizia nada do
  // que só aparece uma vez. Vai para o título do cartão; o Tab seguinte chega em Copiar.
  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      toast(t('recovery.copied'))
    } catch {
      // Sem acesso à área de transferência (permissão negada, página sem foco): o código fica
      // selecionado na tela e o aviso diz como copiar pelo teclado.
      const target = document.getElementById('recovery-code')
      if (target) window.getSelection()?.selectAllChildren(target)
      toast.error(t('recovery.copyFailed'))
    }
  }

  const proceed = async () => {
    setBusy(true)
    setFailure(undefined)
    try {
      await onContinue()
    } catch (err) {
      // O cofre já existe e a sessão está aberta; só a carga falhou. Dá para tentar de novo aqui.
      setFailure(gateError(err, t))
    } finally {
      setBusy(false)
    }
  }

  // Recarregar ou fechar a aba com o código na tela pergunta antes, como em Minha conta: depois, ele
  // não aparece mais (ao criar o cofre, o app abre direto; no "Esqueci a senha", o antigo já não vale).
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const download = () => {
    // A data do computador: em UTC, à noite no Brasil o arquivo dizia o dia seguinte.
    const date = i18n.date(todayISO())
    downloadText(
      `${t('recovery.fileTitle')}\r\n\r\n${t('recovery.fileBody', { vault: vaultName, email, code, date }).replace(/\n/g, '\r\n')}\r\n`,
      `${t('recovery.fileName')}-${slugify(vaultName)}.txt`,
      'text/plain;charset=utf-8',
    )
  }

  return (
    <div className="fx-rise">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-income/15 text-income">
          <LuLifeBuoy className="size-6" aria-hidden />
        </span>
        <div>
          <h2 ref={titleRef} tabIndex={-1} className="text-[21px] font-semibold tracking-[-0.02em] outline-none">
            {t('recovery.title')}
          </h2>
          <p className="mt-1 text-[14.5px] text-label-2">{t('recovery.body')}</p>
        </div>
      </div>
      <p
        id="recovery-code"
        className="mt-5 flex flex-wrap justify-center rounded-2xl bg-fill-2 px-4 py-4 font-mono text-[20px] font-semibold tracking-[0.08em] text-label ring-1 ring-sep/50 select-all sm:text-[22px]"
        role="group"
        aria-label={t('recovery.codeLabel')}
      >
        {/* Quebra de linha só entre os grupos, nunca no meio de um. */}
        {code.split('-').map((group, i) => (
          <span key={i} className="whitespace-nowrap">
            {i > 0 && <span className="px-1 text-label-3">-</span>}
            {group}
          </span>
        ))}
      </p>
      <p className="mt-2 text-center text-[13px] font-medium text-warn">{t('recovery.once')}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button onClick={() => void copy()}>
          {copied ? <LuCheck className="size-4 text-income" aria-hidden /> : <LuCopy className="size-4" aria-hidden />}
          {t('recovery.copy')}
        </Button>
        <Button onClick={download}>
          <LuDownload className="size-4" aria-hidden />
          {t('recovery.download')}
        </Button>
      </div>
      {/* A caixa do navegador fica invisível por cima do cartão inteiro (continua sendo a caixa de
          verdade e recebe o clique); a que aparece é a do Lume. */}
      <label
        className={cn(
          // O contorno transparente do foco aparece no alto contraste do Windows, que apaga o anel.
          'relative mt-5 flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 ring-1 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-transparent',
          saved ? 'bg-income/10 ring-income/50' : 'bg-fill-2 ring-sep/50 hover:bg-fill',
        )}
      >
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="absolute inset-0 size-full cursor-pointer appearance-none rounded-2xl opacity-0"
        />
        <span className="mt-0.5">
          <CheckBox checked={saved} />
        </span>
        <span className="text-[15px] font-medium">{t('recovery.confirm')}</span>
      </label>
      {failure && (
        <p className="mt-4 flex items-center gap-2 text-[14px] font-medium text-expense" role="alert">
          <LuTriangleAlert className="size-4 shrink-0" aria-hidden />
          {failure}
        </p>
      )}
      <Button variant="primary" size="lg" className="mt-5 w-full" disabled={!saved || busy} onClick={() => void proceed()}>
        {busy && <Spinner />}
        {continueLabel}
      </Button>
    </div>
  )
}
