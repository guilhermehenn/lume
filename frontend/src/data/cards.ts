// Cartões de crédito e compras no cartão: faturas, parcelas e limite. Funções puras, como as de
// model.ts. Testadas em tests/unit/cards.test.ts.
//
// Como funciona:
// - A fatura é identificada pelo mês do vencimento ("2027-01" vence em 10/01/2027).
// - Compra feita até a véspera do fechamento entra na fatura que fecha naquele mês; do dia do
//   fechamento em diante, na seguinte. A tela mostra a fatura escolhida e deixa trocar (cada banco
//   trata o dia do fechamento de um jeito): por uma seguinte, ou pela anterior só quando a compra é
//   no dia do fechamento dela. Fatura que fechou antes da compra não é aceita.
// - Trocar os dias do cartão leva as compras com parcelas a vencer para a fatura certa pelos dias
//   novos (veja `saveCard`).
// - Cada parcela vira um lançamento de despesa no crédito, na data de vencimento da fatura dela,
//   no banco que paga o cartão. Assim o saldo, o previsto, os relatórios e a lista de lançamentos
//   já contam as parcelas, cada uma no mês em que o dinheiro sai.
// - Uma parcela é considerada paga quando o vencimento dela passa. O limite usado é a soma das
//   parcelas que ainda não venceram (o limite inteiro da compra fica preso e volta a cada parcela).

import { addMonths, isEntryDate, MAX_YEAR, MIN_YEAR, todayISO, type ISODate, type MonthKey } from '../lib/dates'
import { newId, nowISO } from '../lib/ids'
import { normalize } from '../lib/text'
import { assertAmount, cleanNote, cleanText, clip, COLOR_RE, DataError, findIndex, LIMITS } from './model'
import type { Card, CardPurchase, DataState, ID, Transaction } from './types'

const pad = (n: number) => String(n).padStart(2, '0')

function daysInMonth(month: MonthKey): number {
  return new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
}

/** O dia `day` do mês, ou o último dia, se o mês acabar antes (31 → 28 de fevereiro). */
export function dayIn(month: MonthKey, day: number): ISODate {
  return `${month}-${pad(Math.min(day, daysInMonth(month)))}`
}

export function isMonth(value: unknown): value is MonthKey {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  return year >= MIN_YEAR && year <= MAX_YEAR
}

type Days = Pick<Card, 'closingDay' | 'dueDay'>

/** Vencimento da fatura do mês. */
export function invoiceDueDate(card: Days, month: MonthKey): ISODate {
  return dayIn(month, card.dueDay)
}

/** Fechamento da fatura que vence no mês: no mesmo mês, se vence depois do fechamento; senão, no anterior. */
export function invoiceClosingDate(card: Days, month: MonthKey): ISODate {
  return dayIn(card.dueDay > card.closingDay ? month : addMonths(month, -1), card.closingDay)
}

/** A fatura (mês do vencimento) em que entra uma compra feita no dia. */
export function invoiceForPurchase(card: Days, date: ISODate): MonthKey {
  const month = date.slice(0, 7)
  const closesIn = date < dayIn(month, card.closingDay) ? month : addMonths(month, 1)
  return card.dueDay > card.closingDay ? closesIn : addMonths(closesIn, 1)
}

/** A fatura aberta hoje: a que recebe as compras feitas hoje. */
export function openInvoice(card: Days, today: ISODate): MonthKey {
  return invoiceForPurchase(card, today)
}

/**
 * A fatura fechou antes da compra: nenhum banco lança assim. No dia do fechamento ainda vale (há
 * banco que põe a compra desse dia na fatura que fecha).
 */
export function closedBeforePurchase(card: Days, invoice: MonthKey, purchaseDate: ISODate): boolean {
  return invoiceClosingDate(card, invoice) < purchaseDate
}

/**
 * A compra está numa fatura que fechou antes dela e ainda dá para trocar: nenhuma parcela venceu
 * nem foi paga antes do Lume. Depois disso a fatura é história e o Lume não oferece trocá-la.
 */
export function invoiceToFix(
  state: Pick<DataState, 'transactions'>,
  purchase: CardPurchase,
  card: Days,
  today: ISODate,
  parcels?: Transaction[],
): boolean {
  if (purchase.firstInstallment > 1 || !closedBeforePurchase(card, purchase.invoice, purchase.purchaseDate)) return false
  const list = parcels ?? purchaseInstallments(state, purchase.id)
  return list.length > 0 && list.every((t) => t.date >= today)
}

/** Meses de `from` até `to` (negativo: `to` vem antes). */
function monthsBetween(from: MonthKey, to: MonthKey): number {
  const index = (m: MonthKey) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))
  return index(to) - index(from)
}

