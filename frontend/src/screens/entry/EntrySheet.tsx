// Folha de lançamento: despesa, receita ou investimento (novo ou edição).
//
// Regras que valem para os três tipos:
// - um envio por vez: Enter repetido, clique duplo ou Ctrl/⌘ + Enter durante a animação de saída
//   não criam o mesmo lançamento duas vezes;
// - fechar com algo preenchido pede confirmação;
// - todo salvamento oferece "Desfazer" (novo: exclui; edição: volta os valores de antes);
// - "Salvar e criar outro" mantém tipo, banco e data e limpa o resto.

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { LuCreditCard, LuTrash2, LuWallet } from 'react-icons/lu'
import { openPurchase } from '../../app/cardSheets'
import { closeEntry, isEntryOpen, useEntrySheet, type EntryKind, type EntryRequest } from '../../app/entrySheet'
import { navigate } from '../../app/router'
import { cn } from '../../lib/cn'
import { isEntryDate, todayISO } from '../../lib/dates'
import { DataError, LIMITS, primaryBank } from '../../data/model'
import { dueAmount } from '../../data/reminders'
import { counterpartyMemory } from '../../data/selectors'
import { cashBank, isCash } from '../../data/transfers'
import { actions, useData } from '../../data/store'
import type { DataState, Investment, Kind, Reminder, Transaction } from '../../data/types'
import { INVESTMENT_OPERATIONS } from '../../data/types'
import { useI18n, type I18n } from '../../i18n'
import { MASK, useHidden } from '../../ui/display'
import { AmountInput } from '../../ui/inputs'
import { Button, describedBy, Group, Row, Segmented } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { InvestmentFields, type Errors } from './InvestmentFields'
import { computedTotal, initialInvestment, TOTAL_FIELDS, toInvestmentInput, type InvForm } from './investmentForm'
import { bankOptions, categoryOptions } from './options'
import { ReminderContext } from '../reminders/describe'
import { TransactionFields, type TxForm } from './TransactionFields'

type Mode = 'close' | 'new'

