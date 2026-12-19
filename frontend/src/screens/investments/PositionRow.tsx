// Uma posição da carteira: ativo, custo (ou resultado, se encerrada) e, aberta, os números do
// ativo, os atalhos de nova operação já preenchidos e o histórico de operações.

import { memo, useEffect, useId, useRef, useState } from 'react'
import { LuChevronDown, LuMinus, LuPlus, LuTrendingUp } from 'react-icons/lu'
import { openEntry } from '../../app/entrySheet'
import { cn } from '../../lib/cn'
import { formatIrpf, INVESTMENT_TYPE_MAP, irpfCode } from '../../data/investments'
import { isOpenPosition, type Position } from '../../data/selectors'
import type { Investment, InvestmentOperation } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, CategoryIcon, nameMinWidth, useHidden } from '../../ui/display'
import { Badge, Button } from '../../ui/primitives'
import { EntryRow, type Lookups } from '../EntryRow'

/**
 * Operações por vez no histórico de uma posição ("Mostrar mais" traz as outras). Uma poupança com
 * rendimento lançado todo dia chega a milhares: com 5.000, abrir a posição levava 8,7 s.
 */
export const HISTORY_PAGE = 50

/** Campos que descrevem o ativo: a nova operação nasce com eles preenchidos. */
const ASSET_FIELDS = [
  'type',
  'bankId',
  'asset',
  'issuer',
  'issuerCnpj',
  'indexer',
  'rate',
  'maturity',
  'dailyLiquidity',
  'incentivized',
  'fixedIncomeEtf',
  'fundClass',
  'plan',
  'cryptoClass',
  'treasuryTitle',
] as const satisfies readonly (keyof Investment)[]

export function presetFrom(last: Investment, operation: InvestmentOperation) {
  const preset: Partial<Pick<Investment, (typeof ASSET_FIELDS)[number] | 'earningKind'>> & { operation: InvestmentOperation } = { operation }
  for (const field of ASSET_FIELDS) (preset as Record<string, unknown>)[field] = last[field]
  // O que um FII distribui é "Rendimento de FII". Sem isso, o campo ficava em "Selecione" e o
  // rendimento era gravado como "Outro", separado dos outros rendimentos do FII no relatório do IR.
  if (operation === 'earning' && last.type === 'fii') preset.earningKind = 'fii_income'
  return preset
}

