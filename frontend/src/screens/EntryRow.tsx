// Linha de lançamento usada no Início, em Lançamentos e em Investimentos.
//
// A parcela de compra no cartão fica no dia do vencimento da fatura: a linha diz o cartão e a data
// da compra ("Transporte · Nubank · compra em 07/12"), para a compra não parecer feita nesse dia.

import { useMemo } from 'react'
import { LuArrowLeftRight, LuArrowDownToLine, LuArrowUpFromLine } from 'react-icons/lu'
import { openEntry } from '../app/entrySheet'
import { openTransfer } from '../app/transferSheets'
import { cn } from '../lib/cn'
import { fromISODate } from '../lib/dates'
import { cachedFormatter } from '../lib/intl'
import { INVESTMENT_TYPE_MAP } from '../data/investments'
import type { Entry } from '../data/selectors'
import { transferType } from '../data/transfers'
import type { Bank, Category, DataState, ID } from '../data/types'
import { useI18n, type I18n } from '../i18n'
import { Amount, CategoryIcon, ToneIcon, useHidden } from '../ui/display'
import { dayMonth } from './cards/describe'

export interface Lookups {
  banks: Map<ID, Bank>
  categories: Map<ID, Category>
  /** Parcela de compra no cartão: o cartão, o total de parcelas e a data da compra. */
  purchases?: Map<ID, { card: string; installments: number; purchaseDate: string }>
}

export function useLookups(data: DataState): Lookups {
  return useMemo(() => {
    const cards = new Map(data.cards.map((c) => [c.id, c.name]))
    return {
      banks: new Map(data.banks.map((b) => [b.id, b])),
      categories: new Map(data.categories.map((c) => [c.id, c])),
      purchases: new Map(data.purchases.map((p) => [p.id, { card: cards.get(p.cardId) ?? '—', installments: p.installments, purchaseDate: p.purchaseDate }])),
    }
  }, [data.banks, data.categories, data.cards, data.purchases])
}

/** Saque, depósito ou transferência: o nome da linha. */
export function entryTitle(entry: Entry, lookups?: Lookups, i18n?: I18n): string {
  if (entry.entryKind === 'transfer') {
    const type = lookups ? transferType(entry.tr, lookups.banks) : 'transfer'
    return i18n ? i18n.t(`transfers.types.${type}`) : type
  }
  return entry.entryKind === 'investment' ? entry.inv.asset : entry.tx.counterparty
}

export function entrySubtitle(entry: Entry, lookups: Lookups, i18n: I18n): string {
  if (entry.entryKind === 'transfer') {
    const name = (id: ID) => lookups.banks.get(id)?.name ?? '—'
    return i18n.t('transfers.route', { from: name(entry.tr.fromBankId), to: name(entry.tr.toBankId) })
  }
  if (entry.entryKind === 'investment') {
    const bank = lookups.banks.get(entry.inv.bankId)?.name ?? '—'
    return `${i18n.tx(`operations.${entry.inv.operation}`)} · ${i18n.tx(`investmentTypes.${entry.inv.type}`)} · ${bank}`
  }
  const category = i18n.categoryName(lookups.categories.get(entry.tx.categoryId))
  // Parcela no cartão: o cartão no lugar do banco, e "3/10" (à vista, só o cartão).
  const purchase = entry.tx.purchaseId ? lookups.purchases?.get(entry.tx.purchaseId) : undefined
  if (purchase) {
    const parts = [category, purchase.card]
    if (purchase.installments > 1) parts.push(i18n.t('cards.installmentShort', { current: entry.tx.installment ?? 1, total: purchase.installments }))
    return parts.join(' · ')
  }
  const bank = lookups.banks.get(entry.tx.bankId)?.name ?? '—'
  return `${category} · ${bank}`
}

/**
 * Data da compra de uma parcela no cartão: "compra em 07/12" (com o ano quando não é o da parcela)
 * e, para leitores de tela, "compra no cartão em 7 de dezembro de 2026". Fica fora da busca: "12"
 * passaria a achar todas as compras de dezembro.
 */
