// Regras de negócio dos cadastros e lançamentos. Funções puras: recebem o estado e devolvem
// um estado novo (nunca alteram o anterior). Testadas em tests/unit/model.test.ts.

import { isEntryDate } from '../lib/dates'
import { newId, nowISO } from '../lib/ids'
import { normalize } from '../lib/text'
import { en } from '../i18n/en'
import { es } from '../i18n/es'
import { pt } from '../i18n/pt'
import { BANK_CATALOG, CATEGORY_CATALOG, CATEGORY_ICONS, WALLET } from './catalog'
import { INVESTMENT_TYPE_MAP } from './investments'
import type {
  Bank,
  BankKind,
  Card,
  CardPurchase,
  Category,
  DataState,
  ID,
  Investment,
  InvestmentOperation,
  InvestmentTypeId,
  Kind,
  Language,
  PaymentMethod,
  ReportFilters,
  ReportGroupBy,
  SavedReport,
  Transaction,
  Transfer,
} from './types'
import { INVESTMENT_OPERATIONS, PAYMENT_METHODS } from './types'

/** `closed`: fatura de cartão que fechou antes da compra. */
export type DataErrorCode = 'not-found' | 'invalid' | 'in-use' | 'reassign-invalid' | 'duplicate' | 'limit' | 'closed'

export class DataError extends Error {
  constructor(
    public code: DataErrorCode,
    public field?: string,
    public count?: number,
  ) {
    super(field ? `${code}:${field}` : code)
    this.name = 'DataError'
  }
}

export const LIMITS = {
  name: 60,
  counterparty: 120,
  note: 500,
  asset: 80,
  maxAmount: 99_999_999_999_99,
  /** Quantidade de um investimento: de 0,00000001 (8 casas, a menor que a tela mostra) até abaixo
   *  de 1 quatrilhão, como o servidor (`MIN_QUANTITY` e `MAX_QUANTITY` em models.py). */
  minQuantity: 1e-8,
  maxQuantity: 1e15,
  /** Bancos e categorias por cofre: o mesmo teto do backup, para que todo cofre possa ser restaurado. */
  banks: 500,
  categories: 500,
  /** Lançamentos e operações de investimento por cofre (`MAX_ITEMS` em models.py). Conferidos aqui
   *  antes de gravar (DataError 'limit', com 'transactions' ou 'investments' em field): só no
   *  servidor, a folha dizia "salvo" e o lançamento sumia logo depois. */
  transactions: 200_000,
  investments: 100_000,
  reports: 200,
  reminders: 2000,
  reminderTitle: 60,
  cards: 50,
  purchases: 20_000,
  transfers: 100_000,
  /** Parcelas de uma compra no cartão. */
  cardInstallments: 48,
  /** Parcelas de um lembrete: até 35 anos de prestações mensais. */
  installments: 420,
  /** Texto do filtro de relatório (o mesmo teto do servidor). */
  reportText: 120,
} as const

export const BANK_KINDS: BankKind[] = ['checking', 'digital', 'savings', 'broker', 'cash', 'other']
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function emptyState(): DataState {
  return { version: 1, banks: [], categories: [], transactions: [], investments: [], reports: [], reminders: [], cards: [], purchases: [], transfers: [] }
}

/** Cadastros de fábrica: os bancos do catálogo, a Carteira (no idioma do cofre) e as categorias. */
export function createSeedData(now: string = nowISO(), language: Language = 'pt'): DataState {
  const seeds = [...BANK_CATALOG, { name: WALLET.names[language] ?? WALLET.names.pt, kind: WALLET.kind, color: WALLET.color }]
  return {
    ...emptyState(),
    banks: seeds.map((b) => ({
      id: newId(),
      name: b.name,
      code: 'code' in b ? b.code : undefined,
      kind: b.kind,
      color: b.color,
      initialBalance: 0,
      isPrimary: false,
      createdAt: now,
      updatedAt: now,
    })),
    categories: CATEGORY_CATALOG.map((c) => ({
      id: newId(),
      kind: c.kind,
      nameKey: c.key,
      icon: c.icon,
      color: c.color,
      createdAt: now,
      updatedAt: now,
    })),
  }
}

// ---------------------------------------------------------------- helpers

/** Metade de um emoji (surrogate sem o par): não é texto válido em UTF-8. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Corta em `max` caracteres como o servidor conta (pontos de código): um emoji é 1, e o corte
 * nunca o parte ao meio. Meio emoji (surrogate sozinho) não vira texto válido no servidor, que
 * recusava a gravação inteira.
 */
export function clip(text: string, max: number): string {
  const chars = Array.from(text.replace(LONE_SURROGATE, '\uFFFD'))
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('')
}

/**
 * Espaços como o servidor conta (o `strip()` do Python): além dos do JavaScript, os separadores
 * U+001C a U+001F e o U+0085. Sem eles, um nome só com U+0085 passava aqui e era recusado lá,
 * depois de o aviso dizer "salvo".
 */
const SPACES = /[\s\x1c-\x1f\x85]+/g

export function cleanText(value: string | undefined, max: number): string {
  return clip((value ?? '').replace(SPACES, ' ').trim(), max).trim()
}

export function cleanNote(value: string | undefined): string | undefined {
  const text = clip((value ?? '').trim(), LIMITS.note).trim()
  return text || undefined
}

export function assertAmount(amount: number, field = 'amount'): void {
  if (!Number.isInteger(amount) || amount <= 0 || amount > LIMITS.maxAmount) throw new DataError('invalid', field)
}

export function findIndex<T extends { id: ID }>(items: T[], id: ID): number {
  const i = items.findIndex((x) => x.id === id)
  if (i < 0) throw new DataError('not-found')
  return i
}

// ---------------------------------------------------------------- bancos

