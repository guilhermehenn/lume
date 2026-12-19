// Folha de cadastro e edição de cartão de crédito: nome, banco que paga a fatura, dias de fechamento
// e de vencimento, limite e cor. Fechar com algo preenchido pergunta antes de descartar.

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { LuTrash2 } from 'react-icons/lu'
import { closeCard, useCardSheet, type CardRequest } from '../../app/cardSheets'
import { PALETTE } from '../../data/catalog'
import { DataError, LIMITS } from '../../data/model'
import { actions, useData } from '../../data/store'
import type { Card, DataState } from '../../data/types'
import { useI18n } from '../../i18n'
import { MoneyField, Select } from '../../ui/inputs'
import { ColorPicker } from '../../ui/pickers'
import { Button, describedBy, Group, Row, TextField } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { bankOptions } from '../entry/options'
import { cardActions, CardIcon } from './describe'

interface Form {
  name: string
  bankId: string
  closingDay: string
  dueDay: string
  creditLimit: number
  color: string
}

type Field = 'name' | 'bankId' | 'closingDay' | 'dueDay'

function initialForm(data: DataState, card?: Card): Form {
  const bank = data.banks.find((b) => b.isPrimary) ?? data.banks[0]
  return {
    name: card?.name ?? '',
    bankId: card?.bankId ?? bank?.id ?? '',
    closingDay: card ? String(card.closingDay) : '',
    dueDay: card ? String(card.dueDay) : '',
    creditLimit: card?.creditLimit ?? 0,
    color: card?.color ?? bank?.color ?? PALETTE[data.cards.length % PALETTE.length],
  }
}

const day = (value: string) => value.replace(/\D/g, '').slice(0, 2)
const toDay = (value: string) => (/^\d{1,2}$/.test(value) && Number(value) >= 1 && Number(value) <= 31 ? Number(value) : Number.NaN)

