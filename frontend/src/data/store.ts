// Estado do cofre aberto. Os dados ficam no SQLite do cofre (no back-end); aqui fica uma cópia em
// memória que a tela lê com useData()/useSettings(). Cada ação usa as regras puras de model.ts,
// atualiza a tela na hora e manda ao servidor só o que mudou (sync.ts), em ordem.

import { useSyncExternalStore } from 'react'
import { ApiError, setVaultHeader } from '../api/client'
import { vaultApi, type VaultSettings } from '../api/vault'
import * as model from './model'
import { readBackup, type ParsedBackup } from './backup'
import * as reminders from './reminders'
import * as cards from './cards'
import * as transfers from './transfers'
import { todayISO } from '../lib/dates'
import { readPrefs, writePrefs } from './prefs'
import { createSampleData } from './sample'
import { diff, emptyPending, fitsKeepalive, isEmpty, merge, rebase, toPayload, type Checkpoint, type Pending } from './sync'
import type { Bank, Card, CardPurchase, DataState, ID, Investment, Reminder, Settings, Transaction, Transfer } from './types'

export function defaultSettings(): Settings {
  const prefs = readPrefs()
  return { language: prefs.language, currency: 'BRL', theme: prefs.theme, hideValues: false, onboardingDone: false, emailCopies: false }
}

/** idle: tudo salvo · saving: gravando · offline: sem resposta do Lume, tentando de novo. */
export type SyncStatus = 'idle' | 'saving' | 'offline'

export interface Snapshot {
  data: DataState
  settings: Settings
  vaultId: string | null
  sync: SyncStatus
}

/** conflict: outra janela mudou os dados e as suas alterações foram aplicadas por cima.
 *  save-failed: o servidor recusou uma alteração; os dados voltaram ao que está salvo. */
export type StoreErrorCode = 'save-failed' | 'swap-storage' | 'conflict' | 'offline' | 'online' | 'storage' | 'storage-ok'

let snapshot: Snapshot = { data: model.emptyState(), settings: defaultSettings(), vaultId: null, sync: 'idle' }
let revision = 0
let pending: Pending = emptyPending()
let pendingSettings: Partial<VaultSettings> = {}
let flushing = false
/** Sessão perdida: guarda as alterações até entrar de novo no mesmo cofre. */
let paused = false
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryDelay = 0
let conflictsInARow = 0
/** O servidor não conseguiu gravar no disco (cheio, arquivo travado): as alterações esperam aqui. */
let storageTrouble = false
/**
 * Idioma, tema, moeda... que vêm com um backup: só valem depois que os dados dele forem gravados.
 * Se a gravação falhar (sem a cópia do cofre, por exemplo), nada muda, nem o idioma.
 */
let swapSettings: { swap: DataSwap; patch: Partial<Settings>; applied: boolean } | null = null

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

const errorListeners = new Set<(code: StoreErrorCode) => void>()
export function onStoreError(listener: (code: StoreErrorCode) => void): () => void {
  errorListeners.add(listener)
  return () => errorListeners.delete(listener)
}
const notify = (code: StoreErrorCode) => errorListeners.forEach((l) => l(code))

/**
 * Cada troca de tudo (e cada "Desfazer" dela) ganha um número, na ordem em que entra; a tela pega o
 * da sua (`lastSwap`) e, depois de gravar, pergunta o que houve com ele (`swapOutcome`). Por
 * número, e não por um contador de recusas: com duas trocas seguidas e só a segunda recusada, a
 * primeira (gravada) perdia o aviso com o "Desfazer".
 */
let swapSerial = 0
/** Números das trocas que estão em `pending` (ainda não mandadas). */
let pendingSwaps: number[] = []
const swapResults = new Map<number, 'saved' | 'rejected'>()

/** O número da troca mais recente. */
export function lastSwap(): number {
  return swapSerial
}

