// Relatório anual para imprimir, salvar em PDF (Ctrl/⌘ + P) ou mandar por e-mail.
// Com "Ocultar valores", a tela mostra o relatório com os valores escondidos; a impressão, o PDF e
// o e-mail levam os valores (é para isso que se abre o relatório).

import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react'
import { LuArrowLeft, LuEyeOff, LuInfo, LuMail, LuPrinter } from 'react-icons/lu'
import { useMail } from '../app/mail'
import { navigate, useRoute } from '../app/router'
import { annualReport, annualReportHtml, type ReportTable } from '../data/annualReport'
import { availableYears, defaultTaxYear } from '../data/exporters'
import { useOwnerName } from '../data/session'
import { useData } from '../data/store'
import { useI18n } from '../i18n'
import { fromISODate, MAX_YEAR, MIN_YEAR } from '../lib/dates'
import { useToday } from '../lib/useToday'
import { MASK, textEms, useHidden } from '../ui/display'
import { Button, Spinner } from '../ui/primitives'
import { toast } from '../ui/toast'
import { LumeMark } from '../app/Layout'

export function Print() {
  const data = useData()
  const owner = useOwnerName()
  const mail = useMail()
  const i18n = useI18n()
  const { t } = i18n
  const route = useRoute()
  const { today } = useToday()
  const yearParam = Number(route.query.get('year'))
  const validParam = Number.isInteger(yearParam) && yearParam >= MIN_YEAR && yearParam <= MAX_YEAR
  const year = useMemo(() => (validParam ? yearParam : defaultTaxYear(availableYears(data), today)), [validParam, yearParam, data, today])
  // Com o relatório aberto de um dia para o outro, "Gerado em" e o aviso de agendados acompanham a
  // data (antes, ficavam no dia em que a tela abriu, e o PDF saía com a data velha).
  const report = useMemo(() => annualReport(data, year, i18n, owner.full, fromISODate(today)), [data, year, i18n, owner.full, today])
  const tables = report.tables.filter((tb) => !tb.half)
  const halves = report.tables.filter((tb) => tb.half)
  const hidden = useHidden()
  const widest = Math.max(1, ...report.kpis.map((k) => textEms(k.value)))

  // O nome do PDF salvo pelo navegador vem do título da página.
  useEffect(() => {
    const before = document.title
    document.title = `${report.title} - Lume`
    return () => {
      document.title = before
    }
  }, [report.title])

  const email = () => {
    if (mail.sending) return
    // Ano sem lançamento nem operação: avisa, como o Exportar, em vez de mandar um relatório vazio.
    if (!report.hasData) {
      toast.info(t('export.nothing', { year }))
      return
    }
    const html = annualReportHtml(report, { lang: i18n.locale, empty: t('reports.noData') })
    void mail.email({
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
      filename: `lume-relatorio-${year}.html`,
      label: t('mail.labels.annual', { year }),
      html,
    })
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2 print:hidden">
        {/* Volta para Exportar com o mesmo ano escolhido. */}
        <Button onClick={() => navigate('/export', { year: String(year) })}>
          <LuArrowLeft className="size-4" aria-hidden />
          {t('common.back')}
        </Button>
        <span className="flex-1" />
        {/* Enviando, o botão fica esmaecido com aria-disabled, e não disabled: um botão desligado perde
            o foco, e quem mandou pelo teclado voltava para o começo da página. */}
        <Button onClick={email} aria-disabled={mail.sending || undefined} className="aria-disabled:opacity-40">
          {mail.sending ? <Spinner /> : <LuMail className="size-4" aria-hidden />}
          {mail.sending ? t('mail.sending') : t('mail.send')}
        </Button>
        <Button variant="primary" onClick={() => window.print()}>
          <LuPrinter className="size-4" aria-hidden />
          {t('reports.print')}
        </Button>
      </div>

      {hidden && (
        <p role="status" className="fx-rise mx-auto mb-4 flex max-w-[820px] items-center gap-2 rounded-xl bg-fill-2 px-4 py-3 text-[14px] text-label-2 print:hidden">
          <LuEyeOff className="size-4 shrink-0 text-accent" aria-hidden />
          {t('export.hiddenNotice')}
        </p>
      )}

      {!report.hasData && (
        <p role="status" className="fx-rise mx-auto mb-4 flex max-w-[820px] items-center gap-2 rounded-xl bg-fill-2 px-4 py-3 text-[14px] text-label-2 print:hidden">
          <LuInfo className="size-4 shrink-0 text-accent" aria-hidden />
          {t('export.nothing', { year })}
        </p>
      )}

      <article className="print-area fx-rise mx-auto max-w-[820px] rounded-[18px] bg-white p-5 text-[13.5px] text-[#1c1c1e] shadow-card ring-1 ring-black/5 sm:p-10 print:rounded-none print:p-0 print:shadow-none print:ring-0">
        <header className="flex flex-col gap-3 border-b border-black/10 pb-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <LumeMark />
              <span className="text-[20px] font-semibold tracking-tight">Lume</span>
            </div>
            <h1 className="mt-3 text-[22px] leading-tight font-semibold tracking-[-0.02em] sm:text-[26px]">{report.title}</h1>
            <p className="mt-1 text-black/60">{report.subtitle}</p>
            {report.owner && <p className="mt-0.5 text-black/60">{report.owner}</p>}
          </div>
          <p className="shrink-0 text-[12px] text-black/60 sm:text-right">{report.generatedAt}</p>
        </header>

        {report.notice && <p className="mt-5 rounded-xl bg-[#fff4e0] px-3.5 py-2.5 text-[13px]">{report.notice}</p>}

        {/* Os quatro números sempre inteiros: a letra diminui na medida do valor (como em Relatórios)
            e, no celular, fica um por linha quando o mais largo não cabe em dois com letra de 14 px.
            Antes, "R$ 53.916,60" saía com "…" a 320 px, e um valor de 8 dígitos, no PDF. */}
        <section
          className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--kpi-min)),1fr))] gap-2.5 sm:grid-cols-4 sm:gap-3 print:grid-cols-4"
          style={{ '--kpi-min': `${Math.ceil(widest * 14) + 26}px` } as CSSProperties}
        >
          {report.kpis.map((k) => (
            <div key={k.label} className="min-w-0 rounded-xl bg-black/[0.035] px-3 py-2.5">
              <p className="text-[12px] text-black/55">{k.label}</p>
              <div className="@container">
                <p
                  className="tabular truncate font-semibold [--fit-max:15px] sm:[--fit-max:16.5px]"
                  style={{ fontSize: `min(var(--fit-max), ${(100 / Math.max(1, textEms(k.value))).toFixed(2)}cqi)` }}
                  title={hidden ? undefined : k.value}
                >
                  <Value text={k.value} hidden={hidden} />
                </p>
              </div>
            </div>
          ))}
        </section>

        <PrintSection table={tables[0]} hidden={hidden} />
        <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 print:grid-cols-2">
          {halves.map((table) => (
            <PrintSection key={table.title} table={table} hidden={hidden} />
          ))}
        </div>
        {tables.slice(1).map((table) => (
          <PrintSection key={table.title} table={table} hidden={hidden} />
        ))}

        <p className="mt-8 border-t border-black/10 pt-3 text-[11.5px] text-black/60">{report.footer}</p>
      </article>
    </div>
  )
}

