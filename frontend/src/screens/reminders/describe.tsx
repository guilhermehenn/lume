// Como um lembrete aparece (ícone, vencimento, parcela da vez) e o que dá para fazer com ele.
// Usado na tela de Lembretes, no Início e na folha de lançamento que paga um lembrete.

import { LuCalendarDays, LuHandCoins, LuLayers, LuRepeat } from 'react-icons/lu'
import { openEntry } from '../../app/entrySheet'
import { daysBetween, toISODate, type ISODate } from '../../lib/dates'
import { useToday } from '../../lib/useToday'
import { DataError, LIMITS } from '../../data/model'
import { dueAmount, installmentInfo, SOON_DAYS } from '../../data/reminders'
import { actions, getData } from '../../data/store'
import type { Reminder } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { MASK, ToneIcon, useHidden } from '../../ui/display'
import { toast } from '../../ui/toast'

export type DueTone = 'overdue' | 'today' | 'normal' | 'muted'

/** "Atrasado há 3 dias", "Vence hoje", "Em 5 dias", "10 de jan. de 2027", "Sem data", "Concluído em…". */
export function dueInfo(r: Reminder, today: ISODate, i18n: I18n): { text: string; tone: DueTone } {
  const { t } = i18n
  if (r.doneAt) {
    const when = new Date(r.doneAt)
    return { text: Number.isNaN(when.getTime()) ? t('reminders.groups.done') : t('reminders.doneOn', { date: i18n.date(toISODate(when)) }), tone: 'muted' }
  }
  if (!r.dueDate) return { text: t('reminders.noDate'), tone: 'muted' }
  const days = daysBetween(today, r.dueDate)
  if (days < 0) return { text: t('reminders.overdueBy', { count: -days }), tone: 'overdue' }
  if (days === 0) return { text: t('reminders.dueToday'), tone: 'today' }
  if (days === 1) return { text: t('reminders.dueTomorrow'), tone: 'normal' }
  if (days <= SOON_DAYS) return { text: t('reminders.dueIn', { count: days }), tone: 'normal' }
  return { text: i18n.date(r.dueDate), tone: 'normal' }
}

export const DUE_TONE_CLASS: Record<DueTone, string> = {
  overdue: 'font-semibold text-expense',
  today: 'font-semibold text-warn',
  normal: 'text-label-2',
  muted: 'text-label-2',
}

/** Como se repete: "Parcela 4 de 10 · faltam 7", "Todo mês, dia 10" ou o que já foi pago por partes.
 *  `hidden`: com "Ocultar valores", os valores viram •••••. */
export function repeatText(r: Reminder, i18n: I18n, hidden = false): string {
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const { t } = i18n
  const info = installmentInfo(r)
  if (info) {
    if (r.doneAt) return t('reminders.repeats.installments')
    return `${t('reminders.installmentOf', { current: info.current, total: info.total })} · ${t('reminders.installmentsLeft', { count: info.left })}`
  }
  if (r.repeat === 'monthly') return r.dueDay ? t('reminders.everyMonth', { day: r.dueDay }) : t('reminders.repeats.monthly')
  if (r.paidAmount && r.amount && !r.doneAt) {
    return t(r.kind === 'income' ? 'reminders.receivedSoFar' : 'reminders.paidSoFar', { paid: money(r.paidAmount), total: money(r.amount) })
  }
  return ''
}

/** Ícone pelo jeito de repetir, na cor do tipo (a pagar: vermelho; a receber: verde). */
function ReminderIcon({ reminder, size = 40 }: { reminder: Reminder; size?: 28 | 32 | 40 }) {
  const color = reminder.kind === 'income' ? 'var(--lume-green)' : 'var(--lume-red)'
  const Glyph = reminder.repeat === 'installments' ? LuLayers : reminder.repeat === 'monthly' ? LuRepeat : reminder.dueDate ? LuCalendarDays : LuHandCoins
  return (
    <ToneIcon color={reminder.doneAt ? 'var(--lume-label-3)' : color} size={size}>
      <Glyph />
    </ToneIcon>
  )
}

