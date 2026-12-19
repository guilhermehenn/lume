// Lembretes: vencimento no dia combinado (31 → fevereiro → 31), parcelas que faltam, pagamento
// parcial da conta única, pagar pelo Lume (lançamento e lembrete juntos, com "Desfazer"), pular,
// encerrar e reabrir, o "Desfazer" que não passa por cima do que mudou depois, agrupamento por
// situação, totais, backup antigo e a fila de gravação.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createBackup, parseData, readBackup } from '../../src/data/backup'
import { createSeedData, DataError, emptyState, LIMITS } from '../../src/data/model'
import {
  attentionCount,
  dueAmount,
  finishReminder,
  groupReminders,
  installmentInfo,
  nextDueDate,
  payReminder,
  reminderStatus,
  remindersSummary,
  reopenReminder,
  restoreReminder,
  deleteReminder,
  saveReminder,
  settleReminder,
  skipReminder,
  undoReminderChange,
  undoReminderPayment,
  type ReminderInput,
} from '../../src/data/reminders'
import { createSampleData } from '../../src/data/sample'
import { diff, pendingCount, toPayload } from '../../src/data/sync'
import type { DataState, Reminder, Settings } from '../../src/data/types'

const NOW = '2026-12-07T12:00:00.000Z'
const LATER = '2026-12-08T09:00:00.000Z'
const TODAY = '2026-12-07'

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof DataError, `esperava DataError, veio ${err}`)
    return err.field ? `${err.code}:${err.field}` : err.code
  }
  assert.fail('não lançou erro')
}

const monthly = (extra: Partial<ReminderInput> = {}): ReminderInput => ({ kind: 'expense', title: 'Aluguel da garagem', amount: 15000, repeat: 'monthly', dueDate: '2027-01-31', ...extra })

function add(state: DataState, input: ReminderInput): [DataState, Reminder] {
  return saveReminder(state, input, NOW)
}

function seed() {
  const s = createSeedData('2026-01-01T00:00:00.000Z')
  const bank = s.banks[0].id
  const cat = (kind: 'expense' | 'income') => s.categories.find((c) => c.kind === kind)!.id
  return { s, bank, cat }
}

describe('vencimento', () => {
  test('um mês depois, no dia combinado; o mês curto vence no último dia e o seguinte volta ao dia', () => {
    assert.equal(nextDueDate('2027-01-31', 31), '2027-02-28')
    assert.equal(nextDueDate('2027-02-28', 31), '2027-03-31')
    assert.equal(nextDueDate('2027-03-31', 31), '2027-04-30')
    assert.equal(nextDueDate('2028-01-30', 30), '2028-02-29') // bissexto
    assert.equal(nextDueDate('2026-12-10', 10), '2027-01-10') // virada de ano
    assert.equal(nextDueDate('2026-12-15'), '2027-01-15') // sem dia combinado, o da própria data
  })

  test('situação pelo dia de hoje: atrasado, hoje, nos próximos 7 dias, depois, sem data, concluído', () => {
    const r = (dueDate?: string, doneAt?: string) => ({ ...monthlyReminder(), dueDate, doneAt })
    assert.equal(reminderStatus(r('2026-12-06'), TODAY), 'overdue')
    assert.equal(reminderStatus(r('2026-12-07'), TODAY), 'today')
    assert.equal(reminderStatus(r('2026-12-14'), TODAY), 'soon')
    assert.equal(reminderStatus(r('2026-12-15'), TODAY), 'later')
    assert.equal(reminderStatus(r(undefined), TODAY), 'undated')
    assert.equal(reminderStatus(r('2026-12-01', NOW), TODAY), 'done')
  })
})

function monthlyReminder(): Reminder {
  return add(emptyState(), monthly())[1]
}

