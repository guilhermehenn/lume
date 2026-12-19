// Evolução: os últimos 12 meses (até o mês de hoje), em gráfico e em tabela.

import { useMemo } from 'react'
import { cn } from '../../lib/cn'
import { lastMonths, monthOf, type ISODate } from '../../lib/dates'
import { monthlySeries } from '../../data/selectors'
import { useData } from '../../data/store'
import { useI18n } from '../../i18n'
import { Amount, BarChart, Legend, Masked, useHidden } from '../../ui/display'
import { Card } from '../../ui/primitives'
import { COLORS, listOrTable, RowCard, tableWidth } from './parts'

export function Evolution({ today }: { today: ISODate }) {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  // Mês de hoje pelo relógio do app: acompanha a virada do mês com a tela aberta.
  const month = monthOf(today)
  const series = useMemo(() => monthlySeries(data, lastMonths(12, month)), [data, month])
  const totals = series.reduce((acc, p) => ({ income: acc.income + p.income, expense: acc.expense + p.expense, invested: acc.invested + p.invested }), { income: 0, expense: 0, invested: 0 })
  // Uma casa decimal, como na visão geral (o mesmo mês mostra o mesmo percentual nas duas).
  // Oculta, a taxa leva a máscara: o "—" quer dizer "sem receitas no mês".
  const rate = (income: number, expense: number) => (income <= 0 ? '—' : hidden ? <Masked /> : i18n.percent(((income - expense) / income) * 100, { digits: 1 }))
  const rows = [...series].reverse()
  // A largura que a tabela precisa com estes valores decide entre ela e a lista (`listOrTable`).
  const money = (cents: number) => i18n.money(cents)
  const all = [...series, totals]
  const layout = listOrTable(
    tableWidth([
      { pad: 48, header: t('reports.month'), words: [...series.map((p) => i18n.month(p.month)), t('common.total')] },
      { pad: 24, header: t('reports.income'), numbers: all.map((p) => money(p.income)) },
      { pad: 24, header: t('reports.expense'), numbers: all.map((p) => money(p.expense)) },
      { pad: 24, header: t('reports.net'), numbers: all.map((p) => money(p.income - p.expense)) },
      { pad: 24, header: t('reports.savingsRate'), numbers: all.map((p) => (p.income > 0 ? i18n.percent(((p.income - p.expense) / p.income) * 100, { digits: 1 }) : '—')) },
      { pad: 48, header: t('reports.invested'), numbers: all.map((p) => money(p.invested)) },
    ]),
  )
  const netAmount = (net: number) => <Amount cents={net} className={net < 0 ? 'text-expense' : undefined} />
  const items = (p: { income: number; expense: number; invested: number }) => [
    { label: t('reports.income'), value: <Amount cents={p.income} className="text-income" /> },
    { label: t('reports.expense'), value: <Amount cents={p.expense} /> },
    { label: t('reports.savingsRate'), value: <span className="tabular">{rate(p.income, p.expense)}</span> },
    { label: t('reports.invested'), value: <Amount cents={p.invested} className="text-invest" /> },
  ]
  return (
    <div className="space-y-4">
      <Card className="fx-rise p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[16.5px] font-semibold tracking-tight">{t('reports.presets.last12')}</h3>
          <Legend
            items={[
              { label: t('reports.income'), color: COLORS.income },
              { label: t('reports.expense'), color: COLORS.expense },
              { label: t('kinds.investments'), color: COLORS.invest },
            ]}
          />
        </div>
        <BarChart
          height={220}
          label={t('reports.months')}
          format={(v) => i18n.money(v)}
          series={[
            { key: 'income', label: t('reports.income'), color: COLORS.income },
            { key: 'expense', label: t('reports.expense'), color: COLORS.expense },
            { key: 'invested', label: t('kinds.investments'), color: COLORS.invest },
          ]}
          groups={series.map((p) => ({ key: p.month, label: i18n.monthShort(p.month), title: i18n.month(p.month), values: { income: p.income, expense: p.expense, invested: Math.max(0, p.invested) } }))}
        />
      </Card>
      {/* @container: quando a tabela não cabe no cartão (celular, tablet, notebook com o menu ao
          lado, a folha A4 da impressão), a lista. Com o limite fixo de antes (40rem), receitas de
          R$ 10 mil por mês já deixavam a coluna "Investido" fora do cartão a 1024 px. */}
      <Card className="fx-rise @container">
        <ul className={layout.list} aria-label={t('reports.presets.last12')}>
          {rows.map((p) => (
            <RowCard key={p.month} title={i18n.month(p.month)} valueLabel={t('reports.net')} value={netAmount(p.income - p.expense)} items={items(p)} />
          ))}
          <RowCard total title={t('common.total')} valueLabel={t('reports.net')} value={netAmount(totals.income - totals.expense)} items={items(totals)} />
        </ul>
        {/* Valores numa linha só: em inglês, "−$21,364.20" partia depois do "−" e parecia positivo. */}
        <table className={cn('w-full text-[14px] [&_td]:whitespace-nowrap', layout.table)} aria-label={t('reports.presets.last12')}>
          <thead>
            <tr className="border-b border-sep/60 text-left text-[13px] text-label-2">
              <th scope="col" className="px-6 py-3.5 font-medium">{t('reports.month')}</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.income')}</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.expense')}</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.net')}</th>
              <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.savingsRate')}</th>
              <th scope="col" className="px-6 py-3.5 text-right font-medium">{t('reports.invested')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const net = p.income - p.expense
              return (
                <tr key={p.month} className="border-b border-sep/30 last:border-0 hover:bg-fill-2/50">
                  <th scope="row" className="px-6 py-3 text-left font-medium">{i18n.month(p.month)}</th>
                  <td className="px-3 py-3 text-right"><Amount cents={p.income} className="text-income" /></td>
                  <td className="px-3 py-3 text-right"><Amount cents={p.expense} /></td>
                  <td className="px-3 py-3 text-right"><Amount cents={net} className={net < 0 ? 'text-expense' : undefined} /></td>
                  <td className="tabular px-3 py-3 text-right text-label-2">{rate(p.income, p.expense)}</td>
                  <td className="px-6 py-3 text-right"><Amount cents={p.invested} className="text-invest" /></td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-sep/60 font-semibold">
              <th scope="row" className="px-6 py-3.5 text-left">{t('common.total')}</th>
              <td className="px-3 py-3 text-right"><Amount cents={totals.income} className="text-income" /></td>
              <td className="px-3 py-3 text-right"><Amount cents={totals.expense} /></td>
              <td className="px-3 py-3 text-right"><Amount cents={totals.income - totals.expense} className={totals.income - totals.expense < 0 ? 'text-expense' : undefined} /></td>
              <td className="tabular px-3 py-3 text-right text-label-2">{rate(totals.income, totals.expense)}</td>
              <td className="px-6 py-3.5 text-right"><Amount cents={totals.invested} className="text-invest" /></td>
            </tr>
          </tfoot>
        </table>
      </Card>
    </div>
  )
}
