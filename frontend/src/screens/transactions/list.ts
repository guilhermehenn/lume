// Regras da lista de lançamentos: o que entra (mês, busca, banco, categoria, tipo), os totais e
// a busca sem acento e por valor. Sem React, para testar direto.

import type { MonthKey } from '../../lib/dates'
import { normalize } from '../../lib/text'
import { entryRecord, invEntry, transferEntry, txEntry, type Entry } from '../../data/selectors'
import type { DataState, ID } from '../../data/types'

export type KindFilter = 'all' | 'expense' | 'income' | 'investment'
export const KIND_FILTERS: KindFilter[] = ['all', 'expense', 'income', 'investment']

export interface Totals {
  income: number
  expense: number
  /** Aplicações − resgates. */
  invested: number
}

/**
 * Moeda como a lista escreve, nas três moedas e nos três idiomas: "R$", "US$", "$", "€" e, em
 * espanhol, os códigos ("1234,56 BRL", "1234,56 US$"), também colados ao número ("EUR1234,56").
 * Só no começo ou no fim: "R$ 10 R$ 20" não é um valor.
 */
const CURRENCY = '((r|us)? ?\\$|€|brl|usd|eur)'
const LEADING_CURRENCY = new RegExp(`^${CURRENCY} ?`, 'i')
const TRAILING_CURRENCY = new RegExp(` ?${CURRENCY}$`, 'i')
const SIGN = /^[-−+] ?/
/** Milhar com um separador só, entre grupos de 3 algarismos: "1.234.567", "1,234", "1 234". */
const GROUPED = /^\d{1,3}(\.\d{3})+$|^\d{1,3}(,\d{3})+$|^\d{1,3}( \d{3})+$/

/**
 * Busca que parece um valor ("45,90", "R$ 1.234,56", "1,234.56", "120") vira centavos.
 * O último separador ("," ou ".") com 1 ou 2 dígitos depois é o decimal; antes dele, o milhar só
 * vale em grupos de 3 algarismos e com um separador só. "1.2.3", "10.12.2026", "10 12 2026" ou
 * "1.234,567" não são dinheiro: antes traziam lançamentos de R$ 12,30, R$ 10.122.026,00 ou
 * R$ 1.234.567,00 junto com o texto.
 */
export function parseAmountQuery(query: string): number | null {
  // A moeda e o sinal da lista ("−R$ 26,40", copiado da tela) não mudam o valor procurado.
  let raw = query.replace(/\s+/g, ' ').trim().replace(SIGN, '')
  const noCurrency = raw.replace(LEADING_CURRENCY, '')
  if (noCurrency !== raw) raw = noCurrency.replace(SIGN, '') // "R$ -45"
  raw = raw.replace(TRAILING_CURRENCY, '').replace(/[.,]$/, '') // "45," enquanto a pessoa ainda digita os centavos
  if (!/^\d[\d., ]*$/.test(raw)) return null
  const last = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'))
  const decimals = last >= 0 ? raw.length - last - 1 : 0
  let integer = raw
  let fraction = ''
  if (last >= 0 && decimals >= 1 && decimals <= 2) {
    integer = raw.slice(0, last)
    fraction = raw.slice(last + 1)
    // O separador dos centavos não pode ser também o do milhar ("1.234.56").
    if (integer.includes(raw[last])) return null
  }
  if (!/^\d+$/.test(integer) && !GROUPED.test(integer)) return null
  integer = integer.replace(/[., ]/g, '')
  if (integer.length > 13) return null
  return Number(integer) * 100 + Number(fraction.padEnd(2, '0') || 0)
}

/** Mais novo primeiro: data, depois criação (a mesma ordem de `allEntries`). */
const sortEntries = (list: Entry[]) => list.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))

/** Lançamentos de um mês, do mais novo para o mais antigo. Só ordena o próprio mês. */
export function monthEntries(state: DataState, month: MonthKey): Entry[] {
  const prefix = `${month}-`
  const out: Entry[] = []
  for (const t of state.transactions) if (t.date.startsWith(prefix)) out.push(txEntry(t))
  for (const i of state.investments) if (i.date.startsWith(prefix)) out.push(invEntry(i))
  for (const r of state.transfers ?? []) if (r.date.startsWith(prefix)) out.push(transferEntry(r))
  return sortEntries(out)
}

