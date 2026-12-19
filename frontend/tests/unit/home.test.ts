// Início: saldo de hoje e previsto, últimos e próximos lançamentos, textos e os números
// conferidos com contas feitas de outro jeito.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createSeedData, saveInvestment, saveTransaction } from '../../src/data/model'
import { allEntries, balanceOverview, bankBalances, homeEntries, periodSummary } from '../../src/data/selectors'
import type { DataState, Investment, Transaction } from '../../src/data/types'
import { formatRelativeTime, monthRange } from '../../src/lib/dates'
import { dayPart, msUntilNextChange } from '../../src/lib/useToday'
import { createI18n } from '../../src/i18n'

function world() {
  let s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  s = { ...s, banks: s.banks.map((b) => (b.name === 'Nubank' ? { ...b, initialBalance: 100000 } : b)) }
  // Hora de criação fixa, um segundo depois da anterior: a ordem não depende do relógio do computador.
  let clock = Date.parse('2026-11-01T00:00:00.000Z')
  const tx = (kind: 'expense' | 'income', amount: number, date: string, bankName: string, key: string) => {
    clock += 1000
    const input = { kind, amount, date, bankId: bank(bankName), categoryId: cat(key), counterparty: 'X' }
    ;[s] = saveTransaction(s, input, new Date(clock).toISOString())
  }
  return { get s() { return s }, set s(v: DataState) { s = v }, bank, cat, tx }
}

describe('saldo de hoje e previsto', () => {
  test('lançamentos com data depois de hoje ficam no previsto, não no saldo', () => {
    const w = world()
    w.tx('income', 500000, '2026-11-05', 'Nubank', 'salary')
    w.tx('expense', 120000, '2026-11-21', 'Nubank', 'housing') // hoje: conta
    w.tx('expense', 30000, '2026-11-22', 'Nubank', 'groceries') // amanhã: previsto
    w.tx('expense', 20000, '2026-12-10', 'Itaú', 'groceries')
    ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 50000, date: '2026-11-30', bankId: w.bank('Nubank'), asset: '' })
    const o = balanceOverview(w.s, '2026-11-21')
    assert.equal(o.byBank.get(w.bank('Nubank')), 100000 + 500000 - 120000)
    assert.equal(o.byBank.get(w.bank('Itaú')), 0)
    assert.equal(o.total, 480000)
    assert.equal(o.futureCount, 3)
    assert.equal(o.projected, 480000 - 30000 - 20000 - 50000)
    // Bate com o cálculo antigo "até a data" e com o cálculo sem data.
    assert.deepEqual(o.byBank, bankBalances(w.s, '2026-11-21'))
    const all = [...bankBalances(w.s).values()].reduce((a, b) => a + b, 0)
    assert.equal(o.projected, all)
  })

  test('sem lançamentos futuros, previsto = saldo; cofre sem bancos dá zero', () => {
    const w = world()
    w.tx('expense', 1000, '2026-01-02', 'Nubank', 'groceries')
    const o = balanceOverview(w.s, '2026-11-21')
    assert.equal(o.futureCount, 0)
    assert.equal(o.projected, o.total)
    const empty = balanceOverview({ ...createSeedData(), banks: [] }, '2026-11-21')
    assert.equal(empty.total, 0)
    assert.equal(empty.byBank.size, 0)
  })
})

