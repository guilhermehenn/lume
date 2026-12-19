// Gravação por diferenças: compara o estado antes/depois de cada ação e junta as mudanças
// pendentes até o servidor confirmar. Funções puras (só `rebase` mexe no lote pendente, com o que o
// conflito com outra janela exige: principal único, exclusões que ficaram impossíveis, filtros de
// relatório com o que não existe), testadas em tests/unit/sync.test.ts, banks.test.ts,
// categories.test.ts e reports.test.ts.

import type { ChangesPayload, Collection } from '../api/vault'
import type { Bank, DataState, ID, SavedReport } from './types'

export const COLLECTIONS: Collection[] = ['banks', 'categories', 'transactions', 'investments', 'reports', 'reminders', 'cards', 'purchases', 'transfers']

type Entity = { id: ID }

export interface Pending {
  upserts: Record<Collection, Map<ID, Entity>>
  deletes: Record<Collection, Set<ID>>
  /**
   * O lote traz dados que já existiam (backup restaurado, "Desfazer"), não algo digitado agora.
   * O servidor confere a integridade de sempre, mas não as regras dos formulários, que mudam de uma
   * versão para outra: um backup de versão anterior precisa voltar como era.
   */
  restore: boolean
  /** Troca de tudo de uma vez: o servidor guarda uma cópia do cofre com este motivo antes de gravar. */
  checkpoint: Checkpoint | null
}

export type Checkpoint = 'before-restore' | 'before-sample' | 'before-reset'

export function emptyPending(): Pending {
  return {
    upserts: {
      banks: new Map(),
      categories: new Map(),
      transactions: new Map(),
      investments: new Map(),
      reports: new Map(),
      reminders: new Map(),
      cards: new Map(),
      purchases: new Map(),
      transfers: new Map(),
    },
    deletes: {
      banks: new Set(),
      categories: new Set(),
      transactions: new Set(),
      investments: new Set(),
      reports: new Set(),
      reminders: new Set(),
      cards: new Set(),
      purchases: new Set(),
      transfers: new Set(),
    },
    restore: false,
    checkpoint: null,
  }
}

export function isEmpty(pending: Pending): boolean {
  return COLLECTIONS.every((c) => pending.upserts[c].size === 0 && pending.deletes[c].size === 0)
}

export function pendingCount(pending: Pending): number {
  return COLLECTIONS.reduce((n, c) => n + pending.upserts[c].size + pending.deletes[c].size, 0)
}

function list(state: DataState, collection: Collection): Entity[] {
  // Estado de antes dos lembretes (v1.0) não tem a coleção: vale como vazia.
  return (state[collection] ?? []) as Entity[]
}

/** O que mudou de `prev` para `next`. Objetos iguais por referência são considerados iguais. */
export function diff(prev: DataState, next: DataState): Pending {
  const out = emptyPending()
  for (const c of COLLECTIONS) {
    const before = list(prev, c)
    const after = list(next, c)
    if (before === after) continue
    const old = new Map(before.map((e) => [e.id, e]))
    for (const entity of after) {
      const previous = old.get(entity.id)
      if (previous !== entity && (previous === undefined || JSON.stringify(previous) !== JSON.stringify(entity))) {
        out.upserts[c].set(entity.id, entity)
      }
      old.delete(entity.id)
    }
    for (const id of old.keys()) out.deletes[c].add(id)
  }
  return out
}

/** Junta `later` em `into` (o mais recente vence). Altera e devolve `into`. */
export function merge(into: Pending, later: Pending): Pending {
  into.restore = into.restore || later.restore
  // Uma cópia basta: a do primeiro pedido guarda o estado de antes de tudo o que vem junto.
  into.checkpoint ??= later.checkpoint
  for (const c of COLLECTIONS) {
    for (const id of later.deletes[c]) {
      into.upserts[c].delete(id)
      into.deletes[c].add(id)
    }
    for (const [id, entity] of later.upserts[c]) {
      into.deletes[c].delete(id)
      into.upserts[c].set(id, entity)
    }
  }
  return into
}