describe('cadastro', () => {
  test('guarda o dia combinado e limpa o texto; campos vazios não ficam no registro', () => {
    const [s, r] = add(emptyState(), monthly({ title: '  Aluguel   da garagem ', counterparty: '   ', note: '  ' }))
    assert.equal(r.title, 'Aluguel da garagem')
    assert.equal(r.dueDay, 31)
    assert.equal(s.reminders.length, 1)
    assert.ok(!('counterparty' in r) && !('note' in r) && !('installments' in r) && !('paid' in r))
  })

  test('valor vazio ou zero vale "a definir"; conta única pode ficar sem data', () => {
    const [, r] = add(emptyState(), { kind: 'income', title: 'Ana me deve', repeat: 'once', amount: 0 })
    assert.equal(r.amount, undefined)
    assert.equal(r.dueDate, undefined)
    assert.equal(dueAmount(r), undefined)
    assert.equal(reminderStatus(r, TODAY), 'undated')
  })

  test('recusa o que o servidor recusaria', () => {
    const s = emptyState()
    assert.equal(code(() => add(s, monthly({ title: '   ' }))), 'invalid:title')
    assert.equal(code(() => add(s, monthly({ dueDate: undefined }))), 'invalid:dueDate')
    assert.equal(code(() => add(s, monthly({ dueDate: '2027-02-30' }))), 'invalid:dueDate')
    assert.equal(code(() => add(s, monthly({ dueDate: '0207-01-10' }))), 'invalid:dueDate')
    assert.equal(code(() => add(s, monthly({ amount: -5 }))), 'invalid:amount')
    assert.equal(code(() => add(s, monthly({ amount: 1.5 }))), 'invalid:amount')
    assert.equal(code(() => add(s, monthly({ repeat: 'installments' }))), 'invalid:installments')
    assert.equal(code(() => add(s, monthly({ repeat: 'installments', installments: 1 }))), 'invalid:installments')
    assert.equal(code(() => add(s, monthly({ repeat: 'installments', installments: 421 }))), 'invalid:installments')
    assert.equal(code(() => add(s, monthly({ repeat: 'installments', installments: 10, paid: 11 }))), 'invalid:paid')
    assert.equal(code(() => add(s, monthly({ repeat: 'installments', installments: 10, paid: -1 }))), 'invalid:paid')
    assert.equal(code(() => add(s, monthly({ kind: 'investment' as 'expense' }))), 'invalid:kind')
    assert.equal(code(() => add(s, monthly({ repeat: 'weekly' as 'monthly' }))), 'invalid:repeat')
  })

  test('título longo é cortado no limite; teto de lembretes por cofre', () => {
    const [, r] = add(emptyState(), monthly({ title: 'x'.repeat(80) }))
    assert.equal(r.title.length, LIMITS.reminderTitle)
    const full: DataState = { ...emptyState(), reminders: Array.from({ length: LIMITS.reminders }, () => r) }
    assert.equal(code(() => add(full, monthly())), 'limit')
  })

  test('editar mantém criação e dia combinado; trocar o vencimento troca o dia', () => {
    let [s, r] = add(emptyState(), monthly())
    ;[s, r] = settleReminder(s, r.id, undefined, LATER) // 31/01 → 28/02
    assert.equal(r.dueDate, '2027-02-28')
    const [s2, edited] = saveReminder(s, { ...monthly({ title: 'Garagem' }), dueDate: r.dueDate, id: r.id }, LATER)
    assert.equal(edited.dueDay, 31) // continua 31: março vence dia 31
    assert.equal(edited.createdAt, NOW)
    assert.equal(settleReminder(s2, r.id, undefined, LATER)[1].dueDate, '2027-03-31')
    const [, moved] = saveReminder(s, { ...monthly(), dueDate: '2027-02-15', id: r.id }, LATER)
    assert.equal(moved.dueDay, 15)
  })

  test('parcelas: "já pagas" diz a parcela da vez e quanto falta', () => {
    const [, r] = add(emptyState(), monthly({ title: 'Celular', amount: 19990, repeat: 'installments', installments: 10, paid: 3 }))
    assert.deepEqual(installmentInfo(r), { current: 4, total: 10, left: 7 })
    assert.equal(dueAmount(r), 19990)
  })
})

