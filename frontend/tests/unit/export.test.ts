// Exportar: planilha, CSVs, relatório anual, e-mail e backup; o que está agendado num ano que
// ainda não terminou e a veracidade de cada aba e dos CSVs contra a conta feita aqui, registro por
// registro.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { limite } from './desempenho'
import { annualReport, annualReportHtml } from '../../src/data/annualReport'
import { BACKUP_MAX_BYTES, backupFilename, createBackup, readBackup } from '../../src/data/backup'
import { accountantSheets, availableYears, defaultTaxYear, investmentsCsv, scheduledCount, transactionsCsv, yearCounts, yearEarnings, yearSummary, yearTotals } from '../../src/data/exporters'
import { createSeedData, saveInvestment, saveTransaction } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import { bankBalances, periodSummary } from '../../src/data/selectors'
import type { DataState, Investment, Kind, Transaction } from '../../src/data/types'
import { createI18n, exportContext } from '../../src/i18n'
import { csvQuantity } from '../../src/lib/csv'
import { lastMonths, monthRange, todayISO, yearRange } from '../../src/lib/dates'
import { formatFileSize } from '../../src/lib/download'
import { buildXlsx, buildXlsxZip, excelSerial, type XlsxSheet } from '../../src/lib/xlsx'
import JSZip from 'jszip'

const NOW = '2026-01-01T00:00:00.000Z'
const pt = createI18n('pt', 'BRL')
const ctx = exportContext(pt, 'Maria Souza', new Date(2026, 10, 21, 12))
/** Valores com espaço comum no lugar do espaço fixo que o Intl usa ("R$ 1,00"). */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value).replace(/\u00a0|\u202f/g, ' '))

/** Estado com bancos e categorias do catálogo e os lançamentos/operações pedidos. */
function world(transactions: Partial<Transaction>[] = [], investments: Partial<Investment>[] = []): DataState {
  const s = createSeedData(NOW)
  const bank = s.banks[0].id
  const expense = s.categories.find((c) => c.kind === 'expense')!.id
  const income = s.categories.find((c) => c.kind === 'income')!.id
  return {
    ...s,
    transactions: transactions.map((x, i) => ({
      id: `t${i}`,
      kind: 'expense',
      amount: 1000,
      date: '2026-03-10',
      bankId: bank,
      categoryId: x.kind === 'income' ? income : expense,
      counterparty: 'Loja',
      createdAt: NOW,
      updatedAt: NOW,
      ...x,
    })),
    investments: investments.map((x, i) => ({
      id: `i${i}`,
      operation: 'contribution',
      type: 'stock',
      asset: 'PETR4',
      amount: 10000,
      date: '2026-03-10',
      bankId: bank,
      quantity: 1,
      unitPrice: 10000,
      createdAt: NOW,
      updatedAt: NOW,
      ...x,
    })),
  }
}

/** Gerador simples e repetível (o mesmo resultado a cada execução). */
function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed / 2 ** 31
  }
}

