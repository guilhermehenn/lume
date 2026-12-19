// Peças comuns aos relatórios: cores das séries, cartão de número, barras por categoria e a lista
// que substitui as tabelas largas quando falta espaço (celular, tablet).

import type { ReactNode } from 'react'
import type { GroupTotal } from '../../data/selectors'
import { useData } from '../../data/store'
import type { Kind } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, CategoryIcon, nameMinWidth, ProgressBar, textEms, useHidden } from '../../ui/display'
import { Card, EmptyState } from '../../ui/primitives'

export const COLORS = { income: 'var(--lume-chart-income)', expense: 'var(--lume-chart-expense)', invest: 'var(--lume-chart-invest)' }

/**
 * Cartão de número. `text`: o valor como aparece na tela (o que decide a letra). A letra vai até o
 * tamanho do desenho e, se faltar espaço, diminui na medida do valor, como no Início: só a medida
 * da tela cortava "R$ 9.734,56" com "…" com cinco cartões lado a lado (1024 a 1100 px) e
 * "R$ 19.752,96" em "R$ 19.75…" a 320 px.
 */
export function Kpi({ label, text, children }: { label: string; text: string; children: ReactNode }) {
  const ems = Math.max(1, textEms(text))
  return (
    <Card className="fx-rise p-5">
      <p className="text-[13px] font-medium text-label-2">{label}</p>
      <div className="mt-1 @container">
        {/* O "…" sobra só para o meio da contagem animada de um valor maior. */}
        <div className="truncate font-semibold tracking-[-0.02em]" style={{ fontSize: `min(clamp(17px, 4.8vw, 23px), ${(100 / ems).toFixed(2)}cqi)` }}>
          {children}
        </div>
      </div>
    </Card>
  )
}