/** A primeira fatura que ainda não venceu (vence hoje ou depois). */
function firstUnpaidInvoice(card: Days, today: ISODate): MonthKey {
  const month = today.slice(0, 7)
  return invoiceDueDate(card, month) >= today ? month : addMonths(month, 1)
}

/**
 * A fatura da compra depois de trocar os dias do cartão: a que a data da compra indica pelos dias
 * novos. Se a fatura tinha sido trocada à mão por outra válida, a diferença continua, enquanto for
 * válida pelos dias novos.
 */
export function invoiceForNewDays(purchase: Pick<CardPurchase, 'invoice' | 'purchaseDate'>, before: Days, after: Days): MonthKey {
  const auto = invoiceForPurchase(after, purchase.purchaseDate)
  const shift = monthsBetween(invoiceForPurchase(before, purchase.purchaseDate), purchase.invoice)
  if (shift === 0 || closedBeforePurchase(before, purchase.invoice, purchase.purchaseDate)) return auto
  const kept = addMonths(auto, shift)
  return closedBeforePurchase(after, kept, purchase.purchaseDate) ? auto : kept
}

export type InvoiceStatus = 'paid' | 'closed' | 'open' | 'future'

/** Paga (o vencimento passou), fechada (a pagar), aberta (recebe compras) ou futura. */
export function invoiceStatus(card: Days, month: MonthKey, today: ISODate): InvoiceStatus {
  if (invoiceDueDate(card, month) < today) return 'paid'
  const open = openInvoice(card, today)
  if (month < open) return 'closed'
  return month === open ? 'open' : 'future'
}

/** Valor de cada parcela: a divisão exata, com os centavos que sobram na primeira (como os bancos fazem). */
export function installmentAmounts(total: number, count: number): number[] {
  const base = Math.floor(total / count)
  return Array.from({ length: count }, (_, i) => (i === 0 ? total - base * (count - 1) : base))
}

/** Fatura da parcela `k` (1 a N), já contando a antecipação. */
export function installmentInvoice(p: Pick<CardPurchase, 'invoice' | 'anticipated'>, k: number): MonthKey {
  const month = addMonths(p.invoice, k - 1)
  return p.anticipated && month > p.anticipated ? p.anticipated : month
}

const byInstallment = (a: Transaction, b: Transaction) => (a.installment ?? 0) - (b.installment ?? 0)

/** Parcelas de uma compra: os lançamentos dela, da parcela 1 à última. */
export function purchaseInstallments(state: Pick<DataState, 'transactions'>, purchaseId: ID): Transaction[] {
  return state.transactions.filter((t) => t.purchaseId === purchaseId).sort(byInstallment)
}

/**
 * As parcelas de várias compras de uma vez, numa passada só pelos lançamentos. Para listas: chamar
 * `purchaseInstallments` compra por compra percorre todos os lançamentos a cada uma (com 2 mil
 * compras num cofre de 100 mil lançamentos, Cartões levava segundos para abrir).
 */
export function installmentsByPurchase(state: Pick<DataState, 'transactions'>, purchaseIds: Iterable<ID>): Map<ID, Transaction[]> {
  const map = new Map<ID, Transaction[]>()
  for (const id of purchaseIds) map.set(id, [])
  for (const t of state.transactions) if (t.purchaseId) map.get(t.purchaseId)?.push(t)
  for (const list of map.values()) list.sort(byInstallment)
  return map
}

/**
 * Os lançamentos das parcelas, da primeira lançada à última. Reaproveita os que já existem (mesmo
 * id pelo número da parcela) e devolve o mesmo objeto quando nada mudou, para gravar só a diferença.
 * Com `keepDueBefore`, as parcelas que venceram antes desse dia ficam no dia e no banco em que
 * foram pagas (depois de trocar os dias do cartão, elas não seguem mais a fatura da compra).
 */
function buildInstallments(purchase: CardPurchase, card: Card, existing: Transaction[], now: string, keepDueBefore?: ISODate): Transaction[] {
  const amounts = installmentAmounts(purchase.amount, purchase.installments)
  const byNumber = new Map(existing.map((t) => [t.installment, t]))
  const out: Transaction[] = []
  for (let k = purchase.firstInstallment; k <= purchase.installments; k++) {
    const before = byNumber.get(k)
    const paid = keepDueBefore !== undefined && before !== undefined && before.date < keepDueBefore
    const fields = {
      kind: 'expense' as const,
      amount: amounts[k - 1],
      date: paid ? before.date : invoiceDueDate(card, installmentInvoice(purchase, k)),
      bankId: paid ? before.bankId : card.bankId,
      categoryId: purchase.categoryId,
      counterparty: purchase.counterparty,
      paymentMethod: 'credit' as const,
      note: purchase.note,
      purchaseId: purchase.id,
      installment: k,
    }
    const same =
      before &&
      (Object.keys(fields) as (keyof typeof fields)[]).every((key) => before[key] === fields[key]) &&
      Object.keys(before).every((key) => key in fields || key === 'id' || key === 'createdAt' || key === 'updatedAt')
    if (same) {
      out.push(before)
      continue
    }
    const tx: Transaction = { id: before?.id ?? newId(), ...fields, createdAt: before?.createdAt ?? now, updatedAt: now }
    if (!tx.note) delete tx.note
    out.push(tx)
  }
  return out
}