export function CardSheet() {
  const sheet = useCardSheet()
  if (!sheet.request) return null
  return <CardForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

function CardForm({ request, open }: { request: CardRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const card = request.id ? data.cards.find((c) => c.id === request.id) : undefined
  const editing = Boolean(request.id)
  const [initial] = useState(() => initialForm(data, card))
  const [form, setForm] = useState(initial)
  const [colorTouched, setColorTouched] = useState(editing)
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** Já fechando: um segundo envio (clique duplo em Salvar) não grava de novo. */
  const leaving = useRef(false)
  const nameField = useMemo(() => ({ get current() { return document.getElementById('card-name') } }), [])
  const banks = useMemo(() => bankOptions(data), [data])
  const purchases = card ? data.purchases.filter((p) => p.cardId === card.id).length : 0
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const missing = editing && !card

  // Excluído em outra aba enquanto a folha estava aberta: avisa e fecha, como a folha da compra.
  // Antes, salvar aqui cadastrava um cartão novo, vazio, com o nome do excluído.
  useEffect(() => {
    if (!missing || !open || leaving.current) return
    leaving.current = true
    toast.error(t('errors.notFound'))
    closeCard()
  }, [missing, open, t])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }))
  }
  const requestClose = () => (dirty ? setConfirmDiscard(true) : closeCard())

  const chooseBank = (bankId: string) => {
    set('bankId', bankId)
    // A cor acompanha o banco até a pessoa escolher outra.
    const bank = data.banks.find((b) => b.id === bankId)
    if (bank && !colorTouched) setForm((f) => ({ ...f, bankId, color: bank.color }))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (leaving.current) return
    const found: Partial<Record<Field, string>> = {}
    if (!form.name.trim()) found.name = t('cards.errors.name')
    if (!form.bankId) found.bankId = t('cards.errors.bankId')
    if (Number.isNaN(toDay(form.closingDay))) found.closingDay = t('cards.errors.day')
    if (Number.isNaN(toDay(form.dueDay))) found.dueDay = t('cards.errors.day')
    if (Object.keys(found).length) {
      setErrors(found)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('#card-form [data-invalid] input, #card-form [data-invalid] button')?.focus())
      return
    }
    try {
      const { edit } = actions.saveCard({
        id: request.id,
        name: form.name,
        bankId: form.bankId,
        closingDay: toDay(form.closingDay),
        dueDay: toDay(form.dueDay),
        creditLimit: form.creditLimit || undefined,
        color: form.color,
      })
      leaving.current = true
      cardActions.saved(edit, i18n)
      closeCard()
    } catch (err) {
      if (err instanceof DataError && err.code === 'duplicate') setErrors({ name: t('cards.errors.duplicate') })
      else if (err instanceof DataError && err.code === 'limit') toast.error(t('cards.cardLimit', { max: LIMITS.cards }))
      else if (err instanceof DataError && err.code === 'not-found') {
        leaving.current = true
        toast.error(t('errors.notFound'))
        closeCard()
      } else toast.error(t('form.errors.generic'))
    }
  }

  const closing = toDay(form.closingDay)
  const due = toDay(form.dueDay)
  const daysHint = Number.isNaN(closing) || Number.isNaN(due) ? t('cards.daysHint') : t('cards.daysExample', { closing, due })

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        size="sm"
        title={editing ? t('cards.editCardTitle') : t('cards.newCardTitle')}
        closeLabel={t('common.close')}
        onSubmit={submit}
        initialFocus={editing ? undefined : nameField}
        footer={
          <>
            {editing && card && (
              <Button variant="ghost" className="text-expense" onClick={() => setConfirmDelete(true)}>
                <LuTrash2 className="size-4" aria-hidden />
                {t('common.delete')}
              </Button>
            )}
            <span className="flex-1" />
            <Button onClick={requestClose} className="max-sm:hidden">
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary">
              {editing ? t('common.saveChanges') : t('common.save')}
            </Button>
          </>
        }
      >
        <div id="card-form" className="space-y-5">
          <div className="flex justify-center py-1" aria-hidden>
            <CardIcon card={form} />
          </div>
          <Group>
            <Row label={t('common.name')} htmlFor="card-name" error={errors.name}>
              <TextField
                id="card-name"
                value={form.name}
                maxLength={LIMITS.name}
                placeholder={t('cards.namePlaceholder')}
                {...describedBy('card-name', { error: errors.name })}
                onChange={(e) => set('name', e.target.value)}
              />
            </Row>
            <Row label={t('cards.paidFrom')} htmlFor="card-bank" error={errors.bankId}>
              <Select id="card-bank" label={t('cards.paidFrom')} value={form.bankId || undefined} options={banks} placeholder={t('form.morePlaceholder')} invalid={Boolean(errors.bankId)} onChange={chooseBank} />
            </Row>
          </Group>
          <Group footer={errors.closingDay || errors.dueDay ? undefined : daysHint}>
            <Row label={t('cards.closingDay')} htmlFor="card-closing" error={errors.closingDay}>
              <TextField
                id="card-closing"
                inputMode="numeric"
                value={form.closingDay}
                placeholder="3"
                className="tabular"
                {...describedBy('card-closing', { error: errors.closingDay })}
                onChange={(e) => set('closingDay', day(e.target.value))}
              />
            </Row>
            <Row label={t('cards.dueDay')} htmlFor="card-due" error={errors.dueDay}>
              <TextField
                id="card-due"
                inputMode="numeric"
                value={form.dueDay}
                placeholder="10"
                className="tabular"
                {...describedBy('card-due', { error: errors.dueDay })}
                onChange={(e) => set('dueDay', day(e.target.value))}
              />
            </Row>
          </Group>
          <Group footer={t('cards.limitHint')}>
            <Row label={t('cards.limit')} htmlFor="card-limit">
              <MoneyField id="card-limit" label={t('cards.limit')} value={form.creditLimit} onChange={(v) => set('creditLimit', v)} format={(v) => i18n.money(v)} />
            </Row>
          </Group>
          <Group>
            <Row label={t('common.color')} stacked>
              <ColorPicker
                label={t('common.color')}
                value={form.color}
                onChange={(c) => {
                  setColorTouched(true)
                  set('color', c)
                }}
              />
            </Row>
          </Group>
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false)
          leaving.current = true
          if (card) cardActions.remove(card, i18n)
          closeCard()
        }}
        title={t('cards.deleteCardTitle', { name: card?.name ?? '' })}
        body={purchases ? t('cards.deleteCardBody', { count: purchases }) : t('cards.deleteCardEmpty')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          closeCard()
        }}
        title={editing ? t('form.discardEditTitle') : t('cards.discardCardTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}