export interface BankInput {
  name: string
  code?: string
  kind: BankKind
  color: string
  initialBalance: number
  isPrimary: boolean
}

function validateBank(input: BankInput): BankInput {
  const name = cleanText(input.name, LIMITS.name)
  if (!name) throw new DataError('invalid', 'name')
  if (!BANK_KINDS.includes(input.kind)) throw new DataError('invalid', 'kind')
  if (!COLOR_RE.test(input.color)) throw new DataError('invalid', 'color')
  if (!Number.isInteger(input.initialBalance) || Math.abs(input.initialBalance) > LIMITS.maxAmount) {
    throw new DataError('invalid', 'initialBalance')
  }
  // Código COMPE sempre com 3 dígitos ("1" vira "001"). Dinheiro em espécie não tem código.
  const digits = (input.code ?? '').replace(/\D/g, '').slice(0, 3)
  const code = input.kind === 'cash' || !digits ? undefined : digits.padStart(3, '0')
  // O "-" num campo zerado guarda −0 para a tela mostrar o sinal; gravado, zero é zero (com −0 a lista
  // e a folha mostravam "−R$ 0,00" até recarregar, e o cofre tinha 0).
  const initialBalance = input.initialBalance || 0
  // Só os campos do banco: nunca espalhar `input` (ele pode trazer id: undefined e apagar o id novo).
  return { name, code, kind: input.kind, color: input.color, initialBalance, isPrimary: Boolean(input.isPrimary) }
}

/** Outro banco com o mesmo nome, sem diferença de acento ou maiúsculas ("Itau" = "Itaú"). */
export function duplicateBank(state: DataState, name: string, exceptId?: ID): Bank | undefined {
  const key = normalize(cleanText(name, LIMITS.name))
  return key ? state.banks.find((b) => b.id !== exceptId && normalize(b.name) === key) : undefined
}

function withPrimary(banks: Bank[], primaryId: ID | null): Bank[] {
  return banks.map((b) => (b.isPrimary === (b.id === primaryId) ? b : { ...b, isPrimary: b.id === primaryId }))
}

export function saveBank(state: DataState, input: BankInput & { id?: ID }, now = nowISO()): [DataState, Bank] {
  const clean = validateBank(input)
  const current = input.id ? state.banks.find((b) => b.id === input.id) : undefined
  // Nome repetido vindo de versão anterior não trava a edição: a regra vale quando o nome muda.
  const renamed = !current || normalize(current.name) !== normalize(clean.name)
  if (renamed && duplicateBank(state, clean.name, input.id)) throw new DataError('duplicate', 'name')
  if (!input.id && state.banks.length >= LIMITS.banks) throw new DataError('limit')
  let banks = [...state.banks]
  let bank: Bank
  if (input.id) {
    const i = findIndex(banks, input.id)
    bank = { ...banks[i], ...clean, updatedAt: now }
    banks[i] = bank
  } else {
    bank = { ...clean, id: newId(), createdAt: now, updatedAt: now }
    banks = [...banks, bank]
  }
  if (bank.isPrimary) banks = withPrimary(banks, bank.id)
  return [{ ...state, banks }, banks.find((b) => b.id === bank.id)!]
}

export function setPrimaryBank(state: DataState, id: ID | null): DataState {
  if (id) findIndex(state.banks, id)
  return { ...state, banks: withPrimary(state.banks, id) }
}

/** Lançamentos, operações e transferências (de ou para) do banco. */
export function bankUsage(state: DataState, id: ID): number {
  return (
    state.transactions.filter((t) => t.bankId === id).length +
    state.investments.filter((i) => i.bankId === id).length +
    (state.transfers ?? []).filter((r) => r.fromBankId === id || r.toBankId === id).length
  )
}

/** Cartões cuja fatura é paga pelo banco. */
export function bankCards(state: Pick<DataState, 'cards'>, id: ID): number {
  return state.cards.filter((c) => c.bankId === id).length
}

/** O banco está em uso (lançamentos, operações ou um cartão): excluir exige um destino. */
function bankInUse(state: DataState, id: ID): number {
  return bankUsage(state, id) + bankCards(state, id)
}

/**
 * Exclui um banco. Se ele tem lançamentos, é preciso informar para qual banco eles vão, e a
 * exclusão vira uma junção: o saldo inicial vai junto (o saldo total não muda), o destino passa
 * a ser o principal se o excluído era, e os relatórios salvos filtrados pelo excluído passam a
 * filtrar pelo destino. Sem lançamentos, o banco só sai (e o saldo inicial dele deixa de contar).
 */
export function deleteBank(state: DataState, id: ID, reassignTo?: ID, now = nowISO()): DataState {
  const bank = state.banks[findIndex(state.banks, id)]
  const usage = bankInUse(state, id)
  if (usage > 0) {
    if (!reassignTo) throw new DataError('in-use', undefined, usage)
    if (reassignTo === id || !state.banks.some((b) => b.id === reassignTo)) throw new DataError('reassign-invalid')
  }
  const target = usage > 0 ? reassignTo : undefined
  let banks = state.banks.filter((b) => b.id !== id)
  if (target) {
    banks = banks.map((b) => {
      if (b.id !== target || (bank.initialBalance === 0 && !bank.isPrimary)) return b
      const initialBalance = b.initialBalance + bank.initialBalance
      if (Math.abs(initialBalance) > LIMITS.maxAmount) throw new DataError('invalid', 'initialBalance')
      return { ...b, initialBalance, updatedAt: now }
    })
    if (bank.isPrimary) banks = withPrimary(banks, target)
  }
  const move = <T extends { bankId: ID; updatedAt: string }>(items: T[]): T[] =>
    target ? items.map((x) => (x.bankId === id ? { ...x, bankId: target, updatedAt: now } : x)) : items
  return {
    ...state,
    banks,
    transactions: move(state.transactions),
    investments: move(state.investments),
    transfers: target ? moveTransfers(state.transfers ?? [], id, target, now) : (state.transfers ?? []),
    // O cartão pago pelo banco excluído passa a ser pago pelo destino.
    cards: move(state.cards),
    // Só os relatórios que filtravam por este banco mudam (os outros continuam o mesmo objeto).
    reports: state.reports.map((r) => {
      if (!r.filters.bankIds.includes(id)) return r
      const bankIds = r.filters.bankIds.flatMap((b) => (b !== id ? [b] : target && !r.filters.bankIds.includes(target) ? [target] : []))
      return { ...r, filters: { ...r.filters, bankIds } }
    }),
  }
}