/** Troca as parcelas de uma compra pelas dadas, mantendo a ordem dos outros lançamentos. */
function withInstallments(transactions: Transaction[], purchaseId: ID, next: Transaction[]): Transaction[] {
  const byId = new Map(next.map((t) => [t.id, t]))
  const kept = transactions.flatMap((t) => (t.purchaseId !== purchaseId ? [t] : byId.has(t.id) ? [byId.get(t.id)!] : []))
  const present = new Set(kept.map((t) => t.id))
  return [...kept, ...next.filter((t) => !present.has(t.id))]
}

// ---------------------------------------------------------------- cartões

export interface CardInput {
  name: string
  bankId: ID
  closingDay: number
  dueDay: number
  creditLimit?: number
  color: string
}

const isDay = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 31

export function duplicateCard(state: DataState, name: string, exceptId?: ID): Card | undefined {
  const key = normalize(cleanText(name, LIMITS.name))
  return key ? state.cards.find((c) => c.id !== exceptId && normalize(c.name) === key) : undefined
}

/** O que a edição de um cartão mudou, para o aviso e o "Desfazer" (veja `restoreCardEdit`). */
export interface CardEdit {
  /** O cartão como era. */
  card: Card
  /** As compras e as parcelas que mudaram, como eram. */
  purchases: CardPurchase[]
  transactions: Transaction[]
  /** Quantas compras mudaram de fatura. */
  moved: number
  editedAt: string
}

/**
 * Leva as compras do cartão para os dias novos (ou para o banco novo). Só mexe nas compras com
 * parcelas a vencer, e só nessas parcelas: as que já venceram ficam como foram pagas.
 * - Dias trocados: a compra vai para a fatura que a data dela indica pelos dias novos (veja
 *   `invoiceForNewDays`), e as parcelas a vencer, para o vencimento de cada fatura.
 * - Uma parcela a vencer nunca vai para antes de hoje (contaria como paga sem ter sido): se a
 *   primeira delas cairia numa fatura que já venceu, a compra anda até a primeira fatura que não
 *   venceu, e as outras vêm atrás, uma por mês.
 */
function moveCardPurchases(state: DataState, before: Card, card: Card, today: ISODate, now: string, only?: Set<ID>): [DataState, CardEdit] {
  const edit: CardEdit = { card: before, purchases: [], transactions: [], moved: 0, editedAt: now }
  const daysChanged = before.closingDay !== card.closingDay || before.dueDay !== card.dueDay
  if (!daysChanged && before.bankId === card.bankId) return [state, edit]
  const floor = firstUnpaidInvoice(card, today)
  // As parcelas a vencer de cada compra do cartão, numa passada só pelos lançamentos.
  const ofCard = new Set(state.purchases.filter((p) => p.cardId === card.id && (!only || only.has(p.id))).map((p) => p.id))
  const toCome = new Map<ID, Transaction[]>()
  for (const t of state.transactions) {
    if (!t.purchaseId || !ofCard.has(t.purchaseId) || t.date < today) continue
    const list = toCome.get(t.purchaseId)
    if (list) list.push(t)
    else toCome.set(t.purchaseId, [t])
  }
  const purchases = new Map<ID, CardPurchase>()
  const parcels = new Map<ID, Transaction>()
  for (const p of state.purchases) {
    const open = toCome.get(p.id)?.sort((a, b) => (a.installment ?? 0) - (b.installment ?? 0))
    if (!open) continue
    let next: CardPurchase = p
    if (daysChanged) {
      let shift = monthsBetween(p.invoice, invoiceForNewDays(p, before, card))
      const firstOpen = installmentInvoice(p, open[0].installment ?? p.firstInstallment)
      const lag = monthsBetween(addMonths(firstOpen, shift), floor)
      if (lag > 0) shift += lag
      if (shift) {
        next = { ...p, invoice: addMonths(p.invoice, shift), updatedAt: now }
        // A antecipação anda junto (continua na mesma distância da primeira fatura).
        if (p.anticipated) next.anticipated = addMonths(p.anticipated, shift)
        purchases.set(p.id, next)
        edit.purchases.push(p)
        edit.moved++
      }
    }
    for (const t of open) {
      const date = invoiceDueDate(card, installmentInvoice(next, t.installment ?? next.firstInstallment))
      if (t.date === date && t.bankId === card.bankId) continue
      parcels.set(t.id, { ...t, date, bankId: card.bankId, updatedAt: now })
      edit.transactions.push(t)
    }
  }
  if (!purchases.size && !parcels.size) return [state, edit]
  return [
    {
      ...state,
      purchases: state.purchases.map((p) => purchases.get(p.id) ?? p),
      transactions: state.transactions.map((t) => parcels.get(t.id) ?? t),
    },
    edit,
  ]
}

