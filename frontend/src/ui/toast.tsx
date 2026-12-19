// Avisos rápidos no rodapé ("Despesa salva", "Banco excluído · Desfazer").
//
// Ficam num portal direto no <body>, fora da árvore do app: com uma folha aberta, o Headless UI
// deixa a árvore do app inerte (sem clique e escondida dos leitores de tela). Assim o "Desfazer"
// funciona mesmo com o formulário aberto ("Salvar e criar outro"), o aviso é lido em voz alta e o
// clique no aviso não conta como "clique fora" (a folha não fecha).

import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { LuCircleAlert, LuCircleCheck, LuInfo, LuX } from 'react-icons/lu'
import { cn } from '../lib/cn'
import { useSettings } from '../data/store'

export type ToastTone = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  tone: ToastTone
  message: string
  /**
   * O mesmo aviso com os valores escondidos ("Faltam •••••"): é o que aparece enquanto "Ocultar
   * valores" está ligado, também quando ele é ligado com o aviso já na tela (tecla H, outra aba).
   */
  masked?: string
  action?: { label: string; onClick: () => void }
  leaving?: boolean
}

let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const timers = new Map<number, number>()
/** Quando cada aviso sai (enquanto corre) ou quanto falta (enquanto está pausado). Mede com
 *  performance.now(), que só anda para a frente: o relógio do sistema pode ser acertado no meio. */
const ends = new Map<number, number>()
const remaining = new Map<number, number>()
/**
 * Com o mouse ou o foco num aviso, nenhum sai sozinho (WCAG 2.2.1, tempo ajustável): quem lê
 * devagar ou chega pelo teclado ainda alcança o "Desfazer". Ao sair, cada um volta a contar do
 * que faltava (pelo menos 1,5 s).
 */
let paused = false
/** Aviso com o mouse ou o foco: se ele sair da tela (clicou em "Desfazer"), os outros voltam a contar. */
let holder: number | null = null

function startTimer(id: number, ms: number) {
  timers.set(id, window.setTimeout(() => remove(id), ms))
  ends.set(id, performance.now() + ms)
}

function pauseAll(id: number) {
  holder = id
  if (paused) return
  paused = true
  for (const [key, timer] of timers) {
    window.clearTimeout(timer)
    remaining.set(key, Math.max(0, (ends.get(key) ?? 0) - performance.now()))
  }
  timers.clear()
}

function resumeAll() {
  holder = null
  if (!paused) return
  paused = false
  for (const [id, ms] of remaining) startTimer(id, Math.max(ms, 1500))
  remaining.clear()
}

function forget(id: number) {
  window.clearTimeout(timers.get(id))
  timers.delete(id)
  ends.delete(id)
  remaining.delete(id)
  if (holder === id) resumeAll()
}

function remove(id: number) {
  items = items.map((t) => (t.id === id ? { ...t, leaving: true } : t))
  emit()
  window.setTimeout(() => {
    items = items.filter((t) => t.id !== id)
    emit()
  }, 220)
  forget(id)
}

export function toast(message: string, options: { tone?: ToastTone; action?: ToastItem['action']; duration?: number; masked?: string } = {}): number {
  const id = nextId++
  const item: ToastItem = { id, tone: options.tone ?? 'success', message, masked: options.masked, action: options.action }
  // No máximo 3 na tela: o mais antigo sai para dar lugar ao novo. O que já está saindo (o do
  // "Desfazer" clicado) não conta: antes, desfazer a terceira de três exclusões seguidas tirava da
  // tela o aviso da primeira, e o "Desfazer" dela se perdia (o mesmo em Bancos e Lançamentos).
  const live = items.filter((t) => !t.leaving)
  for (const dropped of live.slice(0, -2)) forget(dropped.id)
  const kept = new Set(live.slice(-2).map((t) => t.id))
  items = [...items.filter((t) => t.leaving || kept.has(t.id)), item]
  emit()
  // Com ação ("Desfazer"), 10 s: dá tempo de ler, decidir e alcançar o botão.
  const duration = options.duration ?? (options.action ? 10_000 : options.tone === 'error' ? 6000 : 3200)
  if (paused) remaining.set(id, duration)
  else startTimer(id, duration)
  return id
}

