// O que há no cofre, numa linha (Configurações e Minha conta).

import type { DataState } from '../data/types'
import type { I18n } from '../i18n'

/** "19 bancos · 24 categorias · 120 lançamentos · 6 transferências · 22 operações de investimento · nenhum relatório salvo · 3 lembretes · 1 cartão" */
export function vaultStats(data: Pick<DataState, 'banks' | 'categories' | 'transactions' | 'investments' | 'reports' | 'reminders' | 'cards'> & { transfers?: DataState['transfers'] }, t: I18n['t']): string {
  return t('settings.stats', {
    banks: t('settings.countBanks', { count: data.banks.length }),
    categories: t('settings.countCategories', { count: data.categories.length }),
    transactions: t('export.countTransactions', { count: data.transactions.length }),
    transfers: t('settings.countTransfers', { count: data.transfers?.length ?? 0 }),
    investments: t('export.countInvestments', { count: data.investments.length }),
    reports: t('settings.countReports', { count: data.reports.length }),
    reminders: t('settings.countReminders', { count: data.reminders.length }),
    cards: t('settings.countCards', { count: data.cards.length }),
  })
}