export function purchaseDateText(entry: Entry, lookups: Lookups, i18n: I18n): { text: string; spoken: string } | undefined {
  if (entry.entryKind !== 'expense' || !entry.tx.purchaseId) return undefined
  const date = lookups.purchases?.get(entry.tx.purchaseId)?.purchaseDate
  if (!date) return undefined
  const short = date.slice(0, 4) === entry.date.slice(0, 4) ? dayMonth(date, i18n.locale) : i18n.date(date, 'short')
  const long = cachedFormatter(`dayMonthYear|${i18n.locale}`, () => new Intl.DateTimeFormat(i18n.locale, { day: 'numeric', month: 'long', year: 'numeric' })).format(fromISODate(date))
  return { text: i18n.t('cards.boughtOn', { date: short }), spoken: i18n.t('cards.boughtOnLong', { date: long }) }
}

/**
 * Dentro de uma posição de Investimentos, o ativo, o tipo e a instituição já estão no título da
 * posição: a linha diz a operação, a data e a quantidade. Antes ela repetia o ativo, e no celular
 * o nome da operação ficava cortado ("06/11/2026 · Aplic…").
 */
function positionLines(entry: Extract<Entry, { entryKind: 'investment' }>, i18n: I18n, hidden: boolean): [string, string] {
  const { inv } = entry
  const parts = [i18n.date(inv.date, 'short')]
  if (inv.operation === 'earning' && inv.earningKind) parts.push(i18n.tx(`earningKinds.${inv.earningKind}`))
  // A quantidade com o preço de mercado diria o valor: com "Ocultar valores", não aparece.
  if (inv.quantity && !hidden) parts.push(i18n.t('investments.opQuantity', { quantity: i18n.number(inv.quantity, 8) }))
  if (inv.note) parts.push(inv.note)
  return [i18n.tx(`operations.${inv.operation}`), parts.join(' · ')]
}

const TRANSFER_ICONS = { withdrawal: LuArrowDownToLine, deposit: LuArrowUpFromLine, transfer: LuArrowLeftRight }

/**
 * Transferência: não é despesa nem receita. Sem banco escolhido, o valor vai sem sinal; com a lista
 * filtrada por um banco, com o sinal do ponto de vista dele (sai: −, entra: +).
 */
function TransferRow({ entry, lookups, showDate, bankId }: { entry: Extract<Entry, { entryKind: 'transfer' }>; lookups: Lookups; showDate: boolean; bankId?: ID }) {
  const i18n = useI18n()
  const { tr } = entry
  const Icon = TRANSFER_ICONS[transferType(tr, lookups.banks)]
  const side = bankId === tr.fromBankId ? -1 : bankId === tr.toBankId ? 1 : 0
  return (
    <button
      type="button"
      onClick={() => openTransfer({ id: tr.id })}
      className="fx-rise group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors duration-150 hover:bg-fill-2 active:bg-fill"
      data-testid="transfer-row"
    >
      <ToneIcon color="var(--lume-teal)">
        <Icon className="size-[18px]" />
      </ToneIcon>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-label">{entryTitle(entry, lookups, i18n)}</span>
        <span className="block truncate text-[13px] text-label-2">
          {showDate && <span className="tabular">{i18n.date(entry.date, 'short')} · </span>}
          {entrySubtitle(entry, lookups, i18n)}
          {tr.note && <span> · {tr.note}</span>}
        </span>
      </span>
      <Amount cents={side ? side * entry.amount : entry.amount} sign={side ? 'always' : 'never'} className={cn('shrink-0 text-[15px] font-semibold', side === 0 && 'text-label-2')} />
    </button>
  )
}

export function EntryRow({
  entry,
  lookups,
  showDate = false,
  inPosition = false,
  future = false,
  bankId,
}: {
  entry: Entry
  lookups: Lookups
  showDate?: boolean
  /** Histórico de uma posição de Investimentos (veja `positionLines`). */
  inPosition?: boolean
  /** Operação agendada: ainda não conta na posição, e a linha diz isso. */
  future?: boolean
  /** Lista filtrada por um banco: a transferência mostra o sinal do ponto de vista dele. */
  bankId?: ID
}) {
  if (entry.entryKind === 'transfer') return <TransferRow entry={entry} lookups={lookups} showDate={showDate} bankId={bankId} />
  return <MoneyRow entry={entry} lookups={lookups} showDate={showDate} inPosition={inPosition} future={future} />
}

