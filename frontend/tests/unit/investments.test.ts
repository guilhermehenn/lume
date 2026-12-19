// Investimentos: carteira pelo custo médio (fundos pelas cotas, posição que encerra pelo valor),
// o que o formulário de resgate mostra e a coerência dos números.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { limite } from './desempenho'
import { positionKey, tracksQuantity } from '../../src/data/investments'
import { createSeedData, resolveAsset, saveInvestment, type InvestmentInput } from '../../src/data/model'
import { heldPosition, investedByType, investmentPositions, isOpenPosition } from '../../src/data/selectors'
import type { DataState, Investment } from '../../src/data/types'
import { presetFrom } from '../../src/screens/investments/PositionRow'
import { yearPositions } from '../../src/data/exporters'
import { createI18n, exportContext } from '../../src/i18n'

const heldQuantity = (state: DataState, key: string, upTo: string, excludeId?: string) => heldPosition(state, key, upTo, excludeId)?.quantity ?? 0

function world() {
  let s: DataState = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  let clock = 0
  const op = (input: Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>, bankName = 'XP Investimentos') => {
    // Horário de criação crescente: desempata operações do mesmo dia na ordem em que foram feitas.
    const created = new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString()
    const [next, inv] = saveInvestment(s, { asset: '', bankId: bank(bankName), ...input } as InvestmentInput, created)
    s = next
    return inv
  }
  const position = (asset: string, upTo?: string) => investmentPositions(s, upTo).find((p) => p.asset === asset)!
  return {
    get s() {
      return s
    },
    bank,
    op,
    position,
  }
}