/**
 * Transferências do banco excluído passam para o destino da junção. As que eram entre os dois
 * (saque do destino para o excluído, por exemplo) viram dinheiro que não saiu do lugar e saem.
 */
function moveTransfers(transfers: Transfer[], id: ID, target: ID, now: string): Transfer[] {
  return transfers.flatMap((r) => {
    if (r.fromBankId !== id && r.toBankId !== id) return [r]
    const moved = { ...r, fromBankId: r.fromBankId === id ? target : r.fromBankId, toBankId: r.toBankId === id ? target : r.toBankId, updatedAt: now }
    return moved.fromBankId === moved.toBankId ? [] : [moved]
  })
}

/** Relatório salvo com o filtro trocado por uma exclusão (banco ou categoria): antes e depois. */
export interface ReportFilterChange {
  id: ID
  before: ID[]
  after: ID[]
}

/** Relatórios cujo filtro (`field`) mudou entre `before` e `after`. */
function reportFilterChanges(before: SavedReport[], after: SavedReport[], field: 'bankIds' | 'categoryIds'): ReportFilterChange[] {
  const next = new Map(after.map((r) => [r.id, r]))
  return before.flatMap((r) => {
    const changed = next.get(r.id)
    return changed && changed !== r ? [{ id: r.id, before: r.filters[field], after: changed.filters[field] }] : []
  })
}

/** Volta o filtro dos relatórios que ninguém mudou depois da exclusão. */
function revertReportFilters(reports: SavedReport[], changes: ReportFilterChange[], field: 'bankIds' | 'categoryIds'): SavedReport[] {
  if (!changes.length) return reports
  const byId = new Map(changes.map((c) => [c.id, c]))
  const same = (a: ID[], b: ID[]) => a.length === b.length && a.every((x, i) => x === b[i])
  return reports.map((r) => {
    const change = byId.get(r.id)
    return change && same(r.filters[field], change.after) ? { ...r, filters: { ...r.filters, [field]: change.before } } : r
  })
}

/**
 * Devolve ao dono os registros que uma junção moveu para `target`. Os que não mudaram depois
 * voltam exatamente como eram; os editados voltam com a edição; os que a pessoa mudou de lugar
 * ficam onde ela pôs.
 */
function moveBack<K extends 'bankId' | 'categoryId', T extends { id: ID; updatedAt: string } & Record<K, ID>>(
  items: T[],
  originals: T[],
  field: K,
  target: ID | undefined,
  owner: ID,
  movedAt: string,
  now: string,
): T[] {
  if (!originals.length || !target) return items
  const original = new Map(originals.map((x) => [x.id, x]))
  return items.map((x) => {
    const before = original.get(x.id)
    if (!before || x[field] !== target) return x
    return x.updatedAt === movedAt ? before : { ...x, [field]: owner, updatedAt: now }
  })
}

/**
 * O que uma exclusão de banco mudou, para o "Desfazer" pôr de volta só isso, mesmo depois de
 * outras gravações (outra exclusão ou um lançamento novo no meio não atrapalham).
 */
export interface BankDeletion {
  /** O banco como era. */
  bank: Bank
  /** Para onde foram os lançamentos e as operações (junção). */
  target?: ID
  /** Como eram os lançamentos e as operações movidos, antes da junção. */
  transactions: Transaction[]
  investments: Investment[]
  /** Transferências movidas para o destino ou tiradas (as que ficariam do destino para ele mesmo). */
  transfers?: Transfer[]
  /** Cartões que passaram a ser pagos pelo destino. */
  cards: Card[]
  /** Quando foram movidos: se continuam iguais, voltam exatamente como eram. */
  movedAt: string
  /** Relatórios salvos com o filtro trocado. */
  reports: ReportFilterChange[]
  /** Saldo inicial somado ao destino na junção. */
  targetInitial: number
  /** O destino como era antes da junção: se não mudou depois, volta exatamente assim. */
  targetBefore?: Bank
  /** O destino virou o principal por causa da junção. */
  targetBecamePrimary: boolean
}

/** `deleteBank` e o que ela mudou, para o "Desfazer" (veja `restoreBank`). */
export function deleteBankUndoable(state: DataState, id: ID, reassignTo?: ID, now = nowISO()): [DataState, BankDeletion] {
  const next = deleteBank(state, id, reassignTo, now)
  const bank = state.banks.find((b) => b.id === id)!
  const target = bankInUse(state, id) > 0 ? reassignTo : undefined
  const deletion: BankDeletion = {
    bank,
    target,
    transactions: target ? state.transactions.filter((t) => t.bankId === id) : [],
    investments: target ? state.investments.filter((i) => i.bankId === id) : [],
    transfers: target ? (state.transfers ?? []).filter((r) => r.fromBankId === id || r.toBankId === id) : [],
    cards: target ? state.cards.filter((c) => c.bankId === id) : [],
    movedAt: now,
    reports: reportFilterChanges(state.reports, next.reports, 'bankIds'),
    targetInitial: target ? bank.initialBalance : 0,
    targetBecamePrimary: Boolean(target && bank.isPrimary),
    targetBefore: target ? state.banks.find((b) => b.id === target) : undefined,
  }
  return [next, deletion]
}

