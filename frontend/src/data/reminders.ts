// Lembretes de contas a pagar e a receber: vencimentos, parcelas e o que acontece ao pagar.
// Funções puras, como as de model.ts: recebem o estado e devolvem um estado novo.
// Testadas em tests/unit/reminders.test.ts.
//
// Como funciona:
// - `dueDate` é sempre o próximo vencimento; `dueDay`, o dia combinado (o 31 continua 31 depois
//   de um fevereiro, que vence no dia 28).
// - Pagar a conta do mês (ou a parcela) passa o vencimento para o mês seguinte; a última parcela
//   paga conclui o lembrete. A conta única pode ser paga por partes (`paidAmount`).
// - O lembrete não aponta para banco nem categoria: quem paga escolhe na hora, na folha de
//   lançamento, e o lançamento e o lembrete mudam juntos (um "Desfazer" volta os dois).

import { daysBetween, isEntryDate, type ISODate } from '../lib/dates'
import { newId, nowISO } from '../lib/ids'
import { assertAmount, cleanNote, cleanText, DataError, deleteTransaction, findIndex, LIMITS, saveTransaction, type TransactionInput } from './model'
import type { DataState, ID, Kind, Reminder, ReminderRepeat, Transaction } from './types'
import { REMINDER_REPEATS } from './types'

/** Até quantos dias à frente um vencimento conta como "nos próximos dias". */
export const SOON_DAYS = 7
/** Janela dos totais "A pagar" e "A receber". */
export const SUMMARY_DAYS = 30

const pad = (n: number) => String(n).padStart(2, '0')

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** Dia do mês de uma data AAAA-MM-DD. */
export function dayOf(date: ISODate): number {
  return Number(date.slice(8, 10))
}

/** Um mês depois, no dia combinado (ou no último dia, se o mês acabar antes). */
export function nextDueDate(date: ISODate, day: number = dayOf(date)): ISODate {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const y = month === 12 ? year + 1 : year
  const m = month === 12 ? 1 : month + 1
  return `${y}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`
}

// ---------------------------------------------------------------- leitura

export type ReminderStatus = 'done' | 'overdue' | 'today' | 'soon' | 'later' | 'undated'

export function reminderStatus(r: Reminder, today: ISODate): ReminderStatus {
  if (r.doneAt) return 'done'
  if (!r.dueDate) return 'undated'
  const days = daysBetween(today, r.dueDate)
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  return days <= SOON_DAYS ? 'soon' : 'later'
}

/** Quanto vence agora: a parcela, a conta do mês ou o que falta da conta única. Sem valor: undefined. */
export function dueAmount(r: Reminder): number | undefined {
  if (r.amount === undefined) return undefined
  return r.repeat === 'once' ? r.amount - (r.paidAmount ?? 0) : r.amount
}

/** Parcela da vez ("4 de 10") e quantas faltam, contando a da vez. Só nas parceladas. */
export function installmentInfo(r: Reminder): { current: number; total: number; left: number } | null {
  if (r.repeat !== 'installments' || !r.installments) return null
  const paid = r.paid ?? 0
  return { current: Math.min(paid + 1, r.installments), total: r.installments, left: r.installments - paid }
}

export interface ReminderGroups {
  overdue: Reminder[]
  today: Reminder[]
  soon: Reminder[]
  later: Reminder[]
  undated: Reminder[]
  done: Reminder[]
}

/** Os lembretes por situação: abertos do vencimento mais antigo ao mais novo; concluídos, o último primeiro. */
export function groupReminders(reminders: Reminder[], today: ISODate, kind?: Kind): ReminderGroups {
  const groups: ReminderGroups = { overdue: [], today: [], soon: [], later: [], undated: [], done: [] }
  for (const r of reminders) {
    if (kind && r.kind !== kind) continue
    groups[reminderStatus(r, today)].push(r)
  }
  const byDue = (a: Reminder, b: Reminder) =>
    (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.title.localeCompare(b.title) || a.createdAt.localeCompare(b.createdAt)
  for (const key of ['overdue', 'today', 'soon', 'later'] as const) groups[key].sort(byDue)
  groups.undated.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  groups.done.sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''))
  return groups
}

export interface ReminderTotals {
  /** Soma do que vence (ou venceu) até daqui a SUMMARY_DAYS dias, com valor definido. */
  total: number
  count: number
  /** Quantos desses não têm valor definido (não entram na soma). */
  unknown: number
}

export interface ReminderSummary {
  pay: ReminderTotals
  receive: ReminderTotals
  overdue: number
}

export function remindersSummary(reminders: Reminder[], today: ISODate): ReminderSummary {
  const empty = (): ReminderTotals => ({ total: 0, count: 0, unknown: 0 })
  const out: ReminderSummary = { pay: empty(), receive: empty(), overdue: 0 }
  for (const r of reminders) {
    if (r.doneAt || !r.dueDate) continue
    const days = daysBetween(today, r.dueDate)
    if (days < 0) out.overdue++
    if (days > SUMMARY_DAYS) continue
    const totals = r.kind === 'expense' ? out.pay : out.receive
    const amount = dueAmount(r)
    totals.count++
    if (amount === undefined) totals.unknown++
    else totals.total += amount
  }
  return out
}