describe('Exportar: resumos do ano numa passada', () => {
  test('os 12 meses e o total batem com periodSummary mês a mês', () => {
    const r = random(7)
    const txs = Array.from({ length: 3000 }, () => ({
      kind: r() < 0.3 ? ('income' as const) : ('expense' as const),
      amount: 1 + Math.floor(r() * 500_000),
      date: `${2025 + Math.floor(r() * 3)}-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`,
    }))
    const ops = ['contribution', 'redemption', 'earning'] as const
    const invs = Array.from({ length: 1500 }, () => ({
      operation: ops[Math.floor(r() * 3)],
      amount: 1 + Math.floor(r() * 90_000),
      date: `2026-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`,
    }))
    const s = world(txs, invs)
    const { months, total } = yearTotals(s, 2026)
    assert.deepEqual(
      months.map((m) => m.month),
      lastMonths(12, '2026-12'),
    )
    for (const m of months) {
      const { month, ...got } = m
      const r2 = monthRange(month)
      assert.deepEqual(got, periodSummary(s, r2.from, r2.to), month)
    }
    const y = yearRange(2026)
    assert.deepEqual(total, periodSummary(s, y.from, y.to))
    assert.equal(yearSummary(s, 2026).hasData, true)
    assert.equal(yearSummary(s, 2030).hasData, false)
  })

  test('contagem por ano, anos disponíveis e ano padrão', () => {
    const s = world([{ date: '2024-05-01' }, { date: '2025-12-31' }, { date: '2027-01-15' }], [{ date: '2025-06-01' }])
    const now = new Date(2026, 10, 21)
    const counts = yearCounts(s, now)
    assert.deepEqual([...counts.keys()], [2027, 2026, 2025, 2024])
    assert.deepEqual(counts.get(2025), { transactions: 1, investments: 1 })
    assert.deepEqual(counts.get(2026), { transactions: 0, investments: 0 })
    const years = availableYears(s, now)
    assert.deepEqual(years, [2027, 2026, 2025, 2024])
    // Até junho: o ano anterior (época da declaração). Depois: o ano atual, nunca um ano futuro.
    assert.equal(defaultTaxYear(years, '2026-03-10'), 2025)
    assert.equal(defaultTaxYear(years, '2026-06-30'), 2025)
    assert.equal(defaultTaxYear(years, '2026-07-01'), 2026)
    assert.equal(defaultTaxYear(years, '2026-11-21'), 2026)
    assert.equal(defaultTaxYear([2026], '2026-02-01'), 2026) // sem ano anterior: o atual
    assert.equal(defaultTaxYear([2027, 2026], '2026-02-01'), 2026) // nunca o futuro
    assert.equal(defaultTaxYear([], '2026-02-01'), 2026)
  })

  test('rendimentos do ano por tipo, com IR retido', () => {
    const s = world([], [
      { operation: 'earning', earningKind: 'jcp', amount: 1000, taxWithheld: 150, quantity: undefined, unitPrice: undefined },
      { operation: 'earning', earningKind: 'jcp', amount: 2000, taxWithheld: 300, quantity: undefined, unitPrice: undefined },
      { operation: 'earning', amount: 500, date: '2025-12-31', quantity: undefined, unitPrice: undefined },
    ])
    const e = yearEarnings(s, 2026)
    assert.deepEqual([...e], [['jcp', { total: 3000, tax: 450 }]])
  })
})

describe('Exportar: CSV', () => {
  test('quantidade sem notação científica, com vírgula ou ponto conforme o separador', () => {
    assert.equal(csvQuantity(0.00000001, ';'), '0,00000001')
    assert.equal(csvQuantity(0.00000001, ','), '0.00000001')
    assert.equal(csvQuantity(123456.12345678, ';'), '123456,12345678')
    assert.equal(csvQuantity(999_999_999.5, ';'), '999999999,5')
    assert.equal(csvQuantity(18, ';'), '18')
    assert.equal(csvQuantity(1e21, ','), '1000000000000000000000')
    const s = world([], [{ type: 'crypto', asset: 'BTC', quantity: 0.00000001, unitPrice: 1, amount: 1 }])
    const csv = investmentsCsv(s, ctx, yearRange(2026))
    assert.ok(!/\de-\d/.test(csv), 'sem 1e-8 no arquivo')
    assert.match(csv, /;0,00000001;/)
  })

  test('texto que parece fórmula vira texto; número negativo continua número', () => {
    const s = world([{ counterparty: '=HYPERLINK("http://x")', note: '+5' }, { counterparty: '@SOMA(A1)', note: '-12,50' }])
    const csv = transactionsCsv(s, ctx, yearRange(2026))
    assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`))
    assert.ok(csv.includes(";'+5\r\n"))
    assert.ok(csv.includes("'@SOMA(A1)"))
    assert.ok(csv.includes(';-12,50\r\n'))
  })

  test('100 mil lançamentos viram CSV rápido (bancos e categorias consultados uma vez)', () => {
    const r = random(3)
    const s = world(Array.from({ length: 100_000 }, (_, i) => ({ amount: 100 + i, date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}` })))
    const started = performance.now()
    const csv = transactionsCsv(s, exportContext(pt, ''), yearRange(2026))
    const elapsed = performance.now() - started
    assert.equal(csv.split('\r\n').length, 100_002) // cabeçalho + linhas + final vazio
    // Um formatador de data e um mapa de bancos por arquivo, e não por linha.
    assert.ok(elapsed < limite(2500), `${elapsed.toFixed(0)} ms`)
  })
})

