// Relatórios: relatório salvo (nome, período relativo, filtros limpos) e o "Desfazer" da
// exclusão, outra janela excluindo o que um relatório filtra, filtros e agrupamento sem acento,
// meses de um período longo, médias por mês, a posição em 31/12 (PGBL, CNPJ, resultado) e a
// veracidade dos cálculos de cada aba contra uma conta feita aqui.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { limite } from './desempenho'
import { parseData } from '../../src/data/backup'
import { availableYears, yearPositions } from '../../src/data/exporters'
import { createSeedData, DataError, deleteBank, deleteCategory, deleteReportUndoable, LIMITS, restoreReport, saveInvestment, saveReport, saveTransaction, type InvestmentInput } from '../../src/data/model'
import { categoryTotals, counterpartyLabels, filterTransactions, groupTransactions, monthlyAverages, monthlySeries, periodSummary } from '../../src/data/selectors'
import type { DataState, Investment, Kind, ReportFilters, ReportGroupBy, SavedReport, Transaction } from '../../src/data/types'
import { monthsBetween, reportPeriod } from '../../src/lib/period'
import { createI18n, exportContext } from '../../src/i18n'
import { diff, rebase } from '../../src/data/sync'
import { monthOf } from '../../src/lib/dates'
import { normalize } from '../../src/lib/text'
import { listOrTable, tableWidth, type TableColumn } from '../../src/screens/reports/parts'

const NOW = '2026-11-21T12:00:00.000Z'

function seed() {
  let s: DataState = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string, extra: { note?: string; bankName?: string } = {}) => {
    ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank(extra.bankName ?? 'Nubank'), categoryId: cat(key), counterparty: who, note: extra.note })
  }
  return {
    get s() {
      return s
    },
    set s(next: DataState) {
      s = next
    },
    bank,
    cat,
    add,
  }
}

const filters = (extra: Partial<ReportFilters> = {}): ReportFilters => ({ kinds: [], categoryIds: [], bankIds: [], ...extra })

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof DataError, `esperava DataError, veio ${err}`)
    return err.field ? `${err.code}:${err.field}` : err.code
  }
  assert.fail('não lançou erro')
}

