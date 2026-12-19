// Investimentos: carteira pelo custo de aquisição, distribuição por tipo e operações de cada ativo.
//
// A carteira vai até hoje (operação agendada só entra na data dela) e acompanha a virada do
// dia. Clicar num tipo do gráfico (ou da legenda) mostra só as posições daquele tipo.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuChartNoAxesCombined, LuPlus, LuX } from 'react-icons/lu'
import { openEntry } from '../../app/entrySheet'
import { cn } from '../../lib/cn'
import { yearRange } from '../../lib/dates'
import { useToday } from '../../lib/useToday'
import { INVESTMENT_TYPE_MAP, positionKey } from '../../data/investments'
import { byDateThenCreation, earningsByKind, investedByType, investmentPositions, isOpenPosition } from '../../data/selectors'
import { useData } from '../../data/store'
import type { Investment, InvestmentTypeId } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, Donut, FitAmount, useHidden } from '../../ui/display'
import { Button, Card, CardHeader, EmptyState, PageHeader } from '../../ui/primitives'
import { useLookups } from '../EntryRow'
import { PositionRow } from './PositionRow'

/** Posições por vez na carteira ("Mostrar mais" traz as outras), como em Lançamentos. */
export const POSITIONS_PAGE = 200
const NO_OPERATIONS: Investment[] = []