describe('Exportar: planilha', () => {
  test('data no Excel conta o 29/02/1900 que não existiu', () => {
    assert.equal(excelSerial('1900-01-01'), 1)
    assert.equal(excelSerial('1900-02-28'), 59)
    assert.equal(excelSerial('1900-03-01'), 61)
    assert.equal(excelSerial('2026-01-01'), 46023)
    assert.equal(excelSerial('2199-12-31'), 109574)
  })

  test('Leia-me com a moeda escolhida; Bancos com o saldo de 31/12 dos dois anos', () => {
    const s = createSampleData('2026-11-20')
    const usd = exportContext(createI18n('pt', 'USD'), '', new Date(2026, 10, 21))
    const sheets = accountantSheets(s, 2026, usd)
    const readme = sheets[0].rows.flat().join('\n')
    assert.match(readme, /Moeda: Dólar americano \(US\$\)/)
    assert.match(readme, /Gerado em 21\/11\/2026/)
    const banks = sheets.find((x) => x.name === 'Bancos')!
    assert.deepEqual(
      banks.columns.map((c) => c.header).slice(3),
      ['Saldo inicial', 'Saldo em 31/12 do ano anterior', 'Saldo em 31/12'],
    )
    const prev = bankBalances(s, '2025-12-31')
    const end = bankBalances(s, '2026-12-31')
    for (const row of banks.rows) {
      const bank = s.banks.find((b) => b.name === row[0])!
      assert.equal(row[4], prev.get(bank.id) ?? 0)
      assert.equal(row[5], end.get(bank.id) ?? 0)
    }
    for (const sheet of sheets) for (const row of sheet.rows) assert.equal(row.length, sheet.columns.length, sheet.name)
  })

  test('texto com caracteres de controle e símbolos do XML não estraga a planilha', () => {
    const s = world([{ counterparty: 'A & B <tag> "aspas"\u0007 fim', note: '\u0000\u001F' }])
    const zip = buildXlsxZip(accountantSheets(s, 2026, ctx))
    // Lançamentos é a 4ª aba.
    return zip
      .file('xl/worksheets/sheet4.xml')!
      .async('string')
      .then((xml) => {
        assert.ok(xml.includes('A &amp; B &lt;tag&gt; &quot;aspas&quot; fim'))
        assert.ok(!/[\u0000-\u0008]/.test(xml))
      })
  })

  test('aba Rendimentos: o rendimento lançado sem o CNPJ leva o da posição, como na Posição 31-12', () => {
    let s = createSeedData(NOW)
    const bank = s.banks[0].id
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'fii', amount: 300000, date: '2026-02-10', bankId: bank, asset: 'HGLG11', quantity: 18, unitPrice: 16667, issuerCnpj: '11.728.688/0001-47' })
    ;[s] = saveInvestment(s, { operation: 'earning', type: 'fii', amount: 1980, date: '2026-03-15', bankId: bank, asset: 'HGLG11', earningKind: 'fii_income' })
    const sheets = accountantSheets(s, 2026, ctx)
    const earnings = sheets.find((x) => x.name === 'Rendimentos')!
    const positions = sheets.find((x) => x.name === 'Posição 31-12')!
    assert.equal(earnings.rows[0][5], '11.728.688/0001-47')
    assert.equal(positions.rows[0][5], '11.728.688/0001-47')
  })

  test('CNPJ pela data: na Posição 31-12, o em vigor no fim do ano; no rendimento sem CNPJ, o da data dele', () => {
    let s = createSeedData(NOW)
    const bank = s.banks[0].id
    const fii = (date: string, issuerCnpj?: string, operation: 'contribution' | 'earning' = 'contribution') =>
      saveInvestment(s, { operation, type: 'fii', amount: 100000, date, bankId: bank, asset: 'XPML11', ...(operation === 'earning' ? { earningKind: 'fii_income' } : { quantity: 10, unitPrice: 10000 }), issuerCnpj })[0]
    // Gravadas fora de ordem: a de agosto (CNPJ B) antes da de janeiro (CNPJ A); uma de 2027 com o C.
    s = fii('2026-08-10', '30.680.829/0001-43')
    s = fii('2026-01-10', '11.222.333/0001-81')
    s = fii('2027-02-10', '00.000.000/0001-91')
    s = fii('2026-03-15', undefined, 'earning')
    const sheets = accountantSheets(s, 2026, ctx)
    assert.equal(sheets.find((x) => x.name === 'Posição 31-12')!.rows[0][5], '30.680.829/0001-43')
    assert.equal(sheets.find((x) => x.name === 'Rendimentos')!.rows[0][5], '11.222.333/0001-81')
    // Antes de qualquer CNPJ informado, vale o primeiro que vier depois.
    assert.equal(accountantSheets(s, 2025, ctx).find((x) => x.name === 'Posição 31-12')!.rows.length, 0)
  })

  test('Por categoria: o percentual vai exato para a célula (três iguais somam 100%; R$ 0,01 não vira 0%)', () => {
    const s = world([{ amount: 1000, categoryId: undefined }, { amount: 1000 }, { amount: 1000 }])
    const cats = s.categories.filter((c) => c.kind === 'expense').slice(0, 3)
    const three = { ...s, transactions: s.transactions.map((t, i) => ({ ...t, categoryId: cats[i].id })) }
    const rows = accountantSheets(three, 2026, ctx).find((x) => x.name === 'Por categoria')!.rows
    const total = rows.reduce((a, r) => a + Number(r[4]), 0)
    assert.ok(Math.abs(total - 100) < 1e-9, String(total))
    const tiny = { ...three, transactions: [...three.transactions, { ...three.transactions[0], id: 'tiny', amount: 1, categoryId: s.categories.filter((c) => c.kind === 'expense')[3].id }] }
    const share = accountantSheets(tiny, 2026, ctx).find((x) => x.name === 'Por categoria')!.rows.find((r) => r[2] === 1)![4]
    assert.ok(Number(share) > 0, String(share))
  })

  test('rendimento sem tipo (de um backup antigo) sai como "Outro" na planilha e no CSV, como no relatório', () => {
    const s = world([], [{ operation: 'earning', earningKind: undefined, amount: 5000, quantity: undefined, unitPrice: undefined }])
    const earnings = accountantSheets(s, 2026, ctx).find((x) => x.name === 'Rendimentos')!
    assert.equal(earnings.rows[0][1], 'Outro')
    assert.ok(investmentsCsv(s, ctx, yearRange(2026)).includes(';Outro;'))
  })

  test('U+FFFE, U+FFFF e metade de um par de emoji somem: a aba continua sendo XML válido', async () => {
    const s = world([{ counterparty: 'Loja \uFFFE', note: 'nota \uFFFF e \uD83D sozinho, 😀 inteiro' }])
    const xml = await buildXlsxZip(accountantSheets(s, 2026, ctx)).file('xl/worksheets/sheet4.xml')!.async('string')
    // Só caracteres que o XML 1.0 aceita: um só fora disso e o Excel diz que o arquivo está corrompido.
    assert.ok(!/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(xml))
    assert.ok(xml.includes('nota  e  sozinho, 😀 inteiro'))
    assert.ok(xml.includes('>Loja </t>') || xml.includes('>Loja<'), 'o nome continua lá')
  })
})