/**
 * "Desfazer" de uma exclusão de banco: o banco volta como era, e só o que a exclusão mudou é
 * revertido. Lançamentos movidos que continuam no destino voltam (os que não mudaram depois
 * voltam exatamente como eram); o saldo inicial sai do destino; o principal volta se o destino
 * ainda é o principal por causa da junção (ou se não há principal); os relatórios voltam ao
 * filtro de antes, se ninguém mexeu neles. O que foi mudado depois de outro jeito fica como está.
 */
export function restoreBank(state: DataState, d: BankDeletion, now = nowISO()): DataState {
  if (state.banks.some((b) => b.id === d.bank.id)) throw new DataError('invalid', 'id')
  // Um banco criado depois com o mesmo nome: voltar criaria dois iguais.
  if (duplicateBank(state, d.bank.name)) throw new DataError('duplicate', 'name')
  if (state.banks.length >= LIMITS.banks) throw new DataError('limit')
  const target = d.target ? state.banks.find((b) => b.id === d.target) : undefined
  // O destino da junção foi excluído depois (outra junção levou o saldo inicial e os lançamentos
  // dele para um terceiro banco): não dá para saber o que voltar. Antes, o banco voltava com o saldo
  // inicial, que continuava somado no terceiro, e o saldo total crescia sem aviso.
  if (d.target && !target) throw new DataError('invalid', 'target')
  const primaryNow = state.banks.find((b) => b.isPrimary)
  const primary = d.bank.isPrimary && (!primaryNow || (d.targetBecamePrimary && primaryNow.id === target?.id))
  let banks = state.banks.map((b) => {
    if (b.id !== target?.id) return b
    // O destino não mudou depois da junção: volta exatamente como era (inclusive o principal,
    // que withPrimary acerta logo abaixo).
    if (d.targetBefore && b.updatedAt === d.movedAt && b.initialBalance === d.targetBefore.initialBalance + d.targetInitial) {
      return { ...d.targetBefore, isPrimary: b.isPrimary }
    }
    return d.targetInitial === 0 ? b : { ...b, initialBalance: b.initialBalance - d.targetInitial, updatedAt: now }
  })
  const restored = primary === d.bank.isPrimary ? d.bank : { ...d.bank, isPrimary: primary, updatedAt: now }
  banks = [...banks, restored]
  if (primary) banks = withPrimary(banks, d.bank.id)
  return {
    ...state,
    banks,
    transactions: moveBack(state.transactions, d.transactions, 'bankId', target?.id, d.bank.id, d.movedAt, now),
    investments: moveBack(state.investments, d.investments, 'bankId', target?.id, d.bank.id, d.movedAt, now),
    transfers: restoreTransfers(state.transfers ?? [], d, new Set(banks.map((b) => b.id))),
    // Exclusão gravada antes da v1.2.0 (aviso ainda na tela) não traz `cards`.
    cards: moveBack(state.cards, d.cards ?? [], 'bankId', target?.id, d.bank.id, d.movedAt, now),
    reports: revertReportFilters(state.reports, d.reports, 'bankIds'),
  }
}

/**
 * "Desfazer" da junção nas transferências: as movidas que ninguém mexeu depois voltam como eram, e
 * as que saíram (ficariam do destino para ele mesmo) voltam, se os dois bancos existem. As editadas
 * ou excluídas depois ficam como estão.
 */
function restoreTransfers(transfers: Transfer[], d: BankDeletion, banks: Set<ID>): Transfer[] {
  const originals = d.transfers ?? []
  if (!originals.length || !d.target) return transfers
  const original = new Map(originals.map((r) => [r.id, r]))
  const present = new Set(transfers.map((r) => r.id))
  const back = transfers.map((r) => (original.has(r.id) && r.updatedAt === d.movedAt ? original.get(r.id)! : r))
  // As que a junção tirou (eram entre o excluído e o destino) voltam; as movidas que a pessoa
  // excluiu depois, não.
  const between = (r: Transfer) => (r.fromBankId === d.bank.id && r.toBankId === d.target) || (r.fromBankId === d.target && r.toBankId === d.bank.id)
  const removed = originals.filter((r) => between(r) && !present.has(r.id) && banks.has(r.fromBankId) && banks.has(r.toBankId))
  return removed.length ? [...back, ...removed] : back
}

export function primaryBank(state: DataState): Bank | undefined {
  return state.banks.find((b) => b.isPrimary)
}

// ---------------------------------------------------------------- categorias

export interface CategoryInput {
  kind: Kind
  name: string
  icon: string
  color: string
  /** Categoria que veio com o app e não foi renomeada: continua traduzida pelo idioma. */
  keepTranslation?: boolean
}

/** Nomes com que a categoria aparece: o dado pela pessoa ou, se veio com o app, o do catálogo em cada idioma. */
function categoryNames(category: Pick<Category, 'name' | 'nameKey'>): string[] {
  if (category.name) return [category.name]
  if (!category.nameKey) return []
  return [pt, en, es].map((d) => (d.categoryNames as Record<string, string | undefined>)[category.nameKey!]).filter((n): n is string => Boolean(n))
}

/**
 * Outra categoria do mesmo tipo com esse nome, sem diferença de acento ou maiúsculas. As que vieram
 * com o app contam pelo nome em qualquer idioma: "Groceries" repete "Mercado".
 */
export function duplicateCategory(state: DataState, kind: Kind, name: string, exceptId?: ID): Category | undefined {
  const key = normalize(cleanText(name, LIMITS.name))
  if (!key) return undefined
  return state.categories.find((c) => c.id !== exceptId && c.kind === kind && categoryNames(c).some((n) => normalize(n) === key))
}

const ICON_SET: ReadonlySet<string> = new Set(CATEGORY_ICONS)

