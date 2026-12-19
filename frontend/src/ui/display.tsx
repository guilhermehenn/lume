// Exibição: valores (com modo privacidade), números que contam, avatares e gráficos.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LuArrowDownRight, LuArrowUpRight } from 'react-icons/lu'
import { cn } from '../lib/cn'
import { useSettings } from '../data/store'
import { useI18n } from '../i18n'
import { Icon } from './icons'

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

/** Último valor não nulo: mantém o texto de um diálogo enquanto ele fecha com animação. */
export function useLatest<T>(value: T | null): T | null {
  const ref = useRef<T | null>(value)
  if (value !== null) ref.current = value
  return value ?? ref.current
}

/** Monta depois do primeiro quadro: usado para animar barras e arcos a partir do zero. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setMounted(true)))
    return () => cancelAnimationFrame(id)
  }, [])
  return mounted
}

// ---------------------------------------------------------------- valores

/** O que aparece no lugar de um número com "Ocultar valores" ligado. */
export const MASK = '•••••'

export function useHidden(): boolean {
  return useSettings().hideValues
}

/** Um valor oculto: a máscara na tela e "Valor oculto" para o leitor de tela. */
export function Masked({ className }: { className?: string }) {
  const i18n = useI18n()
  return (
    <span className={cn('tabular amount-hidden', className)} aria-label={i18n.t('common.hidden')}>
      {MASK}
    </span>
  )
}

/**
 * Valor em dinheiro. tone: 'kind' pinta pelo tipo (receita verde, despesa vermelha, investimento roxo);
 * 'sign' pinta pelo sinal.
 */
export function Amount({
  cents,
  kind,
  tone = 'none',
  sign = 'auto',
  className,
  animate = false,
}: {
  cents: number
  kind?: 'income' | 'expense' | 'investment'
  tone?: 'none' | 'kind' | 'sign'
  sign?: 'auto' | 'always' | 'never' | 'kind'
  className?: string
  animate?: boolean
}) {
  const i18n = useI18n()
  const hidden = useHidden()
  const value = sign === 'kind' && kind === 'expense' ? -Math.abs(cents) : cents
  const signMode = sign === 'kind' ? (kind === 'expense' || kind === 'income' ? 'always' : 'never') : sign
  const color =
    tone === 'kind'
      ? kind === 'income'
        ? 'text-income'
        : kind === 'expense'
          ? 'text-label'
          : kind === 'investment'
            ? 'text-invest'
            : undefined
      : tone === 'sign'
        ? value < 0
          ? 'text-expense'
          : value > 0
            ? 'text-income'
            : undefined
        : undefined
  if (hidden) return <Masked className={className} />
  const format = (v: number) => i18n.money(v, { sign: signMode })
  return (
    <span className={cn('tabular', color, className)}>{animate ? <AnimatedNumber value={value} format={format} /> : format(value)}</span>
  )
}

/**
 * Valor que diminui para caber na largura que tem, em vez de ser cortado: até o tamanho do desenho
 * (`--fit-max`, em `max`) e, com pouco espaço, na medida do próprio texto (`textEms`). O corte com
 * "…" sobra só para o meio da animação de um valor maior. Usado no Início e nos totais de
 * Lançamentos. `wrapper`: classes da caixa que mede a largura (numa linha flexível, ela precisa de
 * `flex-1`: medindo a si mesma, ela não teria largura).
 */