/** Memorizada: abrir uma posição ou passar o mouse no gráfico não redesenha as outras. */
export const PositionRow = memo(function PositionRow({
  position: p,
  bankName,
  expanded,
  onToggle,
  operations,
  lookups,
  today,
}: {
  position: Position
  /** Posição na lista, só para escalonar a animação de entrada. */
  bankName: string
  expanded: boolean
  onToggle: (key: string) => void
  operations: Investment[]
  lookups: Lookups
  /** Operações depois de hoje ainda não contam na posição: o histórico as marca como agendadas. */
  today: string
}) {
  const i18n = useI18n()
  const { t } = i18n
  const hidden = useHidden()
  const meta = INVESTMENT_TYPE_MAP[p.type]
  const isOpen = isOpenPosition(p)
  const code = irpfCode(p.last)
  const panelId = useId()
  const codeLabel = code ? t('investments.irpfBadge', { group: code.group, code: code.code }) : t('form.irpfNone')
  const [limit, setLimit] = useState(HISTORY_PAGE)
  // Fechou a posição: ao abrir de novo, o histórico volta às primeiras.
  useEffect(() => {
    if (!expanded) setLimit(HISTORY_PAGE)
  }, [expanded])
  const shownOps = operations.length > limit ? operations.slice(0, limit) : operations
  const rest = operations.length - shownOps.length
  const historyRef = useRef<HTMLDivElement>(null)
  // O último "Mostrar mais" some com o clique: o foco vai para a primeira operação que apareceu.
  const focusRow = useRef<number | null>(null)
  useEffect(() => {
    const row = focusRow.current
    if (row === null) return
    focusRow.current = null
    historyRef.current?.querySelectorAll<HTMLElement>(':scope > button')[row]?.focus()
  }, [limit])
  return (
    <li className={cn('fx-rise rounded-xl transition-colors', expanded && 'bg-fill-2/60')}>
      {/* O nome pede a largura que o deixa inteiro em duas linhas (nameMinWidth): se o valor não deixa
          (celular com valores de dezenas de milhares, ou no teto), o valor desce para a linha de
          baixo. Antes, no celular, o nome ficava com 96 a 126 px ("Fundo Multimer…", e os dois
          "Tesouro IPCA+ …" iguais) ou sumia. Um nome curto ("PETR4") não faz a linha quebrar. */}
      <button type="button" onClick={() => onToggle(p.key)} aria-expanded={expanded} aria-controls={panelId} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-3 text-left hover:bg-fill-2">
        <CategoryIcon icon={meta.icon} color={meta.color} />
        {/* 100% − 3,25rem: nunca mais que o espaço ao lado do ícone (40 px e o espaço de 12 px),
            senão um nome comprido descia para baixo do ícone. */}
        <span className="min-w-0 flex-1" style={{ minWidth: `min(100% - 3.25rem, ${nameMinWidth(p.asset, 15)}px)` }}>
          <span className="flex min-w-0 items-center gap-2">
            {/* Em até duas linhas (um nome de até 80 caracteres aparece inteiro no title, com o
                mouse em cima). */}
            <span title={p.asset} className={cn('line-clamp-2 min-w-0 break-words text-[15px] font-medium', !isOpen && 'text-label-2')}>
              {p.asset}
            </span>
            {/* No celular, o código do IR sai da linha (ele quebrava em três e espremia o nome do
                ativo) e aparece na posição aberta. */}
            <Badge title={codeLabel} aria-label={codeLabel} className="shrink-0 whitespace-nowrap max-sm:hidden">
              {formatIrpf(code)}
            </Badge>
            {!isOpen && <Badge className="shrink-0 whitespace-nowrap">{t('investments.closedBadge')}</Badge>}
          </span>
          <span className="block truncate text-[13px] text-label-2">
            {t(`investmentTypes.${p.type}`)} · {bankName}
            {p.last.maturity && <> · {t('investments.maturity', { date: i18n.date(p.last.maturity, 'short') })}</>}
          </span>
        </span>
        {/* O valor e a seta descem juntos. */}
        <span className="ml-auto flex shrink-0 items-center gap-3">
          <span className="text-right">
            {isOpen ? (
              <>
                <Amount cents={p.cost} className="block text-[15px] font-semibold" />
                {/* Quantidade × preço de mercado diria o valor: com "Ocultar valores", não aparece. */}
                {p.quantity > 0 && !hidden && (
                  <span className="tabular block text-[12.5px] text-label-2">
                    {/* No celular, só a quantidade (o preço médio fica na posição aberta): a coluna
                        estreita deixa espaço para o nome do ativo, que antes virava "Tesouro IP…". */}
                    <span className="sm:hidden">{t('investments.opQuantity', { quantity: i18n.number(p.quantity, 8) })}</span>
                    <span className="max-sm:hidden">
                      {i18n.number(p.quantity, 8)}
                      {p.averagePrice !== null && (
                        <>
                          {' × '}
                          <Amount cents={p.averagePrice} />
                        </>
                      )}
                    </span>
                  </span>
                )}
              </>
            ) : (
              // Encerrada: o custo é zero; o que interessa é quanto ganhou ou perdeu.
              <>
                <Amount cents={p.realized} sign="always" className={cn('block text-[15px] font-semibold', p.realized < 0 ? 'text-expense' : 'text-income')} />
                <span className="block text-[12.5px] text-label-2">{t('investments.result')}</span>
              </>
            )}
          </span>
          <LuChevronDown className={cn('size-4 shrink-0 text-label-3 transition-transform duration-300 ease-apple', expanded && 'rotate-180')} aria-hidden />
        </span>
      </button>
      {expanded && (
        <div id={panelId} className="fx-fade px-3 pb-3">
          <div className="mb-2 space-y-0.5 text-[13px] text-label-2 sm:hidden">
            <p>{codeLabel}</p>
            {isOpen && p.averagePrice !== null && (
              <p>
                {t('investments.averagePrice')} <Amount cents={p.averagePrice} className="font-medium text-label" />
              </p>
            )}
          </div>
          <div className="mb-2 grid grid-cols-3 gap-2 text-[13px]">
            <Mini label={t('investments.earnings')} cents={p.earnings} />
            <Mini label={t('investments.realized')} cents={p.realized} />
            <Mini label={t('reports.taxWithheld')} cents={p.taxWithheld} />
          </div>
          <div className="mb-2 flex flex-wrap gap-2">
            <Button size="sm" variant="tinted" onClick={() => openEntry({ kind: 'investment', preset: presetFrom(p.last, 'contribution') })}>
              <LuPlus className="size-3.5" aria-hidden />
              {t('operations.contribution')}
            </Button>
            {isOpen && (
              <Button size="sm" variant="tinted" onClick={() => openEntry({ kind: 'investment', preset: presetFrom(p.last, 'redemption') })}>
                <LuMinus className="size-3.5" aria-hidden />
                {t('operations.redemption')}
              </Button>
            )}
            <Button size="sm" variant="tinted" onClick={() => openEntry({ kind: 'investment', preset: presetFrom(p.last, 'earning') })}>
              <LuTrendingUp className="size-3.5" aria-hidden />
              {t('operations.earning')}
            </Button>
          </div>
          <div ref={historyRef} className="rounded-xl bg-surface/70">
            {shownOps.map((inv) => (
              <EntryRow
                key={inv.id}
                inPosition
                future={inv.date > today}
                lookups={lookups}
                entry={{ entryKind: 'investment', id: inv.id, date: inv.date, amount: inv.amount, createdAt: inv.createdAt, inv }}
              />
            ))}
          </div>
          {rest > 0 && (
            <div className="mt-2 flex justify-center">
              <Button
                size="sm"
                onClick={() => {
                  if (rest <= HISTORY_PAGE) focusRow.current = limit
                  setLimit(limit + HISTORY_PAGE)
                }}
              >
                {t('investments.showMore', { count: rest })}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  )
})

function Mini({ label, cents }: { label: string; cents: number }) {
  return (
    // Rótulo que quebra de linha não desalinha os valores: eles ficam todos no pé do quadro.
    <div className="flex flex-col justify-between gap-0.5 rounded-lg bg-surface/70 px-2.5 py-1.5">
      <p className="leading-snug text-label-2">{label}</p>
      <Amount cents={cents} className="font-semibold" />
    </div>
  )
}
