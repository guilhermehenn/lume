// Sessão do cofre: qual cofre está aberto nesta aba e quem é o dono (Minha conta).
// O cookie de sessão (HttpOnly) é do servidor; aqui só fica o resultado.

import { useSyncExternalStore } from 'react'
import { ApiError, onAuthLost, setVaultHeader } from '../api/client'
import { vaultApi, type Account, type SessionInfo, type VaultSummary } from '../api/vault'
import { cleanEmail } from '../lib/password'
import { forgetEmail, rememberEmail } from './prefs'
import { clearVault, hydrate, pause, resume, saveNow } from './store'

/** Por que a tela de entrada apareceu. */
export type LockReason = 'start' | 'expired' | 'logout' | 'switch' | 'deleted' | 'elsewhere' | 'closedElsewhere'

export type SessionState =
  | { status: 'loading' }
  | { status: 'offline' }
  /** `at`: só quando a tela de entrada precisa começar de novo com o mesmo motivo e cofre. */
  | { status: 'locked'; reason: LockReason; vaultId?: string; at?: number }
  | { status: 'open'; vault: VaultSummary; account: Account }

let state: SessionState = { status: 'loading' }
const listeners = new Set<() => void>()

function set(next: SessionState) {
  state = next
  listeners.forEach((l) => l())
}

export const getSession = (): SessionState => state

export function useSession(): SessionState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    getSession,
    getSession,
  )
}

/** Dono do cofre aberto (ou null fora de um cofre). */
export function useAccount(): Account | null {
  const session = useSession()
  return session.status === 'open' ? session.account : null
}

export function useVault(): VaultSummary | null {
  const session = useSession()
  return session.status === 'open' ? session.vault : null
}

export function fullName(account: Pick<Account, 'firstName' | 'lastName'> | null | undefined): string {
  if (!account) return ''
  return `${account.firstName} ${account.lastName}`.trim()
}

/** Nome do dono para a saudação e os arquivos exportados. */
export function useOwnerName(): { first: string; full: string } {
  const account = useAccount()
  return { first: account?.firstName ?? '', full: fullName(account) }
}

// ---------------------------------------------------------------- outras abas

/** `closed`: esta aba saiu do cofre (ou o excluiu) e o cookie de sessão acabou para todas. */
type Message = { type: 'opened'; vaultId: string } | { type: 'closed'; vaultId?: string; deleted?: boolean }
// Só no navegador (nos testes em Node um canal aberto impediria o processo de terminar).
const channel: BroadcastChannel | null = typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lume.session')
function broadcast(message: Message) {
  try {
    channel?.postMessage(message)
  } catch {
    /* canal fechado */
  }
}

channel?.addEventListener('message', (event: MessageEvent<Message>) => {
  const message = event.data
  if (!message) return
  if (message.type === 'closed') {
    // Saiu (ou trocou de cofre) em outra aba: o aviso diz isso, e não "outra janela abriu outro cofre".
    if (state.status === 'open') lockHere(message.deleted ? 'deleted' : 'closedElsewhere', message.deleted ? undefined : state.vault.id)
  } else if (state.status === 'open' && state.vault.id !== message.vaultId) {
    // O cookie é um só: outra aba abriu outro cofre. Esta não pode continuar gravando no antigo.
    lockHere('elsewhere', state.vault.id)
  } else if (state.status === 'locked' && state.vaultId === message.vaultId) {
    // Entrou de novo neste cofre em outra aba: esta continua de onde parou.
    void resumeFromCookie(message.vaultId)
  }
})

function lockHere(reason: LockReason, vaultId?: string) {
  pause()
  set({ status: 'locked', reason, vaultId })
}

// Qualquer chamada que receba 401 (sessão expirada) ou vault-changed tranca esta aba.
onAuthLost((error) => {
  if (state.status !== 'open') return
  lockHere(error.code === 'vault-changed' ? 'elsewhere' : 'expired', state.vault.id)
})

// ---------------------------------------------------------------- abrir

async function open(info: SessionInfo, mode: 'fresh' | 'resume'): Promise<void> {
  // As leituras são deste cofre. Sem isso, depois de "Outra janela abriu um cofre diferente" (ou de
  // a sessão vencer), entrar em outro cofre por esta aba mandava o id do anterior: o servidor
  // respondia 409 e a tela dizia "Não deu para entrar" até recarregar a página.
  setVaultHeader(info.vault.id)
  const [{ data, revision }, account] = await Promise.all([vaultApi.data(), vaultApi.account()])
  if (mode === 'resume') resume(info.vault.id, data, revision, info.settings)
  else hydrate(info.vault.id, data, revision, info.settings)
  set({ status: 'open', vault: info.vault, account })
}

/** Ao abrir o app: usa a sessão do cookie, se houver; senão mostra a escolha de cofre. */
export async function start(): Promise<void> {
  set({ status: 'loading' })
  try {
    await open(await vaultApi.session(), 'fresh')
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      set({ status: 'offline' })
    } else {
      clearVault()
      set({ status: 'locked', reason: 'start' })
    }
  }
}

async function resumeFromCookie(vaultId: string): Promise<void> {
  try {
    const info = await vaultApi.session()
    if (info.vault.id !== vaultId || state.status !== 'locked' || state.vaultId !== vaultId) return
    await open(info, 'resume')
  } catch {
    /* continua na tela de entrada */
  }
}

