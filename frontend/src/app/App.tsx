// Raiz do app: tema, idioma, atalhos de teclado, rotas, folha de lançamento e avisos.

import { useEffect, useLayoutEffect, useRef } from 'react'
import { start, useSession } from '../data/session'
import { getSettings, onStoreError, updateSettings, useSettings } from '../data/store'
import type { Theme } from '../data/types'
import { useI18n } from '../i18n'
import { Account } from '../screens/Account'
import { Banks } from '../screens/banks/Banks'
import { CardSheet } from '../screens/cards/CardSheet'
import { Cards } from '../screens/cards/Cards'
import { PurchaseSheet } from '../screens/cards/PurchaseSheet'
import { TransferSheet } from '../screens/transfers/TransferSheet'
import { WalletCheckSheet } from '../screens/transfers/WalletCheckSheet'
import { Categories } from '../screens/categories/Categories'
import { EntrySheet } from '../screens/entry/EntrySheet'
import { Export } from '../screens/Export'
import { Home } from '../screens/home/Home'
import { Investments } from '../screens/investments/Investments'
import { Print } from '../screens/Print'
import { ReminderSheet } from '../screens/reminders/ReminderSheet'
import { Reminders } from '../screens/reminders/Reminders'
import { Reports } from '../screens/reports/Reports'
import { Settings } from '../screens/Settings'
import { Gate } from '../screens/gate/Gate'
import { focusTransactionsSearch, Transactions } from '../screens/transactions/Transactions'
import { EmptyState } from '../ui/primitives'
import { Toaster, toast } from '../ui/toast'
import { openNewEntry } from './entrySheet'
import { Layout } from './Layout'
import { navigate, resetRoute, useRoute } from './router'
import { canAnimateViews, withViewTransition } from '../lib/viewTransition'

const darkQuery = () => window.matchMedia?.('(prefers-color-scheme: dark)')

export function resolveTheme(theme: Theme): 'dark' | 'light' {
  if (theme === 'system') return darkQuery()?.matches === false ? 'light' : 'dark'
  return theme
}

export function applyTheme(theme: Theme, animate = false): void {
  const resolved = resolveTheme(theme)
  const root = document.documentElement
  const update = () => {
    root.classList.toggle('dark', resolved === 'dark')
    root.classList.toggle('light', resolved === 'light')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#000000' : '#f2f2f7')
  }
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (animate && canAnimateViews() && !reduced && root.classList.contains(resolved === 'dark' ? 'light' : 'dark')) {
    withViewTransition(update)
  } else {
    update()
  }
}

function useTheme(theme: Theme) {
  useEffect(() => {
    applyTheme(theme, true)
    if (theme !== 'system') return
    const query = darkQuery()
    const onChange = () => applyTheme('system', true)
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
  }, [theme])
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  // Campo de uma folha que está fechando (salvou e já apertou N): o foco ainda está nele, mas não
  // é mais digitação.
  if (el?.closest?.('[data-leave]')) return false
  return Boolean(el?.closest?.('input, textarea, select, [contenteditable="true"], [role="listbox"], [role="menu"]'))
}

