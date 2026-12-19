// Abre as folhas de cartão e de compra no cartão de qualquer lugar (menu Novo, tela de Cartões,
// Lançamentos, folha de despesa).

import { useSyncExternalStore } from 'react'
import type { ID } from '../data/types'

export interface CardRequest {
  /** Editar um cartão existente. */
  id?: ID
}

export interface PurchaseRequest {
  /** Editar uma compra existente. */
  id?: ID
  /** Parcela aberta em Lançamentos (a folha diz qual foi). */
  installment?: number
  /** Cartão já escolhido (a tela de um cartão). */
  cardId?: ID
  /** O que já foi digitado na folha de despesa ("Lançar no cartão"). */
  preset?: { amount?: number; counterparty?: string; categoryId?: ID; date?: string; note?: string }
}

interface State<T> {
  open: boolean
  request: T | null
  /** Muda a cada abertura para o formulário começar limpo. */
  seq: number
}

/** Uma folha que abre de qualquer lugar: quem abre passa o pedido; a folha lê com `use`. */
export function createSheet<T>() {
  let state: State<T> = { open: false, request: null, seq: 0 }
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((l) => l())
  return {
    open(request: T) {
      state = { open: true, request, seq: state.seq + 1 }
      emit()
    },
    close() {
      state = { ...state, open: false }
      emit()
    },
    use(): State<T> {
      return useSyncExternalStore(
        (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
        () => state,
        () => state,
      )
    },
  }
}

const cardSheet = createSheet<CardRequest>()
const purchaseSheet = createSheet<PurchaseRequest>()

export const openCard = (request: CardRequest = {}) => cardSheet.open(request)
export const closeCard = () => cardSheet.close()
export const useCardSheet = () => cardSheet.use()

export const openPurchase = (request: PurchaseRequest = {}) => purchaseSheet.open(request)
export const closePurchase = () => purchaseSheet.close()
export const usePurchaseSheet = () => purchaseSheet.use()