/** Quantos precisam de atenção (atrasados e de hoje), para o menu. */
export function attentionCount(reminders: Reminder[], today: ISODate): number {
  let n = 0
  for (const r of reminders) if (!r.doneAt && r.dueDate && r.dueDate <= today) n++
  return n
}

// ---------------------------------------------------------------- cadastro

export interface ReminderInput {
  kind: Kind
  title: string
  counterparty?: string
  /** Valor de cada vez (ou da parcela). 0 ou vazio: muda a cada vez. */
  amount?: number
  repeat: ReminderRepeat
  dueDate?: ISODate
  /** Total de parcelas (só nas parceladas). */
  installments?: number
  /** Parcelas já pagas (só nas parceladas). */
  paid?: number
  note?: string
}

const KINDS: readonly Kind[] = ['expense', 'income']

function isWhole(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function saveReminder(state: DataState, input: ReminderInput & { id?: ID }, now = nowISO()): [DataState, Reminder] {
  const reminders = [...state.reminders]
  const index = input.id ? findIndex(reminders, input.id) : -1
  const before = index >= 0 ? reminders[index] : undefined
  if (!before && reminders.length >= LIMITS.reminders) throw new DataError('limit')

  if (!KINDS.includes(input.kind)) throw new DataError('invalid', 'kind')
  if (!REMINDER_REPEATS.includes(input.repeat)) throw new DataError('invalid', 'repeat')
  const title = cleanText(input.title, LIMITS.reminderTitle)
  if (!title) throw new DataError('invalid', 'title')
  const counterparty = cleanText(input.counterparty, LIMITS.counterparty) || undefined
  const amount = input.amount ? input.amount : undefined
  if (amount !== undefined) assertAmount(amount)
  const dueDate = input.dueDate || undefined
  if (dueDate !== undefined && !isEntryDate(dueDate)) throw new DataError('invalid', 'dueDate')
  if (input.repeat !== 'once' && !dueDate) throw new DataError('invalid', 'dueDate')

  const reminder: Reminder = {
    id: before?.id ?? newId(),
    kind: input.kind,
    title,
    repeat: input.repeat,
    createdAt: before?.createdAt ?? now,
    updatedAt: now,
  }
  if (counterparty) reminder.counterparty = counterparty
  if (amount !== undefined) reminder.amount = amount
  if (dueDate) reminder.dueDate = dueDate
  if (dueDate && input.repeat !== 'once') {
    // O dia combinado fica enquanto o vencimento não muda (31 → 28 de fevereiro → 31 de março).
    reminder.dueDay = before?.dueDay && before.dueDate === dueDate && before.repeat !== 'once' ? before.dueDay : dayOf(dueDate)
  }
  if (input.repeat === 'installments') {
    if (!isWhole(input.installments, 2, LIMITS.installments)) throw new DataError('invalid', 'installments')
    const paid = input.paid ?? 0
    if (!isWhole(paid, 0, input.installments)) throw new DataError('invalid', 'paid')
    reminder.installments = input.installments
    reminder.paid = paid
  }
  // O que já foi pago por partes continua valendo enquanto a conta for única e maior que isso.
  if (before?.paidAmount && input.repeat === 'once' && amount !== undefined) {
    if (before.paidAmount >= amount) throw new DataError('invalid', 'amount')
    reminder.paidAmount = before.paidAmount
  }
  const note = cleanNote(input.note)
  if (note) reminder.note = note
  // Parcelada conclui quando todas estão pagas; as outras continuam como estavam.
  if (input.repeat === 'installments') {
    if ((reminder.paid ?? 0) >= (reminder.installments ?? 0)) reminder.doneAt = before?.doneAt ?? now
  } else if (before?.doneAt && before.repeat !== 'installments') {
    reminder.doneAt = before.doneAt
  }

  if (before) reminders[index] = reminder
  else reminders.push(reminder)
  return [{ ...state, reminders }, reminder]
}

/** Troca o lembrete pela versão dada. */
function putReminder(state: DataState, reminder: Reminder): DataState {
  const reminders = [...state.reminders]
  reminders[findIndex(reminders, reminder.id)] = reminder
  return { ...state, reminders }
}

/**
 * O lembrete continua como a ação o deixou. Se mudou depois (pago de novo pelo Lume, editado,
 * encerrado, inclusive noutra aba), o "Desfazer" passaria por cima disso: voltava, por exemplo, o
 * vencimento de dezembro com o pagamento de janeiro já lançado.
 */
function assertUnchanged(state: DataState, after: Reminder): void {
  // Excluído depois também é "mudou depois": volta pelo "Desfazer" da exclusão, não por aqui.
  const now = state.reminders.find((r) => r.id === after.id)
  if (!now || now.updatedAt !== after.updatedAt) throw new DataError('invalid', 'reminder')
}

/**
 * "Desfazer" de cadastrar, editar, marcar como pago, pular, encerrar ou reabrir: volta ao que era
 * (`before`; sem ele, o lembrete novo sai), desde que nada tenha mudado depois (`after`).
 */
export function undoReminderChange(state: DataState, before: Reminder | undefined, after: Reminder): DataState {
  assertUnchanged(state, after)
  return before ? putReminder(state, before) : deleteReminder(state, after.id)[0]
}

export function deleteReminder(state: DataState, id: ID): [DataState, Reminder] {
  const index = findIndex(state.reminders, id)
  return [{ ...state, reminders: state.reminders.filter((r) => r.id !== id) }, state.reminders[index]]
}

/** Põe de volta um lembrete excluído, exatamente como era. */
export function restoreReminder(state: DataState, reminder: Reminder): DataState {
  if (state.reminders.some((r) => r.id === reminder.id)) throw new DataError('invalid', 'id')
  if (state.reminders.length >= LIMITS.reminders) throw new DataError('limit')
  return { ...state, reminders: [...state.reminders, reminder] }
}

// ---------------------------------------------------------------- pagar, pular, encerrar

function update(state: DataState, id: ID, change: (r: Reminder) => Reminder): [DataState, Reminder, Reminder] {
  const reminders = [...state.reminders]
  const index = findIndex(reminders, id)
  const before = reminders[index]
  const after = change(before)
  reminders[index] = after
  return [{ ...state, reminders }, after, before]
}

function advance(r: Reminder): string {
  const next = nextDueDate(r.dueDate!, r.dueDay)
  if (!isEntryDate(next)) throw new DataError('invalid', 'dueDate')
  return next
}

/**
 * Uma vez paga (ou recebida): a conta do mês passa para o mês seguinte; a parcela conta e, na
 * última, o lembrete conclui; a conta única conclui, ou fica com o resto se `paidCents` for
 * menos que o que falta. Devolve o estado, o lembrete depois e o de antes (para o "Desfazer").
 */
export function settleReminder(state: DataState, id: ID, paidCents?: number, now = nowISO()): [DataState, Reminder, Reminder] {
  return update(state, id, (r) => {
    if (r.doneAt) throw new DataError('invalid', 'done')
    const next: Reminder = { ...r, updatedAt: now }
    if (r.repeat === 'once') {
      const owed = dueAmount(r)
      if (paidCents && owed !== undefined && paidCents < owed) {
        next.paidAmount = (r.paidAmount ?? 0) + paidCents
      } else {
        delete next.paidAmount
        next.doneAt = now
      }
    } else if (r.repeat === 'monthly') {
      next.dueDate = advance(r)
    } else {
      const paid = (r.paid ?? 0) + 1
      next.paid = paid
      if (paid >= (r.installments ?? 0)) next.doneAt = now
      else next.dueDate = advance(r)
    }
    return next
  })
}

/** Pula a conta deste mês (só nas mensais): o vencimento passa para o mês seguinte. */
export function skipReminder(state: DataState, id: ID, now = nowISO()): [DataState, Reminder, Reminder] {
  return update(state, id, (r) => {
    if (r.doneAt || r.repeat !== 'monthly') throw new DataError('invalid', 'repeat')
    return { ...r, dueDate: advance(r), updatedAt: now }
  })
}

/** Encerra sem pagar (assinatura cancelada, dívida perdoada). */
export function finishReminder(state: DataState, id: ID, now = nowISO()): [DataState, Reminder, Reminder] {
  return update(state, id, (r) => {
    if (r.doneAt) throw new DataError('invalid', 'done')
    return { ...r, doneAt: now, updatedAt: now }
  })
}

/** Volta a lembrar. Na parcelada concluída, a última parcela volta a ficar em aberto. */
export function reopenReminder(state: DataState, id: ID, now = nowISO()): [DataState, Reminder, Reminder] {
  return update(state, id, (r) => {
    const next: Reminder = { ...r, updatedAt: now }
    delete next.doneAt
    if (r.repeat === 'installments' && r.installments && (r.paid ?? 0) >= r.installments) next.paid = r.installments - 1
    return next
  })
}

/**
 * Pagar pelo Lume: grava o lançamento e acerta o lembrete juntos (uma gravação só). O valor
 * lançado decide se a conta única foi paga inteira ou só em parte.
 */
export function payReminder(state: DataState, id: ID, tx: TransactionInput, now = nowISO()): [DataState, Transaction, Reminder] {
  const reminder = state.reminders[findIndex(state.reminders, id)]
  if (reminder.kind !== tx.kind) throw new DataError('invalid', 'kind')
  const [withTx, saved] = saveTransaction(state, tx, now)
  const [next, , before] = settleReminder(withTx, id, tx.amount, now)
  return [next, saved, before]
}

/**
 * "Desfazer" de um pagamento: tira o lançamento (se ainda existe) e volta o lembrete, desde que o
 * lembrete continue como o pagamento o deixou (`after`).
 */
export function undoReminderPayment(state: DataState, txId: ID, before: Reminder, after: Reminder): DataState {
  assertUnchanged(state, after)
  const withoutTx = state.transactions.some((t) => t.id === txId) ? deleteTransaction(state, txId) : state
  return putReminder(withoutTx, before)
}
