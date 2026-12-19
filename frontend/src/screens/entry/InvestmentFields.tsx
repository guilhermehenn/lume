// Campos do investimento: tipo, instituição, data e os detalhes que o tipo pede (com o código
// sugerido da ficha Bens e Direitos do IRPF).

import { useMemo } from 'react'
import { LuInfo } from 'react-icons/lu'
import { INVESTMENT_TYPE_MAP, INVESTMENT_TYPES, irpfCode, positionKey, type InvestmentField } from '../../data/investments'
import { LIMITS, resolveAsset } from '../../data/model'
import { heldPosition } from '../../data/selectors'
import type { CryptoClass, DataState, EarningKind, FundClass, Indexer, PensionPlan, TreasuryTitle } from '../../data/types'
import { useI18n } from '../../i18n'
import { isEntryDate } from '../../lib/dates'
import { CategoryIcon, MASK, useHidden } from '../../ui/display'
import { Icon } from '../../ui/icons'
import { Autocomplete, CnpjField, DateField, DecimalField, MoneyField, Select, type SelectOption } from '../../ui/inputs'
import { Badge, Button, describedBy, Group, Row, Segmented, Switch, TextField } from '../../ui/primitives'
import { computedTotal, type InvForm } from './investmentForm'
import { EntryDateRow } from './EntryDateRow'

export type Errors = Partial<Record<string, string>>

