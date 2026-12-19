// Conferir o dinheiro da carteira: a pessoa conta o que tem, e a diferença para o saldo do Lume
// vira um lançamento no dinheiro (faltou: "gasto sem anotar"; sobrou: "dinheiro sem anotar"),
// com "Desfazer". Quem gasta em dinheiro raramente anota tudo: assim o saldo volta a bater.

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { closeWalletCheck, useWalletCheckSheet, type WalletCheckRequest } from '../../app/transferSheets'
import { cn } from '../../lib/cn'
import { todayISO } from '../../lib/dates'
import { useToday } from '../../lib/useToday'
import { DataError, LIMITS } from '../../data/model'
import { balanceOverview } from '../../data/selectors'
import { actions, useData } from '../../data/store'
import { isCash, leftoverCategory } from '../../data/transfers'
import type { Kind } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, MASK, useHidden } from '../../ui/display'
import { AmountInput, Select } from '../../ui/inputs'
import { Button, Group, Row } from '../../ui/primitives'
import { Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'
import { categoryOptions } from '../entry/options'

export function WalletCheckSheet() {
  const sheet = useWalletCheckSheet()
  if (!sheet.request) return null
  return <WalletCheckForm key={sheet.seq} request={sheet.request} open={sheet.open} />
}

function WalletCheckForm({ request, open }: { request: WalletCheckRequest; open: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const { today } = useToday()
  const bank = data.banks.find((b) => b.id === request.bankId)
  const balance = useMemo(() => balanceOverview(data, today).byBank.get(request.bankId) ?? 0, [data, today, request.bankId])
  const [counted, setCounted] = useState(0)
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState<string>()
  const [picked, setPicked] = useState<{ kind: Kind; id: string } | null>(null)
  const closing = useRef(false)
  const field = useMemo(() => ({ get current() { return document.getElementById('wallet-counted') } }), [])

  const difference = touched ? counted - balance : 0
  const kind: Kind = difference < 0 ? 'expense' : 'income'
  const categories = useMemo(() => categoryOptions(data, kind, i18n), [data, kind, i18n])
  // A categoria escolhida vale enquanto a diferença for do mesmo lado; senão, a sugerida.
  const categoryId = picked?.kind === kind ? picked.id : leftoverCategory(data, kind)
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))

  // A carteira saiu (outra aba) ou deixou de ser de dinheiro: avisa e fecha.
  useEffect(() => {
    if ((bank && isCash(bank)) || !open || closing.current) return
    closing.current = true
    toast.error(t('errors.notFound'))
    closeWalletCheck()
  }, [bank, open, t])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (closing.current || !bank) return
    if (!touched) {
      setError(t('wallet.countedRequired'))
      document.getElementById('wallet-counted')?.focus()
      return
    }
    if (difference === 0) {
      closing.current = true
      toast(t('wallet.savedSame'))
      closeWalletCheck()
      return
    }
    if (!categoryId) {
      toast.error(t('form.errors.categoryId'))
      return
    }
    try {
      const tx = actions.checkWallet({
        bankId: bank.id,
        counted,
        balance,
        categoryId,
        date: todayISO(),
        counterparty: t(difference < 0 ? 'wallet.missingName' : 'wallet.extraName'),
        note: t('wallet.note'),
      })
      closing.current = true
      if (tx) {
        // Os dois textos: o aviso mostra o que vale na hora, também se "Ocultar valores" mudar depois.
        const text = (amount: string) => t(difference < 0 ? 'wallet.savedMissing' : 'wallet.savedExtra', { amount })
        toast(text(i18n.money(Math.abs(difference))), {
          masked: text(MASK),
          action: {
            label: t('common.undo'),
            onClick: () => {
              try {
                actions.deleteTransaction(tx.id)
                toast(t('transfers.undone'))
              } catch {
                toast.error(t('transfers.undoFailed'))
              }
            },
          },
        })
      }
      closeWalletCheck()
    } catch (err) {
      const code = err instanceof DataError ? err.code : undefined
      toast.error(code === 'not-found' ? t('errors.notFound') : code === 'limit' ? t('transactions.limit', { max: LIMITS.transactions }) : t('form.errors.generic'))
    }
  }

  return (
    <Sheet
      open={open}
      onClose={() => closeWalletCheck()}
      title={t('wallet.checkTitle', { name: bank?.name ?? '' })}
      closeLabel={t('common.close')}
      onSubmit={submit}
      initialFocus={field}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={() => closeWalletCheck()} className="max-sm:hidden">
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary">
            {touched && difference !== 0 ? t('wallet.record') : t('wallet.done')}
          </Button>
        </>
      }
    >
      <div className="space-y-5" data-testid="wallet-check">
        <div className={cn('rounded-2xl px-2 pt-3 pb-2', error && 'fx-shake')} data-invalid={error ? '' : undefined}>
          <label htmlFor="wallet-counted" className="mb-1 block text-center text-[13px] font-medium text-label-2">
            {t('wallet.countedLabel')}
          </label>
          <AmountInput
            id="wallet-counted"
            label={t('wallet.countedLabel')}
            value={counted}
            onChange={(v) => {
              setCounted(v)
              setTouched(true)
              setError(undefined)
            }}
            format={(v) => i18n.money(v)}
            autoFocus
            invalid={Boolean(error)}
          />
          {error ? (
            <p className="mt-1 text-center text-[13px] font-medium text-expense" role="alert">
              {error}
            </p>
          ) : (
            <p className="mt-1 text-center text-[13px] text-label-2" data-testid="wallet-in-lume">
              {t('wallet.inLume')} <Amount cents={balance} className={cn('font-semibold text-label', balance < 0 && 'text-expense')} />
            </p>
          )}
        </div>

        {touched && (
          <p
            className={cn('rounded-xl px-4 py-3 text-[14px]', difference === 0 ? 'bg-income/10 text-label' : 'bg-fill-2 text-label')}
            data-testid="wallet-difference"
            role="status"
          >
            {difference === 0
              ? t('wallet.same')
              : t(difference < 0 ? 'wallet.missing' : 'wallet.extra', { amount: money(Math.abs(difference)) })}
          </p>
        )}

        {touched && difference !== 0 && (
          <Group footer={t('wallet.categoryHint')}>
            <Row label={t('form.category')} htmlFor="wallet-category">
              <Select
                id="wallet-category"
                label={t('form.category')}
                value={categoryId}
                options={categories}
                placeholder={t('form.morePlaceholder')}
                onChange={(id) => setPicked({ kind, id })}
              />
            </Row>
          </Group>
        )}
      </div>
    </Sheet>
  )
}