export function FitAmount({
  cents,
  max,
  className,
  wrapper,
  minSize,
  sign = 'auto',
  animate = true,
}: {
  cents: number
  max: string
  className?: string
  wrapper?: string
  /** Sinal, como no `Amount` (o "+" entra na medida da largura). */
  sign?: 'auto' | 'always'
  /** Contagem animada ao mudar o valor (o centro de um gráfico, que muda com o mouse, não anima). */
  animate?: boolean
  /**
   * Menor letra aceitável, em px: a caixa pede pelo menos a largura do valor nesse tamanho (ou a
   * linha inteira). Numa linha flexível que quebra, o valor desce para a linha de baixo em vez de
   * encolher abaixo disso.
   */
  minSize?: number
}) {
  const i18n = useI18n()
  const hidden = useHidden()
  const ems = Math.max(1, textEms(hidden ? MASK : i18n.money(cents, { sign })))
  return (
    <span className={cn('block min-w-0 @container', max, wrapper)} style={minSize ? { minWidth: `min(100%, ${Math.ceil(ems * minSize)}px)` } : undefined}>
      <span className="block" style={{ fontSize: `min(var(--fit-max), ${(100 / ems).toFixed(2)}cqi)` }}>
        <Amount cents={cents} sign={sign} animate={animate} className={cn('block truncate', className)} />
      </span>
    </span>
  )
}

/**
 * Largura do texto em "em", por cima, no Inter semibold com algarismos tabulares (medido no
 * navegador): algarismo e sinal de menos 0,647; ponto, vírgula e espaço 0,269; letras e símbolos até
 * 0,736 (o "U" de "US$"). Uma média por caractere não serve: "R$864,197.53" (inglês, sem espaço e com
 * mais algarismos) é mais largo por caractere que "R$ 5.876,01" e era cortado.
 */
/** Largura de um caractere do nome, em "em", no Inter médio, um pouco acima da medida no navegador. */
function nameCharEms(c: string): number {
  if (/[mw]/.test(c)) return 0.9
  if (/[MW]/.test(c)) return 1
  if (/[ijl]/.test(c)) return 0.3
  if (/[IJ]/.test(c)) return 0.35
  if (/[frt]/.test(c)) return 0.45
  if (/\p{Lu}/u.test(c)) return 0.75
  if (/\p{Ll}/u.test(c)) return 0.6
  if (/\d/.test(c)) return 0.66
  if (/\p{Extended_Pictographic}/u.test(c)) return 1.25
  return 0.6
}

/**
 * Largura mínima, em px, do nome numa linha em que o valor desce quando falta espaço (letra de
 * `px`): a do nome numa linha, se couber em `floor` (9rem); senão, a menor que o deixa inteiro em
 * duas linhas, quebrando entre palavras (e nunca menos que `floor`). Uma conta só pela largura numa
 * linha (60% dela) deixava nomes curtos sem o valor ao lado ("Nubank" a 360 px) ou cortava os de
 * três palavras. Com `floor` 0, o nome vai para duas linhas antes de o valor descer (os cartões de
 * Categorias, em que o total do mês fica ao lado do nome sempre que cabe).
 */
export function nameMinWidth(text: string, px: number, floor = 144): number {
  const space = 0.28
  const words = text.trim().split(/\s+/).map((word) => [...word].reduce((sum, c) => sum + nameCharEms(c), 0))
  const oneLine = words.reduce((sum, w) => sum + w, 0) + space * (words.length - 1)
  let twoLines = oneLine
  let left = -space
  for (let k = 0; k < words.length - 1; k++) {
    left += space + words[k]
    twoLines = Math.min(twoLines, Math.max(left, oneLine - left - space))
  }
  // 2 px de folga para o arredondamento do navegador.
  return Math.ceil(Math.min(oneLine * px, Math.max(twoLines * px, floor))) + 2
}

export function textEms(text: string): number {
  let ems = 0
  for (const char of text) ems += /[\d−-]/.test(char) ? 0.65 : /[.,\s]/.test(char) ? 0.27 : 0.74
  return ems
}