interface FormState {
  kind: EntryKind
  amount: number
  note: string
  tx: TxForm
  inv: InvForm
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
const SAVE_KEYS = IS_MAC ? '⌘ + Enter' : 'Ctrl + Enter'
const SAVE_NEW_KEYS = IS_MAC ? '⇧⌘ + Enter' : 'Ctrl + Shift + Enter'
/** Depois de "Salvar e criar outro", ignora envios por um instante (clique duplo, Enter segurado). */
const SAVE_NEW_COOLDOWN_MS = 400

function initialForm(data: DataState, request: EntryRequest, tx?: Transaction, inv?: Investment): FormState {
  const invForm = initialInvestment(data, inv, request.preset)
  const presetAmount = request.preset?.amount ?? request.txPreset?.amount ?? 0
  const counterparty = tx?.counterparty ?? request.txPreset?.counterparty ?? ''
  // Nome que já apareceu num lançamento (o pagamento de um lembrete): traz categoria e forma de pagamento.
  const kind = tx?.kind ?? request.kind
  const recall = !tx && counterparty && kind !== 'investment' ? counterpartyMemory(data, kind).recall(counterparty) : undefined
  const paymentMethod = tx?.paymentMethod ?? (kind === 'expense' ? recall?.paymentMethod : undefined)
  // Pagamento em dinheiro lembrado pelo nome: sai da carteira, se houver.
  const wallet = !tx && paymentMethod === 'cash' ? cashBank(data) : undefined
  return {
    kind,
    amount: tx?.amount ?? inv?.amount ?? (computedTotal(invForm) || presetAmount),
    note: tx?.note ?? inv?.note ?? request.txPreset?.note ?? '',
    tx: {
      counterparty,
      categoryId: tx?.categoryId ?? recall?.categoryId,
      bankId: tx?.bankId ?? wallet?.id ?? primaryBank(data)?.id ?? data.banks[0]?.id ?? '',
      date: tx?.date ?? inv?.date ?? todayISO(),
      paymentMethod,
    },
    inv: invForm,
  }
}

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Tem algo preenchido? Só conta o que a pessoa vê no tipo escolhido: trocar de Despesa para
 * Investimento num formulário vazio não pede confirmação ao fechar. Na edição, trocar o tipo conta.
 */
function isDirty(form: FormState, base: FormState, editing: boolean): boolean {
  if (form.amount !== base.amount || form.note !== base.note || form.tx.date !== base.tx.date) return true
  if (editing && form.kind !== base.kind) return true
  return form.kind === 'investment' ? !same(form.inv, base.inv) : !same(form.tx, base.tx)
}

export function EntrySheet() {
  const sheet = useEntrySheet()
  if (!sheet.request) return null
  return <EntryForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

function EntryForm({ request, open }: { request: EntryRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()

  const editingTx = request.id && request.kind !== 'investment' ? data.transactions.find((x) => x.id === request.id) : undefined
  const editingInv = request.id && request.kind === 'investment' ? data.investments.find((x) => x.id === request.id) : undefined
  const editing = Boolean(request.id)
  /** O lembrete que este lançamento paga, como estava ao abrir (o aviso não muda enquanto a folha fecha). */
  const [paying] = useState(() => (request.reminderId ? data.reminders.find((r) => r.id === request.reminderId) : undefined))
  const current = request.reminderId ? data.reminders.find((r) => r.id === request.reminderId) : undefined
  // Excluído em outra aba enquanto a folha estava aberta: o efeito abaixo avisa e fecha.
  const missing = (editing && !editingTx && !editingInv) || Boolean(request.reminderId && !current)
  // Pago, pulado, concluído ou editado em outra aba: a parcela e o valor da folha já não valem.
  // Antes, salvar lançava "Parcela 5 de 12" e o lembrete contava a 6 (ou, se concluído, dizia
  // "Não encontrado").
  const reminderChanged = Boolean(paying && current && current.updatedAt !== paying.updatedAt)

  const [form, setForm] = useState<FormState>(() => initialForm(data, request, editingTx, editingInv))
  /** Como a folha abriu (ou ficou depois de "criar outro"): base para saber se há algo a perder. */
  const [baseline, setBaseline] = useState(form)
  const [amountTouched, setAmountTouched] = useState(editing)
  const [errors, setErrors] = useState<Errors>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  /** Muda a cada "Salvar e criar outro": os campos remontam limpos (a busca do "Pago a" guarda texto próprio). */
  const [round, setRound] = useState(0)
  /** Até quando novos envios são ignorados (Infinity: a folha já está fechando). */
  const lockUntil = useRef(0)
  /** Campos que a pessoa escolheu à mão: o preenchimento automático não mexe neles. */
  const manual = useRef({ category: editing, payment: editing, bank: editing })
  /** O banco de antes de "Dinheiro" levar o lançamento para a carteira (volta se a forma mudar). */
  const bankBeforeCash = useRef<string | undefined>(undefined)
  const bodyRef = useRef<HTMLDivElement>(null)
  /** O campo do valor muda de elemento a cada "criar outro"; a busca pelo id acha sempre o atual. */
  const amountField = useMemo(() => ({ get current() { return document.getElementById('entry-amount') } }), [])

  const { kind, amount, note, tx, inv } = form
  const txKind: Kind = kind === 'income' ? 'income' : 'expense'
  const banks = useMemo(() => bankOptions(data), [data])
  const categories = useMemo(() => categoryOptions(data, txKind, i18n), [data, txKind, i18n])
  const memory = useMemo(() => counterpartyMemory(data, txKind), [data, txKind])
  const dirty = isDirty(form, baseline, editing)
  const blocked = !editing && (data.banks.length === 0 ? 'bank' : kind !== 'investment' && categories.length === 0 ? 'category' : null)

  // Excluído em outra aba (ou nunca existiu): avisa e fecha.
  // A pergunta que estava aberta ("Descartar…?", "Excluir…?") fecha junto com a folha.
  useEffect(() => {
    if ((!missing && !reminderChanged) || !open || lockUntil.current === Infinity) return
    lockUntil.current = Infinity
    setConfirmDiscard(false)
    setConfirmDelete(false)
    toast.error(missing ? t('errors.notFound') : t('reminders.changedElsewhere'))
    closeEntry()
  }, [missing, reminderChanged, open, t])

  const finish = () => {
    lockUntil.current = Infinity
    closeEntry()
  }

  const requestClose = () => {
    if (lockUntil.current === Infinity) return
    if (dirty) setConfirmDiscard(true)
    else finish()
  }

  const clearError = (...fields: string[]) =>
    setErrors((e) => (fields.some((f) => e[f]) ? { ...e, ...Object.fromEntries(fields.map((f) => [f, undefined])) } : e))

  const focusAmount = () => requestAnimationFrame(() => document.getElementById('entry-amount')?.focus())

  /** Leva o foco ao primeiro campo com erro; sem nenhum à vista, `notShown` avisa de outro jeito. */
  const focusFirstInvalid = (notShown?: () => void) =>
    requestAnimationFrame(() => {
      const row = bodyRef.current?.querySelector('[data-invalid]')
      if (!row) return notShown?.()
      const target = row.querySelector<HTMLElement>('input:not([type="hidden"]), textarea') ?? row.querySelector<HTMLElement>('button')
      target?.focus()
    })

  // Receita ↔ despesa: a categoria do outro tipo não serve e sai (o investimento não usa categoria).
  const changeKind = (next: EntryKind) => {
    const category = data.categories.find((c) => c.id === tx.categoryId)
    const clear = next !== 'investment' && category !== undefined && category.kind !== next
    setForm((prev) => ({ ...prev, kind: next, tx: clear ? { ...prev.tx, categoryId: undefined } : prev.tx }))
    if (clear) manual.current.category = false
    setErrors({})
    // Na hora (não no próximo quadro): quem clica no tipo e já digita o valor não perde nada.
    if (amount === 0) document.getElementById('entry-amount')?.focus()
  }

  const setAmount = (value: number) => {
    setForm((prev) => ({ ...prev, amount: value }))
    setAmountTouched(true)
    clearError('amount')
  }

  /**
   * Dinheiro e carteira andam juntos numa despesa: pagar em "Dinheiro" tira da carteira, e escolher
   * a carteira faz o pagamento ser em dinheiro. Trocar a forma de pagamento devolve o banco de antes.
   */
  const linkCash = (next: TxForm, prev: TxForm, key: keyof TxForm): TxForm => {
    if (txKind !== 'expense') return next
    const bankOf = (id: string) => data.banks.find((b) => b.id === id)
    if (key === 'paymentMethod' || key === 'counterparty') {
      if (next.paymentMethod === 'cash' && !isCash(bankOf(next.bankId))) {
        const wallet = cashBank(data)
        if (wallet && (key === 'paymentMethod' || !manual.current.bank)) {
          bankBeforeCash.current = next.bankId
          return { ...next, bankId: wallet.id }
        }
      } else if (key === 'paymentMethod' && next.paymentMethod !== 'cash' && isCash(bankOf(next.bankId))) {
        const back = bankBeforeCash.current && !isCash(bankOf(bankBeforeCash.current)) ? bankBeforeCash.current : (primaryBank(data) ?? data.banks.find((b) => !isCash(b)))?.id
        return back ? { ...next, bankId: back } : next
      }
    }
    if (key === 'bankId') {
      if (isCash(bankOf(next.bankId))) return { ...next, paymentMethod: 'cash' }
      if (prev.paymentMethod === 'cash' && isCash(bankOf(prev.bankId))) return { ...next, paymentMethod: undefined }
    }
    return next
  }

  const setTxField = <K extends keyof TxForm>(key: K, value: TxForm[K]) => {
    if (key === 'categoryId') manual.current.category = true
    if (key === 'paymentMethod') manual.current.payment = true
    if (key === 'bankId') manual.current.bank = true
    setForm((prev) => ({ ...prev, tx: linkCash({ ...prev.tx, [key]: value }, prev.tx, key) }))
    clearError(key)
  }

  // Nome conhecido: traz a categoria e a forma de pagamento do último lançamento com ele,
  // sem passar por cima do que a pessoa escolheu.
  const onCounterparty = (value: string) => {
    const recall = memory.recall(value)
    setForm((prev) => {
      const next = { ...prev.tx, counterparty: value }
      if (recall && !manual.current.category) next.categoryId = recall.categoryId
      if (recall && !manual.current.payment && txKind === 'expense') next.paymentMethod = recall.paymentMethod
      return { ...prev, tx: linkCash(next, prev.tx, 'counterparty') }
    })
    clearError('counterparty', ...(recall && !manual.current.category ? ['categoryId'] : []))
  }

  // Quantidade × preço preenche o valor sozinho até a pessoa digitar o valor à mão. Um valor que
  // veio da conta sai junto quando a conta deixa de valer (trocar para Rendimento ou para um tipo
  // sem quantidade): ele não fica como se a pessoa o tivesse digitado.
  const setInvField = <K extends keyof InvForm>(key: K, value: InvForm[K]) => {
    const auto = !amountTouched && TOTAL_FIELDS.includes(key)
    setForm((prev) => {
      const nextInv = { ...prev.inv, [key]: value }
      if (!auto) return { ...prev, inv: nextInv }
      const total = computedTotal(nextInv)
      const fromTotal = prev.amount > 0 && prev.amount === computedTotal(prev.inv)
      return { ...prev, inv: nextInv, amount: total > 0 ? total : fromTotal ? 0 : prev.amount }
    })
    // O valor que vem da conta mudou junto: o erro dele (acima do máximo, por exemplo) sai também.
    clearError(key, ...(auto ? ['amount'] : []))
  }

  const errorText = (field: string) => {
    const key = `form.errors.${field}`
    const text = i18n.tx(key)
    return text === key ? t('form.errors.generic') : text
  }

  const validate = (): Errors => {
    const found: Errors = {}
    if (amount <= 0) found.amount = errorText('amount')
    // Só a conta da quantidade pelo preço passa do teto (o campo do valor não deixa digitar mais).
    else if (amount > LIMITS.maxAmount) found.amount = t('form.errors.amountTooHigh', { max: i18n.money(LIMITS.maxAmount) })
    // Data apagada ou fora de 1900–2199: avisada junto com os outros campos, não depois de gravar.
    if (!isEntryDate(tx.date)) found.date = errorText('date')
    if (kind === 'investment') {
      if (!inv.bankId) found.bankId = errorText('bankId')
    } else {
      if (!tx.counterparty.trim()) found.counterparty = errorText('counterparty')
      if (!tx.categoryId) found.categoryId = errorText('categoryId')
      if (!tx.bankId) found.bankId = errorText('bankId')
    }
    return found
  }

  /** Grava e devolve como desfazer: novo some; edição volta ao que era. */
  const save = (): { message: string; masked?: string; revert: () => void } => {
    if (kind === 'investment') {
      const saved = actions.saveInvestment({ id: editingInv?.id, ...toInvestmentInput(inv, { amount, date: tx.date, note }) })
      const before = editingInv
      return {
        message: editing ? t('transactions.updated') : t('transactions.savedInvestment'),
        revert: before ? () => actions.saveInvestment(before) : () => actions.deleteInvestment(saved.id),
      }
    }
    const input = {
      kind: txKind,
      amount,
      date: tx.date,
      bankId: tx.bankId,
      categoryId: tx.categoryId!,
      counterparty: tx.counterparty,
      paymentMethod: txKind === 'expense' ? tx.paymentMethod : undefined,
      note,
    }
    if (request.reminderId) {
      const paid = actions.payReminder(request.reminderId, input)
      return { ...paymentMessage(paid.after, i18n), revert: () => actions.undoReminderPayment(paid.tx.id, paid.before, paid.after) }
    }
    const saved = actions.saveTransaction({ id: editingTx?.id, ...input })
    const before = editingTx
    return {
      message: editing ? t('transactions.updated') : txKind === 'income' ? t('transactions.savedIncome') : t('transactions.savedExpense'),
      revert: before ? () => actions.saveTransaction(before) : () => actions.deleteTransaction(saved.id),
    }
  }

  /** O aviso do teto do cofre (lançamentos ou operações de investimento). */
  const limitText = (err: DataError) =>
    err.field === 'investments' ? t('transactions.investmentLimit', { max: LIMITS.investments }) : t('transactions.limit', { max: LIMITS.transactions })

  const revert = (fn: () => void) => {
    try {
      fn()
      toast(t('transactions.undone'))
      // Desfeito com a folha ainda aberta ("criar outro"): o foco volta para o valor.
      if (isEntryOpen()) focusAmount()
    } catch (err) {
      // Excluído e, no meio, outro lançado no teto: o que impede é o teto, não uma mudança no registro.
      // No pagamento de um lembrete, o que pode ter mudado depois é o lembrete.
      toast.error(
        err instanceof DataError && err.code === 'limit'
          ? limitText(err)
          : err instanceof DataError && err.field === 'reminder'
            ? t('reminders.undoFailed')
            : t('transactions.undoFailed'),
      )
    }
  }

  /** Mantém tipo, banco e data; limpa o resto e volta para o valor. */
  const startAnother = () => {
    const fresh = initialForm(data, { kind })
    // A carteira continua com "Dinheiro" (o próximo gasto também sai dela).
    const keepCash = kind === 'expense' && isCash(data.banks.find((b) => b.id === tx.bankId))
    const next: FormState = {
      ...fresh,
      tx: { ...fresh.tx, bankId: tx.bankId, date: tx.date, paymentMethod: keepCash ? 'cash' : fresh.tx.paymentMethod },
      inv: initialInvestment(data, undefined, { operation: inv.operation, type: inv.type, bankId: inv.bankId }),
    }
    next.amount = 0
    setForm(next)
    setBaseline(next)
    setAmountTouched(false)
    setErrors({})
    manual.current = { category: false, payment: false, bank: false }
    setRound((r) => r + 1)
    focusAmount()
  }

  const submit = (mode: Mode) => {
    // A pausa depois de "criar outro" só segura o formulário novo ainda intocado (o segundo
    // clique ou Enter de quem salvou); com algo preenchido, o envio é de um lançamento novo.
    if (blocked || lockUntil.current === Infinity || (performance.now() < lockUntil.current && !dirty)) return
    const found = validate()
    if (Object.keys(found).length) {
      setErrors(found)
      focusFirstInvalid()
      return
    }
    lockUntil.current = Infinity
    try {
      const { message, masked, revert: fn } = save()
      toast(message, { masked, action: { label: t('common.undo'), onClick: () => revert(fn) } })
    } catch (err) {
      if (err instanceof DataError && err.code === 'not-found') {
        toast.error(t('errors.notFound'))
        closeEntry()
        return
      }
      lockUntil.current = 0
      // Cofre no teto: nada foi gravado e a folha fica aberta com o que foi digitado.
      if (err instanceof DataError && err.code === 'limit') {
        toast.error(limitText(err))
        return
      }
      if (err instanceof DataError && err.field) {
        const text = errorText(err.field)
        setErrors({ [err.field]: text })
        focusFirstInvalid(() => toast.error(text))
      } else toast.error(t('form.errors.generic'))
      return
    }
    // "Criar outro" só vale onde o botão aparece: num lançamento novo que não paga um lembrete.
    // Pagando, o atalho Ctrl/⌘ + Shift + Enter salva e fecha; senão o formulário seguinte
    // continuaria ligado ao lembrete e o próximo lançamento pagaria a parcela seguinte.
    if (mode === 'new' && !editing && !request.reminderId) {
      lockUntil.current = performance.now() + SAVE_NEW_COOLDOWN_MS
      startAnother()
    } else closeEntry()
  }

  /** Pagou em dinheiro num cofre sem carteira: oferece criar a carteira e já lança nela. */
  const showWalletHint = !editing && kind === 'expense' && tx.paymentMethod === 'cash' && !data.banks.some(isCash)
  const addWallet = () => {
    try {
      const wallet = actions.addWallet()
      bankBeforeCash.current = tx.bankId
      setForm((prev) => ({ ...prev, tx: { ...prev.tx, bankId: wallet.id } }))
      toast(t('wallet.added', { name: wallet.name }))
    } catch (err) {
      // No teto de bancos, o mesmo aviso da folha de banco (antes, "Não deu para salvar").
      toast.error(err instanceof DataError && err.code === 'limit' ? t('banks.limit', { max: LIMITS.banks }) : t('form.errors.generic'))
    }
  }

  /** Despesa no crédito com cartão cadastrado: leva o que foi digitado para a folha de compra no cartão. */
  const showCardHint = !editing && !paying && kind === 'expense' && tx.paymentMethod === 'credit' && data.cards.length > 0
  const moveToCard = () => {
    lockUntil.current = Infinity
    closeEntry()
    openPurchase({ preset: { amount: amount || undefined, counterparty: tx.counterparty, categoryId: tx.categoryId, date: tx.date, note } })
  }

  const remove = () => {
    lockUntil.current = Infinity
    try {
      // "Desfazer" põe de volta este registro, e só ele (mesmo depois de outras gravações).
      // O aviso diz o nome: com duas exclusões seguidas, cada "Desfazer" mostra o que vai voltar.
      let restore: (() => void) | undefined
      let name = ''
      if (editingInv) {
        const removed = editingInv
        actions.deleteInvestment(removed.id)
        restore = () => actions.restoreInvestment(removed)
        name = removed.asset
      } else if (editingTx) {
        const removed = editingTx
        actions.deleteTransaction(removed.id)
        restore = () => actions.restoreTransaction(removed)
        name = removed.counterparty
      }
      if (restore) {
        const fn = restore
        toast(t('transactions.deletedNamed', { name }), { action: { label: t('common.undo'), onClick: () => revert(fn) } })
      }
    } catch {
      toast.error(t('errors.notFound'))
    }
    setConfirmDelete(false)
    closeEntry()
  }

  // Na captura, antes do campo: numa lista (Categoria, Banco, Tipo), o Enter do próprio campo
  // envia o formulário como "Salvar" e o Ctrl/⌘ + Shift + Enter fechava a folha em vez de deixá-la
  // pronta para o próximo.
  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
    // Com uma lista, as sugestões ou o calendário abertos, o Enter é deles (escolhe e fecha), como
    // antes: salvar daqui deixava a lista aberta e presa, e o calendário salvava e fechava a folha.
    const target = e.target as HTMLElement
    if (target.closest('[role="listbox"], [data-picker]') || target.getAttribute('aria-expanded') === 'true') return
    e.preventDefault()
    e.stopPropagation()
    // Tecla segurada repete o evento: só a primeira vale.
    if (!e.repeat) submit(e.shiftKey ? 'new' : 'close')
  }

  const titleKey = `form.${editing ? 'edit' : 'new'}${kind === 'investment' ? 'Investment' : kind === 'income' ? 'Income' : 'Expense'}` as const
  const sheetTitle = paying ? t(paying.kind === 'income' ? 'reminders.receiveTitle' : 'reminders.payTitle', { title: paying.title }) : t(titleKey)
  /** Conta única com valor: lançar menos que o que falta fica como pagamento parcial. */
  const owed = paying?.repeat === 'once' ? dueAmount(paying) : undefined
  const partial = owed !== undefined && amount > 0 && amount < owed
  const kindOptions = [
    { value: 'expense' as const, label: t('kinds.expense'), tone: 'text-expense' },
    { value: 'income' as const, label: t('kinds.income'), tone: 'text-income' },
    ...(editing ? [] : [{ value: 'investment' as const, label: t('kinds.investment'), tone: 'text-invest' }]),
  ]
  const amountTone = kind === 'income' ? 'text-income' : kind === 'investment' ? 'text-invest' : 'text-label'

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        title={sheetTitle}
        closeLabel={t('common.close')}
        initialFocus={amountField}
        onSubmit={(e) => {
          e.preventDefault()
          submit('close')
        }}
        footer={
          blocked ? (
            <>
              <span className="flex-1" />
              <Button onClick={requestClose}>{t('common.close')}</Button>
            </>
          ) : (
            <>
              {editing && (
                <Button variant="ghost" className="text-expense" onClick={() => setConfirmDelete(true)}>
                  <LuTrash2 className="size-4" aria-hidden />
                  {t('common.delete')}
                </Button>
              )}
              <span className="flex-1" />
              <kbd className="mr-1 hidden font-sans text-[12.5px] text-label-2 md:inline">{SAVE_KEYS}</kbd>
              <Button onClick={requestClose} className="max-sm:hidden">
                {t('common.cancel')}
              </Button>
              {!editing && !paying && (
                <Button
                  // O segundo clique de um clique duplo (detail 2) nunca é um novo envio, por mais
                  // lento que o computador esteja; a pausa de SAVE_NEW_COOLDOWN_MS cobre o resto.
                  onClick={(e) => e.detail <= 1 && submit('new')}
                  title={t('form.saveAndNewHint', { keys: SAVE_NEW_KEYS })}
                >
                  {t('form.saveAndNew')}
                </Button>
              )}
              <Button type="submit" variant="primary">
                {editing ? t('common.saveChanges') : t('common.save')}
              </Button>
            </>
          )
        }
      >
        <div ref={bodyRef} className="space-y-5" onKeyDownCapture={onKeyDownCapture}>
          {paying ? (
            <PayingBanner reminder={paying} />
          ) : (
            !(editing && kind === 'investment') && <Segmented label={t('common.type')} value={kind} options={kindOptions} onChange={changeKind} />
          )}

          {blocked ? (
            <MissingSetup what={blocked} kind={txKind} onGo={finish} />
          ) : (
            <Fragment key={round}>
              {kind === 'investment' && (
                <Segmented
                  size="sm"
                  label={t('form.operation')}
                  value={inv.operation}
                  options={INVESTMENT_OPERATIONS.map((op) => ({ value: op, label: t(`operations.${op}`) }))}
                  onChange={(op) => setInvField('operation', op)}
                />
              )}

              <div className={cn('rounded-2xl px-2 pt-3 pb-2', errors.amount && 'fx-shake')} data-invalid={errors.amount ? '' : undefined}>
                <label htmlFor="entry-amount" className="mb-1 block text-center text-[13px] font-medium text-label-2">
                  {t('form.amount')}
                </label>
                <AmountInput
                  id="entry-amount"
                  label={t('form.amount')}
                  value={amount}
                  onChange={setAmount}
                  format={(v) => i18n.money(v)}
                  autoFocus
                  tone={amountTone}
                  invalid={Boolean(errors.amount)}
                  aria-describedby={describedBy('entry-amount', { error: errors.amount, hint: partial })['aria-describedby']}
                />
                {errors.amount ? (
                  <p id="entry-amount-err" className="mt-1 text-center text-[13px] font-medium text-expense" role="alert">
                    {errors.amount}
                  </p>
                ) : (
                  partial && (
                    <p id="entry-amount-hint" className="mt-1 text-center text-[13px] text-label-2">
                      {/* O que falta vem do cofre: com "Ocultar valores", some como os outros valores. */}
                      {t(txKind === 'income' ? 'reminders.partialHintIncome' : 'reminders.partialHint', { amount: hidden ? MASK : i18n.money(owed!) })}
                    </p>
                  )
                )}
              </div>

              {kind === 'investment' ? (
                <InvestmentFields
                  data={data}
                  form={inv}
                  errors={errors}
                  set={setInvField}
                  banks={banks}
                  date={tx.date}
                  setDate={(v) => setTxField('date', v)}
                  onUseComputed={setAmount}
                  amount={amount}
                  editingId={editingInv?.id}
                />
              ) : (
                <TransactionFields
                  kind={txKind}
                  form={tx}
                  errors={errors}
                  set={setTxField}
                  onCounterparty={onCounterparty}
                  suggestions={memory.suggestions}
                  banks={banks}
                  categories={categories}
                />
              )}

              {showCardHint && (
                <div className="fx-fade flex items-center gap-3 rounded-xl bg-fill-2 px-4 py-3" data-testid="entry-card-hint">
                  <LuCreditCard className="size-5 shrink-0 text-label-2" aria-hidden />
                  <p className="min-w-0 flex-1 text-[14px] text-label-2">{t('cards.entryHint')}</p>
                  <Button size="sm" onClick={moveToCard}>
                    {t('cards.entryHintAction')}
                  </Button>
                </div>
              )}

              {showWalletHint && (
                <div className="fx-fade flex items-center gap-3 rounded-xl bg-fill-2 px-4 py-3" data-testid="entry-wallet-hint">
                  <LuWallet className="size-5 shrink-0 text-label-2" aria-hidden />
                  <p className="min-w-0 flex-1 text-[14px] text-label-2">{t('wallet.entryHint')}</p>
                  <Button size="sm" onClick={addWallet}>
                    {t('wallet.entryHintAction')}
                  </Button>
                </div>
              )}

              <Group>
                <Row label={t('common.note')} htmlFor="entry-note" stacked>
                  <textarea
                    id="entry-note"
                    value={note}
                    maxLength={LIMITS.note}
                    rows={2}
                    placeholder={t('common.notePlaceholder')}
                    onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
                    className="w-full resize-none bg-transparent text-[15px] text-label outline-none placeholder:text-label-3 focus-visible:outline-none"
                  />
                </Row>
              </Group>
            </Fragment>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title={t('transactions.deleteTitle')}
        body={t('transactions.deleteBody')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          finish()
        }}
        title={editing ? t('form.discardEditTitle') : t('form.discardTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}

/** Sem banco (ou sem categoria do tipo) não dá para lançar: explica e leva para o cadastro. */
function MissingSetup({ what, kind, onGo }: { what: 'bank' | 'category'; kind: Kind; onGo: () => void }) {
  const { t } = useI18n()
  const bank = what === 'bank'
  return (
    <div className="fx-fade rounded-2xl bg-fill-2 px-6 py-8 text-center">
      <p className="text-[16px] font-semibold text-label">{bank ? t('form.needBankTitle') : t(kind === 'income' ? 'form.needCategoryIncome' : 'form.needCategoryExpense')}</p>
      <p className="mx-auto mt-1 max-w-sm text-[14px] text-label-2">{bank ? t('form.needBankBody') : t('form.needCategoryBody')}</p>
      <Button
        variant="primary"
        className="mt-5"
        onClick={() => {
          onGo()
          navigate(bank ? '/banks' : '/categories')
        }}
      >
        {bank ? t('form.addBank') : t('form.addCategory')}
      </Button>
    </div>
  )
}

/**
 * O aviso do pagamento: qual lembrete e de quanto (parcela, resto ou mês). Com valor, vai também o
 * texto mascarado: o aviso mostra o que vale na hora, também se "Ocultar valores" mudar depois.
 */
function paymentMessage(after: Reminder, i18n: I18n): { message: string; masked?: string } {
  const { t } = i18n
  const income = after.kind === 'income'
  if (after.doneAt) return { message: t(income ? 'reminders.receivedDone' : 'reminders.paidDone', { name: after.title }) }
  if (after.repeat === 'once') {
    const text = (amount: string) => t(income ? 'reminders.receivedPartial' : 'reminders.paidPartial', { amount })
    return { message: text(i18n.money(dueAmount(after) ?? 0)), masked: text(MASK) }
  }
  return { message: t(income ? 'reminders.receivedToast' : 'reminders.paidToast', { date: i18n.date(after.dueDate!) }) }
}

/** No lugar do tipo: o lembrete que este lançamento paga (parcela da vez, vencimento, o que falta). */
function PayingBanner({ reminder }: { reminder: Reminder }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3 rounded-xl bg-fill-2 px-4 py-3" data-testid="paying-reminder">
      <ReminderContext.Icon reminder={reminder} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] text-label-2">{t(reminder.kind === 'income' ? 'reminders.receiving' : 'reminders.paying')}</p>
        <p className="truncate text-[15px] font-medium text-label">
          <ReminderContext.Summary reminder={reminder} />
        </p>
      </div>
    </div>
  )
}
