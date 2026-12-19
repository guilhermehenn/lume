// Calendário do Lume: o painel do campo de data, com as vistas de dias, meses e anos (o título
// troca a vista, como no iPhone). Teclado e leitores de tela no padrão "Date Picker Dialog" da APG.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu'
import { useI18n } from '../i18n'
import { cn } from '../lib/cn'
import {
  addDays,
  addMonths,
  addMonthsClamped,
  clampDate,
  daysInMonth,
  FIRST_DAY,
  isEntryDate,
  MAX_DATE,
  MIN_DATE,
  monthGrid,
  monthOf,
  monthRange,
  weekdayIndex,
  weekdayNames,
  yearPageStart,
  type ISODate,
  type MonthKey,
} from '../lib/dates'

type View = 'days' | 'months' | 'years'

const pad = (n: number) => String(n).padStart(2, '0')

/** Item de mês ou de ano: hoje em azul, o da vista com fundo azul leve, fora do limite apagado. */
function cellTone({ selected, current, off }: { selected: boolean; current: boolean; off: boolean }) {
  if (selected) return 'bg-accent/15 font-semibold text-accent-strong'
  if (off) return 'text-label-3'
  return cn('hover:bg-fill-2', current ? 'font-semibold text-accent hover:text-accent-strong' : 'text-label')
}

