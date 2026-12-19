// Escolha de mês e de período (relatórios).

import { LuChevronLeft, LuChevronRight } from 'react-icons/lu'
import { addMonths, currentMonth, isEntryDate, type MonthKey } from '../lib/dates'
import { PERIOD_PRESETS, periodFor, type Period } from '../lib/period'
import { useI18n } from '../i18n'
import { DateField, Select } from './inputs'
import { IconButton } from './primitives'

export function MonthSwitcher({
  month,
  onChange,
  disabled,
  current = currentMonth(),
  first,
  last,
}: {
  month: MonthKey
  onChange: (month: MonthKey) => void
  disabled?: boolean
  /** Mês de hoje (quem acompanha a virada do dia passa o seu). */
  current?: MonthKey
  /** Primeiro e último mês possíveis: a seta daquele lado fica desligada na ponta. */
  first?: MonthKey
  last?: MonthKey
}) {
  const i18n = useI18n()
  const isCurrent = month === current
  const atFirst = first !== undefined && month <= first
  const atLast = last !== undefined && month >= last
  // O botão que o próprio clique deixa sem efeito (a seta na ponta; o mês do meio, ao voltar para o
  // mês atual) fica com aria-disabled e não com disabled: desligado de verdade, ele tirava o foco do
  // teclado para o corpo da página. O leitor de tela continua anunciando "indisponível".
  const off = 'aria-disabled:pointer-events-none'
  return (
    <div className={`flex items-center gap-1 rounded-[10px] bg-fill-2 p-0.5 transition-opacity ${disabled ? 'opacity-40' : ''}`}>
      <IconButton
        label={i18n.t('common.previousMonth')}
        onClick={() => !atFirst && onChange(addMonths(month, -1))}
        disabled={disabled}
        aria-disabled={atFirst || undefined}
        className={`size-8 rounded-lg aria-disabled:opacity-40 ${off}`}
      >
        <LuChevronLeft className="size-4" aria-hidden />
      </IconButton>
      {/* O mês do meio volta para o mês atual: o título diz isso a quem passa o mouse, e o leitor de
          tela lê como descrição. Altura de 32 px, como as setas. */}
      <button
        type="button"
        disabled={disabled}
        aria-disabled={isCurrent || undefined}
        onClick={() => !isCurrent && onChange(current)}
        title={isCurrent ? undefined : i18n.t('common.backToThisMonth')}
        className={`h-8 min-w-[9.5rem] rounded-lg px-1 text-center text-[15px] font-semibold tabular enabled:hover:bg-fill-2 ${off}`}
        aria-live="polite"
      >
        {i18n.month(month)}
      </button>
      <IconButton
        label={i18n.t('common.nextMonth')}
        onClick={() => !atLast && onChange(addMonths(month, 1))}
        disabled={disabled}
        aria-disabled={atLast || undefined}
        className={`size-8 rounded-lg aria-disabled:opacity-40 ${off}`}
      >
        <LuChevronRight className="size-4" aria-hidden />
      </IconButton>
    </div>
  )
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (period: Period) => void }) {
  const i18n = useI18n()
  const { t } = i18n
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex h-9 items-center rounded-[10px] bg-fill-2 pr-1 pl-3">
        <Select
          label={t('common.period')}
          value={value.preset}
          options={PERIOD_PRESETS.map((p) => ({ value: p, label: t(`reports.presets.${p}`) }))}
          placeholder={t('common.period')}
          onChange={(preset) => onChange(periodFor(preset, new Date(), value))}
          className="mr-0 font-medium"
        />
      </div>
      {value.preset === 'custom' ? (
        // De e Até, cada um com o seu campo, descem para a linha de baixo quando não cabem lado a
        // lado: antes, no celular (até 360 px em português e 400 px em espanhol), o calendário do
        // "Até" ficava fora da tela, e a tela rolava de lado.
        <div className="fx-fade flex min-h-9 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[10px] bg-fill-2 px-2 py-0.5 text-[14px]">
          <span className="flex items-center gap-1">
            <span className="text-label-2">{t('common.from')}</span>
            {/* Datas digitadas fora de ordem não deixam o período vazio: a outra ponta acompanha. Texto
                que ainda não é data (ou fora de 1900–2199) não muda o período; ao sair, o campo volta à data.
                Digitando, a data só vale com o ano completo (10/03/20 não puxa a outra ponta para 2020). */}
            <DateField
              size="sm"
              waitForYear
              label={t('common.from')}
              value={value.from}
              max={value.to}
              onChange={(from) => isEntryDate(from) && onChange({ ...value, from, to: from > value.to ? from : value.to })}
            />
          </span>
          <span className="flex items-center gap-1">
            <span className="text-label-2">{t('common.to')}</span>
            <DateField
              size="sm"
              waitForYear
              label={t('common.to')}
              value={value.to}
              min={value.from}
              onChange={(to) => isEntryDate(to) && onChange({ ...value, to, from: to < value.from ? to : value.from })}
            />
          </span>
        </div>
      ) : (
        // As datas do período escolhido, para não haver dúvida (e para sair na impressão).
        <span className="tabular text-[13px] text-label-2">{t('reports.range', { from: i18n.date(value.from, 'short'), to: i18n.date(value.to, 'short') })}</span>
      )}
    </div>
  )
}
