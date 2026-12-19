// Categorias: nome repetido (também contra o catálogo em outro idioma), ícone, limite, exclusão
// (relatórios, o que vai para o servidor) e o "Desfazer" dela, outra janela usando ou excluindo a
// mesma categoria, ordem da lista, o lote de restauração e a coerência dos totais.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { limite } from './desempenho'
import { createSeedData, DataError, deleteBank, deleteCategory, deleteCategoryUndoable, duplicateCategory, LIMITS, restoreCategory, saveCategory, saveInvestment, saveReport, saveTransaction, setPrimaryBank, type CategoryInput } from '../../src/data/model'
import { categoriesByName, categoryTotals, categoryUsageCounts } from '../../src/data/selectors'
import { diff, emptyPending, merge, pendingCount, rebase, toPayload } from '../../src/data/sync'
import type { Category, DataState, Transaction } from '../../src/data/types'
import { createI18n } from '../../src/i18n'

const NOW = '2026-11-21T12:00:00.000Z'

function seed() {
  const s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  return { s, bank, cat }
}

const input = (extra: Partial<CategoryInput> = {}): CategoryInput => ({ kind: 'expense', name: 'Academia', icon: 'dumbbell', color: '#FF453A', ...extra })

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof DataError, `esperava DataError, veio ${err}`)
    return err.field ? `${err.code}:${err.field}` : err.code
  }
  assert.fail('não lançou erro')
}

describe('nome repetido', () => {
  test('conta o nome do catálogo em qualquer idioma, sem acento ou maiúsculas, só no mesmo tipo', () => {
    const { s } = seed()
    for (const name of ['Mercado', ' mercado ', 'Groceries', 'Supermercado y almacén', 'EDUCACAO']) {
      const expected = name === 'Supermercado y almacén' ? null : 'duplicate:name'
      if (expected) assert.equal(code(() => saveCategory(s, input({ name }))), expected, name)
      else assert.doesNotThrow(() => saveCategory(s, input({ name })), name)
    }
    // Receita com o nome de uma despesa: são listas separadas.
    assert.doesNotThrow(() => saveCategory(s, input({ kind: 'income', name: 'Mercado', icon: 'cart' })))
    assert.equal(duplicateCategory(s, 'income', 'salario')?.nameKey, 'salary')
  })

  test('editar sem trocar o nome vale; renomear para o de outra não', () => {
    const { s, cat } = seed()
    const [kept] = saveCategory(s, { id: cat('housing'), ...input({ name: 'Moradia', icon: 'sofa' }), keepTranslation: true })
    assert.equal(kept.categories.find((c) => c.id === cat('housing'))!.icon, 'sofa')
    assert.equal(code(() => saveCategory(s, { id: cat('housing'), ...input({ name: 'mercado' }) })), 'duplicate:name')
    // Repetição vinda de versão anterior: dá para mudar a cor sem trocar o nome.
    const legacy: DataState = {
      ...s,
      categories: [...s.categories, { id: 'x1', kind: 'expense', name: 'Academia', icon: 'dumbbell', color: '#FF453A', createdAt: NOW, updatedAt: NOW }, { id: 'x2', kind: 'expense', name: 'academia', icon: 'dumbbell', color: '#FF453A', createdAt: NOW, updatedAt: NOW }],
    }
    assert.doesNotThrow(() => saveCategory(legacy, { id: 'x2', ...input({ name: 'academia', color: '#0A84FF' }) }))
    // Mudar o tipo conta como nome novo naquele tipo.
    assert.doesNotThrow(() => saveCategory(legacy, { id: 'x2', ...input({ kind: 'income', name: 'academia' }) }))
  })
})

