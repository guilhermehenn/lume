// Lembretes: o que vence nos próximos 30 dias (a pagar e a receber), os atrasados e a lista por
// situação (atrasados, hoje, próximos 7 dias, mais adiante, sem data e, recolhidos, os concluídos).
// Cada linha paga pelo Lume (abre a folha de lançamento preenchida) ou marca, pula e encerra.

import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { LuBell, LuCheck, LuChevronDown, LuCircleOff, LuEllipsis, LuPencil, LuPlus, LuRotateCcw, LuSkipForward, LuTrash2 } from 'react-icons/lu'
import { openReminder } from '../../app/reminderSheet'
import { replaceQuery, useRoute } from '../../app/router'
import { cn } from '../../lib/cn'
import { useToday } from '../../lib/useToday'
import { dueAmount, groupReminders, installmentInfo, remindersSummary, type ReminderGroups, type ReminderTotals } from '../../data/reminders'
import { useData } from '../../data/store'
import type { Kind, Reminder } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { Amount, FitAmount, ProgressBar, useHidden } from '../../ui/display'
import { Button, Card, EmptyState, PageHeader, Segmented } from '../../ui/primitives'
import { ConfirmDialog } from '../../ui/Sheet'
import { DUE_TONE_CLASS, dueInfo, ReminderContext, reminderActions, repeatText, startPayment } from './describe'

const menuPanel =
  'bg-popover z-[70] min-w-56 rounded-xl p-1 shadow-popover ring-1 ring-sep/60 [--anchor-gap:6px] origin-top-right transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=top]:origin-bottom-right'
const menuItem = 'flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-left text-[15px] data-focus:bg-fill'

type Filter = 'all' | Kind
const OPEN_GROUPS = ['overdue', 'today', 'soon', 'later', 'undated'] as const
/**
 * Lembretes desenhados de cada vez em cada grupo. Com centenas (o teto é 2 mil), desenhar todos, cada
 * um com o seu menu, travava a tela por segundos ao abrir, na tecla H e a cada ação.
 */
const REMINDERS_SHOWN = 50

