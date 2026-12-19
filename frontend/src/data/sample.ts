// Dados de exemplo (6 meses) para conhecer o app sem digitar nada.
// Determinístico: a mesma data base gera sempre os mesmos lançamentos.

import { addDays, addMonths, currentMonth, monthRange, todayISO } from '../lib/dates'
import { createSeedData, saveInvestment, saveTransaction, setPrimaryBank } from './model'
import { dayOf, nextDueDate, saveReminder, settleReminder } from './reminders'
import { dayIn, saveCard, savePurchase } from './cards'
import { saveTransfer } from './transfers'
import type { Card, DataState, Kind, Language, PaymentMethod } from './types'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** `language`: o da Carteira, como nos cadastros de fábrica (um cofre em inglês ganha "Wallet"). */
export function createSampleData(today: string = todayISO(), language: Language = 'pt'): DataState {
  let state = createSeedData(undefined, language)
  const bank = (name: string) => state.banks.find((b) => b.name === name)!.id
  const nubank = bank('Nubank')
  const itau = bank('Itaú')
  const xp = bank('XP Investimentos')
  state = setPrimaryBank(state, nubank)
  state = {
    ...state,
    banks: state.banks.map((b) =>
      b.id === nubank ? { ...b, initialBalance: 450000 } : b.id === itau ? { ...b, initialBalance: 1500000 } : b.id === xp ? { ...b, initialBalance: 2000000 } : b,
    ),
  }
  const cat = (key: string) => state.categories.find((c) => c.nameKey === key)!.id
  const wallet = state.banks.find((b) => b.kind === 'cash')!.id
  const random = rng(20261120)
  const end = currentMonth(new Date(`${today}T12:00:00`))

  const add = (kind: Kind, amount: number, date: string, bankId: string, categoryKey: string, counterparty: string, paymentMethod?: PaymentMethod, note?: string) => {
    if (date > today) return
    ;[state] = saveTransaction(state, { kind, amount, date, bankId, categoryId: cat(categoryKey), counterparty, paymentMethod, note })
  }

  for (let back = 5; back >= 0; back--) {
    const month = addMonths(end, -back)
    const { to } = monthRange(month)
    const day = (d: number) => `${month}-${String(Math.min(d, Number(to.slice(8)))).padStart(2, '0')}`
    add('income', 820000, day(5), nubank, 'salary', 'Empresa XYZ Ltda', undefined, 'Salário líquido')
    if (back % 2 === 0) add('income', 150000 + Math.round(random() * 90000), day(18), itau, 'freelance', 'Cliente Studio Norte')
    add('expense', 230000, day(10), itau, 'housing', 'Imobiliária Centro', 'boleto', 'Aluguel')
    add('expense', 18990, day(12), nubank, 'bills', 'CEEE Equatorial', 'pix', 'Luz')
    add('expense', 9990, day(15), nubank, 'bills', 'Vivo Fibra', 'credit', 'Internet')
    add('expense', 5590, day(8), nubank, 'subscriptions', 'Netflix', 'credit')
    add('expense', 2190, day(8), nubank, 'subscriptions', 'Spotify', 'credit')
    for (let w = 0; w < 4; w++) {
      add('expense', 32000 + Math.round(random() * 22000), day(3 + w * 7), nubank, 'groceries', w % 2 ? 'Zaffari' : 'Supermercado Asun', 'debit')
      add('expense', 4500 + Math.round(random() * 9000), day(5 + w * 7), nubank, 'restaurants', ['iFood', 'Café do Centro', 'Pizzaria Bella'][w % 3], 'credit')
      add('expense', 1800 + Math.round(random() * 4000), day(6 + w * 7), nubank, 'transport', w % 2 ? 'Uber' : 'Posto Ipiranga', w % 2 ? 'credit' : 'debit')
    }
    if (back % 3 === 1) add('expense', 18000 + Math.round(random() * 20000), day(20), itau, 'health', 'Farmácia São João', 'debit')
    if (back === 2) add('expense', 189000, day(22), nubank, 'travel', 'Latam', 'credit', 'Passagens para as férias')
    if (back % 2 === 1) add('expense', 12000 + Math.round(random() * 15000), day(24), nubank, 'shopping', 'Renner', 'credit')
    add('expense', 15900, day(14), itau, 'education', 'Curso de Inglês', 'boleto')
    // Carteira: um saque no começo do mês e uns gastos em dinheiro (valores fixos: não mexem na
    // sequência dos sorteados acima).
    if (day(4) <= today) [state] = saveTransfer(state, { fromBankId: nubank, toBankId: wallet, amount: 10000, date: day(4), note: 'Caixa eletrônico' })
    add('expense', 3800 + (back % 3) * 650, day(9), wallet, 'groceries', 'Feira do Produtor', 'cash')
    add('expense', 1890 + (back % 2) * 450, day(16), wallet, 'restaurants', 'Padaria Pão Quente', 'cash')

    const inv = (input: Parameters<typeof saveInvestment>[1]) => {
      if (input.date > today) return
      ;[state] = saveInvestment(state, input)
    }
    inv({ operation: 'contribution', type: 'cdb', amount: 100000, date: day(6), bankId: nubank, asset: '', issuer: 'Nu Financeira', issuerCnpj: '30.680.829/0001-43', indexer: 'cdi', rate: '100% CDI', dailyLiquidity: true })
    inv({ operation: 'contribution', type: 'fii', amount: 50000 + 0, date: day(7), bankId: xp, asset: 'HGLG11', quantity: 3, unitPrice: 16500, fees: 500 })
    inv({ operation: 'earning', type: 'fii', amount: 330 * (6 - back), date: day(15), bankId: xp, asset: 'HGLG11', earningKind: 'fii_income' })
    if (back % 2 === 0) inv({ operation: 'contribution', type: 'treasury', amount: 30000, date: day(9), bankId: xp, asset: '', treasuryTitle: 'ipca', maturity: '2035-05-15', quantity: 0.0937, unitPrice: 320171, rate: 'IPCA + 6,8%' })
    if (back === 3) inv({ operation: 'contribution', type: 'crypto', amount: 50000, date: day(11), bankId: xp, asset: 'BTC', cryptoClass: 'bitcoin', quantity: 0.00098, unitPrice: 51020408 })
  }

  // Lembretes: um de cada jeito, com datas a partir de hoje (um atrasado, para mostrar o aviso).
  const remind = (input: Parameters<typeof saveReminder>[1]) => {
    let reminder
    ;[state, reminder] = saveReminder(state, input)
    return reminder
  }
  /** O próximo dia `d` a partir de hoje (o de hoje vale). */
  const nextDay = (d: number) => {
    const here = `${today.slice(0, 8)}${String(d).padStart(2, '0')}`
    return dayOf(today) <= d ? here : nextDueDate(here, d)
  }
  remind({ kind: 'expense', title: 'Conta de luz', counterparty: 'CEEE Equatorial', repeat: 'monthly', dueDate: addDays(today, 3), note: 'O valor muda todo mês' })
  remind({ kind: 'expense', title: 'Academia', counterparty: 'Smart Fit', amount: 11990, repeat: 'monthly', dueDate: addDays(today, -2) })
  remind({ kind: 'expense', title: 'Carnê dos móveis', counterparty: 'Móveis Bom Lar', amount: 24900, repeat: 'installments', installments: 10, paid: 3, dueDate: nextDay(20) })
  remind({ kind: 'expense', title: 'IPVA', counterparty: 'Sefaz', amount: 98000, repeat: 'once', dueDate: addDays(today, 40) })
  remind({ kind: 'income', title: 'Aluguel da vaga de garagem', counterparty: 'Marcos (vizinho)', amount: 25000, repeat: 'monthly', dueDate: nextDay(10) })
  const loan = remind({ kind: 'income', title: 'Empréstimo para o Rafael', counterparty: 'Rafael', amount: 60000, repeat: 'once', note: 'Ele vai pagando quando puder' })
  ;[state] = settleReminder(state, loan.id, 20000)

  // Cartão de crédito com compras parceladas: as parcelas vencem no dia 10 de cada mês (as que já
  // venceram contam como pagas; as outras são lançamentos futuros, no previsto).
  let card: Card
  ;[state, card] = saveCard(state, { name: 'Cartão Nubank', bankId: nubank, closingDay: 3, dueDay: 10, creditLimit: 800000, color: '#8A05BE' }, today)
  const ago = (months: number, d: number) => dayIn(addMonths(end, -months), d)
  const buy = (counterparty: string, categoryKey: string, amount: number, installments: number, purchaseDate: string, note: string) => {
    ;[state] = savePurchase(state, { cardId: card.id, counterparty, categoryId: cat(categoryKey), amount, installments, purchaseDate, note })
  }
  buy('Centauro', 'shopping', 59970, 3, ago(5, 12), 'Tênis de corrida')
  buy('Magazine Luiza', 'shopping', 227880, 12, ago(4, 15), 'Celular')
  buy('Decathlon', 'leisure', 120000, 6, ago(2, 5), 'Bicicleta')
  buy('Fast Shop', 'housing', 399900, 10, ago(1, 20), 'Geladeira')
  buy('Amazon', 'shopping', 34990, 1, addDays(today, -2), 'Fone de ouvido')
  return state
}
