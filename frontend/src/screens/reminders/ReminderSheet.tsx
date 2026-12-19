// Folha de cadastro e edição de lembrete: a pagar ou a receber, o que é, de quem, quanto, como se
// repete (uma vez, todo mês, parcelado) e quando vence. Fechar com algo preenchido pergunta antes.

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { LuTrash2 } from 'react-icons/lu'
import { closeReminder, useReminderSheet, type ReminderRequest } from '../../app/reminderSheet'
import { cn } from '../../lib/cn'
import { isEntryDate } from '../../lib/dates'
import { DataError, LIMITS } from '../../data/model'
import { dayOf } from '../../data/reminders'
import { counterpartyMemory } from '../../data/selectors'
import { actions, useData } from '../../data/store'
import type { Kind, Reminder, ReminderRepeat } from '../../data/types'
import { REMINDER_REPEATS } from '../../data/types'
import { useI18n, type TKey } from '../../i18n'
import { MASK, useHidden } from '../../ui/display'
import { Autocomplete, DateField, MoneyField } from '../../ui/inputs'
import { Button, describedBy, Group, Row, Segmented, TextField } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { reminderActions, undoReminder } from './describe'

interface Form {
  kind: Kind
  title: string
  counterparty: string
  amount: number
  repeat: ReminderRepeat
  dueDate: string
  installments: string
  paid: string
  note: string
}

type Field = 'title' | 'dueDate' | 'installments' | 'paid' | 'amount'
type Errors = Partial<Record<Field, string>>

function initialForm(request: ReminderRequest, reminder?: Reminder): Form {
  return {
    kind: reminder?.kind ?? request.kind ?? 'expense',
    title: reminder?.title ?? '',
    counterparty: reminder?.counterparty ?? '',
    amount: reminder?.amount ?? 0,
    repeat: reminder?.repeat ?? 'once',
    dueDate: reminder?.dueDate ?? '',
    installments: reminder?.installments ? String(reminder.installments) : '',
    paid: String(reminder?.paid ?? 0),
    note: reminder?.note ?? '',
  }
}

/** Só dígitos, até 3 (420 parcelas no máximo). */
const digits = (value: string) => value.replace(/\D/g, '').slice(0, 3)
const toInt = (value: string) => (value === '' ? Number.NaN : Number(value))

