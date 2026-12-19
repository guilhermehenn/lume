// Folha de compra no cartão, à vista ou parcelada: cartão, valor (total ou da parcela), parcelas,
// quem recebeu, categoria, data da compra e a fatura da primeira parcela, com a prévia do que vai
// ser lançado e do limite. Parcelas que já venceram antes do Lume podem ficar como pagas. Fatura que
// fechou antes da compra não é oferecida; a compra gravada assim antes ganha um aviso com a certa.

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { LuTrash2 } from 'react-icons/lu'
import { closePurchase, openCard, usePurchaseSheet, type PurchaseRequest } from '../../app/cardSheets'
import { navigate } from '../../app/router'
import { cn } from '../../lib/cn'
import { addMonths, isEntryDate, todayISO, type MonthKey } from '../../lib/dates'
import { cardSummary, closedBeforePurchase, installmentAmounts, invoiceClosingDate, invoiceDueDate, invoiceForPurchase, invoiceToFix, purchaseInstallments, purchaseProgress } from '../../data/cards'
import { DataError, LIMITS } from '../../data/model'
import { counterpartyMemory } from '../../data/selectors'
import { actions, useData } from '../../data/store'
import type { CardPurchase, DataState } from '../../data/types'
import { useI18n } from '../../i18n'
import { MASK, useHidden } from '../../ui/display'
import { AmountInput, Autocomplete, Select, type SelectOption } from '../../ui/inputs'
import { Button, describedBy, Group, Row, Segmented, TextField } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { EntryDateRow } from '../entry/EntryDateRow'
import { categoryOptions } from '../entry/options'
import { CardIcon, dayMonth, monthShort, purchaseActions } from './describe'

type Mode = 'total' | 'installment'

interface Form {
  cardId: string
  mode: Mode
  /** O valor digitado: o total ou o de cada parcela, conforme `mode`. */
  amount: number
  installments: number
  counterparty: string
  categoryId?: string
  date: string
  /** Fatura da parcela 1 escolhida à mão (vazia: a que a data indica). */
  invoice: string
  /** Parcelas já pagas antes do Lume. Enquanto não é digitada à mão, acompanha as que já venceram. */
  paidBefore: string
  paidTouched: boolean
  note: string
  /** O total digitado antes de passar para "A parcela": volta igual se o valor da parcela não mudou. */
  exact?: number
}

type Field = 'cardId' | 'amount' | 'counterparty' | 'categoryId' | 'date' | 'invoice' | 'paidBefore'

function initialForm(data: DataState, request: PurchaseRequest, purchase?: CardPurchase): Form {
  const preset = request.preset
  return {
    cardId: purchase?.cardId ?? request.cardId ?? data.cards[0]?.id ?? '',
    mode: 'total',
    amount: purchase?.amount ?? preset?.amount ?? 0,
    installments: purchase?.installments ?? 1,
    counterparty: purchase?.counterparty ?? preset?.counterparty ?? '',
    categoryId: purchase?.categoryId ?? preset?.categoryId,
    date: purchase?.purchaseDate ?? preset?.date ?? todayISO(),
    invoice: purchase?.invoice ?? '',
    paidBefore: purchase ? String(purchase.firstInstallment - 1) : '',
    paidTouched: Boolean(purchase),
    note: purchase?.note ?? preset?.note ?? '',
  }
}

const INSTALLMENTS = Array.from({ length: LIMITS.cardInstallments }, (_, i) => i + 1)