describe('pagar, pular, encerrar e reabrir', () => {
  test('mensal: cada pagamento passa para o mês seguinte e nunca conclui', () => {
    let [s, r] = add(emptyState(), monthly({ dueDate: '2026-11-30' }))
    const dates: string[] = []
    for (let i = 0; i < 4; i++) {
      ;[s, r] = settleReminder(s, r.id, undefined, LATER)
      dates.push(r.dueDate!)
    }
    assert.deepEqual(dates, ['2026-12-30', '2027-01-30', '2027-02-28', '2027-03-30'])
    assert.equal(r.doneAt, undefined)
  })

  test('parcelada: conta as parcelas e conclui na última, sem passar o vencimento', () => {
    let [s, r] = add(emptyState(), monthly({ repeat: 'installments', installments: 3, paid: 1, dueDate: '2027-01-10' }))
    ;[s, r] = settleReminder(s, r.id, undefined, LATER)
    assert.equal(r.paid, 2)
    assert.equal(r.dueDate, '2027-02-10')
    assert.equal(r.doneAt, undefined)
    ;[s, r] = settleReminder(s, r.id, undefined, LATER)
    assert.equal(r.paid, 3)
    assert.equal(r.doneAt, LATER)
    assert.equal(r.dueDate, '2027-02-10')
    assert.equal(code(() => settleReminder(s, r.id)), 'invalid:done') // já concluída
    // Reabrir volta a última parcela
    const [, reopened] = reopenReminder(s, r.id, LATER)
    assert.equal(reopened.paid, 2)
    assert.equal(reopened.doneAt, undefined)
  })

  test('conta única: pagamento menor que o que falta fica como parcial; o resto conclui', () => {
    let [s, r] = add(emptyState(), { kind: 'income', title: 'João me deve', repeat: 'once', amount: 20000 })
    ;[s, r] = settleReminder(s, r.id, 5000, LATER)
    assert.equal(r.paidAmount, 5000)
    assert.equal(dueAmount(r), 15000)
    assert.equal(r.doneAt, undefined)
    ;[s, r] = settleReminder(s, r.id, 4000, LATER)
    assert.equal(r.paidAmount, 9000)
    ;[s, r] = settleReminder(s, r.id, 99999, LATER) // pagou mais que o resto: conclui
    assert.equal(r.doneAt, LATER)
    assert.equal(r.paidAmount, undefined)
    // Sem valor definido, qualquer pagamento conclui
    let [s2, r2] = add(emptyState(), { kind: 'expense', title: 'Conserto', repeat: 'once' })
    ;[s2, r2] = settleReminder(s2, r2.id, 100, LATER)
    assert.equal(r2.doneAt, LATER)
  })

  test('editar a conta única paga por partes: o valor precisa ser maior que o já pago', () => {
    let [s, r] = add(emptyState(), { kind: 'income', title: 'João me deve', repeat: 'once', amount: 20000 })
    ;[s, r] = settleReminder(s, r.id, 5000, LATER)
    const base = { kind: 'income' as const, title: 'João me deve', repeat: 'once' as const, id: r.id }
    assert.equal(code(() => saveReminder(s, { ...base, amount: 5000 })), 'invalid:amount')
    assert.equal(saveReminder(s, { ...base, amount: 30000 })[1].paidAmount, 5000)
    // Virou mensal: o parcial não vale mais
    assert.equal(saveReminder(s, { ...base, repeat: 'monthly', amount: 30000, dueDate: '2027-01-05' })[1].paidAmount, undefined)
  })

  test('pular só na mensal; encerrar conclui sem pagar; reabrir volta a lembrar', () => {
    let [s, r] = add(emptyState(), monthly({ dueDate: '2027-01-31' }))
    ;[s, r] = skipReminder(s, r.id, LATER)
    assert.equal(r.dueDate, '2027-02-28')
    ;[s, r] = finishReminder(s, r.id, LATER)
    assert.equal(r.doneAt, LATER)
    assert.equal(code(() => finishReminder(s, r.id)), 'invalid:done')
    assert.equal(code(() => skipReminder(s, r.id)), 'invalid:repeat')
    ;[s, r] = reopenReminder(s, r.id, LATER)
    assert.equal(r.doneAt, undefined)
    const [s3, parc] = add(s, monthly({ repeat: 'installments', installments: 4 }))
    assert.equal(code(() => skipReminder(s3, parc.id)), 'invalid:repeat')
  })

  test('pagar pelo Lume grava o lançamento e acerta o lembrete juntos; "Desfazer" volta os dois', () => {
    const { s: base, bank, cat } = seed()
    const [s, r] = add(base, monthly({ repeat: 'installments', installments: 10, paid: 3, dueDate: '2027-01-10' }))
    const tx = { kind: 'expense' as const, amount: 15000, date: TODAY, bankId: bank, categoryId: cat('expense'), counterparty: 'Seu Pedro', note: 'Parcela 4 de 10' }
    const [paid, saved, before] = payReminder(s, r.id, tx, LATER)
    assert.equal(paid.transactions.length, base.transactions.length + 1)
    assert.equal(paid.reminders[0].paid, 4)
    assert.equal(paid.reminders[0].dueDate, '2027-02-10')
    assert.deepEqual(before, r)
    // Numa gravação só: o lançamento e o lembrete vão no mesmo lote
    const changes = diff(s, paid)
    assert.equal(pendingCount(changes), 2)
    assert.deepEqual(Object.keys(toPayload(changes, 7).upserts).sort(), ['reminders', 'transactions'])

    const after = paid.reminders[0]
    const undone = undoReminderPayment(paid, saved.id, before, after)
    assert.equal(undone.transactions.length, base.transactions.length)
    assert.deepEqual(undone.reminders, s.reminders)
    // Lançamento já excluído à mão: o "Desfazer" ainda volta o lembrete
    const gone = { ...paid, transactions: paid.transactions.filter((t) => t.id !== saved.id) }
    assert.deepEqual(undoReminderPayment(gone, saved.id, before, after).reminders, s.reminders)
  })

  test('"Desfazer" depois de outra mudança no lembrete é recusado: não passa por cima do que veio depois', () => {
    const { s: base, bank, cat } = seed()
    const [s, r] = add(base, monthly({ dueDate: '2026-12-05' }))
    // Marcado como pago (dezembro → janeiro) e, logo depois, janeiro pago pelo Lume (→ fevereiro)
    const [marked, afterMark, beforeMark] = settleReminder(s, r.id, undefined, LATER)
    const tx = { kind: 'expense' as const, amount: 15000, date: TODAY, bankId: bank, categoryId: cat('expense'), counterparty: 'Garagem' }
    const [paid, saved, beforePay] = payReminder(marked, r.id, tx, '2026-12-08T09:00:05.000Z')
    assert.equal(paid.reminders[0].dueDate, '2027-02-05')
    // Antes, desfazer o "marcar" voltava o vencimento a dezembro com o pagamento de janeiro lançado
    assert.equal(code(() => undoReminderChange(paid, beforeMark, afterMark)), 'invalid:reminder')
    // O mais recente desfaz; depois dele, o primeiro também
    const undonePay = undoReminderPayment(paid, saved.id, beforePay, paid.reminders[0])
    assert.equal(undonePay.reminders[0].dueDate, '2027-01-05')
    assert.equal(undoReminderChange(undonePay, beforeMark, afterMark).reminders[0].dueDate, '2026-12-05')
    // Pagamento desfeito depois de outra mudança (encerrado): recusado, e o lançamento fica
    const [finished] = finishReminder(paid, r.id, '2026-12-08T09:00:09.000Z')
    assert.equal(code(() => undoReminderPayment(finished, saved.id, beforePay, paid.reminders[0])), 'invalid:reminder')
    // Excluído depois: também não volta por aqui (volta pelo "Desfazer" da exclusão). Antes, o
    // pagamento desfeito com o lembrete excluído dizia que o lançamento tinha mudado.
    const [without] = deleteReminder(marked, r.id)
    assert.equal(code(() => undoReminderChange(without, beforeMark, afterMark)), 'invalid:reminder')
    const [paidThenDeleted] = deleteReminder(paid, r.id)
    assert.equal(code(() => undoReminderPayment(paidThenDeleted, saved.id, beforePay, paid.reminders[0])), 'invalid:reminder')
    // Lembrete novo: o "Desfazer" o tira, se ninguém mexeu nele
    assert.deepEqual(undoReminderChange(s, undefined, r).reminders, base.reminders)
    const [edited] = saveReminder(s, { ...monthly({ title: 'Garagem nova', dueDate: '2026-12-05' }), id: r.id }, LATER)
    assert.equal(code(() => undoReminderChange(edited, undefined, r)), 'invalid:reminder')
  })

  test('pagar com dados inválidos não muda nada; receita não paga lembrete de despesa', () => {
    const { s: base, bank, cat } = seed()
    const [s, r] = add(base, monthly())
    const tx = { kind: 'expense' as const, amount: 15000, date: TODAY, bankId: bank, categoryId: cat('expense'), counterparty: '' }
    assert.equal(code(() => payReminder(s, r.id, tx)), 'invalid:counterparty')
    assert.equal(code(() => payReminder(s, r.id, { ...tx, counterparty: 'X', kind: 'income', categoryId: cat('income') })), 'invalid:kind')
    assert.equal(code(() => payReminder(s, 'nao-existe', { ...tx, counterparty: 'X' })), 'not-found')
  })

  test('excluir e pôr de volta exatamente como era', () => {
    const [s, r] = add(emptyState(), monthly())
    const [without, removed] = deleteReminder(s, r.id)
    assert.equal(without.reminders.length, 0)
    assert.deepEqual(restoreReminder(without, removed).reminders, [r])
    assert.equal(code(() => restoreReminder(s, removed)), 'invalid:id')
  })
})

