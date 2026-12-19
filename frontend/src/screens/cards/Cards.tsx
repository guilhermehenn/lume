// Cartões: para cada cartão de crédito, a próxima fatura a pagar, o limite usado pelas parcelas, as
// faturas dos próximos meses (com o que entra em cada uma) e as compras parceladas, com a parcela
// da vez, quantas faltam e quanto falta pagar. A fatura com compra feita depois do fechamento dela
// (gravada assim antes) avisa.

import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LuChevronDown, LuCreditCard, LuEllipsis, LuFastForward, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu'
import { openCard, openPurchase } from '../../app/cardSheets'
import { replaceQuery, useRoute } from '../../app/router'
import { cn } from '../../lib/cn'
import { useToday } from '../../lib/useToday'
import { canAnticipate, cardInvoices, cardSummary, invoiceDueDate, invoiceToFix, openInvoice, type Invoice, type PurchaseProgress } from '../../data/cards'
import { useData } from '../../data/store'
import type { Card as CardModel, CardPurchase, DataState } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { Amount, CategoryIcon, MASK, ProgressBar, useHidden } from '../../ui/display'
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader } from '../../ui/primitives'
import { ConfirmDialog } from '../../ui/Sheet'
import { cardDays, CardIcon, dayMonth, invoiceText, monthShort, purchaseActions } from './describe'

const menuPanel =
  'bg-popover z-[70] min-w-56 rounded-xl p-1 shadow-popover ring-1 ring-sep/60 [--anchor-gap:6px] origin-top-right transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=top]:origin-bottom-right'
const menuItem = 'flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-left text-[15px] data-focus:bg-fill'
/** Quantas faturas futuras aparecem de cara (as outras com "Mostrar mais"). */
const INVOICES_SHOWN = 6
/**
 * Compras desenhadas de cada vez, em aberto e quitadas. Com centenas de compras num cartão, desenhar
 * todas (cada uma com o seu menu) travava a tela por segundos ao abrir e a cada mudança.
 */
const PURCHASES_SHOWN = 50

export function Cards() {
  const data = useData()
  const { t } = useI18n()
  const route = useRoute()
  const wanted = route.query.get('card')
  const card = data.cards.find((c) => c.id === wanted) ?? data.cards[0]

  const header = (
    <PageHeader
      title={t('cards.title')}
      subtitle={t('cards.subtitle')}
      actions={
        <>
          <Button onClick={() => openCard()}>
            <LuPlus className="size-4" aria-hidden />
            {t('cards.addCard')}
          </Button>
          {data.cards.length > 0 && (
            <Button variant="primary" onClick={() => openPurchase({ cardId: card?.id })}>
              <LuPlus className="size-4" aria-hidden />
              {t('cards.addPurchase')}
            </Button>
          )}
        </>
      }
    />
  )

  if (!card) {
    return (
      <div>
        {header}
        <Card className="fx-rise">
          <EmptyState
            icon={<LuCreditCard />}
            title={t('cards.empty')}
            hint={t('cards.emptyHint')}
            action={
              <Button variant="primary" onClick={() => openCard()}>
                <LuPlus className="size-4" aria-hidden />
                {t('cards.addCard')}
              </Button>
            }
          />
        </Card>
      </div>
    )
  }

  return (
    <div>
      {header}
      {data.cards.length > 1 && (
        <nav aria-label={t('cards.choose')} className="fx-rise mb-4 flex gap-2 overflow-x-auto pb-1">
          {data.cards.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={c.id === card.id}
              onClick={() => replaceQuery({ card: c.id })}
              className={cn(
                'flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-[14px] font-medium transition-colors',
                c.id === card.id ? 'bg-fill text-label ring-1 ring-sep/70' : 'text-label-2 hover:bg-fill-2 hover:text-label',
              )}
            >
              <span className="size-2.5 rounded-full" style={{ background: c.color }} aria-hidden />
              {c.name}
            </button>
          ))}
        </nav>
      )}
      <CardPanel key={card.id} data={data} card={card} />
    </div>
  )
}

