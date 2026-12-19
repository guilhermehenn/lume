// Textos e ações dos cartões: mês curto ("jan/2027"), situação da fatura, parcela da vez e as ações
// com "Desfazer" (salvar, excluir e antecipar compras; editar os dias e excluir o cartão).

import { LuCreditCard } from 'react-icons/lu'
import { addMonths, type ISODate, type MonthKey } from '../../lib/dates'
import { cachedFormatter } from '../../lib/intl'
import { DataError, LIMITS } from '../../data/model'
import { purchasesLeftOut, type CardEdit, type Invoice, type PurchaseSnapshot } from '../../data/cards'
import { actions, getData } from '../../data/store'
import type { Card, CardPurchase } from '../../data/types'
import type { I18n } from '../../i18n'
import { ToneIcon } from '../../ui/display'
import { toast } from '../../ui/toast'

/** "jan/2027". */
export function monthShort(month: MonthKey, i18n: I18n): string {
  return `${i18n.monthShort(month).toLocaleLowerCase(i18n.locale)}/${month.slice(0, 4)}`
}

/** "10/01" (dia e mês, sem o ano). */
export function dayMonth(date: ISODate, locale: string): string {
  return cachedFormatter(`dayMonth|${locale}`, () => new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' })).format(
    new Date(`${date}T12:00:00`),
  )
}

/** "Fechada · vence em 10/12", "Aberta · fecha em 03/01", "Paga em 10/11", "Vence em 10/02". */
export function invoiceText(invoice: Invoice, i18n: I18n): string {
  const { t } = i18n
  const due = dayMonth(invoice.due, i18n.locale)
  if (invoice.status === 'paid') return t('cards.invoicePaid', { date: due })
  if (invoice.status === 'closed') return t('cards.invoiceClosed', { date: due })
  if (invoice.status === 'open') return t('cards.invoiceOpen', { closing: dayMonth(invoice.closing, i18n.locale), date: due })
  return t('cards.invoiceFuture', { date: due })
}

/** "Fecha dia 3 · vence dia 10". */
export function cardDays(card: Pick<Card, 'closingDay' | 'dueDay'>, i18n: I18n): string {
  return i18n.t('cards.days', { closing: card.closingDay, due: card.dueDay })
}

/** O cartão: um ícone na cor dele. */
export function CardIcon({ card, size = 40 }: { card: Pick<Card, 'color'>; size?: 28 | 32 | 40 }) {
  return (
    <ToneIcon color={card.color} size={size}>
      <LuCreditCard />
    </ToneIcon>
  )
}

function undoPurchase(snap: PurchaseSnapshot, t: I18n['t']) {
  try {
    actions.restorePurchase(snap)
    toast(t('cards.undone'))
  } catch (err) {
    // No teto (de compras ou, com as parcelas de volta, de lançamentos): o aviso diz isso, não "os dados mudaram".
    const limit = err instanceof DataError && err.code === 'limit'
    toast.error(!limit ? t('cards.undoFailed') : err.field === 'transactions' ? t('transactions.limit', { max: LIMITS.transactions }) : t('cards.purchaseLimit', { max: LIMITS.purchases }))
  }
}

export const purchaseActions = {
  /** Aviso de compra salva, com "Desfazer" (nova: sai; editada: volta como era). */
  saved(purchase: CardPurchase, before: PurchaseSnapshot, editing: boolean, i18n: I18n) {
    const { t } = i18n
    let message = t('cards.purchaseUpdated')
    if (!editing) {
      const first = monthShort(purchase.invoice, i18n)
      message =
        purchase.installments === 1
          ? t('cards.purchaseSavedSingle', { month: first })
          : t('cards.purchaseSaved', { count: purchase.installments, first, last: monthShort(lastInvoice(purchase), i18n) })
    }
    toast(message, { action: { label: t('common.undo'), onClick: () => undoPurchase(before, t) } })
  },
  remove(purchase: CardPurchase, i18n: I18n) {
    const { t } = i18n
    try {
      const snap = actions.deletePurchase(purchase.id)
      toast(t('cards.purchaseDeleted', { name: purchase.counterparty }), { action: { label: t('common.undo'), onClick: () => undoPurchase(snap, t) } })
    } catch {
      toast.error(t('errors.notFound'))
    }
  },
  anticipate(purchase: CardPurchase, i18n: I18n) {
    const { t } = i18n
    try {
      const snap = actions.anticipatePurchase(purchase.id)
      toast(t('cards.anticipated', { name: purchase.counterparty }), { action: { label: t('common.undo'), onClick: () => undoPurchase(snap, t) } })
    } catch (err) {
      toast.error(err instanceof DataError && err.code === 'not-found' ? t('errors.notFound') : t('cards.anticipateFailed'))
    }
  },
}

/** Fatura da última parcela (sem antecipação). */
function lastInvoice(p: CardPurchase): MonthKey {
  return addMonths(p.invoice, p.installments - 1)
}

/** Por que o "Desfazer" da exclusão do cartão não deu: nome repetido, teto do cofre ou dados que mudaram. */
function restoreCardError(err: unknown, card: Card, t: I18n['t']): string {
  if (!(err instanceof DataError)) return t('cards.undoFailed')
  if (err.code === 'duplicate') return t('cards.undoDuplicate', { name: card.name })
  if (err.code !== 'limit') return t('cards.undoFailed')
  return err.field === 'cards' ? t('cards.cardLimit', { max: LIMITS.cards }) : t('cards.purchaseLimit', { max: LIMITS.purchases })
}

export const cardActions = {
  /**
   * Aviso de cartão salvo. Na edição que levou compras para outra fatura (ou parcelas para outro
   * dia ou banco), diz quantas compras mudaram de fatura e tem "Desfazer".
   */
  saved(edit: CardEdit | undefined, i18n: I18n) {
    const { t } = i18n
    if (!edit) {
      toast(t('cards.cardSaved'))
      return
    }
    const message = edit.moved ? t('cards.cardUpdatedMoved', { count: edit.moved }) : t('cards.cardUpdated')
    if (!edit.purchases.length && !edit.transactions.length) {
      toast(message)
      return
    }
    toast(message, {
      action: {
        label: t('common.undo'),
        onClick: () => {
          try {
            actions.restoreCardEdit(edit)
            toast(t('cards.undone'))
          } catch {
            toast.error(t('cards.undoFailed'))
          }
        },
      },
    })
  },
  remove(card: Card, i18n: I18n) {
    const { t } = i18n
    try {
      const deletion = actions.deleteCard(card.id)
      toast(t('cards.cardDeleted', { name: card.name }), {
        action: {
          label: t('common.undo'),
          onClick: () => {
            try {
              // Conta antes de desfazer: a compra com uma parcela mexida depois não volta, e o aviso diz isso.
              const left = purchasesLeftOut(getData(), deletion).size
              actions.restoreCard(deletion)
              toast(left ? t('cards.undoneLeftOut', { count: left }) : t('cards.undone'))
            } catch (err) {
              toast.error(restoreCardError(err, card, t))
            }
          },
        },
      })
    } catch {
      toast.error(t('errors.notFound'))
    }
  },
}