describe('carteira pelo custo médio', () => {
  test('renda fixa: o que o resgate passa do custo é ganho realizado', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'cdb', amount: 100000, date: '2026-01-10', asset: 'CDB Banco X' })
    w.op({ operation: 'redemption', type: 'cdb', amount: 50000, date: '2026-03-10', asset: 'CDB Banco X' })
    let p = w.position('CDB Banco X')
    assert.equal(p.cost, 50000)
    assert.equal(p.realized, 0)
    w.op({ operation: 'redemption', type: 'cdb', amount: 65000, date: '2026-06-10', asset: 'CDB Banco X' })
    p = w.position('CDB Banco X')
    assert.equal(p.cost, 0)
    assert.equal(p.realized, 15000)
    assert.equal(isOpenPosition(p), false)
  })

  test('poupança resgatada pelo que entrou: sem resultado', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'savings', amount: 20000, date: '2026-01-10' })
    w.op({ operation: 'redemption', type: 'savings', amount: 20000, date: '2026-02-10' })
    const [p] = investmentPositions(w.s)
    assert.equal(p.realized, 0)
    assert.equal(isOpenPosition(p), false)
  })

  test('custo médio: compra a preços diferentes, venda parcial mantém o preço médio', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2026-01-10', asset: 'itsa4', quantity: 100, unitPrice: 1000 })
    w.op({ operation: 'contribution', type: 'stock', amount: 200000, date: '2026-02-10', asset: 'ITSA4', quantity: 100, unitPrice: 2000 })
    let p = w.position('ITSA4')
    assert.equal(p.averagePrice, 1500)
    w.op({ operation: 'redemption', type: 'stock', amount: 100000, date: '2026-03-10', asset: 'ITSA4', quantity: 50, unitPrice: 2000 })
    p = w.position('ITSA4')
    assert.equal(p.quantity, 150)
    assert.equal(p.cost, 225000)
    assert.equal(p.averagePrice, 1500)
    assert.equal(p.realized, 100000 - 75000)
  })

  test('vender mais do que havia: só a parte que existia entra no resultado', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2026-01-10', asset: 'PETR4', quantity: 100, unitPrice: 1000 })
    // Vendeu 150 a R$ 15 (R$ 2.250): 50 delas foram compradas antes de começar a usar o Lume.
    w.op({ operation: 'redemption', type: 'stock', amount: 225000, date: '2026-02-10', asset: 'PETR4', quantity: 150, unitPrice: 1500 })
    const p = w.position('PETR4')
    assert.equal(p.quantity, 0)
    assert.equal(p.cost, 0)
    assert.equal(p.realized, 150000 - 100000)
  })

  test('venda sem nada em carteira não inventa custo nem resultado', () => {
    const w = world()
    w.op({ operation: 'redemption', type: 'stock', amount: 50000, date: '2026-02-10', asset: 'VALE3', quantity: 10, unitPrice: 5000 })
    const p = w.position('VALE3')
    assert.equal(p.realized, 0)
    assert.equal(p.cost, 0)
    assert.equal(p.redemptions, 50000)
  })

  test('dados antigos: ação aplicada e resgatada sem quantidade baixa pelo valor e encerra', () => {
    // Cofres e backups de antes da v0.3.5 podem ter operações de ações sem quantidade; o servidor
    // as aceita na importação, e a carteira não pode ficar com custo preso para sempre.
    const w = world()
    const base = { type: 'stock', asset: 'ITUB4', bankId: w.bank('XP Investimentos'), createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z' } as const
    const state: DataState = {
      ...w.s,
      investments: [
        { ...base, id: 'old-1', operation: 'contribution', amount: 100000, date: '2025-01-10' },
        { ...base, id: 'old-2', operation: 'redemption', amount: 120000, date: '2025-06-10' },
      ],
    }
    const p = investmentPositions(state).find((x) => x.asset === 'ITUB4')!
    assert.equal(p.cost, 0)
    assert.equal(p.realized, 20000)
    assert.equal(isOpenPosition(p), false)
  })

  test('cripto: 0,1 + 0,2 e venda de 0,3 zera a posição sem sobra de arredondamento', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'crypto', amount: 5000000, date: '2026-01-10', asset: 'BTC', quantity: 0.1, unitPrice: 50000000 })
    w.op({ operation: 'contribution', type: 'crypto', amount: 10000000, date: '2026-01-11', asset: 'BTC', quantity: 0.2, unitPrice: 50000000 })
    assert.equal(w.position('BTC').quantity, 0.3)
    w.op({ operation: 'redemption', type: 'crypto', amount: 18000000, date: '2026-02-10', asset: 'BTC', quantity: 0.3, unitPrice: 60000000 })
    const p = w.position('BTC')
    assert.equal(p.quantity, 0)
    assert.equal(p.cost, 0)
    assert.equal(p.realized, 3000000)
  })

  test('operação agendada só entra na carteira na data dela', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'cdb', amount: 100000, date: '2026-01-10', asset: 'CDB A' })
    w.op({ operation: 'contribution', type: 'cdb', amount: 50000, date: '2026-12-10', asset: 'CDB A' })
    assert.equal(w.position('CDB A', '2026-11-21').cost, 100000)
    assert.equal(w.position('CDB A').cost, 150000)
  })

  test('rendimentos e IR retido ficam na posição', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'fii', amount: 100000, date: '2026-01-10', asset: 'HGLG11', quantity: 10, unitPrice: 10000 })
    w.op({ operation: 'earning', type: 'fii', amount: 950, date: '2026-02-15', asset: 'HGLG11', earningKind: 'fii_income' })
    w.op({ operation: 'earning', type: 'fii', amount: 1000, date: '2026-03-15', asset: 'HGLG11', earningKind: 'fii_income', taxWithheld: 50 })
    const p = w.position('HGLG11')
    assert.equal(p.earnings, 1950)
    assert.equal(p.taxWithheld, 50)
    assert.equal(p.cost, 100000)
  })

  test('20 mil operações em 500 ativos: carteira em poucos milissegundos', () => {
    const w = world()
    const bankId = w.bank('XP Investimentos')
    const ops = Array.from({ length: 20_000 }, (_, i) => ({
      id: `i${i}`,
      operation: (i % 5 === 4 ? 'redemption' : 'contribution') as 'redemption' | 'contribution',
      type: 'stock' as const,
      amount: 10000,
      date: `20${10 + (i % 17)}-${String((i % 12) + 1).padStart(2, '0')}-10`,
      bankId,
      asset: `ATV${i % 500}`,
      quantity: 10,
      unitPrice: 1000,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }))
    const s = { ...w.s, investments: ops }
    const started = performance.now()
    const positions = investmentPositions(s, '2026-11-21')
    const elapsed = performance.now() - started
    assert.equal(positions.length, 500)
    assert.ok(elapsed < limite(150), `${elapsed.toFixed(1)} ms`)
  })
})