export interface SearchItem {
  entry: Entry
  /** Texto normalizado com tudo o que a busca enxerga. */
  hay: string
}

/**
 * Índice da busca: o texto normalizado de cada lançamento, para cada tecla não normalizar o texto
 * de todos os lançamentos.
 *
 * `cache` guarda o texto por registro (o objeto do lançamento): os dados são imutáveis, então
 * depois de uma gravação só o que mudou é normalizado de novo. Quem chama troca o cache quando
 * muda o que entra no texto (nome de banco ou categoria, idioma).
 */
export function buildSearchIndex(
  state: DataState,
  describe: (entry: Entry) => string,
  cache: WeakMap<object, string> = new WeakMap(),
): SearchItem[] {
  const entries = sortEntries([...state.transactions.map(txEntry), ...state.investments.map(invEntry), ...(state.transfers ?? []).map(transferEntry)])
  return entries.map((entry) => {
    const record = entryRecord(entry)
    let hay = cache.get(record)
    if (hay === undefined) {
      hay = normalize(describe(entry))
      cache.set(record, hay)
    }
    return { entry, hay }
  })
}

export function searchEntries(index: SearchItem[], query: string): Entry[] {
  const cents = parseAmountQuery(query)
  const out: Entry[] = []
  for (const item of index) if (item.entry.amount === cents || item.hay.includes(query)) out.push(item.entry)
  return out
}

/**
 * Banco e categoria. Filtrar por categoria deixa de fora os investimentos e as transferências (eles
 * não têm); a transferência aparece no banco de onde sai e no banco onde entra.
 */
export function matchesScope(entry: Entry, bankId?: ID, categoryId?: ID): boolean {
  if (entry.entryKind === 'transfer') return !categoryId && (!bankId || entry.tr.fromBankId === bankId || entry.tr.toBankId === bankId)
  const bank = entry.entryKind === 'investment' ? entry.inv.bankId : entry.tx.bankId
  if (bankId && bank !== bankId) return false
  if (categoryId && (entry.entryKind === 'investment' || entry.tx.categoryId !== categoryId)) return false
  return true
}

export function totalsOf(entries: Entry[]): Totals {
  const totals: Totals = { income: 0, expense: 0, invested: 0 }
  for (const e of entries) {
    if (e.entryKind === 'investment') {
      if (e.inv.operation === 'contribution') totals.invested += e.amount
      else if (e.inv.operation === 'redemption') totals.invested -= e.amount
    } else if (e.entryKind === 'income') totals.income += e.amount
    else if (e.entryKind === 'expense') totals.expense += e.amount
  }
  return totals
}

export interface DayGroup {
  date: string
  entries: Entry[]
  /** Receitas − despesas do dia (investimentos e transferências não entram). */
  net: number
  /** Lançamentos do dia inteiro, mesmo com o dia cortado pelo "Mostrar mais". */
  size: number
}

/**
 * Os primeiros `limit` lançamentos, ainda agrupados por dia ("Mostrar mais" traz o resto). O
 * total de cada dia continua sendo o do dia inteiro: um dia cortado ao meio pelo limite não
 * mostra um total parcial como se fosse o do dia (nem some quando só uma linha dele aparece).
 */
export function firstEntries(days: DayGroup[], limit: number): DayGroup[] {
  const out: DayGroup[] = []
  let left = limit
  for (const day of days) {
    if (left <= 0) break
    out.push(day.entries.length <= left ? day : { ...day, entries: day.entries.slice(0, left) })
    left -= day.entries.length
  }
  return out
}

export function groupByDay(entries: Entry[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const e of entries) {
    let last = groups[groups.length - 1]
    if (!last || last.date !== e.date) {
      last = { date: e.date, entries: [], net: 0, size: 0 }
      groups.push(last)
    }
    last.entries.push(e)
    last.size++
    if (e.entryKind === 'income') last.net += e.amount
    else if (e.entryKind === 'expense') last.net -= e.amount
  }
  return groups
}
