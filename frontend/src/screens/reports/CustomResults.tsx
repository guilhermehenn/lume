// Resultado do relatório personalizado: tabela com o total, ou lista quando a tabela não cabe,
// 200 grupos por vez, e os botões de exportar e enviar.

import { useState } from 'react'
import { LuDownload, LuMail } from 'react-icons/lu'
import { cn } from '../../lib/cn'
import type { ReportRow } from '../../data/selectors'
import type { ReportGroupBy } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount } from '../../ui/display'
import { Button, Card, EmptyState, Spinner } from '../../ui/primitives'
import { listOrTable, RowCard, tableWidth } from './parts'

/**
 * Linhas desenhadas de cada vez. Agrupado por quem pagou ou recebeu, um cofre grande tem dezenas
 * de milhares de grupos: desenhar todos levava mais de 10 s, e cada tecla da busca, mais de 1 s.
 * Os totais continuam contando todos.
 */
export const RESULTS_PAGE = 200

export function CustomResults({
  count,
  rows,
  groupBy,
  labelFor,
  pageKey,
  sending,
  onEmail,
  onExport,
}: {
  /** Lançamentos encontrados. */
  count: number
  rows: ReportRow[]
  groupBy: ReportGroupBy
  labelFor: (key: string) => string
  /** Muda com a busca e o agrupamento: aí a lista volta às primeiras linhas. */
  pageKey: string
  sending: boolean
  onEmail: () => void
  onExport: () => void
}) {
  const i18n = useI18n()
  const { t } = i18n
  const [paging, setPaging] = useState({ key: pageKey, limit: RESULTS_PAGE })
  const limit = paging.key === pageKey ? paging.limit : RESULTS_PAGE
  const shown = rows.length > limit ? rows.slice(0, limit) : rows
  const remaining = rows.length - shown.length
  const totals = rows.reduce((a, r) => ({ income: a.income + r.income, expense: a.expense + r.expense }), { income: 0, expense: 0 })
  /** Valores de uma linha na lista do celular: só receitas ou despesas quando a linha só tem um tipo. */
  const rowItems = (n: number, income: number, expense: number) => [
    { label: t('reports.count'), value: <span className="tabular">{n}</span> },
    ...(income ? [{ label: t('reports.income'), value: <Amount cents={income} className="text-income" /> }] : []),
    ...(expense ? [{ label: t('reports.expense'), value: <Amount cents={expense} /> }] : []),
  ]

  // @container: quando a tabela não cabe no cartão (celular, tablet, a folha A4 da impressão com
  // valores altos ou nomes longos), a lista, para as colunas de despesas e saldo não ficarem fora
  // dele. A largura que a tabela precisa vem das linhas à vista e do total (`listOrTable`); com o
  // limite fixo de antes (34rem), ela passava do cartão com valores altos.
  const money = (cents: number) => i18n.money(cents)
  const all = [...shown, { ...totals, net: totals.income - totals.expense, count }]
  const layout = listOrTable(
    tableWidth([
      // A coluna do nome corta com "…" em 16rem (`max-w-64`).
      { pad: 48, header: t(`reports.groups.${groupBy}`), line: { texts: [...shown.map((r) => labelFor(r.key)), t('common.total')], cap: 256 } },
      { pad: 24, header: t('reports.count'), numbers: all.map((r) => String(r.count)) },
      { pad: 24, header: t('reports.income'), numbers: all.map((r) => money(r.income)) },
      { pad: 24, header: t('reports.expense'), numbers: all.map((r) => money(r.expense)) },
      { pad: 48, header: t('reports.net'), numbers: all.map((r) => money(r.net)) },
    ]),
  )
  return (
    <Card className="fx-rise @container">
      <div className="flex flex-wrap items-center gap-2 px-6 pt-5 pb-2">
        <h3 className="flex-1 text-[16.5px] font-semibold tracking-tight" role="status">
          {t('reports.results', { count })}
        </h3>
        <Button size="sm" onClick={onEmail} disabled={count === 0 || sending} className="print:hidden">
          {sending ? <Spinner /> : <LuMail className="size-3.5" aria-hidden />}
          {t('mail.send')}
        </Button>
        <Button size="sm" onClick={onExport} disabled={count === 0} className="print:hidden">
          <LuDownload className="size-3.5" aria-hidden />
          {t('reports.exportCsv')}
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={t('reports.noData')} />
      ) : (
        <>
          <ul className={layout.list} aria-label={t('reports.results', { count })}>
            {shown.map((r) => (
              <RowCard
                key={r.key}
                title={labelFor(r.key)}
                valueLabel={t('reports.net')}
                value={<Amount cents={r.net} className={r.net < 0 ? 'text-expense' : undefined} />}
                items={rowItems(r.count, r.income, r.expense)}
              />
            ))}
            <RowCard
              total
              title={t('common.total')}
              valueLabel={t('reports.net')}
              value={<Amount cents={totals.income - totals.expense} className={totals.income - totals.expense < 0 ? 'text-expense' : undefined} />}
              items={rowItems(count, totals.income, totals.expense)}
            />
          </ul>
          {/* Valores numa linha só: em inglês, "−$21,364.20" partia depois do "−" e parecia positivo. */}
          <table className={cn('w-full text-[14px] [&_td]:whitespace-nowrap', layout.table)} aria-label={t('reports.results', { count })}>
            <thead>
              <tr className="border-b border-sep/60 text-left text-[13px] text-label-2">
                <th scope="col" className="px-6 py-3 font-medium">{t(`reports.groups.${groupBy}`)}</th>
                <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.count')}</th>
                <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.income')}</th>
                <th scope="col" className="px-3 py-3 text-right font-medium">{t('reports.expense')}</th>
                <th scope="col" className="px-6 py-3 text-right font-medium">{t('reports.net')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className="border-b border-sep/30 last:border-0 hover:bg-fill-2/50">
                  <th scope="row" className="max-w-64 truncate px-6 py-3 text-left font-medium" title={labelFor(r.key)}>{labelFor(r.key)}</th>
                  <td className="tabular px-3 py-3 text-right text-label-2">{r.count}</td>
                  <td className="px-3 py-3 text-right"><Amount cents={r.income} className={r.income ? 'text-income' : 'text-label-2'} /></td>
                  <td className="px-3 py-3 text-right"><Amount cents={r.expense} className={r.expense ? undefined : 'text-label-2'} /></td>
                  <td className="px-6 py-3 text-right font-semibold"><Amount cents={r.net} className={r.net < 0 ? 'text-expense' : undefined} /></td>
                </tr>
              ))}
            </tbody>
            {/* Total sempre de todos os grupos, mesmo com parte das linhas ainda por mostrar. */}
            <tfoot>
              <tr className="border-t border-sep/60 font-semibold">
                <th scope="row" className="px-6 py-3.5 text-left">{t('common.total')}</th>
                <td className="tabular px-3 py-3 text-right">{count}</td>
                <td className="px-3 py-3 text-right"><Amount cents={totals.income} className={totals.income ? 'text-income' : 'text-label-2'} /></td>
                <td className="px-3 py-3 text-right"><Amount cents={totals.expense} className={totals.expense ? undefined : 'text-label-2'} /></td>
                <td className="px-6 py-3.5 text-right"><Amount cents={totals.income - totals.expense} className={totals.income - totals.expense < 0 ? 'text-expense' : undefined} /></td>
              </tr>
            </tfoot>
          </table>
          {remaining > 0 && (
            <div className="flex justify-center px-5 pt-1 pb-5 print:hidden">
              <Button onClick={() => setPaging({ key: pageKey, limit: limit + RESULTS_PAGE })}>{t('reports.showMore', { count: remaining })}</Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