/**
 * Cadastra ou edita um cartão. Trocar o banco ou os dias (fechamento ou vencimento) muda só as
 * parcelas que ainda não venceram (veja `moveCardPurchases`). O terceiro item diz o que mudou.
 */
export function saveCard(state: DataState, input: CardInput & { id?: ID }, today: ISODate, now = nowISO()): [DataState, Card, CardEdit?] {
  const name = cleanText(input.name, LIMITS.name)
  if (!name) throw new DataError('invalid', 'name')
  const current = input.id ? state.cards[findIndex(state.cards, input.id)] : undefined
  if ((!current || normalize(current.name) !== normalize(name)) && duplicateCard(state, name, input.id)) throw new DataError('duplicate', 'name')
  if (!current && state.cards.length >= LIMITS.cards) throw new DataError('limit')
  if (!state.banks.some((b) => b.id === input.bankId)) throw new DataError('invalid', 'bankId')
  if (!isDay(input.closingDay)) throw new DataError('invalid', 'closingDay')
  if (!isDay(input.dueDay)) throw new DataError('invalid', 'dueDay')
  if (input.creditLimit) assertAmount(input.creditLimit, 'creditLimit')
  if (!COLOR_RE.test(input.color)) throw new DataError('invalid', 'color')

  const card: Card = {
    id: current?.id ?? newId(),
    name,
    bankId: input.bankId,
    closingDay: input.closingDay,
    dueDay: input.dueDay,
    color: input.color,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  }
  if (input.creditLimit) card.creditLimit = input.creditLimit
  const cards = current ? state.cards.map((c) => (c.id === card.id ? card : c)) : [...state.cards, card]
  if (!current) return [{ ...state, cards }, card]
  const [moved, edit] = moveCardPurchases({ ...state, cards }, current, card, today, now)
  return [moved, card, edit]
}

/**
 * "Desfazer" da edição: o cartão volta como era, com as compras e as parcelas que a edição mudou.
 * As compras lançadas ou mexidas depois não voltam a um estado antigo: vão para os dias de volta,
 * como numa troca de dias (uma compra lançada com os dias errados não fica numa fatura que fechou
 * antes dela).
 */
export function restoreCardEdit(state: DataState, edit: CardEdit, now = nowISO()): DataState {
  const current = state.cards.find((c) => c.id === edit.card.id)
  if (!current || current.updatedAt !== edit.editedAt) throw new DataError('invalid', 'id')
  if (duplicateCard(state, edit.card.name, edit.card.id)) throw new DataError('duplicate', 'name')
  if (!state.banks.some((b) => b.id === edit.card.bankId)) throw new DataError('invalid', 'bankId')
  const purchases = new Map(edit.purchases.map((p) => [p.id, p]))
  const parcels = new Map(edit.transactions.map((t) => [t.id, t]))
  const restored: DataState = {
    ...state,
    cards: state.cards.map((c) => (c.id === current.id ? edit.card : c)),
    purchases: state.purchases.map((p) => (purchases.has(p.id) && p.updatedAt === edit.editedAt ? purchases.get(p.id)! : p)),
    transactions: state.transactions.map((t) => (parcels.has(t.id) && t.updatedAt === edit.editedAt ? parcels.get(t.id)! : t)),
  }
  const later = new Set(state.purchases.filter((p) => p.cardId === current.id && p.updatedAt > edit.editedAt).map((p) => p.id))
  if (!later.size) return restored
  return moveCardPurchases(restored, current, edit.card, todayISO(new Date(now)), now, later)[0]
}

/** O que a exclusão de um cartão tirou, para o "Desfazer" pôr de volta (veja `restoreCard`). */
export interface CardDeletion {
  card: Card
  purchases: CardPurchase[]
  /** As parcelas como eram (elas continuam, sem o vínculo com a compra). */
  transactions: Transaction[]
  movedAt: string
}

/**
 * Até `max` caracteres (contados como o servidor conta, por ponto de código), sem partir um caractere
 * que se vê como um só: um emoji composto (uma família, com U+200D entre as pessoas) ou uma letra com
 * acento combinante.
 */