export function AnimatedNumber({ value, format, duration = 900 }: { value: number; format: (v: number) => string; duration?: number }) {
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0)
  const from = useRef(shown)
  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(value)
      return
    }
    // O início é o primeiro quadro, não a hora do efeito: o horário que o navegador passa ao quadro
    // pode ser anterior, e com o tempo negativo a conta andava para trás (um "−R$" piscando ao
    // mostrar os valores de novo; um valor que subia recuava antes de subir).
    let start: number | undefined
    const initial = from.current
    let frame = 0
    const tick = (now: number) => {
      start ??= now
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 4)
      const current = Math.round(initial + (value - initial) * eased)
      from.current = current
      setShown(current)
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, duration])
  return <>{format(shown)}</>
}

export function ChangeBadge({ value, className }: { value: number; className?: string }) {
  const i18n = useI18n()
  const up = value > 0
  const flat = Math.abs(value) < 0.005
  const ArrowIcon = up ? LuArrowUpRight : LuArrowDownRight
  return (
    <span
      className={cn(
        'tabular inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[12.5px] font-semibold',
        flat ? 'bg-fill-2 text-label-2' : up ? 'bg-income/15 text-income-strong' : 'bg-expense/15 text-expense-strong',
        className,
      )}
    >
      {!flat && <ArrowIcon className="size-3" aria-hidden />}
      {i18n.percent(value, { sign: true })}
    </span>
  )
}

// ---------------------------------------------------------------- avatares

function readableText(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.45 ? '#1c1c1e' : '#ffffff'
}

const STOPWORDS = new Set(['de', 'do', 'da', 'dos', 'das', 'e'])

export function monogram(name: string): string {
  // Só palavras com letra ou número, e a primeira letra delas: um emoji no nome ("🐷 Porquinho") não
  // vira "�" (antes, saía metade do emoji).
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w) && !STOPWORDS.has(w.toLowerCase()))
  const acronym = words.find((w) => /^[A-Z0-9]{2,3}$/.test(w) && /[A-Z]/.test(w))
  if (acronym) return acronym
  const initial = (w: string) => w.match(/[\p{L}\p{N}]/u)![0]
  if (words.length >= 2) return (initial(words[0]) + initial(words[1])).toUpperCase()
  if (words.length === 1) return initial(words[0]).toUpperCase()
  // Nome só com emoji ou símbolos: o primeiro deles, inteiro.
  const [first] = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name.trim())
  return first?.segment ?? '?'
}

export function BankAvatar({ name, color, size = 'md' }: { name: string; color: string; size?: 'sm' | 'md' | 'lg' }) {
  const text = monogram(name)
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full font-semibold tracking-tight shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.18)]',
        size === 'sm' ? 'size-7 text-[11.5px]' : size === 'lg' ? 'size-12 text-[16.5px]' : 'size-10 text-[13px]',
        text.length > 2 && size !== 'lg' && 'text-[10px]',
      )}
      style={{ background: color, color: readableText(color) }}
    >
      {text}
    </span>
  )
}

const TONE_SIZES = {
  28: 'size-7 rounded-[8px] [&>svg]:size-4',
  32: 'size-8 rounded-[9px] [&>svg]:size-4',
  40: 'size-10 rounded-[10px] [&>svg]:size-5',
  48: 'size-12 rounded-[12px] [&>svg]:size-6',
}

/**
 * Ícone num quadrado com um fundo leve da cor (categorias, ações e opções). O desenho usa a cor
 * puxada para o texto do tema (`--lume-icon-mix`), para contrastar no escuro e no claro, inclusive
 * com cores claras como o amarelo. `color` aceita qualquer cor CSS, inclusive `var(--lume-…)`.
 */
export function ToneIcon({ color, size = 40, round = false, children }: { color: string; size?: keyof typeof TONE_SIZES; round?: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center', TONE_SIZES[size], round && 'rounded-full')}
      style={{
        background: `color-mix(in oklab, ${color} 18%, transparent)`,
        color: `color-mix(in oklab, ${color} var(--lume-icon-mix), var(--lume-label))`,
      }}
    >
      {children}
    </span>
  )
}