export function ReminderSheet() {
  const sheet = useReminderSheet()
  if (!sheet.request) return null
  return <ReminderForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

function ReminderForm({ request, open }: { request: ReminderRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const reminder = request.id ? data.reminders.find((r) => r.id === request.id) : undefined
  const editing = Boolean(request.id)
  const [initial] = useState(() => initialForm(request, reminder))
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<Errors>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** Já fechando: um segundo envio (clique duplo em Salvar, Enter duas vezes) não grava de novo. */
  const leaving = useRef(false)
  const hidden = useHidden()
  /** Com "Ocultar valores", o que vem do cofre ou é calculado não aparece; o que se digita, sim. */
  const shown = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const titleField = useMemo(() => ({ get current() { return document.getElementById('reminder-title') } }), [])
  const suggestions = useMemo(() => counterpartyMemory(data, form.kind).suggestions, [data, form.kind])
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const income = form.kind === 'income'
  const missing = editing && !reminder

  // Excluído em outra aba enquanto a folha estava aberta: avisa e fecha. Antes, salvar aqui
  // cadastrava um lembrete novo com o que estava na folha.
  // A pergunta que estava aberta ("Descartar as alterações?", "Excluir este lembrete?") fecha junto.
  useEffect(() => {
    if (!missing || !open || leaving.current) return
    leaving.current = true
    setConfirmDiscard(false)
    setConfirmDelete(false)
    toast.error(t('errors.notFound'))
    closeReminder()
  }, [missing, open, t])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }))
  }
  const requestClose = () => (dirty ? setConfirmDiscard(true) : closeReminder())

  const errorText = (field: string) => {
    const text = i18n.tx(`reminders.errors.${field}`, { amount: shown(reminder?.paidAmount ?? 0) })
    return text === `reminders.errors.${field}` ? t('reminders.errors.generic') : text
  }

  // O texto do erro do valor sai na hora de desenhar: "Ocultar valores" ligado depois (noutra aba)
  // também esconde o valor já pago que ele cita.
  const amountError = errors.amount ? errorText('amount') : undefined

  const validate = (): Errors => {
    const found: Errors = {}
    if (!form.title.trim()) found.title = errorText('title')
    if (form.dueDate ? !isEntryDate(form.dueDate) : form.repeat !== 'once') found.dueDate = errorText('dueDate')
    if (form.repeat === 'installments') {
      const total = toInt(form.installments)
      if (!(total >= 2 && total <= LIMITS.installments)) found.installments = errorText('installments')
      else if (!(toInt(form.paid) >= 0 && toInt(form.paid) <= total)) found.paid = errorText('paid')
    }
    if (form.repeat === 'once' && reminder?.paidAmount && form.amount > 0 && form.amount <= reminder.paidAmount) found.amount = errorText('amount')
    return found
  }

  const focusFirstInvalid = () =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#reminder-form [data-invalid] input, #reminder-form [data-invalid] textarea')?.focus())

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (leaving.current) return
    const found = validate()
    if (Object.keys(found).length) {
      setErrors(found)
      focusFirstInvalid()
      return
    }
    const installments = form.repeat === 'installments'
    const before = reminder
    try {
      const saved = actions.saveReminder({
        id: request.id,
        kind: form.kind,
        title: form.title,
        counterparty: form.counterparty,
        amount: form.amount || undefined,
        repeat: form.repeat,
        dueDate: form.dueDate || undefined,
        installments: installments ? toInt(form.installments) : undefined,
        paid: installments ? toInt(form.paid) : undefined,
        note: form.note,
      })
      leaving.current = true
      toast(before ? t('reminders.updated') : t('reminders.saved'), {
        action: { label: t('common.undo'), onClick: () => undoReminder(before, saved, t) },
      })
      closeReminder()
    } catch (err) {
      if (err instanceof DataError && err.code === 'limit') toast.error(t('reminders.limit', { max: LIMITS.reminders }))
      else if (err instanceof DataError && err.code === 'not-found') {
        leaving.current = true
        toast.error(t('errors.notFound'))
        closeReminder()
      } else if (err instanceof DataError && err.field && ['title', 'dueDate', 'installments', 'paid', 'amount'].includes(err.field)) {
        setErrors({ [err.field]: errorText(err.field) })
        focusFirstInvalid()
      } else toast.error(t('form.errors.generic'))
    }
  }

  // Ctrl/⌘ + Enter salva, como na folha de lançamento (Configurações > Atalhos). Com Shift também:
  // aqui não há "criar outro". Na captura, antes do campo; com uma lista (sugestões de quem paga) ou
  // o calendário abertos, o Enter é deles.
  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
    const target = e.target as HTMLElement
    if (target.closest('[role="listbox"], [data-picker]') || target.getAttribute('aria-expanded') === 'true') return
    e.preventDefault()
    e.stopPropagation()
    // Tecla segurada repete o evento: só a primeira vale (a segunda já cairia no "leaving").
    if (!e.repeat) e.currentTarget.closest('form')?.requestSubmit()
  }

  const remove = () => {
    setConfirmDelete(false)
    leaving.current = true
    if (reminder) reminderActions.remove(reminder, i18n)
    closeReminder()
  }

  // Dicas que acompanham o que se digita: como o vencimento se repete e quanto falta das parcelas.
  const scheduleHint = (() => {
    if (form.repeat === 'once') {
      if (reminder?.paidAmount && !reminder.doneAt) return t('reminders.paidPartHint', { amount: shown(reminder.paidAmount) })
      return form.dueDate ? undefined : t('reminders.dueOptional')
    }
    if (!isEntryDate(form.dueDate)) return undefined
    if (form.repeat === 'monthly') {
      const day = reminder?.dueDay && reminder.dueDate === form.dueDate ? reminder.dueDay : dayOf(form.dueDate)
      return t(day > 28 ? 'reminders.monthlyLastDayHint' : 'reminders.monthlyHint', { day })
    }
    return undefined
  })()
  const installmentsHint = (() => {
    if (form.repeat !== 'installments') return undefined
    const total = toInt(form.installments)
    const paid = toInt(form.paid)
    if (!(total >= 2 && total <= LIMITS.installments) || !(paid >= 0 && paid <= total)) return undefined
    if (paid === total) return t('reminders.installmentsAllPaid')
    const params = { current: paid + 1, total, left: total - paid }
    return form.amount > 0 ? t('reminders.installmentsHint', { ...params, amount: shown(form.amount * (total - paid)) }) : t('reminders.installmentsHintNoAmount', params)
  })()

  const kindOptions = [
    { value: 'expense' as const, label: t('reminders.kinds.expense'), tone: 'text-expense' },
    { value: 'income' as const, label: t('reminders.kinds.income'), tone: 'text-income' },
  ]
  const repeatOptions = REMINDER_REPEATS.map((r) => ({ value: r, label: t(`reminders.repeats.${r}` as TKey) }))

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        size="sm"
        title={editing ? t('reminders.editTitle') : t('reminders.newTitle')}
        closeLabel={t('common.close')}
        onSubmit={submit}
        initialFocus={editing ? undefined : titleField}
        footer={
          <>
            {editing && reminder && (
              <Button variant="ghost" className="text-expense" onClick={() => setConfirmDelete(true)}>
                <LuTrash2 className="size-4" aria-hidden />
                {t('common.delete')}
              </Button>
            )}
            <span className="flex-1" />
            <Button onClick={requestClose} className="max-sm:hidden">
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary">
              {editing ? t('common.saveChanges') : t('common.save')}
            </Button>
          </>
        }
      >
        <div id="reminder-form" className="space-y-5" onKeyDownCapture={onKeyDownCapture}>
          <Segmented label={t('reminders.kindLabel')} value={form.kind} options={kindOptions} onChange={(v) => set('kind', v)} />

          <Group>
            <Row label={t('reminders.titleLabel')} htmlFor="reminder-title" error={errors.title}>
              <TextField
                id="reminder-title"
                value={form.title}
                maxLength={LIMITS.reminderTitle}
                placeholder={income ? t('reminders.titlePlaceholderIncome') : t('reminders.titlePlaceholderExpense')}
                {...describedBy('reminder-title', { error: errors.title })}
                onChange={(e) => set('title', e.target.value)}
              />
            </Row>
            <Row label={income ? t('reminders.receiveFrom') : t('reminders.payTo')} htmlFor="reminder-counterparty">
              <Autocomplete
                id="reminder-counterparty"
                value={form.counterparty}
                maxLength={LIMITS.counterparty}
                placeholder={t('reminders.optional')}
                suggestions={suggestions}
                onChange={(v) => set('counterparty', v)}
              />
            </Row>
          </Group>

          <Group footer={amountError || form.amount > 0 ? undefined : t('reminders.amountHint')}>
            <Row label={form.repeat === 'installments' ? t('reminders.installmentAmount') : t('reminders.amount')} htmlFor="reminder-amount" error={amountError}>
              <MoneyField id="reminder-amount" value={form.amount} onChange={(v) => set('amount', v)} format={(v) => i18n.money(v)} invalid={Boolean(amountError)} />
            </Row>
          </Group>

          <div className="space-y-2">
            <Segmented size="sm" label={t('reminders.repeat')} value={form.repeat} options={repeatOptions} onChange={(v) => set('repeat', v)} />
            <Group footer={installmentsHint ?? scheduleHint}>
              {form.repeat === 'installments' && (
                <>
                  <Row label={t('reminders.installments')} htmlFor="reminder-installments" error={errors.installments}>
                    <TextField
                      id="reminder-installments"
                      inputMode="numeric"
                      value={form.installments}
                      placeholder="12"
                      className="tabular"
                      {...describedBy('reminder-installments', { error: errors.installments })}
                      onChange={(e) => set('installments', digits(e.target.value))}
                    />
                  </Row>
                  <Row label={t('reminders.paidInstallments')} htmlFor="reminder-paid" error={errors.paid}>
                    <TextField
                      id="reminder-paid"
                      inputMode="numeric"
                      value={form.paid}
                      placeholder="0"
                      className="tabular"
                      {...describedBy('reminder-paid', { error: errors.paid })}
                      onChange={(e) => set('paid', digits(e.target.value))}
                      onBlur={() => form.paid === '' && set('paid', '0')}
                    />
                  </Row>
                </>
              )}
              <Row label={form.repeat === 'once' ? t('reminders.dueDate') : t('reminders.nextDueDate')} htmlFor="reminder-due" error={errors.dueDate}>
                <div className="flex items-center gap-1">
                  {form.repeat === 'once' && form.dueDate && (
                    <button
                      type="button"
                      onClick={() => set('dueDate', '')}
                      className="h-7 rounded-full px-2.5 text-[13px] font-medium text-label-2 transition-colors hover:bg-fill-2 hover:text-label"
                    >
                      {t('reminders.clearDate')}
                    </button>
                  )}
                  <DateField
                    id="reminder-due"
                    label={form.repeat === 'once' ? t('reminders.dueDate') : t('reminders.nextDueDate')}
                    value={form.dueDate}
                    onChange={(v) => set('dueDate', v)}
                    invalid={Boolean(errors.dueDate)}
                    aria-describedby={describedBy('reminder-due', { error: errors.dueDate })['aria-describedby']}
                  />
                </div>
              </Row>
            </Group>
          </div>

          <Group>
            <Row label={t('common.note')} htmlFor="reminder-note" stacked>
              <textarea
                id="reminder-note"
                value={form.note}
                maxLength={LIMITS.note}
                rows={2}
                placeholder={t('common.notePlaceholder')}
                onChange={(e) => set('note', e.target.value)}
                className={cn('w-full resize-none bg-transparent text-[15px] text-label outline-none placeholder:text-label-3 focus-visible:outline-none')}
              />
            </Row>
          </Group>
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title={t('reminders.deleteTitle')}
        body={t('reminders.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          closeReminder()
        }}
        title={editing ? t('form.discardEditTitle') : t('reminders.discardNewTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}