describe('lista e totais', () => {
  function sample(): DataState {
    let s = emptyState()
    const put = (input: ReminderInput) => {
      ;[s] = saveReminder(s, input, NOW)
    }
    put(monthly({ title: 'Luz', dueDate: '2026-12-01', amount: 18000 })) // atrasada
    put(monthly({ title: 'Internet', dueDate: '2026-12-07', amount: 9990 })) // hoje
    put(monthly({ title: 'Água', dueDate: '2026-12-10', amount: undefined })) // sem valor
    put(monthly({ title: 'IPTU', dueDate: '2027-02-10', amount: 50000 })) // depois de 30 dias
    put({ kind: 'income', title: 'Aluguel recebido', repeat: 'monthly', dueDate: '2026-12-20', amount: 120000 })
    put({ kind: 'income', title: 'Ana me deve', repeat: 'once', amount: 20000 }) // sem data
    return s
  }

  test('agrupa por situação, do vencimento mais antigo ao mais novo, e filtra pelo tipo', () => {
    const g = groupReminders(sample().reminders, TODAY)
    assert.deepEqual(g.overdue.map((r) => r.title), ['Luz'])
    assert.deepEqual(g.today.map((r) => r.title), ['Internet'])
    assert.deepEqual(g.soon.map((r) => r.title), ['Água'])
    assert.deepEqual(g.later.map((r) => r.title), ['Aluguel recebido', 'IPTU'])
    assert.deepEqual(g.undated.map((r) => r.title), ['Ana me deve'])
    const income = groupReminders(sample().reminders, TODAY, 'income')
    assert.equal(income.overdue.length + income.today.length + income.soon.length, 0)
    assert.equal(income.later.length + income.undated.length, 2)
  })

  test('totais dos próximos 30 dias: com valor somam; sem valor só contam; atrasados e de hoje no menu', () => {
    const s = sample()
    const sum = remindersSummary(s.reminders, TODAY)
    assert.deepEqual(sum.pay, { total: 18000 + 9990, count: 3, unknown: 1 })
    assert.deepEqual(sum.receive, { total: 120000, count: 1, unknown: 0 })
    assert.equal(sum.overdue, 1)
    assert.equal(attentionCount(s.reminders, TODAY), 2)
  })
})

