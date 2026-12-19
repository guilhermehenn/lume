// Bancos: código COMPE, nome repetido, limite, exclusão como junção (saldo total igual) e o
// "Desfazer" dela, o principal único quando duas janelas gravam ao mesmo tempo, lista (busca sem
// acento, ordem, bancos sem uso), as mesmas regras no backup e a coerência dos saldos.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { limite } from './desempenho'
import { parseData } from '../../src/data/backup'
import { createSeedData, DataError, deleteBank, deleteBankUndoable, duplicateBank, LIMITS, primaryBank, restoreBank, saveBank, saveInvestment, saveReport, saveTransaction, setPrimaryBank, type BankInput } from '../../src/data/model'
import { balanceOverview, bankUsageCounts } from '../../src/data/selectors'
import { diff, pendingCount, rebase } from '../../src/data/sync'
import type { DataState, Transaction } from '../../src/data/types'
import { normalize } from '../../src/lib/text'
import { byBankName, isBankInUse, listBanks, splitByUse } from '../../src/screens/banks/list'
import { createI18n } from '../../src/i18n'

const NOW = '2026-11-21T12:00:00.000Z'
const TODAY = '2026-11-21'

function seed() {
  const s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  return { s, bank, cat }
}

const input = (extra: Partial<BankInput> = {}): BankInput => ({ name: 'Cofrinho', kind: 'savings', color: '#30D158', initialBalance: 0, isPrimary: false, ...extra })

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof DataError, `esperava DataError, veio ${err}`)
    return err.field ? `${err.code}:${err.field}` : err.code
  }
  assert.fail('não lançou erro')
}

describe('cadastro de banco', () => {
  test('código COMPE sempre com 3 dígitos; dinheiro em espécie não tem código', () => {
    const { s } = seed()
    assert.equal(saveBank(s, input({ code: '1' }))[1].code, '001')
    assert.equal(saveBank(s, input({ code: '' }))[1].code, undefined)
    assert.equal(saveBank(s, input({ name: 'Cofrinho', kind: 'cash', code: '260' }))[1].code, undefined)
  })

  test('saldo inicial zero com o "-" (−0 no campo) é gravado como zero, sem sinal', () => {
    const { s, bank } = seed()
    const [created, saved] = saveBank(s, input({ initialBalance: -0 }))
    assert.ok(Object.is(saved.initialBalance, 0))
    assert.ok(Object.is(created.banks.find((b) => b.id === saved.id)!.initialBalance, 0))
    const itau = s.banks.find((b) => b.id === bank('Itaú'))!
    assert.ok(Object.is(saveBank(s, { ...itau, initialBalance: -0 })[1].initialBalance, 0))
    // Na lista, "R$ 0,00" (com −0, "−R$ 0,00" até recarregar).
    assert.equal(createI18n('pt', 'BRL').money(saved.initialBalance), createI18n('pt', 'BRL').money(0))
  })

  test('nome repetido é recusado sem diferença de acento, maiúsculas ou espaços', () => {
    const { s, bank } = seed()
    for (const name of ['Itaú', 'itau', ' ITAU ', 'Itáu']) assert.equal(code(() => saveBank(s, input({ name }))), 'duplicate:name', name)
    // Editar o próprio banco sem trocar o nome, ou só mudar maiúsculas, vale.
    const itau = s.banks.find((b) => b.id === bank('Itaú'))!
    assert.doesNotThrow(() => saveBank(s, { ...input({ name: 'ITAÚ', kind: itau.kind, color: itau.color }), id: itau.id }))
    // Renomear para o nome de outro banco, não.
    assert.equal(code(() => saveBank(s, { ...input({ name: 'nubank' }), id: itau.id })), 'duplicate:name')
    assert.equal(duplicateBank(s, 'Banco  do brasil')?.name, 'Banco do Brasil')
    assert.equal(duplicateBank(s, '   '), undefined)
  })

  test('banco antigo já repetido continua editável enquanto o nome não muda', () => {
    const { s, bank } = seed()
    const nubank = s.banks.find((b) => b.id === bank('Nubank'))!
    const legacy: DataState = { ...s, banks: [...s.banks, { ...nubank, id: 'legado', name: 'nubank' }] }
    const edit = (name: string) => saveBank(legacy, { ...input({ name, kind: nubank.kind, color: '#000000' }), id: 'legado' })
    assert.equal(edit('nubank')[1].color, '#000000')
    assert.equal(edit('NUBANK')[1].name, 'NUBANK')
    assert.equal(code(() => edit('Itaú')), 'duplicate:name')
  })

  test('limite de bancos: o mesmo do backup, para o cofre sempre poder ser restaurado', () => {
    const { s } = seed()
    const banks = Array.from({ length: LIMITS.banks }, (_, i) => ({ ...s.banks[0], id: `b${i}`, name: `Banco ${i}`, isPrimary: false }))
    const full: DataState = { ...s, banks }
    assert.equal(code(() => saveBank(full, input())), 'limit')
    // Editar um banco existente continua valendo.
    assert.doesNotThrow(() => saveBank(full, { ...input({ name: 'Banco 0 renomeado' }), id: 'b0' }))
  })
})