function MoneyRow({
  entry,
  lookups,
  showDate,
  inPosition,
  future,
}: {
  entry: Exclude<Entry, { entryKind: 'transfer' }>
  lookups: Lookups
  showDate: boolean
  inPosition: boolean
  future: boolean
}) {
  const i18n = useI18n()
  const hidden = useHidden()
  const isInv = entry.entryKind === 'investment'
  const category = !isInv ? lookups.categories.get(entry.tx.categoryId) : undefined
  const meta = isInv ? INVESTMENT_TYPE_MAP[entry.inv.type] : undefined
  const kind = isInv ? 'investment' : entry.tx.kind
  // Investimento: aplicação tira dinheiro do banco (−), resgate e rendimento devolvem (+).
  const signed = isInv ? (entry.inv.operation === 'contribution' ? -entry.amount : entry.amount) : entry.tx.kind === 'expense' ? -entry.amount : entry.amount
  const note = isInv ? entry.inv.note : entry.tx.note
  const lines = inPosition && entry.entryKind === 'investment' ? positionLines(entry, i18n, hidden) : null
  const bought = purchaseDateText(entry, lookups, i18n)
  return (
    <button
      type="button"
      onClick={() => openEntry({ kind: isInv ? 'investment' : entry.tx.kind, id: entry.id })}
      className="fx-rise group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors duration-150 hover:bg-fill-2 active:bg-fill"
    >
      {isInv ? <CategoryIcon icon={meta!.icon} color={meta!.color} /> : <CategoryIcon icon={category?.icon ?? 'ellipsis'} color={category?.color ?? '#8E8E93'} />}
      <span className="min-w-0 flex-1">
        {lines ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-[15px] font-medium text-label">{lines[0]}</span>
            {future && <span className="shrink-0 rounded-full bg-fill-2 px-1.5 text-[11.5px] font-medium text-label-2">{i18n.t('investments.scheduled')}</span>}
          </span>
        ) : (
          <span className="block truncate text-[15px] font-medium text-label">{entryTitle(entry)}</span>
        )}
        {lines ? (
          <span className="block truncate text-[13px] text-label-2">{lines[1]}</span>
        ) : bought ? (
          // A data da compra nunca é cortada (corta a observação). No celular, ela e a observação
          // vão para uma segunda linha, para o cartão e a categoria também caberem.
          <span className="flex min-w-0 text-[13px] text-label-2 max-sm:flex-col">
            <span className="min-w-0 truncate">
              {showDate && <span className="tabular">{i18n.date(entry.date, 'short')} · </span>}
              {entrySubtitle(entry, lookups, i18n)}
            </span>
            {/* Sem espaço, a observação é a primeira a encolher (até sumir); depois, a categoria e o
                cartão. A grade não deixa este grupo ficar mais estreito que a data da compra. */}
            <span className="grid shrink-[100] grid-cols-[auto_minmax(0,1fr)]">
              <span className="shrink-0 whitespace-nowrap tabular" aria-hidden data-testid="entry-bought">
                <span className="max-sm:hidden">{'\u00a0· '}</span>
                {bought.text}
              </span>
              {note && (
                <span className="min-w-0 truncate" aria-hidden>
                  {'\u00a0· '}
                  {note}
                </span>
              )}
            </span>
            {/* O leitor de tela ouve a data da compra e depois a observação, na ordem da tela. */}
            <span className="sr-only">
              , {bought.spoken}
              {note && ` · ${note}`}
            </span>
          </span>
        ) : (
          <span className="block truncate text-[13px] text-label-2">
            {showDate && <span className="tabular">{i18n.date(entry.date, 'short')} · </span>}
            {entrySubtitle(entry, lookups, i18n)}
            {note && <span> · {note}</span>}
          </span>
        )}
      </span>
      <Amount
        cents={signed}
        sign="always"
        className={cn('shrink-0 text-[15px] font-semibold', kind === 'income' && 'text-income', kind === 'investment' && 'text-invest')}
      />
    </button>
  )
}
