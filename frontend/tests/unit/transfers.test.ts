// Transferências e a Carteira: regras da transferência (valor, data, contas diferentes, teto),
// saldo de cada banco (hoje e previsto), a lista de Lançamentos (banco de onde sai e para onde vai,
// fora dos totais), saque/depósito/entre contas, junção de bancos com "Desfazer", a Carteira pronta
// e a de cofres antigos, conferir o dinheiro, backup, outra janela, exportação e dados de exemplo.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseData } from '../../src/data/backup'
import { accountantSheets } from '../../src/data/exporters'
import { createSeedData, DataError, deleteBankUndoable, LIMITS, restoreBank, saveTransaction } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import { balanceOverview, bankBalances, bankUsageCounts, homeEntries } from '../../src/data/selectors'
import { diff, emptyPending, merge, rebase } from '../../src/data/sync'
import {
  addWallet,
  cashBank,
  deleteTransfer,
  leftoverCategory,
  recordWalletCheck,
  restoreTransfer,
  saveTransfer,
  transferType,
  type TransferInput,
} from '../../src/data/transfers'
import type { DataState } from '../../src/data/types'
import { createI18n, exportContext } from '../../src/i18n'
import { groupByDay, matchesScope, monthEntries, totalsOf } from '../../src/screens/transactions/list'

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
  const s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const saque = (extra: Partial<TransferInput> = {}): TransferInput => ({ fromBankId: bank('Nubank'), toBankId: bank('Carteira'), amount: 20000, date: '2026-12-05', note: 'Caixa eletrônico', ...extra })
  return { s, bank, cat, saque }
}

describe('a transferência', () => {
  test('grava, edita (mesmo id) e recusa o que não faz sentido', () => {
    const { s, bank, saque } = seed()
    const [state, tr] = saveTransfer(s, saque(), NOW)
    assert.deepEqual({ ...tr, id: 'x' }, { id: 'x', fromBankId: bank('Nubank'), toBankId: bank('Carteira'), amount: 20000, date: '2026-12-05', note: 'Caixa eletrônico', createdAt: NOW, updatedAt: NOW })
    const [edited, again] = saveTransfer(state, { ...saque({ amount: 25000, note: '  ' }), id: tr.id }, LATER)
    assert.equal(again.id, tr.id)
    assert.equal(edited.transfers.length, 1)
    assert.equal(again.amount, 25000)
    assert.equal('note' in again, false, 'observação apagada sai do registro')
    assert.equal(again.createdAt, NOW)

    assert.equal(code(() => saveTransfer(s, saque({ amount: 0 }))), 'invalid:amount')
    assert.equal(code(() => saveTransfer(s, saque({ amount: LIMITS.maxAmount + 1 }))), 'invalid:amount')
    assert.equal(code(() => saveTransfer(s, saque({ date: '2300-01-01' }))), 'invalid:date')
    assert.equal(code(() => saveTransfer(s, saque({ fromBankId: 'nada' }))), 'invalid:fromBankId')
    assert.equal(code(() => saveTransfer(s, saque({ toBankId: bank('Nubank') }))), 'invalid:toBankId')
    assert.equal(code(() => saveTransfer(s, { ...saque(), id: 'nada' })), 'not-found')
    const full: DataState = { ...s, transfers: Array.from({ length: LIMITS.transfers }, (_, i) => ({ ...tr, id: `r${i}` })) }
    assert.equal(code(() => saveTransfer(full, saque())), 'limit')
  })

  test('excluir e "Desfazer": volta a mesma (se os bancos existem)', () => {
    const { s, saque, bank } = seed()
    const [state, tr] = saveTransfer(s, saque(), NOW)
    const gone = deleteTransfer(state, tr.id)
    assert.equal(gone.transfers.length, 0)
    assert.deepEqual(restoreTransfer(gone, tr).transfers, [tr])
    assert.equal(code(() => restoreTransfer(state, tr)), 'invalid:id')
    assert.equal(code(() => restoreTransfer({ ...gone, banks: gone.banks.filter((b) => b.id !== bank('Carteira')) }, tr)), 'invalid:toBankId')
  })

  test('saque, depósito ou entre contas, pelo tipo das contas', () => {
    const { s, bank } = seed()
    const banks = new Map(s.banks.map((b) => [b.id, b]))
    assert.equal(transferType({ fromBankId: bank('Nubank'), toBankId: bank('Carteira') }, banks), 'withdrawal')
    assert.equal(transferType({ fromBankId: bank('Carteira'), toBankId: bank('Itaú') }, banks), 'deposit')
    assert.equal(transferType({ fromBankId: bank('Nubank'), toBankId: bank('Itaú') }, banks), 'transfer')
  })
})