describe('cadastro', () => {
  test('ícone da grade; um ícone antigo fora dela continua valendo enquanto não muda', () => {
    const { s } = seed()
    assert.equal(code(() => saveCategory(s, input({ icon: 'nao-existe' }))), 'invalid:icon')
    const legacy: DataState = { ...s, categories: [...s.categories, { id: 'old', kind: 'expense', name: 'Seguro', icon: 'shield', color: '#8E8E93', createdAt: NOW, updatedAt: NOW }] }
    assert.doesNotThrow(() => saveCategory(legacy, { id: 'old', ...input({ name: 'Seguro', icon: 'shield', color: '#0A84FF' }) }))
    assert.equal(code(() => saveCategory(legacy, { id: 'old', ...input({ name: 'Seguro', icon: 'outro-que-nao-existe' }) })), 'invalid:icon')
  })

  test('limite de categorias: o mesmo do backup', () => {
    const { s } = seed()
    const categories: Category[] = Array.from({ length: LIMITS.categories }, (_, i) => ({ id: `c${i}`, kind: 'expense', name: `Cat ${i}`, icon: 'tag', color: '#0A84FF', createdAt: NOW, updatedAt: NOW }))
    const full = { ...s, categories }
    assert.equal(code(() => saveCategory(full, input())), 'limit')
    assert.doesNotThrow(() => saveCategory(full, { id: 'c0', ...input({ name: 'Cat 0 nova' }) }))
  })
})

describe('excluir categoria', () => {
  function withEntries() {
    const { s, bank, cat } = seed()
    let state = s
    const add = (key: string, who: string) => {
      ;[state] = saveTransaction(state, { kind: 'expense', amount: 1000, date: '2026-11-10', bankId: bank('Nubank'), categoryId: cat(key), counterparty: who })
    }
    add('pets', 'Petz')
    add('pets', 'Veterinário')
    add('groceries', 'Zaffari')
    ;[state] = saveReport(state, { name: 'Só pets', filters: { kinds: [], categoryIds: [cat('pets')], bankIds: [] }, groupBy: 'month' })
    ;[state] = saveReport(state, { name: 'Pets e outras', filters: { kinds: [], categoryIds: [cat('pets'), cat('other_expense')], bankIds: [] }, groupBy: 'month' })
    ;[state] = saveReport(state, { name: 'Tudo', filters: { kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'month' })
    return { state, cat }
  }

  test('lançamentos vão para a escolhida, com a alteração registrada; os outros ficam iguais', () => {
    const { state, cat } = withEntries()
    const next = deleteCategory(state, cat('pets'), cat('other_expense'), NOW)
    const moved = next.transactions.filter((t) => t.counterparty !== 'Zaffari')
    assert.ok(moved.every((t) => t.categoryId === cat('other_expense') && t.updatedAt === NOW))
    assert.equal(
      next.transactions.find((t) => t.counterparty === 'Zaffari'),
      state.transactions.find((t) => t.counterparty === 'Zaffari'),
    )
  })

  test('relatórios salvos passam a filtrar a escolhida, sem repetir; os outros nem mudam', () => {
    const { state, cat } = withEntries()
    const next = deleteCategory(state, cat('pets'), cat('other_expense'), NOW)
    const byName = (name: string) => next.reports.find((r) => r.name === name)!
    assert.deepEqual(byName('Só pets').filters.categoryIds, [cat('other_expense')])
    assert.deepEqual(byName('Pets e outras').filters.categoryIds, [cat('other_expense')])
    assert.equal(byName('Tudo'), state.reports.find((r) => r.name === 'Tudo'))
    // Para o servidor: a categoria excluída, 2 lançamentos e 2 relatórios.
    assert.equal(pendingCount(diff(state, next)), 1 + 2 + 2)
  })

  test('20 mil lançamentos movidos em poucos milissegundos', () => {
    const { s, bank, cat } = seed()
    const base: Transaction = { id: '', kind: 'expense', amount: 1000, date: '2026-01-01', bankId: bank('Nubank'), categoryId: cat('groceries'), counterparty: 'Mercado', createdAt: NOW, updatedAt: NOW }
    const transactions = Array.from({ length: 100_000 }, (_, i) => ({ ...base, id: `t${i}`, categoryId: i % 5 === 0 ? cat('pets') : cat('groceries') }))
    const state = { ...s, transactions }
    const started = performance.now()
    const changes = diff(state, deleteCategory(state, cat('pets'), cat('other_expense'), NOW))
    const elapsed = performance.now() - started
    assert.equal(changes.upserts.transactions.size, 20_000)
    assert.ok(elapsed < limite(400), `${elapsed.toFixed(0)} ms`)
  })
})

describe('lista', () => {
  test('em ordem de nome (com acento e números), "Outras …" no fim; uso contado numa passada', () => {
    const { s, bank, cat } = seed()
    const extra: Category[] = ['Item 10', 'Item 2', 'Ábaco'].map((name, i) => ({ id: `e${i}`, kind: 'expense', name, icon: 'tag', color: '#0A84FF', createdAt: NOW, updatedAt: NOW }))
    const state = { ...s, categories: [...s.categories, ...extra] }
    const names = categoriesByName(state.categories, 'expense', (c) => c.name ?? c.nameKey ?? '', 'pt-BR').map((x) => x.name)
    assert.equal(names[0], 'Ábaco')
    assert.ok(names.indexOf('Item 2') < names.indexOf('Item 10'))
    assert.equal(names.at(-1), 'other_expense')
    assert.equal(names.length, 19)
    let withTx = state
    ;[withTx] = saveTransaction(withTx, { kind: 'expense', amount: 100, date: '2026-11-01', bankId: bank('Nubank'), categoryId: cat('pets'), counterparty: 'x' })
    assert.equal(categoryUsageCounts(withTx).get(cat('pets')), 1)
  })
})

describe('lote de restauração', () => {
  test('backup e "Desfazer" vão marcados; a marca sobrevive à junção com outras mudanças', () => {
    const { s, cat } = seed()
    const [edited] = saveCategory(s, { id: cat('pets'), ...input({ name: 'Bichos', icon: 'paw' }) })
    const plain = diff(s, edited)
    assert.equal(plain.restore, false)
    assert.equal(toPayload(plain, 1).restore, undefined)
    const restored = diff(edited, s)
    restored.restore = true
    const merged = merge(merge(emptyPending(), plain), restored)
    assert.equal(merged.restore, true)
    assert.equal(toPayload(merged, 1).restore, true)
  })
})

const T0 = '2026-11-01T00:00:00.000Z'
const LATER = '2026-11-29T12:00:00.000Z'

function world() {
  let s: DataState = createSeedData(T0)
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const bank = s.banks.find((b) => b.name === 'Nubank')!.id
  const add = (key: string, amount: number, who: string, kind: 'expense' | 'income' = 'expense') => {
    const [next, saved] = saveTransaction(s, { kind, amount, date: '2026-11-10', bankId: bank, categoryId: cat(key), counterparty: who }, T0)
    s = next
    return saved
  }
  return {
    get s() {
      return s
    },
    set s(next: DataState) {
      s = next
    },
    cat,
    bank,
    add,
  }
}

const sortById = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id))
const sameData = (a: DataState, b: DataState) => {
  for (const key of ['categories', 'transactions', 'reports'] as const) assert.deepEqual(sortById(a[key] as { id: string }[]), sortById(b[key] as { id: string }[]), key)
}
const totalsByCategory = (s: DataState) => new Map(categoryTotals(s, 'expense').map((g) => [g.key, g.total]))