/** Gravada, recusada ou ainda esperando (sem conexão, sessão vencida, outro cofre aberto). */
export function swapOutcome(serial: number): 'saved' | 'rejected' | 'pending' {
  return swapResults.get(serial) ?? 'pending'
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const getData = (): DataState => snapshot.data
export const getSettings = (): Settings => snapshot.settings
const getSync = (): SyncStatus => snapshot.sync

export function useData(): DataState {
  return useSyncExternalStore(subscribe, getData, getData)
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings)
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, getSync, getSync)
}

/** Há algo ainda não confirmado pelo servidor? */
export function hasUnsaved(): boolean {
  return flushing || !isEmpty(pending) || Object.keys(pendingSettings).length > 0
}

function setSync(sync: SyncStatus) {
  if (snapshot.sync === sync) return
  snapshot = { ...snapshot, sync }
  emit()
}

// ---------------------------------------------------------------- outras abas

/**
 * `settings-patch`: só o que mudou. Mandar as configurações inteiras (o antigo `settings`, que
 * ainda é aceito de uma aba aberta antes de atualizar o Lume) desfazia o que outra aba mudou no
 * mesmo instante: a aba A ocultava os valores, a B trocava o tema e as duas voltavam a mostrar
 * os valores, com o cofre gravado como ocultos. Um tipo novo, e não o mesmo com menos campos: uma
 * aba antiga trocaria as configurações dela pelo pedaço.
 */
type Message =
  | { type: 'changed'; vaultId: string; revision: number }
  | { type: 'settings'; vaultId: string; settings: Settings }
  | { type: 'settings-patch'; vaultId: string; patch: Partial<Settings> }

// Só no navegador (nos testes em Node um canal aberto impediria o processo de terminar).
const channel: BroadcastChannel | null = typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lume.vault')
function broadcast(message: Message) {
  try {
    channel?.postMessage(message)
  } catch {
    /* canal fechado */
  }
}

channel?.addEventListener('message', (event: MessageEvent<Message>) => {
  const message = event.data
  if (!message || message.vaultId !== snapshot.vaultId) return
  if (message.type === 'settings' || message.type === 'settings-patch') {
    const settings = message.type === 'settings' ? { ...message.settings } : { ...snapshot.settings, ...message.patch }
    snapshot = { ...snapshot, settings }
    writePrefs({ language: settings.language, theme: settings.theme })
    emit()
  } else if (message.type === 'changed' && message.revision > revision && !hasUnsaved()) {
    void reloadData()
  }
})

// ---------------------------------------------------------------- abrir e fechar o cofre

function fromServerSettings(s: VaultSettings): Settings {
  return { ...defaultSettings(), ...s }
}

/** Abre um cofre com os dados vindos do servidor (descarta o que havia na memória). */
export function hydrate(vaultId: string, data: DataState, rev: number, settings: VaultSettings): void {
  clearTimeout(retryTimer)
  revision = rev
  pending = emptyPending()
  pendingSwaps = []
  pendingSettings = {}
  paused = false
  retryDelay = 0
  conflictsInARow = 0
  storageTrouble = false
  setVaultHeader(vaultId)
  snapshot = { data, settings: fromServerSettings(settings), vaultId, sync: 'idle' }
  writePrefs({ language: snapshot.settings.language, theme: snapshot.settings.theme })
  emit()
}

/**
 * Voltou a entrar no mesmo cofre depois de a sessão expirar: aplica por cima dos dados do
 * servidor o que ainda não tinha sido salvo e continua gravando.
 */
export function resume(vaultId: string, data: DataState, rev: number, settings: VaultSettings): void {
  if (vaultId !== snapshot.vaultId || !hasUnsaved()) {
    hydrate(vaultId, data, rev, settings)
    return
  }
  const keptSettings = pendingSettings
  revision = rev
  paused = false
  setVaultHeader(vaultId)
  snapshot = { ...snapshot, data: rebase(data, pending, snapshot.data), settings: { ...fromServerSettings(settings), ...keptSettings } }
  emit()
  schedule()
}