function CardPanel({ data, card }: { data: DataState; card: CardModel }) {
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const { today } = useToday()
  const summary = useMemo(() => cardSummary(data, card, today), [data, card, today])
  const invoices = useMemo(() => cardInvoices(data, card, today), [data, card, today])
  const bank = data.banks.find((b) => b.id === card.bankId)
  const [deleting, setDeleting] = useState<CardPurchase | null>(null)
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const last = summary.active.reduce<string | undefined>((max, p) => (!max || p.lastInvoice > max ? p.lastInvoice : max), undefined)
  /** Total de parcelas de cada compra, para o "3/10" das faturas. */
  const totals = useMemo(() => new Map(data.purchases.map((p) => [p.id, p.installments])), [data.purchases])
  /** Compras gravadas numa fatura que fechou antes delas, ainda sem parcela vencida: a fatura de cada uma. */
  const late = useMemo(
    () => new Map(data.purchases.filter((p) => p.cardId === card.id && invoiceToFix(data, p, card, today)).map((p) => [p.id, p.invoice])),
    [data, card, today],
  )

  return (
    <div className="space-y-5">
      <Card className="fx-rise" aria-labelledby="card-title" data-testid="card-panel">
        <div className="flex items-center gap-3 px-6 pt-5">
          <CardIcon card={card} />
          <div className="min-w-0 flex-1">
            {/* Id próprio: "card-name" é o campo Nome da folha do cartão. Repetido, o rótulo "Nome" e
                o foco ao abrir "Novo cartão" iam para este título. */}
            <h2 id="card-title" className="truncate text-[18px] font-semibold tracking-tight">
              {card.name}
            </h2>
            <p className="text-[13px] text-label-2 sm:truncate">
              {t('cards.paidBy', { bank: bank?.name ?? '—' })} · {cardDays(card, i18n)}
            </p>
          </div>
          <Menu>
            <MenuButton
              className="grid size-8 shrink-0 place-items-center rounded-full text-label-2 transition-colors hover:bg-fill hover:text-label data-open:bg-fill"
              aria-label={t('cards.moreFor', { name: card.name })}
            >
              <LuEllipsis className="size-4" aria-hidden />
            </MenuButton>
            <MenuItems anchor="bottom end" transition className={menuPanel}>
              <MenuItem>
                <button type="button" className={menuItem} onClick={() => openCard({ id: card.id })}>
                  <LuPencil className="size-4 shrink-0" aria-hidden />
                  {t('cards.editCard')}
                </button>
              </MenuItem>
            </MenuItems>
          </Menu>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 px-6 pt-4 pb-5 sm:grid-cols-3">
          <Stat label={summary.next.status === 'closed' ? t('cards.toPay') : t('cards.currentInvoice')} testId="card-next">
            <Amount cents={summary.next.total} className="block text-[24px] font-semibold tracking-[-0.02em]" />
            <span className={cn('text-[12.5px]', summary.next.status === 'closed' ? 'font-semibold text-warn' : 'text-label-2')}>
              {t('cards.invoiceOf', { month: monthShort(summary.next.month, i18n) })} · {invoiceText(summary.next, i18n)}
            </span>
          </Stat>
          <Stat label={card.creditLimit ? t('cards.available') : t('cards.limit')} testId="card-limit">
            {card.creditLimit ? (
              <>
                <Amount cents={summary.available!} className={cn('block text-[24px] font-semibold tracking-[-0.02em]', summary.available! < 0 && 'text-expense')} />
                <ProgressBar value={summary.used} max={card.creditLimit} color={summary.available! < 0 ? 'var(--lume-red)' : 'var(--lume-accent)'} className="mt-1.5" />
                <span className="mt-1 block text-[12.5px] text-label-2">{t('cards.usedOf', { used: money(summary.used), limit: money(card.creditLimit) })}</span>
              </>
            ) : (
              <>
                <Amount cents={summary.used} className="block text-[24px] font-semibold tracking-[-0.02em]" />
                <span className="text-[12.5px] text-label-2">{t('cards.usedNoLimit')}</span>
              </>
            )}
          </Stat>
          <Stat label={t('cards.installmentsLeft')} testId="card-installments">
            <Amount cents={summary.installmentsLeft} className="block text-[24px] font-semibold tracking-[-0.02em]" />
            <span className="text-[12.5px] text-label-2">
              {summary.active.length ? t('cards.activeCount', { count: summary.active.length, last: monthShort(last!, i18n) }) : t('cards.noActive')}
            </span>
          </Stat>
        </div>
      </Card>

      <Invoices invoices={invoices} totals={totals} late={late} i18n={i18n} />
      <Purchases summary={summary} card={card} data={data} onDelete={setDeleting} />

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) purchaseActions.remove(deleting, i18n)
          setDeleting(null)
        }}
        title={t('cards.deletePurchaseTitle')}
        body={t('cards.deletePurchaseBody', { count: deleting ? deleting.installments - deleting.firstInstallment + 1 : 0 })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
    </div>
  )
}

