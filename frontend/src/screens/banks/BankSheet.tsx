// Folha de cadastro e edição de banco: nome (sem repetir outro), tipo, código COMPE, saldo
// inicial, principal e cor. Fechar com algo preenchido pergunta antes de descartar.

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { LuTrash2 } from 'react-icons/lu'
import { PALETTE } from '../../data/catalog'
import { BANK_KINDS, DataError, LIMITS, type BankInput } from '../../data/model'
import { actions, useData } from '../../data/store'
import type { Bank } from '../../data/types'
import { useI18n } from '../../i18n'
import { BankAvatar } from '../../ui/display'
import { MoneyField, Select } from '../../ui/inputs'
import { ColorPicker } from '../../ui/pickers'
import { Button, Group, Row, Switch, TextField } from '../../ui/primitives'
import { ConfirmDialog, Sheet } from '../../ui/Sheet'
import { toast } from '../../ui/toast'

export function BankSheet({ bank, onClose, onDelete }: { bank?: Bank; onClose: () => void; onDelete: (bank: Bank) => void }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const [open, setOpen] = useState(true)
  const [initial] = useState<BankInput>(() => ({
    name: bank?.name ?? '',
    code: bank?.code ?? '',
    kind: bank?.kind ?? 'checking',
    color: bank?.color ?? PALETTE[data.banks.length % PALETTE.length],
    initialBalance: bank?.initialBalance ?? 0,
    isPrimary: bank?.isPrimary ?? data.banks.length === 0,
  }))
  const [form, setForm] = useState<BankInput>(initial)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  /** Já fechando: um segundo envio (clique duplo em Salvar) não grava de novo. */
  const leaving = useRef(false)
  const nameField = useMemo(() => ({ get current() { return document.getElementById('bank-name') } }), [])
  const changedKeys = (Object.keys(initial) as (keyof BankInput)[]).filter((k) => form[k] !== initial[k])
  const dirty = changedKeys.length > 0
  const cash = form.kind === 'cash'
  // O banco como está agora: outra aba pode tê-lo mudado (ou excluído) depois que a folha abriu.
  const current = bank ? data.banks.find((b) => b.id === bank.id) : undefined
  const missing = Boolean(bank) && !current

  const close = () => {
    setOpen(false)
    window.setTimeout(onClose, 280)
  }

  // Excluído em outra aba com a folha aberta: avisa e fecha, junto com a pergunta de descartar.
  // Antes, a folha ficava, e Salvar dizia "Não deu para salvar. Confira os campos.".
  useEffect(() => {
    if (!missing || !open || leaving.current) return
    leaving.current = true
    setConfirmDiscard(false)
    toast.error(t('errors.notFound'))
    close()
  }, [missing, open, t])
  const requestClose = () => (dirty ? setConfirmDiscard(true) : close())
  const set = <K extends keyof BankInput>(key: K, value: BankInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (leaving.current) return
    try {
      // Só o que a pessoa mudou aqui vai sobre o banco como está agora. Antes, a folha gravava todos
      // os campos de quando abriu: uma junção feita na outra aba (saldo inicial somado, principal)
      // sumia ao salvar só o nome, e o saldo total mudava.
      const base: BankInput = current
        ? { name: current.name, code: current.code ?? '', kind: current.kind, color: current.color, initialBalance: current.initialBalance, isPrimary: current.isPrimary }
        : form
      const changes = Object.fromEntries(changedKeys.map((k) => [k, form[k]])) as Partial<BankInput>
      actions.saveBank({ ...base, ...changes, id: bank?.id })
      leaving.current = true
      toast(t('banks.saved'))
      close()
    } catch (err) {
      if (err instanceof DataError && err.code === 'not-found') {
        leaving.current = true
        toast.error(t('errors.notFound'))
        close()
        return
      }
      if (err instanceof DataError && err.code === 'duplicate') setError(t('banks.duplicate'))
      else if (err instanceof DataError && err.field === 'name') setError(t('form.errors.name'))
      else if (err instanceof DataError && err.code === 'limit') toast.error(t('banks.limit', { max: LIMITS.banks }))
      else toast.error(t('form.errors.generic'))
      if (err instanceof DataError && err.field === 'name') document.getElementById('bank-name')?.focus()
    }
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        size="sm"
        title={bank ? t('banks.editTitle') : t('banks.newTitle')}
        closeLabel={t('common.close')}
        onSubmit={submit}
        initialFocus={bank ? undefined : nameField}
        footer={
          <>
            {bank && (
              <Button variant="ghost" className="text-expense" onClick={() => onDelete(bank)}>
                <LuTrash2 className="size-4" aria-hidden />
                {t('common.delete')}
              </Button>
            )}
            <span className="flex-1" />
            <Button onClick={requestClose}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary">
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="flex justify-center py-2" aria-hidden>
            <div className="fx-pop">
              <BankAvatar name={form.name || '?'} color={form.color} size="lg" />
            </div>
          </div>
          <Group>
            <Row label={t('common.name')} htmlFor="bank-name" error={error ?? undefined}>
              <TextField
                id="bank-name"
                value={form.name}
                maxLength={LIMITS.name}
                placeholder={t('banks.namePlaceholder')}
                aria-invalid={error ? true : undefined}
                onChange={(e) => {
                  set('name', e.target.value)
                  setError(null)
                }}
              />
            </Row>
            <Row label={t('banks.kind')} htmlFor="bank-kind">
              <Select
                id="bank-kind"
                label={t('banks.kind')}
                value={form.kind}
                options={BANK_KINDS.map((k) => ({ value: k, label: t(`bankKinds.${k}`) }))}
                placeholder={t('form.morePlaceholder')}
                onChange={(v) => set('kind', v)}
              />
            </Row>
            {/* Dinheiro em espécie não tem código de banco. */}
            {!cash && (
              <Row label={t('banks.code')} htmlFor="bank-code" hint={t('banks.codeHint')}>
                <TextField
                  id="bank-code"
                  inputMode="numeric"
                  value={form.code ?? ''}
                  placeholder="000"
                  // Sem maxLength: ele cortava o texto colado antes de tirar o que não é dígito
                  // (" 341" virava "34", e "034" ao sair; "Banco 033" ficava vazio).
                  onChange={(e) => set('code', e.target.value.replace(/\D/g, '').slice(0, 3))}
                  onBlur={() => form.code && set('code', form.code.padStart(3, '0'))}
                  className="tabular"
                />
              </Row>
            )}
          </Group>
          <Group footer={t('banks.initialBalanceHint')}>
            <Row label={t('banks.initialBalance')} htmlFor="bank-initial">
              <MoneyField id="bank-initial" value={form.initialBalance} allowNegative onChange={(v) => set('initialBalance', v)} format={(v) => i18n.money(v)} />
            </Row>
          </Group>
          <Group footer={t('banks.primaryHint')}>
            <Row label={t('banks.primary')} htmlFor="bank-primary">
              <Switch id="bank-primary" label={t('banks.primary')} checked={form.isPrimary} onChange={(v) => set('isPrimary', v)} />
            </Row>
          </Group>
          <Group>
            <Row label={t('common.color')} stacked>
              <ColorPicker label={t('common.color')} value={form.color} onChange={(c) => set('color', c)} />
            </Row>
          </Group>
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false)
          close()
        }}
        title={bank ? t('form.discardEditTitle') : t('banks.discardNewTitle')}
        body={t('form.discardBody')}
        confirmLabel={t('form.discard')}
        cancelLabel={t('form.keepEditing')}
      />
    </>
  )
}