export function CategoryIcon({ icon, color, size = 'md' }: { icon: string; color: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <ToneIcon color={color} size={size === 'sm' ? 28 : size === 'lg' ? 48 : 40}>
      <Icon name={icon} />
    </ToneIcon>
  )
}

// ---------------------------------------------------------------- gráficos

export interface Segment {
  key: string
  value: number
  color: string
  label: string
}

export function Donut({
  segments,
  size = 180,
  thickness = 16,
  center,
  label,
  activeKey,
  onActiveChange,
  onSelect,
}: {
  segments: Segment[]
  size?: number
  thickness?: number
  center?: ReactNode
  label: string
  activeKey?: string | null
  onActiveChange?: (key: string | null) => void
  /** Clique numa fatia (só o mouse: pelo teclado, a escolha é pela legenda, que tem botões). */
  onSelect?: (key: string) => void
}) {
  const mounted = useMounted()
  // Com "Ocultar valores", o anel fica neutro: o tamanho das fatias revelaria a proporção de cada
  // uma, que a legenda já esconde (como a barra do mês no Início).
  const hidden = useHidden()
  const total = hidden ? 0 : segments.reduce((s, x) => s + Math.max(0, x.value), 0)
  const r = 50 - thickness / 2
  const c = 2 * Math.PI * r
  const gap = segments.length > 1 ? 0.6 : 0
  let offset = 0
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {/* overflow-visible: a fatia destacada engrossa e passa da borda do desenho; cortada, ficava
          com a borda de fora reta. */}
      <svg viewBox="0 0 100 100" className="size-full -rotate-90 overflow-visible" role="img" aria-label={label}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--lume-fill-2)" strokeWidth={thickness} />
        {total > 0 &&
          segments.map((s) => {
            const length = (Math.max(0, s.value) / total) * c
            const dash = Math.max(0, length - gap)
            const node = (
              <circle
                key={s.key}
                cx="50"
                cy="50"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={activeKey === s.key ? thickness + 3 : thickness}
                strokeDasharray={mounted ? `${dash} ${c - dash}` : `0 ${c}`}
                strokeDashoffset={-offset}
                // Cursor de clique só quando o clique faz algo (em Relatórios, a fatia só destaca).
                className={cn('transition-[stroke-dasharray,stroke-width,opacity] duration-[900ms] ease-out-expo', onSelect && 'cursor-pointer')}
                style={{ opacity: activeKey && activeKey !== s.key ? 0.35 : 1 }}
                onPointerEnter={() => onActiveChange?.(s.key)}
                onPointerLeave={() => onActiveChange?.(null)}
                onClick={onSelect && (() => onSelect(s.key))}
              >
                <title>{s.label}</title>
              </circle>
            )
            offset += length
            return node
          })}
      </svg>
      {/* Sem pointer-events: a camada do centro cobre o anel inteiro e engolia o mouse das fatias
          (nem o destaque nem o clique chegavam a elas). */}
      {center && <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">{center}</div>}
    </div>
  )
}

export function ProgressBar({ value, max, color, className }: { value: number; max: number; color: string; className?: string }) {
  const mounted = useMounted()
  // Com os valores ocultos, o trilho fica vazio: o tamanho da barra revelaria a proporção.
  const hidden = useHidden()
  const pct = max > 0 && !hidden ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-fill-2', className)} aria-hidden>
      <div className="h-full rounded-full transition-[width] duration-[900ms] ease-out-expo" style={{ width: mounted ? `${pct}%` : '0%', background: color }} />
    </div>
  )
}

export interface BarSeries {
  key: string
  label: string
  color: string
}

export interface BarGroup {
  key: string
  label: string
  values: Record<string, number>
  title?: string
}

/** Colunas agrupadas (ex.: receitas × despesas por mês). */
/** Largura mínima de um rótulo de mês ("Dez", "Sept.") para não sair cortado. */
const BAR_LABEL_MIN = 30

