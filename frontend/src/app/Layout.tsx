// Estrutura: barra lateral translúcida (desktop) ou barra superior com gaveta (telas estreitas).

import { Dialog, DialogBackdrop, DialogPanel, Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  LuArrowLeftRight,
  LuBell,
  LuChevronsUpDown,
  LuCircleUser,
  LuCreditCard,
  LuCloudOff,
  LuLogOut,
  LuRepeat,
  LuEye,
  LuEyeOff,
  LuMenu,
  LuMinus,
  LuPlus,
  LuTrendingUp,
  LuX,
} from 'react-icons/lu'
import { cn } from '../lib/cn'
import { useToday } from '../lib/useToday'
import { attentionCount } from '../data/reminders'
import { fullName, useAccount, useVault } from '../data/session'
import { updateSettings, useData, useSettings, useSyncStatus } from '../data/store'
import { useI18n } from '../i18n'
import { Avatar, initialsOf } from '../ui/Avatar'
import { ToneIcon } from '../ui/display'
import { openNewEntry, type EntryKind } from './entrySheet'
import { openPurchase } from './cardSheets'
import { openReminder } from './reminderSheet'
import { openTransfer } from './transferSheets'
import { leave, LeaveDialog } from './leave'
import { NAV_GROUPS, type NavItem } from './nav'
import { href, navigate, useRoute } from './router'

/** O ícone oficial do app (o mesmo da aba do navegador). */
export function LumeMark({ className }: { className?: string }) {
  return <img src="/favicon.svg" alt="" aria-hidden width={28} height={28} draggable={false} className={cn('size-7 shrink-0 rounded-[7px] ring-1 ring-white/10', className)} />
}

function NewMenu({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n()
  const items: { kind: EntryKind; label: string; icon: ReactNode }[] = [
    { kind: 'expense', label: t('nav.newExpense'), icon: <LuMinus className="size-3.5" /> },
    { kind: 'income', label: t('nav.newIncome'), icon: <LuPlus className="size-3.5" /> },
    { kind: 'investment', label: t('nav.newInvestment'), icon: <LuTrendingUp className="size-3.5" /> },
  ]
  const tones: Record<EntryKind, string> = { expense: 'var(--lume-red)', income: 'var(--lume-green)', investment: 'var(--lume-purple)' }
  return (
    <Menu>
      <MenuButton
        className={cn(
          // shrink-0: na barra lateral de uma janela baixa (1093×614), a coluna espremia o botão para
          // 22 px de altura; ela rola, então o botão fica com a altura inteira.
          'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-[10px] bg-accent-fill font-semibold text-white transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.98] data-open:brightness-110',
          compact ? 'size-9 justify-center' : 'h-10 w-full justify-start px-3 text-[15px]',
        )}
        aria-label={t('nav.new')}
      >
        <LuPlus className="size-[18px] shrink-0" strokeWidth={2.4} aria-hidden />
        {!compact && (
          <>
            <span>{t('nav.new')}</span>
            <kbd className="ml-auto rounded-[5px] px-1.5 py-px font-sans text-[11.5px] font-medium text-white ring-1 ring-white/35">N</kbd>
          </>
        )}
      </MenuButton>
      <MenuItems
        anchor={compact ? 'bottom end' : 'bottom start'}
        transition
        className="bg-popover z-[70] w-(--button-width) min-w-52 rounded-xl p-1 shadow-popover ring-1 ring-sep/60 [--anchor-gap:8px] origin-top transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=top]:origin-bottom"
      >
        {items.map((item) => (
          <MenuItem key={item.kind}>
            <button
              type="button"
              onClick={() => openNewEntry(item.kind)}
              className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[15px] font-medium data-focus:bg-fill"
            >
              <ToneIcon color={tones[item.kind]} size={28} round>
                {item.icon}
              </ToneIcon>
              {item.label}
            </button>
          </MenuItem>
        ))}
        <MenuItem>
          <button
            type="button"
            onClick={() => openTransfer()}
            className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[15px] font-medium data-focus:bg-fill"
          >
            <ToneIcon color="var(--lume-teal)" size={28} round>
              <LuArrowLeftRight className="size-3.5" />
            </ToneIcon>
            {t('nav.newTransfer')}
          </button>
        </MenuItem>
        <div className="mx-3 my-1 h-px bg-sep/60" role="separator" />
        <MenuItem>
          <button
            type="button"
            onClick={() => openPurchase()}
            className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[15px] font-medium data-focus:bg-fill"
          >
            <ToneIcon color="var(--lume-red)" size={28} round>
              <LuCreditCard className="size-3.5" />
            </ToneIcon>
            {t('nav.newPurchase')}
          </button>
        </MenuItem>
        <MenuItem>
          <button
            type="button"
            onClick={() => openReminder()}
            className="group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[15px] font-medium data-focus:bg-fill"
          >
            <ToneIcon color="var(--lume-accent)" size={28} round>
              <LuBell className="size-3.5" />
            </ToneIcon>
            {t('nav.newReminder')}
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  )
}

function NavLink({ item, active, attention, onNavigate }: { item: NavItem; active: boolean; attention: number; onNavigate?: () => void }) {
  const { t } = useI18n()
  const Icon = item.icon
  return (
    <a
      href={href(item.path)}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        // 36 px na gaveta do celular (toque); 32 px na barra do computador, para os grupos caberem.
        'group flex h-9 items-center gap-3 rounded-[8px] px-3 text-[15px] font-medium transition-colors duration-150 lg:h-8',
        // No alto contraste do Windows, o fundo e a cor do tema somem: a tela aberta ganha as cores de
        // seleção do sistema, senão só o ícone a diferenciaria. Com "mais contraste", o texto fica pleno.
        active
          ? 'bg-fill text-label forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:outline-[CanvasText] forced-colors:forced-color-adjust-none'
          : 'text-label-2 hover:bg-fill-2 hover:text-label contrast-more:text-label',
      )}
    >
      {/* O ícone é SVG, que o alto contraste não recolore: lá, ele herda a cor do texto. */}
      <Icon
        className={cn('size-[18px] shrink-0 transition-colors forced-colors:text-inherit', active ? 'text-accent' : 'text-label-2 group-hover:text-label contrast-more:text-label')}
        aria-hidden
      />
      {t(item.key)}
      {item.path === '/reminders' && attention > 0 && (
        <>
          <span
            className="ml-auto rounded-full bg-expense/25 px-1.5 text-[12px] font-semibold text-label tabular-nums forced-colors:border forced-colors:border-current forced-colors:bg-transparent forced-colors:text-inherit"
            aria-hidden
            data-testid="nav-reminders-badge"
          >
            {attention}
          </span>
          <span className="sr-only">({t('reminders.attention', { count: attention })})</span>
        </>
      )}
    </a>
  )
}