describe('Exportar: backup', () => {
  test('JSON compacto que volta igual, com o nome na data deste computador', () => {
    const s = createSampleData('2026-11-20')
    const settings = { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: true } as const
    const text = createBackup(s, settings, new Date('2026-11-21T23:30:00-03:00'))
    assert.ok(!text.includes('\n'), 'sem quebras de linha')
    const back = readBackup(text)
    assert.deepEqual(back.data, JSON.parse(JSON.stringify(s)))
    assert.equal(back.exportedAt, '2026-11-22T02:30:00.000Z')
    // 23h30 em Brasília já é dia 22 em Greenwich: o nome usa a data daqui.
    assert.equal(backupFilename(todayISO(new Date(2026, 10, 21, 23, 30))), 'lume-backup-2026-11-21.json')
    assert.equal(BACKUP_MAX_BYTES, 256 * 1024 * 1024)
  })

  test('tamanho de arquivo legível', () => {
    assert.equal(formatFileSize(23.4 * 1024 * 1024, 'pt-BR'), '23,4 MB')
    assert.equal(formatFileSize(15 * 1024 * 1024, 'pt-BR'), '15 MB')
    assert.equal(formatFileSize(820 * 1024, 'en-US'), '820 KB')
    assert.equal(formatFileSize(10, 'pt-BR'), '1 KB')
  })
})