describe('excluir banco', () => {
  function withEntries() {
    const { s, bank, cat } = seed()
    let state = s
    const nubank = bank('Nubank')
    const itau = bank('Itaú')
    state = { ...state, banks: state.banks.map((b) => (b.id === nubank ? { ...b, initialBalance: 450000, isPrimary: true } : b.id === itau ? { ...b, initialBalance: 10000 } : b)) }
    ;[state] = saveTransaction(state, { kind: 'expense', amount: 12000, date: '2026-11-10', bankId: nubank, categoryId: cat('groceries'), counterparty: 'Zaffari' })
    ;[state] = saveTransaction(state, { kind: 'income', amount: 500000, date: '2026-11-05', bankId: nubank, categoryId: cat('salary'), counterparty: 'Salário' })
    ;[state] = saveTransaction(state, { kind: 'expense', amount: 3000, date: '2026-11-11', bankId: itau, categoryId: cat('groceries'), counterparty: 'Padaria' })
    ;[state] = saveInvestment(state, { operation: 'contribution', type: 'cdb', amount: 100000, date: '2026-11-12', bankId: nubank, asset: 'CDB Nubank' })
    ;[state] = saveReport(state, { name: 'Só Nubank', filters: { kinds: [], categoryIds: [], bankIds: [nubank] }, groupBy: 'month' })
    ;[state] = saveReport(state, { name: 'Os dois', filters: { kinds: [], categoryIds: [], bankIds: [nubank, itau] }, groupBy: 'month' })
    ;[state] = saveReport(state, { name: 'Todos', filters: { kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'month' })
    return { state, nubank, itau, bank }
  }

  test('com lançamentos é uma junção: o saldo total não muda e o destino herda saldo inicial e principal', () => {
    const { state, nubank, itau } = withEntries()
    const before = balanceOverview(state, TODAY)
    const next = deleteBank(state, nubank, itau, NOW)
    const after = balanceOverview(next, TODAY)
    assert.equal(after.total, before.total)
    assert.equal(after.byBank.get(itau), before.byBank.get(itau)! + before.byBank.get(nubank)!)
    const target = next.banks.find((b) => b.id === itau)!
    assert.equal(target.initialBalance, 460000)
    assert.equal(target.isPrimary, true)
    assert.equal(primaryBank(next)?.id, itau)
    assert.equal(target.updatedAt, NOW)
    // Lançamentos movidos registram a alteração; os outros ficam como estavam (mesmo objeto).
    const moved = next.transactions.filter((t) => t.counterparty !== 'Padaria')
    assert.ok(moved.every((t) => t.bankId === itau && t.updatedAt === NOW))
    const untouched = next.transactions.find((t) => t.counterparty === 'Padaria')!
    assert.equal(untouched, state.transactions.find((t) => t.counterparty === 'Padaria'))
    assert.ok(next.investments.every((i) => i.bankId === itau && i.updatedAt === NOW))
  })

  test('relatórios salvos: o filtro passa para o destino, sem repetir, e os outros nem mudam', () => {
    const { state, nubank, itau } = withEntries()
    const next = deleteBank(state, nubank, itau, NOW)
    const byName = (name: string) => next.reports.find((r) => r.name === name)!
    assert.deepEqual(byName('Só Nubank').filters.bankIds, [itau])
    assert.deepEqual(byName('Os dois').filters.bankIds, [itau])
    assert.equal(byName('Todos'), state.reports.find((r) => r.name === 'Todos'))
    // O que vai para o servidor: o banco excluído, o destino, 3 movidos e 2 relatórios.
    const changes = diff(state, next)
    assert.equal(pendingCount(changes), 1 + 1 + 3 + 2)
    assert.deepEqual([...changes.deletes.banks], [nubank])
  })

  test('sem lançamentos o banco só sai; o principal fica vago e o saldo inicial deixa de contar', () => {
    const { s, bank } = seed()
    const safra = bank('Safra')
    const state = { ...s, banks: s.banks.map((b) => (b.id === safra ? { ...b, initialBalance: 7000, isPrimary: true } : b)) }
    const next = deleteBank(state, safra, undefined, NOW)
    assert.equal(primaryBank(next), undefined)
    assert.equal(balanceOverview(next, TODAY).total, balanceOverview(state, TODAY).total - 7000)
    // Destino informado sem lançamentos para mover é ignorado.
    const ignored = deleteBank(state, safra, bank('Itaú'), NOW)
    assert.equal(ignored.banks.find((b) => b.id === bank('Itaú'))!.initialBalance, 0)
  })

  test('junção que estouraria o teto do saldo inicial é recusada', () => {
    const { state, nubank, itau } = withEntries()
    const huge = { ...state, banks: state.banks.map((b) => (b.id === nubank || b.id === itau ? { ...b, initialBalance: LIMITS.maxAmount } : b)) }
    assert.equal(code(() => deleteBank(huge, nubank, itau, NOW)), 'invalid:initialBalance')
  })

  test('20 mil lançamentos movidos: exclusão e diferenças para gravar em poucos milissegundos', () => {
    const { s, bank, cat } = seed()
    const nubank = bank('Nubank')
    const itau = bank('Itaú')
    const base: Transaction = { id: '', kind: 'expense', amount: 1000, date: '2026-01-01', bankId: nubank, categoryId: cat('groceries'), counterparty: 'Mercado', createdAt: NOW, updatedAt: NOW }
    const transactions = Array.from({ length: 100_000 }, (_, i) => ({ ...base, id: `t${i}`, bankId: i % 5 === 0 ? nubank : itau }))
    const state: DataState = { ...s, transactions }
    const started = performance.now()
    const next = deleteBank(state, nubank, itau, NOW)
    const changes = diff(state, next)
    const elapsed = performance.now() - started
    assert.equal(changes.upserts.transactions.size, 20_000)
    assert.ok(elapsed < limite(400), `${elapsed.toFixed(0)} ms`)
  })
})

describe('lista de bancos', () => {
  test('busca sem acento e pelo código; ordem: principal, mais usados, nome', () => {
    const { s, bank, cat } = seed()
    let state: DataState = { ...s, banks: s.banks.map((b) => (b.name === 'Safra' ? { ...b, isPrimary: true } : b)) }
    for (let i = 0; i < 3; i++) [state] = saveTransaction(state, { kind: 'expense', amount: 100, date: '2026-11-01', bankId: bank('Itaú'), categoryId: cat('groceries'), counterparty: 'x' })
    ;[state] = saveTransaction(state, { kind: 'expense', amount: 100, date: '2026-11-01', bankId: bank('Nubank'), categoryId: cat('groceries'), counterparty: 'x' })
    const usage = bankUsageCounts(state)
    const names = (q: string) => listBanks(state.banks, usage, normalize(q)).map((b) => b.name)
    assert.deepEqual(names('itau'), ['Itaú'])
    assert.deepEqual(names('341'), ['Itaú'])
    assert.deepEqual(names('BANCO'), ['Banco BV', 'Banco do Brasil'])
    assert.deepEqual(names('').slice(0, 4), ['Safra', 'Itaú', 'Nubank', 'Banco BV'])
    assert.deepEqual(names('nada'), [])
  })

  test('em uso: principal, com saldo inicial ou com lançamentos', () => {
    const { s, bank, cat } = seed()
    let state: DataState = { ...s, banks: s.banks.map((b) => (b.name === 'Inter' ? { ...b, initialBalance: -500 } : b)) }
    ;[state] = saveInvestment(state, { operation: 'contribution', type: 'savings', amount: 100, date: '2026-11-01', bankId: bank('Caixa'), asset: '' })
    ;[state] = saveTransaction(state, { kind: 'income', amount: 100, date: '2026-11-01', bankId: bank('Sicredi'), categoryId: cat('salary'), counterparty: 'x' })
    const usage = bankUsageCounts(state)
    const { used, unused } = splitByUse(listBanks(state.banks, usage, ''), usage)
    // A Carteira (dinheiro em espécie) fica sempre à vista, mesmo sem uso
    assert.deepEqual(used.map((b) => b.name).sort(), ['Caixa', 'Carteira', 'Inter', 'Sicredi'])
    assert.equal(unused.length, 15)
    assert.equal(isBankInUse({ ...state.banks[0], isPrimary: true }, 0), true)
  })
})

describe('backup com as regras do servidor', () => {
  test('código com letras e nome só de espaços são recusados na leitura do arquivo', () => {
    const { s } = seed()
    const json = (banks: DataState['banks']) => JSON.parse(JSON.stringify({ ...s, banks }))
    assert.throws(() => parseData(json([{ ...s.banks[0], code: 'abc' }])))
    assert.throws(() => parseData(json([{ ...s.banks[0], name: '   ' }])))
    assert.doesNotThrow(() => parseData(json([{ ...s.banks[0], code: '1' }])))
  })
})

describe('desfazer, duas janelas e saldos', () => {
  const T0 = '2026-11-01T00:00:00.000Z'
  const LATER = '2026-11-29T12:00:00.000Z'
  const TODAY = '2026-11-29'

  function world() {
    let s: DataState = createSeedData(T0)
    const id = (name: string) => s.banks.find((b) => b.name === name)!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    s = { ...s, banks: s.banks.map((b) => (b.name === 'Nubank' ? { ...b, isPrimary: true, initialBalance: 450_000 } : b.name === 'Itaú' ? { ...b, initialBalance: 20_000 } : b)) }
    const add = (bank: string, amount: number, who: string, kind: 'income' | 'expense' = 'expense') => {
      const [next, saved] = saveTransaction(s, { kind, amount, date: '2026-11-10', bankId: id(bank), categoryId: cat(kind === 'income' ? 'salary' : 'groceries'), counterparty: who }, T0)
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
      id,
      add,
    }
  }

  const sortById = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id))
  const sameData = (a: DataState, b: DataState) => {
    for (const key of ['banks', 'transactions', 'investments', 'reports'] as const) assert.deepEqual(sortById(a[key] as { id: string }[]), sortById(b[key] as { id: string }[]), key)
  }

  describe('"Desfazer" de cada exclusão de banco', () => {
    test('junção desfeita sem nada no meio: o cofre volta exatamente ao que era', () => {
      const w = world()
      w.add('Itaú', 3000, 'Padaria')
      w.add('Itaú', 4500, 'Farmácia')
      ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 100_000, date: '2026-11-05', bankId: w.id('Itaú'), asset: '', issuer: 'Itaú' }, T0)
      ;[w.s] = saveReport(w.s, { name: 'Só Itaú', filters: { kinds: [], categoryIds: [], bankIds: [w.id('Itaú')] }, groupBy: 'category' }, T0)
      const before = w.s
      const [after, deletion] = deleteBankUndoable(before, w.id('Itaú'), w.id('Nubank'), LATER)
      assert.equal(after.banks.some((b) => b.name === 'Itaú'), false)
      assert.equal(balanceOverview(after, TODAY).total, balanceOverview(before, TODAY).total)
      sameData(restoreBank(after, deletion, LATER), before)
    })

    test('com outra exclusão no meio: volta só este banco', () => {
      const w = world()
      w.add('Itaú', 3000, 'Padaria')
      w.add('Inter', 9900, 'Uber')
      const [a, itau] = deleteBankUndoable(w.s, w.id('Itaú'), w.id('Nubank'), LATER)
      const [b] = deleteBankUndoable(a, w.id('Inter'), w.id('Nubank'), LATER)
      const back = restoreBank(b, itau, LATER)
      assert.ok(back.banks.some((x) => x.name === 'Itaú'))
      assert.equal(back.banks.some((x) => x.name === 'Inter'), false)
      assert.deepEqual(back.transactions.filter((t) => t.bankId === w.id('Itaú')).map((t) => t.counterparty), ['Padaria'])
      // O Uber, que era do Inter, continua no Nubank.
      assert.equal(back.transactions.find((t) => t.counterparty === 'Uber')!.bankId, w.id('Nubank'))
    })

    test('com um lançamento novo e um movido editado no meio: o novo fica; o editado volta com a edição', () => {
      const w = world()
      const padaria = w.add('Itaú', 3000, 'Padaria')
      w.add('Itaú', 4500, 'Farmácia')
      const itau = w.id('Itaú')
      const [after, deletion] = deleteBankUndoable(w.s, itau, w.id('Nubank'), LATER)
      w.s = after
      w.add('Nubank', 2500, 'Café')
      const moved = w.s.transactions.find((t) => t.id === padaria.id)!
      ;[w.s] = saveTransaction(w.s, { ...moved, amount: 3500 }, '2026-11-29T13:00:00.000Z')
      const back = restoreBank(w.s, deletion, '2026-11-29T14:00:00.000Z')
      assert.ok(back.transactions.some((t) => t.counterparty === 'Café'))
      const edited = back.transactions.find((t) => t.id === padaria.id)!
      assert.equal(edited.bankId, itau)
      assert.equal(edited.amount, 3500)
      // A Farmácia não mudou depois: volta exatamente como era (até a data de alteração).
      assert.deepEqual(
        back.transactions.find((t) => t.counterparty === 'Farmácia'),
        deletion.transactions.find((t) => t.counterparty === 'Farmácia'),
      )
    })

    test('lançamento movido de novo pela pessoa para outro banco fica onde ela pôs', () => {
      const w = world()
      const padaria = w.add('Itaú', 3000, 'Padaria')
      const [after, deletion] = deleteBankUndoable(w.s, w.id('Itaú'), w.id('Nubank'), LATER)
      w.s = after
      ;[w.s] = saveTransaction(w.s, { ...w.s.transactions.find((t) => t.id === padaria.id)!, bankId: w.id('Inter') })
      const back = restoreBank(w.s, deletion, LATER)
      assert.equal(back.transactions.find((t) => t.id === padaria.id)!.bankId, w.id('Inter'))
    })

    test('principal: volta se o destino ainda é o principal por causa da junção; senão, fica a escolha feita depois', () => {
      const w = world()
      w.add('Nubank', 1000, 'Pix')
      const [after, deletion] = deleteBankUndoable(w.s, w.id('Nubank'), w.id('Itaú'), LATER)
      assert.equal(after.banks.find((b) => b.isPrimary)!.name, 'Itaú')
      assert.equal(restoreBank(after, deletion, LATER).banks.find((b) => b.isPrimary)!.name, 'Nubank')
      const chosen = setPrimaryBank(after, w.id('Inter'))
      assert.equal(restoreBank(chosen, deletion, LATER).banks.find((b) => b.isPrimary)!.name, 'Inter')
      assert.equal(restoreBank(chosen, deletion, LATER).banks.filter((b) => b.isPrimary).length, 1)
    })

    test('banco sem uso: só volta, com o saldo inicial; principal só se não houver outro', () => {
      const w = world()
      const [after, deletion] = deleteBankUndoable(w.s, w.id('Nubank'), undefined, LATER)
      assert.equal(after.banks.some((b) => b.isPrimary), false)
      const back = restoreBank(after, deletion, LATER)
      assert.deepEqual(back.banks.find((b) => b.name === 'Nubank'), w.s.banks.find((b) => b.name === 'Nubank'))
    })

    test('relatório salvo: volta ao filtro de antes, a não ser que tenha sido mudado depois', () => {
      const w = world()
      w.add('Itaú', 3000, 'Padaria')
      let saved
      ;[w.s, saved] = saveReport(w.s, { name: 'Só Itaú', filters: { kinds: [], categoryIds: [], bankIds: [w.id('Itaú')] }, groupBy: 'category' }, T0)
      const [after, deletion] = deleteBankUndoable(w.s, w.id('Itaú'), w.id('Nubank'), LATER)
      assert.deepEqual(after.reports[0].filters.bankIds, [w.id('Nubank')])
      assert.deepEqual(restoreBank(after, deletion, LATER).reports[0].filters.bankIds, [w.id('Itaú')])
      const [changed] = saveReport(after, { ...saved, filters: { ...saved.filters, bankIds: [w.id('Inter')] } }, LATER)
      assert.deepEqual(restoreBank(changed, deletion, LATER).reports[0].filters.bankIds, [w.id('Inter')])
    })

    test('recusa: já voltou, nome igual criado depois e limite de bancos', () => {
      const w = world()
      const [after, deletion] = deleteBankUndoable(w.s, w.id('Itaú'), undefined, LATER)
      const back = restoreBank(after, deletion, LATER)
      assert.throws(() => restoreBank(back, deletion, LATER), (e: unknown) => e instanceof DataError && e.field === 'id')
      const [withSameName] = saveBank(after, { name: 'itau', kind: 'checking', color: '#FF9500', initialBalance: 0, isPrimary: false } as BankInput)
      assert.throws(() => restoreBank(withSameName, deletion, LATER), (e: unknown) => e instanceof DataError && e.code === 'duplicate')
      let full = after
      while (full.banks.length < LIMITS.banks) [full] = saveBank(full, { name: `Banco ${full.banks.length}`, kind: 'other', color: '#8E8E93', initialBalance: 0, isPrimary: false })
      assert.throws(() => restoreBank(full, deletion, LATER), (e: unknown) => e instanceof DataError && e.code === 'limit')
    })

    test('destino juntado a outro banco depois: o "Desfazer" da primeira junção é recusado e o total não muda', () => {
      const w = world()
      w.add('Itaú', 3000, 'Padaria')
      w.add('Nubank', 12_000, 'Zaffari')
      w.add('Inter', 9900, 'Uber')
      const total = balanceOverview(w.s, TODAY).total
      const [a, itau] = deleteBankUndoable(w.s, w.id('Itaú'), w.id('Nubank'), LATER)
      const [b, nubank] = deleteBankUndoable(a, w.id('Nubank'), w.id('Inter'), LATER)
      assert.equal(balanceOverview(b, TODAY).total, total)
      // Antes, o Itaú voltava com o saldo inicial de R$ 200, que continuava somado no Inter.
      assert.throws(() => restoreBank(b, itau, LATER), (e: unknown) => e instanceof DataError && e.field === 'target')
      // Na ordem inversa, os dois voltam e o total fica igual.
      const back = restoreBank(restoreBank(b, nubank, LATER), itau, LATER)
      assert.equal(balanceOverview(back, TODAY).total, total)
      assert.deepEqual(back.transactions.filter((t) => t.bankId === w.id('Itaú')).map((t) => t.counterparty), ['Padaria'])
    })

    test('200 junções e desfazeres sorteados: o saldo total nunca muda', () => {
      let seed = 105
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
      const w = world()
      for (let i = 0; i < 300; i++) w.add(w.s.banks[Math.floor(rnd() * 6)].name, 1 + Math.floor(rnd() * 100_000), `L${i}`, rnd() < 0.3 ? 'income' : 'expense')
      const total = balanceOverview(w.s, TODAY).total
      for (let k = 0; k < 200; k++) {
        const used = w.s.banks.filter((b) => w.s.transactions.some((t) => t.bankId === b.id))
        const from = used[Math.floor(rnd() * used.length)]
        const others = w.s.banks.filter((b) => b.id !== from.id)
        const to = others[Math.floor(rnd() * others.length)]
        const [after, deletion] = deleteBankUndoable(w.s, from.id, to.id, LATER)
        assert.equal(balanceOverview(after, TODAY).total, total)
        const back = restoreBank(after, deletion, LATER)
        assert.equal(balanceOverview(back, TODAY).total, total)
        assert.equal(back.banks.filter((b) => b.isPrimary).length, w.s.banks.filter((b) => b.isPrimary).length)
        // Segue às vezes com a junção, às vezes com o desfeito (sem deixar o cofre com um banco só).
        w.s = rnd() < 0.5 || after.banks.length < 3 ? back : after
      }
    })
  })

  test('junção de 20 mil lançamentos num cofre com 100 mil, e o "Desfazer": rápidos', () => {
    const w = world()
    const nubank = w.id('Nubank')
    const itau = w.id('Itaú')
    const category = w.s.categories.find((c) => c.kind === 'expense')!.id
    const transactions = Array.from({ length: 100_000 }, (_, i) => ({
      id: `t${i}`,
      kind: 'expense' as const,
      amount: 100 + (i % 997),
      date: `2025-${String(1 + (i % 12)).padStart(2, '0')}-10`,
      bankId: i % 5 === 0 ? itau : nubank,
      categoryId: category,
      counterparty: `L${i}`,
      createdAt: T0,
      updatedAt: T0,
    }))
    const s = { ...w.s, transactions }
    let started = performance.now()
    const [after, deletion] = deleteBankUndoable(s, itau, nubank, LATER)
    const merge = diff(s, after)
    const merged = performance.now() - started
    started = performance.now()
    const back = restoreBank(after, deletion, LATER)
    const undo = diff(after, back)
    const restored = performance.now() - started
    console.log(`  junção: ${merged.toFixed(1)} ms; desfazer: ${restored.toFixed(1)} ms`)
    assert.equal(merge.upserts.transactions.size, 20_000)
    assert.equal(undo.upserts.transactions.size, 20_000)
    assert.equal(back.transactions.filter((t) => t.bankId === itau).length, 20_000)
    assert.ok(merged < limite(400) && restored < limite(400), `${merged.toFixed(1)} / ${restored.toFixed(1)} ms`)
  })

  describe('duas janelas gravando ao mesmo tempo', () => {
    test('o principal escolhido aqui vale, e o da outra janela deixa de ser, no mesmo lote', () => {
      const w = world()
      const base = w.s
      // Aqui: o Nubank (principal) muda de nome. Na outra janela: o Itaú virou o principal.
      const [mine] = saveBank(base, { ...base.banks.find((b) => b.name === 'Nubank')!, name: 'Nubank PF' }, LATER)
      const pending = diff(base, mine)
      const server = setPrimaryBank(base, w.id('Itaú'))
      const merged = rebase(server, pending)
      assert.deepEqual(merged.banks.filter((b) => b.isPrimary).map((b) => b.name), ['Nubank PF'])
      // O Itaú (sem o principal) entra no lote, para o servidor receber um só principal.
      assert.equal((pending.upserts.banks.get(w.id('Itaú')) as { isPrimary: boolean } | undefined)?.isPrimary, false)
    })

    test('sem principal nas mudanças daqui, o da outra janela fica', () => {
      const w = world()
      const base = w.s
      const [withTx] = saveTransaction(base, { kind: 'expense', amount: 100, date: TODAY, bankId: w.id('Inter'), categoryId: base.categories.find((c) => c.kind === 'expense')!.id, counterparty: 'X' }, LATER)
      const pending = diff(base, withTx)
      const merged = rebase(setPrimaryBank(base, w.id('Itaú')), pending)
      assert.deepEqual(merged.banks.filter((b) => b.isPrimary).map((b) => b.name), ['Itaú'])
      assert.equal(pending.upserts.banks.size, 0)
    })
  })

  test('ordem por nome sem diferença de maiúsculas e com números', () => {
    const names = ['banco 10', 'Banco 2', 'ágora', 'Inter'].map((name) => ({ name }))
    assert.deepEqual([...names].sort(byBankName).map((b) => b.name), ['ágora', 'Banco 2', 'banco 10', 'Inter'])
  })

  test('textos da tela nos três idiomas', () => {
    for (const lang of ['pt', 'en', 'es'] as const) {
      const t = createI18n(lang, 'BRL').t
      for (const key of ['banks.deletedNamed', 'banks.restored', 'banks.undoDuplicate', 'banks.undoFailed', 'banks.moreFor'] as const) {
        const text = t(key, { name: 'Itaú' })
        assert.ok(text && text !== key && text.includes('Itaú') !== (key === 'banks.undoFailed'), `${lang}: ${key}`)
      }
    }
  })
})
