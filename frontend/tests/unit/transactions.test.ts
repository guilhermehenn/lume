// Lançamentos: busca por valor e em todos os meses, lista do mês, o backup com as regras do
// servidor, o "Desfazer" de uma exclusão, o teto do cofre e os textos no limite, contados como o
// servidor conta.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createBackup, readBackup } from '../../src/data/backup'
import { createSeedData, DataError, deleteInvestment, deleteTransaction, LIMITS, restoreInvestment, restoreTransaction, saveInvestment, saveTransaction } from '../../src/data/model'
import { payReminder, saveReminder } from '../../src/data/reminders'
import { addWallet, recordWalletCheck } from '../../src/data/transfers'
import { allEntries, type Entry } from '../../src/data/selectors'
import type { DataState, Investment, Settings, Transaction } from '../../src/data/types'
import { normalize } from '../../src/lib/text'
import { buildSearchIndex, firstEntries, groupByDay, matchesScope, monthEntries, parseAmountQuery, searchEntries, totalsOf } from '../../src/screens/transactions/list'
import { createI18n } from '../../src/i18n'

function world() {
  let s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string, extra: Partial<Transaction> = {}, bankName = 'Nubank') => {
    ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank(bankName), categoryId: cat(key), counterparty: who, ...extra })
  }
  return {
    get s() {
      return s
    },
    set s(v: DataState) {
      s = v
    },
    bank,
    cat,
    add,
  }
}

/** O mesmo texto que a tela usa (nome, categoria, banco, observação). */
const describeEntry = (s: DataState) => (e: Entry) => {
  if (e.entryKind === 'investment') return `${e.inv.asset} ${e.inv.issuer ?? ''} ${e.inv.note ?? ''}`
  if (e.entryKind === 'transfer') return `transferência ${e.tr.note ?? ''}`
  const category = s.categories.find((c) => c.id === e.tx.categoryId)!
  const bank = s.banks.find((b) => b.id === e.tx.bankId)!
  return `${e.tx.counterparty} ${category.name ?? category.nameKey} ${bank.name} ${e.tx.note ?? ''}`
}

describe('busca por valor', () => {
  test('vírgula ou ponto, milhar, R$ e espaços', () => {
    const cases: [string, number | null][] = [
      ['45,90', 4590],
      ['45,9', 4590],
      ['45.90', 4590],
      ['R$ 45,90', 4590],
      ['r$45', 4500],
      ['120', 12000],
      ['1.234,56', 123456],
      ['1,234.56', 123456],
      ['1.234', 123400],
      ['1 234,56', 123456],
      ['0,05', 5],
      ['mercado', null],
      ['45,90 mercado', null],
      ['-45', 4500], // o sinal da lista ("−R$ 45,00") não muda o valor procurado
      ['--45', null],
      ['', null],
      ['.5', null],
      ['99999999999999', null],
    ]
    for (const [query, cents] of cases) assert.equal(parseAmountQuery(query), cents, query)
  })

  test('texto sem acento, maiúsculas e espaços repetidos', () => {
    assert.equal(normalize('Café  da   MANHÃ'), 'cafe da manha')
    assert.equal(normalize('Ação Ç'), 'acao c')
  })
})