function Stat({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <p className="text-[13px] font-medium text-label-2">{label}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------- faturas

function Invoices({ invoices, totals, late, i18n }: { invoices: Invoice[]; totals: Map<string, number>; late: Map<string, string>; i18n: I18n }) {
  const { t } = i18n
  const [showPast, setShowPast] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const past = invoices.filter((i) => i.status === 'paid').reverse()
  const coming = invoices.filter((i) => i.status !== 'paid')
  const shown = showAll ? coming : coming.slice(0, INVOICES_SHOWN)
  const max = Math.max(1, ...coming.map((i) => i.total))
  const row = (invoice: Invoice) => (
    <InvoiceRow
      key={invoiceKey(invoice)}
      invoice={invoice}
      max={max}
      totals={totals}
      late={late}
      open={open === invoiceKey(invoice)}
      onToggle={() => setOpen((m) => (m === invoiceKey(invoice) ? null : invoiceKey(invoice)))}
      i18n={i18n}
    />
  )
  return (
    <Card className="fx-rise" aria-labelledby="card-invoices" data-testid="card-invoices">
      <CardHeader id="card-invoices" title={t('cards.invoices')} />
      <ul className="px-2 pb-2">{shown.map(row)}</ul>
      {(coming.length > INVOICES_SHOWN || past.length > 0) && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 px-6 pb-4">
          {coming.length > INVOICES_SHOWN && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="-my-1 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline">
              {showAll ? t('cards.showLess') : t('cards.showMoreInvoices', { count: coming.length - INVOICES_SHOWN })}
            </button>
          )}
          {past.length > 0 && (
            <button
              type="button"
              aria-expanded={showPast}
              onClick={() => setShowPast((v) => !v)}
              className="-my-1 flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline"
            >
              <LuChevronDown className={cn('size-4 transition-transform duration-300 ease-apple', showPast && 'rotate-180')} aria-hidden />
              {showPast ? t('cards.hidePast') : t('cards.showPast', { count: past.length })}
            </button>
          )}
        </div>
      )}
      {showPast && (
        <div className="fx-fade border-t border-sep/50 px-2 pt-1 pb-2">
          <ul>{past.map(row)}</ul>
        </div>
      )}
    </Card>
  )
}

/** O mês identifica a fatura; a segunda fatura de um mês leva também a situação ("2026-12-paid"). */
const invoiceKey = (invoice: Invoice) => (invoice.extra ? `${invoice.month}-${invoice.status}` : invoice.month)

const STATUS_BADGE: Record<Invoice['status'], string> = {
  closed: 'bg-warn/15 text-label',
  open: 'bg-accent/15 text-accent-strong',
  future: 'bg-fill-2 text-label-2',
  paid: 'bg-fill-2 text-label-2',
}