export function saveCategory(state: DataState, input: CategoryInput & { id?: ID }, now = nowISO()): [DataState, Category] {
  const name = cleanText(input.name, LIMITS.name)
  if (!name) throw new DataError('invalid', 'name')
  if (input.kind !== 'expense' && input.kind !== 'income') throw new DataError('invalid', 'kind')
  if (!COLOR_RE.test(input.color)) throw new DataError('invalid', 'color')
  const categories = [...state.categories]
  const i = input.id ? findIndex(categories, input.id) : -1
  const current = i >= 0 ? categories[i] : undefined
  // Ícone fora da grade só vale se já era o da categoria (cofre de versão anterior).
  if (!ICON_SET.has(input.icon) && input.icon !== current?.icon) throw new DataError('invalid', 'icon')
  // A regra de nome repetido vale quando o nome (ou o tipo) muda: cofres antigos continuam editáveis.
  const unchanged = current && current.kind === input.kind && categoryNames(current).some((n) => normalize(n) === normalize(name))
  if (!unchanged && duplicateCategory(state, input.kind, name, input.id)) throw new DataError('duplicate', 'name')
  if (!current && state.categories.length >= LIMITS.categories) throw new DataError('limit')
  let category: Category
  if (current) {
    if (current.kind !== input.kind && categoryInUse(state, current.id) > 0) throw new DataError('in-use', 'kind')
    category = { ...current, kind: input.kind, name, icon: input.icon, color: input.color, updatedAt: now }
    if (input.keepTranslation && current.nameKey) delete category.name
    categories[i] = category
  } else {
    category = { id: newId(), kind: input.kind, name, icon: input.icon, color: input.color, createdAt: now, updatedAt: now }
    categories.push(category)
  }
  return [{ ...state, categories }, category]
}

export function categoryUsage(state: DataState, id: ID): number {
  return state.transactions.filter((t) => t.categoryId === id).length
}

/** Em uso por lançamentos ou por uma compra no cartão (as parcelas já são lançamentos). */
function categoryInUse(state: DataState, id: ID): number {
  return categoryUsage(state, id) + state.purchases.filter((p) => p.categoryId === id).length
}

/**
 * Exclui uma categoria. Se ela tem lançamentos, é preciso informar outra do mesmo tipo para
 * recebê-los; os relatórios salvos filtrados pela excluída passam a filtrar a escolhida.
 */
export function deleteCategory(state: DataState, id: ID, reassignTo?: ID, now = nowISO()): DataState {
  const category = state.categories[findIndex(state.categories, id)]
  const usage = categoryInUse(state, id)
  if (usage > 0) {
    if (!reassignTo) throw new DataError('in-use', undefined, usage)
    const target = state.categories.find((c) => c.id === reassignTo)
    if (!target || target.id === id || target.kind !== category.kind) throw new DataError('reassign-invalid')
  }
  const target = usage > 0 ? reassignTo : undefined
  return {
    ...state,
    categories: state.categories.filter((c) => c.id !== id),
    transactions: target ? state.transactions.map((t) => (t.categoryId === id ? { ...t, categoryId: target, updatedAt: now } : t)) : state.transactions,
    purchases: target ? state.purchases.map((p) => (p.categoryId === id ? { ...p, categoryId: target, updatedAt: now } : p)) : state.purchases,
    // Só os relatórios que filtravam esta categoria mudam (os outros continuam o mesmo objeto).
    reports: state.reports.map((r) => {
      if (!r.filters.categoryIds.includes(id)) return r
      const categoryIds = r.filters.categoryIds.flatMap((c) => (c !== id ? [c] : target && !r.filters.categoryIds.includes(target) ? [target] : []))
      return { ...r, filters: { ...r.filters, categoryIds } }
    }),
  }
}

/**
 * O que uma exclusão de categoria mudou, para o "Desfazer" pôr de volta só isso (como em Bancos),
 * mesmo com outras alterações no meio.
 */
export interface CategoryDeletion {
  category: Category
  /** Para onde foram os lançamentos (junção). */
  target?: ID
  /** Como eram os lançamentos movidos, antes da junção. */
  transactions: Transaction[]
  /** Compras no cartão movidas junto (as parcelas estão em `transactions`). */
  purchases: CardPurchase[]
  movedAt: string
  reports: ReportFilterChange[]
}

/** `deleteCategory` e o que ela mudou, para o "Desfazer" (veja `restoreCategory`). */
export function deleteCategoryUndoable(state: DataState, id: ID, reassignTo?: ID, now = nowISO()): [DataState, CategoryDeletion] {
  const next = deleteCategory(state, id, reassignTo, now)
  const target = categoryInUse(state, id) > 0 ? reassignTo : undefined
  return [
    next,
    {
      category: state.categories.find((c) => c.id === id)!,
      target,
      transactions: target ? state.transactions.filter((t) => t.categoryId === id) : [],
      purchases: target ? state.purchases.filter((p) => p.categoryId === id) : [],
      movedAt: now,
      reports: reportFilterChanges(state.reports, next.reports, 'categoryIds'),
    },
  ]
}

/**
 * "Desfazer" de uma exclusão de categoria: ela volta como era, os lançamentos movidos que
 * continuam no destino voltam (veja `moveBack`) e os relatórios voltam ao filtro de antes, se
 * ninguém mexeu neles. Recusa se outra categoria do mesmo tipo ganhou o mesmo nome, se o cofre
 * chegou ao limite ou se o destino da junção foi excluído depois.
 */