describe('formulário de resgate', () => {
  test('quantidade em carteira na data, sem a operação em edição, por instituição', () => {
    const w = world()
    w.op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2026-01-10', asset: 'BBAS3', quantity: 100, unitPrice: 1000 })
    const sale = w.op({ operation: 'redemption', type: 'stock', amount: 30000, date: '2026-02-10', asset: 'BBAS3', quantity: 30, unitPrice: 1000 })
    w.op({ operation: 'contribution', type: 'stock', amount: 50000, date: '2026-03-10', asset: 'BBAS3', quantity: 50, unitPrice: 1000 })
    w.op({ operation: 'contribution', type: 'stock', amount: 50000, date: '2026-01-10', asset: 'BBAS3', quantity: 999, unitPrice: 50 }, 'Nubank')
    const key = positionKey({ type: 'stock', asset: 'BBAS3', bankId: w.bank('XP Investimentos') })
    assert.equal(heldQuantity(w.s, key, '2026-01-31'), 100)
    assert.equal(heldQuantity(w.s, key, '2026-02-28'), 70)
    // Editando a própria venda: ela não conta (senão a venda "não caberia" nela mesma).
    assert.equal(heldQuantity(w.s, key, '2026-02-28', sale.id), 100)
    assert.equal(heldQuantity(w.s, key, '2026-12-31'), 120)
    assert.equal(heldQuantity(w.s, key, '2025-12-31'), 0)
  })

  test('nome do ativo igual ao que a gravação usa', () => {
    assert.equal(resolveAsset({ type: 'stock', asset: '  petr4 ' }, 'XP'), 'PETR4')
    assert.equal(resolveAsset({ type: 'treasury', asset: '', treasuryTitle: 'ipca', maturity: '2035-05-15' }, 'XP'), 'Tesouro IPCA+ 2035')
    assert.equal(resolveAsset({ type: 'cdb', asset: '' }, 'Nubank'), 'CDB Nubank')
    assert.equal(resolveAsset({ type: 'cdb', asset: '', issuer: 'Banco Inter' }, 'XP'), 'CDB Banco Inter')
    assert.equal(resolveAsset({ type: 'gold', asset: 'qualquer' }, 'XP'), 'Ouro')
  })

  test('atalho de nova operação copia o ativo, não valores nem data', () => {
    const w = world()
    const inv = w.op({ operation: 'contribution', type: 'treasury', amount: 100000, date: '2026-01-10', treasuryTitle: 'ipca', maturity: '2035-05-15', quantity: 0.5, unitPrice: 200000, note: 'nota' })
    const preset = presetFrom(inv, 'redemption')
    assert.equal(preset.operation, 'redemption')
    assert.equal(preset.asset, 'Tesouro IPCA+ 2035')
    assert.equal(preset.treasuryTitle, 'ipca')
    assert.equal(preset.maturity, '2035-05-15')
    for (const key of ['amount', 'quantity', 'unitPrice', 'date', 'note', 'id', 'createdAt']) assert.equal(key in preset, false, key)
  })

  test('atalho de rendimento: num FII já vem como "Rendimento de FII"; nos outros tipos, a pessoa escolhe', () => {
    const w = world()
    const fii = w.op({ operation: 'contribution', type: 'fii', amount: 100000, date: '2026-01-10', asset: 'HGLG11', quantity: 10, unitPrice: 10000 })
    assert.equal(presetFrom(fii, 'earning').earningKind, 'fii_income')
    assert.equal('earningKind' in presetFrom(fii, 'contribution'), false)
    const stock = w.op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2026-01-10', asset: 'PETR4', quantity: 10, unitPrice: 10000 })
    assert.equal('earningKind' in presetFrom(stock, 'earning'), false)
  })
})