export function PurchaseSheet() {
  const sheet = usePurchaseSheet()
  if (!sheet.request) return null
  return <PurchaseForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

function PurchaseForm({ request, open }: { request: PurchaseRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const today = todayISO()
  const purchase = request.id ? data.purchases.find((p) => p.id === request.id) : undefined
  const editing = Boolean(request.id)
  const [initial] = useState(() => initialForm(data, request, purchase))
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** Categoria escolhida à mão: o nome conhecido não a troca mais. */
  const manualCategory = useRef(editing || Boolean(request.preset?.categoryId))
  /** Já fechando: novos envios não valem. */
  const closing = useRef(false)
  const amountField = useMemo(() => ({ get current() { return document.getElementById('purchase-amount') } }), [])

  const card = data.cards.find((c) => c.id === form.cardId)
  const categories = useMemo(() => categoryOptions(data, 'expense', i18n), [data, i18n])
  const memory = useMemo(() => counterpartyMemory(data, 'expense'), [data])
  const cards: SelectOption<string>[] = useMemo(
    () => data.cards.map((c) => ({ value: c.id, label: c.name, icon: <CardIcon card={c} size={28} /> })),
    [data.cards],
  )
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const missing = editing && !purchase

  // Excluída em outra aba enquanto a folha estava aberta: avisa e fecha.
  useEffect(() => {
    if (!missing || !open || closing.current) return
    closing.current = true
    toast.error(t('errors.notFound'))
    closePurchase()
  }, [missing, open, t])

  // ---------------------------------------------------------------- contas da prévia

  const n = form.installments
  const total = form.mode === 'total' ? form.amount : form.amount * n
  const amounts = total >= n ? installmentAmounts(total, n) : []
  const autoInvoice = card && isEntryDate(form.date) ? invoiceForPurchase(card, form.date) : undefined
  const invoice = (form.invoice || autoInvoice) as MonthKey | undefined
  const dueOf = (k: number) => (card && invoice ? invoiceDueDate(card, addMonths(invoice, k - 1)) : '')
  /** Parcelas que já venceram (pela data da compra e pela fatura). */
  const pastDue = card && invoice ? INSTALLMENTS.slice(0, n).filter((k) => dueOf(k) < today).length : 0
  // Pelo menos uma parcela vira lançamento: o padrão (as já vencidas) para na penúltima. À vista não
  // tem o que pagar antes: o campo some e vale 0. Sem isso, a compra à vista de antes do vencimento
  // (ou com todas as parcelas vencidas) já abria com um número que o Salvar recusava.
  const paidBefore = n === 1 ? 0 : form.paidTouched ? Number(form.paidBefore || 0) : Math.min(pastDue, n - 1)
  const showPaidBefore = n > 1 && (pastDue > 0 || paidBefore > 0)

  const invoiceOptions: SelectOption<string>[] = useMemo(() => {
    if (!card || !autoInvoice) return []
    // As seguintes sempre; a anterior só quando a compra é no dia do fechamento dela (há banco que
    // põe a compra desse dia na fatura que fecha). A gravada antes, mesmo fechada, continua na lista.
    const months = new Set([autoInvoice, addMonths(autoInvoice, 1), addMonths(autoInvoice, 2)])
    const previous = addMonths(autoInvoice, -1)
    if (!closedBeforePurchase(card, previous, form.date)) months.add(previous)
    if (form.invoice) months.add(form.invoice)
    return [...months].sort().map((m) => ({
      value: m,
      label: t('cards.invoiceOption', { month: i18n.month(m), date: dayMonth(invoiceDueDate(card, m), i18n.locale) }),
      hint: closedBeforePurchase(card, m, form.date) ? t('cards.invoiceClosedHint') : undefined,
    }))
  }, [card, autoInvoice, form.invoice, form.date, i18n, t])

  /** A fatura escolhida fechou antes da compra (só acontece com a compra gravada assim antes). */
  const closedInvoice = Boolean(card && invoice && isEntryDate(form.date) && closedBeforePurchase(card, invoice, form.date))
  /** Do jeito que estava gravada: salvar continua valendo (o aviso oferece a fatura certa). */
  const keptInvoice = Boolean(purchase && card && purchase.cardId === card.id && purchase.purchaseDate === form.date && purchase.invoice === invoice)
  const closedInvoiceError = () =>
    card && invoice && autoInvoice ? t('cards.errors.closedInvoice', { closing: dayMonth(invoiceClosingDate(card, invoice), i18n.locale), month: i18n.monthInline(autoInvoice) }) : t('form.errors.generic')

  /** O limite já usado pelas outras compras do cartão (sem as parcelas desta, se é uma edição). */
  const usedByOthers = useMemo(
    () => (card?.creditLimit ? cardSummary(data, card, today).used - (purchase && purchase.cardId === card.id ? purchaseProgress(data, purchase, today).remaining : 0) : 0),
    [data, card, purchase, today],
  )
  /** O que sobra do limite depois desta compra (as parcelas dela que ainda não venceram). */
  const limitAfter =
    card?.creditLimit && invoice && amounts.length
      ? card.creditLimit - usedByOthers - INSTALLMENTS.slice(0, n).reduce((sum, k) => (k > paidBefore && dueOf(k) >= today ? sum + amounts[k - 1] : sum), 0)
      : undefined

  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const preview = (() => {
    if (!card || !invoice || !amounts.length) return undefined
    if (n === 1) return t('cards.previewSingle', { month: i18n.monthInline(invoice), date: dayMonth(dueOf(1), i18n.locale) })
    const parts = [t('cards.previewInstallments', { count: n, amount: money(amounts[n - 1]), first: monthShort(invoice, i18n), last: monthShort(addMonths(invoice, n - 1), i18n) })]
    if (amounts[0] !== amounts[n - 1]) parts.push(t('cards.previewFirst', { amount: money(amounts[0]) }))
    if (paidBefore > 0 && paidBefore < n) parts.push(t('cards.previewPaidBefore', { count: paidBefore }))
    return parts.join(' ')
  })()

  // ---------------------------------------------------------------- edição

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    // Outra data ou outro cartão: a fatura volta a ser a que a data indica. Tocar de novo no que já
    // está escolhido (o "Ontem" já marcado) não muda a fatura.
    const resets = key === 'date' || key === 'cardId'
    setForm((f) => ({ ...f, [key]: value, ...(resets && f[key] !== value ? { invoice: '' } : {}) }))
    if (key in errors || (resets && errors.invoice)) setErrors((e) => ({ ...e, [key]: undefined, ...(resets ? { invoice: undefined } : {}) }))
  }

  const onCounterparty = (value: string) => {
    const recall = memory.recall(value)
    setForm((f) => ({ ...f, counterparty: value, categoryId: recall && !manualCategory.current ? recall.categoryId : f.categoryId }))
    setErrors((e) => ({ ...e, counterparty: undefined, ...(recall && !manualCategory.current ? { categoryId: undefined } : {}) }))
  }

  /**
   * Trocar o modo mantém o total: "R$ 1.000 em 10x" vira "R$ 100 por parcela". Ir e voltar sem
   * mexer no valor devolve o total digitado, com os centavos que a divisão deixa na primeira.
   */
  const changeMode = (mode: Mode) => {
    if (mode === form.mode) return
    setForm((f) => {
      if (mode === 'installment') return { ...f, mode, amount: Math.floor(f.amount / f.installments), exact: f.amount }
      const same = f.exact !== undefined && Math.floor(f.exact / f.installments) === f.amount
      return { ...f, mode, amount: same ? f.exact! : f.amount * f.installments, exact: undefined }
    })
  }

  /** À vista não tem "valor da parcela": o que está digitado passa a ser o total. */
  const changeInstallments = (k: number) =>
    setForm((f) => ({ ...f, installments: k, ...(k === 1 && f.mode === 'installment' ? { mode: 'total' as const, exact: undefined } : {}) }))

  const requestClose = () => (dirty ? setConfirmDiscard(true) : closePurchase())

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (closing.current) return
    const found: Partial<Record<Field, string>> = {}
    if (!card) found.cardId = t('cards.errors.cardId')
    if (total <= 0) found.amount = t('form.errors.amount')
    else if (total < n) found.amount = t('cards.errors.tooSmall')
    // No modo "A parcela", a parcela vezes o número de parcelas pode passar do teto do valor.
    else if (total > LIMITS.maxAmount) found.amount = t('form.errors.amountTooHigh', { max: i18n.money(LIMITS.maxAmount) })
    if (!form.counterparty.trim()) found.counterparty = t('form.errors.counterparty')
    if (!form.categoryId) found.categoryId = t('form.errors.categoryId')
    if (!isEntryDate(form.date)) found.date = t('form.errors.date')
    else if (closedInvoice && !keptInvoice) found.invoice = closedInvoiceError()
    if (!(paidBefore >= 0 && paidBefore < n)) found.paidBefore = t('cards.errors.paidBefore')
    if (Object.keys(found).length) {
      setErrors(found)
      requestAnimationFrame(() => {
        // Na linha com erro, o campo de texto vem antes dos botões (na data, "Hoje" e "Ontem" vêm antes do campo).
        const row = document.querySelector('#purchase-form [data-invalid]')
        ;(row?.querySelector<HTMLElement>('input, textarea') ?? row?.querySelector<HTMLElement>('button'))?.focus()
      })
      return
    }
    try {
      const saved = actions.savePurchase({
        id: purchase?.id,
        cardId: card!.id,
        counterparty: form.counterparty,
        categoryId: form.categoryId!,
        amount: total,
        installments: n,
        firstInstallment: paidBefore + 1,
        purchaseDate: form.date,
        invoice,
        note: form.note,
      })
      closing.current = true
      purchaseActions.saved(saved.purchase, saved.before, editing, i18n)
      closePurchase()
    } catch (err) {
      // No teto de compras ou, com as parcelas desta, no de lançamentos: nada foi gravado.
      if (err instanceof DataError && err.code === 'limit') {
        toast.error(err.field === 'transactions' ? t('transactions.limit', { max: LIMITS.transactions }) : t('cards.purchaseLimit', { max: LIMITS.purchases }))
      } else if (err instanceof DataError && err.code === 'not-found') {
        toast.error(t('errors.notFound'))
        closePurchase()
      } else if (err instanceof DataError && err.code === 'closed') {
        setErrors({ invoice: closedInvoiceError() })
        requestAnimationFrame(() => document.getElementById('purchase-invoice')?.focus())
      } else if (err instanceof DataError && err.field === 'invoice') toast.error(t('cards.errors.invoice'))
      else toast.error(t('form.errors.generic'))
    }
  }

  const remove = () => {
    setConfirmDelete(false)
    closing.current = true
    if (purchase) purchaseActions.remove(purchase, i18n)
    closePurchase()
  }

  const goCreateCard = () => {
    closing.current = true
    closePurchase()
    navigate('/cards')
    openCard()
  }

  const blocked = data.cards.length === 0 ? 'card' : categories.length === 0 ? 'category' : null

  // A compra gravada numa fatura que fechou antes dela (pelos dias atuais do cartão): diz por que
  // ela aparece no vencimento dessa fatura e oferece a certa. Nada muda sem a pessoa escolher. Com
  // uma parcela já vencida, a fatura é história: sem aviso nem oferta (trocar cobraria de novo o pago).
  const settled = Boolean(keptInvoice && purchase && card && !invoiceToFix(data, purchase, card, today))
  const shownOn = closedInvoice && purchase ? (purchaseInstallments(data, purchase.id)[0]?.date ?? dueOf(Math.min(paidBefore + 1, n))) : ''
  const invoiceHint =
    closedInvoice && !settled && card && invoice && autoInvoice ? (
      <span className="text-warn" data-testid="purchase-invoice-closed">
        {/* "Aparece em Lançamentos em …" só para a compra gravada nessa fatura (numa folha nova, ou
            com a compra já mudada em outra janela, ela não aparece nesse dia). */}
        {keptInvoice
          ? t('cards.closedInvoiceWarning', {
              closing: dayMonth(invoiceClosingDate(card, invoice), i18n.locale),
              due: dayMonth(shownOn || dueOf(1), i18n.locale),
              right: i18n.monthInline(autoInvoice),
            })
          : t('cards.closedInvoiceNotSaved', { closing: dayMonth(invoiceClosingDate(card, invoice), i18n.locale), right: i18n.monthInline(autoInvoice) })}{' '}
        <button type="button" onClick={() => set('invoice', autoInvoice)} className="font-medium text-accent underline-offset-2 hover:underline">
          {t('cards.useInvoice', { month: i18n.monthInline(autoInvoice) })}
        </button>
      </span>
    ) : (
      t('cards.firstInvoiceHint')
    )

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        title={editing ? t('cards.editPurchaseTitle') : t('cards.newPurchaseTitle')}
        closeLabel={t('common.close')}
        onSubmit={submit}
        initialFocus={blocked ? undefined : amountField}
        footer={
          blocked ? (
            <>
              <span className="flex-1" />
              <Button onClick={() => closePurchase()}>{t('common.close')}</Button>
            </>
          ) : (
            <>
              {editing && purchase && (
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
            <p className="text-[16px] font-semibold text-label">{blocked === 'card' ? t('cards.needCardTitle') : t('form.needCategoryExpense')}</p>
            <p className="mx-auto mt-1 max-w-sm text-[14px] text-label-2">{blocked === 'card' ? t('cards.needCardBody') : t('form.needCategoryBody')}</p>
            <Button
              variant="primary"
              className="mt-5"
              onClick={() => {
                if (blocked === 'card') goCreateCard()
                else {
                  closePurchase()
                  navigate('/categories')
                }
              }}
            >
              {blocked === 'card' ? t('cards.addCard') : t('form.addCategory')}
            </Button>
          </div>
        ) : (
          <div id="purchase-form" className="space-y-5">
            {request.installment && purchase && (
              <p className="rounded-xl bg-fill-2 px-4 py-3 text-[14px] text-label-2" data-testid="purchase-opened-installment">
                {t('cards.openedInstallment', { current: request.installment, total: purchase.installments })}
              </p>
            )}

            <div className={cn('rounded-2xl px-2 pt-3 pb-2', errors.amount && 'fx-shake')} data-invalid={errors.amount ? '' : undefined}>
              <label htmlFor="purchase-amount" className="mb-1 block text-center text-[13px] font-medium text-label-2">
                {form.mode === 'total' ? t('cards.totalAmount') : t('cards.installmentAmount')}
              </label>
              <AmountInput
                id="purchase-amount"
                label={form.mode === 'total' ? t('cards.totalAmount') : t('cards.installmentAmount')}
                value={form.amount}
                onChange={(v) => set('amount', v)}
                format={(v) => i18n.money(v)}
                autoFocus
                invalid={Boolean(errors.amount)}
              />
              {errors.amount && (
                <p className="mt-1 text-center text-[13px] font-medium text-expense" role="alert">
                  {errors.amount}
                </p>
              )}
              {n > 1 && (
                <Segmented
                  size="sm"
                  className="mx-auto mt-3 max-w-xs"
                  label={t('cards.amountMode')}
                  value={form.mode}
                  options={[
                    { value: 'total', label: t('cards.modeTotal') },
                    { value: 'installment', label: t('cards.modeInstallment') },
                  ]}
                  onChange={changeMode}
                />
              )}
            </div>

            <Group>
              <Row label={t('cards.card')} htmlFor="purchase-card" error={errors.cardId}>
                <Select id="purchase-card" label={t('cards.card')} value={form.cardId || undefined} options={cards} placeholder={t('form.morePlaceholder')} invalid={Boolean(errors.cardId)} onChange={(v) => set('cardId', v)} />
              </Row>
              <Row label={t('cards.installments')} htmlFor="purchase-installments">
                <Select
                  id="purchase-installments"
                  label={t('cards.installments')}
                  value={String(n)}
                  options={INSTALLMENTS.map((k) => ({ value: String(k), label: k === 1 ? t('cards.single') : t('cards.times', { count: k }) }))}
                  placeholder={t('form.morePlaceholder')}
                  onChange={(v) => changeInstallments(Number(v))}
                />
              </Row>
            </Group>

            <Group>
              <Row label={t('form.paidTo')} htmlFor="purchase-counterparty" error={errors.counterparty}>
                <Autocomplete
                  id="purchase-counterparty"
                  value={form.counterparty}
                  maxLength={LIMITS.counterparty}
                  invalid={Boolean(errors.counterparty)}
                  placeholder={t('form.paidToPlaceholder')}
                  suggestions={memory.suggestions}
                  onChange={onCounterparty}
                />
              </Row>
              <Row label={t('form.category')} htmlFor="purchase-category" error={errors.categoryId}>
                <Select
                  id="purchase-category"
                  label={t('form.category')}
                  value={form.categoryId}
                  options={categories}
                  placeholder={t('form.morePlaceholder')}
                  invalid={Boolean(errors.categoryId)}
                  onChange={(v) => {
                    manualCategory.current = true
                    set('categoryId', v)
                  }}
                />
              </Row>
              <EntryDateRow id="purchase-date" label={t('cards.purchaseDate')} value={form.date} onChange={(v) => set('date', v)} error={errors.date} />
            </Group>

            <Group footer={errors.paidBefore ? undefined : preview}>
              <Row label={t('cards.firstInvoice')} htmlFor="purchase-invoice" error={errors.invoice} hint={invoiceHint}>
                <Select
                  id="purchase-invoice"
                  label={t('cards.firstInvoice')}
                  value={invoice}
                  options={invoiceOptions}
                  placeholder={t('form.morePlaceholder')}
                  invalid={Boolean(errors.invoice)}
                  aria-describedby={describedBy('purchase-invoice', { error: errors.invoice, hint: true })['aria-describedby']}
                  onChange={(v) => set('invoice', v)}
                />
              </Row>
              {showPaidBefore && (
                <Row label={t('cards.paidBefore')} htmlFor="purchase-paid" error={errors.paidBefore} hint={t('cards.paidBeforeHint', { count: pastDue })}>
                  <TextField
                    id="purchase-paid"
                    inputMode="numeric"
                    value={form.paidTouched ? form.paidBefore : String(paidBefore)}
                    className="tabular"
                    {...describedBy('purchase-paid', { error: errors.paidBefore, hint: true })}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, paidTouched: true, paidBefore: e.target.value.replace(/\D/g, '').slice(0, 2) }))
                      setErrors((er) => ({ ...er, paidBefore: undefined }))
                    }}
                  />
                </Row>
              )}
            </Group>

            {limitAfter !== undefined && (
              <p className={cn('px-4 text-[13px]', limitAfter < 0 ? 'font-medium text-expense' : 'text-label-2')} data-testid="purchase-limit">
                {limitAfter < 0 ? t('cards.overLimit', { amount: money(-limitAfter) }) : t('cards.limitAfter', { amount: money(limitAfter) })}
              </p>
            )}

            <Group>
              <Row label={t('common.note')} htmlFor="purchase-note" stacked>
                <textarea
                  id="purchase-note"
                  value={form.note}
                  maxLength={LIMITS.note}
                  rows={2}
                  placeholder={t('cards.notePlaceholder')}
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
        title={t('cards.deletePurchaseTitle')}
        body={t('cards.deletePurchaseBody', { count: purchase ? purchase.installments - purchase.firstInstallment + 1 : 0 })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          closePurchase()
        }}
        title={editing ? t('form.discardEditTitle') : t('cards.discardPurchaseTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}
