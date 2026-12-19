// Data do lançamento com atalhos "Hoje" e "Ontem" e aviso de data no futuro.

import { addDays, isISODate, todayISO } from '../../lib/dates'
import { cn } from '../../lib/cn'
import { useToday } from '../../lib/useToday'
import { useI18n } from '../../i18n'
import { DateField } from '../../ui/inputs'
import { describedBy, Row } from '../../ui/primitives'

export function EntryDateRow({ id, value, onChange, error, label }: { id: string; value: string; onChange: (value: string) => void; error?: string; label?: string }) {
  const { t } = useI18n()
  const { today } = useToday()
  const yesterday = addDays(today, -1)
  // O dia do atalho é o da hora do clique: a folha pode ter ficado aberta de um dia para o outro.
  const chip = (target: string, back: number, label: string) => (
    <button
      type="button"
      onClick={() => onChange(addDays(todayISO(), back))}
      aria-pressed={value === target}
      className={cn(
        'h-7 rounded-full px-2.5 text-[13px] font-medium transition-colors',
        value === target ? 'bg-accent/15 text-accent-strong' : 'text-label-2 hover:bg-fill-2 hover:text-label',
      )}
    >
      {label}
    </button>
  )
  // Texto que ainda não é data (digitando) não acende o aviso.
  const future = isISODate(value) && value > today
  return (
    <Row label={label ?? t('common.date')} htmlFor={id} error={error} hint={future ? <span className="text-warn">{t('form.futureDate')}</span> : undefined}>
      <div className="flex items-center gap-1">
        {chip(today, 0, t('form.today'))}
        {chip(yesterday, -1, t('form.yesterday'))}
        {/* O aviso de data no futuro (ou o erro) é lido junto com o campo. */}
        <DateField
          id={id}
          label={label ?? t('common.date')}
          value={value}
          onChange={onChange}
          invalid={Boolean(error)}
          aria-describedby={describedBy(id, { error, hint: future })['aria-describedby']}
        />
      </div>
    </Row>
  )
}
