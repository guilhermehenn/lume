// Cartões de crédito: em que fatura cada compra entra (fechamento antes ou depois do vencimento,
// mês curto, virada de ano), valor das parcelas, parcelas como lançamentos (e refeitas ao editar,
// com os mesmos ids), parcelas pagas antes do Lume, antecipação, trocar os dias do cartão (a fatura
// certa pelos dias novos, nada a vencer indo para o passado, parcela paga que não volta a ser
// cobrada, "Desfazer"), fatura que fechou antes da compra, excluir cartão e compra com "Desfazer" (a compra
// com parcela mexida depois fica de fora), limite e faturas (uma passada pelos lançamentos), junções de banco e categoria,
// backup, gravação num lote só, a outra janela e o teto de lançamentos (as parcelas contam).

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseData } from '../../src/data/backup'
import {
  anticipatePurchase,
  canAnticipate,
  cardInvoices,
  cardSummary,
  closedBeforePurchase,
  dayIn,
  deleteCard,
  deletePurchase,
  installmentAmounts,
  installmentsByPurchase,
  invoiceClosingDate,
  invoiceDueDate,
  invoiceForPurchase,
  invoiceStatus,
  invoiceToFix,
  openInvoice,
  purchaseInstallments,
  purchaseProgress,
  purchasesLeftOut,
  restoreCard,
  restoreCardEdit,
  restorePurchase,
  saveCard,
  savePurchase,
  type PurchaseInput,
} from '../../src/data/cards'
import { createSeedData, DataError, deleteBankUndoable, deleteCategoryUndoable, LIMITS, restoreBank, restoreCategory } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import { balanceOverview } from '../../src/data/selectors'
import { diff, emptyPending, merge, pendingCount, rebase, toPayload } from '../../src/data/sync'
import type { Card, CardPurchase, DataState } from '../../src/data/types'

const TODAY = '2026-12-07'
const NOW = '2026-12-07T12:00:00.000Z'
const LATER = '2026-12-08T09:00:00.000Z'

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof DataError, `esperava DataError, veio ${err}`)
    return err.field ? `${err.code}:${err.field}` : err.code
  }
  assert.fail('não lançou erro')
}

function seed() {
  let s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  let card: Card
  ;[s, card] = saveCard(s, { name: 'Roxinho', bankId: bank('Nubank'), closingDay: 3, dueDay: 10, creditLimit: 500000, color: '#8A05BE' }, TODAY, NOW)
  const buy = (extra: Partial<PurchaseInput> = {}): PurchaseInput => ({
    cardId: card.id,
    counterparty: 'Magazine Luiza',
    categoryId: cat('shopping'),
    amount: 100000,
    installments: 10,
    purchaseDate: TODAY,
    note: 'Celular',
    ...extra,
  })
  return { s, card, bank, cat, buy }
}

describe('em que fatura a compra entra', () => {
  const nubank = { closingDay: 3, dueDay: 10 } // fecha e vence no mesmo mês
  const virada = { closingDay: 25, dueDay: 5 } // fecha num mês e vence no seguinte

  test('até a véspera do fechamento, na fatura do mês; do dia do fechamento em diante, na seguinte', () => {
    assert.equal(invoiceForPurchase(nubank, '2026-12-02'), '2026-12')
    assert.equal(invoiceForPurchase(nubank, '2026-12-03'), '2027-01') // no dia do fechamento: a seguinte
    assert.equal(invoiceForPurchase(nubank, '2026-12-07'), '2027-01')
    assert.equal(invoiceForPurchase(virada, '2026-12-20'), '2027-01')
    assert.equal(invoiceForPurchase(virada, '2026-12-25'), '2027-02')
    assert.equal(invoiceForPurchase(virada, '2026-12-31'), '2027-02')
  })

  test('datas de fechamento e vencimento, com mês curto', () => {
    assert.equal(invoiceDueDate(nubank, '2027-01'), '2027-01-10')
    assert.equal(invoiceClosingDate(nubank, '2027-01'), '2027-01-03')
    assert.equal(invoiceClosingDate(virada, '2027-01'), '2026-12-25')
    const fim = { closingDay: 31, dueDay: 30 }
    assert.equal(invoiceDueDate(fim, '2027-02'), '2027-02-28')
    assert.equal(invoiceClosingDate(fim, '2027-03'), '2027-02-28')
    assert.equal(invoiceForPurchase(fim, '2027-02-27'), '2027-03')
    assert.equal(invoiceForPurchase(fim, '2027-02-28'), '2027-04') // fechou no dia 28 (o mês acabou)
    assert.equal(dayIn('2028-02', 31), '2028-02-29')
  })

  test('situação de cada fatura no dia', () => {
    assert.equal(openInvoice(nubank, TODAY), '2027-01')
    assert.equal(invoiceStatus(nubank, '2026-11', TODAY), 'paid')
    assert.equal(invoiceStatus(nubank, '2026-12', TODAY), 'closed') // fechou dia 3, vence dia 10
    assert.equal(invoiceStatus(nubank, '2027-01', TODAY), 'open')
    assert.equal(invoiceStatus(nubank, '2027-02', TODAY), 'future')
    assert.equal(invoiceStatus(nubank, '2026-12', '2026-12-10'), 'closed') // no dia do vencimento ainda é a pagar
    assert.equal(invoiceStatus(nubank, '2026-12', '2026-12-11'), 'paid')
  })

  test('parcelas: divisão exata, com os centavos que sobram na primeira', () => {
    assert.deepEqual(installmentAmounts(100000, 3), [33334, 33333, 33333])
    assert.deepEqual(installmentAmounts(99, 1), [99])
    assert.equal(installmentAmounts(227880, 12).reduce((a, b) => a + b, 0), 227880)
  })
})

