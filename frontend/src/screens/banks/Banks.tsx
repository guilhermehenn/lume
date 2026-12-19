// Bancos: saldo de hoje (e o previsto), lista com o principal e os mais usados primeiro, bancos
// sem uso recolhidos, busca sem acento ou pelo código, cadastro e exclusão com junção. A carteira
// (dinheiro em espécie) tem sacar, depositar e conferir; sem carteira, a tela oferece criar.

import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LuArrowDownToLine,
  LuArrowLeftRight,
  LuArrowUpFromLine,
  LuChevronDown,
  LuEllipsis,
  LuLandmark,
  LuListOrdered,
  LuPencil,
  LuPlus,
  LuScale,
  LuStar,
  LuTrash2,
  LuWallet,
} from 'react-icons/lu'
import { navigate } from '../../app/router'
import { openTransfer, openWalletCheck } from '../../app/transferSheets'
import { cn } from '../../lib/cn'
import { normalize } from '../../lib/text'
import { useToday } from '../../lib/useToday'
import { balanceOverview, bankUsageCounts } from '../../data/selectors'
import { DataError, LIMITS } from '../../data/model'
import { actions, useData } from '../../data/store'
import { isCash } from '../../data/transfers'
import type { Bank } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, BankAvatar, FitAmount, nameMinWidth } from '../../ui/display'
import { Badge, Button, Card, EmptyState, PageHeader, SearchField } from '../../ui/primitives'
import { toast } from '../../ui/toast'
import { BankSheet } from './BankSheet'
import { DeleteBankDialog } from './DeleteBankDialog'
import { isBankInUse, listBanks, splitByUse } from './list'

/** Número de cada abertura da folha (o relógio pode estar parado, então não serve de chave). */
let seq = 0
const nextSeq = () => ++seq

const menuPanel =
  'bg-popover z-[70] min-w-52 rounded-xl p-1 shadow-popover ring-1 ring-sep/60 [--anchor-gap:6px] origin-top-right transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=top]:origin-bottom-right'
const menuItem = 'flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-[15px] data-focus:bg-fill'