function clipVisible(text: string, max: number): string {
  const clean = clip(text, Number.MAX_SAFE_INTEGER)
  if (Array.from(clean).length <= max) return clean
  let out = ''
  let size = 0
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(clean)) {
    const n = Array.from(segment).length
    if (size + n > max) break
    out += segment
    size += n
  }
  return out
}

/**
 * Exclui o cartão e as compras dele. As parcelas continuam em Lançamentos como despesas no crédito
 * (o saldo e os relatórios não mudam), com "Parcela 3/10" na observação para não perder a pista.
 */
export function deleteCard(state: DataState, id: ID, now = nowISO()): [DataState, CardDeletion] {
  const card = state.cards[findIndex(state.cards, id)]
  const purchases = state.purchases.filter((p) => p.cardId === id)
  const totals = new Map(purchases.map((p) => [p.id, p.installments]))
  const originals: Transaction[] = []
  const transactions = state.transactions.map((t) => {
    if (!t.purchaseId || !totals.has(t.purchaseId)) return t
    originals.push(t)
    const loose: Transaction = { ...t, updatedAt: now }
    const mark = `${t.installment}/${totals.get(t.purchaseId)}`
    // Numa observação comprida, o corte é na observação, não na pista ("· 2/10" inteiro no fim).
    const suffix = ` · ${mark}`
    loose.note = t.note ? clipVisible(t.note, LIMITS.note - suffix.length) + suffix : mark
    delete loose.purchaseId
    delete loose.installment
    return loose
  })
  const gone = new Set(purchases.map((p) => p.id))
  return [
    { ...state, cards: state.cards.filter((c) => c.id !== id), purchases: state.purchases.filter((p) => !gone.has(p.id)), transactions },
    { card, purchases, transactions: originals, movedAt: now },
  ]
}

/**
 * Compras que o "Desfazer" da exclusão do cartão não traz de volta: alguma parcela delas foi editada
 * ou excluída depois. Voltar a compra sem essa parcela deixaria a compra incompleta (Cartões contaria
 * a parcela que falta como paga, e editar a compra a criaria de novo, com a despesa em dobro).
 */
export function purchasesLeftOut(state: Pick<DataState, 'transactions'>, d: CardDeletion): Set<ID> {
  const now = new Map<ID, Transaction>()
  const moved = new Set(d.transactions.map((t) => t.id))
  for (const t of state.transactions) if (moved.has(t.id)) now.set(t.id, t)
  const left = new Set<ID>()
  for (const t of d.transactions) if (now.get(t.id)?.updatedAt !== d.movedAt) left.add(t.purchaseId!)
  return left
}

/**
 * "Desfazer" da exclusão: o cartão volta, e com ele as compras cujas parcelas ninguém mexeu, que voltam
 * a ser parcelas. A compra com uma parcela editada ou excluída depois fica de fora (`purchasesLeftOut`):
 * as parcelas dela continuam como despesas comuns, como estão.
 */
export function restoreCard(state: DataState, d: CardDeletion): DataState {
  if (state.cards.some((c) => c.id === d.card.id)) throw new DataError('invalid', 'id')
  if (duplicateCard(state, d.card.name)) throw new DataError('duplicate', 'name')
  if (!state.banks.some((b) => b.id === d.card.bankId)) throw new DataError('invalid', 'bankId')
  const left = purchasesLeftOut(state, d)
  const purchases = d.purchases.filter((p) => !left.has(p.id))
  const categories = new Set(state.categories.filter((c) => c.kind === 'expense').map((c) => c.id))
  if (purchases.some((p) => !categories.has(p.categoryId))) throw new DataError('invalid', 'categoryId')
  // Os mesmos tetos de cadastrar um cartão e uma compra (o servidor recusaria a gravação depois).
  if (state.cards.length >= LIMITS.cards) throw new DataError('limit', 'cards')
  if (state.purchases.length + purchases.length > LIMITS.purchases) throw new DataError('limit', 'purchases')
  const original = new Map(d.transactions.filter((t) => !left.has(t.purchaseId!)).map((t) => [t.id, t]))
  const transactions = state.transactions.map((t) => original.get(t.id) ?? t)
  return { ...state, cards: [...state.cards, d.card], purchases: [...state.purchases, ...purchases], transactions }
}

// ---------------------------------------------------------------- compras

export interface PurchaseInput {
  cardId: ID
  counterparty: string
  categoryId: ID
  /** Valor total em centavos. */
  amount: number
  installments: number
  /** Primeira parcela lançada (as anteriores já estavam pagas). Padrão: 1. */
  firstInstallment?: number
  purchaseDate: ISODate
  /** Fatura da parcela 1. Padrão: a que a data da compra indica. Não pode ter fechado antes da compra. */
  invoice?: MonthKey
  note?: string
}