export function BarChart({
  groups,
  series,
  height = 180,
  format,
  label,
}: {
  groups: BarGroup[]
  series: BarSeries[]
  height?: number
  format: (v: number) => string
  label: string
}) {
  const { t } = useI18n()
  const hidden = useHidden()
  const [active, setActive] = useState<number | null>(null)
  const max = useMemo(() => Math.max(1, ...groups.flatMap((g) => series.map((s) => Math.max(0, g.values[s.key] ?? 0)))), [groups, series])
  const empty = groups.every((g) => series.every((s) => !(g.values[s.key] ?? 0)))
  // Com muitos meses (12 no celular, 36 no computador), os rótulos não cabem todos: um a cada
  // tantos, contando do mais recente, que nunca some.
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const stride = width > 0 && groups.length > 0 ? Math.max(1, Math.ceil(BAR_LABEL_MIN / (width / groups.length))) : 1
  // Leitores de tela ouvem os números de cada mês (o desenho sozinho não diz nada a eles); com os
  // valores ocultos, só o título.
  const spoken = hidden || empty ? label : `${label}: ${groups.map((g) => `${g.title ?? g.label}: ${series.map((s) => `${s.label} ${format(g.values[s.key] ?? 0)}`).join(', ')}`).join('; ')}`
  const current = active !== null ? groups[active] : null
  return (
    <div ref={box} className="relative" role="img" aria-label={spoken}>
      <div className="flex items-end gap-[3%] px-1" style={{ height }} onPointerLeave={() => setActive(null)}>
        {groups.map((g, gi) => (
          <div
            key={g.key}
            className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-[3px] rounded-md"
            onPointerEnter={() => setActive(gi)}
          >
            <div className={cn('absolute inset-x-[-2px] inset-y-0 rounded-md transition-colors', active === gi && !hidden && 'bg-fill-2')} />
            {/* Com os valores ocultos, barras iguais e neutras: a altura revelaria a proporção
                entre os meses e entre receitas e despesas (a taxa de poupança, que está oculta). */}
            {series.map((s) => {
              const v = Math.max(0, g.values[s.key] ?? 0)
              return (
                <div
                  key={s.key}
                  className={cn('fx-grow relative w-full max-w-[18px] rounded-t-[4px] rounded-b-[2px]', hidden && 'bg-fill')}
                  data-bar={hidden ? 'hidden' : undefined}
                  style={{
                    height: hidden ? '40%' : `${Math.max(v > 0 ? 2 : 0, (v / max) * 100)}%`,
                    background: hidden ? undefined : s.color,
                  }}
                />
              )
            })}
          </div>
        ))}
      </div>
      {empty && !hidden && (
        <p className="pointer-events-none absolute inset-x-0 top-0 grid place-items-center text-[14px] text-label-2" style={{ height }}>
          {t('reports.noData')}
        </p>
      )}
      <div className="mt-2 flex gap-[3%] px-1" aria-hidden>
        {groups.map((g, gi) => (
          // Sem cortar: o rótulo pode passar para os lados, onde os vizinhos estão sem rótulo.
          <div key={g.key} className={cn('min-w-0 flex-1 text-center text-[12px] whitespace-nowrap text-label-2 capitalize', active === gi && 'text-label')}>
            {(groups.length - 1 - gi) % stride === 0 ? g.label : ''}
          </div>
        ))}
      </div>
      {current && !hidden && (
        <div className="bg-popover pointer-events-none absolute top-0 left-1/2 z-10 -translate-x-1/2 -translate-y-2 rounded-xl px-3 py-2 text-[13px] shadow-card ring-1 ring-sep/60 fx-fade">
          <div className="mb-1 font-semibold capitalize">{current.title ?? current.label}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center gap-2 whitespace-nowrap">
              <span className="size-2 rounded-full" style={{ background: s.color }} />
              <span className="text-label-2">{s.label}</span>
              <span className="tabular ml-auto pl-3 font-medium">{format(current.values[s.key] ?? 0)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-label-2">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  )
}