type ToastOptions = { action?: ToastItem['action']; duration?: number }
toast.error = (message: string, options: ToastOptions = {}) => toast(message, { ...options, tone: 'error' })
toast.info = (message: string, options: ToastOptions = {}) => toast(message, { ...options, tone: 'info' })
toast.dismiss = remove

function useToasts() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => items,
    () => items,
  )
}

/**
 * Onde estava o foco antes de ir para um aviso (o clique no "Desfazer" leva o foco ao botão). O
 * aviso some logo depois e, sem isto, o foco ficava no corpo da página: com uma folha aberta, o que
 * se digitava não entrava em lugar nenhum até apertar Tab.
 */
let focusBefore: HTMLElement | null = null

/** Depois de usar um aviso: o foco volta para onde estava, se ele ficou no aviso ou se perdeu. */
function returnFocus(toaster: Element | null) {
  const active = document.activeElement
  const lost = !active || active === document.body || Boolean(toaster?.contains(active))
  if (lost && focusBefore?.isConnected) focusBefore.focus({ preventScroll: true })
  focusBefore = null
}

const TONE_ICON = { success: LuCircleCheck, error: LuCircleAlert, info: LuInfo }
const TONE_COLOR = { success: 'text-income', error: 'text-expense', info: 'text-accent' }

export function Toaster({ closeLabel }: { closeLabel: string }) {
  const list = useToasts()
  const hidden = useSettings().hideValues
  useEffect(() => () => timers.forEach((t) => window.clearTimeout(t)), [])
  return createPortal(
    <div
      className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center gap-2 px-4 max-sm:top-3 max-sm:bottom-auto"
      aria-live="polite"
      role="status"
      data-toaster=""
    >
      {list.map((item) => {
        const Icon = TONE_ICON[item.tone]
        return (
          <div
            key={item.id}
            className={cn(
              'bg-popover pointer-events-auto flex max-w-[min(32rem,100%)] items-center gap-3 rounded-full py-2.5 pr-2.5 pl-4 text-[14px] shadow-card ring-1 ring-sep/60',
              item.leaving ? 'opacity-0 transition-all duration-200 ease-out translate-y-2 scale-95' : 'fx-toast',
            )}
            role={item.tone === 'error' ? 'alert' : undefined}
            onPointerEnter={() => pauseAll(item.id)}
            onPointerLeave={resumeAll}
            onFocus={(e) => {
              pauseAll(item.id)
              const from = e.relatedTarget
              if (from instanceof HTMLElement && !from.closest('[data-toaster]')) focusBefore = from
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resumeAll()
            }}
          >
            <Icon className={cn('size-4 shrink-0', TONE_COLOR[item.tone])} aria-hidden />
            <span className="min-w-0 flex-1 font-medium">{hidden && item.masked ? item.masked : item.message}</span>
            {item.action && (
              <button
                type="button"
                className="rounded-full bg-fill px-3 py-1 font-semibold text-accent transition-colors hover:bg-fill-2 active:scale-95"
                onClick={(e) => {
                  const toaster = e.currentTarget.closest('[data-toaster]')
                  // Sai antes de a ação avisar o resultado ("… voltou para a lista."): assim o aviso
                  // novo não tira da tela o mais antigo, que ainda pode ser desfeito.
                  remove(item.id)
                  item.action!.onClick()
                  returnFocus(toaster)
                }}
              >
                {item.action.label}
              </button>
            )}
            <button
              type="button"
              className="grid size-6 place-items-center rounded-full text-label-3 transition-colors hover:bg-fill hover:text-label"
              onClick={(e) => {
                const toaster = e.currentTarget.closest('[data-toaster]')
                remove(item.id)
                returnFocus(toaster)
              }}
              aria-label={closeLabel}
            >
              <LuX className="size-3.5" aria-hidden />
            </button>
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