describe('"Desfazer" de cada exclusão de categoria', () => {
  test('junção desfeita sem nada no meio: o cofre volta exatamente ao que era', () => {
    const w = world()
    w.add('groceries', 12_000, 'Zaffari')
    w.add('groceries', 4_590, 'Padaria')
    ;[w.s] = saveReport(w.s, { name: 'Só mercado', filters: { kinds: [], categoryIds: [w.cat('groceries')], bankIds: [] }, groupBy: 'month' }, T0)
    const before = w.s
    const [after, deletion] = deleteCategoryUndoable(before, w.cat('groceries'), w.cat('other_expense'), LATER)
    assert.equal(totalsByCategory(after).get(w.cat('other_expense')), 16_590)
    sameData(restoreCategory(after, deletion, LATER), before)
  })

  test('com outra exclusão no meio: volta só esta categoria', () => {
    const w = world()
    w.add('groceries', 12_000, 'Zaffari')
    w.add('transport', 2_640, 'Uber')
    const groceries = w.cat('groceries')
    const [a, mercado] = deleteCategoryUndoable(w.s, groceries, w.cat('other_expense'), LATER)
    const [b] = deleteCategoryUndoable(a, w.cat('transport'), w.cat('other_expense'), LATER)
    const back = restoreCategory(b, mercado, LATER)
    assert.deepEqual(back.transactions.filter((t) => t.categoryId === groceries).map((t) => t.counterparty), ['Zaffari'])
    assert.equal(back.categories.some((c) => c.nameKey === 'transport'), false)
    assert.equal(back.transactions.find((t) => t.counterparty === 'Uber')!.categoryId, w.cat('other_expense'))
  })

  test('com lançamento novo e movido editado no meio: o novo fica; o editado volta com a edição', () => {
    const w = world()
    const zaffari = w.add('groceries', 12_000, 'Zaffari')
    w.add('groceries', 4_590, 'Padaria')
    const groceries = w.cat('groceries')
    const [after, deletion] = deleteCategoryUndoable(w.s, groceries, w.cat('other_expense'), LATER)
    w.s = after
    w.add('other_expense', 1_000, 'Feira')
    ;[w.s] = saveTransaction(w.s, { ...w.s.transactions.find((t) => t.id === zaffari.id)!, amount: 13_000 }, '2026-11-29T13:00:00.000Z')
    const back = restoreCategory(w.s, deletion, '2026-11-29T14:00:00.000Z')
    assert.equal(back.transactions.find((t) => t.counterparty === 'Feira')!.categoryId, w.cat('other_expense'))
    const edited = back.transactions.find((t) => t.id === zaffari.id)!
    assert.deepEqual([edited.categoryId, edited.amount], [groceries, 13_000])
    assert.deepEqual(
      back.transactions.find((t) => t.counterparty === 'Padaria'),
      deletion.transactions.find((t) => t.counterparty === 'Padaria'),
    )
  })

  test('lançamento que a pessoa mudou de categoria depois fica onde ela pôs', () => {
    const w = world()
    const zaffari = w.add('groceries', 12_000, 'Zaffari')
    const [after, deletion] = deleteCategoryUndoable(w.s, w.cat('groceries'), w.cat('other_expense'), LATER)
    w.s = after
    ;[w.s] = saveTransaction(w.s, { ...w.s.transactions.find((t) => t.id === zaffari.id)!, categoryId: w.cat('restaurants') })
    assert.equal(restoreCategory(w.s, deletion, LATER).transactions.find((t) => t.id === zaffari.id)!.categoryId, w.cat('restaurants'))
  })

  test('relatório salvo: volta ao filtro de antes, a não ser que tenha sido mudado depois', () => {
    const w = world()
    w.add('groceries', 12_000, 'Zaffari')
    let saved
    ;[w.s, saved] = saveReport(w.s, { name: 'Só mercado', filters: { kinds: [], categoryIds: [w.cat('groceries')], bankIds: [] }, groupBy: 'month' }, T0)
    const groceries = w.cat('groceries')
    const [after, deletion] = deleteCategoryUndoable(w.s, groceries, w.cat('other_expense'), LATER)
    assert.deepEqual(restoreCategory(after, deletion, LATER).reports[0].filters.categoryIds, [groceries])
    const [changed] = saveReport(after, { ...saved, filters: { ...saved.filters, categoryIds: [w.cat('transport')] } }, LATER)
    assert.deepEqual(restoreCategory(changed, deletion, LATER).reports[0].filters.categoryIds, [w.cat('transport')])
  })

  test('recusa: já voltou, mesmo nome depois (também em outro idioma) e limite', () => {
    const w = world()
    const [after, deletion] = deleteCategoryUndoable(w.s, w.cat('pets'), undefined, LATER)
    const back = restoreCategory(after, deletion, LATER)
    assert.throws(() => restoreCategory(back, deletion, LATER), (e: unknown) => e instanceof DataError && e.field === 'id')
    // "Pets" (o nome nos três idiomas) criada de novo pela pessoa.
    const [again] = saveCategory(after, { kind: 'expense', name: 'pets', icon: 'paw', color: '#AC8E68' })
    assert.throws(() => restoreCategory(again, deletion, LATER), (e: unknown) => e instanceof DataError && e.code === 'duplicate')
    // Um nome de outro tipo não conta.
    const [income] = saveCategory(after, { kind: 'income', name: 'Pets', icon: 'paw', color: '#AC8E68' })
    assert.ok(restoreCategory(income, deletion, LATER).categories.some((c) => c.nameKey === 'pets'))
    let full = after
    while (full.categories.length < LIMITS.categories) [full] = saveCategory(full, { kind: 'expense', name: `Categoria ${full.categories.length}`, icon: 'tag', color: '#8E8E93' })
    assert.throws(() => restoreCategory(full, deletion, LATER), (e: unknown) => e instanceof DataError && e.code === 'limit')
  })

  test('destino juntado a outra categoria depois: o "Desfazer" da primeira junção é recusado e nada muda; na ordem inversa, as duas voltam', () => {
    const w = world()
    w.add('groceries', 12_000, 'Zaffari')
    w.add('groceries', 4_590, 'Padaria')
    w.add('leisure', 8_000, 'Cinema')
    w.add('transport', 2_640, 'Uber')
    const before = w.s
    const [a, mercado] = deleteCategoryUndoable(before, w.cat('groceries'), w.cat('leisure'), LATER)
    const [b, lazer] = deleteCategoryUndoable(a, w.cat('leisure'), w.cat('transport'), '2026-11-29T13:00:00.000Z')
    // Antes, Mercado voltava vazia e os lançamentos dela ficavam em Transporte.
    assert.throws(() => restoreCategory(b, mercado, LATER), (e: unknown) => e instanceof DataError && e.field === 'target')
    const back = restoreCategory(restoreCategory(b, lazer, LATER), mercado, LATER)
    assert.deepEqual(totalsByCategory(back), totalsByCategory(before))
  })

  test('200 junções e desfazeres sorteados: o total de despesas nunca muda, e o desfeito volta igual', () => {
    let seed = 106
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const w = world()
    const keys = ['groceries', 'transport', 'leisure', 'restaurants', 'health', 'housing']
    for (let i = 0; i < 300; i++) w.add(keys[Math.floor(rnd() * keys.length)], 1 + Math.floor(rnd() * 100_000), `L${i}`)
    const total = () => categoryTotals(w.s, 'expense').reduce((sum, g) => sum + g.total, 0)
    const expected = total()
    for (let k = 0; k < 200; k++) {
      const expense = w.s.categories.filter((c) => c.kind === 'expense')
      const used = expense.filter((c) => w.s.transactions.some((t) => t.categoryId === c.id))
      const from = used[Math.floor(rnd() * used.length)]
      const others = expense.filter((c) => c.id !== from.id)
      const to = others[Math.floor(rnd() * others.length)]
      const before = w.s
      const [after, deletion] = deleteCategoryUndoable(before, from.id, to.id, LATER)
      w.s = after
      assert.equal(total(), expected)
      const back = restoreCategory(after, deletion, LATER)
      assert.deepEqual(totalsByCategory(back), totalsByCategory(before))
      w.s = rnd() < 0.5 || others.length < 3 ? back : after
    }
  })

  test('junção de 20 mil lançamentos num cofre com 100 mil, e o "Desfazer": rápidos', () => {
    const w = world()
    const groceries = w.cat('groceries')
    const other = w.cat('other_expense')
    const transactions = Array.from({ length: 100_000 }, (_, i) => ({
      id: `t${i}`,
      kind: 'expense' as const,
      amount: 100 + (i % 997),
      date: '2025-06-10',
      bankId: w.bank,
      categoryId: i % 5 === 0 ? groceries : w.cat('transport'),
      counterparty: `L${i}`,
      createdAt: T0,
      updatedAt: T0,
    }))
    const s = { ...w.s, transactions }
    let started = performance.now()
    const [after, deletion] = deleteCategoryUndoable(s, groceries, other, LATER)
    const merge = diff(s, after)
    const merged = performance.now() - started
    started = performance.now()
    const back = restoreCategory(after, deletion, LATER)
    const undo = diff(after, back)
    const restored = performance.now() - started
    console.log(`  junção: ${merged.toFixed(1)} ms; desfazer: ${restored.toFixed(1)} ms`)
    assert.equal(merge.upserts.transactions.size, 20_000)
    assert.equal(undo.upserts.transactions.size, 20_000)
    assert.ok(merged < limite(400) && restored < limite(400), `${merged.toFixed(1)} / ${restored.toFixed(1)} ms`)
  })
})

