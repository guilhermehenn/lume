// Transferências entre contas (saque, depósito, Pix para a própria conta) e a Carteira, o
// dinheiro em espécie. Funções puras, testadas em tests/unit/transfers.test.ts.
//
// Uma transferência não é despesa nem receita: tira o valor de uma conta e põe na outra. Por isso
// não entra nos totais de Lançamentos nem nos Relatórios, só no saldo de cada banco.

import { isEntryDate } from '../lib/dates'
import { newId, nowISO } from '../lib/ids'
import { WALLET } from './catalog'
import { assertAmount, cleanNote, DataError, duplicateBank, findIndex, LIMITS, saveBank, saveTransaction } from './model'
import type { Bank, DataState, ID, Kind, Language, Transaction, Transfer } from './types'

export interface TransferInput {
  fromBankId: ID
  toBankId: ID
  amount: number
  date: string
  note?: string
}

function validate(state: DataState, input: TransferInput) {
  assertAmount(input.amount)
  if (!isEntryDate(input.date)) throw new DataError('invalid', 'date')
  if (!state.banks.some((b) => b.id === input.fromBankId)) throw new DataError('invalid', 'fromBankId')
  if (!state.banks.some((b) => b.id === input.toBankId)) throw new DataError('invalid', 'toBankId')
  if (input.fromBankId === input.toBankId) throw new DataError('invalid', 'toBankId')
  return { amount: input.amount, date: input.date, fromBankId: input.fromBankId, toBankId: input.toBankId, note: cleanNote(input.note) }
}

export function saveTransfer(state: DataState, input: TransferInput & { id?: ID }, now = nowISO()): [DataState, Transfer] {
  const fields = validate(state, input)
  const transfers = [...(state.transfers ?? [])]
  let transfer: Transfer
  if (input.id) {
    const i = findIndex(transfers, input.id)
    transfer = { ...transfers[i], ...fields, updatedAt: now }
    if (!fields.note) delete transfer.note
    transfers[i] = transfer
  } else {
    if (transfers.length >= LIMITS.transfers) throw new DataError('limit')
    transfer = { id: newId(), ...fields, createdAt: now, updatedAt: now }
    if (!fields.note) delete transfer.note
    transfers.push(transfer)
  }
  return [{ ...state, transfers }, transfer]
}

export function deleteTransfer(state: DataState, id: ID): DataState {
  findIndex(state.transfers ?? [], id)
  return { ...state, transfers: state.transfers.filter((r) => r.id !== id) }
}

/** "Desfazer" de uma exclusão: a mesma transferência volta (mesmo id e criação), se os bancos existem. */
export function restoreTransfer(state: DataState, transfer: Transfer): DataState {
  const transfers = state.transfers ?? []
  if (transfers.some((r) => r.id === transfer.id)) throw new DataError('invalid', 'id')
  if (!state.banks.some((b) => b.id === transfer.fromBankId)) throw new DataError('invalid', 'fromBankId')
  if (!state.banks.some((b) => b.id === transfer.toBankId)) throw new DataError('invalid', 'toBankId')
  return { ...state, transfers: [...transfers, transfer] }
}

/** Saque (banco → dinheiro em espécie), depósito (o contrário) ou transferência entre contas. */
export type TransferType = 'withdrawal' | 'deposit' | 'transfer'

export function transferType(transfer: Pick<Transfer, 'fromBankId' | 'toBankId'>, banks: Map<ID, Pick<Bank, 'kind'>>): TransferType {
  const fromCash = banks.get(transfer.fromBankId)?.kind === 'cash'
  const toCash = banks.get(transfer.toBankId)?.kind === 'cash'
  if (toCash && !fromCash) return 'withdrawal'
  if (fromCash && !toCash) return 'deposit'
  return 'transfer'
}

// ---------------------------------------------------------------- a Carteira

export const isCash = (bank: Pick<Bank, 'kind'> | undefined): boolean => bank?.kind === 'cash'

/** A carteira para o dinheiro em espécie: a escolhida, se for de dinheiro, ou a primeira que houver. */
export function cashBank(state: Pick<DataState, 'banks'>, preferId?: ID): Bank | undefined {
  const preferred = preferId ? state.banks.find((b) => b.id === preferId) : undefined
  return isCash(preferred) ? preferred : state.banks.find(isCash)
}

/**
 * Cria a Carteira num cofre que ainda não tem (de antes da v1.3.0), com o nome no idioma do cofre.
 * Se já existe um banco com esse nome (de outro tipo), usa "Carteira 2", "Carteira 3"...
 */
export function addWallet(state: DataState, language: Language = 'pt', now = nowISO()): [DataState, Bank] {
  const base = WALLET.names[language] ?? WALLET.names.pt
  let name = base
  for (let n = 2; duplicateBank(state, name); n++) name = `${base} ${n}`
  return saveBank(state, { name, kind: 'cash', color: WALLET.color, initialBalance: 0, isPrimary: false }, now)
}

/** Categoria sugerida para o que não foi anotado: "Outras despesas" ou "Outras receitas" (ou a primeira do tipo). */
export function leftoverCategory(state: Pick<DataState, 'categories'>, kind: Kind): ID | undefined {
  const key = kind === 'expense' ? 'other_expense' : 'other_income'
  return (state.categories.find((c) => c.kind === kind && c.nameKey === key) ?? state.categories.find((c) => c.kind === kind))?.id
}

export interface WalletCheckInput {
  bankId: ID
  /** O que a pessoa contou na carteira agora (centavos). */
  counted: number
  /** O que o Lume tem como saldo da carteira hoje. */
  balance: number
  categoryId: ID
  date: string
  /** Nome do lançamento ("Gasto sem anotar" / "Dinheiro sem anotar", no idioma da tela). */
  counterparty: string
  note?: string
}

/**
 * Conferir a carteira: a diferença entre o contado e o saldo do Lume vira um lançamento no dinheiro
 * (faltou: despesa "gasto sem anotar"; sobrou: receita "dinheiro sem anotar"). Sem diferença, nada muda.
 */
export function recordWalletCheck(state: DataState, input: WalletCheckInput, now = nowISO()): [DataState, Transaction | undefined] {
  if (!Number.isInteger(input.counted) || input.counted < 0 || input.counted > LIMITS.maxAmount) throw new DataError('invalid', 'counted')
  if (!isCash(state.banks.find((b) => b.id === input.bankId))) throw new DataError('invalid', 'bankId')
  const difference = input.counted - input.balance
  if (difference === 0) return [state, undefined]
  const kind: Kind = difference < 0 ? 'expense' : 'income'
  return saveTransaction(
    state,
    {
      kind,
      amount: Math.abs(difference),
      date: input.date,
      bankId: input.bankId,
      categoryId: input.categoryId,
      counterparty: input.counterparty,
      paymentMethod: kind === 'expense' ? 'cash' : undefined,
      note: input.note,
    },
    now,
  )
}