export function Investments() {
  const data = useData()
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const lookups = useLookups(data)
  const { today } = useToday()
  const [showClosed, setShowClosed] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  /** Tipo sob o mouse ou o foco (destaque no gráfico). */
  const [hoverType, setHoverType] = useState<string | null>(null)
  /** Tipo escolhido com clique: filtra a carteira. */
  const [pickedType, setPickedType] = useState<InvestmentTypeId | null>(null)
  const year = Number(today.slice(0, 4))

  const positions = useMemo(() => investmentPositions(data, today), [data, today])
  const open = useMemo(() => positions.filter(isOpenPosition), [positions])
  const closed = useMemo(() => positions.filter((p) => !isOpenPosition(p)), [positions])
  const byType = useMemo(() => investedByType(positions), [positions])
  const totalCost = open.reduce((s, p) => s + p.cost, 0)
  const realized = positions.reduce((s, p) => s + p.realized, 0)
  const earningsYear = useMemo(() => {
    const { from } = yearRange(year)
    return [...earningsByKind(data, from, today).values()].reduce((a, b) => a + b, 0)
  }, [data, year, today])
  const futureCount = useMemo(() => data.investments.filter((i) => i.date > today).length, [data.investments, today])
  // Operações de cada ativo, numa passada pelo cofre: abrir uma posição não percorre de novo
  // todas as operações (com 100 mil, levava mais de um segundo, com a tela inteira redesenhada).
  const opsByKey = useMemo(() => {
    const map = new Map<string, Investment[]>()
    for (const inv of data.investments) {
      const key = positionKey(inv)
      const list = map.get(key)
      if (list) list.push(inv)
      else map.set(key, [inv])
    }
    return map
  }, [data.investments])
  // Histórico só da posição aberta, da operação mais nova para a mais antiga.
  const expandedOps = useMemo(
    () => (expanded === null ? NO_OPERATIONS : [...(opsByKey.get(expanded) ?? NO_OPERATIONS)].sort((a, b) => byDateThenCreation(b, a))),
    [opsByKey, expanded],
  )
  // Estável: as linhas da carteira não se redesenham quando outra posição abre ou fecha.
  const toggle = useCallback((key: string) => setExpanded((current) => (current === key ? null : key)), [])
  const scopeKey = `${pickedType}|${showClosed}`
  const [paging, setPaging] = useState({ key: scopeKey, limit: POSITIONS_PAGE })
  const limit = paging.key === scopeKey ? paging.limit : POSITIONS_PAGE

  const segments = byType.map((g) => ({
    key: g.key,
    value: g.total,
    color: INVESTMENT_TYPE_MAP[g.key as InvestmentTypeId].color,
    label: t(`investmentTypes.${g.key as InvestmentTypeId}`),
  }))
  // O tipo escolhido saiu da legenda (a última posição dele foi excluída ou resgatada inteira): o
  // filtro sai sozinho. Antes, o "× Ações" ficava e a carteira dizia "Nenhuma posição em carteira."
  // com outras posições abertas.
  const typeGone = pickedType !== null && !byType.some((g) => g.key === pickedType)
  useEffect(() => {
    if (typeGone) setPickedType(null)
  }, [typeGone])
  const pickedShown = typeGone ? null : pickedType
  const activeKey = hoverType ?? pickedShown
  const active = segments.find((s) => s.key === activeKey)
  const centerValue = active ? active.value : totalCost
  const share = (value: number) => (totalCost > 0 ? i18n.percent((value / totalCost) * 100, { digits: 1 }) : '')
  const pick = (key: string) => setPickedType((current) => (current === key ? null : (key as InvestmentTypeId)))

  const listRef = useRef<HTMLUListElement>(null)
  const legendRef = useRef<HTMLUListElement>(null)
  // Botão que some com o próprio clique (o último "Mostrar mais", o "×" do filtro): sem isto, o
  // foco ia para o corpo da página e o leitor de tela perdia o lugar. Depois do desenho, ele vai
  // para a primeira posição que apareceu ou para o tipo na legenda (que dá para escolher de novo).
  const focusNext = useRef<{ row: number } | { type: string } | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = null
    const target =
      'row' in next
        ? listRef.current?.children[next.row]?.querySelector<HTMLElement>('button')
        : (legendRef.current?.querySelector<HTMLElement>(`button[data-type="${next.type}"]`) ?? listRef.current?.querySelector<HTMLElement>('button'))
    target?.focus()
  })

  if (data.investments.length === 0) {
    return (
      <div>
        <PageHeader title={t('investments.title')} subtitle={t('investments.subtitle')} />
        <Card>
          <EmptyState
            icon={<LuChartNoAxesCombined />}
            title={t('investments.empty')}
            hint={t('investments.emptyHint')}
            action={
              <Button variant="primary" onClick={() => openEntry({ kind: 'investment' })}>
                <LuPlus className="size-4" aria-hidden />
                {t('investments.newOperation')}
              </Button>
            }
          />
        </Card>
      </div>
    )
  }

  const ofType = (list: typeof positions) => (pickedShown ? list.filter((p) => p.type === pickedShown) : list)
  const openShown = ofType(open)
  const closedShown = ofType(closed)
  const list = showClosed ? [...openShown, ...closedShown] : openShown
  const shown = list.length > limit ? list.slice(0, limit) : list
  const remaining = list.length - shown.length

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('investments.title')}
        subtitle={t('investments.subtitle')}
        actions={
          <Button variant="primary" onClick={() => openEntry({ kind: 'investment' })}>
            <LuPlus className="size-4" aria-hidden />
            {t('investments.newOperation')}
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: t('investments.totalCost'), cents: totalCost, cls: 'text-invest', signed: false },
          { label: t('investments.earningsYear', { year }), cents: earningsYear, cls: 'text-income', signed: false },
          // Com sinal e cor, como o resultado de cada posição encerrada na carteira ("+R$ 120,00").
          { label: t('investments.realized'), cents: realized, cls: realized < 0 ? 'text-expense' : realized > 0 ? 'text-income' : undefined, signed: realized !== 0 },
        ].map((s) => (
          // Valores no pé do cartão: no tablet, "Resultado em vendas e resgates" quebra em duas linhas
          // e o valor dele ficava mais baixo que os outros dois. A letra diminui para o valor caber
          // (antes, "R$ 1.122.962,96" passava da borda do cartão entre 640 e 1279 px).
          <Card key={s.label} className="fx-rise flex flex-col justify-between p-5">
            <p className="text-[13px] font-medium text-label-2">{s.label}</p>
            <FitAmount
              cents={s.cents}
              max="[--fit-max:24px]"
              wrapper="mt-1"
              sign={s.signed ? 'always' : 'auto'}
              className={cn('font-semibold tracking-[-0.02em]', s.cls)}
            />
          </Card>
        ))}
      </div>

      {/* grid-cols-1: no celular, um nome longo na carteira não alarga a coluna além da tela. Lado a
          lado só a partir de 1440 px (90rem), como os cartões do Início: abaixo disso (o notebook
          1366×768 com 125% dá 1093), a coluna do gráfico ficava tão estreita que a legenda espremia
          o nome do tipo ("Aç ões", "CD B…") ou o escondia. */}
      <div className="grid grid-cols-1 gap-4 min-[90rem]:grid-cols-5">
        <Card className="fx-rise p-6 @container min-[90rem]:col-span-2" aria-labelledby="inv-by-type">
          <h2 id="inv-by-type" className="text-[16.5px] font-semibold tracking-tight">
            {t('investments.byType')}
          </h2>
          {segments.length === 0 ? (
            <p className="mt-3 text-[14px] text-label-2">{t('investments.nothingOpen')}</p>
          ) : (
            // Com o cartão largo (sozinho na linha), a legenda vai ao lado do gráfico.
            <div className="mt-4 flex flex-col items-center gap-5 @xl:flex-row @xl:gap-8">
              <Donut
                segments={segments}
                size={200}
                label={segments.map((s) => `${s.label}${hidden ? '' : ` ${share(s.value)}`}`).join(', ')}
                activeKey={activeKey}
                onActiveChange={setHoverType}
                onSelect={pick}
                center={
                  // Cabe no furo do gráfico: nome longo quebra em até três linhas estreitas; valor longo diminui.
                  <div className="flex w-[112px] flex-col items-center">
                    <p className="line-clamp-3 max-w-[100px] text-[11.5px] leading-tight text-label-2">{active ? active.label : t('common.total')}</p>
                    {/* A letra diminui para caber no furo: antes, um total de trilhões passava por cima do anel. */}
                    <FitAmount cents={centerValue} max="[--fit-max:16.5px]" wrapper="w-full" animate={false} className="text-center font-semibold" />
                    {active && !hidden && <p className="text-[12.5px] text-label-2">{share(active.value)}</p>}
                  </div>
                }
              />
              <ul ref={legendRef} className="w-full space-y-1 @xl:min-w-0 @xl:flex-1">
                {segments.map((s) => (
                  <li key={s.key}>
                    {/* Botão: o tipo também é escolhido pelo teclado, e o clique filtra a carteira. */}
                    <button
                      type="button"
                      aria-pressed={pickedShown === s.key}
                      data-type={s.key}
                      onClick={() => pick(s.key)}
                      onPointerEnter={() => setHoverType(s.key)}
                      onPointerLeave={() => setHoverType(null)}
                      onFocus={() => setHoverType(s.key)}
                      onBlur={() => setHoverType(null)}
                      className={cn(
                        'flex w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-lg px-2 py-1.5 text-left text-[14px] transition-colors hover:bg-fill-2',
                        activeKey === s.key && 'bg-fill-2',
                        pickedShown === s.key && 'ring-2 ring-accent/60',
                      )}
                    >
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />
                      {/* No celular, o percentual vai para baixo do valor e o nome do tipo ganha a
                          largura, para "Fundos imobiliários (FII)" não virar "Fundos imob…". O nome
                          fica com pelo menos 9rem: se o valor não deixa (celular de 320 px, valores
                          de milhões), o valor desce para a linha de baixo em vez de cortar o nome no
                          meio da palavra. */}
                      <span className="line-clamp-2 min-w-0 flex-1 basis-36 break-words">{s.label}</span>
                      <span className="ml-auto flex shrink-0 items-center gap-2.5 max-sm:flex-col-reverse max-sm:items-end max-sm:gap-0">
                        {!hidden && <span className="tabular text-[13px] text-label-2">{share(s.value)}</span>}
                        {/* Largura mínima, não fixa: a partir de R$ 1 milhão (em espanhol, "1.000.000,00
                            BRL"), o valor passava da coluna e encostava no percentual. */}
                        <Amount cents={s.value} className="min-w-28 text-right font-medium max-sm:min-w-0" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card className="fx-rise min-[90rem]:col-span-3" aria-labelledby="inv-positions">
          <CardHeader
            id="inv-positions"
            title={t('investments.positions')}
            action={
              closedShown.length > 0 && (
                // Área de toque de 28 px sem mudar o desenho.
                <button
                  type="button"
                  onClick={() => setShowClosed((v) => !v)}
                  className="-mx-1.5 -my-1 rounded-md px-1.5 py-1 text-[13.5px] font-medium text-accent hover:underline"
                >
                  {showClosed ? t('investments.hideClosed') : t('investments.showClosedCount', { count: closedShown.length })}
                </button>
              )
            }
          />
          {(pickedShown || futureCount > 0) && (
            <div className="-mt-1 flex flex-wrap items-center gap-2 px-5 pb-2 text-[13px] text-label-2">
              {pickedShown && (
                <button
                  type="button"
                  onClick={() => {
                    focusNext.current = { type: pickedShown }
                    setPickedType(null)
                  }}
                  className="flex min-h-7 items-center gap-1 rounded-full bg-fill-2 py-0.5 pr-1.5 pl-2.5 font-medium text-label hover:bg-fill"
                  aria-label={t('investments.clearType', { type: t(`investmentTypes.${pickedShown}`) })}
                >
                  {t(`investmentTypes.${pickedShown}`)}
                  <LuX className="size-3.5" aria-hidden />
                </button>
              )}
              {futureCount > 0 && <span>{t('investments.futureOps', { count: futureCount })}</span>}
            </div>
          )}
          {list.length === 0 ? (
            <p className="px-5 pb-5 text-[14px] text-label-2">{t('investments.nothingOpen')}</p>
          ) : (
            <>
              <ul ref={listRef} className="px-2 pb-2">
                {shown.map((p) => (
                  <PositionRow
                    key={p.key}
                    position={p}
                    bankName={lookups.banks.get(p.bankId)?.name ?? '—'}
                    expanded={expanded === p.key}
                    onToggle={toggle}
                    operations={expanded === p.key ? expandedOps : NO_OPERATIONS}
                    lookups={lookups}
                    today={today}
                  />
                ))}
              </ul>
              {remaining > 0 && (
                <div className="flex justify-center px-5 pb-5">
                  <Button
                    onClick={() => {
                      if (remaining <= POSITIONS_PAGE) focusNext.current = { row: limit }
                      setPaging({ key: scopeKey, limit: limit + POSITIONS_PAGE })
                    }}
                  >
                    {t('investments.showMore', { count: remaining })}
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