/** Fecha o cofre na memória (sair, trocar de cofre, excluir). */
export function clearVault(): void {
  clearTimeout(retryTimer)
  revision = 0
  pending = emptyPending()
  pendingSwaps = []
  pendingSettings = {}
  swapSettings = null
  paused = false
  setVaultHeader(null)
  const prefs = readPrefs()
  snapshot = { data: model.emptyState(), settings: { ...defaultSettings(), language: prefs.language, theme: prefs.theme }, vaultId: null, sync: 'idle' }
  emit()
}

/**
 * Grava agora o que ainda falta (antes de sair ou trocar de cofre). Resolve `true` com tudo salvo;
 * `false` se o Lume não respondeu, se a sessão caiu ou se passou de `timeoutMs`: nesse caso o que
 * falta continua guardado aqui, e quem chamou decide (perguntar antes de descartar).
 */
export async function saveNow(timeoutMs = 8000): Promise<boolean> {
  const deadline = performance.now() + timeoutMs
  while (hasUnsaved()) {
    if (paused || !snapshot.vaultId || snapshot.sync === 'offline' || performance.now() > deadline) return false
    if (flushing) {
      await new Promise((resolve) => setTimeout(resolve, 40))
    } else {
      clearTimeout(retryTimer)
      await flush()
    }
  }
  return true
}

/** A sessão caiu: para de gravar, mas guarda o que falta salvar. */
export function pause(): void {
  paused = true
  clearTimeout(retryTimer)
}

async function reloadData(): Promise<void> {
  const vaultId = snapshot.vaultId
  try {
    const result = await vaultApi.data()
    if (snapshot.vaultId !== vaultId) return
    revision = result.revision
    snapshot = { ...snapshot, data: isEmpty(pending) ? result.data : rebase(result.data, pending, snapshot.data) }
    emit()
  } catch {
    /* tenta de novo na próxima mudança */
  }
}

// ---------------------------------------------------------------- gravação

function schedule(delay = 0) {
  if (paused || !snapshot.vaultId) return
  clearTimeout(retryTimer)
  retryTimer = setTimeout(() => void flush(), delay)
}

async function flush(): Promise<void> {
  if (flushing || paused || !snapshot.vaultId) return
  const vaultId = snapshot.vaultId
  const settingsBatch = pendingSettings
  const hasSettings = Object.keys(settingsBatch).length > 0
  if (isEmpty(pending) && !hasSettings) {
    setSync('idle')
    return
  }
  flushing = true
  setSync(snapshot.sync === 'offline' ? 'offline' : 'saving')
  const batch = pending
  const batchSwaps = pendingSwaps
  pending = emptyPending()
  pendingSwaps = []
  pendingSettings = {}
  let again = 0
  try {
    if (hasSettings) {
      try {
        await vaultApi.settings(settingsBatch)
      } catch (err) {
        if (err instanceof ApiError && err.status === 422) notify('save-failed')
        else {
          pendingSettings = { ...settingsBatch, ...pendingSettings }
          throw err
        }
      }
    }
    if (!isEmpty(batch)) {
      const result = await vaultApi.changes(toPayload(batch, revision))
      if (snapshot.vaultId === vaultId) {
        revision = result.revision
        broadcast({ type: 'changed', vaultId, revision })
        batchSwaps.forEach((serial) => swapResults.set(serial, 'saved'))
        if (batch.checkpoint) applySwapSettings()
      }
    }
    conflictsInARow = 0
    if (snapshot.sync === 'offline') notify('online')
    else if (storageTrouble) notify('storage-ok')
    storageTrouble = false
    retryDelay = 0
  } catch (err) {
    const sameVault = snapshot.vaultId === vaultId
    if (sameVault) {
      pending = merge(batch, pending)
      pendingSwaps = [...batchSwaps, ...pendingSwaps]
    }
    if (!sameVault) {
      // Trocou de cofre no meio da gravação: o que faltava pertencia ao outro cofre.
    } else if (!(err instanceof ApiError) || err.status === 0) {
      // O Lume não respondeu (fechado ou reiniciando): tenta de novo, cada vez mais devagar.
      if (snapshot.sync !== 'offline') notify('offline')
      setSync('offline')
      retryDelay = Math.min(15_000, retryDelay ? retryDelay * 2 : 1000)
      again = retryDelay
    } else if (err.status === 503 && err.code === 'storage' && !batch.checkpoint) {
      // Disco cheio ou arquivo do cofre travado por outro programa (antivírus, OneDrive): é
      // passageiro: as alterações ficam guardadas aqui e o Lume tenta de novo, cada vez mais
      // devagar.
      // Trocas de tudo (restaurar backup, carregar o exemplo, apagar tudo) não: sem a cópia de
      // segurança antes, nada é trocado, e a tela volta ao que está no cofre na hora.
      if (!storageTrouble) notify('storage')
      storageTrouble = true
      retryDelay = Math.min(15_000, retryDelay ? retryDelay * 2 : 1000)
      again = retryDelay
    } else if (err.code === 'conflict' && conflictsInARow < 3) {
      // Outra janela gravou antes: pega o que está salvo, aplica as suas alterações por cima e tenta de novo.
      conflictsInARow++
      try {
        const server = await vaultApi.data()
        revision = server.revision
        snapshot = { ...snapshot, data: rebase(server.data, pending, snapshot.data) }
        emit()
        notify('conflict')
      } catch {
        again = 1000
      }
    } else if (err.status === 401 || err.code === 'vault-changed') {
      paused = true // a tela de entrada aparece; ao entrar de novo, resume() continua daqui
    } else {
      // Recusado (dados inválidos, conflito repetido): volta ao que está salvo no cofre. Numa
      // troca de tudo sem a cópia de antes (disco cheio), o aviso diz isso, e não o genérico.
      pending = emptyPending()
      pendingSwaps.forEach((serial) => swapResults.set(serial, 'rejected'))
      pendingSwaps = []
      swapSettings = null
      notify(batch.checkpoint && err.code === 'storage' ? 'swap-storage' : 'save-failed')
      await reloadData()
    }
  } finally {
    flushing = false
    if (!paused && snapshot.vaultId) {
      if (!isEmpty(pending) || Object.keys(pendingSettings).length) schedule(again)
      else if (snapshot.sync !== 'offline' || again === 0) setSync('idle')
    }
  }
}

