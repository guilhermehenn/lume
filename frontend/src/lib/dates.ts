// Datas de lançamento são texto "AAAA-MM-DD" (sem hora e sem fuso), como no banco.
// Assim um lançamento do dia 1º nunca "vira" dia 31 por causa do fuso horário.

import type { Language } from '../data/types'
import { cachedFormatter } from './intl'

export type ISODate = string // AAAA-MM-DD
export type MonthKey = string // AAAA-MM

const pad = (n: number) => String(n).padStart(2, '0')

export function toISODate(date: Date): ISODate {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function todayISO(now: Date = new Date()): ISODate {
  return toISODate(now)
}

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = fromISODate(value)
  return toISODate(d) === value
}

/** Soma dias a uma data AAAA-MM-DD (negativo volta). */
export function addDays(date: ISODate, days: number): ISODate {
  const d = fromISODate(date)
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

/** Anos aceitos num lançamento (os mesmos do servidor). */
export const MIN_YEAR = 1900
export const MAX_YEAR = 2199

/** Data válida e dentro dos anos aceitos. */
export function isEntryDate(value: unknown): value is ISODate {
  if (!isISODate(value)) return false
  const year = Number(value.slice(0, 4))
  return year >= MIN_YEAR && year <= MAX_YEAR
}

export function fromISODate(value: ISODate): Date {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12) // meio-dia evita bordas de horário de verão
}

export function monthOf(date: ISODate): MonthKey {
  return date.slice(0, 7)
}

export function currentMonth(now: Date = new Date()): MonthKey {
  return monthOf(todayISO(now))
}

export function addMonths(month: MonthKey, delta: number): MonthKey {
  const [y, m] = month.split('-').map(Number)
  const index = y * 12 + (m - 1) + delta
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`
}

export function monthRange(month: MonthKey): { from: ISODate; to: ISODate } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${pad(last)}` }
}

export function yearRange(year: number): { from: ISODate; to: ISODate } {
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}

export function lastMonths(count: number, end: MonthKey = currentMonth()): MonthKey[] {
  return Array.from({ length: count }, (_, i) => addMonths(end, i - count + 1))
}

export function inRange(date: ISODate, from?: ISODate, to?: ISODate): boolean {
  return (!from || date >= from) && (!to || date <= to)
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((fromISODate(b).getTime() - fromISODate(a).getTime()) / 86_400_000)
}

export type DateStyle = 'short' | 'medium' | 'long' | 'full'

const DATE_STYLES: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  short: { day: '2-digit', month: '2-digit', year: 'numeric' },
  medium: { day: 'numeric', month: 'short', year: 'numeric' },
  long: { weekday: 'long', day: 'numeric', month: 'long' },
  // "terça-feira, 8 de dezembro de 2026": o nome de cada dia do calendário para leitores de tela.
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
}

export function formatDate(date: ISODate, locale: string, style: DateStyle = 'medium'): string {
  return cachedFormatter(`date|${locale}|${style}`, () => new Intl.DateTimeFormat(locale, DATE_STYLES[style])).format(fromISODate(date))
}

/** Data e hora de um instante (ISO completo, com ou sem fuso), no fuso deste computador:
 *  "20 de nov. de 2026, 07:00". Vazio se o texto não for uma data. */
export function formatDateTime(isoDateTime: string, locale: string): string {
  const when = new Date(isoDateTime)
  if (Number.isNaN(when.getTime())) return ''
  return cachedFormatter(`dateTime|${locale}`, () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })).format(when)
}

