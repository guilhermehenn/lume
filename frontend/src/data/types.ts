// Modelo de dados do Lume. Espelha o cofre no back-end (UUID, centavos inteiros, datas AAAA-MM-DD).

import type { ISODate } from '../lib/dates'
import type { Currency } from '../lib/money'
import type { PeriodPreset } from '../lib/period'

export type ID = string
export type Kind = 'expense' | 'income'

export type BankKind = 'checking' | 'digital' | 'savings' | 'broker' | 'cash' | 'other'

export interface Bank {
  id: ID
  name: string
  /** Código COMPE (ex.: 341 Itaú). Opcional. */
  code?: string
  kind: BankKind
  color: string
  /** Saldo inicial em centavos. */
  initialBalance: number
  isPrimary: boolean
  createdAt: string
  updatedAt: string
}

export interface Category {
  id: ID
  kind: Kind
  /** Chave de tradução das categorias que vêm com o app. */
  nameKey?: string
  /** Nome digitado pelo usuário (prevalece sobre nameKey). */
  name?: string
  icon: string
  color: string
  createdAt: string
  updatedAt: string
}

export type PaymentMethod = 'pix' | 'debit' | 'credit' | 'boleto' | 'cash' | 'transfer'
export const PAYMENT_METHODS: PaymentMethod[] = ['pix', 'debit', 'credit', 'boleto', 'cash', 'transfer']

export interface Transaction {
  id: ID
  kind: Kind
  /** Valor em centavos, sempre positivo. O tipo diz se entra ou sai. */
  amount: number
  date: ISODate
  bankId: ID
  categoryId: ID
  /** "Pago a" (despesa) ou "Recebido de" (receita). */
  counterparty: string
  paymentMethod?: PaymentMethod
  note?: string
  /** Parcela de uma compra no cartão: a compra (`CardPurchase`) e o número da parcela. */
  purchaseId?: ID
  installment?: number
  createdAt: string
  updatedAt: string
}

/** Cartão de crédito: quem paga a fatura e os dias de fechamento e de vencimento. */
export interface Card {
  id: ID
  name: string
  /** Banco (conta) de onde sai o pagamento da fatura. */
  bankId: ID
  /** Dia do fechamento: compras desse dia em diante entram na fatura seguinte. */
  closingDay: number
  /** Dia do vencimento da fatura. */
  dueDay: number
  /** Limite em centavos. Opcional. */
  creditLimit?: number
  color: string
  createdAt: string
  updatedAt: string
}

/**
 * Compra no cartão, à vista ou parcelada. Cada parcela é um lançamento de despesa no crédito, na
 * data de vencimento da fatura, com `purchaseId` e `installment` (regras em cards.ts).
 */
export interface CardPurchase {
  id: ID
  cardId: ID
  counterparty: string
  categoryId: ID
  /** Valor total em centavos. */
  amount: number
  installments: number
  /** Primeira parcela lançada no Lume: as anteriores já estavam pagas antes. */
  firstInstallment: number
  purchaseDate: ISODate
  /** Fatura da parcela 1 (mês do vencimento, AAAA-MM). */
  invoice: string
  /** Parcelas antecipadas: as que cairiam depois deste mês entram na fatura dele. */
  anticipated?: string
  note?: string
  createdAt: string
  updatedAt: string
}

/**
 * Dinheiro que muda de conta: saque (banco → carteira), depósito (carteira → banco) ou
 * transferência entre contas (Pix para a própria conta). Não é despesa nem receita: tira de uma
 * conta e põe na outra (regras em transfers.ts).
 */
export interface Transfer {
  id: ID
  /** Valor em centavos, sempre positivo. */
  amount: number
  date: ISODate
  fromBankId: ID
  toBankId: ID
  note?: string
  createdAt: string
  updatedAt: string
}

export type InvestmentOperation = 'contribution' | 'redemption' | 'earning'
export const INVESTMENT_OPERATIONS: InvestmentOperation[] = ['contribution', 'redemption', 'earning']

export type InvestmentTypeId =
  | 'savings'
  | 'cdb'
  | 'lci_lca'
  | 'cri_cra'
  | 'debenture'
  | 'treasury'
  | 'stock'
  | 'fii'
  | 'fiagro'
  | 'etf'
  | 'bdr'
  | 'fund'
  | 'pension'
  | 'crypto'
  | 'gold'
  | 'other'