export function restoreCategory(state: DataState, d: CategoryDeletion, now = nowISO()): DataState {
  const c = d.category
  if (state.categories.some((x) => x.id === c.id)) throw new DataError('invalid', 'id')
  if (categoryNames(c).some((name) => duplicateCategory(state, c.kind, name))) throw new DataError('duplicate', 'name')
  if (state.categories.length >= LIMITS.categories) throw new DataError('limit')
  // A categoria que recebeu a junção foi excluída depois (outra junção levou os lançamentos para uma
  // terceira): recusa, como em Bancos. Antes, ela voltava vazia, dizendo que tinha voltado, e os
  // lançamentos ficavam na terceira. Desfeitas na ordem inversa, as duas voltam.
  if (d.target && !state.categories.some((x) => x.id === d.target)) throw new DataError('invalid', 'target')
  return {
    ...state,
    categories: [...state.categories, c],
    transactions: moveBack(state.transactions, d.transactions, 'categoryId', d.target, c.id, d.movedAt, now),
    purchases: moveBack(state.purchases, d.purchases ?? [], 'categoryId', d.target, c.id, d.movedAt, now),
    reports: revertReportFilters(state.reports, d.reports, 'categoryIds'),
  }
}

// ---------------------------------------------------------------- receitas e despesas

export interface TransactionInput {
  kind: Kind
  amount: number
  date: string
  bankId: ID
  categoryId: ID
  counterparty: string
  paymentMethod?: PaymentMethod
  note?: string
}

export function saveTransaction(state: DataState, input: TransactionInput & { id?: ID }, now = nowISO()): [DataState, Transaction] {
  if (!input.id && state.transactions.length >= LIMITS.transactions) throw new DataError('limit', 'transactions')
  if (input.kind !== 'expense' && input.kind !== 'income') throw new DataError('invalid', 'kind')
  assertAmount(input.amount)
  if (!isEntryDate(input.date)) throw new DataError('invalid', 'date')
  if (!state.banks.some((b) => b.id === input.bankId)) throw new DataError('invalid', 'bankId')
  const category = state.categories.find((c) => c.id === input.categoryId)
  if (!category || category.kind !== input.kind) throw new DataError('invalid', 'categoryId')
  const counterparty = cleanText(input.counterparty, LIMITS.counterparty)
  if (!counterparty) throw new DataError('invalid', 'counterparty')
  const paymentMethod = input.kind === 'expense' && input.paymentMethod && PAYMENT_METHODS.includes(input.paymentMethod) ? input.paymentMethod : undefined

  const fields = {
    kind: input.kind,
    amount: input.amount,
    date: input.date,
    bankId: input.bankId,
    categoryId: input.categoryId,
    counterparty,
    paymentMethod,
    note: cleanNote(input.note),
  }
  const transactions = [...state.transactions]
  let tx: Transaction
  if (input.id) {
    const i = findIndex(transactions, input.id)
    tx = { ...transactions[i], ...fields, updatedAt: now }
    transactions[i] = tx
  } else {
    tx = { id: newId(), ...fields, createdAt: now, updatedAt: now }
    transactions.push(tx)
  }
  return [{ ...state, transactions }, tx]
}

export function deleteTransaction(state: DataState, id: ID): DataState {
  findIndex(state.transactions, id)
  return { ...state, transactions: state.transactions.filter((t) => t.id !== id) }
}

/**
 * "Desfazer" de uma exclusão: põe de volta o mesmo registro (mesmo id, criação e valores).
 * Só ele: o "Desfazer" de um aviso antigo não mexe nas exclusões feitas depois.
 */
export function restoreTransaction(state: DataState, tx: Transaction): DataState {
  if (state.transactions.some((t) => t.id === tx.id)) throw new DataError('invalid', 'id')
  if (state.transactions.length >= LIMITS.transactions) throw new DataError('limit', 'transactions')
  if (tx.purchaseId && !state.purchases.some((p) => p.id === tx.purchaseId)) throw new DataError('invalid', 'purchaseId')
  if (!state.banks.some((b) => b.id === tx.bankId)) throw new DataError('invalid', 'bankId')
  const category = state.categories.find((c) => c.id === tx.categoryId)
  if (!category || category.kind !== tx.kind) throw new DataError('invalid', 'categoryId')
  return { ...state, transactions: [...state.transactions, tx] }
}

// ---------------------------------------------------------------- investimentos

export type InvestmentInput = Omit<Investment, 'id' | 'createdAt' | 'updatedAt'>

// CNPJ: desde 31/07/2026 as 12 primeiras posições podem ter letras (CNPJ alfanumérico); os dois
// dígitos verificadores continuam numéricos. O cálculo é o mesmo módulo 11, com cada caractere
// valendo o código ASCII menos 48 (0–9 continuam 0–9; A = 17 … Z = 42). Vale para os dois formatos.
const CNPJ_RE = /^[0-9A-Z]{2}\.?[0-9A-Z]{3}\.?[0-9A-Z]{3}\/?[0-9A-Z]{4}-?\d{2}$/

export function formatCnpj(value: string): string {
  const d = value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 14)
  return d
    .replace(/^([0-9A-Z]{2})([0-9A-Z])/, '$1.$2')
    .replace(/^([0-9A-Z]{2})\.([0-9A-Z]{3})([0-9A-Z])/, '$1.$2.$3')
    .replace(/\.([0-9A-Z]{3})([0-9A-Z])/, '.$1/$2')
    .replace(/\/([0-9A-Z]{4})([0-9A-Z])/, '/$1-$2')
}

export function isValidCnpj(value: string): boolean {
  const text = value.trim().toUpperCase()
  if (!CNPJ_RE.test(text)) return false
  const d = text.replace(/[^0-9A-Z]/g, '')
  if (/^(\d)\1{13}$/.test(d)) return false
  const digit = (i: number) => d.charCodeAt(i) - 48
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce((acc, w, i) => acc + w * digit(i), 0)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return calc(12) === digit(12) && calc(13) === digit(13)
}