describe('Exportar: relatório anual', () => {
  const now = new Date(2026, 10, 21, 23, 30) // 23h30: em Greenwich já seria dia 22

  test('título, data local e meses sem movimento com traço', () => {
    const s = world([{ date: '2026-03-10', amount: 5000 }, { kind: 'income', date: '2026-03-05', amount: 20000 }])
    const report = annualReport(s, 2026, pt, 'Maria Souza', now)
    assert.equal(report.title, 'Relatório anual 2026')
    assert.match(report.generatedAt, /21 de nov\. de 2026/)
    const months = report.tables[0]
    assert.deepEqual(months.rows[0].slice(1), ['—', '—', '—', '—', '—'])
    assert.equal(plain(months.rows[2][1]), 'R$ 200,00')
    assert.equal(plain(months.foot![1]), 'R$ 200,00')
  })

  test('previdência PGBL com traço no grupo e no código; resultado só quando houve venda', () => {
    const s = world(
      [],
      [
        { type: 'pension', plan: 'pgbl', asset: 'Prev PGBL', quantity: undefined, unitPrice: undefined, amount: 50000 },
        { type: 'stock', asset: 'PETR4', quantity: 10, unitPrice: 3000, amount: 30000 },
      ],
    )
    let report = annualReport(s, 2026, pt, '', now)
    let positions = report.tables[3]
    assert.equal(positions.head.length, 6)
    const pgbl = positions.rows.find((r) => r[2].startsWith('Prev PGBL'))!
    assert.deepEqual(pgbl.slice(0, 2), ['—', '—'])
    const stock = positions.rows.find((r) => r[2].startsWith('PETR4'))!
    assert.equal(stock[0], '03')
    // Vende metade com lucro: aparece a coluna de resultado.
    s.investments.push({ ...s.investments[1], id: 'sell', operation: 'redemption', quantity: 5, unitPrice: 4000, amount: 20000, date: '2026-08-01' })
    report = annualReport(s, 2026, pt, '', now)
    positions = report.tables[3]
    assert.equal(positions.head.length, 7)
    assert.equal(positions.head[6], 'Resultado no ano')
    for (const row of positions.rows) assert.equal(row.length, 7)
    assert.equal(positions.foot!.length, 7)
  })

  test('rendimentos com IR retido e total; HTML do e-mail escapa o texto', () => {
    const s = world([], [{ operation: 'earning', earningKind: 'jcp', amount: 10000, taxWithheld: 1500, quantity: undefined, unitPrice: undefined }])
    const report = annualReport(s, 2026, pt, '<b>Maria</b>', now)
    const earnings = report.tables[4]
    assert.deepEqual(earnings.head, ['Tipo de rendimento', 'Total', 'IR retido'])
    assert.deepEqual(plain(earnings.rows), [['Juros sobre capital próprio', 'R$ 100,00', 'R$ 15,00']])
    assert.deepEqual(plain(earnings.foot), ['Total', 'R$ 100,00', 'R$ 15,00'])
    const html = annualReportHtml(report, { lang: 'pt-BR', empty: 'Sem dados' })
    assert.ok(html.includes('&lt;b&gt;Maria&lt;/b&gt;'))
    assert.ok(!html.includes('<b>Maria</b>'))
    assert.ok(html.includes('Relatório anual 2026'))
  })

  test('ano vazio: o relatório diz que não há dados', () => {
    const report = annualReport(world(), 2026, pt, '', now)
    assert.equal(report.hasData, false)
    assert.equal(report.tables[4].foot, undefined)
  })
})