export function InvestmentFields({
  data,
  form,
  errors,
  set,
  banks,
  date,
  setDate,
  onUseComputed,
  amount,
  editingId,
}: {
  data: DataState
  form: InvForm
  errors: Errors
  set: <K extends keyof InvForm>(key: K, value: InvForm[K]) => void
  banks: SelectOption<string>[]
  date: string
  setDate: (value: string) => void
  onUseComputed: (value: number) => void
  amount: number
  /** Operação em edição: não conta na quantidade em carteira. */
  editingId?: string
}) {
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  // Com "Ocultar valores", o que vem do cofre (quanto havia em carteira) e a conta da quantidade
  // pelo preço somem, como nas outras folhas. O valor que a pessoa digita continua à vista.
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  const quantity = (value: number) => (hidden ? MASK : i18n.number(value, 8))
  const meta = INVESTMENT_TYPE_MAP[form.type]
  const earning = form.operation === 'earning'
  const has = (field: InvestmentField) => meta.fields.includes(field) && !(earning && (field === 'quantity' || field === 'unitPrice' || field === 'fees'))

  const typeOptions = INVESTMENT_TYPES.map((x) => ({
    value: x.id,
    label: t(`investmentTypes.${x.id}`),
    hint: t(`tax.${x.tax}`),
    icon: <CategoryIcon icon={x.icon} color={x.color} size="sm" />,
  }))
  const assetSuggestions = useMemo(() => {
    const set = new Set<string>()
    for (const i of data.investments) if (i.type === form.type) set.add(i.asset)
    return [...set].sort()
  }, [data.investments, form.type])

  // Resgate: o que havia em carteira na data (sem a própria operação).
  // Só refeito quando muda o ativo, a data ou a operação: digitar a quantidade ou o preço não
  // percorre de novo as operações do cofre a cada tecla.
  const { operation, type, bankId, asset: typedAsset, treasuryTitle, maturity, issuer, plan } = form
  const position = useMemo(() => {
    if (operation !== 'redemption' || !bankId) return null
    const bank = data.banks.find((b) => b.id === bankId)
    // Vencimento pela metade (digitando) conta como sem vencimento, como antes: o texto não vira nome de título.
    const asset = resolveAsset({ type, asset: typedAsset ?? '', treasuryTitle, maturity: isEntryDate(maturity) ? maturity : '', issuer, plan }, bank?.name ?? '')
    if (!asset) return null
    return heldPosition(data, positionKey({ type, asset, bankId }), isEntryDate(date) ? date : '', editingId) ?? null
  }, [data, operation, type, bankId, typedAsset, treasuryTitle, maturity, issuer, plan, date, editingId])
  // A quantidade, nos tipos por quantidade (sempre) e nos fundos com as cotas anotadas. Nos
  // outros, o custo: no resgate de um CDB, o que passar dele é ganho.
  const held =
    form.operation !== 'redemption' ? null : meta.quantityBased ? (position?.quantity ?? 0) : position?.averagePrice != null ? position.quantity : null
  const heldCost = form.operation === 'redemption' && held === null && position && position.cost > 0 ? position.cost : null
  const oversold = held !== null && form.quantity !== undefined && form.quantity > held
  const heldHint =
    held === null ? undefined : (
      // role=status: o aviso de que passou do que havia é lido assim que aparece.
      <span role="status" className={oversold ? 'font-medium text-warn' : undefined}>
        {oversold ? t('form.heldExceeded', { quantity: quantity(held) }) : t('form.held', { quantity: quantity(held) })}
      </span>
    )

  const computed = computedTotal(form)
  const code = irpfCode(form)
  const cnpjLabel = form.type === 'pension' ? t('form.cnpjInsurer') : ['fund', 'fii', 'fiagro'].includes(form.type) ? t('form.cnpjFund') : t('form.cnpjIssuer')
  const quantityLabel = form.type === 'gold' ? t('form.quantityGrams') : form.type === 'fund' ? t('form.quantityShares') : t('form.quantity')
  const err = (field: string) => errors[field]
  /** O erro (ou a dica) da linha, lido pelo leitor de tela junto com o campo. */
  const described = (id: string, field: string, hint?: unknown) => describedBy(id, { error: err(field), hint })['aria-describedby']

  return (
    <>
      <Group>
        <Row label={t('form.investmentType')} htmlFor="inv-type">
          <Select id="inv-type" label={t('form.investmentType')} value={form.type} options={typeOptions} placeholder={t('form.morePlaceholder')} onChange={(v) => set('type', v)} />
        </Row>
        <Row
          label={t('form.institution')}
          htmlFor="inv-bank"
          error={err('bankId')}
          hint={heldCost === null ? undefined : t('form.heldCost', { value: money(heldCost) })}
        >
          <Select
            id="inv-bank"
            label={t('form.institution')}
            value={form.bankId}
            options={banks}
            placeholder={t('form.morePlaceholder')}
            invalid={Boolean(err('bankId'))}
            aria-describedby={described('inv-bank', 'bankId', heldCost !== null)}
            onChange={(v) => set('bankId', v)}
          />
        </Row>
        <EntryDateRow id="inv-date" value={date} onChange={setDate} error={err('date')} />
      </Group>

      {(meta.fields.length > 0 || earning) && (
        <Group title={t('form.details')}>
          {has('treasuryTitle') && (
            <Row label={t('form.treasuryTitle')} htmlFor="inv-treasury" error={err('treasuryTitle')}>
              <Select
                id="inv-treasury"
                label={t('form.treasuryTitle')}
                value={form.treasuryTitle}
                invalid={Boolean(err('treasuryTitle'))}
                aria-describedby={described('inv-treasury', 'treasuryTitle')}
                options={(['selic', 'ipca', 'prefixed', 'renda', 'educa'] as TreasuryTitle[]).map((x) => ({ value: x, label: t(`treasuryTitles.${x}`) }))}
                placeholder={t('form.morePlaceholder')}
                onChange={(v) => set('treasuryTitle', v)}
              />
            </Row>
          )}
          {has('asset') && (
            <Row label={t(`form.assetLabels.${meta.assetLabel}`)} htmlFor="inv-asset" error={err('asset')}>
              <Autocomplete
                id="inv-asset"
                value={form.asset}
                onChange={(v) => set('asset', v)}
                suggestions={assetSuggestions}
                placeholder={t(`form.assetPlaceholders.${meta.assetLabel}`)}
                maxLength={LIMITS.asset}
                uppercase={meta.assetLabel === 'ticker' || meta.assetLabel === 'crypto'}
                invalid={Boolean(err('asset'))}
                aria-describedby={described('inv-asset', 'asset')}
              />
            </Row>
          )}
          {has('issuer') && (
            <Row label={t('form.issuer')} htmlFor="inv-issuer">
              <TextField id="inv-issuer" value={form.issuer} maxLength={LIMITS.asset} placeholder={t('form.issuerPlaceholder')} onChange={(e) => set('issuer', e.target.value)} />
            </Row>
          )}
          {has('issuerCnpj') && (
            <Row label={cnpjLabel} htmlFor="inv-cnpj" error={err('issuerCnpj')}>
              <CnpjField
                id="inv-cnpj"
                value={form.issuerCnpj}
                invalid={Boolean(err('issuerCnpj'))}
                aria-describedby={described('inv-cnpj', 'issuerCnpj')}
                onChange={(v) => set('issuerCnpj', v)}
              />
            </Row>
          )}
          {has('indexer') && (
            <Row label={t('form.indexer')} htmlFor="inv-indexer">
              <Select
                id="inv-indexer"
                label={t('form.indexer')}
                value={form.indexer}
                options={(['cdi', 'ipca', 'prefixed', 'selic', 'other'] as Indexer[]).map((x) => ({ value: x, label: t(`indexers.${x}`) }))}
                placeholder={t('form.morePlaceholder')}
                onChange={(v) => set('indexer', v)}
              />
            </Row>
          )}
          {has('rate') && (
            <Row label={t('form.rate')} htmlFor="inv-rate">
              <TextField id="inv-rate" value={form.rate} maxLength={30} placeholder={t('form.ratePlaceholder')} onChange={(e) => set('rate', e.target.value)} />
            </Row>
          )}
          {has('maturity') && (
            <Row label={t('form.maturity')} htmlFor="inv-maturity" error={err('maturity')}>
              <DateField
                id="inv-maturity"
                label={t('form.maturity')}
                value={form.maturity}
                invalid={Boolean(err('maturity'))}
                aria-describedby={described('inv-maturity', 'maturity')}
                onChange={(v) => set('maturity', v)}
              />
            </Row>
          )}
          {has('fundClass') && (
            <Row label={t('form.fundClass')} htmlFor="inv-fundclass">
              <Select
                id="inv-fundclass"
                label={t('form.fundClass')}
                value={form.fundClass}
                options={(['fixed', 'multi', 'equity'] as FundClass[]).map((x) => ({ value: x, label: t(`fundClasses.${x}`) }))}
                placeholder={t('form.morePlaceholder')}
                onChange={(v) => set('fundClass', v)}
              />
            </Row>
          )}
          {has('plan') && (
            <Row label={t('form.plan')}>
              <Segmented
                size="sm"
                className="w-40"
                label={t('form.plan')}
                value={form.plan ?? ('' as PensionPlan)}
                options={(['pgbl', 'vgbl'] as PensionPlan[]).map((x) => ({ value: x, label: t(`plans.${x}`) }))}
                onChange={(v) => set('plan', v)}
              />
            </Row>
          )}
          {has('cryptoClass') && (
            <Row label={t('form.cryptoClass')} htmlFor="inv-crypto">
              <Select
                id="inv-crypto"
                label={t('form.cryptoClass')}
                value={form.cryptoClass}
                options={(['bitcoin', 'altcoin', 'stablecoin'] as CryptoClass[]).map((x) => ({ value: x, label: t(`cryptoClasses.${x}`) }))}
                placeholder={t('form.morePlaceholder')}
                onChange={(v) => set('cryptoClass', v)}
              />
            </Row>
          )}
          {has('quantity') && (
            <Row label={quantityLabel} htmlFor="inv-qty" error={err('quantity')} hint={heldHint}>
              <DecimalField
                id="inv-qty"
                value={form.quantity}
                invalid={Boolean(err('quantity'))}
                aria-describedby={described('inv-qty', 'quantity', held !== null)}
                max={LIMITS.maxQuantity}
                onChange={(v) => set('quantity', v)}
                format={(v) => i18n.number(v, 8)}
              />
            </Row>
          )}
          {has('unitPrice') && (
            <Row label={t('form.unitPrice')} htmlFor="inv-price">
              <MoneyField id="inv-price" value={form.unitPrice} onChange={(v) => set('unitPrice', v)} format={(v) => i18n.money(v)} />
            </Row>
          )}
          {has('fees') && (
            <Row label={t('form.fees')} htmlFor="inv-fees" error={err('fees')}>
              <MoneyField
                id="inv-fees"
                value={form.fees}
                invalid={Boolean(err('fees'))}
                aria-describedby={described('inv-fees', 'fees')}
                onChange={(v) => set('fees', v)}
                format={(v) => i18n.money(v)}
              />
            </Row>
          )}
          {has('dailyLiquidity') && (
            <Row label={t('form.dailyLiquidity')} htmlFor="inv-liquidity">
              <Switch id="inv-liquidity" label={t('form.dailyLiquidity')} checked={form.dailyLiquidity} onChange={(v) => set('dailyLiquidity', v)} />
            </Row>
          )}
          {has('incentivized') && (
            <Row label={t('form.incentivized')} htmlFor="inv-incentivized">
              <Switch id="inv-incentivized" label={t('form.incentivized')} checked={form.incentivized} onChange={(v) => set('incentivized', v)} />
            </Row>
          )}
          {has('fixedIncomeEtf') && (
            <Row label={t('form.fixedIncomeEtf')} htmlFor="inv-etf">
              <Switch id="inv-etf" label={t('form.fixedIncomeEtf')} checked={form.fixedIncomeEtf} onChange={(v) => set('fixedIncomeEtf', v)} />
            </Row>
          )}
          {earning && (
            <>
              <Row label={t('form.earningKind')} htmlFor="inv-earning">
                <Select
                  id="inv-earning"
                  label={t('form.earningKind')}
                  value={form.earningKind}
                  options={(['dividend', 'jcp', 'interest', 'fii_income', 'other'] as EarningKind[]).map((x) => ({ value: x, label: t(`earningKinds.${x}`) }))}
                  placeholder={t('form.morePlaceholder')}
                  onChange={(v) => set('earningKind', v)}
                />
              </Row>
              <Row label={t('form.taxWithheld')} htmlFor="inv-tax" error={err('taxWithheld')}>
                <MoneyField
                  id="inv-tax"
                  value={form.taxWithheld}
                  invalid={Boolean(err('taxWithheld'))}
                  aria-describedby={described('inv-tax', 'taxWithheld')}
                  onChange={(v) => set('taxWithheld', v)}
                  format={(v) => i18n.money(v)}
                />
              </Row>
            </>
          )}
        </Group>
      )}

      {computed > 0 && computed !== amount && (
        <div className="fx-fade -mt-2 flex items-center justify-between gap-3 rounded-xl bg-fill-2 px-4 py-2.5 text-[13.5px]">
          <span className="tabular text-label-2">
            {/* No resgate as taxas saem da conta; na aplicação, entram; sem o campo, não aparecem. */}
            {t(!has('fees') ? 'form.computedTotalNoFees' : form.operation === 'redemption' ? 'form.computedTotalRedemption' : 'form.computedTotal', {
              value: money(computed),
            })}
          </span>
          <Button size="sm" variant="tinted" onClick={() => onUseComputed(computed)}>
            {t('form.useComputed')}
          </Button>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-xl bg-invest/[0.08] px-4 py-3 ring-1 ring-invest/20">
        <span className="mt-0.5 text-invest">
          <Icon name={meta.icon} className="size-4" />
        </span>
        <div className="min-w-0 flex-1 text-[13.5px]">
          <p className="font-semibold text-label">
            {code === null ? t('form.irpfNone') : t('form.irpf', { group: code.group, code: code.code })}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-label-2">
            <LuInfo className="size-3" aria-hidden />
            {t('form.irpfHint')}
          </p>
        </div>
        <Badge className="bg-invest/15 text-invest-strong">{t(`tax.${meta.tax}`)}</Badge>
      </div>
    </>
  )
}