describe('compra no cartão', () => {
  test('cada parcela vira um lançamento no crédito, na data de vencimento da fatura dela', () => {
    const { s, card, buy } = seed()
    const [next, purchase] = savePurchase(s, buy(), NOW)
    assert.equal(purchase.invoice, '2027-01')
    const parcels = purchaseInstallments(next, purchase.id)
    assert.equal(parcels.length, 10)
    assert.deepEqual(parcels.map((t) => t.date), ['2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10', '2027-06-10', '2027-07-10', '2027-08-10', '2027-09-10', '2027-10-10'])
    assert.ok(parcels.every((t) => t.kind === 'expense' && t.paymentMethod === 'credit' && t.bankId === card.bankId && t.amount === 10000 && t.note === 'Celular'))
    assert.deepEqual(parcels.map((t) => t.installment), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    // No saldo: nada sai hoje; o previsto conta as 10
    const overview = balanceOverview(next, TODAY)
    assert.equal(overview.projected - overview.total, -100000)
  })

  test('editar refaz as parcelas com os mesmos ids; menos parcelas tiram as que sobram', () => {
    const { s, buy } = seed()
    const [a, p] = savePurchase(s, buy(), NOW)
    const ids = purchaseInstallments(a, p.id).map((t) => t.id)
    const [b] = savePurchase(a, { ...buy({ installments: 4, amount: 100001 }), id: p.id }, LATER)
    const parcels = purchaseInstallments(b, p.id)
    assert.deepEqual(parcels.map((t) => t.id), ids.slice(0, 4))
    assert.deepEqual(parcels.map((t) => t.amount), [25001, 25000, 25000, 25000])
    assert.equal(b.transactions.length, s.transactions.length + 4)
    // Salvar igual não muda nenhum lançamento (nada a gravar além da compra)
    const [c] = savePurchase(b, { ...buy({ installments: 4, amount: 100001 }), id: p.id }, '2026-12-09T10:00:00.000Z')
    assert.equal(pendingCount(diff(b, c)), 1)
  })

  test('parcelas pagas antes do Lume não viram lançamento; a fatura pode ser trocada', () => {
    const { s, buy } = seed()
    const [next, p] = savePurchase(s, buy({ purchaseDate: '2026-08-15', firstInstallment: 5, invoice: '2026-09' }), NOW)
    const parcels = purchaseInstallments(next, p.id)
    assert.deepEqual(parcels.map((t) => t.installment), [5, 6, 7, 8, 9, 10])
    assert.equal(parcels[0].date, '2027-01-10')
    const progress = purchaseProgress(next, p, TODAY)
    assert.equal(progress.paid, 4)
    assert.equal(progress.left, 6)
    assert.equal(progress.next?.installment, 5)
    assert.equal(progress.remaining, 60000)
    assert.equal(progress.lastInvoice, '2027-06')
  })

  test('recusa o que o servidor recusaria', () => {
    const { s, buy, cat } = seed()
    assert.equal(code(() => savePurchase(s, buy({ counterparty: '  ' }))), 'invalid:counterparty')
    assert.equal(code(() => savePurchase(s, buy({ amount: 0 }))), 'invalid:amount')
    assert.equal(code(() => savePurchase(s, buy({ amount: 9, installments: 10 }))), 'invalid:amount')
    assert.equal(code(() => savePurchase(s, buy({ installments: 49 }))), 'invalid:installments')
    assert.equal(code(() => savePurchase(s, buy({ installments: 2.5 }))), 'invalid:installments')
    assert.equal(code(() => savePurchase(s, buy({ firstInstallment: 11 }))), 'invalid:firstInstallment')
    assert.equal(code(() => savePurchase(s, buy({ categoryId: cat('salary') }))), 'invalid:categoryId')
    assert.equal(code(() => savePurchase(s, buy({ cardId: 'nada' }))), 'invalid:cardId')
    assert.equal(code(() => savePurchase(s, buy({ purchaseDate: '2026-02-30' }))), 'invalid:purchaseDate')
    assert.equal(code(() => savePurchase(s, buy({ invoice: '2199-06', installments: 12 }))), 'invalid:invoice')
    const full: DataState = { ...s, purchases: Array.from({ length: LIMITS.purchases }, () => savePurchase(s, buy())[1]) }
    assert.equal(code(() => savePurchase(full, buy())), 'limit')
  })

  test('teto de lançamentos: as parcelas contam; a compra que passaria do teto é recusada antes de gravar', () => {
    // Antes, a folha dizia "Compra lançada" e o servidor recusava as parcelas em seguida (a compra sumia).
    const { s, buy } = seed()
    const filler = savePurchase(s, buy({ installments: 1, amount: 100 }), NOW)[0].transactions.at(-1)!
    const fill = (count: number): DataState => ({ ...s, transactions: Array.from({ length: count }, (_, i) => ({ ...filler, id: `t${i}`, purchaseId: undefined, installment: undefined })) })
    const near = fill(LIMITS.transactions - 5)
    // 12 parcelas não cabem; 5 cabem exatamente.
    assert.equal(code(() => savePurchase(near, buy({ installments: 12 }), NOW)), 'limit:transactions')
    const [full, p] = savePurchase(near, buy({ installments: 5 }), NOW)
    assert.equal(full.transactions.length, LIMITS.transactions)
    // No teto: editar sem aumentar passa; uma parcela a mais, não.
    assert.equal(savePurchase(full, { ...buy({ installments: 5, note: 'Outro' }), id: p.id }, LATER)[0].transactions.length, LIMITS.transactions)
    assert.equal(savePurchase(full, { ...buy({ installments: 3 }), id: p.id }, LATER)[0].transactions.length, LIMITS.transactions - 2)
    assert.equal(code(() => savePurchase(full, { ...buy({ installments: 6 }), id: p.id }, LATER)), 'limit:transactions')
    // "Desfazer" de uma exclusão que passaria do teto também é recusado.
    const [without, snap] = deletePurchase(full, p.id)
    assert.equal(code(() => restorePurchase(fill(LIMITS.transactions - 2), snap)), 'limit:transactions')
    assert.equal(restorePurchase(without, snap).transactions.length, LIMITS.transactions)
  })

  test('antecipar: as parcelas que faltam vão para a fatura aberta; "Desfazer" volta como era', () => {
    const { s, card, buy } = seed()
    const [a, p] = savePurchase(s, buy({ purchaseDate: '2026-10-20', invoice: '2026-11' }), NOW)
    assert.ok(canAnticipate(p, card, TODAY))
    const [b, snap] = anticipatePurchase(a, p.id, TODAY, undefined, LATER)
    const dates = purchaseInstallments(b, p.id).map((t) => t.date)
    assert.deepEqual(dates.slice(0, 3), ['2026-11-10', '2026-12-10', '2027-01-10'])
    assert.ok(dates.slice(2).every((d) => d === '2027-01-10'))
    assert.equal(b.purchases[0].anticipated, '2027-01')
    assert.ok(!canAnticipate(b.purchases[0], card, TODAY))
    assert.equal(code(() => anticipatePurchase(b, p.id, TODAY)), 'invalid:anticipated')
    const back = restorePurchase(b, snap)
    assert.deepEqual(back.purchases, a.purchases)
    assert.deepEqual(purchaseInstallments(back, p.id), purchaseInstallments(a, p.id))
  })

  test('antecipar só aparece quando dá: a compra que começa numa fatura depois da aberta não é oferecida', () => {
    const { s, card, buy } = seed()
    // Hoje (07/12/2026) a fatura aberta é a de janeiro; a compra em 10x começa em março
    const [a, p] = savePurchase(s, buy({ invoice: '2027-03' }), NOW)
    assert.equal(code(() => anticipatePurchase(a, p.id, TODAY)), 'invalid:anticipated')
    // Antes, o menu oferecia "Antecipar parcelas" e a ação dizia que não havia o que antecipar
    assert.equal(canAnticipate(p, card, TODAY), false)
    // O menu e a ação concordam em todos estes casos
    for (const invoice of ['2027-01', '2027-02', '2027-03'])
      for (const installments of [1, 2, 3, 10])
        for (const today of [TODAY, '2027-01-03', '2027-01-04', '2027-02-10', '2027-03-04', '2027-12-31']) {
          const [b, q] = savePurchase(s, buy({ invoice, installments, amount: 30000 }), NOW)
          let works = true
          try {
            anticipatePurchase(b, q.id, today)
          } catch {
            works = false
          }
          assert.equal(canAnticipate(q, card, today), works, `${invoice} ${installments}x em ${today}`)
        }
  })

  test('excluir a compra tira as parcelas; "Desfazer" volta; "Desfazer" de uma compra nova a tira', () => {
    const { s, buy } = seed()
    const [a, p] = savePurchase(s, buy(), NOW)
    const [b, snap] = deletePurchase(a, p.id)
    assert.equal(b.purchases.length, 0)
    assert.equal(b.transactions.length, s.transactions.length)
    assert.deepEqual(restorePurchase(b, snap).transactions, a.transactions)
    const undoNew = restorePurchase(a, { purchaseId: p.id, transactions: [] })
    assert.deepEqual(undoNew.purchases, [])
    assert.equal(undoNew.transactions.length, s.transactions.length)
  })
})

describe('cartão', () => {
  test('nome sem repetir, dias de 1 a 31, banco e limite válidos', () => {
    const { s, bank } = seed()
    const input = { name: 'Inter', bankId: bank('Inter'), closingDay: 25, dueDay: 5, color: '#FF7A00' }
    assert.equal(code(() => saveCard(s, { ...input, name: 'ROXINHO' }, TODAY)), 'duplicate:name')
    assert.equal(code(() => saveCard(s, { ...input, closingDay: 0 }, TODAY)), 'invalid:closingDay')
    assert.equal(code(() => saveCard(s, { ...input, dueDay: 32 }, TODAY)), 'invalid:dueDay')
    assert.equal(code(() => saveCard(s, { ...input, bankId: 'nada' }, TODAY)), 'invalid:bankId')
    assert.equal(code(() => saveCard(s, { ...input, creditLimit: -1 }, TODAY)), 'invalid:creditLimit')
    assert.equal(code(() => saveCard(s, { ...input, name: ' ' }, TODAY)), 'invalid:name')
    const [, card] = saveCard(s, input, TODAY)
    assert.equal(card.creditLimit, undefined)
  })

  test('trocar o vencimento ou o banco muda só as parcelas que ainda não venceram', () => {
    const { s, card, bank, buy } = seed()
    const [a, p] = savePurchase(s, buy({ purchaseDate: '2026-10-20', invoice: '2026-11', installments: 4, amount: 40000 }), NOW)
    const [b] = saveCard(a, { ...card, dueDay: 31, bankId: bank('Inter') }, TODAY, LATER)
    const parcels = purchaseInstallments(b, p.id)
    assert.deepEqual(parcels.map((t) => t.date), ['2026-11-10', '2026-12-31', '2027-01-31', '2027-02-28'])
    assert.deepEqual(parcels.map((t) => t.bankId === bank('Inter')), [false, true, true, true])
  })

  test('excluir o cartão: as parcelas continuam como despesas no crédito, com a pista na observação', () => {
    const { s, card, buy } = seed()
    const [a, p] = savePurchase(s, buy({ installments: 3, amount: 30000 }), NOW)
    const [b, deletion] = deleteCard(a, card.id, LATER)
    assert.equal(b.cards.length, 0)
    assert.equal(b.purchases.length, 0)
    const loose = b.transactions.filter((t) => t.counterparty === 'Magazine Luiza')
    assert.equal(loose.length, 3)
    assert.ok(loose.every((t) => !t.purchaseId && t.paymentMethod === 'credit'))
    assert.deepEqual(loose.map((t) => t.note), ['Celular · 1/3', 'Celular · 2/3', 'Celular · 3/3'])
    // Desfazer sem nada mexido: o cartão, a compra e as três parcelas voltam como eram
    const back = restoreCard(b, deletion)
    assert.equal(back.cards.length, 1)
    assert.deepEqual(back.purchases, [p])
    assert.deepEqual(back.transactions, a.transactions)
    assert.equal(code(() => restoreCard(back, deletion)), 'invalid:id')
  })

  test('"Desfazer" da exclusão do cartão: a compra com uma parcela mexida depois fica de fora, sem parcela faltando', () => {
    const { s, card, buy } = seed()
    const [a, kept] = savePurchase(s, buy({ installments: 3, amount: 30000 }), NOW)
    const [a2, touched] = savePurchase(a, buy({ counterparty: 'Decathlon', installments: 3, amount: 60000, note: 'Bicicleta' }), NOW)
    const [b, deletion] = deleteCard(a2, card.id, LATER)
    const loose = (state: DataState) => state.transactions.filter((t) => t.counterparty === 'Decathlon')
    // A parcela 3/3 da Decathlon, agora uma despesa comum, foi editada em Lançamentos
    const third = loose(b).find((t) => t.note === 'Bicicleta · 3/3')!
    const edited = { ...b, transactions: b.transactions.map((t) => (t.id === third.id ? { ...t, amount: 1, updatedAt: '2026-12-09T00:00:00.000Z' } : t)) }
    assert.deepEqual([...purchasesLeftOut(edited, deletion)], [touched.id])
    const back = restoreCard(edited, deletion)
    assert.equal(back.cards.length, 1)
    // Antes, a compra voltava com 2 das 3 parcelas: Cartões contava a 3ª como paga e editar a compra a
    // recriava, com a despesa editada ainda solta (em dobro no saldo).
    assert.deepEqual(back.purchases, [kept])
    assert.equal(purchaseInstallments(back, kept.id).length, 3)
    assert.ok(back.transactions.every((t) => !t.purchaseId || back.purchases.some((p) => p.id === t.purchaseId)))
    assert.deepEqual(
      loose(back).map((t) => [t.purchaseId, t.amount, t.note]),
      [
        [undefined, 20000, 'Bicicleta · 1/3'],
        [undefined, 20000, 'Bicicleta · 2/3'],
        [undefined, 1, 'Bicicleta · 3/3'],
      ],
    )
    // Uma parcela excluída depois também deixa a compra de fora
    const removed = { ...b, transactions: b.transactions.filter((t) => t.id !== third.id) }
    const back2 = restoreCard(removed, deletion)
    assert.deepEqual(back2.purchases, [kept])
    assert.equal(loose(back2).length, 2)
    assert.ok(loose(back2).every((t) => !t.purchaseId))
  })

  test('excluir o cartão com observação comprida: a pista "· 2/10" fica inteira no fim da observação', () => {
    const { s, card, buy } = seed()
    for (const size of [LIMITS.note, LIMITS.note - 6, 10]) {
      const note = 'é'.repeat(size)
      const [a] = savePurchase(s, buy({ note }), NOW)
      const [b] = deleteCard(a, card.id, LATER)
      const notes = b.transactions.filter((t) => t.counterparty === 'Magazine Luiza').map((t) => t.note!)
      assert.equal(notes.length, 10)
      notes.forEach((text, i) => {
        // Antes, o corte no teto de 500 caracteres levava a pista junto ("· 2/1", ou nada)
        assert.ok(text.endsWith(` · ${i + 1}/10`), `${size}: ${text.slice(-12)}`)
        assert.ok(Array.from(text).length <= LIMITS.note)
      })
      assert.deepEqual(parseData(JSON.parse(JSON.stringify(b))).transactions.length, b.transactions.length)
    }
    // O corte não parte um emoji composto nem uma letra com acento combinante (escritos com escape)
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    const accent = 'e\u0301'
    for (const [note, kept] of [
      ['b'.repeat(488) + family + 'b'.repeat(7), 'b'.repeat(488)],
      ['b'.repeat(491) + accent + 'b'.repeat(7), 'b'.repeat(491)],
    ]) {
      const [a] = savePurchase(s, buy({ note }), NOW)
      const [b] = deleteCard(a, card.id, LATER)
      const loose = b.transactions.find((t) => t.counterparty === 'Magazine Luiza' && t.note!.endsWith(' · 10/10'))!
      assert.equal(loose.note, `${kept} · 10/10`)
    }
  })

  test('"Desfazer" da exclusão do cartão respeita os tetos de cartões e de compras', () => {
    const { s, card, bank, buy } = seed()
    const [a] = savePurchase(s, buy({ installments: 2, amount: 20000 }), NOW)
    const [b, deletion] = deleteCard(a, card.id, LATER)
    const stamp = '2026-01-01T00:00:00.000Z'
    const fullCards = { ...b, cards: Array.from({ length: LIMITS.cards }, (_, i) => ({ ...card, id: `k${i}`, name: `Cartão ${i}`, bankId: bank('Nubank'), createdAt: stamp, updatedAt: stamp })) }
    assert.equal(code(() => restoreCard(fullCards, deletion)), 'limit:cards')
    const other = fullCards.cards[0]
    const purchase: CardPurchase = { ...deletion.purchases[0], cardId: other.id }
    const fullPurchases = { ...b, cards: [other], purchases: Array.from({ length: LIMITS.purchases }, (_, i) => ({ ...purchase, id: `p${i}` })) }
    assert.equal(code(() => restoreCard(fullPurchases, deletion)), 'limit:purchases')
    assert.equal(restoreCard({ ...fullPurchases, purchases: fullPurchases.purchases.slice(1) }, deletion).purchases.length, LIMITS.purchases)
  })
})

describe('dias do cartão e fatura que fechou antes da compra', () => {
  // Compra de ontem (07/12/2026) vista hoje (08/12/2026), como a do Pedágio no Nubank.
  const D7 = '2026-12-07'
  const D8 = '2026-12-08'

  function nubank(closingDay: number, dueDay: number) {
    let s = createSeedData('2026-01-01T00:00:00.000Z')
    const bankId = s.banks.find((b) => b.name === 'Nubank')!.id
    const categoryId = s.categories.find((c) => c.nameKey === 'transport')!.id
    let card: Card
    ;[s, card] = saveCard(s, { name: 'Nubank', bankId, closingDay, dueDay, color: '#8A05BE' }, D8, NOW)
    const buy = (extra: Partial<PurchaseInput> = {}): PurchaseInput => ({
      cardId: card.id,
      counterparty: 'Pedágio',
      categoryId,
      amount: 540,
      installments: 1,
      purchaseDate: D7,
      ...extra,
    })
    return { s, card, buy }
  }
  const dates = (s: DataState, id: string) => purchaseInstallments(s, id).map((t) => t.date)

  test('trocar os dias leva a compra para a fatura que a data dela indica pelos dias novos', () => {
    const { s, card, buy } = nubank(8, 15) // cadastrado com os dias errados
    const [a, p] = savePurchase(s, buy(), NOW)
    assert.equal(p.invoice, '2026-12')
    assert.deepEqual(dates(a, p.id), ['2026-12-15'])
    // Os dias certos do Nubank (fecha 1, vence 8): a compra de 07/12 é da fatura de janeiro, não da
    // que vence hoje (fechou em 01/12, antes da compra).
    const [b, , edit] = saveCard(a, { ...card, closingDay: 1, dueDay: 8 }, D8, LATER)
    assert.equal(b.purchases[0].invoice, '2027-01')
    assert.deepEqual(dates(b, p.id), ['2027-01-08'])
    assert.equal(edit?.moved, 1)
    // Só o fechamento também conta
    const [c, , onlyClosing] = saveCard(a, { ...card, closingDay: 1 }, D8, LATER)
    assert.equal(c.purchases[0].invoice, '2027-01')
    assert.deepEqual(dates(c, p.id), ['2027-01-15'])
    assert.equal(onlyClosing?.moved, 1)
    // Compra, parcelas e cartão vão num lote só
    assert.deepEqual(Object.keys(toPayload(diff(a, b), 3).upserts).sort(), ['cards', 'purchases', 'transactions'])
  })

  test('fatura trocada à mão: a diferença continua enquanto for válida pelos dias novos', () => {
    // O banco lançou na fatura seguinte: continua uma depois da certa
    let { s, card, buy } = nubank(3, 10)
    let [a, p] = savePurchase(s, buy({ purchaseDate: '2026-12-01', invoice: '2027-01' }), NOW) // a certa seria dezembro
    let [b] = saveCard(a, { ...card, closingDay: 25, dueDay: 5 }, D8, LATER) // a certa passa a ser janeiro
    assert.equal(b.purchases[0].invoice, '2027-02')
    assert.deepEqual(dates(b, p.id), ['2027-02-05'])
    // Compra no dia do fechamento, na fatura que fecha nesse dia: com outro fechamento, deixa de
    // valer e a compra vai para a certa
    ;({ s, card, buy } = nubank(7, 15))
    ;[a, p] = savePurchase(s, buy({ invoice: '2026-12' }), NOW)
    assert.deepEqual(dates(a, p.id), ['2026-12-15'])
    ;[b] = saveCard(a, { ...card, closingDay: 6 }, D8, LATER)
    assert.equal(b.purchases[0].invoice, '2027-01')
    assert.deepEqual(dates(b, p.id), ['2027-01-15'])
  })

  test('uma parcela a vencer nunca vai para antes de hoje; as já vencidas e as quitadas ficam como estão', () => {
    const { s, card, buy } = nubank(3, 10)
    let [a, p] = savePurchase(s, buy({ counterparty: 'Loja', purchaseDate: '2026-10-20', installments: 4, amount: 40000 }), NOW)
    let paidOff: CardPurchase
    ;[a, paidOff] = savePurchase(a, buy({ counterparty: 'Antiga', purchaseDate: '2026-08-20' }), NOW)
    assert.deepEqual(dates(a, p.id), ['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10'])
    // Vencimento do dia 10 para o 5: a parcela 2 iria para 05/12, antes de hoje, e contaria como
    // paga. Ela vai para a primeira fatura que não venceu, e as outras vêm atrás.
    const [b, , edit] = saveCard(a, { ...card, dueDay: 5 }, D8, LATER)
    assert.deepEqual(dates(b, p.id), ['2026-11-10', '2027-01-05', '2027-02-05', '2027-03-05'])
    assert.equal(b.purchases.find((x) => x.id === p.id)!.invoice, '2026-12')
    assert.equal(purchaseProgress(b, b.purchases.find((x) => x.id === p.id)!, D8).left, 3)
    assert.deepEqual(dates(b, paidOff.id), dates(a, paidOff.id))
    assert.deepEqual(b.purchases.find((x) => x.id === paidOff.id), paidOff)
    assert.equal(edit?.moved, 1)
    // Só o banco: nenhuma compra muda de fatura
    const inter = b.banks.find((x) => x.name === 'Inter')!.id
    const [c, , bankOnly] = saveCard(b, { ...card, dueDay: 5, bankId: inter }, D8, '2026-12-08T10:00:00.000Z')
    assert.deepEqual(dates(c, p.id), dates(b, p.id))
    assert.equal(bankOnly?.moved, 0)
    assert.deepEqual(purchaseInstallments(c, p.id).map((t) => t.bankId === inter), [false, true, true, true])
  })

  test('"Desfazer" da edição volta o cartão, as compras e as parcelas; o que mudou depois fica', () => {
    const { s, card, buy } = nubank(8, 15)
    let [a, p] = savePurchase(s, buy(), NOW)
    let other: CardPurchase
    ;[a, other] = savePurchase(a, buy({ counterparty: 'Posto', installments: 3, amount: 30000 }), NOW)
    const [b, , edit] = saveCard(a, { ...card, closingDay: 1, dueDay: 8 }, D8, LATER)
    assert.equal(edit?.moved, 2)
    const back = restoreCardEdit(b, edit!)
    assert.deepEqual(back.cards, a.cards)
    assert.deepEqual(back.purchases, a.purchases)
    assert.deepEqual(back.transactions, a.transactions)
    // A compra editada depois fica como a pessoa deixou
    const [c] = savePurchase(b, { ...buy(), id: p.id, amount: 600 }, '2026-12-08T09:30:00.000Z')
    const partial = restoreCardEdit(c, edit!)
    assert.equal(partial.purchases.find((x) => x.id === p.id)!.amount, 600)
    assert.deepEqual(partial.purchases.find((x) => x.id === other.id), other)
    // O cartão mudou de novo: não dá para desfazer
    const [d] = saveCard(b, { ...card, name: 'Roxinho', closingDay: 1, dueDay: 8 }, D8, '2026-12-08T10:00:00.000Z')
    assert.equal(code(() => restoreCardEdit(d, edit!)), 'invalid:id')
  })

  test('depois de trocar os dias, salvar a compra sem mexer no calendário dela não move parcela já vencida', () => {
    const { s, card, buy } = nubank(8, 15)
    const [a, p] = savePurchase(s, buy({ counterparty: 'Geladeira', purchaseDate: '2026-10-07', installments: 10, amount: 1000000 }), NOW)
    assert.deepEqual(dates(a, p.id).slice(0, 3), ['2026-10-15', '2026-11-15', '2026-12-15'])
    const [b] = saveCard(a, { ...card, closingDay: 1, dueDay: 8 }, D8, LATER)
    const moved = dates(b, p.id)
    assert.deepEqual(moved.slice(0, 3), ['2026-10-15', '2026-11-15', '2027-01-08'])
    const after = b.purchases.find((x) => x.id === p.id)!
    // Trocar só a observação (ou nada): as pagas ficam onde foram pagas, as outras na fatura delas
    const [c] = savePurchase(b, { ...buy({ counterparty: 'Geladeira', purchaseDate: '2026-10-07', installments: 10, amount: 1000000, invoice: after.invoice }), id: p.id, note: 'Inox' }, '2026-12-08T10:00:00.000Z')
    assert.deepEqual(dates(c, p.id), moved)
    assert.equal(purchaseProgress(c, c.purchases.find((x) => x.id === p.id)!, D8).left, 8)
    assert.ok(purchaseInstallments(c, p.id).every((t) => t.note === 'Inox'))
    // Mudar o calendário da compra (outra data) refaz todas, como antes
    const [d] = savePurchase(b, { ...buy({ counterparty: 'Geladeira', purchaseDate: '2026-10-06', installments: 10, amount: 1000000 }), id: p.id }, '2026-12-08T10:00:00.000Z')
    assert.deepEqual(dates(d, p.id).slice(0, 2), ['2026-11-08', '2026-12-08'])
  })

  test('depois de trocar o vencimento, a parcela paga não volta a ser cobrada nem prende o limite', () => {
    // Fecha 28, vence 5; uma compra de 20/11 venceu em 05/12 (paga), outra vence em 05/01
    let { s, card, buy } = nubank(28, 5)
    ;[s, card] = saveCard(s, { ...card, creditLimit: 100000 }, D8, NOW)
    let paid: CardPurchase
    ;[s, paid] = savePurchase(s, buy({ counterparty: 'Mercado', purchaseDate: '2026-11-20', amount: 30000 }), NOW)
    ;[s] = savePurchase(s, buy({ counterparty: 'Posto', purchaseDate: '2026-12-01', amount: 20000 }), NOW)
    assert.equal(cardSummary(s, card, D8).used, 20000)
    // Vencimento para o dia 10: dezembro "vence" em 10/12, mas a parcela de 05/12 já foi paga
    const [a, ten] = saveCard(s, { ...card, dueDay: 10 }, D8, LATER)
    assert.deepEqual(dates(a, paid.id), ['2026-12-05'])
    assert.equal(cardSummary(a, ten, D8).used, 20000)
    assert.deepEqual(
      cardInvoices(a, ten, D8).map((i) => [i.month, i.status, i.total]),
      [
        ['2026-12', 'paid', 30000],
        ['2027-01', 'open', 20000],
      ],
    )
    assert.equal(cardSummary(a, ten, D8).next.month, '2027-01')
    // Para o dia 30: dezembro tem a paga (05/12) e uma que vence em 30/12, cada uma na sua fatura
    let sofa: CardPurchase
    ;[s, sofa] = savePurchase(s, buy({ counterparty: 'Sofá', purchaseDate: '2026-10-20', installments: 3, amount: 90000 }), NOW)
    const [b, thirty] = saveCard(s, { ...card, dueDay: 30 }, D8, LATER)
    assert.deepEqual(dates(b, sofa.id), ['2026-11-05', '2026-12-05', '2026-12-30'])
    const december = cardInvoices(b, thirty, D8).filter((i) => i.month === '2026-12')
    assert.deepEqual(
      december.map((i) => [i.status, i.due, i.total, Boolean(i.extra)]),
      [
        ['paid', '2026-12-05', 60000, true],
        ['open', '2026-12-30', 50000, false],
      ],
    )
    assert.equal(cardSummary(b, thirty, D8).used, 50000)
  })

  test('compra quitada numa fatura que fechou antes dela não é oferecida para trocar de fatura', () => {
    const { s, card, buy } = nubank(28, 5)
    const [a, p] = savePurchase(s, buy({ counterparty: 'Farmácia', purchaseDate: '2026-11-25', amount: 5000 }), NOW) // vence 05/12: paga
    const [b, changed] = saveCard(a, { ...card, closingDay: 22, dueDay: 10 }, D8, LATER)
    const after = b.purchases.find((x) => x.id === p.id)!
    assert.equal(closedBeforePurchase(changed, after.invoice, after.purchaseDate), true)
    assert.equal(invoiceToFix(b, after, changed, D8), false)
    // A gravada assim antes, ainda a vencer, continua oferecida
    const { s: s2, buy: buy2, card: card2 } = nubank(1, 8)
    const [c, q] = savePurchase(s2, buy2(), NOW)
    const legacy: DataState = {
      ...c,
      purchases: c.purchases.map((x) => ({ ...x, invoice: '2026-12' })),
      transactions: c.transactions.map((t) => (t.purchaseId === q.id ? { ...t, date: D8 } : t)),
    }
    assert.equal(invoiceToFix(legacy, legacy.purchases[0], card2, D8), true)
    assert.equal(invoiceToFix(legacy, legacy.purchases[0], card2, '2026-12-09'), false)
  })

  test('"Desfazer" com compras lançadas ou mexidas no meio: elas vão para os dias de volta', () => {
    // Cartão certo (fecha 1, vence 8); por engano, fecha 10 e vence 17
    let { s, card, buy } = nubank(1, 8)
    let before: CardPurchase
    ;[s, before] = savePurchase(s, buy({ counterparty: 'Posto', purchaseDate: '2026-12-02' }), NOW)
    const [a, , edit] = saveCard(s, { ...card, closingDay: 10, dueDay: 17 }, D8, LATER)
    // No meio: uma compra nova de hoje (dezembro, pelos dias errados) e a do Posto editada
    let fresh: CardPurchase
    let b: DataState
    ;[b, fresh] = savePurchase(a, buy({ counterparty: 'Padaria', purchaseDate: D8 }), '2026-12-08T09:10:00.000Z')
    assert.equal(fresh.invoice, '2026-12')
    const posto = b.purchases.find((x) => x.id === before.id)!
    ;[b] = savePurchase(b, { ...buy({ counterparty: 'Posto', purchaseDate: '2026-12-02', invoice: posto.invoice }), id: before.id, note: 'Gasolina' }, '2026-12-08T09:20:00.000Z')
    const back = restoreCardEdit(b, edit!, '2026-12-08T09:30:00.000Z')
    const restored = back.cards[0]
    assert.deepEqual([restored.closingDay, restored.dueDay], [1, 8])
    // A nova vai para a fatura certa pelos dias de volta, no vencimento do cartão
    const padaria = back.purchases.find((x) => x.id === fresh.id)!
    assert.equal(closedBeforePurchase(restored, padaria.invoice, padaria.purchaseDate), false)
    assert.deepEqual([padaria.invoice, ...dates(back, fresh.id)], ['2027-01', '2027-01-08'])
    // A editada fica com o que a pessoa mudou, na fatura e no dia de antes da troca
    const back2 = back.purchases.find((x) => x.id === before.id)!
    assert.equal(back2.note, 'Gasolina')
    assert.deepEqual([back2.invoice, ...dates(back, before.id)], [before.invoice, ...dates(s, before.id)])
  })

  test('a fatura que fechou antes da compra é recusada; a anterior só vale no dia do fechamento', () => {
    let { s, buy } = nubank(1, 8)
    // A de dezembro (vence 08/12) fechou em 01/12: não serve para a compra de 07/12
    assert.equal(code(() => savePurchase(s, buy({ invoice: '2026-12' }))), 'closed:invoice')
    assert.equal(code(() => savePurchase(s, buy({ invoice: '2026-12', installments: 3, amount: 1500 }))), 'closed:invoice')
    for (const invoice of ['2027-01', '2027-02', '2027-06']) assert.equal(savePurchase(s, buy({ invoice }))[1].invoice, invoice)
    // Compra no dia do fechamento (07/12): o banco pode pôr na fatura que fecha nesse dia
    ;({ s, buy } = nubank(7, 15))
    assert.equal(savePurchase(s, buy({ invoice: '2026-12' }))[1].invoice, '2026-12')
    assert.equal(code(() => savePurchase(s, buy({ invoice: '2026-11' }))), 'closed:invoice')
  })

  test('compra gravada antes numa fatura que fechou: abre e salva como está; trocar só para uma válida', () => {
    const { s, buy } = nubank(1, 8)
    const [a, p] = savePurchase(s, buy(), NOW)
    // Como ficou o cofre de quem escolheu dezembro antes desta regra
    const legacy: DataState = {
      ...a,
      purchases: a.purchases.map((x) => ({ ...x, invoice: '2026-12' })),
      transactions: a.transactions.map((t) => (t.purchaseId === p.id ? { ...t, date: D8 } : t)),
    }
    // O backup abre como está
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(legacy))).purchases, legacy.purchases)
    // Salvar sem trocar a fatura continua valendo, e nada muda de dia sozinho
    const [b, saved] = savePurchase(legacy, { ...buy({ invoice: '2026-12', amount: 600 }), id: p.id }, LATER)
    assert.equal(saved.invoice, '2026-12')
    assert.deepEqual(dates(b, p.id), [D8])
    // Outra fatura fechada, ou a mesma com outra data da compra, não
    assert.equal(code(() => savePurchase(legacy, { ...buy({ invoice: '2026-11' }), id: p.id })), 'closed:invoice')
    assert.equal(code(() => savePurchase(legacy, { ...buy({ invoice: '2026-12', purchaseDate: '2026-12-06' }), id: p.id })), 'closed:invoice')
    // A certa resolve
    const [c] = savePurchase(legacy, { ...buy({ invoice: '2027-01' }), id: p.id }, LATER)
    assert.deepEqual(dates(c, p.id), ['2027-01-08'])
  })
})

