// Data de hoje e período do dia que se atualizam sozinhos: com o app aberto de um dia para o
// outro (ou da manhã para a tarde), o Início troca a saudação, a data e o mês do resumo, e a lista
// troca "Hoje" por "Ontem" exatamente na meia-noite.

import { useSyncExternalStore } from 'react'
import { todayISO, type ISODate } from './dates'

export type DayPart = 'morning' | 'afternoon' | 'evening'

export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  return 'evening'
}

/** Milissegundos até a próxima virada: a meia-noite ou a troca de período (5 h, 12 h e 18 h). */
export function msUntilNextChange(now: Date): number {
  const next = new Date(now)
  const hour = [5, 12, 18].find((h) => h > now.getHours())
  if (hour === undefined) next.setDate(next.getDate() + 1)
  next.setHours(hour ?? 0, 0, 0, 0)
  return Math.max(0, next.getTime() - now.getTime())
}

function read(): string {
  const now = new Date()
  return `${todayISO(now)}|${dayPart(now.getHours())}`
}

const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())
let stop: (() => void) | null = null

/**
 * Um relógio só para todas as telas: avisa na virada (um timer para a hora exata), a cada 30 s (o
 * relógio do sistema pode ser acertado, e o timer não acompanha) e ao voltar para a janela.
 */
function start(): () => void {
  let timer = 0
  const arm = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(wake, msUntilNextChange(new Date()))
  }
  const wake = () => {
    notify()
    arm()
  }
  arm()
  const interval = window.setInterval(notify, 30_000)
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('focus', wake)
  return () => {
    window.clearTimeout(timer)
    window.clearInterval(interval)
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('focus', wake)
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  stop ??= start()
  return () => {
    listeners.delete(onChange)
    if (listeners.size === 0) {
      stop?.()
      stop = null
    }
  }
}

export function useToday(): { today: ISODate; part: DayPart } {
  // Um texto só: o React não redesenha quando nada mudou. Lido a cada desenho, então um desenho
  // por outro motivo (salvar, digitar) também já vê o dia certo.
  const key = useSyncExternalStore(subscribe, read, read)
  const [today, part] = key.split('|') as [ISODate, DayPart]
  return { today, part }
}