/** Há diálogo aberto? Os que estão fechando (animação de saída, data-leave) não contam. */
function hasOpenDialog(): boolean {
  return [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some((d) => !d.querySelector('[data-leave]'))
}

function useShortcuts() {
  const route = useRoute()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      if (hasOpenDialog()) return
      const key = e.key.toLowerCase()
      if (key === 'n') {
        e.preventDefault()
        openNewEntry()
      } else if (key === '/') {
        e.preventDefault()
        if (route.path !== '/transactions') navigate('/transactions')
        focusTransactionsSearch()
      } else if (key === 'h') {
        e.preventDefault()
        // Tecla segurada: só a primeira vale. As repetições do teclado faziam os valores piscarem
        // e gravavam uma vez cada; o fim dependia de o número de repetições ser par ou ímpar.
        if (!e.repeat) updateSettings({ hideValues: !getSettings().hideValues })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [route.path])
}

function Screen({ path }: { path: string }) {
  const { t } = useI18n()
  switch (path) {
    case '/':
      return <Home />
    case '/transactions':
      return <Transactions />
    case '/cards':
      return <Cards />
    case '/reminders':
      return <Reminders />
    case '/investments':
      return <Investments />
    case '/banks':
      return <Banks />
    case '/categories':
      return <Categories />
    case '/reports':
      return <Reports />
    case '/export':
      return <Export />
    case '/settings':
      return <Settings />
    case '/account':
      return <Account />
    case '/print':
      return <Print />
    default:
      return <EmptyState title={t('errors.pageNotFound')} action={<a className="font-semibold text-accent" href="#/">{t('nav.home')}</a>} />
  }
}

/** O app com um cofre aberto: barra lateral, telas, atalhos e a folha de lançamento. */
function Shell() {
  const route = useRoute()
  useShortcuts()
  return (
    <>
      <Layout>
        <div key={route.path}>
          <Screen path={route.path} />
        </div>
      </Layout>
      <EntrySheet />
      <ReminderSheet />
      <PurchaseSheet />
      <CardSheet />
      <TransferSheet />
      <WalletCheckSheet />
    </>
  )
}

export function App() {
  const settings = useSettings()
  const session = useSession()
  const i18n = useI18n()
  const { t } = i18n

  useTheme(settings.theme)

  useEffect(() => {
    void start()
  }, [])

  useEffect(() => {
    document.documentElement.lang = i18n.locale
  }, [i18n.locale])

  // Sair, trocar de cofre ou excluir: o endereço volta ao começo. Antes ficavam a tela e os filtros
  // do cofre anterior (a busca à vista na barra de endereço, e o próximo cofre abria nela, com
  // "Nada encontrado com esses filtros"). Com a sessão vencida, não: entrando de novo, a pessoa
  // continua onde estava.
  const leftVault = session.status === 'locked' && (session.reason === 'logout' || session.reason === 'switch' || session.reason === 'deleted')
  useEffect(() => {
    if (leftVault) resetRoute()
  }, [leftVault])
  // A tela e os filtros guardados no endereço valem só para o cofre em que foram abertos: entrando
  // em outro (pela tela trancada, ou depois do Voltar do navegador na tela de entrada), começa do
  // Início. Antes de desenhar, para a tela do outro cofre não aparecer nem por um instante.
  const openVaultId = session.status === 'open' ? session.vault.id : null
  const lastVaultId = useRef<string | null>(null)
  // Passou pela tela de entrada desde que a página abriu (a pessoa escolheu o cofre ali).
  const sawGate = useRef(false)
  useEffect(() => {
    if (session.status === 'locked') sawGate.current = true
  }, [session.status])
  useLayoutEffect(() => {
    if (!openVaultId) return
    // Depois de recarregar a página e escolher um cofre na tela de entrada, o cofre da tela vem do
    // histórico (abaixo). Abrindo direto pela sessão, o endereço carregado vale como está.
    const stamped = sawGate.current ? (history.state as { lumeVault?: string } | null)?.lumeVault : undefined
    const routeVault = lastVaultId.current ?? stamped
    if (routeVault && routeVault !== openVaultId) resetRoute()
    lastVaultId.current = openVaultId
  }, [openVaultId])
  // Cada entrada do histórico guarda o cofre em que foi aberta: Voltar, recarregar e entrar em outro
  // cofre levava a tela e os filtros do anterior.
  const routeKey = useRoute().key
  useEffect(() => {
    const state = history.state as { lumeVault?: string } | null
    if (openVaultId && state?.lumeVault !== openVaultId) history.replaceState({ ...state, lumeVault: openVaultId }, '')
  }, [openVaultId, routeKey])

  useEffect(
    () =>
      onStoreError((code) => {
        if (code === 'offline') toast.error(t('sync.offlineToast'), { duration: 8000 })
        else if (code === 'online') toast(t('sync.online'))
        else if (code === 'conflict') toast.info(t('sync.conflict'))
        else if (code === 'storage') toast.error(t('sync.storageToast'), { duration: 10000 })
        else if (code === 'storage-ok') toast(t('sync.storageOk'))
        else if (code === 'swap-storage') toast.error(t('sync.swapStorage'), { duration: 10000 })
        else toast.error(t('sync.saveFailed'), { duration: 8000 })
      }),
    [t],
  )

  return (
    <>
      {session.status === 'open' ? <Shell /> : <Gate />}
      <Toaster closeLabel={t('common.close')} />
    </>
  )
}