/**
 * Valor do relatório: com "Ocultar valores", escondido na tela e escrito na impressão. O traço de
 * um mês sem movimento fica (não é valor).
 */
function Value({ text, hidden }: { text: string; hidden: boolean }) {
  const { t } = useI18n()
  if (!hidden || text === '' || text === '—') return <>{text}</>
  return (
    <>
      <span className="print:hidden" aria-label={t('common.hidden')}>
        {MASK}
      </span>
      <span className="hidden print:inline">{text}</span>
    </>
  )
}

/** Tabelas com mais de 3 colunas precisam de uns 40rem; com menos (celular), viram lista. A folha
 *  impressa tem mais que isso, então sai em tabela. */
const WIDE = 3

function PrintSection({ table, hidden }: { table: ReportTable; hidden: boolean }): ReactNode {
  const wide = table.head.length > WIDE
  return (
    <section className="@container mt-7 break-inside-avoid">
      <h2 className="text-[15.5px] font-semibold tracking-tight">{table.title}</h2>
      {table.note && <p className="mt-0.5 text-[12px] text-black/60">{table.note}</p>}
      {wide && <PrintList table={table} hidden={hidden} />}
      <div className={wide ? 'mt-2 @max-[40rem]:hidden' : 'mt-2'}>
        <PrintTable table={table} hidden={hidden} />
      </div>
    </section>
  )
}