function defaultAsset(type: InvestmentTypeId, input: InvestmentInput, bankName: string): string {
  if (type === 'savings') return `Poupança ${bankName}`.trim()
  if (type === 'gold') return 'Ouro'
  if (type === 'treasury' && input.treasuryTitle) {
    const label = { selic: 'Selic', ipca: 'IPCA+', prefixed: 'Prefixado', renda: 'Renda+', educa: 'Educa+' }[input.treasuryTitle]
    return `Tesouro ${label}${input.maturity ? ` ${input.maturity.slice(0, 4)}` : ''}`
  }
  const product: Partial<Record<InvestmentTypeId, string>> = {
    cdb: 'CDB',
    lci_lca: 'LCI/LCA',
    cri_cra: 'CRI/CRA',
    debenture: 'Debênture',
    pension: input.plan ? input.plan.toUpperCase() : 'Previdência',
  }
  const label = product[type]
  if (label) return `${label} ${cleanText(input.issuer, LIMITS.asset) || bankName}`.trim()
  return ''
}

/**
 * Nome com que o ativo é gravado: o digitado (ticker em maiúsculas) ou um padrão ("Tesouro
 * IPCA+ 2035", "CDB Nubank"). O formulário usa o mesmo nome para achar a posição em carteira.
 */
export function resolveAsset(input: Pick<InvestmentInput, 'type' | 'asset' | 'treasuryTitle' | 'maturity' | 'issuer' | 'plan'>, bankName: string): string {
  const meta = INVESTMENT_TYPE_MAP[input.type]
  const typed = meta.fields.includes('asset') ? cleanText(input.asset, LIMITS.asset) : ''
  return (meta.assetLabel === 'ticker' ? typed.toUpperCase() : typed) || defaultAsset(input.type, input as InvestmentInput, bankName)
}

export function saveInvestment(state: DataState, input: InvestmentInput & { id?: ID }, now = nowISO()): [DataState, Investment] {
  if (!input.id && state.investments.length >= LIMITS.investments) throw new DataError('limit', 'investments')
  const meta = INVESTMENT_TYPE_MAP[input.type]
  if (!meta) throw new DataError('invalid', 'type')
  if (!INVESTMENT_OPERATIONS.includes(input.operation as InvestmentOperation)) throw new DataError('invalid', 'operation')
  assertAmount(input.amount)
  if (!isEntryDate(input.date)) throw new DataError('invalid', 'date')
  const bank = state.banks.find((b) => b.id === input.bankId)
  if (!bank) throw new DataError('invalid', 'bankId')

  const allowed = new Set(meta.fields)
  if (input.type === 'treasury' && !input.treasuryTitle) throw new DataError('invalid', 'treasuryTitle')
  const finalAsset = resolveAsset(input, bank.name)
  if (!finalAsset) throw new DataError('invalid', 'asset')

  const pick = <K extends keyof InvestmentInput>(key: K): InvestmentInput[K] | undefined =>
    allowed.has(key as never) ? input[key] : undefined
  const isEarning = input.operation === 'earning'
  // Só o que este tipo e esta operação gravam é conferido: o que ficou num campo que o formulário
  // escondeu (taxas ou CNPJ de outro tipo, quantidade no rendimento) não é gravado e não pode
  // barrar a gravação com um erro que a pessoa não vê.
  const quantity = isEarning ? undefined : pick('quantity')
  const unitPrice = isEarning ? undefined : pick('unitPrice')
  const fees = isEarning ? undefined : pick('fees')
  const taxWithheld = isEarning ? input.taxWithheld : undefined
  const maturity = pick('maturity')
  const issuerCnpj = pick('issuerCnpj')

  // Fora da faixa do servidor, a gravação seria recusada lá depois de o aviso dizer "salvo".
  if (quantity !== undefined && (!Number.isFinite(quantity) || quantity < LIMITS.minQuantity || quantity >= LIMITS.maxQuantity)) {
    throw new DataError('invalid', 'quantity')
  }
  if (unitPrice !== undefined && (!Number.isInteger(unitPrice) || unitPrice < 0)) throw new DataError('invalid', 'unitPrice')
  if (fees !== undefined && (!Number.isInteger(fees) || fees < 0)) throw new DataError('invalid', 'fees')
  if (taxWithheld !== undefined && (!Number.isInteger(taxWithheld) || taxWithheld < 0)) throw new DataError('invalid', 'taxWithheld')
  if (maturity !== undefined && maturity !== '' && !isEntryDate(maturity)) throw new DataError('invalid', 'maturity')
  if (issuerCnpj && !isValidCnpj(issuerCnpj)) throw new DataError('invalid', 'issuerCnpj')
  if (meta.quantityBased && !isEarning && (quantity === undefined || quantity <= 0)) {
    throw new DataError('invalid', 'quantity')
  }
  // Taxas da aplicação estão dentro do valor; IR retido sai do rendimento. O servidor confere o mesmo.
  if (input.operation === 'contribution' && fees && fees > input.amount) throw new DataError('invalid', 'fees')
  if (isEarning && taxWithheld && taxWithheld > input.amount) throw new DataError('invalid', 'taxWithheld')

  const fields: InvestmentInput = {
    operation: input.operation,
    type: input.type,
    amount: input.amount,
    date: input.date,
    bankId: input.bankId,
    asset: finalAsset,
    quantity,
    unitPrice,
    fees: fees || undefined,
    issuer: cleanText(pick('issuer') as string | undefined, LIMITS.asset) || undefined,
    issuerCnpj: issuerCnpj ? formatCnpj(issuerCnpj) : undefined,
    indexer: pick('indexer'),
    rate: cleanText(pick('rate') as string | undefined, 30) || undefined,
    maturity: maturity || undefined,
    dailyLiquidity: pick('dailyLiquidity') ? true : undefined,
    incentivized: pick('incentivized') ? true : undefined,
    fixedIncomeEtf: pick('fixedIncomeEtf') ? true : undefined,
    fundClass: pick('fundClass'),
    plan: pick('plan'),
    cryptoClass: pick('cryptoClass'),
    treasuryTitle: pick('treasuryTitle'),
    earningKind: isEarning ? input.earningKind ?? 'other' : undefined,
    taxWithheld: taxWithheld || undefined,
    note: cleanNote(input.note),
  }
  for (const key of Object.keys(fields) as (keyof InvestmentInput)[]) {
    if (fields[key] === undefined) delete fields[key]
  }

  const investments = [...state.investments]
  let inv: Investment
  if (input.id) {
    const i = findIndex(investments, input.id)
    inv = { id: input.id, ...fields, createdAt: investments[i].createdAt, updatedAt: now }
    investments[i] = inv
  } else {
    inv = { id: newId(), ...fields, createdAt: now, updatedAt: now }
    investments.push(inv)
  }
  return [{ ...state, investments }, inv]
}