/**
 * O menu em grupos: Início sozinho e, depois, Dia a dia, Patrimônio, Análise e Ajustes, cada um com
 * o título em cima. Cada grupo é uma lista com o nome do grupo, que o leitor de tela diz ("Dia a dia,
 * lista, 3 itens"); o título não é um cabeçalho, para não entrar antes do `h1` da página.
 */
function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n()
  const route = useRoute()
  const data = useData()
  const { today } = useToday()
  // A barra e a gaveta podem estar montadas juntas: um prefixo por lista, para os ids não repetirem.
  const uid = useId()
  // Atrasados e de hoje: o número ao lado de "Lembretes".
  const attention = attentionCount(data.reminders, today)
  return (
    // 12 px entre os grupos: com eles, a lista inteira cabe numa janela de 768 px de altura.
    <nav aria-label={t('nav.menu')} className="flex flex-col gap-3">
      {NAV_GROUPS.map((group) => {
        const titleId = `${uid}-${group.id}`
        return (
          <div key={group.id}>
            {group.title && (
              // Escondido do leitor de tela: ele já diz o título como nome da lista logo abaixo, e assim
              // não o lê duas vezes.
              <p id={titleId} aria-hidden className="mb-1 px-3 text-[12px] leading-4 font-semibold text-label-2 contrast-more:text-label">
                {t(group.title)}
              </p>
            )}
            <ul aria-labelledby={group.title ? titleId : undefined} className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <li key={item.path}>
                  <NavLink item={item} active={route.path === item.path || Boolean(item.also?.includes(route.path))} attention={attention} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

/**
 * Parte que rola da barra: só o menu, entre o alto (logo e Novo) e o pé (Ocultar valores, Salvo no
 * cofre e a conta), que ficam sempre à vista. Antes, numa janela baixa (1366×768 com 125%), a barra
 * inteira rolava e a conta só aparecia rolando. A borda esmaece quando há mais para cima ou para
 * baixo, e o item da tela aberta (ou o que recebe o foco) rola para a vista.
 */
/** Altura, em px, da borda esmaecida da lista quando há mais itens daquele lado (scroll-py-7 é igual). */
const FADE = 28

/**
 * Rola só a lista até o item ficar inteiro à vista, com um respiro fora do esmaecido. Não usa
 * `scrollIntoView`: no Chrome e no Edge, ele leva junto o ponto de onde o Tab parte, e o primeiro Tab
 * depois de abrir ou trocar de tela caía no menu, e não no começo da página.
 */
function reveal(list: HTMLElement, item: Element) {
  // Numa janela muito baixa, quem rola é a barra inteira, e não a lista (veja SidebarContent).
  const scroller = list.scrollHeight > list.clientHeight + 1 ? list : list.closest<HTMLElement>('[data-sidebar]')
  if (!scroller) return
  const box = scroller.getBoundingClientRect()
  const rect = item.getBoundingClientRect()
  // A folga é a altura do esmaecido (FADE): o item fica inteiro fora dele.
  const room = Math.max(0, Math.min(FADE, (box.height - rect.height) / 2))
  if (rect.top < box.top + room) scroller.scrollTop -= box.top + room - rect.top
  else if (rect.bottom > box.bottom - room) scroller.scrollTop += rect.bottom - (box.bottom - room)
}

function NavScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const route = useRoute()
  const [edges, setEdges] = useState({ above: false, below: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      // Cortar só o respiro de 4 px (py-1) da lista não esconde item nenhum: nada esmaece.
      const above = el.scrollTop > 4
      const below = el.scrollHeight - el.clientHeight - el.scrollTop > 4
      setEdges((e) => (e.above === above && e.below === below ? e : { above, below }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    // Janela menor ou zoom (Ctrl+) com a tela aberta: o item dela volta para a vista. Só logo depois
    // de a janela mudar de tamanho, para não desfazer a rolagem de quem está percorrendo a lista. O
    // evento da janela pode chegar antes de a barra ter a altura nova (o `h-dvh` assenta depois): o
    // item volta de novo quando a lista ou a barra mudam de tamanho no segundo seguinte.
    const revealActive = () => {
      const item = el.querySelector('[aria-current="page"]')
      if (item) reveal(el, item)
    }
    let revealUntil = 0
    const onResize = () => {
      revealActive()
      revealUntil = performance.now() + 1000
    }
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            update()
            if (performance.now() < revealUntil) revealActive()
          })
    observer?.observe(el)
    if (el.firstElementChild) observer?.observe(el.firstElementChild)
    const sidebar = el.closest('[data-sidebar]')
    if (sidebar) observer?.observe(sidebar)
    window.addEventListener('resize', onResize)
    return () => {
      el.removeEventListener('scroll', update)
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
    }
  }, [])
  useEffect(() => {
    const item = ref.current?.querySelector('[aria-current="page"]')
    if (ref.current && item) reveal(ref.current, item)
  }, [route.path])
  // A borda esmaece até 45%, não até sumir: o pedaço do item seguinte continua aparecendo, e é ele
  // que mostra que a lista continua (até 0%, a lista parecia acabar num vão vazio).
  const edge = 'rgb(0 0 0 / 0.45)'
  const mask = `linear-gradient(to bottom, ${edges.above ? edge : 'black'} 0, black ${edges.above ? FADE : 0}px, black calc(100% - ${edges.below ? FADE : 0}px), ${edges.below ? edge : 'black'} 100%)`
  return (
    <div
      ref={ref}
      data-nav-scroll
      data-more-above={edges.above || undefined}
      data-more-below={edges.below || undefined}
      onFocus={(e) => ref.current && reveal(ref.current, e.target)}
      // No alto contraste e com "mais contraste", nada esmaece: o texto da borda fica pleno.
      className="-mx-4 min-h-0 flex-1 scroll-py-7 overflow-y-auto overscroll-contain px-4 py-1 [mask-image:var(--nav-mask)] contrast-more:[mask-image:none] forced-colors:[mask-image:none] [@media(max-height:479px)]:flex-none [@media(max-height:479px)]:overflow-visible"
      style={edges.above || edges.below ? ({ '--nav-mask': mask } as CSSProperties) : undefined}
    >
      {children}
    </div>
  )
}

function PrivacyToggle({ withLabel = true }: { withLabel?: boolean }) {
  const { t } = useI18n()
  const { hideValues } = useSettings()
  const Icon = hideValues ? LuEyeOff : LuEye
  const label = hideValues ? t('nav.showValues') : t('nav.hideValues')
  return (
    <button
      type="button"
      onClick={() => updateSettings({ hideValues: !hideValues })}
      aria-label={label}
      title={`${label} (H)`}
      className={cn(
        'flex h-9 items-center gap-3 rounded-[8px] px-3 text-[15px] font-medium text-label-2 transition-colors hover:bg-fill-2 hover:text-label',
        !withLabel && 'size-9 justify-center px-0',
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
      {withLabel && label}
    </button>
  )
}

function SyncIndicator() {
  const { t } = useI18n()
  const sync = useSyncStatus()
  return (
    <p className="flex h-6 items-center gap-2 px-3 text-[12.5px] text-label-2" role="status" aria-live="polite">
      {sync === 'offline' ? (
        <>
          <LuCloudOff className="size-3.5 text-warn" aria-hidden />
          <span className="text-warn">{t('sync.offline')}</span>
        </>
      ) : (
        <>
          <span className={cn('size-1.5 rounded-full transition-colors duration-300', sync === 'saving' ? 'animate-pulse bg-accent' : 'bg-income')} aria-hidden />
          {sync === 'saving' ? t('sync.saving') : t('sync.saved')}
        </>
      )}
    </p>
  )
}

/** Dono e cofre na base da barra lateral, com o menu Minha conta · Trocar de cofre · Sair. */
function AccountMenu({ onNavigate, compact = false }: { onNavigate?: () => void; compact?: boolean }) {
  const { t } = useI18n()
  const account = useAccount()
  const vault = useVault()
  const route = useRoute()
  if (!account || !vault) return null
  const initials = initialsOf(account.firstName, account.lastName)
  const itemClass = 'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium data-focus:bg-fill'
  return (
    <Menu>
      <MenuButton
        aria-label={t('nav.accountMenu')}
        // Nome e cofre compridos terminam em "…": passando o mouse, aparecem inteiros.
        title={`${fullName(account)} · ${vault.name}`}
        className={cn(
          'group flex items-center gap-3 rounded-xl text-left transition-colors duration-150 hover:bg-fill-2 data-open:bg-fill-2',
          compact ? 'size-10 justify-center' : 'w-full px-2 py-2',
          route.path === '/account' && !compact && 'bg-fill',
        )}
      >
        <Avatar photo={account.photo} initials={initials} size={compact ? 'sm' : 'md'} />
        {!compact && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{fullName(account)}</span>
              <span className="block truncate text-[12.5px] text-label-2">{vault.name}</span>
            </span>
            <LuChevronsUpDown className="size-4 shrink-0 text-label-3 group-hover:text-label-2" aria-hidden />
          </>
        )}
      </MenuButton>
      <MenuItems
        anchor={compact ? 'bottom end' : 'top start'}
        transition
        className="bg-popover z-[70] w-(--button-width) min-w-60 rounded-xl p-1 shadow-popover ring-1 ring-sep/60 [--anchor-gap:8px] origin-bottom transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=bottom]:origin-top"
      >
        <div className="px-3 pt-2 pb-2.5">
          <p className="truncate text-[14px] font-semibold" title={fullName(account)}>
            {fullName(account)}
          </p>
          <p className="truncate text-[12.5px] text-label-2" title={account.email}>
            {account.email}
          </p>
          {/* No celular, o nome do cofre só aparece aqui. */}
          <p className="mt-0.5 truncate text-[12.5px] text-label-3" title={vault.name}>
            {t('nav.currentVault', { name: vault.name })}
          </p>
        </div>
        <div className="my-1 h-px bg-sep/60" />
        <MenuItem>
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              onNavigate?.()
              navigate('/account')
            }}
          >
            <LuCircleUser className="size-[18px]" aria-hidden />
            {t('nav.account')}
          </button>
        </MenuItem>
        <MenuItem>
          <button type="button" className={itemClass} onClick={() => void leave('switch')}>
            <LuRepeat className="size-[18px]" aria-hidden />
            {t('nav.switchVault')}
          </button>
        </MenuItem>
        <MenuItem>
          <button type="button" className={itemClass} onClick={() => void leave('logout')}>
            <LuLogOut className="size-[18px]" aria-hidden />
            {t('nav.signOut')}
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  )
}

function SidebarContent({ onNavigate, onClose }: { onNavigate?: () => void; onClose?: () => void }) {
  const { t } = useI18n()
  return (
    // Numa janela muito baixa (celular deitado), o alto e o pé fixos deixariam espaço para um item
    // ou nenhum: abaixo de 480 px de altura, a barra inteira rola, como antes.
    <div data-sidebar className="flex h-full flex-col px-4 pt-6 pb-4 [@media(max-height:479px)]:overflow-y-auto [@media(max-height:479px)]:overscroll-contain">
      <div className="flex shrink-0 flex-col gap-5 pb-4">
        <div className="flex items-center justify-between">
          <a href={href('/')} onClick={onNavigate} className="flex items-center gap-2.5 px-2">
            <LumeMark />
            <span className="text-[19px] font-semibold tracking-[-0.015em]">Lume</span>
          </a>
          {/* O × da gaveta fica na linha do logotipo, e não preso no canto: numa janela muito baixa a
              gaveta inteira rola, e preso ele cobria os itens que passavam por baixo. */}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="-my-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-full text-label-2 hover:bg-fill-2 contrast-more:text-label"
            >
              <LuX className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <NewMenu />
      </div>
      <NavScroll>
        <NavList onNavigate={onNavigate} />
      </NavScroll>
      <div className="flex shrink-0 flex-col gap-1.5 pt-3">
        <PrivacyToggle />
        <SyncIndicator />
        <div className="mt-1 border-t border-sep/50 pt-2.5">
          <AccountMenu onNavigate={onNavigate} />
        </div>
      </div>
    </div>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [drawer, setDrawer] = useState(false)
  return (
    <div className="flex h-dvh overflow-hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:rounded-lg focus:bg-accent-fill focus:px-3 focus:py-2 focus:text-white">
        {t('nav.skipToContent')}
      </a>
      <aside className="bg-sidebar relative z-10 hidden w-[276px] shrink-0 border-r border-sep/50 lg:block">
        <SidebarContent />
      </aside>

      <div className="relative z-[1] flex min-w-0 flex-1 flex-col">
        <header className="bg-sidebar sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-sep/50 px-3 lg:hidden">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label={t('nav.menu')}
            aria-expanded={drawer}
            className="grid size-9 place-items-center rounded-lg text-label-2 hover:bg-fill-2 hover:text-label"
          >
            <LuMenu className="size-5" aria-hidden />
          </button>
          <a href={href('/')} className="flex items-center gap-2">
            <LumeMark className="size-6 rounded-[6px]" />
            <span className="text-[17px] font-semibold tracking-[-0.015em]">Lume</span>
          </a>
          <div className="ml-auto flex items-center gap-1">
            <PrivacyToggle withLabel={false} />
            <NewMenu compact />
            <AccountMenu compact />
          </div>
        </header>

        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
          <div className="mx-auto w-full max-w-[1320px] px-4 pt-6 pb-24 sm:px-6 lg:px-12 lg:pt-10">{children}</div>
        </main>
      </div>

      <LeaveDialog />
      {/* Com nome, o leitor de tela diz "Menu, caixa de diálogo" ao abrir a gaveta (antes, só "caixa de diálogo"). */}
      <Dialog open={drawer} onClose={setDrawer} aria-label={t('nav.menu')} className="relative z-50 lg:hidden">
        <DialogBackdrop transition className="fixed inset-0 bg-black/45 transition-opacity duration-300 data-closed:opacity-0" />
        <DialogPanel
          transition
          className="bg-sidebar fixed inset-y-0 left-0 w-[290px] border-r border-sep/50 shadow-2xl transition duration-300 ease-apple data-closed:-translate-x-full"
        >
          <SidebarContent onNavigate={() => setDrawer(false)} onClose={() => setDrawer(false)} />
        </DialogPanel>
      </Dialog>
    </div>
  )
}