describe('carteira e resgate', () => {
  type Op = Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>

  function world() {
    let s: DataState = createSeedData('2026-01-01T00:00:00.000Z')
    const xp = s.banks.find((b) => b.name === 'XP Investimentos')!.id
    let clock = 0
    const op = (input: Op) => {
      const created = new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString()
      const [next, inv] = saveInvestment(s, { asset: '', bankId: xp, ...input } as InvestmentInput, created)
      s = next
      return inv
    }
    const position = (asset: string, upTo?: string) => investmentPositions(s, upTo).find((p) => p.asset === asset)!
    return {
      get s() {
        return s
      },
      xp,
      op,
      position,
    }
  }

  const FUND = { type: 'fund', asset: 'Fundo Multimercado X', fundClass: 'multi' } as const

  describe('fundos pelas cotas', () => {
    test('resgatar todas as cotas com prejuízo encerra a posição e mostra o prejuízo', () => {
      const w = world()
      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2026-02-01', quantity: 10 })
      w.op({ ...FUND, operation: 'redemption', amount: 920_000, date: '2026-06-01', quantity: 10 })
      const p = w.position('Fundo Multimercado X')
      // Nenhum custo fica "preso" na carteira (nem no total investido).
      assert.equal(p.cost, 0)
      assert.equal(p.quantity, 0)
      assert.equal(p.realized, -80_000)
      assert.equal(isOpenPosition(p), false)
      assert.deepEqual(investedByType(investmentPositions(w.s)), [])
    })

    test('resgate parcial com ganho baixa o custo das cotas vendidas', () => {
      const w = world()
      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2026-02-01', quantity: 10 })
      w.op({ ...FUND, operation: 'redemption', amount: 600_000, date: '2026-06-01', quantity: 5 })
      const p = w.position('Fundo Multimercado X')
      // O custo baixa pelas cotas, e não pelos R$ 6.000 do resgate.
      assert.equal(p.cost, 500_000)
      assert.equal(p.quantity, 5)
      assert.equal(p.averagePrice, 100_000)
      assert.equal(p.realized, 100_000)
    })

    test('com alguma aplicação sem cotas, o fundo continua pelo valor, como antes', () => {
      const w = world()
      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2026-02-01', quantity: 10 })
      w.op({ ...FUND, operation: 'contribution', amount: 500_000, date: '2026-03-01' })
      w.op({ ...FUND, operation: 'redemption', amount: 600_000, date: '2026-06-01', quantity: 5 })
      const p = w.position('Fundo Multimercado X')
      assert.equal(p.cost, 900_000)
      assert.equal(p.realized, 0)
      assert.equal(p.averagePrice, null)
      assert.equal(p.quantity, 0)
    })

    test('cotas anotadas na aplicação, mas não no resgate de tudo: a posição encerra', () => {
      const w = world()
      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2026-02-01', quantity: 10 })
      w.op({ ...FUND, operation: 'redemption', amount: 1_050_000, date: '2026-06-01' })
      const p = w.position('Fundo Multimercado X')
      assert.equal(p.cost, 0)
      assert.equal(p.realized, 50_000)
      assert.equal(isOpenPosition(p), false)
    })

    test('o pacote do IR (posição em 31/12) usa o mesmo cálculo', () => {
      const w = world()
      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2025-02-01', quantity: 10 })
      w.op({ ...FUND, operation: 'redemption', amount: 920_000, date: '2026-06-01', quantity: 10 })
      const rows = yearPositions(w.s, 2026, exportContext(createI18n('pt', 'BRL'), 'Ana'))
      const row = rows.find((r) => r.asset === 'Fundo Multimercado X')!
      assert.equal(row.costPrevious, 1_000_000)
      assert.equal(row.costCurrent, 0)
      assert.equal(row.realized, -80_000)
    })

    test('quais tipos guardam quantidade', () => {
      assert.equal(tracksQuantity('fund'), true)
      assert.equal(tracksQuantity('stock'), true)
      assert.equal(tracksQuantity('cdb'), false)
      assert.equal(tracksQuantity('pension'), false)
    })
  })

  describe('dados antigos e casos de borda', () => {
    test('ação comprada com quantidade e resgatada pelo valor (dado antigo): encerra', () => {
      const w = world()
      w.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: '2025-01-10', asset: 'ITUB4', quantity: 100, unitPrice: 1000 })
      // Venda antiga sem quantidade (cofres de antes da v0.3.5), montada à mão.
      const sale: Investment = {
        id: 'velha',
        operation: 'redemption',
        type: 'stock',
        amount: 120_000,
        date: '2025-06-10',
        bankId: w.xp,
        asset: 'ITUB4',
        createdAt: '2025-06-10T00:00:00.000Z',
        updatedAt: '2025-06-10T00:00:00.000Z',
      }
      const p = investmentPositions({ ...w.s, investments: [...w.s.investments, sale] }).find((x) => x.asset === 'ITUB4')!
      // Sem cotas nem custo, a posição sai da carteira.
      assert.equal(p.cost, 0)
      assert.equal(p.quantity, 0)
      assert.equal(p.realized, 20_000)
      assert.equal(isOpenPosition(p), false)
    })

    test('só rendimentos (compra não lançada): posição sem custo, com o rendimento guardado', () => {
      const w = world()
      w.op({ operation: 'earning', type: 'stock', amount: 5000, date: '2026-02-01', asset: 'PETR4', earningKind: 'dividend', taxWithheld: 0 })
      const p = w.position('PETR4')
      assert.equal(p.cost, 0)
      assert.equal(p.earnings, 5000)
      assert.equal(isOpenPosition(p), false)
    })
  })

  describe('formulário de resgate: o que havia em carteira', () => {
    test('CDB: o custo; fundo com cotas: as cotas; fundo sem cotas: o custo', () => {
      const w = world()
      w.op({ operation: 'contribution', type: 'cdb', amount: 600_000, date: '2026-02-01', asset: 'CDB Nu Financeira' })
      w.op({ operation: 'redemption', type: 'cdb', amount: 100_000, date: '2026-03-01', asset: 'CDB Nu Financeira' })
      const cdb = heldPosition(w.s, positionKey({ type: 'cdb', asset: 'CDB Nu Financeira', bankId: w.xp }), '2026-12-31')!
      assert.equal(cdb.cost, 500_000)
      assert.equal(cdb.averagePrice, null)

      w.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: '2026-02-01', quantity: 12.5 })
      const fund = heldPosition(w.s, positionKey({ type: 'fund', asset: FUND.asset, bankId: w.xp }), '2026-12-31')!
      assert.equal(fund.quantity, 12.5)
      assert.equal(fund.averagePrice, 80_000)

      w.op({ type: 'fund', asset: 'Fundo Sem Cotas', operation: 'contribution', amount: 300_000, date: '2026-02-01' })
      const plain = heldPosition(w.s, positionKey({ type: 'fund', asset: 'Fundo Sem Cotas', bankId: w.xp }), '2026-12-31')!
      assert.equal(plain.cost, 300_000)
      assert.equal(plain.averagePrice, null)
      assert.equal(heldPosition(w.s, positionKey({ type: 'cdb', asset: 'Nada', bankId: w.xp }), '2026-12-31'), undefined)
    })
  })

  describe('coerência da carteira', () => {
    test('300 ativos sorteados: custo = aplicado − resgatado + resultado, sem valor negativo ou NaN', () => {
      let seed = 1004
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
      const w = world()
      const types = ['stock', 'fund', 'cdb', 'crypto', 'treasury'] as const
      for (let a = 0; a < 300; a++) {
        const type = types[a % types.length]
        const asset = `ATIVO ${a}`
        const extra = type === 'fund' ? { fundClass: 'multi' as const } : type === 'crypto' ? { cryptoClass: 'bitcoin' as const } : type === 'treasury' ? { treasuryTitle: 'selic' as const, maturity: `${2030 + Math.floor(a / 5)}-03-01` } : {}
        // No Tesouro, o nome vem do título e do vencimento (um vencimento por ativo).
        let held = 0
        for (let k = 0; k < 12; k++) {
          const date = `2026-${String(1 + k).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 27)).padStart(2, '0')}`
          const amount = 1 + Math.floor(rnd() * 500_000)
          const counted = type !== 'cdb'
          if (rnd() < 0.6 || held === 0) {
            const quantity = counted ? Math.round((0.00000001 + rnd() * 100) * 1e8) / 1e8 : undefined
            w.op({ type, asset, ...extra, operation: 'contribution', amount, date, quantity })
            held = Math.round((held + (quantity ?? 0)) * 1e8) / 1e8
          } else if (rnd() < 0.7) {
            // Vende no máximo o que há (o caso de vender mais é coberto em investments.test.ts).
            const quantity = counted ? Math.max(0.00000001, Math.round(held * rnd() * 1e8) / 1e8) : undefined
            w.op({ type, asset, ...extra, operation: 'redemption', amount, date, quantity })
            held = Math.round((held - (quantity ?? 0)) * 1e8) / 1e8
          } else {
            w.op({ type, asset, ...extra, operation: 'earning', amount, date, earningKind: 'interest' })
          }
        }
      }
      const positions = investmentPositions(w.s)
      assert.equal(positions.length, 300)
      for (const p of positions) {
        for (const v of [p.cost, p.quantity, p.realized, p.contributions, p.redemptions, p.earnings]) assert.ok(Number.isFinite(v), p.key)
        assert.ok(p.cost >= 0 && p.quantity >= 0, p.key)
        assert.equal(p.cost, p.contributions - p.redemptions + p.realized, p.key)
        assert.equal(isOpenPosition(p), p.cost > 0 || p.quantity > 0, p.key)
        if (p.averagePrice !== null) assert.equal(p.averagePrice, Math.round(p.cost / p.quantity), p.key)
      }
      // O total por tipo é a soma das posições abertas.
      const byType = investedByType(positions).reduce((s, g) => s + g.total, 0)
      assert.equal(byType, positions.filter(isOpenPosition).reduce((s, p) => s + p.cost, 0))
    })

    test('100 mil operações em 2 mil ativos: carteira e resgate rápidos', () => {
      const w = world()
      const ops: Investment[] = Array.from({ length: 100_000 }, (_, i) => ({
        id: `i${i}`,
        operation: i % 7 === 6 ? 'redemption' : i % 11 === 10 ? 'earning' : 'contribution',
        type: i % 3 === 0 ? 'fund' : 'stock',
        amount: 10_000 + (i % 97),
        date: `20${10 + (i % 17)}-${String((i % 12) + 1).padStart(2, '0')}-10`,
        bankId: w.xp,
        asset: `ATV${i % 2000}`,
        ...(i % 11 === 10 ? { earningKind: 'dividend' as const } : { quantity: 1 + (i % 5) }),
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }))
      const s = { ...w.s, investments: ops }
      let started = performance.now()
      const positions = investmentPositions(s, '2026-11-29')
      const all = performance.now() - started
      started = performance.now()
      heldPosition(s, positionKey(ops[0]), '2026-11-29')
      const one = performance.now() - started
      console.log(`  carteira: ${all.toFixed(1)} ms; resgate (um ativo): ${one.toFixed(1)} ms`)
      assert.ok(positions.length >= 2000)
      assert.ok(all < limite(400), `${all.toFixed(1)} ms`)
      assert.ok(one < limite(60), `${one.toFixed(1)} ms`)
    })
  })

  test('textos da tela nos três idiomas', () => {
    for (const lang of ['pt', 'en', 'es'] as const) {
      const t = createI18n(lang, 'BRL').t
      for (const [key, params] of [
        ['investments.scheduled', {}],
        ['investments.opQuantity', { quantity: '3' }],
        ['investments.averagePrice', {}],
        ['form.heldCost', { value: 'R$ 1,00' }],
      ] as const) {
        const text = t(key, params)
        assert.ok(text && text !== key && !text.includes('{'), `${lang}: ${key}`)
      }
    }
  })
})