/** `restore`: os dados já existiam (backup, "Desfazer"); veja `Pending.restore`.
 *  `checkpoint`: troca de tudo de uma vez; o servidor guarda uma cópia do cofre antes. */
function commit(next: DataState, restore = false, checkpoint: Checkpoint | null = null): boolean {
  const changes = diff(snapshot.data, next)
  changes.restore = restore
  changes.checkpoint = checkpoint
  snapshot = { ...snapshot, data: next }
  const changed = !isEmpty(changes)
  if (changed) {
    merge(pending, changes)
    if (checkpoint) pendingSwaps.push(++swapSerial)
    if (snapshot.sync !== 'offline') setSync('saving')
    schedule(snapshot.sync === 'offline' ? retryDelay : 0)
  }
  emit()
  return changed
}

/** Os dados do backup foram gravados: agora valem as configurações que vieram com ele. */
function applySwapSettings(): void {
  if (!swapSettings) return
  const { swap, patch, applied } = swapSettings
  swapSettings = null
  swap.settingsApplied = applied
  updateSettings(patch)
}

/**
 * O que uma troca de tudo (restaurar backup, carregar o exemplo, apagar tudo) tirou, para o
 * "Desfazer" do aviso voltar exatamente a ela: os dados e, na restauração, as configurações de
 * antes, mesmo com outras alterações depois.
 */
export interface DataSwap {
  before: DataState
  /** Configurações de antes, para voltar (só na restauração de um backup que as traz). */
  settings?: Partial<Settings>
  /** As configurações do backup já valem (os dados dele foram gravados). */
  settingsApplied?: boolean
}