function PrintTable({ table, hidden }: { table: ReportTable; hidden: boolean }) {
  const { t } = useI18n()
  const left = table.left ?? 1
  const align = (i: number) => (i < left ? 'text-left' : 'text-right')
  const wrap = (i: number) => (i < left && !table.nowrap?.includes(i) ? '' : 'whitespace-nowrap')
  if (table.rows.length === 0) return <p className="text-black/60">{t('reports.noData')}</p>
  return (
    <table className="w-full border-collapse text-[12.5px]" aria-label={table.title}>
      <thead>
        <tr className="border-b border-black/15 text-left text-black/60">
          {table.head.map((h, i) => (
            <th key={h + i} scope="col" className={`py-1.5 pr-2 font-medium ${align(i)}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r} className="border-b border-black/[0.06]">
            {row.map((cell, i) => (
              <td key={i} className={`tabular py-1.5 pr-2 ${align(i)} ${wrap(i)}`}>
                {i < left ? cell : <Value text={cell} hidden={hidden} />}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {table.foot && (
        <tfoot>
          <tr className="font-semibold">
            {table.foot.map((cell, i) => (
              <td key={i} className={`tabular pt-2 pr-2 ${align(i)} ${wrap(i)}`}>
                {i < left ? cell : <Value text={cell} hidden={hidden} />}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  )
}

/**
 * A mesma tabela como lista, para a tela estreita: cada linha com o nome em cima e os valores
 * embaixo, cada um com o nome da coluna, para os valores (saldo, custo em 31/12) não ficarem fora
 * da tela.
 */
function PrintList({ table, hidden }: { table: ReportTable; hidden: boolean }) {
  const { t } = useI18n()
  const key = table.key ?? 0
  const left = table.left ?? 1
  if (table.rows.length === 0) return null
  const item = (row: string[], total: boolean, index: number) => {
    // No total, só os valores (o "Total" vira o nome da linha).
    const fields = table.head.map((label, i) => ({ label, value: row[i] ?? '', i })).filter((f) => f.i !== key && f.value !== '' && (!total || f.i >= left))
    const empty = fields.every((f) => f.value === '—')
    return (
      <li key={index} className={total ? 'pt-2.5 font-semibold' : 'border-b border-black/[0.06] py-2'}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words">{row[key]}</span>
          {empty && <span>—</span>}
        </div>
        {!empty && (
          <dl className="mt-1 grid grid-cols-1 gap-y-0.5 text-[12.5px]">
            {fields.map((f) => (
              <div key={f.i} className="flex items-baseline justify-between gap-3">
                <dt className={total ? 'text-black/60' : 'font-normal text-black/60'}>{f.label}</dt>
                <dd className="tabular text-right whitespace-nowrap">{f.i < left ? f.value : <Value text={f.value} hidden={hidden} />}</dd>
              </div>
            ))}
          </dl>
        )}
      </li>
    )
  }
  return (
    <ul className="mt-2 text-[13px] @min-[40rem]:hidden" aria-label={table.title}>
      {table.rows.map((row, r) => item(row, false, r))}
      {table.foot && item(table.foot.map((cell, i) => (i === key ? t('common.total') : cell)), true, -1)}
    </ul>
  )
}