describe('lista do mês', () => {
  test('só o mês, inclusive primeiro e último dia, na mesma ordem da lista completa', () => {
    const w = world()
    w.add('expense', 100, '2026-01-31', 'Fim de janeiro', 'groceries')
    w.add('expense', 200, '2026-02-01', 'Primeiro de fevereiro', 'groceries')
    w.add('expense', 300, '2026-02-28', 'Último de fevereiro', 'groceries')
    w.add('income', 400, '2026-02-15', 'Salário', 'salary')
    w.add('expense', 500, '2026-03-01', 'Março', 'groceries')
    ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 600, date: '2026-02-10', bankId: w.bank('Nubank'), asset: '' })
    const feb = monthEntries(w.s, '2026-02')
    assert.deepEqual(feb.map((e) => e.date), ['2026-02-28', '2026-02-15', '2026-02-10', '2026-02-01'])
    assert.deepEqual(feb, allEntries(w.s).filter((e) => e.date.startsWith('2026-02-')))
    assert.equal(monthEntries(w.s, '2026-04').length, 0)
  })

  test('totais: aplicação soma, resgate desconta, rendimento não entra; dia com saldo', () => {
    const w = world()
    w.add('income', 100000, '2026-02-10', 'Salário', 'salary')
    w.add('expense', 30000, '2026-02-10', 'Aluguel', 'housing')
    for (const [operation, amount] of [['contribution', 5000], ['redemption', 2000], ['earning', 700]] as const) {
      ;[w.s] = saveInvestment(w.s, { operation, type: 'cdb', amount, date: '2026-02-10', bankId: w.bank('Nubank'), asset: '' })
    }
    const entries = monthEntries(w.s, '2026-02')
    assert.deepEqual(totalsOf(entries), { income: 100000, expense: 30000, invested: 3000 })
    const [day] = groupByDay(entries)
    assert.equal(day.entries.length, 5)
    assert.equal(day.net, 70000)
  })

  test('banco e categoria: categoria deixa os investimentos de fora', () => {
    const w = world()
    w.add('expense', 100, '2026-02-01', 'A', 'groceries', {}, 'Nubank')
    w.add('expense', 200, '2026-02-02', 'B', 'groceries', {}, 'Itaú')
    w.add('expense', 300, '2026-02-03', 'C', 'housing', {}, 'Itaú')
    ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 400, date: '2026-02-04', bankId: w.bank('Itaú'), asset: '' })
    const entries = monthEntries(w.s, '2026-02')
    const names = (list: Entry[]) => list.map((e) => (e.entryKind === 'investment' ? 'inv' : e.entryKind === 'transfer' ? 'tr' : e.tx.counterparty)).sort()
    assert.deepEqual(names(entries.filter((e) => matchesScope(e, w.bank('Itaú')))), ['B', 'C', 'inv'])
    assert.deepEqual(names(entries.filter((e) => matchesScope(e, undefined, w.cat('groceries')))), ['A', 'B'])
    assert.deepEqual(names(entries.filter((e) => matchesScope(e, w.bank('Itaú'), w.cat('groceries')))), ['B'])
  })
})