/** A compra e as parcelas dela como estavam: o "Desfazer" de salvar, excluir ou antecipar. */
export interface PurchaseSnapshot {
  purchaseId: ID
  /** Ausente: a compra não existia (o "Desfazer" de uma compra nova a tira). */
  purchase?: CardPurchase
  transactions: Transaction[]
}

export function snapshotPurchase(state: DataState, purchaseId: ID): PurchaseSnapshot {
  return {
    purchaseId,
    purchase: state.purchases.find((p) => p.id === purchaseId),
    transactions: state.transactions.filter((t) => t.purchaseId === purchaseId),
  }
}

/** Volta a compra e as parcelas ao que eram (ou tira a compra, se ela não existia). */
export function restorePurchase(state: DataState, snap: PurchaseSnapshot): DataState {
  const p = snap.purchase
  if (p) {
    if (!state.cards.some((c) => c.id === p.cardId)) throw new DataError('invalid', 'cardId')
    if (!state.categories.some((c) => c.id === p.categoryId && c.kind === 'expense')) throw new DataError('invalid', 'categoryId')
    if (!state.purchases.some((x) => x.id === p.id) && state.purchases.length >= LIMITS.purchases) throw new DataError('limit')
  }
  const purchases = p
    ? state.purchases.some((x) => x.id === p.id)
      ? state.purchases.map((x) => (x.id === p.id ? p : x))
      : [...state.purchases, p]
    : state.purchases.filter((x) => x.id !== snap.purchaseId)
  const transactions = withInstallments(state.transactions, snap.purchaseId, snap.transactions)
  assertTransactionCeiling(state, transactions)
  return { ...state, purchases, transactions }
}

/**
 * As parcelas são lançamentos: uma compra que levaria o cofre além do teto de lançamentos é
 * recusada antes de gravar (field 'transactions'). Sem isso, a folha dizia "Compra lançada" e o
 * servidor recusava em seguida, e a compra sumia. Uma edição que não aumenta o total passa sempre.
 */
function assertTransactionCeiling(state: DataState, transactions: Transaction[]): void {
  if (transactions.length > Math.max(LIMITS.transactions, state.transactions.length)) throw new DataError('limit', 'transactions')
}

/** Cadastra ou edita uma compra e lança (ou refaz) as parcelas dela. */
export function savePurchase(state: DataState, input: PurchaseInput & { id?: ID }, now = nowISO()): [DataState, CardPurchase] {
  const current = input.id ? state.purchases[findIndex(state.purchases, input.id)] : undefined
  if (!current && state.purchases.length >= LIMITS.purchases) throw new DataError('limit')
  const card = state.cards.find((c) => c.id === input.cardId)
  if (!card) throw new DataError('invalid', 'cardId')
  const category = state.categories.find((c) => c.id === input.categoryId)
  if (!category || category.kind !== 'expense') throw new DataError('invalid', 'categoryId')
  const counterparty = cleanText(input.counterparty, LIMITS.counterparty)
  if (!counterparty) throw new DataError('invalid', 'counterparty')
  assertAmount(input.amount)
  const n = input.installments
  if (!Number.isInteger(n) || n < 1 || n > LIMITS.cardInstallments) throw new DataError('invalid', 'installments')
  if (input.amount < n) throw new DataError('invalid', 'amount')
  const first = input.firstInstallment ?? 1
  if (!Number.isInteger(first) || first < 1 || first > n) throw new DataError('invalid', 'firstInstallment')
  if (!isEntryDate(input.purchaseDate)) throw new DataError('invalid', 'purchaseDate')
  const invoice = input.invoice ?? invoiceForPurchase(card, input.purchaseDate)
  if (!isMonth(invoice) || !isMonth(addMonths(invoice, n - 1))) throw new DataError('invalid', 'invoice')
  // Fatura que fechou antes da compra não vale. A compra gravada assim antes desta regra continua
  // salvando enquanto o cartão, a data e a fatura forem os mesmos (a folha avisa e oferece a certa).
  const kept = current && current.cardId === card.id && current.purchaseDate === input.purchaseDate && current.invoice === invoice
  if (!kept && closedBeforePurchase(card, invoice, input.purchaseDate)) throw new DataError('closed', 'invoice')

  const purchase: CardPurchase = {
    id: current?.id ?? newId(),
    cardId: card.id,
    counterparty,
    categoryId: category.id,
    amount: input.amount,
    installments: n,
    firstInstallment: first,
    purchaseDate: input.purchaseDate,
    invoice,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  }
  // A antecipação continua valendo enquanto ainda cair dentro das parcelas.
  if (current?.anticipated && current.anticipated >= invoice && current.anticipated < addMonths(invoice, n - 1)) purchase.anticipated = current.anticipated
  const note = cleanNote(input.note)
  if (note) purchase.note = note

  // Sem mudar o calendário da compra (cartão, data, fatura, parcelas), as que já venceram não mudam:
  // trocar a observação de uma compra antiga não pode mexer no que já foi pago.
  const sameSchedule =
    current !== undefined &&
    current.cardId === card.id &&
    current.purchaseDate === purchase.purchaseDate &&
    current.invoice === invoice &&
    current.installments === n &&
    current.firstInstallment === first &&
    current.anticipated === purchase.anticipated
  const parcels = buildInstallments(purchase, card, current ? purchaseInstallments(state, purchase.id) : [], now, sameSchedule ? todayISO(new Date(now)) : undefined)
  const transactions = withInstallments(state.transactions, purchase.id, parcels)
  assertTransactionCeiling(state, transactions)
  const purchases = current ? state.purchases.map((p) => (p.id === purchase.id ? purchase : p)) : [...state.purchases, purchase]
  return [{ ...state, purchases, transactions }, purchase]
}