export function toPayload(pending: Pending, baseRevision: number): ChangesPayload {
  const payload: ChangesPayload = { baseRevision, upserts: {}, deletes: {} }
  for (const c of COLLECTIONS) {
    if (pending.upserts[c].size) payload.upserts[c] = [...pending.upserts[c].values()]
    if (pending.deletes[c].size) payload.deletes[c] = [...pending.deletes[c]]
  }
  if (pending.restore) payload.restore = true
  if (pending.checkpoint) payload.checkpoint = pending.checkpoint
  return payload
}

/**
 * Aplica as mudanças pendentes sobre os dados vindos do servidor (ex.: depois de outra janela
 * gravar). Itens alterados ficam na mesma posição; novos vão para o fim, como no servidor.
 *
 * Banco principal: só pode haver um. Se a outra janela escolheu um principal e as mudanças daqui
 * trazem outro (escolhido aqui, ou um banco editado aqui quando ainda era o principal), vale o
 * daqui, como no resto, e o outro deixa de ser principal, numa mudança que entra no mesmo lote.
 * Sem isso, os dois iriam como principais e o servidor recusaria o lote inteiro.
 *
 * Exclusões que a outra janela tornou impossíveis também são resolvidas aqui (veja
 * `keepWhatIsStillUsed` e `bringBackWhatIsUsed`; esta usa `local`, os dados desta janela), e os
 * filtros dos relatórios salvos ficam só com o que existe (`keepReportFiltersValid`).
 */
export function rebase(server: DataState, pending: Pending, local?: DataState): DataState {
  const next = applyPending(server, pending)
  keepWhatIsStillUsed(server, next, pending)
  if (local) bringBackWhatIsUsed(local, next, pending)
  keepReportFiltersValid(next, pending)
  const mine = ([...pending.upserts.banks.values()] as Bank[]).find((b) => b.isPrimary)
  if (!mine) return next
  next.banks = next.banks.map((b) => {
    if (!b.isPrimary || b.id === mine.id) return b
    const unset = { ...b, isPrimary: false }
    pending.upserts.banks.set(b.id, unset)
    return unset
  })
  return next
}

/**
 * Relatório salvo que filtra por um banco ou uma categoria que não existe mais depois da junção
 * (relatório salvo aqui com uma categoria que a outra janela excluiu, ou salvo lá com uma que esta
 * janela exclui): o que não existe sai do filtro, como numa exclusão feita com a janela em dia, e a
 * mudança entra no lote. Sem isso, o servidor recusaria o lote inteiro (filtro com o que não
 * existe).
 */
function keepReportFiltersValid(next: DataState, pending: Pending): void {
  const banks = new Set(next.banks.map((b) => b.id))
  const categories = new Set(next.categories.map((c) => c.id))
  let changed = false
  const reports = next.reports.map((r) => {
    const bankIds = r.filters.bankIds.filter((id) => banks.has(id))
    const categoryIds = r.filters.categoryIds.filter((id) => categories.has(id))
    if (bankIds.length === r.filters.bankIds.length && categoryIds.length === r.filters.categoryIds.length) return r
    const fixed: SavedReport = { ...r, filters: { ...r.filters, bankIds, categoryIds } }
    pending.upserts.reports.set(r.id, fixed)
    changed = true
    return fixed
  })
  if (changed) next.reports = reports
}

/** O que aponta para quem: um registro só pode sair se nada mais o usa. */
type Ref = 'banks' | 'categories' | 'cards' | 'purchases'
/** Da compra para o banco: quem aponta para quem vem antes de quem é apontado. */
const REFS: Ref[] = ['purchases', 'cards', 'categories', 'banks']