export function deleteInvestment(state: DataState, id: ID): DataState {
  findIndex(state.investments, id)
  return { ...state, investments: state.investments.filter((i) => i.id !== id) }
}

/** "Desfazer" da exclusão de uma operação de investimento (veja `restoreTransaction`). */
export function restoreInvestment(state: DataState, inv: Investment): DataState {
  if (state.investments.some((i) => i.id === inv.id)) throw new DataError('invalid', 'id')
  if (state.investments.length >= LIMITS.investments) throw new DataError('limit', 'investments')
  if (!state.banks.some((b) => b.id === inv.bankId)) throw new DataError('invalid', 'bankId')
  return { ...state, investments: [...state.investments, inv] }
}

// ---------------------------------------------------------------- relatórios salvos

const KINDS: readonly Kind[] = ['expense', 'income']

/**
 * Filtros de relatório limpos: datas em ordem, sem repetição, só bancos e categorias que existem
 * (o servidor recusa os que não existem) e o período relativo guardado como tal.
 */
function cleanReportFilters(state: DataState, f: ReportFilters): ReportFilters {
  if ((f.from && !isEntryDate(f.from)) || (f.to && !isEntryDate(f.to)) || (f.from && f.to && f.from > f.to)) {
    throw new DataError('invalid', 'period')
  }
  const banks = new Set(state.banks.map((b) => b.id))
  const categories = new Set(state.categories.map((c) => c.id))
  const text = cleanText(f.text, LIMITS.reportText)
  const out: ReportFilters = {
    from: f.from,
    to: f.to,
    kinds: [...new Set(f.kinds)].filter((k) => KINDS.includes(k)),
    categoryIds: [...new Set(f.categoryIds)].filter((id) => categories.has(id)),
    bankIds: [...new Set(f.bankIds)].filter((id) => banks.has(id)),
  }
  if (text) out.text = text
  if (f.preset) out.preset = f.preset
  if (!out.from) delete out.from
  if (!out.to) delete out.to
  return out
}

export function saveReport(
  state: DataState,
  input: { id?: ID; name: string; filters: ReportFilters; groupBy: ReportGroupBy },
  now = nowISO(),
): [DataState, SavedReport] {
  const name = cleanText(input.name, LIMITS.name)
  if (!name) throw new DataError('invalid', 'name')
  const i = input.id ? findIndex(state.reports, input.id) : -1
  if (state.reports.some((r) => r.id !== input.id && normalize(r.name) === normalize(name))) throw new DataError('duplicate', 'name')
  if (i < 0 && state.reports.length >= LIMITS.reports) throw new DataError('limit')
  const filters = cleanReportFilters(state, input.filters)
  const reports = [...state.reports]
  let report: SavedReport
  if (i >= 0) {
    report = { ...reports[i], name, filters, groupBy: input.groupBy }
    reports[i] = report
  } else {
    report = { id: newId(), name, filters, groupBy: input.groupBy, createdAt: now }
    reports.push(report)
  }
  return [{ ...state, reports }, report]
}

export function deleteReport(state: DataState, id: ID): DataState {
  return deleteReportUndoable(state, id)[0]
}

/**
 * O que a exclusão de um relatório salvo tirou, para o "Desfazer" pôr de volta só ele (como em
 * Bancos e Categorias), mesmo com outras alterações no meio.
 */
export interface ReportDeletion {
  report: SavedReport
}

export function deleteReportUndoable(state: DataState, id: ID): [DataState, ReportDeletion] {
  const index = findIndex(state.reports, id)
  return [{ ...state, reports: state.reports.filter((r) => r.id !== id) }, { report: state.reports[index] }]
}

/**
 * Põe de volta um relatório excluído, no fim da lista (como o servidor guarda: um registro que volta
 * é gravado de novo). Bancos e categorias que deixaram de existir nesse meio-tempo saem do filtro
 * (o servidor não aceita filtro com o que não existe). Recusa se outro relatório ganhou o mesmo nome
 * ou se o cofre chegou ao limite.
 */
export function restoreReport(state: DataState, d: ReportDeletion): DataState {
  const r = d.report
  if (state.reports.some((x) => x.id === r.id)) throw new DataError('invalid', 'id')
  if (state.reports.some((x) => normalize(x.name) === normalize(r.name))) throw new DataError('duplicate', 'name')
  if (state.reports.length >= LIMITS.reports) throw new DataError('limit')
  const banks = new Set(state.banks.map((b) => b.id))
  const categories = new Set(state.categories.map((c) => c.id))
  const bankIds = r.filters.bankIds.filter((id) => banks.has(id))
  const categoryIds = r.filters.categoryIds.filter((id) => categories.has(id))
  const report = bankIds.length === r.filters.bankIds.length && categoryIds.length === r.filters.categoryIds.length ? r : { ...r, filters: { ...r.filters, bankIds, categoryIds } }
  return { ...state, reports: [...state.reports, report] }
}