describe('relatório salvo', () => {
  test('nome sem repetir, período em ordem e filtros limpos (sem repetição e só o que existe)', () => {
    const w = seed()
    const [state, saved] = saveReport(w.s, {
      name: '  Gastos   com o carro ',
      filters: filters({ from: '2026-11-01', to: '2026-11-30', preset: 'thisMonth', kinds: ['expense', 'expense'], bankIds: [w.bank('Itaú'), w.bank('Itaú'), 'nao-existe'], categoryIds: [w.cat('transport')], text: '  posto   ipiranga ' }),
      groupBy: 'counterparty',
    }, NOW)
    assert.equal(saved.name, 'Gastos com o carro')
    assert.deepEqual(saved.filters, { from: '2026-11-01', to: '2026-11-30', preset: 'thisMonth', kinds: ['expense'], bankIds: [w.bank('Itaú')], categoryIds: [w.cat('transport')], text: 'posto ipiranga' })
    assert.equal(code(() => saveReport(state, { name: 'gastos com o CARRO', filters: filters(), groupBy: 'category' })), 'duplicate:name')
    // Atualizar o próprio relatório com o mesmo nome vale.
    assert.doesNotThrow(() => saveReport(state, { id: saved.id, name: 'Gastos com o carro', filters: filters(), groupBy: 'month' }))
    assert.equal(code(() => saveReport(state, { name: 'Outro', filters: filters({ from: '2026-12-01', to: '2026-11-01' }), groupBy: 'category' })), 'invalid:period')
    assert.equal(code(() => saveReport(state, { name: 'Outro', filters: filters({ from: '2026-02-30' }), groupBy: 'category' })), 'invalid:period')
    assert.doesNotThrow(() => parseData(JSON.parse(JSON.stringify(state))))
  })

  test('limite de relatórios: o mesmo do backup', () => {
    const w = seed()
    const reports: SavedReport[] = Array.from({ length: LIMITS.reports }, (_, i) => ({ id: `r${i}`, name: `R ${i}`, filters: filters(), groupBy: 'category', createdAt: NOW }))
    const full = { ...w.s, reports }
    assert.equal(code(() => saveReport(full, { name: 'Mais um', filters: filters(), groupBy: 'category' })), 'limit')
    assert.doesNotThrow(() => saveReport(full, { id: 'r0', name: 'R 0 novo', filters: filters(), groupBy: 'category' }))
  })

  test('"Este mês" salvo abre no mês de hoje; datas escolhidas abrem como foram salvas', () => {
    const december = new Date(2026, 11, 10, 12)
    assert.deepEqual(reportPeriod({ preset: 'thisMonth', from: '2026-11-01', to: '2026-11-30' }, december), { preset: 'thisMonth', from: '2026-12-01', to: '2026-12-31' })
    assert.deepEqual(reportPeriod({ preset: 'lastYear' }, december), { preset: 'lastYear', from: '2025-01-01', to: '2025-12-31' })
    // Relatório de antes da v0.3.8 (sem preset): datas fixas.
    assert.deepEqual(reportPeriod({ from: '2026-03-01', to: '2026-03-31' }, december), { preset: 'custom', from: '2026-03-01', to: '2026-03-31' })
    assert.equal(reportPeriod({}, december), null)
  })

  test('o backup aceita o período relativo e recusa um desconhecido', () => {
    const w = seed()
    const [state] = saveReport(w.s, { name: 'Mês', filters: filters({ preset: 'last3' }), groupBy: 'category' }, NOW)
    assert.doesNotThrow(() => parseData(JSON.parse(JSON.stringify(state))))
    const bad = JSON.parse(JSON.stringify(state))
    bad.reports[0].filters.preset = 'nextYear'
    assert.throws(() => parseData(bad))
  })
})

describe('personalizado', () => {
  test('texto sem acento e sem maiúsculas, em quem pagou/recebeu e na observação', () => {
    const w = seed()
    w.add('expense', 1000, '2026-11-02', 'Café Colombo', 'restaurants')
    w.add('expense', 2000, '2026-11-03', 'Mercado', 'groceries', { note: 'Pão de açúcar' })
    w.add('income', 5000, '2026-11-04', 'Salário', 'salary', { bankName: 'Itaú' })
    const find = (f: Partial<ReportFilters>) => filterTransactions(w.s, filters(f)).map((t) => t.counterparty).sort()
    assert.deepEqual(find({ text: 'cafe' }), ['Café Colombo'])
    assert.deepEqual(find({ text: 'ACUCAR' }), ['Mercado'])
    assert.deepEqual(find({ kinds: ['income'] }), ['Salário'])
    assert.deepEqual(find({ bankIds: [w.bank('Itaú')] }), ['Salário'])
    assert.deepEqual(find({ categoryIds: [w.cat('groceries')], from: '2026-11-03', to: '2026-11-03' }), ['Mercado'])
    assert.deepEqual(find({ from: '2026-11-05' }), [])
  })

  test('agrupar por quem pagou/recebeu junta grafias diferentes do mesmo nome', () => {
    const w = seed()
    w.add('expense', 1000, '2026-11-02', 'Padaria do Zé', 'groceries')
    w.add('expense', 500, '2026-11-03', 'padaria do ze ', 'groceries')
    w.add('expense', 700, '2026-11-04', 'Posto', 'transport')
    const list = filterTransactions(w.s, filters())
    const rows = groupTransactions(list, 'counterparty')
    assert.equal(rows.length, 2)
    assert.equal(rows[0].count, 2)
    assert.equal(rows[0].expense, 1500)
    assert.equal(counterpartyLabels(list).get(rows[0].key), 'Padaria do Zé')
  })

  test('meses de um período longo: todos, sem o teto de 36 que cortava os mais recentes', () => {
    const months = monthsBetween('2020-01-01', '2025-12-31')
    assert.equal(months.length, 72)
    assert.equal(months.at(-1), '2025-12')
    assert.deepEqual(monthsBetween('2026-11-10', '2026-11-20'), ['2026-11'])
  })
})