describe('outra janela gravou antes (rebase)', () => {
  test('categoria excluída aqui ganhou lançamento lá: a exclusão sai do lote; a junção do resto fica', () => {
    const w = world()
    w.add('transport', 2_640, 'Uber')
    const base = w.s
    const transport = w.cat('transport')
    const pending = diff(base, deleteCategory(base, transport, w.cat('other_expense'), LATER))
    const [server] = saveTransaction(base, { kind: 'expense', amount: 3_000, date: '2026-11-11', bankId: w.bank, categoryId: transport, counterparty: '99 Táxi' }, LATER)
    const merged = rebase(server, pending, deleteCategory(base, transport, w.cat('other_expense'), LATER))
    assert.ok(merged.categories.some((c) => c.id === transport))
    assert.equal(pending.deletes.categories.has(transport), false)
    assert.equal(merged.transactions.find((t) => t.counterparty === 'Uber')!.categoryId, w.cat('other_expense'))
    assert.equal(merged.transactions.find((t) => t.counterparty === '99 Táxi')!.categoryId, transport)
  })

  test('lançamento daqui numa categoria que a outra janela excluiu: a categoria volta no lote', () => {
    const w = world()
    const base = w.s
    const pets = w.cat('pets')
    const [local] = saveTransaction(base, { kind: 'expense', amount: 8_990, date: '2026-11-12', bankId: w.bank, categoryId: pets, counterparty: 'Ração' }, LATER)
    const pending = diff(base, local)
    const server = deleteCategory(base, pets)
    const merged = rebase(server, pending, local)
    assert.ok(merged.categories.some((c) => c.id === pets))
    assert.ok(pending.upserts.categories.has(pets))
  })

  test('o mesmo com bancos: banco excluído lá volta (sem ser principal, se já há outro); excluído aqui e usado lá fica', () => {
    const w = world()
    const base = setPrimaryBank(w.s, w.bank)
    const nubank = w.bank
    // Lá: o Nubank sai (sem uso) e o Itaú vira o principal. Aqui: uma aplicação no Nubank.
    const itau = base.banks.find((b) => b.name === 'Itaú')!.id
    const server = setPrimaryBank(deleteBank(base, nubank), itau)
    const [local] = saveInvestment(base, { operation: 'contribution', type: 'cdb', amount: 10_000, date: '2026-11-12', bankId: nubank, asset: '', issuer: 'Nu' }, LATER)
    const pending = diff(base, local)
    const merged = rebase(server, pending, local)
    const back = merged.banks.find((b) => b.id === nubank)!
    assert.equal(back.isPrimary, false)
    assert.deepEqual(merged.banks.filter((b) => b.isPrimary).map((b) => b.id), [itau])
    // Aqui: o Inter sai (sem uso). Lá: um lançamento no Inter.
    const inter = base.banks.find((b) => b.name === 'Inter')!.id
    const pending2 = diff(base, deleteBank(base, inter))
    const [server2] = saveTransaction(base, { kind: 'expense', amount: 500, date: '2026-11-12', bankId: inter, categoryId: w.cat('groceries'), counterparty: 'Pão' }, LATER)
    assert.ok(rebase(server2, pending2, deleteBank(base, inter)).banks.some((b) => b.id === inter))
    assert.equal(pending2.deletes.banks.has(inter), false)
  })

  test('sem conflito de referência, nada muda no lote', () => {
    const w = world()
    const base = w.s
    const [local] = saveTransaction(base, { kind: 'expense', amount: 100, date: '2026-11-12', bankId: w.bank, categoryId: w.cat('groceries'), counterparty: 'X' }, LATER)
    const pending = diff(base, local)
    const [server] = saveTransaction(base, { kind: 'expense', amount: 200, date: '2026-11-12', bankId: w.bank, categoryId: w.cat('transport'), counterparty: 'Y' }, LATER)
    rebase(server, pending, local)
    assert.equal(pending.upserts.categories.size + pending.upserts.banks.size + pending.deletes.categories.size, 0)
  })
})

test('textos da tela nos três idiomas', () => {
  for (const lang of ['pt', 'en', 'es'] as const) {
    const t = createI18n(lang, 'BRL').t
    for (const key of ['categories.deletedNamed', 'categories.restored', 'categories.undoDuplicate', 'categories.moreFor'] as const) {
      const text = t(key, { name: 'Mercado' })
      assert.ok(text.includes('Mercado') && !text.includes('{'), `${lang}: ${key}`)
    }
    assert.ok(t('categories.deletedMoved', { name: 'Mercado', count: 2, target: 'Outras' }).includes('Mercado'), lang)
    assert.ok(t('categories.monthTotal', { month: 'novembro de 2026' }).includes('novembro'), lang)
    assert.ok(!t('categories.undoFailed').includes('{'), lang)
  }
})