export function deletePurchase(state: DataState, id: ID): [DataState, PurchaseSnapshot] {
  findIndex(state.purchases, id)
  const snap = snapshotPurchase(state, id)
  return [{ ...state, purchases: state.purchases.filter((p) => p.id !== id), transactions: state.transactions.filter((t) => t.purchaseId !== id) }, snap]
}

/**
 * Antecipa as parcelas que ainda não venceram para a fatura `month` (padrão: a aberta): elas
 * passam a vencer junto com ela, e o limite volta quando essa fatura é paga.
 */
export function anticipatePurchase(state: DataState, id: ID, today: ISODate, month?: MonthKey, now = nowISO()): [DataState, PurchaseSnapshot] {
  const purchase = state.purchases[findIndex(state.purchases, id)]
  const card = state.cards.find((c) => c.id === purchase.cardId)
  if (!card) throw new DataError('invalid', 'cardId')
  const target = month ?? openInvoice(card, today)
  const last = installmentInvoice(purchase, purchase.installments)
  if (!isMonth(target) || target < purchase.invoice || last <= target) throw new DataError('invalid', 'anticipated')
  const snap = snapshotPurchase(state, id)
  const next: CardPurchase = { ...purchase, anticipated: target, updatedAt: now }
  const parcels = buildInstallments(next, card, purchaseInstallments(state, id), now)
  return [{ ...state, purchases: state.purchases.map((p) => (p.id === id ? next : p)), transactions: withInstallments(state.transactions, id, parcels) }, snap]
}

/**
 * Dá para antecipar: ainda há parcelas em faturas depois da aberta, e a compra já começou (a primeira
 * fatura dela não vem depois da aberta). São as mesmas contas de `anticipatePurchase`: antes, o menu
 * oferecia antecipar uma compra que começa numa fatura futura, e a ação dizia que não havia parcelas.
 */
export function canAnticipate(purchase: CardPurchase, card: Days, today: ISODate): boolean {
  const target = openInvoice(card, today)
  return target >= purchase.invoice && installmentInvoice(purchase, purchase.installments) > target
}

// ---------------------------------------------------------------- leitura

export interface Invoice {
  month: MonthKey
  status: InvoiceStatus
  closing: ISODate
  due: ISODate
  total: number
  items: Transaction[]
  /**
   * A segunda fatura do mesmo mês: depois de trocar o vencimento, a parte já paga (ou a que ainda vai
   * vencer) de um mês fica separada. A tela a identifica pelo mês e pela situação.
   */
  extra?: true
}