describe('conteúdo dos arquivos', () => {
  const NOW = new Date(2026, 10, 29, 12) // 29/11/2026
  const TODAY = '2026-11-29'
  const ctx = () => exportContext(pt, 'Ana Silva', NOW)
  const plain = (text: string) => text.replace(/\u00a0|\u202f/g, ' ')

  function base() {
    let s: DataState = createSeedData('2026-01-01T00:00:00.000Z')
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const broker = s.banks.find((b) => b.name === 'XP Investimentos')!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    const tx = (kind: Kind, amount: number, date: string, key: string, who = 'Loja') => {
      ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank, categoryId: cat(key), counterparty: who })
    }
    return {
      get s() {
        return s
      },
      set s(next: DataState) {
        s = next
      },
      bank,
      broker,
      tx,
    }
  }

  describe('ano que ainda não terminou', () => {
    test('agendados: só depois de hoje, só no ano, nada num ano que já acabou', () => {
      const w = base()
      w.tx('expense', 100, '2026-11-29', 'groceries') // hoje: já conta como acontecido
      w.tx('expense', 100, '2026-11-30', 'groceries')
      w.tx('expense', 100, '2026-12-31', 'housing')
      w.tx('expense', 100, '2027-01-05', 'housing')
      ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 50000, date: '2026-12-10', bankId: w.broker, asset: '', issuer: 'Banco X', indexer: 'cdi', rate: '100% CDI' })
      assert.equal(scheduledCount(w.s, 2026, TODAY), 3)
      assert.equal(scheduledCount(w.s, 2027, TODAY), 1)
      assert.equal(scheduledCount(w.s, 2025, TODAY), 0)
      assert.equal(scheduledCount(w.s, 2026, '2026-12-31'), 0)
    })

    test('Leia-me: ano-calendário e ano da declaração; aviso dos agendados só quando há', () => {
      const w = base()
      w.tx('expense', 100, '2026-03-10', 'groceries')
      let readme = accountantSheets(w.s, 2026, ctx())[0]
      // Os dados de 2026 se declaram em 2027.
      assert.equal(readme.columns[0].header, 'Lume: dados do ano-calendário 2026 (declaração do Imposto de Renda de 2027)')
      assert.ok(!readme.rows.flat().some((c) => String(c).startsWith('O ano ainda não terminou')))
      w.tx('expense', 100, '2026-12-20', 'housing')
      readme = accountantSheets(w.s, 2026, ctx())[0]
      assert.ok(readme.rows.flat().includes('O ano ainda não terminou: os valores incluem 1 lançamento ou operação agendado para depois de 29/11/2026.'))
      const report = annualReport(w.s, 2026, pt, 'Ana Silva', NOW)
      assert.match(report.notice ?? '', /^O ano ainda não terminou: os valores incluem 1 lançamento/)
      assert.equal(annualReport(w.s, 2025, pt, '', NOW).notice, undefined)
    })
  })

  describe('relatório anual', () => {
    test('resgates no mês a mês só quando houve; "Investido (líquido)" bate com a tabela', () => {
      const w = base()
      ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'stock', amount: 300000, quantity: 10, unitPrice: 30000, date: '2026-02-10', bankId: w.broker, asset: 'PETR4' })
      let months = annualReport(w.s, 2026, pt, '', NOW).tables[0]
      assert.ok(!months.head.includes('Resgates'))
      ;[w.s] = saveInvestment(w.s, { operation: 'redemption', type: 'stock', amount: 120000, quantity: 4, unitPrice: 30000, date: '2026-08-10', bankId: w.broker, asset: 'PETR4' })
      const report = annualReport(w.s, 2026, pt, '', NOW)
      months = report.tables[0]
      const col = months.head.indexOf('Resgates')
      assert.equal(col, 5)
      assert.equal(plain(months.rows[7][col]), 'R$ 1.200,00')
      assert.equal(plain(months.foot![col]), 'R$ 1.200,00')
      for (const row of months.rows) assert.equal(row.length, months.head.length)
      // Aplicações menos resgates = o número do topo.
      const invested = report.kpis.find((k) => k.label === 'Investido (líquido)')!
      assert.equal(plain(invested.value), 'R$ 1.800,00')
      assert.equal(plain(months.foot![4]), 'R$ 3.000,00')
    })

    test('HTML do e-mail: tabelas de dados (sem role="presentation"), contraste e aviso escapado', () => {
      const w = base()
      w.tx('expense', 100, '2026-03-10', 'groceries')
      w.tx('expense', 100, '2026-12-20', 'housing')
      ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 50000, date: '2026-03-10', bankId: w.broker, asset: '', issuer: 'Nu Financeira', issuerCnpj: '30.680.829/0001-43', indexer: 'cdi', rate: '100% CDI' })
      const report = annualReport(w.s, 2026, pt, '<i>Ana</i>', NOW)
      const html = annualReportHtml(report, { lang: 'pt-BR', empty: 'Sem dados' })
      const tables = html.match(/<table[^>]*>/g) ?? []
      // Só a dos números do topo (layout) é de apresentação; as outras têm nome.
      assert.equal(tables.filter((t) => t.includes('role="presentation"')).length, 1)
      assert.ok(tables.filter((t) => t.includes('aria-label="Mês a mês"')).length === 1)
      assert.ok(!html.includes('#8e8e93'))
      assert.ok(html.includes('O ano ainda não terminou'))
      assert.ok(html.includes('&lt;i&gt;Ana&lt;/i&gt;'))
      // O CNPJ não quebra no meio.
      assert.match(html, /white-space:nowrap;">30\.680\.829\/0001-43</)
      const positions = report.tables[3]
      assert.equal(positions.key, 2)
      assert.deepEqual(positions.nowrap, [0, 1, 3])
    })
  })

  describe('planilha em pedaços', () => {
    test('o arquivo montado em pedaços é igual ao montado de uma vez (12 mil linhas, com total)', async () => {
      const rows = Array.from({ length: 12_001 }, (_, i) => [`2026-01-${String((i % 28) + 1).padStart(2, '0')}`, `Item ${i} & <x>`, i * 7])
      const sheets: XlsxSheet[] = [
        { name: 'Leia-me', plain: true, columns: [{ header: 'Leia-me' }], rows: [['texto']] },
        { name: 'Dados', columns: [{ header: 'Data', type: 'date' }, { header: 'Nome' }, { header: 'Valor', type: 'money' }], rows, totalRow: ['Total', '', 12_001] },
      ]
      const once = buildXlsxZip(sheets)
      const chunked = await JSZip.loadAsync(await (await buildXlsx(sheets)).arrayBuffer())
      for (const name of Object.keys(once.files).filter((n) => !once.files[n].dir)) {
        assert.equal(await chunked.file(name)!.async('string'), await once.file(name)!.async('string'), name)
      }
      const xml = await chunked.file('xl/worksheets/sheet2.xml')!.async('string')
      assert.equal((xml.match(/<row /g) ?? []).length, 12_003)
      assert.ok(xml.includes('<autoFilter ref="A1:C12002"/>'))
    })
  })

  /** Cofre sorteado (sempre o mesmo: gerador com semente). */
  function randomWorld(seed: number) {
    let x = seed
    const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
    const w = base()
    const keys = { expense: ['groceries', 'housing', 'restaurants', 'transport'], income: ['salary', 'freelance'] }
    for (let i = 0; i < 200; i++) {
      const kind: Kind = rnd() < 0.25 ? 'income' : 'expense'
      const year = rnd() < 0.8 ? 2026 : 2025
      const date = `${year}-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`
      w.tx(kind, 1 + Math.floor(rnd() * 900_000), date, keys[kind][Math.floor(rnd() * keys[kind].length)], rnd() < 0.1 ? '=HYPERLINK("x")' : 'Loja')
    }
    for (let i = 0; i < 30; i++) {
      const operation = (['contribution', 'contribution', 'earning', 'redemption'] as const)[Math.floor(rnd() * 4)]
      const date = `2026-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-15`
      const amount = 1000 + Math.floor(rnd() * 200_000)
      try {
        ;[w.s] = saveInvestment(w.s, {
          operation,
          type: 'fii',
          amount,
          quantity: operation === 'earning' ? undefined : 1,
          unitPrice: operation === 'earning' ? undefined : amount,
          earningKind: operation === 'earning' ? 'fii_income' : undefined,
          date,
          bankId: w.broker,
          asset: 'HGLG11',
        })
      } catch {
        // Resgate maior que a posição: o Lume recusa, como na tela.
      }
    }
    return w.s
  }

  const cents = (v: unknown) => Math.round(Number(String(v).replace(/\./g, '').replace(',', '.')) * 100)

  describe('veracidade: cada aba e cada CSV contra a conta registro por registro', () => {
    test('Lançamentos, Resumo mensal, Por categoria, Rendimentos e os CSVs (40 cofres sorteados)', () => {
      for (let seed = 1; seed <= 40; seed++) {
        const s = randomWorld(seed)
        const sheets = accountantSheets(s, 2026, ctx())
        const byName = new Map(sheets.map((sh) => [sh.name, sh]))
        const txs = s.transactions.filter((t) => t.date.startsWith('2026-'))
        const invs = s.investments.filter((i) => i.date.startsWith('2026-'))
        const sum = (kind: Kind, list = txs) => list.filter((t) => t.kind === kind).reduce((a, t) => a + t.amount, 0)

        const launches = byName.get('Lançamentos')!
        assert.equal(launches.rows.length, txs.length)
        assert.equal(launches.totalRow![8], sum('income') - sum('expense'))

        const monthly = byName.get('Resumo mensal')!
        for (let m = 1; m <= 12; m++) {
          const inMonth = txs.filter((t) => Number(t.date.slice(5, 7)) === m)
          assert.equal(monthly.rows[m - 1][1], sum('income', inMonth))
          assert.equal(monthly.rows[m - 1][2], sum('expense', inMonth))
          const ops = invs.filter((i) => Number(i.date.slice(5, 7)) === m)
          assert.equal(monthly.rows[m - 1][4], ops.filter((i) => i.operation === 'contribution').reduce((a, i) => a + i.amount, 0))
          assert.equal(monthly.rows[m - 1][5], ops.filter((i) => i.operation === 'redemption').reduce((a, i) => a + i.amount, 0))
        }
        assert.equal(monthly.totalRow![3], sum('income') - sum('expense'))

        const categories = byName.get('Por categoria')!
        for (const row of categories.rows) {
          const kind: Kind = row[0] === 'Receita' ? 'income' : 'expense'
          const cat = s.categories.find((c) => pt.categoryName(c) === row[1] && c.kind === kind)!
          assert.equal(row[2], sum(kind, txs.filter((t) => t.categoryId === cat.id)), `${seed} ${row[1]}`)
        }

        const earnings = byName.get('Rendimentos')!
        assert.equal(earnings.rows.length, invs.filter((i) => i.operation === 'earning').length)

        // CSV de lançamentos: uma linha por lançamento, e a soma dos valores com sinal bate.
        const csv = transactionsCsv(s, ctx(), { from: '2026-01-01', to: '2026-12-31' }).replace(/^\uFEFF/, '').trim().split('\r\n')
        assert.equal(csv.length - 1, txs.length)
        const signed = csv.slice(1).reduce((a, line) => a + cents(line.split(';')[8]), 0)
        assert.equal(signed, sum('income') - sum('expense'))
        // Texto que parece fórmula sai como texto.
        assert.ok(csv.every((line) => !line.includes(';=HYPERLINK')))
        const invCsv = investmentsCsv(s, ctx(), { from: '2026-01-01', to: '2026-12-31' }).trim().split('\r\n')
        assert.equal(invCsv.length - 1, invs.length)
      }
    })
  })

  test('textos da tela nos três idiomas', () => {
    for (const lang of ['pt', 'en', 'es'] as const) {
      const t = createI18n(lang, 'BRL').t
      assert.ok(t('export.done', { file: 'lume-ir-2026.xlsx' }).includes('lume-ir-2026.xlsx'), lang)
      assert.ok(t('export.readme.title', { year: 2026, next: '2027' }).includes('2027'), lang)
      for (const count of [1, 3]) {
        assert.ok(t('export.scheduledNote', { count, date: '29/11/2026' }).includes(String(count)), lang)
        assert.ok(t('export.yearScheduled', { count }).includes(String(count)), lang)
      }
      assert.ok(!t('export.hiddenNotice').includes('{'), lang)
    }
  })
})
