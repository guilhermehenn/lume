// Abre a folha de lançamento de qualquer lugar (botão Novo, atalho N, clique numa linha).

import { useSyncExternalStore } from 'react'
import type { InvestmentInput } from '../data/model'
import { getData } from '../data/store'
import type { ID } from '../data/types'
import { openPurchase } from './cardSheets'

export type EntryKind = 'expense' | 'income' | 'investment'

export interface EntryRequest {
  kind: EntryKind
  /** Editar um lançamento existente. */
  id?: ID
  /** Valores iniciais para uma nova operação (ex.: resgate de um ativo da carteira). */
  preset?: Partial<InvestmentInput>
  /** Valores iniciais de uma despesa ou receita nova (ex.: o pagamento de um lembrete). */
  txPreset?: { amount?: number; counterparty?: string; note?: string }
  /** Pagamento de um lembrete: o lançamento salvo acerta o lembrete junto (um "Desfazer" volta os dois). */
  reminderId?: ID
}

interface State {
  open: boolean
  request: EntryRequest | null
  /** Muda a cada abertura para o formulário começar limpo. */
  seq: number
}

let state: State = { open: false, request: null, seq: 0 }
let lastKind: EntryKind = 'expense'
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function openEntry(request: EntryRequest): void {
  // Parcela de uma compra no cartão: abre a compra (editar vale para todas as parcelas).
  if (request.id && request.kind === 'expense') {
    const tx = getData().transactions.find((t) => t.id === request.id)
    if (tx?.purchaseId) {
      openPurchase({ id: tx.purchaseId, installment: tx.installment })
      return
    }
  }
  // O "N" abre o último tipo escolhido no Novo; pagar um lembrete não muda isso.
  if (!request.id && !request.reminderId) lastKind = request.kind
  state = { open: true, request, seq: state.seq + 1 }
  emit()
}

export function openNewEntry(kind?: EntryKind): void {
  openEntry({ kind: kind ?? lastKind })
}

/** A folha está aberta (não conta a que está fechando)? */
export function isEntryOpen(): boolean {
  return state.open
}

export function closeEntry(): void {
  state = { ...state, open: false }
  emit()
}

export function useEntrySheet(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
    () => state,
  )
}
