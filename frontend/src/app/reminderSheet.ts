// Abre a folha de lembrete de qualquer lugar (menu Novo, tela de Lembretes, Início).

import { useSyncExternalStore } from 'react'
import type { ID, Kind } from '../data/types'

export interface ReminderRequest {
  /** Editar um lembrete existente. */
  id?: ID
  /** Tipo de um lembrete novo (a tela filtrada em "A receber" já abre em receber). */
  kind?: Kind
}

interface State {
  open: boolean
  request: ReminderRequest | null
  /** Muda a cada abertura para o formulário começar limpo. */
  seq: number
}

let state: State = { open: false, request: null, seq: 0 }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function openReminder(request: ReminderRequest = {}): void {
  state = { open: true, request, seq: state.seq + 1 }
  emit()
}

export function closeReminder(): void {
  state = { ...state, open: false }
  emit()
}

export function useReminderSheet(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
    () => state,
  )
}