export function updateSettings(patch: Partial<Settings>): void {
  snapshot = { ...snapshot, settings: { ...snapshot.settings, ...patch } }
  writePrefs({ language: snapshot.settings.language, theme: snapshot.settings.theme })
  // Com a sessão vencida (tela trancada), o idioma escolhido ali é o da tela de entrada, como na
  // entrada normal: antes, ia para o cofre ao entrar de novo (e já para as outras abas dele).
  if (snapshot.vaultId && !paused) {
    pendingSettings = { ...pendingSettings, ...patch }
    broadcast({ type: 'settings-patch', vaultId: snapshot.vaultId, patch })
    schedule()
  }
  emit()
}

// Ao fechar a aba com algo ainda não salvo: tenta uma última gravação e pede confirmação.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (!snapshot.vaultId || !hasUnsaved()) return
    if (!flushing && !paused && !isEmpty(pending)) {
      const payload = toPayload(pending, revision)
      if (fitsKeepalive(payload)) void vaultApi.changes(payload, true).catch(() => undefined)
    }
    event.preventDefault()
  })
}

// ---------------------------------------------------------------- ações

export const actions = {
  saveBank(input: model.BankInput & { id?: ID }) {
    const [next, bank] = model.saveBank(snapshot.data, input)
    commit(next)
    return bank
  },
  setPrimaryBank(id: ID | null) {
    commit(model.setPrimaryBank(snapshot.data, id))
  },
  /** Exclui (ou junta) e devolve o que mudou, para o "Desfazer" do aviso (`restoreBank`). */
  deleteBank(id: ID, reassignTo?: ID): model.BankDeletion {
    const [next, deletion] = model.deleteBankUndoable(snapshot.data, id, reassignTo)
    commit(next)
    return deletion
  },
  restoreBank(deletion: model.BankDeletion) {
    commit(model.restoreBank(snapshot.data, deletion), true)
  },
  saveCategory(input: model.CategoryInput & { id?: ID }) {
    const [next, category] = model.saveCategory(snapshot.data, input)
    commit(next)
    return category
  },
  /** Exclui (ou junta) e devolve o que mudou, para o "Desfazer" do aviso (`restoreCategory`). */
  deleteCategory(id: ID, reassignTo?: ID): model.CategoryDeletion {
    const [next, deletion] = model.deleteCategoryUndoable(snapshot.data, id, reassignTo)
    commit(next)
    return deletion
  },
  restoreCategory(deletion: model.CategoryDeletion) {
    commit(model.restoreCategory(snapshot.data, deletion), true)
  },
  saveTransaction(input: model.TransactionInput & { id?: ID }) {
    const [next, tx] = model.saveTransaction(snapshot.data, input)
    commit(next)
    return tx
  },
  deleteTransaction(id: ID) {
    commit(model.deleteTransaction(snapshot.data, id))
  },
  /** Põe de volta um lançamento excluído, exatamente como era (`restore`: o registro já existia). */
  restoreTransaction(tx: Transaction) {
    commit(model.restoreTransaction(snapshot.data, tx), true)
  },
  saveInvestment(input: model.InvestmentInput & { id?: ID }) {
    const [next, inv] = model.saveInvestment(snapshot.data, input)
    commit(next)
    return inv
  },
  deleteInvestment(id: ID) {
    commit(model.deleteInvestment(snapshot.data, id))
  },
  restoreInvestment(inv: Investment) {
    commit(model.restoreInvestment(snapshot.data, inv), true)
  },
  saveReport(input: Parameters<typeof model.saveReport>[1]) {
    const [next, report] = model.saveReport(snapshot.data, input)
    commit(next)
    return report
  },
  /** Exclui e devolve o que saiu, para o "Desfazer" do aviso (`restoreReport`). */
  deleteReport(id: ID): model.ReportDeletion {
    const [next, deletion] = model.deleteReportUndoable(snapshot.data, id)
    commit(next)
    return deletion
  },
  restoreReport(deletion: model.ReportDeletion) {
    commit(model.restoreReport(snapshot.data, deletion), true)
  },
  saveReminder(input: reminders.ReminderInput & { id?: ID }): Reminder {
    const [next, reminder] = reminders.saveReminder(snapshot.data, input)
    commit(next)
    return reminder
  },
  /** "Desfazer" de cadastrar, editar, marcar, pular, encerrar ou reabrir (recusa se mudou depois). */
  undoReminder(before: Reminder | undefined, after: Reminder) {
    commit(reminders.undoReminderChange(snapshot.data, before, after), true)
  },
  deleteReminder(id: ID): Reminder {
    const [next, removed] = reminders.deleteReminder(snapshot.data, id)
    commit(next)
    return removed
  },
  restoreReminder(reminder: Reminder) {
    commit(reminders.restoreReminder(snapshot.data, reminder), true)
  },
  /** Marca como pago sem lançamento. Devolve o lembrete de antes, para o "Desfazer". */
  settleReminder(id: ID): Reminder {
    const [next, , before] = reminders.settleReminder(snapshot.data, id)
    commit(next)
    return before
  },
  skipReminder(id: ID): Reminder {
    const [next, , before] = reminders.skipReminder(snapshot.data, id)
    commit(next)
    return before
  },
  finishReminder(id: ID): Reminder {
    const [next, , before] = reminders.finishReminder(snapshot.data, id)
    commit(next)
    return before
  },
  reopenReminder(id: ID): Reminder {
    const [next, , before] = reminders.reopenReminder(snapshot.data, id)
    commit(next)
    return before
  },
  /** Lança o pagamento e acerta o lembrete numa gravação só. */
  payReminder(id: ID, tx: model.TransactionInput): { tx: Transaction; before: Reminder; after: Reminder } {
    const [next, saved, before] = reminders.payReminder(snapshot.data, id, tx)
    commit(next)
    return { tx: saved, before, after: next.reminders.find((r) => r.id === id)! }
  },
  undoReminderPayment(txId: ID, before: Reminder, after: Reminder) {
    commit(reminders.undoReminderPayment(snapshot.data, txId, before, after), true)
  },
  /** Salva o cartão (e leva as compras para os dias novos). Na edição, devolve o que mudou, para o
   *  aviso e o "Desfazer" (`restoreCardEdit`). */
  saveCard(input: cards.CardInput & { id?: ID }): { card: Card; edit?: cards.CardEdit } {
    const [next, card, edit] = cards.saveCard(snapshot.data, input, todayISO())
    commit(next)
    return { card, edit }
  },
  restoreCardEdit(edit: cards.CardEdit) {
    commit(cards.restoreCardEdit(snapshot.data, edit), true)
  },
  /** Exclui o cartão e as compras dele (as parcelas continuam como lançamentos). Para o "Desfazer": `restoreCard`. */
  deleteCard(id: ID): cards.CardDeletion {
    const [next, deletion] = cards.deleteCard(snapshot.data, id)
    commit(next)
    return deletion
  },
  restoreCard(deletion: cards.CardDeletion) {
    commit(cards.restoreCard(snapshot.data, deletion), true)
  },
  /** Salva a compra e lança as parcelas numa gravação só. Devolve como era antes, para o "Desfazer". */
  savePurchase(input: cards.PurchaseInput & { id?: ID }): { purchase: CardPurchase; before: cards.PurchaseSnapshot } {
    const before = input.id ? cards.snapshotPurchase(snapshot.data, input.id) : undefined
    const [next, purchase] = cards.savePurchase(snapshot.data, input)
    commit(next)
    return { purchase, before: before ?? { purchaseId: purchase.id, transactions: [] } }
  },
  deletePurchase(id: ID): cards.PurchaseSnapshot {
    const [next, snap] = cards.deletePurchase(snapshot.data, id)
    commit(next)
    return snap
  },
  anticipatePurchase(id: ID): cards.PurchaseSnapshot {
    const [next, snap] = cards.anticipatePurchase(snapshot.data, id, todayISO())
    commit(next)
    return snap
  },
  /** Volta uma compra (e as parcelas) ao que era: o "Desfazer" de salvar, excluir ou antecipar. */
  restorePurchase(snap: cards.PurchaseSnapshot) {
    commit(cards.restorePurchase(snapshot.data, snap), true)
  },
  /** Salva a transferência e devolve como era antes (edição), para o "Desfazer". */
  saveTransfer(input: transfers.TransferInput & { id?: ID }): { transfer: Transfer; before?: Transfer } {
    const before = input.id ? snapshot.data.transfers.find((r) => r.id === input.id) : undefined
    const [next, transfer] = transfers.saveTransfer(snapshot.data, input)
    commit(next)
    return { transfer, before }
  },
  /** Exclui e devolve o que saiu, para o "Desfazer" (`restoreTransfer`). */
  deleteTransfer(id: ID): Transfer {
    const removed = snapshot.data.transfers.find((r) => r.id === id)
    commit(transfers.deleteTransfer(snapshot.data, id))
    return removed!
  },
  /** Põe de volta uma transferência excluída, ou volta uma editada ao que era. */
  restoreTransfer(transfer: Transfer) {
    const without = snapshot.data.transfers.some((r) => r.id === transfer.id) ? transfers.deleteTransfer(snapshot.data, transfer.id) : snapshot.data
    commit(transfers.restoreTransfer(without, transfer), true)
  },
  /** Cria a Carteira (dinheiro em espécie) num cofre que ainda não tem, no idioma do cofre. */
  addWallet(): Bank {
    const [next, bank] = transfers.addWallet(snapshot.data, snapshot.settings.language)
    commit(next)
    return bank
  },
  /** Conferir o dinheiro: a diferença vira um lançamento (ou nada, se bate). */
  checkWallet(input: transfers.WalletCheckInput): Transaction | undefined {
    const [next, tx] = transfers.recordWalletCheck(snapshot.data, input)
    if (tx) commit(next)
    return tx
  },
  /** Troca tudo pelo conteúdo de um backup (.json, em texto ou já lido por readBackup) e devolve o
   *  que saiu, para o "Desfazer" (`undoSwap`). Lança BackupError se o arquivo for inválido. */
  importBackup(input: string | ParsedBackup): DataSwap {
    const backup = typeof input === 'string' ? readBackup(input) : input
    const swap: DataSwap = { before: snapshot.data }
    const changed = commit(backup.data, true, 'before-restore')
    if (backup.settings) {
      const patch = { ...backup.settings, onboardingDone: true }
      const current = snapshot.settings
      swap.settings = Object.fromEntries(Object.keys(patch).map((key) => [key, current[key as keyof Settings]])) as Partial<Settings>
      // Valem quando os dados forem gravados (veja `swapSettings`); sem dados novos (ou sem cofre
      // aberto, como nos testes das regras), na hora.
      swapSettings = { swap, patch, applied: true }
      if (!changed || !snapshot.vaultId) applySwapSettings()
    }
    return swap
  },
  loadSample(): DataSwap {
    const swap = { before: snapshot.data }
    commit(createSampleData(undefined, snapshot.settings.language), false, 'before-sample')
    return swap
  },
  /** Apaga lançamentos, transferências, investimentos, relatórios, lembretes e cartões e volta os cadastros ao padrão. */
  resetAll(): DataSwap {
    const swap = { before: snapshot.data }
    commit(model.createSeedData(undefined, snapshot.settings.language), false, 'before-reset')
    return swap
  },
  /**
   * Volta ao que era antes da troca: os dados e as configurações de antes. O que mudou depois da
   * troca também volta; por isso o servidor guarda uma cópia do cofre antes.
   */
  undoSwap(swap: DataSwap) {
    // As configurações do backup ainda não valiam: deixam de vir.
    if (swapSettings?.swap === swap) swapSettings = null
    const changed = commit(swap.before, true, 'before-restore')
    if (swap.settings && swap.settingsApplied) {
      // As de antes voltam junto com os dados, quando a volta for gravada: recusada (sem a cópia
      // do cofre), os dados do backup ficavam com o idioma e a moeda de antes.
      // Outra troca ainda esperando as dela (duas trocas seguidas): estas voltam na hora.
      if (swapSettings) {
        swap.settingsApplied = false
        updateSettings(swap.settings)
        return
      }
      swapSettings = { swap, patch: swap.settings, applied: false }
      if (!changed || !snapshot.vaultId) applySwapSettings()
    }
  },
}