/** "Parcela 4 de 10 · faltam 7 · Vence hoje": o resumo de uma linha (folha de pagamento). */
function ReminderSummary({ reminder }: { reminder: Reminder }) {
  const i18n = useI18n()
  const hidden = useHidden()
  const { today } = useToday()
  return <>{[repeatText(reminder, i18n, hidden), dueInfo(reminder, today, i18n).text].filter(Boolean).join(' · ')}</>
}

export const ReminderContext = { Icon: ReminderIcon, Summary: ReminderSummary }

// ---------------------------------------------------------------- ações

/** Abre a folha de lançamento já preenchida: o valor da vez, quem recebe e a parcela na observação. */
export function startPayment(r: Reminder, i18n: I18n): void {
  const info = installmentInfo(r)
  const parts = [r.counterparty ? r.title : '', info ? i18n.t('reminders.installmentOf', { current: info.current, total: info.total }) : '']
  const note = parts.filter(Boolean).join(' · ')
  openEntry({ kind: r.kind, reminderId: r.id, txPreset: { amount: dueAmount(r), counterparty: r.counterparty || r.title, note: note || undefined } })
}

/**
 * "Desfazer": volta o lembrete ao que era (`before`; sem ele, o novo sai). Se ele mudou depois
 * (`after` não é mais o atual) ou sumiu, avisa que o lembrete mudou, sem passar por cima.
 */
export function undoReminder(before: Reminder | undefined, after: Reminder, t: I18n['t']) {
  try {
    actions.undoReminder(before, after)
    toast(t('reminders.undone'))
  } catch {
    toast.error(t('reminders.undoFailed'))
  }
}

/** Faz a ação e mostra o aviso com "Desfazer"; lembrete que sumiu (outra aba) vira aviso de erro. */
function run(r: Reminder, i18n: I18n, act: () => Reminder, message: (after: Reminder) => string) {
  const { t } = i18n
  try {
    const before = act()
    const after = getData().reminders.find((x) => x.id === r.id) ?? before
    toast(message(after), { action: { label: t('common.undo'), onClick: () => undoReminder(before, after, t) } })
  } catch (err) {
    toast.error(err instanceof DataError && err.code === 'not-found' ? t('errors.notFound') : t('form.errors.generic'))
  }
}

export const reminderActions = {
  /** Pago (ou recebido) sem lançar: já lançado à mão, ou fora do controle do Lume. */
  markPaid(r: Reminder, i18n: I18n) {
    const income = r.kind === 'income'
    run(r, i18n, () => actions.settleReminder(r.id), (after) =>
      after.doneAt || !after.dueDate
        ? i18n.t(income ? 'reminders.markedReceived' : 'reminders.markedPaid', { name: r.title })
        : i18n.t('reminders.markedNext', { date: i18n.date(after.dueDate) }),
    )
  },
  skip(r: Reminder, i18n: I18n) {
    run(r, i18n, () => actions.skipReminder(r.id), (after) => i18n.t('reminders.skipped', { date: i18n.date(after.dueDate!) }))
  },
  finish(r: Reminder, i18n: I18n) {
    run(r, i18n, () => actions.finishReminder(r.id), () => i18n.t('reminders.finished', { name: r.title }))
  },
  reopen(r: Reminder, i18n: I18n) {
    run(r, i18n, () => actions.reopenReminder(r.id), () => i18n.t('reminders.reopened', { name: r.title }))
  },
  remove(r: Reminder, i18n: I18n) {
    const { t } = i18n
    try {
      const removed = actions.deleteReminder(r.id)
      toast(t('reminders.deletedNamed', { name: removed.title }), {
        action: {
          label: t('common.undo'),
          onClick: () => {
            try {
              actions.restoreReminder(removed)
              toast(t('reminders.undone'))
            } catch (err) {
              // No teto do cofre, o que impede é o limite, não uma mudança no lembrete.
              toast.error(err instanceof DataError && err.code === 'limit' ? t('reminders.limit', { max: LIMITS.reminders }) : t('reminders.undoFailed'))
            }
          },
        },
      })
    } catch {
      toast.error(t('errors.notFound'))
    }
  },
}