describe('backup e dados de exemplo', () => {
  test('backup de antes dos lembretes restaura com a lista vazia', () => {
    const old = { ...emptyState() } as Partial<DataState>
    delete old.reminders
    const parsed = parseData(old)
    assert.deepEqual(parsed.reminders, [])
  })

  test('lembretes vão e voltam no backup; o que o servidor recusaria é recusado na leitura', () => {
    let [s] = add(emptyState(), monthly())
    ;[s] = add(s, { kind: 'income', title: 'João', repeat: 'once', amount: 20000 })
    ;[s] = settleReminder(s, s.reminders[1].id, 5000, LATER)
    const settings: Settings = { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false }
    assert.deepEqual(readBackup(createBackup(s, settings)).data.reminders, s.reminders)
    const bad = (extra: Partial<Reminder>) => () => parseData({ ...s, reminders: [{ ...s.reminders[0], ...extra }] })
    assert.throws(bad({ dueDate: undefined }))
    assert.throws(bad({ repeat: 'installments' }))
    assert.throws(bad({ installments: 5 }))
    assert.throws(bad({ paidAmount: 100 }))
    assert.throws(bad({ title: '  ' }))
    assert.throws(bad({ dueDay: 32 }))
  })

  test('os dados de exemplo trazem lembretes de cada tipo, válidos', () => {
    const s = createSampleData(TODAY)
    const repeats = new Set(s.reminders.map((r) => r.repeat))
    assert.deepEqual([...repeats].sort(), ['installments', 'monthly', 'once'])
    assert.ok(s.reminders.some((r) => r.kind === 'income'))
    assert.ok(s.reminders.some((r) => reminderStatus(r, TODAY) === 'soon' || reminderStatus(r, TODAY) === 'today'))
    assert.deepEqual(parseData(s).reminders, s.reminders)
  })
})