export type Indexer = 'cdi' | 'ipca' | 'prefixed' | 'selic' | 'other'
export type TreasuryTitle = 'selic' | 'ipca' | 'prefixed' | 'renda' | 'educa'
export type FundClass = 'fixed' | 'multi' | 'equity'
export type PensionPlan = 'pgbl' | 'vgbl'
export type CryptoClass = 'bitcoin' | 'altcoin' | 'stablecoin'
export type EarningKind = 'dividend' | 'jcp' | 'interest' | 'fii_income' | 'other'

export interface Investment {
  id: ID
  operation: InvestmentOperation
  type: InvestmentTypeId
  /** Valor da operação em centavos (sempre positivo). */
  amount: number
  date: ISODate
  /** Instituição onde o investimento fica (banco ou corretora). */
  bankId: ID
  /** Ativo, ticker, título ou descrição. */
  asset: string
  quantity?: number
  /** Preço unitário em centavos. */
  unitPrice?: number
  /** Taxas e corretagem em centavos. */
  fees?: number
  issuer?: string
  issuerCnpj?: string
  indexer?: Indexer
  rate?: string
  maturity?: ISODate
  dailyLiquidity?: boolean
  incentivized?: boolean
  fixedIncomeEtf?: boolean
  fundClass?: FundClass
  plan?: PensionPlan
  cryptoClass?: CryptoClass
  treasuryTitle?: TreasuryTitle
  earningKind?: EarningKind
  /** IR retido na fonte, em centavos. */
  taxWithheld?: number
  note?: string
  createdAt: string
  updatedAt: string
}

export type ReportGroupBy = 'category' | 'bank' | 'month' | 'counterparty'

export interface ReportFilters {
  from?: ISODate
  to?: ISODate
  /** Período relativo ("Este mês"): ao abrir o relatório salvo, as datas são as de hoje. Sem ele, valem from/to. */
  preset?: Exclude<PeriodPreset, 'custom'>
  kinds: Kind[]
  categoryIds: ID[]
  bankIds: ID[]
  text?: string
}

export interface SavedReport {
  id: ID
  name: string
  filters: ReportFilters
  groupBy: ReportGroupBy
  createdAt: string
}

/** Uma vez só, todo mês ou em parcelas. */
export type ReminderRepeat = 'once' | 'monthly' | 'installments'
export const REMINDER_REPEATS: ReminderRepeat[] = ['once', 'monthly', 'installments']

/**
 * Conta a pagar (expense) ou a receber (income) que ainda não aconteceu: o boleto do mês, a
 * parcela do celular, o dinheiro emprestado ao amigo. Não aponta para banco nem categoria; vira
 * lançamento quando é paga (regras em reminders.ts).
 */
export interface Reminder {
  id: ID
  kind: Kind
  /** O que é ("Conta de luz", "Celular em 10x"). */
  title: string
  /** Quem paga ou recebe. Sem ele, o lançamento usa o título. */
  counterparty?: string
  /** Valor de cada vez (ou de cada parcela), em centavos. Sem ele: muda a cada mês, a definir. */
  amount?: number
  /** Conta única paga por partes: quanto já foi. */
  paidAmount?: number
  repeat: ReminderRepeat
  /** Próximo vencimento. Opcional só na conta única ("me paga quando puder"). */
  dueDate?: ISODate
  /** Dia do mês combinado: o 31 continua 31 depois de um fevereiro. */
  dueDay?: number
  /** Total de parcelas (só nas parceladas). */
  installments?: number
  /** Parcelas já pagas (só nas parceladas). */
  paid?: number
  note?: string
  /** Concluído: pago, recebido ou encerrado. */
  doneAt?: string
  createdAt: string
  updatedAt: string
}

export interface DataState {
  version: 1
  banks: Bank[]
  categories: Category[]
  transactions: Transaction[]
  investments: Investment[]
  reports: SavedReport[]
  reminders: Reminder[]
  cards: Card[]
  purchases: CardPurchase[]
  transfers: Transfer[]
}

export type Language = 'pt' | 'en' | 'es'
export type Theme = 'dark' | 'light' | 'system'

/** Preferências guardadas no cofre (o nome do dono fica em Minha conta). */
export interface Settings {
  language: Language
  currency: Currency
  theme: Theme
  hideValues: boolean
  onboardingDone: boolean
  /** Manda por e-mail uma cópia de cada arquivo exportado. */
  emailCopies: boolean
}