function usedBy(state: DataState): Record<Ref, Set<ID>> {
  return {
    banks: new Set<ID>([
      ...state.transactions.map((t) => t.bankId),
      ...state.investments.map((i) => i.bankId),
      ...(state.cards ?? []).map((c) => c.bankId),
      ...(state.transfers ?? []).flatMap((r) => [r.fromBankId, r.toBankId]),
    ]),
    categories: new Set<ID>([...state.transactions.map((t) => t.categoryId), ...state.purchases.map((p) => p.categoryId)]),
    cards: new Set<ID>(state.purchases.map((p) => p.cardId)),
    purchases: new Set<ID>(state.transactions.flatMap((t) => (t.purchaseId ? [t.purchaseId] : []))),
  }
}

/**
 * Banco, categoria, cartão ou compra excluídos aqui que ganharam uso na outra janela (um
 * lançamento, um cartão, uma parcela): a exclusão é cancelada e eles continuam. O resto das
 * alterações daqui (inclusive o que a junção já moveu) é gravado. Sem isso, o servidor recusaria o
 * lote inteiro (algo apontaria para o que não existe).
 */
function keepWhatIsStillUsed(server: DataState, next: DataState, pending: Pending): void {
  for (const c of REFS) {
    const used = usedBy(next)[c]
    for (const id of [...pending.deletes[c]]) {
      if (!used.has(id)) continue
      const entity = list(server, c).find((x) => x.id === id)
      if (!entity) continue
      pending.deletes[c].delete(id)
      ;(next as unknown as Record<Collection, Entity[]>)[c] = [...list(next, c), entity]
    }
  }
}

/**
 * O contrário: algo daqui (lançamento, cartão, compra) que aponta para o que a outra janela
 * excluiu. O que foi excluído volta, como estava nesta janela, para nada se perder (o banco, sem
 * ser o principal, se a outra janela já tem um).
 */
function bringBackWhatIsUsed(local: DataState, next: DataState, pending: Pending): void {
  for (const c of REFS) {
    // Recalculado a cada passo: uma compra que volta pode precisar do cartão, e o cartão, do banco.
    const needed = usedBy({ ...next, ...pendingOnly(pending) } as DataState)[c]
    const present = new Set(list(next, c).map((x) => x.id))
    for (const id of needed) {
      if (present.has(id)) continue
      const found = list(local, c).find((x) => x.id === id)
      if (!found) continue
      const entity: Entity =
        c === 'banks' && (found as Bank).isPrimary && next.banks.some((b) => b.isPrimary) ? ({ ...(found as Bank), isPrimary: false } as Entity) : found
      pending.upserts[c].set(id, entity)
      pending.deletes[c].delete(id)
      ;(next as unknown as Record<Collection, Entity[]>)[c] = [...list(next, c), entity]
    }
  }
}

/** Só o que esta janela grava (para saber do que ele precisa), no formato dos dados. */
function pendingOnly(pending: Pending): Partial<DataState> {
  const out: Partial<Record<Collection, Entity[]>> = {}
  for (const c of COLLECTIONS) out[c] = [...pending.upserts[c].values()]
  return out as Partial<DataState>
}

function applyPending(server: DataState, pending: Pending): DataState {
  const next: DataState = { ...server }
  for (const c of COLLECTIONS) {
    const ups = pending.upserts[c]
    const dels = pending.deletes[c]
    if (!ups.size && !dels.size) continue
    const seen = new Set<ID>()
    const items: Entity[] = []
    for (const entity of list(server, c)) {
      if (dels.has(entity.id)) continue
      seen.add(entity.id)
      items.push(ups.get(entity.id) ?? entity)
    }
    for (const [id, entity] of ups) if (!seen.has(id)) items.push(entity)
    ;(next as unknown as Record<Collection, Entity[]>)[c] = items
  }
  return next
}

/** Mudanças grandes demais para uma gravação ao fechar a aba (limite do navegador: 64 KB). */
export function fitsKeepalive(payload: ChangesPayload): boolean {
  return JSON.stringify(payload).length < 60_000
}