describe('faturas e limite', () => {
  test('faturas por mês, situação, total e limite usado pelas parcelas que não venceram', () => {
    const { s, card, buy } = seed()
    let state = s
    ;[state] = savePurchase(state, buy({ purchaseDate: '2026-10-20', invoice: '2026-11', installments: 3, amount: 90000 }), NOW) // 11, 12, 01
    ;[state] = savePurchase(state, buy({ counterparty: 'Amazon', installments: 1, amount: 15000, purchaseDate: '2026-12-05' }), NOW) // 01
    const invoices = cardInvoices(state, card, TODAY)
    assert.deepEqual(
      invoices.map((i) => [i.month, i.status, i.total]),
      [
        ['2026-11', 'paid', 30000],
        ['2026-12', 'closed', 30000],
        ['2027-01', 'open', 45000],
      ],
    )
    const summary = cardSummary(state, card, TODAY)
    assert.equal(summary.used, 75000)
    assert.equal(summary.available, 500000 - 75000)
    assert.equal(summary.next.month, '2026-12')
    assert.equal(summary.open.month, '2027-01')
    assert.equal(summary.active.length, 1) // à vista não entra em "parceladas"
    assert.equal(summary.installmentsLeft, 60000)
    // Depois que tudo vence: quitada, limite livre
    const later = cardSummary(state, card, '2027-01-11')
    assert.equal(later.used, 0)
    assert.equal(later.done.length, 1)
  })

  test('resumo de um cartão com muitas compras: uma passada pelos lançamentos, não uma por compra', () => {
    const { s, card, buy } = seed()
    let state = s
    for (let i = 0; i < 60; i++) {
      ;[state] = savePurchase(state, buy({ counterparty: `Loja ${i}`, installments: 2 + (i % 10), amount: 10000 + i, purchaseDate: '2026-10-20', invoice: '2026-11' }), NOW)
    }
    // Conta quantas vezes a lista de lançamentos é percorrida
    let passes = 0
    const watched = new Proxy(state.transactions, {
      get(target, key, receiver) {
        if (key === Symbol.iterator || key === 'filter' || key === 'map' || key === 'forEach' || key === 'reduce' || key === 'some' || key === 'every') passes++
        return Reflect.get(target, key, receiver) as unknown
      },
    })
    const summary = cardSummary({ ...state, transactions: watched }, card, TODAY)
    // Antes eram 61 passadas (uma por compra parcelada, mais as faturas): com 2 mil compras num cofre
    // de 100 mil lançamentos, Cartões levava segundos para abrir e para cada mudança.
    assert.ok(passes <= 3, `${passes} passadas pelos lançamentos`)
    // E o resultado é o mesmo de conferir compra por compra
    assert.deepEqual(summary, cardSummary(state, card, TODAY))
    const ids = state.purchases.map((p) => p.id)
    const grouped = installmentsByPurchase(state, ids)
    for (const p of state.purchases) {
      assert.deepEqual(grouped.get(p.id), purchaseInstallments(state, p.id))
      assert.deepEqual(purchaseProgress(state, p, TODAY, grouped.get(p.id)), purchaseProgress(state, p, TODAY))
    }
    assert.equal(summary.active.length, 60)
  })

  test('cartão sem compras: a fatura aberta aparece zerada', () => {
    const { s, card } = seed()
    const invoices = cardInvoices(s, card, TODAY)
    assert.deepEqual(invoices.map((i) => [i.month, i.total]), [['2027-01', 0]])
    assert.equal(cardSummary(s, card, TODAY).available, 500000)
  })
})

