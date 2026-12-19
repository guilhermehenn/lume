// Visão geral do período: receitas, despesas, saldo, taxa de poupança, investido, mês a mês e
// onde o dinheiro foi.

import { useMemo, type CSSProperties } from 'react'
import { lastMonths, type ISODate } from '../../lib/dates'
import { monthsBetween, type Period } from '../../lib/period'
import { categoryTotals, monthlyAverages, monthlySeries, periodSummary } from '../../data/selectors'
import { useData } from '../../data/store'
import { useI18n } from '../../i18n'
import { Amount, BarChart, Legend, MASK, Masked, textEms, useHidden } from '../../ui/display'
import { Card, CardHeader } from '../../ui/primitives'
import { PeriodPicker } from '../../ui/period'
import { CategoryBars, COLORS, Kpi } from './parts'

/** Quantos meses do gráfico cabem: mais que isso, só os mais recentes. */
const CHART_MAX = 36

export function Overview({ period, setPeriod, today }: { period: Period; setPeriod: (p: Period) => void; today: ISODate }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const summary = useMemo(() => periodSummary(data, period.from, period.to), [data, period])
  const top = useMemo(() => categoryTotals(data, 'expense', period.from, period.to).slice(0, 5), [data, period])

  const periodMonths = monthsBetween(period.from, period.to)
  // Um mês só não faz gráfico mês a mês: mostra os 6 meses até ele, e o título diz isso.
  const single = periodMonths.length < 2
  const chartMonths = single ? lastMonths(6, periodMonths[0]) : periodMonths.slice(-CHART_MAX)
  const chartKey = chartMonths.join()
  const series = useMemo(() => monthlySeries(data, chartKey.split(',')), [data, chartKey])
  const chartTitle = single || periodMonths.length > CHART_MAX ? t('reports.lastMonthsCount', { count: chartMonths.length }) : t('reports.months')
  // Médias: 2 meses ou mais, só com os meses que já começaram (veja `monthlyAverages`).
  const averages = useMemo(() => monthlyAverages(data, period.from, period.to, today), [data, period, today])
  const net = summary.contributions - summary.redemptions
  // O texto de cada cartão (com os valores ocultos, a máscara): ele decide a letra do valor e, no
  // celular, se cabem dois cartões por linha.
  const money = (cents: number) => (hidden ? MASK : i18n.money(cents))
  // Oculta, a taxa leva a máscara: o "—" quer dizer "sem receitas no período".
  const rate = summary.savingsRate === null ? '—' : hidden ? MASK : i18n.percent(summary.savingsRate, { digits: 1 })
  const texts = { income: money(summary.income), expense: money(summary.expense), balance: money(summary.balance), invested: money(net) }
  const widest = Math.max(...[...Object.values(texts), rate].map(textEms))

  return (
    <div className="space-y-4">
      <PeriodPicker value={period} onChange={setPeriod} />
      {/* De 640 a 1280 px, três por linha; a partir de 1280 px, cinco lado a lado quando o valor mais
          largo cabe com letra de 16 px (senão, quatro). No celular, dois por linha quando ele cabe
          com letra de 14 px; senão, um. Antes, cinco lado a lado a 1024 px deixavam 81 px para o
          valor: cortado com "…" e, só diminuindo a letra, ela ficava menor que o rótulo. */}
      <div
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--kpi-min)),1fr))] gap-3 sm:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(var(--kpi-xl),1fr))]"
        style={{ '--kpi-min': `${Math.ceil(widest * 14) + 41}px`, '--kpi-xl': `${Math.ceil(widest * 16) + 41}px` } as CSSProperties}
      >
        <Kpi label={t('reports.income')} text={texts.income}>
          <Amount cents={summary.income} animate className="text-income" />
        </Kpi>
        <Kpi label={t('reports.expense')} text={texts.expense}>
          <Amount cents={summary.expense} animate />
        </Kpi>
        <Kpi label={t('reports.balance')} text={texts.balance}>
          <Amount cents={summary.balance} animate sign="auto" className={summary.balance < 0 ? 'text-expense' : undefined} />
        </Kpi>
        <Kpi label={t('reports.savingsRate')} text={rate}>
          {hidden && summary.savingsRate !== null ? <Masked /> : <span className="tabular">{rate}</span>}
        </Kpi>
        <Kpi label={t('reports.invested')} text={texts.invested}>
          <Amount cents={net} animate className="text-invest" />
        </Kpi>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="fx-rise p-6 lg:col-span-3">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[16.5px] font-semibold tracking-tight">{chartTitle}</h3>
            <Legend
              items={[
                { label: t('reports.income'), color: COLORS.income },
                { label: t('reports.expense'), color: COLORS.expense },
              ]}
            />
          </div>
          <BarChart
            label={chartTitle}
            format={(v) => i18n.money(v)}
            series={[
              { key: 'income', label: t('reports.income'), color: COLORS.income },
              { key: 'expense', label: t('reports.expense'), color: COLORS.expense },
            ]}
            groups={series.map((p) => ({ key: p.month, label: i18n.monthShort(p.month), title: i18n.month(p.month), values: { income: p.income, expense: p.expense } }))}
          />
          {averages && (
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-sep/50 pt-4 text-[13.5px]">
              <div>
                <p className="text-label-2">{t('reports.avgIncome')}</p>
                <Amount cents={averages.income} className="text-[16.5px] font-semibold" />
              </div>
              <div>
                <p className="text-label-2">{t('reports.avgExpense')}</p>
                <Amount cents={averages.expense} className="text-[16.5px] font-semibold" />
              </div>
            </div>
          )}
        </Card>
        <Card className="fx-rise lg:col-span-2">
          <CardHeader title={t('reports.topExpenses')} />
          <CategoryBars kind="expense" groups={top} total={summary.expense} />
        </Card>
      </div>
    </div>
  )
}