export function Banks() {
  const data = useData()
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [showUnused, setShowUnused] = useState(false)
  const [editing, setEditing] = useState<{ bank?: Bank; seq: number } | null>(null)
  const [deleting, setDeleting] = useState<Bank | null>(null)
  const { today } = useToday()
  // Mesmo saldo do Início: até hoje, com o previsto quando há lançamentos futuros.
  const overview = useMemo(() => balanceOverview(data, today), [data, today])
  const { transactions, investments, transfers } = data
  const usage = useMemo(() => bankUsageCounts({ transactions, investments, transfers }), [transactions, investments, transfers])
  const q = normalize(query.trim())
  const list = useMemo(() => listBanks(data.banks, usage, q), [data.banks, usage, q])
  const { used, unused } = useMemo(() => splitByUse(list, usage), [list, usage])
  const total = overview.total
  // Botão que some com o próprio clique ("Limpar busca" do aviso, "Adicionar a Carteira"): o foco
  // vai para a primeira linha da lista ou para a Carteira nova, e não para o corpo da página.
  const listRef = useRef<HTMLDivElement>(null)
  const focusNext = useRef<'first' | string | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = null
    const item = next === 'first' ? listRef.current?.querySelector('li') : listRef.current?.querySelector(`li[data-bank="${next}"]`)
    item?.querySelector<HTMLElement>('button')?.focus()
  })

  const togglePrimary = (bank: Bank) => {
    actions.setPrimaryBank(bank.isPrimary ? null : bank.id)
    if (!bank.isPrimary) toast(t('banks.primarySet', { name: bank.name }))
  }
  const row = (bank: Bank) => (
    <BankRow
      key={bank.id}
      bank={bank}
      balance={overview.byBank.get(bank.id) ?? 0}
      count={usage.get(bank.id) ?? 0}
      onEdit={() => setEditing({ bank, seq: nextSeq() })}
      onTogglePrimary={() => togglePrimary(bank)}
      onDelete={() => setDeleting(bank)}
    />
  )
  // Na busca, e num cofre sem nada em uso ainda, a lista vai inteira; senão, os sem uso ficam
  // recolhidos embaixo. A Carteira sem uso fica à vista, mas não conta como uso: num cofre novo, a
  // lista continua inteira.
  const flat = q !== '' || !used.some((b) => isBankInUse({ ...b, kind: 'other' }, usage.get(b.id) ?? 0))

  return (
    <div>
      <PageHeader
        title={t('banks.title')}
        subtitle={t('banks.subtitle')}
        actions={
          <>
            {data.banks.length > 1 && (
              <Button onClick={() => openTransfer()}>
                <LuArrowLeftRight className="size-4" aria-hidden />
                {t('transfers.add')}
              </Button>
            )}
            <Button variant="primary" onClick={() => setEditing({ seq: nextSeq() })}>
              <LuPlus className="size-4" aria-hidden />
              {t('banks.add')}
            </Button>
          </>
        }
      />

      {/* Cofre de antes da v1.3.0 (ou que excluiu a carteira): oferece criar, fora da busca. */}
      {data.banks.length > 0 && !q && !data.banks.some(isCash) && <WalletOffer onAdded={(bank) => (focusNext.current = bank.id)} />}

      <div className="fx-rise mb-4 flex flex-wrap items-center gap-3">
        {/* No celular o cartão vai de ponta a ponta e a letra do total diminui para caber (com
            valores enormes ele passava da tela); a partir do tablet, o cartão abraça o total. */}
        <Card className="flex items-center gap-4 px-6 py-3.5 max-sm:w-full">
          <div className="min-w-0 max-sm:flex-1">
            <p className="text-[13px] font-medium text-label-2">{t('home.totalBalance')}</p>
            <FitAmount
              cents={total}
              max="[--fit-max:24px]"
              wrapper="sm:[container-type:normal]"
              className={cn('font-semibold tracking-[-0.02em]', total < 0 && 'text-expense')}
            />
            {overview.futureCount > 0 && overview.projected !== total && (
              <p className="text-[12.5px] text-label-2">
                {t('home.projected')} <Amount cents={overview.projected} className={cn('font-semibold text-label', overview.projected < 0 && 'text-expense')} />
              </p>
            )}
          </div>
        </Card>
        {/* Sem nenhum banco, não há o que buscar: fica só o "Novo banco" do aviso. */}
        {data.banks.length > 0 && <SearchField value={query} onChange={setQuery} placeholder={t('banks.searchPlaceholder')} className="ml-auto w-full sm:w-64" />}
      </div>

      {list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<LuLandmark />}
            title={q ? t('common.noResults') : t('banks.empty')}
            action={
              q ? (
                <Button
                  onClick={() => {
                    focusNext.current = 'first'
                    setQuery('')
                  }}
                >
                  {t('banks.clearSearch')}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => setEditing({ seq: nextSeq() })}>
                  <LuPlus className="size-4" aria-hidden />
                  {t('banks.add')}
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <div ref={listRef}>
          {flat ? (
            <section className="fx-rise" aria-label={t('banks.title')}>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-sep/50">{list.map(row)}</ul>
              </Card>
            </section>
          ) : (
            <div className="space-y-5">
              <section className="fx-rise" aria-labelledby="banks-used">
                <h2 id="banks-used" className="mb-2 px-1 text-[13px] font-medium tracking-wide text-label-2 uppercase">
                  {t('banks.inUseTitle')}
                </h2>
                <Card className="overflow-hidden">
                  <ul className="divide-y divide-sep/50">{used.map(row)}</ul>
                </Card>
              </section>
              {unused.length > 0 && (
                <section className="fx-rise" aria-labelledby={showUnused ? 'banks-unused' : undefined}>
                  <button
                    type="button"
                    aria-expanded={showUnused}
                    aria-controls="banks-unused-list"
                    onClick={() => setShowUnused((v) => !v)}
                    // Área de toque de 28 px sem mudar o desenho.
                    className="-my-1 mb-1 flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13.5px] font-medium text-accent hover:underline"
                  >
                    <LuChevronDown className={cn('size-4 transition-transform duration-300 ease-apple', showUnused && 'rotate-180')} aria-hidden />
                    {showUnused ? t('banks.hideUnused') : t('banks.showUnused', { count: unused.length })}
                  </button>
                  {showUnused && (
                    <div id="banks-unused-list" className="fx-fade">
                      <h2 id="banks-unused" className="sr-only">
                        {t('banks.unusedTitle')}
                      </h2>
                      <Card className="overflow-hidden bg-surface/60">
                        <ul className="divide-y divide-sep/50">{unused.map(row)}</ul>
                      </Card>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* Fecha só esta folha: outra aberta logo depois de salvar (antes do fim da animação) continua aberta. */}
      {editing && <BankSheet key={editing.seq} bank={editing.bank} onClose={() => setEditing((e) => (e?.seq === editing.seq ? null : e))} onDelete={(b) => setDeleting(b)} />}
      <DeleteBankDialog
        bank={deleting}
        count={deleting ? (usage.get(deleting.id) ?? 0) : 0}
        fromSheet={Boolean(deleting && editing?.bank?.id === deleting.id)}
        onClose={() => setDeleting(null)}
        onDeleted={() => setEditing(null)}
      />
    </div>
  )
}

function WalletOffer({ onAdded }: { onAdded: (bank: Bank) => void }) {
  const { t } = useI18n()
  const add = () => {
    try {
      const bank = actions.addWallet()
      onAdded(bank)
      toast(t('wallet.added', { name: bank.name }))
    } catch (err) {
      // No teto de bancos, o mesmo aviso da folha (antes, "Não deu para salvar").
      toast.error(err instanceof DataError && err.code === 'limit' ? t('banks.limit', { max: LIMITS.banks }) : t('form.errors.generic'))
    }
  }
  return (
    <Card className="fx-rise mb-4 flex flex-wrap items-center gap-4 px-5 py-4" data-testid="wallet-offer">
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-fill-2 text-label-2">
        <LuWallet className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[15.5px] font-semibold text-label">{t('wallet.offerTitle')}</p>
        <p className="text-[13.5px] text-label-2">{t('wallet.offerBody')}</p>
      </div>
      <Button variant="primary" onClick={add}>
        <LuPlus className="size-4" aria-hidden />
        {t('wallet.add')}
      </Button>
    </Card>
  )
}

function BankRow({
  bank,
  balance,
  count,
  onEdit,
  onTogglePrimary,
  onDelete,
}: {
  bank: Bank
  balance: number
  count: number
  onEdit: () => void
  onTogglePrimary: () => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const usageText = count ? t('banks.usage', { count }) : t('banks.noUsage')
  // A linha de baixo (no celular, só o uso) também conta: "2 lançamentos" não vira "2 lan…".
  const minWidth = Math.max(nameMinWidth(bank.name, 15.5) + (bank.isPrimary ? 32 : 0), nameMinWidth(usageText, 13))
  return (
    <li data-bank={bank.id} className="fx-rise group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-fill-2/60">
      {/* O nome pede a largura que o deixa inteiro em duas linhas (com o selo de principal): se o
          saldo não deixa (celular com saldos de centenas de milhares, ou no teto), o saldo desce para
          a linha de baixo. Antes, a 320 px, o nome virava "N…" e, no teto, o saldo passava por cima
          do "…". Nunca mais que o espaço ao lado do avatar (40 px e o espaço de 12 px). */}
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-left">
        <BankAvatar name={bank.name} color={bank.color} />
        <span className="min-w-0 flex-1" style={{ minWidth: `min(100% - 3.25rem, ${minWidth}px)` }}>
          <span className="flex min-w-0 items-center gap-2">
            {/* No celular, o nome pode ocupar duas linhas, para "XP Investimentos" não virar "XP Investime…". */}
            {/* title: um nome que não cabe em duas linhas (até 60 caracteres) aparece inteiro com o mouse em cima. */}
            <span title={bank.name} className="truncate text-[15.5px] font-medium max-sm:line-clamp-2 max-sm:break-words max-sm:whitespace-normal">
              {bank.name}
            </span>
            {bank.isPrimary && (
              // No celular, só a estrela: o nome do banco não pode sumir atrás do selo.
              <Badge className="shrink-0 bg-gold/15 text-gold-strong">
                <LuStar className="size-3 fill-current" aria-hidden />
                <span className="max-sm:sr-only">{t('banks.primary')}</span>
              </Badge>
            )}
          </span>
          {/* No celular cabe só o uso (o que mais importa); tipo e código aparecem a partir do tablet. */}
          <span className="block truncate text-[13px] text-label-2">
            <span className="max-sm:hidden">{t(`bankKinds.${bank.kind}`)} · </span>
            {usageText}
            {bank.code && <span className="max-sm:hidden"> · {t('banks.codeShort', { code: bank.code })}</span>}
          </span>
        </span>
        <Amount cents={balance} className={cn('ml-auto shrink-0 text-[15.5px] font-semibold', balance < 0 && 'text-expense', balance === 0 && 'text-label-2')} />
      </button>
      <Menu>
        <MenuButton
          className="grid size-8 shrink-0 place-items-center rounded-full text-label-2 transition-colors hover:bg-fill hover:text-label data-open:bg-fill"
          // Com o nome do banco: na lista de botões do leitor de tela, cada "Mais opções" diz de qual é.
          aria-label={t('banks.moreFor', { name: bank.name })}
        >
          <LuEllipsis className="size-4" aria-hidden />
        </MenuButton>
        <MenuItems anchor="bottom end" transition className={menuPanel}>
          <MenuItem>
            <button type="button" className={menuItem} onClick={onEdit}>
              <LuPencil className="size-4" aria-hidden />
              {t('common.edit')}
            </button>
          </MenuItem>
          {isCash(bank) ? (
            <>
              <MenuItem>
                <button type="button" className={menuItem} onClick={() => openTransfer({ toBankId: bank.id })}>
                  <LuArrowDownToLine className="size-4" aria-hidden />
                  {t('wallet.withdraw')}
                </button>
              </MenuItem>
              <MenuItem>
                <button type="button" className={menuItem} onClick={() => openTransfer({ fromBankId: bank.id })}>
                  <LuArrowUpFromLine className="size-4" aria-hidden />
                  {t('wallet.deposit')}
                </button>
              </MenuItem>
              <MenuItem>
                <button type="button" className={menuItem} onClick={() => openWalletCheck({ bankId: bank.id })}>
                  <LuScale className="size-4" aria-hidden />
                  {t('wallet.check')}
                </button>
              </MenuItem>
            </>
          ) : (
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => openTransfer({ fromBankId: bank.id })}>
                <LuArrowLeftRight className="size-4" aria-hidden />
                {t('transfers.add')}
              </button>
            </MenuItem>
          )}
          {count > 0 && (
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => navigate('/transactions', { bank: bank.id })}>
                <LuListOrdered className="size-4" aria-hidden />
                {t('banks.viewEntries')}
              </button>
            </MenuItem>
          )}
          <MenuItem>
            <button type="button" className={menuItem} onClick={onTogglePrimary}>
              <LuStar className="size-4" aria-hidden />
              {bank.isPrimary ? t('banks.unsetPrimary') : t('banks.setPrimary')}
            </button>
          </MenuItem>
          <MenuItem>
            <button type="button" className={cn(menuItem, 'text-expense data-focus:bg-expense/15')} onClick={onDelete}>
              <LuTrash2 className="size-4" aria-hidden />
              {t('common.delete')}
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>
    </li>
  )
}