describe('investimentos para o IR', () => {
  const ctx = exportContext(createI18n('pt', 'BRL'), 'Maria Souza')

  test('PGBL fica no fim, sem grupo; CNPJ mais recente; resultado só do ano', () => {
    const w = seed()
    const xp = w.bank('XP Investimentos')
    let s = w.s
    const op = (input: Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>, i: number) => {
      ;[s] = saveInvestment(s, { asset: '', bankId: xp, ...input } as InvestmentInput, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString())
    }
    op({ operation: 'contribution', type: 'pension', plan: 'pgbl', amount: 100000, date: '2026-03-01', asset: 'PGBL XP' }, 0)
    op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2025-06-01', asset: 'PETR4', quantity: 100, unitPrice: 1000 }, 1)
    op({ operation: 'redemption', type: 'stock', amount: 60000, date: '2026-05-01', asset: 'PETR4', quantity: 50, unitPrice: 1200 }, 2)
    op({ operation: 'contribution', type: 'fii', amount: 10000, date: '2026-01-10', asset: 'HGLG11', quantity: 1, unitPrice: 10000, issuerCnpj: '11.728.688/0001-47' }, 3)
    const rows = yearPositions(s, 2026, ctx)
    assert.deepEqual(rows.map((r) => r.asset), ['PETR4', 'HGLG11', 'PGBL XP'])
    assert.equal(rows.at(-1)!.group, '')
    assert.equal(rows.find((r) => r.asset === 'HGLG11')!.cnpj, '11.728.688/0001-47')
    const petr = rows.find((r) => r.asset === 'PETR4')!
    assert.equal(petr.costPrevious, 100000)
    assert.equal(petr.costCurrent, 50000)
    assert.equal(petr.realized, 10000)
  })

  test('20 mil operações em 500 ativos: posição do ano em poucos milissegundos', () => {
    const w = seed()
    const xp = w.bank('XP Investimentos')
    const investments: Investment[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `i${i}`,
      operation: 'contribution',
      type: 'fii',
      asset: `FII${i % 500}`,
      bankId: xp,
      amount: 10000,
      quantity: 1,
      unitPrice: 10000,
      issuerCnpj: i % 7 === 0 ? '11.728.688/0001-47' : undefined,
      date: `${2020 + (i % 6)}-0${1 + (i % 9)}-10`,
      createdAt: NOW,
      updatedAt: NOW,
    }))
    const state = { ...w.s, investments }
    const started = performance.now()
    const rows = yearPositions(state, 2025, ctx)
    const elapsed = performance.now() - started
    assert.equal(rows.length, 500)
    assert.ok(elapsed < limite(300), `${elapsed.toFixed(0)} ms`)
    assert.ok(availableYears(state, new Date(2026, 10, 21)).includes(2026))
  })
})

const T0 = '2026-11-01T00:00:00.000Z'
const LATER = '2026-11-29T12:00:00.000Z'

function world() {
  let s: DataState = createSeedData(T0)
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const bank = s.banks.find((b) => b.name === 'Nubank')!.id
  const report = (name: string, categoryIds: string[] = [], bankIds: string[] = []) => {
    const [next, saved] = saveReport(s, { name, filters: { kinds: ['expense'], categoryIds, bankIds, preset: 'thisMonth' }, groupBy: 'category' }, T0)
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
    report,
  }
}

