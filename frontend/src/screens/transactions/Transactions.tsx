// Lançamentos: lista única de despesas, receitas e investimentos, agrupada por dia.
//
// O endereço guarda o que está na tela (?month=, ?q=, ?kind=, ?bank=, ?category=), então o
// Início e os relatórios podem abrir a lista já filtrada, e recarregar não perde nada.
// Os totais mostram o mês (ou a busca) com banco e categoria, mas sem o filtro de tipo: escolher
// "Despesas" não zera o "Entrou", só destaca o "Saiu".

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LuArrowLeftRight, LuSearchX } from 'react-icons/lu'
import { openNewEntry } from '../../app/entrySheet'
import { replaceQuery, useRoute } from '../../app/router'
import { cn } from '../../lib/cn'
import { addDays, fromISODate, MAX_YEAR, MIN_YEAR, monthOf, type ISODate, type MonthKey } from '../../lib/dates'
import { normalize } from '../../lib/text'
import { useToday } from '../../lib/useToday'
import type { Entry } from '../../data/selectors'
import { useData } from '../../data/store'
import type { Kind } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { Amount, FitAmount } from '../../ui/display'
import { Select, type SelectOption } from '../../ui/inputs'
import { Button, Card, EmptyState, PageHeader, SearchField, Segmented } from '../../ui/primitives'
import { MonthSwitcher } from '../../ui/period'
import { bankOptions, categoryOptions } from '../entry/options'
import { EntryRow, entrySubtitle, entryTitle, useLookups } from '../EntryRow'
import {
  buildSearchIndex,
  firstEntries,
  groupByDay,
  KIND_FILTERS,
  matchesScope,
  monthEntries,
  searchEntries,
  totalsOf,
  type KindFilter,
} from './list'

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
/**
 * Meses que o cofre aceita (datas de 1900 a 2199). Fora disso, o endereço é ignorado: "0026-12"
 * mostrava "Dezembro de 1926" no título (o JavaScript lê o ano 26 como 1926) e listava outro mês.
 */
const FIRST_MONTH: MonthKey = `${MIN_YEAR}-01`
const LAST_MONTH: MonthKey = `${MAX_YEAR}-12`
const validMonth = (month: string) => MONTH_RE.test(month) && month >= FIRST_MONTH && month <= LAST_MONTH
/** Linhas desenhadas de cada vez; "Mostrar mais" traz o próximo bloco. */
export const PAGE_SIZE = 300

export const FOCUS_SEARCH_EVENT = 'lume:focus-search'
let focusPending = false

/**
 * Atalho "/": foca a busca. Vindo de outra tela, a lista ainda nem existe quando o atalho
 * dispara; o pedido fica guardado e a lista foca a busca assim que aparece.
 */
export function focusTransactionsSearch(): void {
  focusPending = true
  window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT))
}