describe('saldo de cada banco', () => {
  test('sai de um e entra no outro; o total não muda; a futura fica fora de hoje e do previsto', () => {
    const { s, bank, saque } = seed()
    let [state] = saveTransfer(s, saque(), NOW)
    ;[state] = saveTransfer(state, saque({ amount: 5000, date: '2026-12-20' }), NOW)
    const today = balanceOverview(state, TODAY)
    assert.equal(today.byBank.get(bank('Nubank')), -20000)
    assert.equal(today.byBank.get(bank('Carteira')), 20000)
    assert.equal(today.total, 0)
    assert.equal(today.projected, 0)
    assert.equal(today.futureCount, 0, 'transferência futura não é lançamento futuro')
    const all = bankBalances(state)
    assert.equal(all.get(bank('Carteira')), 25000)
    assert.equal(bankBalances(state, '2026-12-04').get(bank('Carteira')), 0)
    assert.equal(bankUsageCounts(state).get(bank('Carteira')), 2)
  })
})

describe('Lançamentos', () => {
  test('aparece no banco de onde sai e no de destino; fora da categoria, dos totais e do saldo do dia', () => {
    const { s, bank, cat, saque } = seed()
    let [state] = saveTransfer(s, saque(), NOW)
    ;[state] = saveTransaction(state, { kind: 'expense', amount: 1500, date: '2026-12-05', bankId: bank('Carteira'), categoryId: cat('restaurants'), counterparty: 'Padaria', paymentMethod: 'cash' }, NOW)
    const entries = monthEntries(state, '2026-12')
    assert.deepEqual(entries.map((e) => e.entryKind).sort(), ['expense', 'transfer'])
    const tr = entries.find((e) => e.entryKind === 'transfer')!
    assert.ok(matchesScope(tr, bank('Nubank')))
    assert.ok(matchesScope(tr, bank('Carteira')))
    assert.ok(!matchesScope(tr, bank('Itaú')))
    assert.ok(!matchesScope(tr, undefined, cat('restaurants')))
    assert.deepEqual(totalsOf(entries), { income: 0, expense: 1500, invested: 0 })
    assert.equal(groupByDay(entries)[0].net, -1500)
    assert.ok(homeEntries(state, TODAY).recent.some((e) => e.entryKind === 'transfer'))
  })
})

describe('junção de bancos', () => {
  test('as transferências vão para o destino; as que seriam do destino para ele mesmo saem; "Desfazer" volta tudo', () => {
    const { s, bank, saque } = seed()
    let [state, entre] = saveTransfer(s, saque({ toBankId: bank('Itaú') }), NOW)
    let saqueNu
    ;[state, saqueNu] = saveTransfer(state, saque(), NOW)
    let outro
    ;[state, outro] = saveTransfer(state, saque({ fromBankId: bank('Itaú'), toBankId: bank('Carteira') }), NOW)
    // Nubank vai para o Itaú: o Nubank → Itaú sairia do Itaú para o Itaú e sai; o saque passa a ser do Itaú
    const [joined, deletion] = deleteBankUndoable(state, bank('Nubank'), bank('Itaú'), LATER)
    assert.deepEqual(joined.transfers.map((r) => r.id).sort(), [saqueNu.id, outro.id].sort())
    assert.equal(joined.transfers.find((r) => r.id === saqueNu.id)!.fromBankId, bank('Itaú'))
    // Saldo total igual, Carteira igual
    assert.equal(balanceOverview(joined, TODAY).total, balanceOverview(state, TODAY).total)
    assert.equal(balanceOverview(joined, TODAY).byBank.get(bank('Carteira')), balanceOverview(state, TODAY).byBank.get(bank('Carteira')))

    const back = restoreBank(joined, deletion, '2026-12-09T10:00:00.000Z')
    assert.deepEqual(new Map(back.transfers.map((r) => [r.id, r])), new Map(state.transfers.map((r) => [r.id, r])))
    assert.ok(back.transfers.some((r) => r.id === entre.id))

    // Movida e excluída depois: o "Desfazer" não a traz de volta
    const afterDelete = deleteTransfer(joined, saqueNu.id)
    const back2 = restoreBank(afterDelete, deletion, '2026-12-09T10:00:00.000Z')
    assert.ok(!back2.transfers.some((r) => r.id === saqueNu.id))
    assert.ok(back2.transfers.some((r) => r.id === entre.id))
  })
})