describe('"Desfazer" da exclusão de um relatório salvo', () => {
  test('sem nada no meio, o relatório volta exatamente como era (no fim da lista, como no servidor)', () => {
    const w = world()
    w.report('Carro', [w.cat('transport')])
    w.report('Mercado', [w.cat('groceries')])
    w.report('Lazer')
    const before = w.s
    const [after, deletion] = deleteReportUndoable(before, before.reports[1].id)
    assert.deepEqual(after.reports.map((r) => r.name), ['Carro', 'Lazer'])
    const back = restoreReport(after, deletion)
    assert.deepEqual(back.reports.map((r) => r.name), ['Carro', 'Lazer', 'Mercado'])
    assert.deepEqual(back.reports[2], before.reports[1])
    assert.deepEqual({ ...back, reports: [] }, { ...before, reports: [] })
  })

  test('duas exclusões seguidas: cada "Desfazer" traz o seu, em qualquer ordem', () => {
    const w = world()
    const a = w.report('Carro')
    const b = w.report('Mercado')
    const [s1, da] = deleteReportUndoable(w.s, a.id)
    const [s2, db] = deleteReportUndoable(s1, b.id)
    const backA = restoreReport(s2, da)
    assert.deepEqual(backA.reports.map((r) => r.name), ['Carro'])
    assert.deepEqual(restoreReport(backA, db).reports.map((r) => r.name), ['Carro', 'Mercado'])
    assert.deepEqual(restoreReport(s2, db).reports.map((r) => r.name), ['Mercado'])
  })

  test('outra alteração no meio continua; a categoria excluída nesse meio-tempo sai do filtro', () => {
    const w = world()
    const pets = w.cat('pets')
    const r = w.report('Bichos', [pets, w.cat('groceries')], [w.bank])
    const [s1, d] = deleteReportUndoable(w.s, r.id)
    const [s2] = saveReport(s1, { name: 'Outro', filters: { kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'month' }, LATER)
    const s3 = deleteCategory(s2, pets)
    const back = restoreReport(s3, d)
    assert.deepEqual(back.reports.map((x) => x.name), ['Outro', 'Bichos'])
    assert.deepEqual(back.reports[1].filters.categoryIds, [w.cat('groceries')])
    assert.deepEqual(back.reports[1].filters.bankIds, [w.bank])
  })

  test('recusas: já voltou, outro relatório ganhou o nome (sem acento e maiúsculas), limite', () => {
    const w = world()
    const r = w.report('Gastos do mês')
    const [s1, d] = deleteReportUndoable(w.s, r.id)
    assert.throws(() => restoreReport(restoreReport(s1, d), d), (e) => e instanceof DataError && e.code === 'invalid')
    const [s2] = saveReport(s1, { name: 'GASTOS DO MES', filters: { kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'month' }, LATER)
    assert.throws(() => restoreReport(s2, d), (e) => e instanceof DataError && e.code === 'duplicate')
    let full = s1
    for (let i = 0; i < LIMITS.reports; i++) [full] = saveReport(full, { name: `R${i}`, filters: { kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'month' }, LATER)
    assert.throws(() => restoreReport(full, d), (e) => e instanceof DataError && e.code === 'limit')
  })
})

describe('outra janela gravou antes (rebase)', () => {
  test('relatório salvo aqui com a categoria que a outra janela excluiu: a categoria sai do filtro, o resto do lote fica', () => {
    const w = world()
    const base = w.s
    const pets = w.cat('pets')
    let local = base
    ;[local] = saveReport(local, { name: 'Bichos e mercado', filters: { kinds: ['expense'], categoryIds: [pets, w.cat('groceries')], bankIds: [] }, groupBy: 'category' }, LATER)
    ;[local] = saveTransaction(local, { kind: 'expense', amount: 1_000, date: '2026-11-12', bankId: w.bank, categoryId: w.cat('groceries'), counterparty: 'Pão' }, LATER)
    const pending = diff(base, local)
    const server = deleteCategory(base, pets)
    const merged = rebase(server, pending, local)
    const saved = merged.reports.find((r) => r.name === 'Bichos e mercado')!
    assert.deepEqual(saved.filters.categoryIds, [w.cat('groceries')])
    assert.deepEqual((pending.upserts.reports.get(saved.id) as typeof saved).filters.categoryIds, [w.cat('groceries')])
    assert.equal(pending.upserts.transactions.size, 1)
    assert.equal(merged.categories.some((c) => c.id === pets), false)
  })

  test('categoria (ou banco) excluída aqui que um relatório salvo lá filtra: sai do filtro dele, no mesmo lote', () => {
    const w = world()
    const base = w.s
    const pets = w.cat('pets')
    const inter = base.banks.find((b) => b.name === 'Inter')!.id
    const local = deleteBank(deleteCategory(base, pets), inter)
    const pending = diff(base, local)
    const [server, there] = saveReport(base, { name: 'Lá', filters: { kinds: [], categoryIds: [pets], bankIds: [inter, w.bank] }, groupBy: 'bank' }, LATER)
    const merged = rebase(server, pending, local)
    const fixed = merged.reports.find((r) => r.id === there.id)!
    assert.deepEqual(fixed.filters.categoryIds, [])
    assert.deepEqual(fixed.filters.bankIds, [w.bank])
    assert.ok(pending.upserts.reports.has(there.id))
    assert.ok(pending.deletes.categories.has(pets) && pending.deletes.banks.has(inter))
  })

  test('sem conflito de referência, os relatórios não entram no lote', () => {
    const w = world()
    w.report('Mercado', [w.cat('groceries')])
    const base = w.s
    const [local] = saveTransaction(base, { kind: 'expense', amount: 100, date: '2026-11-12', bankId: w.bank, categoryId: w.cat('groceries'), counterparty: 'X' }, LATER)
    const pending = diff(base, local)
    const server = deleteCategory(base, w.cat('pets'))
    const merged = rebase(server, pending, local)
    assert.equal(pending.upserts.reports.size, 0)
    assert.equal(merged.reports[0], server.reports[0])
  })
})

/** Cofre com lançamentos sorteados (sempre os mesmos: gerador com semente). */
function randomWorld(seed: number, count = 400) {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  let s: DataState = createSeedData(T0)
  const banks = s.banks.slice(0, 4).map((b) => b.id)
  const cats = (kind: Kind) => s.categories.filter((c) => c.kind === kind).map((c) => c.id)
  const names = ['Padaria do Zé', 'padaria do ze', 'Café Central', 'CAFE CENTRAL', 'Uber', 'Salário', 'Aluguel']
  for (let i = 0; i < count; i++) {
    const kind: Kind = rnd() < 0.2 ? 'income' : 'expense'
    const list = cats(kind)
    const month = 1 + Math.floor(rnd() * 14)
    const date = `${month > 12 ? 2027 : 2026}-${String(((month - 1) % 12) + 1).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`
    ;[s] = saveTransaction(
      s,
      { kind, amount: 1 + Math.floor(rnd() * 500_000), date, bankId: banks[Math.floor(rnd() * banks.length)], categoryId: list[Math.floor(rnd() * list.length)], counterparty: names[Math.floor(rnd() * names.length)] },
      T0,
    )
  }
  return { s, rnd, banks }
}

describe('veracidade: cada cálculo contra a conta lançamento por lançamento', () => {
  test('visão geral, por categoria, evolução e personalizado (60 cofres sorteados)', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { s, rnd, banks } = randomWorld(seed, 150)
      const from = `2026-${String(1 + Math.floor(rnd() * 6)).padStart(2, '0')}-01`
      const to = `2026-${String(7 + Math.floor(rnd() * 6)).padStart(2, '0')}-28`
      const inside = s.transactions.filter((t) => t.date >= from && t.date <= to)
      const sum = (list: Transaction[], kind: Kind) => list.filter((t) => t.kind === kind).reduce((a, t) => a + t.amount, 0)
      const summary = periodSummary(s, from, to)
      assert.equal(summary.income, sum(inside, 'income'))
      assert.equal(summary.expense, sum(inside, 'expense'))
      for (const kind of ['expense', 'income'] as Kind[]) {
        const totals = categoryTotals(s, kind, from, to)
        assert.equal(totals.reduce((a, g) => a + g.total, 0), sum(inside, kind))
        for (const g of totals) assert.equal(g.total, sum(inside.filter((t) => t.categoryId === g.key), kind))
      }
      const months = ['2026-01', '2026-06', '2026-12', '2027-02']
      for (const p of monthlySeries(s, months)) {
        const m = s.transactions.filter((t) => monthOf(t.date) === p.month)
        assert.equal(p.income, sum(m, 'income'))
        assert.equal(p.expense, sum(m, 'expense'))
      }
      const bankIds = rnd() < 0.5 ? [banks[0]] : []
      const list = filterTransactions(s, { from, to, kinds: [], categoryIds: [], bankIds, text: rnd() < 0.3 ? 'cafe' : undefined })
      for (const groupBy of ['category', 'bank', 'month', 'counterparty'] as ReportGroupBy[]) {
        const rows = groupTransactions(list, groupBy)
        assert.equal(rows.reduce((a, r) => a + r.count, 0), list.length)
        assert.equal(rows.reduce((a, r) => a + r.expense, 0), sum(list, 'expense'))
        if (groupBy === 'counterparty') {
          // "Padaria do Zé" e "padaria do ze" num grupo só.
          assert.equal(new Set(rows.map((r) => r.key)).size, new Set(list.map((t) => normalize(t.counterparty))).size)
        }
      }
    }
  })

  test('médias por mês: só os meses que já começaram, sem o agendado dos meses seguintes', () => {
    let s: DataState = createSeedData(T0)
    const bank = s.banks[0].id
    const rent = s.categories.find((c) => c.nameKey === 'housing')!.id
    // Aluguel de 2.000 de janeiro a dezembro de 2026 (dezembro ainda agendado em novembro).
    for (let m = 1; m <= 12; m++) [s] = saveTransaction(s, { kind: 'expense', amount: 200_000, date: `2026-${String(m).padStart(2, '0')}-05`, bankId: bank, categoryId: rent, counterparty: 'Imobiliária' }, T0)
    const avg = monthlyAverages(s, '2026-01-01', '2026-12-31', '2026-11-29')!
    assert.equal(avg.months, 11)
    // Com o agendado de dezembro, seriam 24.000 / 11 = 2.181,82 por mês, mais do que o aluguel.
    assert.equal(avg.expense, 200_000)
    assert.equal(monthlyAverages(s, '2026-11-01', '2026-11-30', '2026-11-29'), null)
    assert.equal(monthlyAverages(s, '2027-01-01', '2027-03-31', '2026-11-29'), null)
    assert.equal(monthlyAverages(s, '2025-01-01', '2025-12-31', '2026-11-29')!.months, 12)
  })

  test('100 mil lançamentos com 30 mil "Pago a": filtrar e agrupar cabe numa tecla', () => {
    const s: DataState = { ...createSeedData(T0), transactions: [] }
    const bank = s.banks[0].id
    const cat = s.categories.find((c) => c.kind === 'expense')!.id
    s.transactions = Array.from({ length: 100_000 }, (_, i) => ({
      id: `t${i}`,
      kind: 'expense' as const,
      amount: 100 + (i % 997),
      date: `2026-${String((i % 12) + 1).padStart(2, '0')}-10`,
      bankId: bank,
      categoryId: cat,
      counterparty: `Loja ${i % 30_000}`,
      createdAt: T0,
      updatedAt: T0,
    }))
    const filters = { from: '2026-01-01', to: '2026-12-31', kinds: [], categoryIds: [], bankIds: [] }
    groupTransactions(filterTransactions(s, filters), 'counterparty')
    const t0 = performance.now()
    const rows = groupTransactions(filterTransactions(s, { ...filters, text: 'loja 1' }), 'counterparty')
    const ms = performance.now() - t0
    assert.equal(rows.length, 11_111)
    assert.ok(ms < limite(400), `${ms.toFixed(1)} ms`)
  })
})

test('textos da tela nos três idiomas', () => {
  for (const lang of ['pt', 'en', 'es'] as const) {
    const t = createI18n(lang, 'BRL').t
    for (const key of ['reports.deletedNamed', 'reports.restored', 'reports.undoDuplicate'] as const) {
      const text = t(key, { name: 'Carro' })
      assert.ok(text.includes('Carro') && !text.includes('{'), `${lang}: ${key}`)
    }
    assert.ok(t('reports.showMore', { count: 3 }).includes('3'), lang)
    assert.ok(!t('reports.undoFailed').includes('{') && !t('reports.drillPrefix').includes('{'), lang)
  }
})

describe('tabela ou lista', () => {
  // Evolução em português, 12 meses com receitas de R$ 9.734,56 e despesas de R$ 7.483,33 por mês
  // e R$ 1.500,00 aplicados: no Chrome, a tabela mede 705 px no mínimo.
  const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'].map((m) => `${m} de 2026`)
  const evolution = (scale: number): TableColumn[] => {
    const i18n = createI18n('pt', 'BRL')
    const all = (monthly: number) => [...months.map(() => i18n.money(monthly * scale)), i18n.money(monthly * scale * 12)]
    return [
      { pad: 48, header: 'Mês', words: [...months, 'Total'] },
      { pad: 24, header: 'Receitas', numbers: all(973_456) },
      { pad: 24, header: 'Despesas', numbers: all(748_333) },
      { pad: 24, header: 'Saldo', numbers: all(225_123) },
      { pad: 24, header: 'Taxa de poupança', numbers: ['23,1%'] },
      { pad: 48, header: 'Investido (líquido)', numbers: all(150_000) },
    ]
  }

  test('a estimativa nunca fica abaixo da medida no navegador (senão a tabela passa do cartão) e fica perto dela', () => {
    const px = tableWidth(evolution(1))
    assert.ok(px >= 705, `${px}`)
    assert.ok(px <= 705 * 1.1, `${px}`)
  })

  test('valores maiores pedem mais largura; o cabeçalho conta, e a margem da etiqueta só nas linhas', () => {
    assert.ok(tableWidth(evolution(60)) > tableWidth(evolution(1)))
    const header = tableWidth([{ pad: 0, header: 'Grupo · Código', nowrap: true, numbers: ['03 · 01'], extra: 12 }])
    assert.equal(header, tableWidth([{ pad: 0, header: 'Grupo · Código', nowrap: true }]))
    assert.ok(tableWidth([{ pad: 0, header: 'Taxa de poupança' }]) < tableWidth([{ pad: 0, header: 'Taxa de poupança', nowrap: true }]))
    // O nome do grupo corta em 16rem: um nome de 120 letras não pede mais que isso.
    assert.equal(tableWidth([{ pad: 48, header: 'Categoria', line: { texts: ['Associação dos Moradores do Condomínio Residencial Jardim das Flores'.repeat(2)], cap: 256 } }]), 48 + 256)
  })

  test('de 2 em 2rem, sempre arredondando para cima; mais larga que o maior cartão, sempre a lista', () => {
    assert.deepEqual(listOrTable(300), { list: '@min-[30rem]:hidden', table: '@max-[30rem]:hidden' })
    assert.deepEqual(listOrTable(480), { list: '@min-[30rem]:hidden', table: '@max-[30rem]:hidden' })
    assert.deepEqual(listOrTable(481), { list: '@min-[32rem]:hidden', table: '@max-[32rem]:hidden' })
    assert.deepEqual(listOrTable(705), { list: '@min-[46rem]:hidden', table: '@max-[46rem]:hidden' })
    assert.deepEqual(listOrTable(78 * 16), { list: '@min-[78rem]:hidden', table: '@max-[78rem]:hidden' })
    assert.deepEqual(listOrTable(78 * 16 + 1), { list: '', table: 'hidden' })
  })
})