export function Reminders() {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const { today } = useToday()
  const route = useRoute()
  const raw = route.query.get('kind')
  const filter: Filter = raw === 'expense' || raw === 'income' ? raw : 'all'
  const [showDone, setShowDone] = useState(false)
  const [deleting, setDeleting] = useState<Reminder | null>(null)
  const groups = useMemo(() => groupReminders(data.reminders, today, filter === 'all' ? undefined : filter), [data.reminders, today, filter])
  const summary = useMemo(() => remindersSummary(data.reminders, today), [data.reminders, today])
  const openCount = OPEN_GROUPS.reduce((n, key) => n + groups[key].length, 0)
  const add = () => openReminder({ kind: filter === 'all' ? undefined : filter })

  const header = (
    <PageHeader
      title={t('reminders.title')}
      subtitle={t('reminders.subtitle')}
      actions={
        <Button variant="primary" onClick={add}>
          <LuPlus className="size-4" aria-hidden />
          {t('reminders.add')}
        </Button>
      }
    />
  )

  if (data.reminders.length === 0) {
    return (
      <div>
        {header}
        <Card className="fx-rise">
          <EmptyState
            icon={<LuBell />}
            title={t('reminders.empty')}
            hint={t('reminders.emptyHint')}
            action={
              <Button variant="primary" onClick={add}>
                <LuPlus className="size-4" aria-hidden />
                {t('reminders.add')}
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

      {/* No celular: a pagar e a receber lado a lado, os atrasados embaixo, numa linha só. */}
      <div className="fx-rise mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <TotalCard label={t('reminders.toPay')} totals={summary.pay} kind="expense" />
        <TotalCard label={t('reminders.toReceive')} totals={summary.receive} kind="income" />
        <Card className="col-span-2 px-4 py-3 max-sm:flex max-sm:items-center max-sm:gap-3 sm:col-span-1 sm:px-5 sm:py-4" data-testid="reminders-overdue">
          <p className="text-[13px] font-medium text-label-2 max-sm:order-2 max-sm:flex-1">
            <span className="sm:hidden">{summary.overdue > 0 ? t('reminders.overdueSome', { count: summary.overdue }) : t('reminders.overdueNone')}</span>
            <span className="max-sm:hidden">{t('reminders.overdueTitle')}</span>
          </p>
          <p className={cn('text-[24px] font-semibold tracking-[-0.02em] tabular-nums max-sm:order-1 max-sm:text-[20px] sm:mt-0.5', summary.overdue > 0 ? 'text-expense' : 'text-label')}>
            {summary.overdue}
          </p>
          <p className="text-[12.5px] text-label-2 max-sm:hidden">{summary.overdue > 0 ? t('reminders.overdueSome', { count: summary.overdue }) : t('reminders.overdueNone')}</p>
        </Card>
      </div>

      <div className="fx-rise mb-4">
        <Segmented
          label={t('reminders.filter')}
          value={filter}
          className="w-full sm:w-[24rem]"
          options={[
            { value: 'all', label: t('reminders.all') },
            { value: 'expense', label: t('reminders.kinds.expense'), tone: 'text-expense' },
            { value: 'income', label: t('reminders.kinds.income'), tone: 'text-income' },
          ]}
          onChange={(v) => replaceQuery({ kind: v === 'all' ? undefined : v })}
        />
      </div>

      <div className="space-y-5">
        {openCount === 0 && (
          <Card className="fx-rise">
            <EmptyState title={t('reminders.emptyKind')} />
          </Card>
        )}
        {OPEN_GROUPS.map((key) =>
          // A chave com o filtro: trocar o filtro volta cada grupo aos primeiros.
          groups[key].length ? <Section key={`${key}-${filter}`} id={key} title={t(`reminders.groups.${key}`)} items={groups[key]} today={today} onDelete={setDeleting} /> : null,
        )}
        {groups.done.length > 0 && (
          <section className="fx-rise">
            <button
              type="button"
              aria-expanded={showDone}
              aria-controls="reminders-done"
              onClick={() => setShowDone((v) => !v)}
              className="-my-1 mb-1 flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline"
            >
              <LuChevronDown className={cn('size-4 transition-transform duration-300 ease-apple', showDone && 'rotate-180')} aria-hidden />
              {showDone ? t('reminders.hideDone') : t('reminders.showDone', { count: groups.done.length })}
            </button>
            {showDone && (
              <div id="reminders-done" className="fx-fade">
                <Section id="done" title={t('reminders.groups.done')} items={groups.done} today={today} onDelete={setDeleting} hiddenTitle />
              </div>
            )}
          </section>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) reminderActions.remove(deleting, i18n)
          setDeleting(null)
        }}
        title={t('reminders.deleteTitle')}
        body={t('reminders.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
    </div>
  )
}

function TotalCard({ label, totals, kind }: { label: string; totals: ReminderTotals; kind: Kind }) {
  const { t } = useI18n()
  const parts = [t('reminders.bills', { count: totals.count })]
  if (totals.unknown) parts.push(t('reminders.unknown', { count: totals.unknown }))
  return (
    <Card className="min-w-0 px-4 py-3 sm:px-5 sm:py-4" data-testid={`reminders-total-${kind}`}>
      <p className="text-[13px] font-medium text-label-2">{label}</p>
      {/* O valor diminui para caber (num celular de 320 px, "R$ 3.200,00" era cortado com "…"). */}
      <FitAmount
        cents={totals.total}
        max="[--fit-max:20px] sm:[--fit-max:24px]"
        wrapper="mt-0.5"
        className={cn('font-semibold tracking-[-0.02em]', kind === 'income' ? 'text-income' : 'text-label')}
      />
      <p className="text-[12.5px] text-label-2">{parts.join(' · ')}</p>
    </Card>
  )
}

function Section({
  id,
  title,
  items,
  today,
  onDelete,
  hiddenTitle = false,
}: {
  id: keyof ReminderGroups
  title: string
  items: Reminder[]
  today: string
  onDelete: (r: Reminder) => void
  hiddenTitle?: boolean
}) {
  const { t } = useI18n()
  const [limit, setLimit] = useState(REMINDERS_SHOWN)
  /** Lembrete que recebe o foco depois do último "Mostrar mais", que some com o clique. */
  const focusId = useRef<string | null>(null)
  const shown = items.length > limit ? items.slice(0, limit) : items
  const rest = items.length - shown.length

  useEffect(() => {
    const target = focusId.current
    if (!target) return
    focusId.current = null
    // Sem isso, o foco iria para o corpo da página e o leitor de tela perderia o lugar.
    document.querySelector<HTMLElement>(`[data-reminder-id="${target}"] button`)?.focus()
  }, [limit])

  const showMore = () => {
    if (rest <= REMINDERS_SHOWN) focusId.current = items[limit].id
    setLimit((l) => l + REMINDERS_SHOWN)
  }

  return (
    <section className="fx-rise" aria-labelledby={`reminders-${id}`} data-testid={`reminders-group-${id}`}>
      <h2
        id={`reminders-${id}`}
        className={cn('mb-2 px-1 text-[13px] font-medium tracking-wide uppercase', id === 'overdue' ? 'text-expense' : 'text-label-2', hiddenTitle && 'sr-only')}
      >
        {title}
      </h2>
      <Card className={cn('overflow-hidden', id === 'done' && 'bg-surface/60')}>
        <ul className="divide-y divide-sep/50">
          {shown.map((r) => (
            <ReminderRow key={r.id} reminder={r} today={today} onDelete={() => onDelete(r)} />
          ))}
        </ul>
      </Card>
      {rest > 0 && (
        <button type="button" onClick={showMore} className="mt-2 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline">
          {t('reminders.showMore', { count: rest })}
        </button>
      )}
    </section>
  )
}

/** Linha de um lembrete: o que é, de quem e como se repete; quanto vence e quando; pagar e mais opções. */
export function ReminderRow({ reminder: r, today, onDelete, compact = false }: { reminder: Reminder; today: string; onDelete?: () => void; compact?: boolean }) {
  const i18n = useI18n()
  const { t } = i18n
  const due = dueInfo(r, today, i18n)
  const amount = dueAmount(r)
  const income = r.kind === 'income'
  const hidden = useHidden()
  const repeat = repeatText(r, i18n, hidden)
  const progress = progressOf(r)
  const payLabel = income ? t('reminders.receive') : t('reminders.pay')
  /** Quanto e quando: à direita no computador; no celular, numa segunda linha com o botão de pagar. */
  const figures = (className: string) => (
    <span className={cn('flex shrink-0 flex-col', className)}>
      {amount !== undefined ? (
        <Amount cents={amount} tone="kind" kind={r.kind} className={cn('text-[15.5px] font-semibold', r.doneAt && 'text-label-2')} />
      ) : (
        <span className="text-[14px] text-label-2">{t('reminders.amountToDefine')}</span>
      )}
      <span className={cn('text-[12.5px]', DUE_TONE_CLASS[due.tone])}>{due.text}</span>
    </span>
  )
  const pay = (className: string) =>
    !r.doneAt && (
      // Largura fixa: "Pagar" e "Receber" deixam os valores alinhados na mesma coluna.
      <Button size="sm" onClick={() => startPayment(r, i18n)} aria-label={`${payLabel}: ${r.title}`} className={cn('w-[5.75rem]', className)}>
        {payLabel}
      </Button>
    )
  return (
    <li
      className={cn('group flex flex-wrap items-center gap-x-3 gap-y-2 transition-colors hover:bg-fill-2/60 sm:flex-nowrap', compact ? 'rounded-xl px-3 py-2.5' : 'px-4 py-3')}
      data-testid="reminder-row"
      data-reminder-id={r.id}
    >
      <button type="button" onClick={() => openReminder({ id: r.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <ReminderContext.Icon reminder={r} size={compact ? 32 : 40} />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[15.5px] font-medium', r.doneAt && 'text-label-2')}>{r.title}</span>
          {(r.counterparty || repeat) && (
            // Sem espaço (celular, nome comprido), o nome cede: a parcela da vez e o que falta ficam
            // inteiros (só são cortados se não couberem sozinhos na linha). O nome encurta com "…" e
            // o " · " fica com ele; quando nem "Ma… · " cabe, o nome desce para uma segunda linha,
            // escondida: some de vez, sem pedaço de letra nem "·" solto. Para isso a parcela é
            // arrumada primeiro (order-first, da direita para a esquerda); a leitura continua na
            // ordem do texto: nome, depois a parcela.
            <span className="flex h-[1lh] min-w-0 flex-row-reverse flex-wrap content-start justify-end overflow-hidden text-[13px] text-label-2">
              {r.counterparty && (
                <span className={cn('flex min-w-0', repeat && 'max-w-max grow basis-[4.5em]')}>
                  <span className="truncate">{r.counterparty}</span>
                  {repeat && <span className="shrink-0 whitespace-pre"> · </span>}
                </span>
              )}
              {repeat && <span className="order-first max-w-full shrink-0 truncate">{repeat}</span>}
            </span>
          )}
          {progress && !compact && <ProgressBar value={progress.value} max={progress.max} color={income ? 'var(--lume-green)' : 'var(--lume-accent)'} className="mt-1.5 max-w-48" />}
        </span>
        {figures('items-end max-sm:hidden')}
      </button>
      {pay('max-sm:hidden')}
      <RowMenu reminder={r} i18n={i18n} onDelete={onDelete} />
      {/* Celular: a linha de baixo, alinhada ao texto (depois do ícone). Com um valor enorme
          (bilhões, a 320 px), o botão desce em vez de sair do cartão. */}
      <div className={cn('flex w-full flex-wrap items-center justify-between gap-3 sm:hidden', compact ? 'pl-11' : 'pl-[3.25rem]')}>
        {figures('items-start')}
        {pay('')}
      </div>
    </li>
  )
}

/** Quanto já foi: parcelas pagas do total, ou o pago por partes da conta única. */
function progressOf(r: Reminder): { value: number; max: number } | null {
  if (r.doneAt) return null
  const info = installmentInfo(r)
  if (info) return { value: info.total - info.left, max: info.total }
  if (r.repeat === 'once' && r.paidAmount && r.amount) return { value: r.paidAmount, max: r.amount }
  return null
}

function RowMenu({ reminder: r, i18n, onDelete }: { reminder: Reminder; i18n: I18n; onDelete?: () => void }) {
  const { t } = i18n
  const income = r.kind === 'income'
  return (
    <Menu>
      <MenuButton
        className="grid size-8 shrink-0 place-items-center rounded-full text-label-2 transition-colors hover:bg-fill hover:text-label data-open:bg-fill"
        aria-label={t('reminders.moreFor', { name: r.title })}
      >
        <LuEllipsis className="size-4" aria-hidden />
      </MenuButton>
      <MenuItems anchor="bottom end" transition className={menuPanel}>
        {!r.doneAt && (
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => reminderActions.markPaid(r, i18n)}>
              <LuCheck className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block">{income ? t('reminders.markReceived') : t('reminders.markPaid')}</span>
                <span className="block text-[12.5px] text-label-2">{t('reminders.markHint')}</span>
              </span>
            </button>
          </MenuItem>
        )}
        {!r.doneAt && r.repeat === 'monthly' && (
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => reminderActions.skip(r, i18n)}>
              <LuSkipForward className="size-4 shrink-0" aria-hidden />
              {t('reminders.skip')}
            </button>
          </MenuItem>
        )}
        <MenuItem>
          <button type="button" className={menuItem} onClick={() => openReminder({ id: r.id })}>
            <LuPencil className="size-4 shrink-0" aria-hidden />
            {t('common.edit')}
          </button>
        </MenuItem>
        {r.doneAt ? (
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => reminderActions.reopen(r, i18n)}>
              <LuRotateCcw className="size-4 shrink-0" aria-hidden />
              {t('reminders.reopen')}
            </button>
          </MenuItem>
        ) : (
          <MenuItem>
            <button type="button" className={menuItem} onClick={() => reminderActions.finish(r, i18n)}>
              <LuCircleOff className="size-4 shrink-0" aria-hidden />
              {t('reminders.finish')}
            </button>
          </MenuItem>
        )}
        {onDelete && (
          <MenuItem>
            <button type="button" className={cn(menuItem, 'text-expense data-focus:bg-expense/15')} onClick={onDelete}>
              <LuTrash2 className="size-4 shrink-0" aria-hidden />
              {t('common.delete')}
            </button>
          </MenuItem>
        )}
      </MenuItems>
    </Menu>
  )
}
