// Folha de transferência: saque (banco → carteira), depósito (carteira → banco) ou entre contas.
// Não é despesa nem receita: tira de uma conta e põe na outra. Mostra quanto a carteira fica
// depois e avisa se o dinheiro em espécie ficaria negativo.

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { LuArrowUpDown, LuTrash2 } from 'react-icons/lu'
import { navigate } from '../../app/router'
import { closeTransfer, useTransferSheet, type TransferRequest } from '../../app/transferSheets'
import { cn } from '../../lib/cn'
import { isEntryDate, todayISO } from '../../lib/dates'
import { DataError, LIMITS, primaryBank } from '../../data/model'
import { bankBalances } from '../../data/selectors'
import { actions, useData } from '../../data/store'
import { cashBank, isCash, transferType, type TransferType } from '../../data/transfers'
import type { Bank, DataState, ID, Transfer } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { MASK, useHidden } from '../../ui/display'
import { AmountInput, Select } from '../../ui/inputs'
import { Button, Group, Row, Segmented } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { EntryDateRow } from '../entry/EntryDateRow'
import { bankOptions } from '../entry/options'

interface Form {
  fromBankId: ID
  toBankId: ID
  amount: number
  date: string
  note: string
}

type Field = 'amount' | 'fromBankId' | 'toBankId' | 'date'

/** Conta comum (não é dinheiro em espécie): a principal, ou a primeira, diferente de `except`. */
function accountBank(data: DataState, except?: ID): Bank | undefined {
  const primary = primaryBank(data)
  if (primary && !isCash(primary) && primary.id !== except) return primary
  return data.banks.find((b) => !isCash(b) && b.id !== except)
}

/** Sem nada escolhido: saque da conta principal para a carteira (o caso mais comum), se houver carteira. */
function initialForm(data: DataState, request: TransferRequest, transfer?: Transfer): Form {
  if (transfer) return { fromBankId: transfer.fromBankId, toBankId: transfer.toBankId, amount: transfer.amount, date: transfer.date, note: transfer.note ?? '' }
  let from = request.fromBankId
  let to = request.toBankId
  if (!from && !to) {
    from = accountBank(data)?.id ?? data.banks[0]?.id
    to = cashBank(data)?.id
  } else if (!from) from = accountBank(data, to)?.id ?? data.banks.find((b) => b.id !== to)?.id
  else if (!to) to = (isCash(data.banks.find((b) => b.id === from)) ? accountBank(data, from) : cashBank(data))?.id
  if (to === from) to = data.banks.find((b) => b.id !== from)?.id
  return { fromBankId: from ?? '', toBankId: to ?? '', amount: 0, date: todayISO(), note: '' }
}