describe('últimos e próximos lançamentos', () => {
  function random(seed: number) {
    let x = seed
    return () => {
      x = (x * 1103515245 + 12345) % 2 ** 31
      return x / 2 ** 31
    }
  }

  test('mesmo resultado que ordenar tudo, com empates de data e de criação', () => {
    const rnd = random(7)
    const w = world()
    const bank = w.bank('Nubank')
    const category = w.cat('groceries')
    const transactions: Transaction[] = Array.from({ length: 2000 }, (_, i) => {
      const day = Math.floor(rnd() * 60)
      const d = new Date(Date.UTC(2026, 10, 1 + day))
      return {
        id: `t${i}`,
        kind: 'expense',
        amount: 1,
        date: d.toISOString().slice(0, 10),
        bankId: bank,
        categoryId: category,
        counterparty: `c${i}`,
        createdAt: `2026-01-01T00:00:0${Math.floor(rnd() * 3)}.000Z`,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }
    })
    const s: DataState = { ...w.s, transactions }
    for (const today of ['2026-10-01', '2026-11-21', '2026-12-15', '2027-02-01']) {
      const { recent, upcoming, upcomingCount } = homeEntries(s, today)
      const sorted = allEntries(s)
      const expected = sorted.filter((e) => e.date <= today).slice(0, 6)
      assert.deepEqual(recent.map((e) => [e.date, e.createdAt]), expected.map((e) => [e.date, e.createdAt]), today)
      const future = sorted.filter((e) => e.date > today)
      assert.equal(upcomingCount, future.length)
      const soonest = [...future].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)).slice(0, 3)
      assert.deepEqual(upcoming.map((e) => [e.date, e.createdAt]), soonest.map((e) => [e.date, e.createdAt]), today)
    }
  })

  test('mistura despesas, receitas e investimentos e respeita o limite', () => {
    const w = world()
    w.tx('expense', 1, '2026-11-20', 'Nubank', 'groceries')
    w.tx('income', 2, '2026-11-21', 'Nubank', 'salary')
    ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 3, date: '2026-11-21', bankId: w.bank('Nubank'), asset: '' }, '2026-12-01T00:00:00.000Z')
    const { recent, upcoming } = homeEntries(w.s, '2026-11-21', 2)
    assert.deepEqual(recent.map((e) => e.entryKind), ['investment', 'income'])
    assert.equal(upcoming.length, 0)
    assert.deepEqual(homeEntries(w.s, '2026-11-21', 0).recent, [])
  })

  test('100 mil lançamentos: bem mais rápido que ordenar tudo', () => {
    const w = world()
    const bank = w.bank('Nubank')
    const category = w.cat('groceries')
    const base = { kind: 'expense' as const, amount: 1, bankId: bank, categoryId: category, counterparty: 'x', updatedAt: '2026-01-01T00:00:00.000Z' }
    const s: DataState = {
      ...w.s,
      transactions: Array.from({ length: 100_000 }, (_, i) => ({
        ...base,
        id: `t${i}`,
        date: `20${10 + (i % 17)}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
        createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
      })),
    }
    const time = (fn: () => unknown) => {
      const started = performance.now()
      for (let i = 0; i < 3; i++) fn()
      return (performance.now() - started) / 3
    }
    const before = time(() => allEntries(s).slice(0, 6))
    const after = time(() => homeEntries(s, '2026-11-21'))
    assert.ok(after * 5 < before, `homeEntries ${after.toFixed(1)} ms × ordenar tudo ${before.toFixed(1)} ms`)
  })
})

describe('textos do Início', () => {
  test('período do dia nas viradas de hora', () => {
    assert.equal(dayPart(4), 'evening')
    assert.equal(dayPart(5), 'morning')
    assert.equal(dayPart(11), 'morning')
    assert.equal(dayPart(12), 'afternoon')
    assert.equal(dayPart(17), 'afternoon')
    assert.equal(dayPart(18), 'evening')
    assert.equal(dayPart(0), 'evening')
  })

  test('"Hoje" vira na meia-noite exata, e o período nas viradas de hora', () => {
    const at = (h: number, m = 0, sec = 0, ms = 0) => new Date(2026, 11, 7, h, m, sec, ms)
    assert.equal(msUntilNextChange(at(23, 59, 50)), 10_000)
    assert.equal(msUntilNextChange(at(23, 59, 59, 999)), 1)
    assert.equal(msUntilNextChange(new Date(2026, 11, 31, 23, 0)), 3600_000) // virada do ano
    assert.equal(msUntilNextChange(at(0)), 5 * 3600_000)
    assert.equal(msUntilNextChange(at(4, 59, 59)), 1000)
    assert.equal(msUntilNextChange(at(11, 30)), 30 * 60_000)
    assert.equal(msUntilNextChange(at(17, 59)), 60_000)
    assert.equal(msUntilNextChange(at(18)), 6 * 3600_000)
  })

  test('mês só com despesas: sem taxa de economia (o Início avisa que não houve receita)', () => {
    const w = world()
    w.tx('expense', 1000, '2026-11-02', 'Nubank', 'groceries')
    const summary = periodSummary(w.s, '2026-11-01', '2026-11-30')
    assert.equal(summary.count, 1)
    assert.equal(summary.savingsRate, null)
  })

  test('tempo relativo nunca fala do futuro (relógio ou fuso errado vira "agora")', () => {
    const now = new Date('2026-11-21T12:00:00Z')
    assert.equal(formatRelativeTime('2026-11-21T14:00:00Z', 'pt-BR', now), formatRelativeTime('2026-11-21T12:00:00Z', 'pt-BR', now))
    assert.match(formatRelativeTime('2026-11-21T11:00:00Z', 'pt-BR', now), /há 1 h|1 hora/)
    assert.equal(formatRelativeTime('não é data', 'pt-BR', now), '')
  })
})

const STAMP = '2026-01-01T00:00:00.000Z'

/** Gerador pseudoaleatório com semente: o mesmo "acaso" em toda execução. */
function rng(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31
    return state / 2 ** 31
  }
}

function randomState(seed: number, size: number): DataState {
  const random = rng(seed)
  const seedData = createSeedData(STAMP)
  const banks = seedData.banks.slice(0, 4).map((b, i) => ({ ...b, initialBalance: Math.round((random() - 0.3) * 1_000_000), isPrimary: i === 0 }))
  const expense = seedData.categories.find((c) => c.kind === 'expense')!.id
  const income = seedData.categories.find((c) => c.kind === 'income')!.id
  const day = (offset: number) => {
    const d = new Date(Date.UTC(2026, 10, 29 + offset))
    return d.toISOString().slice(0, 10)
  }
  const transactions: Transaction[] = Array.from({ length: size }, (_, i) => {
    const kind = random() < 0.4 ? 'income' : 'expense'
    return {
      id: `t${i}`,
      kind,
      amount: 1 + Math.floor(random() * 500_000),
      date: day(Math.floor(random() * 460) - 400),
      bankId: banks[Math.floor(random() * banks.length)].id,
      categoryId: kind === 'income' ? income : expense,
      counterparty: 'X',
      createdAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
      updatedAt: STAMP,
    } as Transaction
  })
  const operations = ['contribution', 'redemption', 'earning'] as const
  const investments: Investment[] = Array.from({ length: Math.floor(size / 4) }, (_, i) => ({
    id: `i${i}`,
    operation: operations[Math.floor(random() * 3)],
    type: 'cdb',
    amount: 1 + Math.floor(random() * 900_000),
    date: day(Math.floor(random() * 460) - 400),
    bankId: banks[Math.floor(random() * banks.length)].id,
    asset: 'CDB',
    createdAt: STAMP,
    updatedAt: STAMP,
  })) as Investment[]
  return { ...seedData, banks, transactions, investments }
}

const TODAY = '2026-11-29'

describe('Início: os números batem com contas feitas de outro jeito', () => {
  test('saldo de hoje = saldos até hoje; previsto = saldo com tudo (50 cofres sorteados)', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const s = randomState(seed, 300)
      const overview = balanceOverview(s, TODAY)
      const upToToday = bankBalances(s, TODAY)
      const everything = bankBalances(s)
      const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
      assert.deepEqual([...overview.byBank.entries()].sort(), [...upToToday.entries()].sort(), `semente ${seed}`)
      assert.equal(overview.total, sum(upToToday))
      assert.equal(overview.projected, sum(everything))
      const future = s.transactions.filter((t) => t.date > TODAY).length + s.investments.filter((i) => i.date > TODAY).length
      assert.equal(overview.futureCount, future)
    }
  })

  test('resumo do mês = somas filtradas à mão; "sobrou" = entrou − saiu', () => {
    const { from, to } = monthRange('2026-11')
    for (let seed = 1; seed <= 50; seed++) {
      const s = randomState(seed, 300)
      const summary = periodSummary(s, from, to)
      const inMonth = s.transactions.filter((t) => t.date >= from && t.date <= to)
      const income = inMonth.filter((t) => t.kind === 'income').reduce((a, t) => a + t.amount, 0)
      const expense = inMonth.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0)
      const contributions = s.investments.filter((i) => i.date >= from && i.date <= to && i.operation === 'contribution').reduce((a, i) => a + i.amount, 0)
      assert.equal(summary.income, income)
      assert.equal(summary.expense, expense)
      assert.equal(summary.balance, income - expense)
      assert.equal(summary.contributions, contributions)
      if (income > 0) assert.equal(summary.savingsRate, Math.round(((income - expense) / income) * 1000) / 10)
      else assert.equal(summary.savingsRate, null)
    }
  })

  test('últimos e próximos = os primeiros da lista ordenada, separados por hoje', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = randomState(seed, 400)
      const { recent, upcoming, upcomingCount } = homeEntries(s, TODAY)
      const sorted = allEntries(s)
      const past = sorted.filter((e) => e.date <= TODAY)
      const future = sorted.filter((e) => e.date > TODAY).reverse()
      assert.deepEqual(recent.map((e) => e.id), past.slice(0, 6).map((e) => e.id))
      assert.equal(upcomingCount, future.length)
      assert.ok(upcoming.every((e, i) => i === 0 || upcoming[i - 1].date <= e.date))
      assert.deepEqual(upcoming.map((e) => e.date), future.slice(0, 3).map((e) => e.date))
    }
  })

  test('100 mil lançamentos e 25 mil operações: o Início inteiro recalcula rápido', () => {
    const s = randomState(7, 100_000)
    const { from, to } = monthRange('2026-11')
    const run = () => {
      balanceOverview(s, TODAY)
      periodSummary(s, from, to)
      homeEntries(s, TODAY)
    }
    run() // aquece
    const started = performance.now()
    for (let i = 0; i < 5; i++) run()
    const each = (performance.now() - started) / 5
    // Medido em ~15 ms na máquina de testes; o limite folgado só pega uma volta a ordenar tudo.
    assert.ok(each < 80, `${each.toFixed(1)} ms por recálculo`)
  })
})

describe('Início: textos', () => {
  test('próximos por extenso, com singular e plural nos três idiomas', () => {
    const pt = createI18n('pt', 'BRL')
    assert.equal(pt.t('home.upcomingCount', { count: 1 }), '1 lançamento futuro')
    assert.equal(pt.t('home.upcomingCount', { count: 5 }), '5 lançamentos futuros')
    assert.equal(createI18n('en', 'BRL').t('home.upcomingCount', { count: 2 }), '2 upcoming entries')
    assert.equal(createI18n('es', 'BRL').t('home.upcomingCount', { count: 1 }), '1 movimiento futuro')
  })
})