function InvoiceRow({
  invoice,
  max,
  totals,
  late,
  open,
  onToggle,
  i18n,
}: {
  invoice: Invoice
  max: number
  totals: Map<string, number>
  late: Map<string, string>
  open: boolean
  onToggle: () => void
  i18n: I18n
}) {
  const { t } = i18n
  const id = `invoice-${invoiceKey(invoice)}`
  // Só nas faturas a pagar: as já vencidas são história.
  const lateCount = invoice.status === 'paid' ? 0 : new Set(invoice.items.filter((tx) => late.get(tx.purchaseId!) === invoice.month).map((tx) => tx.purchaseId)).size
  return (
    <li data-testid="invoice-row">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        disabled={invoice.items.length === 0}
        className="group flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-fill-2/60 disabled:cursor-default disabled:hover:bg-transparent"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[15px] font-medium whitespace-nowrap first-letter:uppercase">{i18n.monthInline(invoice.month)}</span>
            {(invoice.status === 'closed' || invoice.status === 'open') && <Badge className={STATUS_BADGE[invoice.status]}>{t(`cards.status.${invoice.status}`)}</Badge>}
          </span>
          <span className="block truncate text-[12.5px] text-label-2">
            {invoiceText(invoice, i18n)} · {t('cards.items', { count: new Set(invoice.items.map((tx) => tx.purchaseId)).size })}
          </span>
          {lateCount > 0 && <span className="block text-[12.5px] font-medium text-warn">{t('cards.closedBefore', { count: lateCount })}</span>}
          {invoice.status !== 'paid' && <ProgressBar value={invoice.total} max={max} color="var(--lume-accent)" className="mt-1.5 max-w-64" />}
        </span>
        <Amount cents={invoice.total} className={cn('shrink-0 text-[15.5px] font-semibold', invoice.total === 0 && 'text-label-2')} />
        <LuChevronDown className={cn('size-4 shrink-0 text-label-2 transition-transform duration-300 ease-apple', open && 'rotate-180', invoice.items.length === 0 && 'invisible')} aria-hidden />
      </button>
      {open && (
        <ul id={id} className="fx-fade mx-4 mb-2 divide-y divide-sep/40 rounded-xl bg-fill-2/60">
          {invoice.items.map((tx) => (
            <li key={tx.id}>
              <button
                type="button"
                onClick={() => openPurchase({ id: tx.purchaseId, installment: tx.installment })}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] hover:bg-fill-2"
              >
                <span className="min-w-0 flex-1 truncate">
                  {tx.counterparty}
                  {tx.note && <span className="text-label-2"> · {tx.note}</span>}
                </span>
                {(totals.get(tx.purchaseId!) ?? 1) > 1 && <span className="shrink-0 text-[12.5px] text-label-2 tabular-nums">{`${tx.installment}/${totals.get(tx.purchaseId!)}`}</span>}
                <Amount cents={tx.amount} className="shrink-0 font-semibold" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

// ---------------------------------------------------------------- compras parceladas

function Purchases({ summary, card, data, onDelete }: { summary: ReturnType<typeof cardSummary>; card: CardModel; data: DataState; onDelete: (p: CardPurchase) => void }) {
  const i18n = useI18n()
  const { t } = i18n
  const [showDone, setShowDone] = useState(false)
  return (
    <Card className="fx-rise" aria-labelledby="card-purchases" data-testid="card-purchases">
      <CardHeader
        id="card-purchases"
        title={t('cards.installmentPurchases')}
        action={
          <button type="button" onClick={() => openPurchase({ cardId: card.id })} className="-mx-1.5 -my-1 inline-flex items-center rounded-md px-1.5 py-1 text-[13.5px] font-medium text-accent hover:underline">
            {t('cards.addPurchase')}
          </button>
        }
      />
      {summary.active.length === 0 ? (
        <p className="px-6 pb-5 text-[14px] text-label-2">{t('cards.noActiveHint')}</p>
      ) : (
        <PurchaseList items={summary.active} card={card} data={data} onDelete={onDelete} className="divide-y divide-sep/50 px-2 pb-2" />
      )}
      {summary.done.length > 0 && (
        <div className="px-6 pb-4">
          <button
            type="button"
            aria-expanded={showDone}
            onClick={() => setShowDone((v) => !v)}
            className="-my-1 flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline"
          >
            <LuChevronDown className={cn('size-4 transition-transform duration-300 ease-apple', showDone && 'rotate-180')} aria-hidden />
            {showDone ? t('cards.hideDone') : t('cards.showDone', { count: summary.done.length })}
          </button>
        </div>
      )}
      {showDone && (
        <PurchaseList
          items={summary.done}
          card={card}
          data={data}
          onDelete={onDelete}
          className="fx-fade divide-y divide-sep/50 border-t border-sep/50 px-2 pt-1 pb-2"
        />
      )}
    </Card>
  )
}

/** Uma lista de compras, de `PURCHASES_SHOWN` em `PURCHASES_SHOWN`, com "Mostrar mais". */
function PurchaseList({
  items,
  card,
  data,
  onDelete,
  className,
}: {
  items: PurchaseProgress[]
  card: CardModel
  data: DataState
  onDelete: (p: CardPurchase) => void
  className: string
}) {
  const { t } = useI18n()
  const [limit, setLimit] = useState(PURCHASES_SHOWN)
  /** Compra que recebe o foco depois do último "Mostrar mais", que some com o clique. */
  const focusId = useRef<string | null>(null)
  const shown = items.length > limit ? items.slice(0, limit) : items
  const rest = items.length - shown.length

  useEffect(() => {
    const id = focusId.current
    if (!id) return
    focusId.current = null
    // Sem isso, o foco iria para o corpo da página e o leitor de tela perderia o lugar.
    document.querySelector<HTMLElement>(`[data-purchase-id="${id}"] button`)?.focus()
  }, [limit])

  const showMore = () => {
    if (rest <= PURCHASES_SHOWN) focusId.current = items[limit].purchase.id
    setLimit((l) => l + PURCHASES_SHOWN)
  }

  return (
    <>
      <ul className={className}>
        {shown.map((p) => (
          <PurchaseRow key={p.purchase.id} progress={p} card={card} data={data} onDelete={() => onDelete(p.purchase)} />
        ))}
      </ul>
      {rest > 0 && (
        <div className="px-6 pb-4">
          <button type="button" onClick={showMore} className="-my-1 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline">
            {t('cards.showMorePurchases', { count: rest })}
          </button>
        </div>
      )}
    </>
  )
}

function PurchaseRow({ progress, card, data, onDelete }: { progress: PurchaseProgress; card: CardModel; data: DataState; onDelete: () => void }) {
  const i18n = useI18n()
  const { t } = i18n
  const { today } = useToday()
  const hidden = useHidden()
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const { purchase: p } = progress
  const category = data.categories.find((c) => c.id === p.categoryId)
  const detail = [
    p.note,
    progress.done
      ? t('cards.paidOff', { count: p.installments, month: monthShort(progress.lastInvoice, i18n) })
      : `${t('cards.installmentOf', { current: progress.next!.installment!, total: p.installments })} · ${t('cards.left', { count: progress.left })}`,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="group flex items-center gap-3 px-2 py-1" data-testid="purchase-row" data-purchase-id={p.id}>
      <button type="button" onClick={() => openPurchase({ id: p.id })} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-fill-2/60">
        <span className="shrink-0 max-sm:hidden">
          <CategoryIcon icon={category?.icon ?? 'ellipsis'} color={category?.color ?? '#8E8E93'} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[15.5px] font-medium', progress.done && 'text-label-2')}>{p.counterparty}</span>
          <span className="block truncate text-[13px] text-label-2">{detail}</span>
          {!progress.done && <ProgressBar value={progress.paid} max={p.installments} color="var(--lume-accent)" className="mt-1.5 max-w-48" />}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          {progress.done ? (
            <Amount cents={p.amount} className="text-[15px] font-semibold text-label-2" />
          ) : (
            <>
              <span className="text-[15px] font-semibold tabular-nums">{t('cards.perMonth', { amount: money(progress.next!.amount) })}</span>
              <span className="text-[12.5px] text-label-2 tabular-nums">{t('cards.remaining', { amount: money(progress.remaining) })}</span>
            </>
          )}
        </span>
      </button>
      <Menu>
        <MenuButton
          className="grid size-8 shrink-0 place-items-center rounded-full text-label-2 transition-colors hover:bg-fill hover:text-label data-open:bg-fill"
          aria-label={t('cards.purchaseMoreFor', { name: p.counterparty })}
        >
          <LuEllipsis className="size-4" aria-hidden />
        </MenuButton>
        <MenuItems anchor="bottom end" transition className={menuPanel}>
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => openPurchase({ id: p.id })}>
              <LuPencil className="size-4 shrink-0" aria-hidden />
              {t('common.edit')}
            </button>
          </MenuItem>
          {canAnticipate(p, card, today) && (
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => purchaseActions.anticipate(p, i18n)}>
                <LuFastForward className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0">
                  <span className="block">{t('cards.anticipate')}</span>
                  <span className="block text-[12.5px] text-label-2">{t('cards.anticipateHint', { date: dayMonth(invoiceDueDate(card, openInvoice(card, today)), i18n.locale) })}</span>
                </span>
              </button>
            </MenuItem>
          )}
          <MenuItem>
            <button type="button" className={cn(menuItem, 'text-expense data-focus:bg-expense/15')} onClick={onDelete}>
              <LuTrash2 className="size-4 shrink-0" aria-hidden />
              {t('common.delete')}
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>
    </li>
  )
}