describe('a Carteira', () => {
  test('vem pronta (no idioma do cofre); cofre antigo ganha uma, sem repetir nome', () => {
    const { s } = seed()
    assert.equal(cashBank(s)?.name, 'Carteira')
    const old: DataState = { ...s, banks: s.banks.filter((b) => b.kind !== 'cash') }
    assert.equal(cashBank(old), undefined)
    const [withWallet, wallet] = addWallet(old, 'en', NOW)
    assert.deepEqual([wallet.name, wallet.kind, wallet.code, wallet.initialBalance, wallet.isPrimary], ['Wallet', 'cash', undefined, 0, false])
    assert.equal(cashBank(withWallet)?.id, wallet.id)
    // Já existe um banco "Carteira" de outro tipo
    const taken: DataState = { ...old, banks: [...old.banks, { ...s.banks.at(-1)!, kind: 'other' }] }
    assert.equal(addWallet(taken, 'pt', NOW)[1].name, 'Carteira 2')
  })

  test('conferir o dinheiro: faltou vira gasto em dinheiro; sobrou vira receita; igual não muda nada', () => {
    const { s, bank, saque } = seed()
    const [state] = saveTransfer(s, saque(), NOW) // R$ 200,00 na carteira
    const wallet = bank('Carteira')
    const balance = balanceOverview(state, TODAY).byBank.get(wallet)!
    const input = { bankId: wallet, balance, date: TODAY, note: 'Conferência do dinheiro' }
    const [missing, gasto] = recordWalletCheck(state, { ...input, counted: 14300, categoryId: leftoverCategory(state, 'expense')!, counterparty: 'Gasto sem anotar' }, LATER)
    assert.deepEqual(
      { kind: gasto!.kind, amount: gasto!.amount, bankId: gasto!.bankId, paymentMethod: gasto!.paymentMethod, counterparty: gasto!.counterparty },
      { kind: 'expense', amount: 5700, bankId: wallet, paymentMethod: 'cash', counterparty: 'Gasto sem anotar' },
    )
    assert.equal(state.categories.find((c) => c.id === gasto!.categoryId)!.nameKey, 'other_expense')
    assert.equal(balanceOverview(missing, TODAY).byBank.get(wallet), 14300)

    const [extra, receita] = recordWalletCheck(state, { ...input, counted: 21000, categoryId: leftoverCategory(state, 'income')!, counterparty: 'Dinheiro sem anotar' }, LATER)
    assert.deepEqual([receita!.kind, receita!.amount, receita!.paymentMethod], ['income', 1000, undefined])
    assert.equal(balanceOverview(extra, TODAY).byBank.get(wallet), 21000)

    const [same, nothing] = recordWalletCheck(state, { ...input, counted: 20000, categoryId: leftoverCategory(state, 'expense')!, counterparty: 'x' })
    assert.equal(nothing, undefined)
    assert.equal(same, state)
    assert.equal(code(() => recordWalletCheck(state, { ...input, counted: -1, categoryId: leftoverCategory(state, 'expense')!, counterparty: 'x' })), 'invalid:counted')
    assert.equal(code(() => recordWalletCheck(state, { ...input, bankId: bank('Nubank'), counted: 0, categoryId: leftoverCategory(state, 'expense')!, counterparty: 'x' })), 'invalid:bankId')
  })
})

describe('backup, outra janela e exportação', () => {
  test('backup leva as transferências; o de antes da v1.3.0 volta sem nenhuma; conta inexistente é recusada', () => {
    const { s, saque, bank } = seed()
    const [state] = saveTransfer(s, saque(), NOW)
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(state))).transfers, state.transfers)
    const old = JSON.parse(JSON.stringify(s)) as Record<string, unknown>
    delete old.transfers
    assert.deepEqual(parseData(old).transfers, [])
    assert.throws(() => parseData({ ...state, transfers: [{ ...state.transfers[0], toBankId: 'nada' }] }))
    assert.throws(() => parseData({ ...state, transfers: [{ ...state.transfers[0], toBankId: bank('Nubank') }] }))
  })

  test('a gravação leva a transferência; banco excluído na outra janela volta com ela', () => {
    const { s, saque, bank } = seed()
    const [local] = saveTransfer(s, saque(), NOW)
    const pending = merge(emptyPending(), diff(s, local))
    assert.equal(pending.upserts.transfers.size, 1)
    const server: DataState = { ...s, banks: s.banks.filter((b) => b.id !== bank('Carteira')) }
    const next = rebase(server, pending, local)
    assert.ok(next.banks.some((b) => b.id === bank('Carteira')))
    assert.ok(pending.upserts.banks.has(bank('Carteira')))
  })

  test('pacote do contador: aba de transferências (só com alguma no ano) e saldos dos bancos com elas', () => {
    const { s, saque } = seed()
    const ctx = exportContext(createI18n('pt', 'BRL'), 'Maria', new Date('2026-12-07T12:00:00'))
    assert.ok(!accountantSheets(s, 2026, ctx).some((sheet) => sheet.name === 'Transferências'))
    const [state] = saveTransfer(s, saque(), NOW)
    const sheets = accountantSheets(state, 2026, ctx)
    const sheet = sheets.find((x) => x.name === 'Transferências')!
    assert.deepEqual(sheet.rows, [['2026-12-05', 'Saque', 'Nubank', 'Carteira', 20000, 'Caixa eletrônico']])
    const banks = sheets.find((x) => x.name === 'Bancos')!
    const carteira = banks.rows.find((r) => r[0] === 'Carteira')!
    assert.equal(carteira.at(-1), 20000)
  })

  test('dados de exemplo: saques mensais para a Carteira e gastos em dinheiro, sem a carteira ficar negativa', () => {
    const s = createSampleData(TODAY)
    const wallet = cashBank(s)!
    assert.ok(s.transfers.length >= 5)
    assert.ok(s.transfers.every((r) => r.toBankId === wallet.id && r.date <= TODAY))
    assert.ok(s.transactions.some((t) => t.bankId === wallet.id && t.paymentMethod === 'cash'))
    assert.ok(bankBalances(s, TODAY).get(wallet.id)! >= 0)
    assert.doesNotThrow(() => parseData(JSON.parse(JSON.stringify(s))))
  })
})