describe('junções, backup e gravação', () => {
  test('excluir o banco do cartão leva o cartão para o banco escolhido; "Desfazer" volta', () => {
    const { s, card, bank } = seed()
    const nubank = bank('Nubank')
    const [b, deletion] = deleteBankUndoable(s, nubank, bank('Inter'), LATER)
    assert.equal(b.cards[0].bankId, bank('Inter'))
    assert.equal(code(() => deleteBankUndoable(s, nubank)), 'in-use')
    const back = restoreBank(b, deletion, LATER)
    assert.deepEqual(back.cards, [card])
  })

  test('excluir a categoria de uma compra leva a compra e as parcelas juntas', () => {
    const { s, cat, buy } = seed()
    const [a, p] = savePurchase(s, buy(), NOW)
    const [b, deletion] = deleteCategoryUndoable(a, cat('shopping'), cat('other_expense'), LATER)
    assert.equal(b.purchases[0].categoryId, cat('other_expense'))
    assert.ok(purchaseInstallments(b, p.id).every((t) => t.categoryId === cat('other_expense')))
    const back = restoreCategory(b, deletion, LATER)
    assert.deepEqual(back.purchases, [p])
  })

  test('compra e parcelas vão num lote só; backup antigo e parcelas soltas', () => {
    const { s, buy } = seed()
    const [a] = savePurchase(s, buy({ installments: 3, amount: 30000 }), NOW)
    const payload = toPayload(diff(s, a), 3)
    assert.deepEqual(Object.keys(payload.upserts).sort(), ['purchases', 'transactions'])
    assert.equal(payload.upserts.transactions!.length, 3)
    // Volta igual pelo backup; antigo, sem cartões, volta vazio
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(a))).purchases, a.purchases)
    const old = JSON.parse(JSON.stringify(s)) as Partial<DataState>
    delete old.cards
    delete old.purchases
    assert.deepEqual(parseData(old).cards, [])
    // Parcela de compra que não existe, ou repetida, é recusada
    const loose = { ...a, purchases: [] }
    assert.throws(() => parseData(JSON.parse(JSON.stringify(loose))))
    const twice = { ...a, transactions: [...a.transactions, { ...a.transactions.at(-1)!, id: 'outro' }] }
    assert.throws(() => parseData(JSON.parse(JSON.stringify(twice))))
  })

  test('outra janela excluiu o cartão: a compra feita aqui o traz de volta', () => {
    const { s, card, buy } = seed()
    const [local] = savePurchase(s, buy({ installments: 2, amount: 20000 }), NOW)
    const pending = merge(emptyPending(), diff(s, local))
    const server: DataState = { ...s, cards: [] } // a outra janela excluiu o cartão
    const next = rebase(server, pending, local)
    assert.deepEqual(next.cards.map((c) => c.id), [card.id])
    assert.ok(pending.upserts.cards.has(card.id))
  })

  test('os dados de exemplo trazem um cartão com compras parceladas válidas', () => {
    const s = createSampleData(TODAY)
    assert.equal(s.cards.length, 1)
    const summary = cardSummary(s, s.cards[0], TODAY)
    assert.ok(summary.active.length >= 2)
    assert.ok(summary.done.length >= 1)
    assert.ok(summary.used > 0 && summary.available! > 0)
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(s))).purchases, s.purchases)
  })
})