export function Calendar({
  value,
  min,
  max,
  today,
  onPick,
}: {
  /** O valor do campo: a data escolhida (AAAA-MM-DD) ou outro texto (sem escolha). */
  value: string
  min: ISODate
  max: ISODate
  today: ISODate
  onPick: (date: ISODate) => void
}) {
  const i18n = useI18n()
  const { t } = i18n
  const firstDay = FIRST_DAY[i18n.language]
  // O que dá para escolher; o teclado anda até 1900 e 2199 e passa pelos dias apagados.
  const low = min > MIN_DATE ? min : MIN_DATE
  const high = max < MAX_DATE ? max : MAX_DATE
  const selected = isEntryDate(value) ? value : undefined
  const [view, setView] = useState<View>('days')
  const [active, setActive] = useState<ISODate>(() => selected ?? clampDate(today, low, high))
  /** O mês (ou o ano) que estava na vista ao trocar para meses ou anos: fica com fundo azul leve. */
  const [origin, setOrigin] = useState(active)
  /** O dia ao sair da vista de dias: volta ajustado ao mês escolhido (31 → 28 em fevereiro). */
  const [day, setDay] = useState(() => Number(active.slice(8)))
  /** Leva o foco ao item ativo no próximo desenho (ao abrir, pelo teclado e ao trocar de vista). */
  const focusActive = useRef(true)
  const body = useRef<HTMLDivElement>(null)
  const liveId = useId()

  useEffect(() => {
    if (!focusActive.current) return
    focusActive.current = false
    body.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
  })

  const year = Number(active.slice(0, 4))
  const month = monthOf(active)
  const pageStart = yearPageStart(year)
  const outside = (from: ISODate, to: ISODate) => to < low || from > high

  const go = (next: ISODate, focus = true) => {
    focusActive.current = focus
    setActive(clampDate(next, MIN_DATE, MAX_DATE))
  }

  /** A seta ‹ ou › fica desativada quando o mês (ou o ano, ou a página de anos) vizinho está todo fora do limite. */
  const blocked = (date: ISODate, dir: -1 | 1): boolean => {
    const y = Number(date.slice(0, 4))
    if (view === 'days') {
      const range = monthRange(addMonths(monthOf(date), dir))
      return outside(range.from, range.to)
    }
    if (view === 'months') return outside(`${y + dir}-01-01`, `${y + dir}-12-31`)
    const start = yearPageStart(y) + dir * 12
    return outside(`${start}-01-01`, `${start + 11}-12-31`)
  }
  const stepMonths = view === 'days' ? 1 : view === 'months' ? 12 : 144
  const shift = (dir: -1 | 1) => {
    const next = clampDate(addMonthsClamped(active, dir * stepMonths), MIN_DATE, MAX_DATE)
    // Com a seta desativada depois do clique, o foco não se perde: vai para o item ativo.
    go(next, blocked(next, dir))
  }

  const zoomOut = () => {
    if (view === 'days') setDay(Number(active.slice(8)))
    setOrigin(active)
    focusActive.current = true
    setView(view === 'days' ? 'months' : 'years')
  }
  const chooseMonth = (target: MonthKey) => {
    if (outside(monthRange(target).from, monthRange(target).to)) return
    const [y, m] = target.split('-').map(Number)
    go(`${target}-${pad(Math.min(day, daysInMonth(y, m)))}`)
    setView('days')
  }
  const chooseYear = (target: number) => {
    if (outside(`${target}-01-01`, `${target}-12-31`)) return
    const next = addMonthsClamped(active, (target - year) * 12)
    setOrigin(next)
    go(next)
    setView('months')
  }
  const choose = () => {
    if (view === 'days') {
      if (!outside(active, active)) onPick(active)
    } else if (view === 'months') chooseMonth(month)
    else chooseYear(year)
  }

  /** Para onde a tecla leva o item ativo, em cada vista. */
  const moveFor = (key: string, shiftKey: boolean): ISODate | undefined => {
    const m = Number(active.slice(5, 7))
    const keys: Record<View, Record<string, () => ISODate>> = {
      days: {
        ArrowLeft: () => addDays(active, -1),
        ArrowRight: () => addDays(active, 1),
        ArrowUp: () => addDays(active, -7),
        ArrowDown: () => addDays(active, 7),
        Home: () => addDays(active, -weekdayIndex(active, firstDay)),
        End: () => addDays(active, 6 - weekdayIndex(active, firstDay)),
        PageUp: () => addMonthsClamped(active, shiftKey ? -12 : -1),
        PageDown: () => addMonthsClamped(active, shiftKey ? 12 : 1),
      },
      months: {
        ArrowLeft: () => addMonthsClamped(active, -1),
        ArrowRight: () => addMonthsClamped(active, 1),
        ArrowUp: () => addMonthsClamped(active, -3),
        ArrowDown: () => addMonthsClamped(active, 3),
        Home: () => addMonthsClamped(active, 1 - m),
        End: () => addMonthsClamped(active, 12 - m),
        PageUp: () => addMonthsClamped(active, -12),
        PageDown: () => addMonthsClamped(active, 12),
      },
      years: {
        ArrowLeft: () => addMonthsClamped(active, -12),
        ArrowRight: () => addMonthsClamped(active, 12),
        ArrowUp: () => addMonthsClamped(active, -36),
        ArrowDown: () => addMonthsClamped(active, 36),
        Home: () => addMonthsClamped(active, (pageStart - year) * 12),
        End: () => addMonthsClamped(active, (pageStart + 11 - year) * 12),
        PageUp: () => addMonthsClamped(active, -144),
        PageDown: () => addMonthsClamped(active, 144),
      },
    }
    return keys[view][key]?.()
  }

  const onGridKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey) return
    // Enter e Ctrl/⌘ + Enter escolhem; a folha de trás não salva (ela ignora o painel).
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) choose()
      return
    }
    if (e.ctrlKey || e.metaKey) return
    const next = moveFor(e.key, e.shiftKey)
    if (next === undefined) return
    e.preventDefault()
    e.stopPropagation()
    go(next)
  }

  // Tab percorre só o painel (título, setas, grade, Hoje) e dá a volta: o foco não escapa com ele aberto.
  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
    const panel: HTMLElement = e.currentTarget
    const items = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')]
    if (items.length === 0) return
    e.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = at < 0 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length
    items[next].focus()
  }

  const caption =
    view === 'days' ? i18n.month(month) : view === 'months' ? String(year) : t('datePicker.years', { from: String(pageStart), to: String(pageStart + 11) })
  const arrows: Record<View, [string, string]> = {
    days: [t('common.previousMonth'), t('common.nextMonth')],
    months: [t('datePicker.previousYear'), t('datePicker.nextYear')],
    years: [t('datePicker.previousYears'), t('datePicker.nextYears')],
  }
  const titleClass = '-ml-1 flex h-8 items-center gap-1 rounded-lg px-2 text-[15.5px] font-semibold tracking-[-0.01em]'
  const chevron = cn('size-3.5 shrink-0 text-accent transition-transform duration-200 ease-apple', view !== 'days' && 'rotate-90')

  return (
    <div onKeyDown={onPanelKeyDown}>
      <div className="mb-1 flex h-9 items-center">
        {view === 'years' ? (
          <span className={titleClass}>
            <span className="tabular">{`${pageStart} – ${pageStart + 11}`}</span>
            <LuChevronRight className={chevron} aria-hidden />
          </span>
        ) : (
          <button
            type="button"
            onClick={zoomOut}
            aria-label={view === 'days' ? t('datePicker.monthYear', { month: i18n.month(month) }) : t('datePicker.chooseYear', { year })}
            className={cn(titleClass, 'transition-colors hover:bg-fill-2')}
          >
            <span className="tabular">{view === 'days' ? i18n.month(month) : year}</span>
            <LuChevronRight className={chevron} aria-hidden />
          </button>
        )}
        <span className="flex-1" />
        {([-1, 1] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            aria-label={arrows[view][dir < 0 ? 0 : 1]}
            disabled={blocked(active, dir)}
            onClick={() => shift(dir)}
            className="grid size-8 place-items-center rounded-lg text-accent transition-colors enabled:hover:bg-fill-2 disabled:text-label-3 disabled:opacity-60"
          >
            {dir < 0 ? <LuChevronLeft className="size-[18px]" aria-hidden /> : <LuChevronRight className="size-[18px]" aria-hidden />}
          </button>
        ))}
      </div>
      {/* O mês (ou o ano) da vista: nome da grade e aviso ao passar de mês pelas setas ou pelo teclado. */}
      <p id={liveId} className="sr-only" aria-live="polite">
        {caption}
      </p>
      <div ref={body} className="h-[240px] pointer-coarse:h-[264px]">
        {view === 'days' ? (
          <DaysGrid
            month={month}
            active={active}
            selected={selected}
            today={today}
            low={low}
            high={high}
            labelledBy={liveId}
            onKeyDown={onGridKeyDown}
            onClickDay={(date) => {
              setActive(date)
              if (!outside(date, date)) onPick(date)
            }}
          />
        ) : (
          <div role="grid" aria-labelledby={liveId} onKeyDown={onGridKeyDown} className="grid h-full grid-rows-4 gap-1 pt-1 pb-1.5">
            {[0, 1, 2, 3].map((r) => (
              <div role="row" key={r} className="grid grid-cols-3 gap-1">
                {[0, 1, 2].map((c) => {
                  const i = r * 3 + c
                  if (view === 'months') {
                    const target = `${year}-${pad(i + 1)}`
                    const range = monthRange(target)
                    const off = outside(range.from, range.to)
                    return (
                      <div
                        key={target}
                        role="gridcell"
                        tabIndex={target === month ? 0 : -1}
                        aria-label={i18n.month(target)}
                        aria-selected={target === monthOf(origin) || undefined}
                        aria-current={target === monthOf(today) ? 'date' : undefined}
                        aria-disabled={off || undefined}
                        onClick={() => chooseMonth(target)}
                        className={cn(
                          'grid place-items-center rounded-[10px] text-[15px] transition-colors select-none focus-visible:rounded-[10px] focus-visible:outline-offset-1',
                          cellTone({ selected: target === monthOf(origin), current: target === monthOf(today), off }),
                        )}
                      >
                        {i18n.monthShort(target)}
                      </div>
                    )
                  }
                  const target = pageStart + i
                  const off = outside(`${target}-01-01`, `${target}-12-31`)
                  const isOrigin = target === Number(origin.slice(0, 4))
                  const isThisYear = target === Number(today.slice(0, 4))
                  return (
                    <div
                      key={target}
                      role="gridcell"
                      tabIndex={target === year ? 0 : -1}
                      aria-label={String(target)}
                      aria-selected={isOrigin || undefined}
                      aria-current={isThisYear ? 'date' : undefined}
                      aria-disabled={off || undefined}
                      onClick={() => chooseYear(target)}
                      className={cn(
                        'tabular grid place-items-center rounded-[10px] text-[15px] transition-colors select-none focus-visible:rounded-[10px] focus-visible:outline-offset-1',
                        cellTone({ selected: isOrigin, current: isThisYear, off }),
                      )}
                    >
                      {target}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex border-t border-sep/50 pt-2">
        <button
          type="button"
          disabled={outside(today, today)}
          onClick={() => onPick(today)}
          className="h-8 rounded-lg px-2.5 text-[14px] font-semibold text-accent transition-colors enabled:hover:bg-fill-2 disabled:text-label-3"
        >
          {t('common.today')}
        </button>
      </div>
    </div>
  )
}

function DaysGrid({
  month,
  active,
  selected,
  today,
  low,
  high,
  labelledBy,
  onKeyDown,
  onClickDay,
}: {
  month: MonthKey
  active: ISODate
  selected: ISODate | undefined
  today: ISODate
  low: ISODate
  high: ISODate
  labelledBy: string
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  onClickDay: (date: ISODate) => void
}) {
  const i18n = useI18n()
  const firstDay = FIRST_DAY[i18n.language]
  const days = monthGrid(month, firstDay)
  // Sempre 6 semanas: o painel não muda de altura nem pula de lado ao trocar de mês.
  const weeks = [0, 1, 2, 3, 4, 5].map((w) => days.slice(w * 7, w * 7 + 7))
  const cell = 'h-9 p-0 text-center pointer-coarse:h-10'
  const circle = 'mx-auto grid size-8 place-items-center rounded-full text-[15px] tabular pointer-coarse:size-9'
  return (
    <table role="grid" aria-labelledby={labelledBy} onKeyDown={onKeyDown} className="w-full table-fixed border-collapse">
      <thead>
        <tr>
          {weekdayNames(i18n.locale, firstDay).map((w) => (
            <th key={w.long} scope="col" abbr={w.long} className="h-6 p-0 text-[11px] font-semibold tracking-[0.04em] text-label-2">
              {w.short}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]}>
            {week.map((date) => {
              const number = Number(date.slice(8))
              // Dia de outro mês: só para completar a semana, sem foco e sem ação.
              if (monthOf(date) !== month) {
                return (
                  <td key={date} className={cell}>
                    <span aria-hidden className={cn(circle, 'text-label-3')}>
                      {number}
                    </span>
                  </td>
                )
              }
              const isToday = date === today
              const isSelected = date === selected
              const off = date < low || date > high
              return (
                <td
                  key={date}
                  role="gridcell"
                  tabIndex={date === active ? 0 : -1}
                  aria-label={i18n.date(date, 'full')}
                  aria-selected={isSelected || undefined}
                  aria-current={isToday ? 'date' : undefined}
                  aria-disabled={off || undefined}
                  onClick={() => onClickDay(date)}
                  className={cn(cell, 'group outline-none select-none focus-visible:outline-none')}
                >
                  <span
                    className={cn(
                      circle,
                      'transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-accent',
                      isSelected && isToday
                        ? 'bg-accent-fill font-semibold text-white'
                        : isSelected
                          ? 'bg-accent/15 font-semibold text-accent-strong'
                          : off
                            ? 'text-label-3'
                            : isToday
                              ? 'font-semibold text-accent group-hover:bg-fill-2 group-hover:text-accent-strong'
                              : 'text-label group-hover:bg-fill-2',
                    )}
                  >
                    {number}
                  </span>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