/** Entrar com e-mail e senha. Lança ApiError (bad-credentials, throttled...). */
export async function login(vaultId: string, email: string, password: string): Promise<void> {
  const info = await vaultApi.login(vaultId, email, password)
  rememberEmail(vaultId, cleanEmail(email))
  // Se a sessão tinha expirado com alterações ainda não salvas neste cofre, elas seguem (resume decide).
  await open(info, 'resume')
  broadcast({ type: 'opened', vaultId })
}

/** A sessão do cookie já não é deste cofre (outra aba entrou em outro) ou acabou. */
const sessionGone = (err: unknown): err is ApiError => err instanceof ApiError && (err.status === 401 || err.code === 'vault-changed')

/**
 * Depois de criar um cofre ou de trocar a senha com o código de recuperação: o servidor já abriu a
 * sessão; aqui o código é marcado como guardado e o app carrega o cofre. Devolve `false` quando,
 * com o código na tela, outra aba entrou em outro cofre (ou a sessão acabou): a tela de entrada
 * abre na senha deste cofre, com o aviso.
 */
export async function openCreated(info: SessionInfo, email: string): Promise<boolean> {
  rememberEmail(info.vault.id, cleanEmail(email))
  // Tudo daqui em diante é deste cofre: sem o X-Vault-Id, "Guardei o código" marcava o código do
  // cofre que a outra aba abriu, e "Entrar no cofre" dava "Não deu para entrar" para sempre.
  setVaultHeader(info.vault.id)
  try {
    await vaultApi.confirmRecoveryCode().catch((err: unknown) => {
      if (sessionGone(err)) throw err
    })
    // 'resume': depois do "Esqueci a senha" na tela trancada, o que a sessão vencida não gravou
    // continua (como ao entrar com a senha); antes, o cofre abria do zero e isso se perdia.
    await open(info, 'resume')
  } catch (err) {
    if (!sessionGone(err)) throw err
    pause()
    // `at`: a tela de entrada recomeça mesmo quando já estava trancada neste cofre pelo mesmo motivo
    // (o "Esqueci a senha" feito na tela trancada); senão, "Entrar no cofre" não fazia nada.
    set({ status: 'locked', reason: err.code === 'vault-changed' ? 'elsewhere' : 'expired', vaultId: info.vault.id, at: Date.now() })
    return false
  }
  broadcast({ type: 'opened', vaultId: info.vault.id })
  return true
}

/**
 * Sair do cofre (ou só trocar de cofre: a tela de escolha aparece).
 * Antes, grava o que falta. Se não der (o Lume não respondeu), não sai e devolve 'unsaved', para a
 * tela perguntar; com `force`, sai mesmo assim e o que faltava salvar se perde.
 */
export async function signOut(reason: 'logout' | 'switch' = 'logout', options: { force?: boolean } = {}): Promise<'done' | 'unsaved'> {
  if (!options.force && !(await saveNow())) return 'unsaved'
  const vaultId = state.status === 'open' ? state.vault.id : undefined
  try {
    await vaultApi.logout()
  } catch {
    /* o servidor pode já ter fechado; a tela tranca do mesmo jeito */
  }
  clearVault()
  set({ status: 'locked', reason })
  broadcast({ type: 'closed', vaultId })
  return 'done'
}

/** O cofre foi excluído nesta aba. */
export function afterDelete(): void {
  const vaultId = state.status === 'open' ? state.vault.id : undefined
  // O navegador guarda só o que serve antes de entrar num cofre (docs/dados.md): o último e-mail
  // de um cofre que não existe mais ficava para sempre.
  if (vaultId) forgetEmail(vaultId)
  clearVault()
  set({ status: 'locked', reason: 'deleted' })
  broadcast({ type: 'closed', vaultId, deleted: true })
}

export function updateAccount(account: Account): void {
  if (state.status === 'open') set({ ...state, account: { ...state.account, ...account } })
}

export function updateVault(vault: VaultSummary): void {
  if (state.status === 'open') set({ ...state, vault })
}

/** Recarrega Minha conta (ex.: depois de configurar o e-mail). */
export async function refreshAccount(): Promise<Account | null> {
  if (state.status !== 'open') return null
  const vaultId = state.vault.id
  const account = await vaultApi.account()
  // A resposta é de outro cofre se, no meio do caminho, esta aba saiu ou trocou de cofre.
  if (state.status !== 'open' || state.vault.id !== vaultId) return null
  updateAccount(account)
  return account
}

/**
 * Antes de gerar um arquivo com os dados da memória (o backup em Configurações, as planilhas e o
 * backup de Exportar, o CSV do relatório personalizado), a conta é lida de novo no Lume. Com a
 * sessão vencida (2 h sem uso, ou o Lume reiniciado), a tela tranca, como em qualquer outra
 * chamada, e nenhum arquivo sai: sem isso, o cofre inteiro saía da memória sem passar pelo Lume.
 * De quebra, o e-mail configurado em outra aba passa a valer aqui. Sem conexão com o Lume, o
 * arquivo sai mesmo assim: o backup é o jeito de guardar o que ainda não foi gravado.
 */
export async function sessionLost(): Promise<boolean> {
  try {
    await refreshAccount()
    return false
  } catch (err) {
    return err instanceof ApiError && (err.status === 401 || err.code === 'vault-changed')
  }
}

/** Recarrega o resumo do cofre aberto (ex.: renomeado em outra janela). */
export async function refreshVault(): Promise<void> {
  if (state.status !== 'open') return
  const vaultId = state.vault.id
  const info = await vaultApi.session()
  if (state.status === 'open' && state.vault.id === vaultId && info.vault.id === vaultId) set({ ...state, vault: info.vault })
}