describe('busca em todos os meses', () => {
  test('acha por nome sem acento, categoria, banco, observação, emissor e valor', () => {
    const w = world()
    w.add('expense', 4590, '2025-03-10', 'Café Brasil', 'groceries', { note: 'pão de queijo' })
    w.add('expense', 12000, '2026-02-01', 'Posto', 'transport', {}, 'Itaú')
    w.add('income', 4590, '2026-02-05', 'Reembolso', 'other_income')
    ;[w.s] = saveInvestment(w.s, { operation: 'contribution', type: 'cdb', amount: 100000, date: '2026-01-04', bankId: w.bank('Nubank'), asset: 'CDB Liquidez', issuer: 'Banco Inter' })
    const index = buildSearchIndex(w.s, describeEntry(w.s))
    const find = (q: string) => searchEntries(index, normalize(q.trim())).map((e) => (e.entryKind === 'investment' ? e.inv.asset : e.entryKind === 'transfer' ? 'tr' : e.tx.counterparty))
    assert.deepEqual(find('cafe'), ['Café Brasil'])
    assert.deepEqual(find('PÃO'), ['Café Brasil'])
    assert.deepEqual(find('itau'), ['Posto'])
    assert.deepEqual(find('inter'), ['CDB Liquidez'])
    // Valor: as duas de R$ 45,90, a mais nova primeiro.
    assert.deepEqual(find('45,90'), ['Reembolso', 'Café Brasil'])
    assert.deepEqual(find('R$ 1.000'), ['CDB Liquidez'])
    assert.deepEqual(find('nada disso'), [])
  })

  test('100 mil lançamentos: o índice sai uma vez e cada tecla é rápida', () => {
    const w = world()
    const bank = w.bank('Nubank')
    const category = w.cat('groceries')
    const s: DataState = {
      ...w.s,
      transactions: Array.from({ length: 100_000 }, (_, i) => ({
        id: `t${i}`,
        kind: 'expense' as const,
        amount: 100 + (i % 5000),
        date: `20${10 + (i % 17)}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
        bankId: bank,
        categoryId: category,
        counterparty: `Loja Ação ${i % 800}`,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      })),
    }
    const describe = describeEntry(s)
    let started = performance.now()
    const index = buildSearchIndex(s, describe)
    const build = performance.now() - started
    started = performance.now()
    for (const q of ['l', 'lo', 'loj', 'loja', 'loja a', 'loja acao 7']) searchEntries(index, q)
    const typing = (performance.now() - started) / 6
    // Sem o índice, cada tecla normaliza o texto de tudo.
    started = performance.now()
    allEntries(s).filter((e) => normalize(describe(e)).includes('loja acao 7'))
    const scan = performance.now() - started
    assert.ok(typing * 5 < scan, `tecla ${typing.toFixed(1)} ms × sem índice ${scan.toFixed(1)} ms (índice ${build.toFixed(0)} ms)`)
  })
})

describe('backup com as regras do servidor', () => {
  test('data e hora estragadas não impedem a restauração; ano fora de 1900–2199 é recusado', () => {
    const w = world()
    w.add('expense', 100, '2026-02-01', 'A', 'groceries')
    const settings: Settings = { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false }
    const text = createBackup(w.s, settings)
    const broken = JSON.parse(text)
    broken.data.transactions[0].createdAt = 'ontem'
    broken.data.transactions[0].updatedAt = 12345
    const back = readBackup(JSON.stringify(broken))
    assert.equal(back.data.transactions[0].createdAt, '1970-01-01T00:00:00.000Z')
    assert.equal(back.data.transactions[0].updatedAt, '1970-01-01T00:00:00.000Z')
    // Válidas ficam como estavam.
    assert.equal(readBackup(text).data.transactions[0].createdAt, w.s.transactions[0].createdAt)

    const oldYear = JSON.parse(text)
    oldYear.data.transactions[0].date = '0026-02-01'
    assert.throws(() => readBackup(JSON.stringify(oldYear)))
  })
})

const STAMP = '2026-01-01T00:00:00.000Z'

function base() {
  const s = createSeedData(STAMP)
  const bankId = s.banks[0].id
  const expense = s.categories.find((c) => c.kind === 'expense')!.id
  const income = s.categories.find((c) => c.kind === 'income')!.id
  return { s, bankId, expense, income }
}

describe('Lançamentos: "Desfazer" de uma exclusão', () => {
  test('põe de volta o registro excluído, e só ele, mesmo depois de outra exclusão', () => {
    let { s, bankId, expense } = base()
    let a, b
    ;[s, a] = saveTransaction(s, { kind: 'expense', amount: 1000, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'A', note: 'nota' })
    ;[s, b] = saveTransaction(s, { kind: 'expense', amount: 2000, date: '2026-11-02', bankId, categoryId: expense, counterparty: 'B' })
    s = deleteTransaction(s, a.id)
    s = deleteTransaction(s, b.id)
    // O "Desfazer" do aviso de A (o mais antigo): A volta igual; B continua excluído.
    s = restoreTransaction(s, a)
    assert.deepEqual(s.transactions.find((t) => t.id === a.id), a)
    assert.equal(s.transactions.some((t) => t.id === b.id), false)
  })

  test('não duplica, e recusa banco ou categoria que deixaram de existir', () => {
    let { s, bankId, expense } = base()
    let a
    ;[s, a] = saveTransaction(s, { kind: 'expense', amount: 1000, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'A' })
    assert.throws(() => restoreTransaction(s, a), (e: unknown) => e instanceof DataError && e.field === 'id')
    s = deleteTransaction(s, a.id)
    assert.throws(() => restoreTransaction({ ...s, banks: s.banks.filter((x) => x.id !== bankId) }, a), (e: unknown) => e instanceof DataError && e.field === 'bankId')
    assert.throws(() => restoreTransaction({ ...s, categories: s.categories.filter((x) => x.id !== expense) }, a), (e: unknown) => e instanceof DataError && e.field === 'categoryId')
  })

  test('operação de investimento também volta igual', () => {
    let { s, bankId } = base()
    let inv
    ;[s, inv] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 50_000, date: '2026-11-03', bankId, asset: '', issuer: 'Banco X' })
    s = deleteInvestment(s, inv.id)
    s = restoreInvestment(s, inv)
    assert.deepEqual(s.investments.find((i) => i.id === inv.id), inv)
  })
})

describe('Lançamentos: teto do cofre, conferido antes de gravar', () => {
  // Os mesmos tetos do servidor (MAX_ITEMS em models.py): sem conferir aqui, a folha dizia "salvo"
  // e o lançamento sumia quando o servidor recusava a gravação.
  test('200 mil lançamentos: o novo é recusado (também pago num lembrete ou na conferência da carteira); editar continua valendo', () => {
    const { s, bankId, expense, income } = base()
    const one: Transaction = { id: 'x', kind: 'expense', amount: 100, date: '2026-01-01', bankId, categoryId: expense, counterparty: 'A', createdAt: STAMP, updatedAt: STAMP }
    const full: DataState = { ...s, transactions: Array.from({ length: LIMITS.transactions }, (_, i) => ({ ...one, id: `t${i}` })) }
    const input = { kind: 'expense' as const, amount: 500, date: '2026-12-09', bankId, categoryId: expense, counterparty: 'Padaria' }
    const limit = (e: unknown) => e instanceof DataError && e.code === 'limit' && e.field === 'transactions'
    assert.equal(LIMITS.transactions, 200_000)
    assert.throws(() => saveTransaction(full, input), limit)
    const [edited] = saveTransaction(full, { ...input, id: 't7' })
    assert.equal(edited.transactions.length, LIMITS.transactions)
    // Um a menos: o último que cabe é aceito.
    const [last] = saveTransaction({ ...full, transactions: full.transactions.slice(1) }, input)
    assert.equal(last.transactions.length, LIMITS.transactions)
    // "Desfazer" de uma exclusão também não passa do teto.
    assert.throws(() => restoreTransaction(full, { ...one, id: 'volta' }), limit)
    // Pagar um lembrete grava um lançamento novo.
    const [withReminder, reminder] = saveReminder(full, { kind: 'expense', title: 'Luz', amount: 500, repeat: 'once', dueDate: '2026-12-20' }, STAMP)
    assert.throws(() => payReminder(withReminder, reminder.id, input), limit)
    // Conferir a carteira também.
    const [withWallet, wallet] = addWallet(full, 'pt')
    assert.throws(() => recordWalletCheck(withWallet, { bankId: wallet.id, counted: 0, balance: 1000, categoryId: expense, date: '2026-12-09', counterparty: 'Gasto sem anotar' }), limit)
    assert.ok(income)
  })

  test('100 mil operações de investimento: a nova é recusada; editar continua valendo', () => {
    const { s, bankId } = base()
    const one: Investment = { id: 'x', operation: 'contribution', type: 'cdb', amount: 100, date: '2026-01-01', bankId, asset: 'CDB X', createdAt: STAMP, updatedAt: STAMP }
    const full: DataState = { ...s, investments: Array.from({ length: LIMITS.investments }, (_, i) => ({ ...one, id: `i${i}` })) }
    const input = { operation: 'contribution' as const, type: 'cdb' as const, amount: 500, date: '2026-12-09', bankId, asset: '' }
    const limit = (e: unknown) => e instanceof DataError && e.code === 'limit' && e.field === 'investments'
    assert.equal(LIMITS.investments, 100_000)
    assert.throws(() => saveInvestment(full, input), limit)
    assert.equal(saveInvestment(full, { ...input, id: 'i3' })[0].investments.length, LIMITS.investments)
    assert.equal(saveInvestment({ ...full, investments: full.investments.slice(1) }, input)[0].investments.length, LIMITS.investments)
    assert.throws(() => restoreInvestment(full, { ...one, id: 'volta' }), limit)
  })

  test('textos do teto nos três idiomas, com o número formatado', () => {
    assert.equal(createI18n('pt', 'BRL').t('transactions.limit', { max: LIMITS.transactions }), 'O cofre chegou ao limite de 200.000 lançamentos.')
    assert.equal(createI18n('en', 'BRL').t('transactions.investmentLimit', { max: LIMITS.investments }), 'This vault has reached the limit of 100,000 investment operations.')
    assert.equal(createI18n('es', 'BRL').t('transactions.limit', { max: LIMITS.transactions }), 'La bóveda llegó al límite de 200.000 movimientos.')
  })
})

describe('Lançamentos: textos no limite, contados como o servidor conta', () => {
  test('emoji no fim do limite fica inteiro; nunca sobra meio emoji', () => {
    let { s, bankId, expense } = base()
    let tx
    ;[s, tx] = saveTransaction(s, { kind: 'expense', amount: 1, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'a'.repeat(119) + '😀' })
    assert.equal(tx.counterparty, 'a'.repeat(119) + '😀') // 120 caracteres (121 unidades UTF-16)
    ;[s, tx] = saveTransaction(s, { kind: 'expense', amount: 1, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'a'.repeat(120) + '😀' })
    assert.equal(tx.counterparty, 'a'.repeat(120))
    ;[s, tx] = saveTransaction(s, { kind: 'expense', amount: 1, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'Loja', note: '😀'.repeat(501) })
    assert.equal(Array.from(tx.note!).length, 500)
    assert.ok(!/[\uD800-\uDFFF](?![\uDC00-\uDFFF])/.test(tx.note!.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')))
  })

  test('meio emoji que chegue do navegador vira o caractere de substituição, sem perder o lançamento', () => {
    const { s, bankId, expense } = base()
    const [, tx] = saveTransaction(s, { kind: 'expense', amount: 1, date: '2026-11-01', bankId, categoryId: expense, counterparty: 'abc\uD83D' })
    assert.equal(tx.counterparty, 'abc\uFFFD')
  })
})

describe('Lançamentos: lista', () => {
  test('busca por valor aceita o sinal copiado da lista', () => {
    assert.equal(parseAmountQuery('−R$ 26,40'), 2640)
    assert.equal(parseAmountQuery('-26,40'), 2640)
    assert.equal(parseAmountQuery('+R$ 1.234,56'), 123456)
    assert.equal(parseAmountQuery('--26'), null)
    assert.equal(parseAmountQuery('-'), null)
  })

  test('busca pelo valor copiado da lista nos três idiomas e nas três moedas', () => {
    // Exatamente como a lista escreve (com sinal e moeda), passado pela mesma normalização da busca.
    for (const language of ['pt', 'en', 'es'] as const) {
      for (const currency of ['BRL', 'USD', 'EUR'] as const) {
        const i18n = createI18n(language, currency)
        for (const cents of [-123456, 4590, -99_999_999_999_99]) {
          const shown = i18n.money(cents, { sign: 'always' })
          assert.equal(parseAmountQuery(normalize(shown)), Math.abs(cents), `${language} ${currency} "${shown}"`)
        }
      }
    }
    // Moeda escrita à mão, também colada ao número; texto comum continua texto.
    for (const typed of ['usd 1.234,56', '1.234,56 brl', 'EUR1234,56', '1234,56EUR', 'USD1234.56', 'BRL1.234,56', '1.234,56BRL', 'R $ 1.234,56']) {
      assert.equal(parseAmountQuery(normalize(typed)), 123456, typed)
    }
    assert.equal(parseAmountQuery('us 45'), null)
    assert.equal(parseAmountQuery('eurico 45'), null)
  })

  test('número que não é dinheiro continua só busca por texto', () => {
    // Antes, "1.2.3" trazia lançamentos de R$ 12,30 e "10.12.2026", de R$ 10.122.026,00.
    const notMoney = ['1.2.3', '10.12.2026', '1,2,3', '12.34.56', '1234.567', '1e5', '12/10']
    // Espaços, separadores misturados e moeda no meio também não são dinheiro
    notMoney.push('10 12 2026', '1 2 3', '51 99999 0000', '12 34', '1.2 3', 'R$ 1 2', '1.234,567', '1,234.567', '1.234.56')
    notMoney.push('R$ 10 R$ 20', '1 BRL 234,56', '10 EUR 10', 'EUR 1 EUR 2', 'eurico 45')
    for (const typed of notMoney) assert.equal(parseAmountQuery(normalize(typed)), null, typed)
    // Enquanto se digita os centavos, "45," ainda é 45
    assert.equal(parseAmountQuery('45,'), 4500)
    assert.equal(parseAmountQuery('1.000.000'), 100_000_000)
  })

  test('"Mostrar mais": o dia cortado pelo limite mostra o total do dia inteiro', () => {
    let { s, bankId, expense, income } = base()
    ;[s] = saveTransaction(s, { kind: 'income', amount: 10_000, date: '2026-11-05', bankId, categoryId: income, counterparty: 'Salário' })
    for (let i = 0; i < 4; i++) [s] = saveTransaction(s, { kind: 'expense', amount: 1_000, date: '2026-11-05', bankId, categoryId: expense, counterparty: `G${i}` })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 500, date: '2026-11-04', bankId, categoryId: expense, counterparty: 'Ontem' })
    const days = groupByDay(monthEntries(s, '2026-11'))
    const page = firstEntries(days, 3)
    assert.equal(page.length, 1)
    assert.equal(page[0].entries.length, 3)
    assert.equal(page[0].net, 10_000 - 4_000) // o dia inteiro, não só as 3 linhas
    // Com uma linha só à vista, o dia continua dizendo quantos tem (a tela mostra o saldo do dia)
    assert.deepEqual([firstEntries(days, 1)[0].entries.length, firstEntries(days, 1)[0].size], [1, 5])
    assert.deepEqual(firstEntries(days, 100), days)
    assert.deepEqual(firstEntries(days, 0), [])
  })

  test('totais do mês com banco e categoria = somas feitas à mão (30 meses sorteados)', () => {
    let seed = 7
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    let { s } = base()
    const banks = s.banks.slice(0, 3).map((b) => b.id)
    const cats = s.categories.map((c) => c)
    for (let i = 0; i < 1500; i++) {
      const cat = cats[Math.floor(random() * cats.length)]
      ;[s] = saveTransaction(s, {
        kind: cat.kind,
        amount: 1 + Math.floor(random() * 100_000),
        date: `2026-${String(1 + Math.floor(random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(random() * 28)).padStart(2, '0')}`,
        bankId: banks[Math.floor(random() * banks.length)],
        categoryId: cat.id,
        counterparty: `P${i}`,
      })
    }
    for (let m = 1; m <= 12; m++) {
      const month = `2026-${String(m).padStart(2, '0')}`
      for (const bankId of [undefined, banks[0]]) {
        for (const categoryId of [undefined, cats[0].id]) {
          const shown = totalsOf(monthEntries(s, month).filter((e) => matchesScope(e, bankId, categoryId)))
          const mine = (kind: 'income' | 'expense') =>
            s.transactions
              .filter((t) => t.date.startsWith(month) && t.kind === kind && (!bankId || t.bankId === bankId) && (!categoryId || t.categoryId === categoryId))
              .reduce((sum, t) => sum + t.amount, 0)
          assert.equal(shown.income, mine('income'), `${month} ${bankId} ${categoryId}`)
          assert.equal(shown.expense, mine('expense'))
        }
      }
    }
  })

  test('textos: busca sem resultado, saldo do dia e voltar ao mês atual', () => {
    const pt = createI18n('pt', 'BRL')
    assert.equal(pt.t('transactions.searchScope', { count: 0 }), 'Nenhum resultado em todos os meses')
    assert.equal(pt.t('transactions.searchScope', { count: 1 }), '1 resultado em todos os meses')
    assert.equal(pt.t('transactions.monthInvested'), 'Investido (líquido)')
    assert.equal(createI18n('en', 'BRL').t('transactions.searchScope', { count: 0 }), 'No results in any month')
    assert.equal(createI18n('es', 'BRL').t('common.backToThisMonth'), 'Volver al mes actual')
  })
})