/** "Hoje", "Ontem", "Amanhã"; de outro ano, com o ano. */
export function dayLabel(date: ISODate, today: ISODate, i18n: I18n): string {
  if (date === today) return i18n.t('common.today')
  if (date === addDays(today, -1)) return i18n.t('common.yesterday')
  if (date === addDays(today, 1)) return i18n.t('common.tomorrow')
  if (date.slice(0, 4) === today.slice(0, 4)) return i18n.date(date, 'long')
  return new Intl.DateTimeFormat(i18n.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(fromISODate(date))
}

export function Transactions() {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const route = useRoute()
  const { today } = useToday()
  const lookups = useLookups(data)
  const searchRef = useRef<HTMLInputElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** Para onde o foco vai depois de desenhar, se o botão usado sumiu (veja o efeito abaixo). */
  const refocus = useRef<'type' | number | null>(null)

  // ---- o que está no endereço (valores inválidos são ignorados)
  const thisMonth = monthOf(today)
  const monthParam = route.query.get('month') ?? ''
  const month: MonthKey = validMonth(monthParam) ? monthParam : thisMonth
  const kindParam = route.query.get('kind') as KindFilter | null
  const kind: KindFilter = kindParam && KIND_FILTERS.includes(kindParam) ? kindParam : 'all'
  const bankParam = route.query.get('bank')
  const bankId = bankParam && lookups.banks.has(bankParam) ? bankParam : undefined
  const categoryParam = route.query.get('category')
  const category = categoryParam ? lookups.categories.get(categoryParam) : undefined
  // Categoria de outro tipo que o escolhido (ex.: "Mercado" com "Receitas") não vale.
  const categoryId = category && (kind === 'all' || kind === category.kind) ? category.id : undefined
  const urlText = route.query.get('q') ?? ''
  const [text, setText] = useState(urlText)
  // Alguém abriu a lista com outra busca no endereço (voltar, link): a caixa acompanha.
  useEffect(() => setText((current) => (current === urlText ? current : urlText)), [urlText])
  const query = normalize(text.trim())
  const searching = query !== ''

  useEffect(() => {
    const focus = () => {
      focusPending = false
      searchRef.current?.focus()
    }
    if (focusPending) focus()
    window.addEventListener(FOCUS_SEARCH_EVENT, focus)
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus)
  }, [])

  // ---- o que entra na lista
  const describe = useCallback(
    (e: Entry) =>
      e.entryKind === 'investment'
        ? `${entryTitle(e)} ${entrySubtitle(e, lookups, i18n)} ${e.inv.issuer ?? ''} ${e.inv.note ?? ''}`
        : e.entryKind === 'transfer'
          ? `${entryTitle(e, lookups, i18n)} ${i18n.t('transfers.types.transfer')} ${entrySubtitle(e, lookups, i18n)} ${e.tr.note ?? ''}`
          : `${entryTitle(e)} ${entrySubtitle(e, lookups, i18n)} ${e.tx.note ?? ''}`,
    [lookups, i18n],
  )
  // O índice só existe enquanto há busca. O cache (um por `describe`: nomes de banco e
  // categoria, idioma) faz uma gravação no meio da busca normalizar só o que mudou.
  const hayCache = useMemo(() => new WeakMap<object, string>(), [describe])
  const index = useMemo(() => (searching ? buildSearchIndex(data, describe, hayCache) : null), [searching, data, describe, hayCache])
  const base = useMemo(() => (index ? searchEntries(index, query) : monthEntries(data, month)), [index, query, data, month])
  const scoped = useMemo(() => (bankId || categoryId ? base.filter((e) => matchesScope(e, bankId, categoryId)) : base), [base, bankId, categoryId])
  const totals = useMemo(() => totalsOf(scoped), [scoped])
  const visible = useMemo(() => (kind === 'all' ? scoped : scoped.filter((e) => e.entryKind === kind)), [scoped, kind])

  // ---- "Mostrar mais": volta ao primeiro bloco quando muda o que está sendo visto
  const scopeKey = [month, query, kind, bankId, categoryId].join('|')
  const [paging, setPaging] = useState({ key: scopeKey, limit: PAGE_SIZE })
  const limit = paging.key === scopeKey ? paging.limit : PAGE_SIZE
  const allDays = useMemo(() => groupByDay(visible), [visible])
  const days = useMemo(() => firstEntries(allDays, limit), [allDays, limit])
  const hidden = visible.length - Math.min(limit, visible.length)

  // ---- ações
  const setKind = (next: KindFilter) => {
    const keepCategory = category && (next === 'all' || next === category.kind)
    replaceQuery({ kind: next === 'all' ? undefined : next, category: keepCategory ? category.id : undefined })
  }
  const setMonth = (m: MonthKey) => replaceQuery({ month: m === thisMonth ? undefined : m })
  const onSearch = (value: string) => {
    setText(value)
    replaceQuery({ q: value || undefined })
  }
  const filtered = searching || kind !== 'all' || Boolean(bankId) || Boolean(categoryId)
  const clearFilters = () => {
    setText('')
    replaceQuery({ q: undefined, kind: undefined, bank: undefined, category: undefined })
    refocus.current = 'type'
  }
  const showMore = () => {
    setPaging({ key: scopeKey, limit: limit + PAGE_SIZE })
    refocus.current = limit
  }

  // "Limpar filtros" e o último "Mostrar mais" somem depois do clique, e o foco ia para o corpo da
  // página (o leitor de tela perde o lugar; o Tab recomeça do alto). Se o foco se perdeu, ele vai
  // para o tipo ("Tudo", que não abre o teclado do celular como a busca abriria) ou para a
  // primeira linha nova.
  useEffect(() => {
    const target = refocus.current
    if (target === null) return
    refocus.current = null
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const element =
      target === 'type'
        ? toolbarRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
        : listRef.current?.querySelectorAll<HTMLElement>('[role="group"] > button')[target]
    element?.focus()
  })

  const bankChoices = useMemo<SelectOption<string>[]>(() => [{ value: '', label: t('transactions.allBanks') }, ...bankOptions(data)], [data, t])
  const categoryChoices = useMemo<SelectOption<string>[]>(() => {
    const kinds: Kind[] = kind === 'income' ? ['income'] : kind === 'expense' ? ['expense'] : ['expense', 'income']
    const both = kinds.length > 1
    const options = kinds.flatMap((k) => categoryOptions(data, k, i18n).map((o) => (both ? { ...o, hint: t(`kinds.${k}`) } : o)))
    return [{ value: '', label: t('transactions.allCategories') }, ...options]
  }, [data, kind, i18n, t])

  return (
    <div>
      <PageHeader title={t('transactions.title')} actions={<MonthSwitcher month={month} current={thisMonth} onChange={setMonth} disabled={searching} first={FIRST_MONTH} last={LAST_MONTH} />} />

      <div ref={toolbarRef} className="fx-rise mb-3 flex flex-wrap items-center gap-3">
        <SearchField inputRef={searchRef} value={text} onChange={onSearch} placeholder={t('transactions.searchPlaceholder')} className="min-w-56 flex-1" />
        <Segmented
          className="w-full sm:w-[28rem]"
          label={t('common.type')}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'all', label: t('transactions.filterAll') },
            { value: 'expense', label: t('kinds.expenses') },
            { value: 'income', label: t('kinds.incomes') },
            {
              value: 'investment',
              label: (
                <>
                  <span className="max-sm:hidden">{t('kinds.investments')}</span>
                  <span className="sm:hidden">{t('kinds.investmentsShort')}</span>
                </>
              ),
            },
          ]}
        />
      </div>

      <div className="fx-rise mb-4 flex flex-wrap items-center gap-x-2 gap-y-2">
        {/* No celular, os dois filtros ocupam a linha inteira e o resumo da busca vai para a linha de
            baixo: na mesma linha, os filtros encolheriam até virar só a seta. */}
        <div className="flex gap-2 max-sm:w-full">
          <FilterPill active={Boolean(bankId)}>
            <Select
              id="filter-bank"
              label={t('common.bank')}
              value={bankId ?? ''}
              options={bankChoices}
              placeholder={t('transactions.allBanks')}
              onChange={(v) => replaceQuery({ bank: v || undefined })}
              className="mr-0"
            />
          </FilterPill>
          {kind !== 'investment' && (
            <FilterPill active={Boolean(categoryId)}>
              <Select
                id="filter-category"
                label={t('form.category')}
                value={categoryId ?? ''}
                options={categoryChoices}
                placeholder={t('transactions.allCategories')}
                onChange={(v) => replaceQuery({ category: v || undefined })}
                className="mr-0"
              />
            </FilterPill>
          )}
        </div>
        {(searching || filtered) && (
          <div className="flex min-h-8 flex-1 items-center gap-2 max-sm:w-full">
            {searching && (
              <span className="text-[13px] text-label-2" role="status">
                {t('transactions.searchScope', { count: visible.length })}
              </span>
            )}
            {filtered && (
              <button type="button" onClick={clearFilters} className="ml-auto min-h-8 rounded-lg px-2 text-[13.5px] font-medium text-accent hover:bg-fill-2">
                {t('transactions.clearFilters')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* No celular, os três totais formam um cartão só, com uma linha para cada. */}
      <div className="fx-rise mb-5 grid overflow-hidden rounded-2xl bg-surface shadow-card ring-1 ring-sep/40 max-sm:divide-y max-sm:divide-sep/50 sm:grid-cols-3 sm:gap-3 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:shadow-none sm:ring-0">
        <TotalPill label={searching ? t('transactions.foundIn') : t('transactions.monthIn')} cents={totals.income} tone="text-income" dim={kind !== 'all' && kind !== 'income'} />
        <TotalPill label={searching ? t('transactions.foundOut') : t('transactions.monthOut')} cents={totals.expense} dim={kind !== 'all' && kind !== 'expense'} />
        <TotalPill
          label={searching ? t('transactions.foundInvested') : t('transactions.monthInvested')}
          cents={totals.invested}
          tone="text-invest"
          dim={kind !== 'all' && kind !== 'investment'}
        />
      </div>

      <Card className="fx-rise overflow-hidden">
        {days.length === 0 ? (
          filtered ? (
            // Chaves diferentes: ao limpar, o botão "Limpar filtros" sai (o foco vai para o tipo), em
            // vez de virar o "Novo" com o foco nele (um segundo Enter abria uma despesa nova).
            <EmptyState
              key="filtered"
              icon={<LuSearchX />}
              title={t('transactions.emptyFiltered')}
              action={<Button onClick={clearFilters}>{t('transactions.clearFilters')}</Button>}
            />
          ) : (
            <EmptyState
              key="empty"
              icon={<LuArrowLeftRight />}
              title={t('transactions.empty')}
              hint={t('transactions.emptyHint')}
              action={
                <Button variant="primary" onClick={() => openNewEntry()}>
                  {t('nav.new')}
                </Button>
              }
            />
          )
        ) : (
          <div ref={listRef} className="px-2 py-2">
            {days.map((day) => {
              const label = dayLabel(day.date, today, i18n)
              const headingId = `day-${day.date}`
              return (
                // Grupo, não região: um mês tem até 31 dias, e cada dia virava um marco (landmark)
                // na lista de navegação dos leitores de tela. O título de cada dia continua.
                <div key={day.date} role="group" aria-labelledby={headingId} className="mb-1">
                  <div className="sticky top-0 z-[1] flex items-center gap-2 bg-surface px-3 pt-3 pb-1.5">
                    <h2 id={headingId} className="text-[13px] font-semibold text-label-2 first-letter:uppercase">
                      {label}
                    </h2>
                    {day.date > today && <span className="rounded-full bg-fill-2 px-1.5 text-[11.5px] font-medium text-label-2">{t('transactions.future')}</span>}
                    <span className="flex-1" />
                    {day.size > 1 && day.net !== 0 && (
                      <span className="text-[13px] font-medium text-label-2">
                        <span className="sr-only">{t('transactions.dayNet')} </span>
                        <Amount cents={day.net} sign="always" />
                      </span>
                    )}
                  </div>
                  {day.entries.map((entry) => (
                    <EntryRow key={entry.id} entry={entry} lookups={lookups} bankId={bankId} />
                  ))}
                </div>
              )
            })}
            {hidden > 0 && (
              <div className="flex justify-center p-3">
                <Button onClick={showMore}>{t('transactions.showMore', { count: hidden })}</Button>
              </div>
            )}
          </div>
        )}
      </Card>
      {visible.length > 0 && <p className="mt-3 text-center text-[13px] text-label-2">{t('common.entries', { count: visible.length })}</p>}
    </div>
  )
}

function FilterPill({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex h-10 items-center rounded-[11px] bg-fill-2 pr-2.5 pl-1 max-sm:min-w-0 max-sm:flex-1', active && 'ring-2 ring-accent/60')}>
      {children}
    </div>
  )
}

/**
 * No celular, uma linha por total (rótulo e valor lado a lado): em três colunas o valor era cortado.
 * O valor diminui para caber (entre 1024 e 1280 px, um total grande era cortado com "…"); no
 * celular, quando ao lado do rótulo ele ficaria com menos de 12 px (rótulo comprido da busca,
 * valor enorme), desce para a linha de baixo.
 *
 * Com filtro de tipo, os outros totais ficam em cinza, sem a cor do tipo; antes ficavam
 * transparentes, com contraste de 2:1 (o texto precisa de 4,5:1).
 */
function TotalPill({ label, cents, tone, dim }: { label: string; cents: number; tone?: string; dim?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2.5 sm:block sm:rounded-2xl sm:bg-surface sm:py-3 sm:shadow-card sm:ring-1 sm:ring-sep/40">
      <p className="shrink-0 text-[13px] font-medium text-label-2">{label}</p>
      <FitAmount
        cents={cents}
        max="[--fit-max:17px] sm:[--fit-max:20px]"
        wrapper="flex-1 text-right sm:mt-0.5 sm:text-left"
        minSize={12}
        className={cn('font-semibold tracking-[-0.015em] transition-colors', dim ? 'text-label-2' : tone)}
      />
    </div>
  )
}