/** As parcelas do cartão, por fatura (mês do vencimento), da mais antiga à mais nova. A aberta sempre aparece. */
export function cardInvoices(state: Pick<DataState, 'purchases' | 'transactions'>, card: Card, today: ISODate): Invoice[] {
  const ofCard = new Set(state.purchases.filter((p) => p.cardId === card.id).map((p) => p.id))
  const byMonth = new Map<MonthKey, Transaction[]>()
  for (const t of state.transactions) {
    if (!t.purchaseId || !ofCard.has(t.purchaseId)) continue
    const month = t.date.slice(0, 7)
    const list = byMonth.get(month)
    if (list) list.push(t)
    else byMonth.set(month, [t])
  }
  const open = openInvoice(card, today)
  if (!byMonth.has(open)) byMonth.set(open, [])
  return [...byMonth.keys()].sort().flatMap((month) => {
    const items = byMonth.get(month)!.sort((a, b) => b.amount - a.amount || a.counterparty.localeCompare(b.counterparty))
    const status = invoiceStatus(card, month, today)
    const due = invoiceDueDate(card, month)
    const invoice = (list: Transaction[], s: InvoiceStatus, date: ISODate, extra = false): Invoice => ({
      month,
      status: s,
      closing: invoiceClosingDate(card, month),
      due: date,
      total: list.reduce((sum, t) => sum + t.amount, 0),
      items: list,
      ...(extra ? { extra: true as const } : {}),
    })
    // Depois de trocar o vencimento do cartão, um mês pode ter uma parcela que já venceu (paga) e
    // outra que ainda vai vencer: cada uma fica na sua fatura, para a paga não voltar a ser cobrada
    // nem prender o limite.
    const paid = items.filter((t) => t.date < today)
    const toCome = items.filter((t) => t.date >= today)
    if (status === 'paid') {
      if (!toCome.length) return [invoice(items, 'paid', due)]
      const firstToCome = toCome.reduce((min, t) => (t.date < min ? t.date : min), toCome[0].date)
      return paid.length ? [invoice(paid, 'paid', due), invoice(toCome, 'closed', firstToCome, true)] : [invoice(toCome, 'closed', firstToCome)]
    }
    if (!paid.length) return [invoice(items, status, due)]
    const lastPaid = paid.reduce((max, t) => (t.date > max ? t.date : max), paid[0].date)
    if (!toCome.length && month !== open) return [invoice(paid, 'paid', lastPaid)]
    return [invoice(paid, 'paid', lastPaid, true), invoice(toCome, status, due)]
  })
}

export interface PurchaseProgress {
  purchase: CardPurchase
  /** Parcelas pagas (antes do Lume e as que já venceram). */
  paid: number
  /** A próxima a vencer. Ausente: quitada. */
  next?: Transaction
  /** Quantas faltam, contando a próxima. */
  left: number
  /** Quanto falta pagar. */
  remaining: number
  /** Fatura da última parcela. */
  lastInvoice: MonthKey
  done: boolean
}

/** `parcels`: as parcelas da compra já separadas (`installmentsByPurchase`), para não percorrer os lançamentos de novo. */
export function purchaseProgress(state: Pick<DataState, 'transactions'>, purchase: CardPurchase, today: ISODate, parcels?: Transaction[]): PurchaseProgress {
  const open = (parcels ?? purchaseInstallments(state, purchase.id)).filter((t) => t.date >= today)
  return {
    purchase,
    paid: purchase.installments - open.length,
    next: open[0],
    left: open.length,
    remaining: open.reduce((sum, t) => sum + t.amount, 0),
    lastInvoice: installmentInvoice(purchase, purchase.installments),
    done: open.length === 0,
  }
}

export interface CardSummary {
  /** Soma das parcelas que ainda não venceram: o que prende o limite. */
  used: number
  /** Limite menos o usado (pode ser negativo). Sem limite cadastrado: undefined. */
  available?: number
  /** A próxima fatura a pagar (fechada ou, se não houver, a aberta). */
  next: Invoice
  /** A aberta (recebe as compras de hoje). */
  open: Invoice
  /** Compras parceladas (2 parcelas ou mais) ainda com parcelas a vencer. */
  active: PurchaseProgress[]
  /** As parceladas já quitadas. */
  done: PurchaseProgress[]
  /** Quanto falta das compras parceladas. */
  installmentsLeft: number
}

export function cardSummary(state: Pick<DataState, 'purchases' | 'transactions'>, card: Card, today: ISODate): CardSummary {
  const invoices = cardInvoices(state, card, today)
  const unpaid = invoices.filter((i) => i.status !== 'paid')
  const used = unpaid.reduce((sum, i) => sum + i.total, 0)
  const open = invoices.find((i) => i.status === 'open')!
  const parceled = state.purchases.filter((p) => p.cardId === card.id && p.installments > 1)
  const parcels = installmentsByPurchase(state, parceled.map((p) => p.id))
  const progress = parceled
    .map((p) => purchaseProgress(state, p, today, parcels.get(p.id)))
    .sort((a, b) => (a.next?.date ?? '').localeCompare(b.next?.date ?? '') || b.remaining - a.remaining)
  const active = progress.filter((p) => !p.done)
  return {
    used,
    available: card.creditLimit === undefined ? undefined : card.creditLimit - used,
    next: unpaid.find((i) => i.total > 0 || i.status === 'open') ?? open,
    open,
    active,
    done: progress.filter((p) => p.done).sort((a, b) => b.lastInvoice.localeCompare(a.lastInvoice)),
    installmentsLeft: active.reduce((sum, p) => sum + p.remaining, 0),
  }
}