export function formatMonth(month: MonthKey, locale: string, style: 'long' | 'short' = 'long'): string {
  const text = cachedFormatter(`month|${locale}|${style}`, () => new Intl.DateTimeFormat(locale, { month: style, year: 'numeric' })).format(
    fromISODate(`${month}-01`),
  )
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function formatMonthShort(month: MonthKey, locale: string): string {
  const text = cachedFormatter(`monthShort|${locale}`, () => new Intl.DateTimeFormat(locale, { month: 'short' }))
    .format(fromISODate(`${month}-01`))
    .replace('.', '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "há 5 min", "há 2 h" etc. a partir de um instante ISO completo. */
export function formatRelativeTime(isoDateTime: string, locale: string, now: Date = new Date()): string {
  const then = new Date(isoDateTime)
  if (Number.isNaN(then.getTime())) return ''
  // Tudo o que aparece assim já aconteceu; data "no futuro" é relógio ou fuso errado: vira "agora".
  const seconds = Math.min(0, Math.round((then.getTime() - now.getTime()) / 1000))
  const rtf = cachedFormatter(`relative|${locale}`, () => new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }))
  const abs = Math.abs(seconds)
  if (abs < 60) return rtf.format(0, 'second')
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour')
  return rtf.format(Math.round(seconds / 86400), 'day')
}

// ---------------------------------------------------------------- campo de data e calendário

/** Primeiro e último dia aceitos num lançamento (os anos de MIN_YEAR e MAX_YEAR). */
export const MIN_DATE: ISODate = `${MIN_YEAR}-01-01`
export const MAX_DATE: ISODate = `${MAX_YEAR}-12-31`

/** Ordem dos números ao digitar uma data: a do idioma do Lume, não a do navegador. */
export type DateOrder = 'dmy' | 'mdy'
export const DATE_ORDER: Record<Language, DateOrder> = { pt: 'dmy', es: 'dmy', en: 'mdy' }

/** Primeiro dia da semana no calendário (0 = domingo, 1 = segunda), como o Intl dá para cada idioma. */
export const FIRST_DAY: Record<Language, 0 | 1> = { pt: 0, en: 0, es: 1 }

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** A data como se digita no idioma: 05/12/2026 (dia/mês) ou 12/05/2026 (mês/dia). */
export function formatTypedDate(date: ISODate, order: DateOrder): string {
  const [y, m, d] = date.split('-')
  return order === 'dmy' ? `${d}/${m}/${y}` : `${m}/${d}/${y}`
}

/** Monta a data se ela existe no calendário (31/02 não existe). */
function buildDate(year: number, month: number, day: number): ISODate | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
  const iso = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`
  return isISODate(iso) ? iso : null
}

/**
 * Lê a data digitada no campo. Aceita 8/12, 8/12/26, 08/12/2026, 08122026 e 2026-12-08 (o primeiro
 * grupo com 4 dígitos é o ano); separadores / . - e espaço. Sem ano, vale o de hoje; ano com 2
 * dígitos é 20aa. O que não forma uma data de calendário dá null. Fora de 1900–2199 ainda é data:
 * quem avisa é o formulário.
 */
export function parseTypedDate(text: string, order: DateOrder, today: ISODate): ISODate | null {
  // A barra que a máscara põe sozinha depois do mês ("7/12/") não pede o ano: vale o de hoje.
  const s = text.trim().replace(/(\d)[/.\-\s]+$/, '$1')
  if (/^\d{8}$/.test(s)) return parseTypedDate(`${s.slice(0, 2)}/${s.slice(2, 4)}/${s.slice(4)}`, order, today)
  const groups = s.split(/[/.\-\s]+/)
  if (groups.length < 2 || groups.length > 3 || groups.some((g) => !/^\d+$/.test(g))) return null
  if (groups.length === 3 && groups[0].length === 4) {
    const [y, m, d] = groups
    return m.length <= 2 && d.length <= 2 ? buildDate(Number(y), Number(m), Number(d)) : null
  }
  const [a, b, c] = groups
  if (a.length > 2 || b.length > 2) return null
  let year = Number(today.slice(0, 4))
  if (c !== undefined) {
    if (c.length === 2) year = 2000 + Number(c)
    else if (c.length === 4) year = Number(c)
    else return null
  }
  const [day, month] = order === 'dmy' ? [a, b] : [b, a]
  return buildDate(year, Number(month), Number(day))
}

/** Texto que a máscara sabe continuar: dd, dd/mm, dd/mm/aaaa (ou mm/dd/aaaa), pela metade. */
const MASKABLE = /^(\d{0,2}|\d{1,2}\/\d{0,2}|\d{1,2}\/\d{1,2}\/\d{0,4})$/

/**
 * Máscara de digitação: vale só quando um caractere entra no fim do texto (colar e apagar passam
 * como estão). Separadores viram "/"; depois de 2 dígitos no dia e no mês a barra entra sozinha;
 * um 3º dígito ganha a barra antes; o resto é descartado.
 */
export function maskTypedDate(previous: string, next: string): string {
  if (next.length !== previous.length + 1 || !next.startsWith(previous) || !MASKABLE.test(previous)) return next
  const char = next.slice(-1)
  const groups = previous.split('/')
  const index = groups.length - 1
  const current = groups[index]
  if (/[/.\-\s]/.test(char)) return current !== '' && index < 2 ? `${previous}/` : previous
  if (!/\d/.test(char)) return previous
  if (index < 2 && current.length === 2) return `${previous}/${char}`
  if (index === 2 && current.length === 4) return previous
  const result = previous + char
  return index < 2 && current.length === 1 ? `${result}/` : result
}

type DatePart = 'd' | 'm' | 'y'

/**
 * ↑/↓ no campo: +1/−1 no dia, no mês ou no ano onde está o cursor, como no campo de data do
 * navegador. O dia dá a volta no mês (31 → 1), o mês dá a volta no ano (12 → 1), o ano fica entre
 * 1900 e 2199 e o dia se ajusta ao mês (31/01 → 28/02). Devolve o texto completo e a parte que fica
 * selecionada; null se o texto não forma uma data.
 */
export function stepTypedDate(
  text: string,
  caret: number,
  delta: number,
  order: DateOrder,
  today: ISODate,
): { text: string; date: ISODate; selection: [number, number] } | null {
  const date = parseTypedDate(text, order, today)
  if (!date) return null
  const lead = text.length - text.trimStart().length
  const groups = text.trim().split(/[/.\-\s]+/)
  const parts: DatePart[] = groups.length === 3 && groups[0].length === 4 ? ['y', 'm', 'd'] : order === 'dmy' ? ['d', 'm', 'y'] : ['m', 'd', 'y']
  // Grupo do cursor: quantos separadores há antes dele.
  const before = text.slice(lead, Math.max(lead, caret))
  const index = Math.min(before.split(/[/.\-\s]+/).length - 1, groups.length - 1)
  const part = parts[index]
  let [y, m, d] = date.split('-').map(Number)
  if (part === 'd') d = ((d - 1 + delta) % daysInMonth(y, m) + daysInMonth(y, m)) % daysInMonth(y, m) + 1
  else if (part === 'm') m = ((m - 1 + delta) % 12 + 12) % 12 + 1
  else y = Math.min(MAX_YEAR, Math.max(MIN_YEAR, y + delta))
  d = Math.min(d, daysInMonth(y, m))
  const next = `${y}-${pad(m)}-${pad(d)}`
  const typed = formatTypedDate(next, order)
  const at = (order === 'dmy' ? ['d', 'm', 'y'] : ['m', 'd', 'y']).indexOf(part) * 3
  return { text: typed, date: next, selection: [at, part === 'y' ? at + 4 : at + 2] }
}

/** As 42 datas (6 semanas) da grade de um mês, começando no primeiro dia da semana do idioma. */
export function monthGrid(month: MonthKey, firstDay: 0 | 1): ISODate[] {
  const first = `${month}-01`
  const offset = (fromISODate(first).getDay() - firstDay + 7) % 7
  const start = addDays(first, -offset)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

/** Posição da data na semana do idioma (0 = primeiro dia). */
export function weekdayIndex(date: ISODate, firstDay: 0 | 1): number {
  return (fromISODate(date).getDay() - firstDay + 7) % 7
}

/** Soma meses mantendo o dia, ajustado ao tamanho do mês: 31/01 + 1 → 28/02. */
export function addMonthsClamped(date: ISODate, months: number): ISODate {
  const target = addMonths(monthOf(date), months)
  const [y, m] = target.split('-').map(Number)
  return `${target}-${pad(Math.min(Number(date.slice(8, 10)), daysInMonth(y, m)))}`
}

export function clampDate(date: ISODate, min: ISODate, max: ISODate): ISODate {
  return date < min ? min : date > max ? max : date
}

/** Primeiro ano da página de 12 anos do calendário (páginas a partir de 1900: …, 2020–2031, …). */
export function yearPageStart(year: number): number {
  return MIN_YEAR + Math.floor((year - MIN_YEAR) / 12) * 12
}

/** Nomes dos dias da semana na ordem do calendário: curto em maiúsculas ("DOM") e por extenso. */
export function weekdayNames(locale: string, firstDay: 0 | 1): { short: string; long: string }[] {
  const short = cachedFormatter(`weekday|${locale}|short`, () => new Intl.DateTimeFormat(locale, { weekday: 'short' }))
  const long = cachedFormatter(`weekday|${locale}|long`, () => new Intl.DateTimeFormat(locale, { weekday: 'long' }))
  // 1º de janeiro de 2023 foi um domingo.
  return Array.from({ length: 7 }, (_, i) => {
    const day = fromISODate(`2023-01-0${1 + ((firstDay + i) % 7)}`)
    return { short: short.format(day).replace('.', '').toLocaleUpperCase(locale), long: long.format(day) }
  })
}