export function TransferSheet() {
  const sheet = useTransferSheet()
  if (!sheet.request) return null
  return <TransferForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

/** "Saque lançado" / "Depósito lançado" / "Transferência lançada", com Desfazer. */
export const transferActions = {
  remove(transfer: Transfer, i18n: I18n, banks: Map<ID, Bank>) {
    const { t } = i18n
    try {
      const removed = actions.deleteTransfer(transfer.id)
      const route = t('transfers.route', { from: banks.get(transfer.fromBankId)?.name ?? '—', to: banks.get(transfer.toBankId)?.name ?? '—' })
      toast(t('transfers.deleted', { route }), { action: { label: t('common.undo'), onClick: () => undo(() => actions.restoreTransfer(removed), t) } })
    } catch {
      toast.error(t('errors.notFound'))
    }
  },
}

function undo(fn: () => void, t: I18n['t']) {
  try {
    fn()
    toast(t('transfers.undone'))
  } catch {
    toast.error(t('transfers.undoFailed'))
  }
}

function TransferForm({ request, open }: { request: TransferRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const transfer = request.id ? data.transfers.find((r) => r.id === request.id) : undefined
  const editing = Boolean(request.id)
  const [initial] = useState(() => initialForm(data, request, transfer))
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const closing = useRef(false)
  const amountField = useMemo(() => ({ get current() { return document.getElementById('transfer-amount') } }), [])

  const banks = useMemo(() => new Map(data.banks.map((b) => [b.id, b])), [data.banks])
  const options = useMemo(() => bankOptions(data), [data])
  const from = banks.get(form.fromBankId)
  const to = banks.get(form.toBankId)
  const type: TransferType = transferType(form, banks)
  const hasCash = data.banks.some(isCash)
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const missing = editing && !transfer
  const blocked = data.banks.length < 2

  // Excluída em outra aba enquanto a folha estava aberta: avisa e fecha.
  useEffect(() => {
    if (!missing || !open || closing.current) return
    closing.current = true
    toast.error(t('errors.notFound'))
    closeTransfer()
  }, [missing, open, t])

  /** O dinheiro em espécie depois desta transferência, na data dela (sem ela mesma, se é edição). */
  const cashAfter = useMemo(() => {
    const side = isCash(from) ? from : isCash(to) ? to : undefined
    if (!side || !isEntryDate(form.date)) return undefined
    const others = { ...data, transfers: data.transfers.filter((r) => r.id !== request.id) }
    const before = bankBalances(others, form.date).get(side.id) ?? 0
    return { bank: side, value: before + (side.id === form.fromBankId ? -form.amount : form.amount) }
  }, [data, from, to, form, request.id])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => (key in e ? { ...e, [key]: undefined, ...(key === 'fromBankId' ? { toBankId: undefined } : {}) } : e))
  }

  const swap = () => {
    setForm((f) => ({ ...f, fromBankId: f.toBankId, toBankId: f.fromBankId }))
    setErrors((e) => ({ ...e, fromBankId: undefined, toBankId: undefined }))
  }

  /** Saque, depósito ou entre contas: acerta as duas contas para o tipo escolhido. */
  const changeType = (next: TransferType) => {
    setForm((f) => {
      const current = { from: banks.get(f.fromBankId), to: banks.get(f.toBankId) }
      if (next === 'withdrawal') {
        const toId = cashBank(data, isCash(current.to) ? f.toBankId : undefined)?.id ?? f.toBankId
        const fromId = current.from && !isCash(current.from) ? f.fromBankId : (accountBank(data, toId)?.id ?? f.fromBankId)
        return { ...f, fromBankId: fromId, toBankId: toId }
      }
      if (next === 'deposit') {
        const fromId = cashBank(data, isCash(current.from) ? f.fromBankId : undefined)?.id ?? f.fromBankId
        const toId = current.to && !isCash(current.to) ? f.toBankId : (accountBank(data, fromId)?.id ?? f.toBankId)
        return { ...f, fromBankId: fromId, toBankId: toId }
      }
      const fromId = current.from && !isCash(current.from) ? f.fromBankId : (accountBank(data)?.id ?? f.fromBankId)
      const toId = current.to && !isCash(current.to) && f.toBankId !== fromId ? f.toBankId : (accountBank(data, fromId)?.id ?? data.banks.find((b) => b.id !== fromId)?.id ?? f.toBankId)
      return { ...f, fromBankId: fromId, toBankId: toId }
    })
    setErrors((e) => ({ ...e, fromBankId: undefined, toBankId: undefined }))
  }

  const requestClose = () => (dirty ? setConfirmDiscard(true) : closeTransfer())

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (closing.current || blocked) return
    const found: Partial<Record<Field, string>> = {}
    if (form.amount <= 0 || form.amount > LIMITS.maxAmount) found.amount = t('form.errors.amount')
    if (!from) found.fromBankId = t('transfers.errors.fromBankId')
    if (!to) found.toBankId = t('transfers.errors.toBankId')
    else if (form.toBankId === form.fromBankId) found.toBankId = t('transfers.errors.same')
    if (!isEntryDate(form.date)) found.date = t('form.errors.date')
    if (Object.keys(found).length) {
      setErrors(found)
      requestAnimationFrame(() => {
        // Na linha com erro, o campo de texto vem antes dos botões (na data, "Hoje" e "Ontem" vêm antes do campo).
        const row = document.querySelector('#transfer-form [data-invalid]')
        ;(row?.querySelector<HTMLElement>('input, textarea') ?? row?.querySelector<HTMLElement>('button'))?.focus()
      })
      return
    }
    try {
      const { transfer: saved, before } = actions.saveTransfer({ id: transfer?.id, fromBankId: form.fromBankId, toBankId: form.toBankId, amount: form.amount, date: form.date, note: form.note })
      closing.current = true
      const message = editing ? t('transfers.updated') : t(`transfers.saved.${transferType(saved, banks)}`)
      const revert = before ? () => actions.restoreTransfer(before) : () => actions.deleteTransfer(saved.id)
      toast(message, { action: { label: t('common.undo'), onClick: () => undo(revert, t) } })
      closeTransfer()
    } catch (err) {
      if (err instanceof DataError && err.code === 'limit') toast.error(t('transfers.limit', { max: LIMITS.transfers }))
      else if (err instanceof DataError && err.code === 'not-found') {
        toast.error(t('errors.notFound'))
        closeTransfer()
      } else toast.error(t('form.errors.generic'))
    }
  }

  const remove = () => {
    setConfirmDelete(false)
    closing.current = true
    if (transfer) transferActions.remove(transfer, i18n, banks)
    closeTransfer()
  }

  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        title={editing ? t('transfers.editTitle') : t('transfers.newTitle')}
        closeLabel={t('common.close')}
        onSubmit={submit}
        initialFocus={blocked ? undefined : amountField}
        footer={
          blocked ? (
            <>
              <span className="flex-1" />
              <Button onClick={() => closeTransfer()}>{t('common.close')}</Button>
            </>
          ) : (
            <>
              {editing && transfer && (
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
          )
        }
      >
        {blocked ? (
          <div className="rounded-2xl bg-fill-2 px-6 py-8 text-center">
            <p className="text-[16px] font-semibold text-label">{t('transfers.needBanksTitle')}</p>
            <p className="mx-auto mt-1 max-w-sm text-[14px] text-label-2">{t('transfers.needBanksBody')}</p>
            <Button
              variant="primary"
              className="mt-5"
              onClick={() => {
                closing.current = true
                closeTransfer()
                navigate('/banks')
              }}
            >
              {t('form.addBank')}
            </Button>
          </div>
        ) : (
          <div id="transfer-form" className="space-y-5">
            {hasCash && (
              <Segmented
                label={t('common.type')}
                value={type}
                options={[
                  { value: 'withdrawal', label: t('transfers.types.withdrawal') },
                  { value: 'deposit', label: t('transfers.types.deposit') },
                  { value: 'transfer', label: t('transfers.between') },
                ]}
                onChange={changeType}
              />
            )}

            <div className={cn('rounded-2xl px-2 pt-3 pb-2', errors.amount && 'fx-shake')} data-invalid={errors.amount ? '' : undefined}>
              <label htmlFor="transfer-amount" className="mb-1 block text-center text-[13px] font-medium text-label-2">
                {t('form.amount')}
              </label>
              <AmountInput id="transfer-amount" label={t('form.amount')} value={form.amount} onChange={(v) => set('amount', v)} format={(v) => i18n.money(v)} autoFocus invalid={Boolean(errors.amount)} />
              {errors.amount && (
                <p className="mt-1 text-center text-[13px] font-medium text-expense" role="alert">
                  {errors.amount}
                </p>
              )}
            </div>

            <Group footer={t('transfers.hint')}>
              <Row label={t('transfers.from')} htmlFor="transfer-from" error={errors.fromBankId}>
                <Select id="transfer-from" label={t('transfers.from')} value={form.fromBankId || undefined} options={options} placeholder={t('form.morePlaceholder')} invalid={Boolean(errors.fromBankId)} onChange={(v) => set('fromBankId', v)} />
              </Row>
              {/* Entre as duas linhas, do lado dos rótulos (o divisor do grupo não passa por ele). */}
              <div className="relative h-0" style={{ borderWidth: 0 }}>
                <button
                  type="button"
                  onClick={swap}
                  aria-label={t('transfers.swap')}
                  title={t('transfers.swap')}
                  className="absolute top-0 left-[7.25rem] z-10 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-surface text-label-2 ring-1 ring-sep/70 transition-colors hover:bg-fill hover:text-label sm:left-[10.5rem]"
                >
                  <LuArrowUpDown className="size-4" aria-hidden />
                </button>
              </div>
              <Row label={t('transfers.to')} htmlFor="transfer-to" error={errors.toBankId}>
                <Select id="transfer-to" label={t('transfers.to')} value={form.toBankId || undefined} options={options} placeholder={t('form.morePlaceholder')} invalid={Boolean(errors.toBankId)} onChange={(v) => set('toBankId', v)} />
              </Row>
              <EntryDateRow id="transfer-date" value={form.date} onChange={(v) => set('date', v)} error={errors.date} />
            </Group>

            {cashAfter && form.amount > 0 && (
              <p className={cn('px-4 text-[13px]', cashAfter.value < 0 ? 'font-medium text-expense' : 'text-label-2')} data-testid="transfer-cash-after">
                {cashAfter.value < 0
                  ? t('transfers.cashNegative', { name: cashAfter.bank.name, amount: money(cashAfter.value) })
                  : t('transfers.balanceAfter', { name: cashAfter.bank.name, amount: money(cashAfter.value) })}
              </p>
            )}

            <Group>
              <Row label={t('common.note')} htmlFor="transfer-note" stacked>
                <textarea
                  id="transfer-note"
                  value={form.note}
                  maxLength={LIMITS.note}
                  rows={2}
                  placeholder={t('transfers.notePlaceholder')}
                  onChange={(e) => set('note', e.target.value)}
                  className="w-full resize-none bg-transparent text-[15px] text-label outline-none placeholder:text-label-3 focus-visible:outline-none"
                />
              </Row>
            </Group>
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title={t('transfers.deleteTitle')}
        body={t('transfers.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          closing.current = true
          closeTransfer()
        }}
        title={editing ? t('form.discardEditTitle') : t('transfers.discardTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}