export function CategoryBars({ groups, total, kind }: { groups: GroupTotal[]; total: number; kind: Kind }) {
  const data = useData()
  const i18n = useI18n()
  const hidden = useHidden()
  const max = groups[0]?.total ?? 0
  if (groups.length === 0) return <EmptyState title={i18n.t('reports.noData')} />
  const categories = new Map(data.categories.map((c) => [c.id, c]))
  return (
    <ul className="space-y-3.5 px-6 pb-6">
      {groups.map((g) => {
        const category = categories.get(g.key)
        const name = i18n.categoryName(category)
        return (
          <li key={g.key} className="fx-rise">
            <div className="mb-1.5 flex items-center gap-2.5 text-[14px]">
              <CategoryIcon icon={category?.icon ?? 'ellipsis'} color={category?.color ?? '#8E8E93'} size="sm" />
              {/* O nome pede a largura que o deixa inteiro em até duas linhas; se o valor não deixa,
                  o percentual e o valor descem para a linha de baixo. Antes, numa linha só, virava
                  "Restaurantes e deliv…" a 320 px e "Impo…" com cinco cartões lado a lado. */}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="min-w-0 flex-1" style={{ minWidth: `min(100%, ${nameMinWidth(name, 14, 0)}px)` }}>
                  <span className="line-clamp-2 font-medium break-words" title={name}>
                    {name}
                  </span>
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-2.5">
                  {!hidden && total > 0 && <span className="tabular text-[13px] text-label-2">{i18n.percent((g.total / total) * 100, { digits: 0 })}</span>}
                  <Amount cents={g.total} className="font-semibold" />
                </span>
              </div>
            </div>
            <ProgressBar value={g.total} max={max} color={category?.color ?? (kind === 'income' ? COLORS.income : COLORS.expense)} />
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Uma linha de tabela larga como item de lista: o nome e o valor principal em cima, os outros
 * valores embaixo, cada um com o seu nome. Usada quando a tabela não cabe (ela ficava cortada, com
 * as colunas de valores fora da tela).
 */
export function RowCard({
  title,
  subtitle,
  value,
  valueLabel,
  items,
  total = false,
  fullTitle = false,
  minTitle = 0,
}: {
  title: ReactNode
  subtitle?: ReactNode
  value: ReactNode
  /** O que é o valor principal ("Saldo"), em cima dele, como nos cartões de número. */
  valueLabel?: string
  items: { label: string; value: ReactNode }[]
  total?: boolean
  /**
   * O título inteiro, sem o corte em duas linhas: o nome do ativo no relatório do IR, que vai
   * para a ficha (no celular, "XP Investor Crédito Privado Longo Prazo FIC FIM" terminava em "…").
   */
  fullTitle?: boolean
  /** Largura mínima do título além da maior palavra dele, em px (o CNPJ da linha de baixo). */
  minTitle?: number
}) {
  // O título pede a largura da sua maior palavra: se o valor ao lado não deixa, o valor desce para
  // a linha de baixo. Antes, a 320 px com um valor de milhões, "Desenvolvimento" partia em
  // "Desenvolvime/nto".
  const titleMin = Math.max(minTitle, typeof title === 'string' ? longestWord([title], 15) : 0)
  return (
    <li className={total ? 'border-t border-sep/60 px-6 py-3.5' : 'border-b border-sep/30 px-6 py-3 last:border-0'}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1" style={{ minWidth: `min(100%, ${titleMin}px)` }}>
          <p className={total ? 'font-semibold' : fullTitle ? 'font-medium break-words' : 'line-clamp-2 font-medium break-words'}>{title}</p>
          {subtitle && <p className="text-[12.5px] break-words text-label-2">{subtitle}</p>}
        </div>
        <div className="ml-auto shrink-0 text-right">
          {valueLabel && <p className="text-[12px] text-label-2">{valueLabel}</p>}
          <p className="font-semibold">{value}</p>
        </div>
      </div>
      {/* Uma coluna no celular (em duas, "Taxa de poupança" saía cortada); duas com espaço. */}
      {items.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-0.5 text-[13px] @[26rem]:grid-cols-2">
          {items.map((item) => (
            <div key={item.label} className="flex min-w-0 items-baseline justify-between gap-2">
              <dt className="truncate text-label-2">{item.label}</dt>
              <dd className="shrink-0 text-right">{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}

// ---------------------------------------------------------------- tabela ou lista

/** Uma coluna de tabela, para estimar a largura que ela precisa (veja `tableWidth`). */
export interface TableColumn {
  /** Espaço dos dois lados, em px (`px-6`: 48; `px-3`: 24). */
  pad: number
  /** Cabeçalho (13 px), que quebra entre palavras; com `nowrap`, numa linha só. */
  header: string
  nowrap?: boolean
  /** Valores, percentuais, contagens e datas (14 px, numa linha só). */
  numbers?: string[]
  /** Nomes que quebram entre palavras (14 px): o mês, o ativo, o banco. */
  words?: string[]
  /** A linha de baixo, menor (12,5 px): `words` quebram entre palavras; `numbers` não quebram (CNPJ). */
  small?: { words?: string[]; numbers?: string[] }
  /** Nomes numa linha só (14 px), cortados com "…" em `cap` px: o grupo do personalizado. */
  line?: { texts: string[]; cap: number }
  /** Largura fixa ao lado do texto das linhas, em px (o ícone, a margem da etiqueta). */
  extra?: number
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean)
/** A maior palavra de `texts`, em px (letra de `px`), por cima. */
export const longestWord = (texts: string[], px: number) => Math.max(0, ...texts.flatMap(words).map((w) => nameMinWidth(w, px, 0)))
/** O mais largo de `texts`, numa linha só (valores, datas, CNPJ), em px, por cima. */
export const longestNumber = (texts: string[], px: number) => Math.max(0, ...texts.map((t) => Math.ceil(textEms(t) * px) + 1))
const oneLine = (text: string, px: number) => words(text).reduce((sum, w, i) => sum + nameMinWidth(w, px, 0) + (i ? Math.ceil(0.28 * px) : 0), 0)

/**
 * Largura mínima de uma tabela, em px, por cima: em cada coluna, o mais largo entre o cabeçalho e
 * o que ela mostra, mais o espaço dos lados (a tabela nunca fica mais estreita que isso; com menos
 * espaço, as colunas da direita saíam do cartão).
 */
export function tableWidth(columns: TableColumn[]): number {
  return columns.reduce((sum, c) => {
    const cells = Math.max(
      longestNumber(c.numbers ?? [], 14),
      longestWord(c.words ?? [], 14),
      longestWord(c.small?.words ?? [], 12.5),
      longestNumber(c.small?.numbers ?? [], 12.5),
      Math.max(0, ...(c.line?.texts ?? []).map((t) => Math.min(c.line!.cap, oneLine(t, 14)))),
    )
    const header = c.nowrap ? oneLine(c.header, 13) : longestWord([c.header], 13)
    return sum + c.pad + Math.max(header, (c.extra ?? 0) + cells)
  }, 0)
}

// Classes escritas por inteiro (o Tailwind só gera o CSS das que aparecem no código): a lista
// some a partir da largura do cartão (`@min`) e a tabela abaixo dela (`@max`), de 2 em 2rem.
const SWITCH: [string, string][] = [
  ['@min-[30rem]:hidden', '@max-[30rem]:hidden'],
  ['@min-[32rem]:hidden', '@max-[32rem]:hidden'],
  ['@min-[34rem]:hidden', '@max-[34rem]:hidden'],
  ['@min-[36rem]:hidden', '@max-[36rem]:hidden'],
  ['@min-[38rem]:hidden', '@max-[38rem]:hidden'],
  ['@min-[40rem]:hidden', '@max-[40rem]:hidden'],
  ['@min-[42rem]:hidden', '@max-[42rem]:hidden'],
  ['@min-[44rem]:hidden', '@max-[44rem]:hidden'],
  ['@min-[46rem]:hidden', '@max-[46rem]:hidden'],
  ['@min-[48rem]:hidden', '@max-[48rem]:hidden'],
  ['@min-[50rem]:hidden', '@max-[50rem]:hidden'],
  ['@min-[52rem]:hidden', '@max-[52rem]:hidden'],
  ['@min-[54rem]:hidden', '@max-[54rem]:hidden'],
  ['@min-[56rem]:hidden', '@max-[56rem]:hidden'],
  ['@min-[58rem]:hidden', '@max-[58rem]:hidden'],
  ['@min-[60rem]:hidden', '@max-[60rem]:hidden'],
  ['@min-[62rem]:hidden', '@max-[62rem]:hidden'],
  ['@min-[64rem]:hidden', '@max-[64rem]:hidden'],
  ['@min-[66rem]:hidden', '@max-[66rem]:hidden'],
  ['@min-[68rem]:hidden', '@max-[68rem]:hidden'],
  ['@min-[70rem]:hidden', '@max-[70rem]:hidden'],
  ['@min-[72rem]:hidden', '@max-[72rem]:hidden'],
  ['@min-[74rem]:hidden', '@max-[74rem]:hidden'],
  ['@min-[76rem]:hidden', '@max-[76rem]:hidden'],
  ['@min-[78rem]:hidden', '@max-[78rem]:hidden'],
]

/**
 * Tabela ou lista, pela largura do cartão (`@container`) comparada com a que a tabela precisa
 * (`tableWidth`, arredondada para cima de 2 em 2rem): a tabela quando cabe, a lista quando não. Vale
 * também na impressão (a folha A4 tem 43rem úteis). Um limite fixo, o mesmo para qualquer valor, ou
 * deixava as colunas da direita fora do cartão com valores altos ou trocava a tabela pela lista
 * onde ela cabia. Mais larga que o maior cartão (78rem): sempre a lista.
 */
export function listOrTable(px: number): { list: string; table: string } {
  const step = Math.ceil((px / 16 - 30) / 2)
  if (step >= SWITCH.length) return { list: '', table: 'hidden' }
  const [list, table] = SWITCH[Math.max(0, step)]
  return { list, table }
}
