// Início: saudação, resumo do mês, saldos, mercado, notícias e lançamentos.
//
// Tudo que depende da data usa `useToday`: com o app aberto de um dia para o outro, a saudação,
// o mês do resumo e o "saldo de hoje" acompanham o relógio.

import { useMemo, useState } from 'react'
import { LuArrowRight, LuLifeBuoy } from 'react-icons/lu'
import { openNewEntry } from '../../app/entrySheet'
import { href } from '../../app/router'
import { cn } from '../../lib/cn'
import { fromISODate, monthOf, monthRange, type ISODate } from '../../lib/dates'
import { useToday } from '../../lib/useToday'
import { groupReminders } from '../../data/reminders'
import { balanceOverview, homeEntries, periodSummary } from '../../data/selectors'
import { useAccount, useOwnerName } from '../../data/session'
import { useData, useSettings } from '../../data/store'
import type { DataState } from '../../data/types'
import { useI18n } from '../../i18n'
import { Amount, BankAvatar, FitAmount, MASK, useHidden } from '../../ui/display'
import { Button, Card, CardHeader, EmptyState } from '../../ui/primitives'
import { EntryRow, useLookups } from '../EntryRow'
import { ReminderRow } from '../reminders/Reminders'
import { MarketSection, NewsCard } from './Market'
import { Onboarding } from './Onboarding'

/** Links dos cartões ("Ver tudo", "Relatórios"): área de toque de 28 px sem mudar o desenho. Numa
 *  linha só: com o cartão estreito, quem quebra é o título, não o "Ver tudo". */
const link = '-mx-1.5 -my-1 inline-flex shrink-0 items-center rounded-md px-1.5 py-1 text-[13.5px] font-medium whitespace-nowrap text-accent hover:underline'
/** Link dentro de uma frase: só a área do texto, para não desalinhar a linha. */
const inlineLink = 'font-medium text-accent hover:underline'

export function Home() {
  const data = useData()
  const settings = useSettings()
  const owner = useOwnerName()
  const i18n = useI18n()
  const { t } = i18n
  const { today, part } = useToday()
  // As boas-vindas abrem uma vez; a própria folha marca como vistas e fecha com animação.
  const [welcome] = useState(!settings.onboardingDone)
  const greeting = t(`home.${part}`)
  const dateLabel = useMemo(
    () => new Intl.DateTimeFormat(i18n.locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(fromISODate(today)),
    [i18n.locale, today],
  )

  return (
    <div className="space-y-6">
      <header className="fx-rise">
        <p className="text-[14px] font-medium text-label-2 first-letter:uppercase">{dateLabel}</p>
        <h1 className="mt-0.5 text-[30px] leading-tight font-semibold tracking-[-0.02em]">
          {owner.first ? t('home.greetingName', { greeting, name: owner.first }) : greeting}
        </h1>
      </header>
      <RecoveryReminder />
      <RemindersCard data={data} today={today} />

      {/* grid-cols-1 (minmax(0, 1fr)): sem ele, a coluna do celular cresce até o texto mais
          comprido de um cartão, e o cartão passa da tela. Lado a lado só a partir de 1440 px (90rem):
          com menos (o notebook 1366×768 dá 1366 px, ou 1093 com 125%), o saldo ficava com um terço
          da largura e cortava os nomes dos bancos ("Caixa Econômica…" com um saldo de 7 dígitos). */}
      <div className="grid grid-cols-1 gap-4 min-[90rem]:grid-cols-3">
        <MonthCard data={data} today={today} />
        <BalancesCard data={data} today={today} />
      </div>

      <MarketSection />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <EntriesCard data={data} today={today} />
        <NewsCard />
      </div>

      {welcome && <Onboarding />}
    </div>
  )
}

// ---------------------------------------------------------------- resumo do mês

function MonthCard({ data, today }: { data: DataState; today: ISODate }) {
  const i18n = useI18n()
  // "Ocultar valores" esconde também o percentual guardado: dá para deduzir valores com ele.
  const hidden = useHidden()
  const { t } = i18n
  const month = monthOf(today)
  const summary = useMemo(() => {
    const { from, to } = monthRange(month)
    return periodSummary(data, from, to)
  }, [data, month])
  const spentShare = summary.income > 0 ? Math.min(100, (summary.expense / summary.income) * 100) : summary.expense > 0 ? 100 : 0
  const note =
    summary.count === 0
      ? t('transactions.empty')
      : summary.savingsRate === null
        ? t('home.noIncome')
        : summary.savingsRate >= 0
          ? t('home.savingsRate', { value: hidden ? MASK : i18n.percent(summary.savingsRate, { digits: 0 }) })
          : t('home.savingsNegative')

  return (
    <Card className="fx-rise relative overflow-hidden p-6 min-[90rem]:col-span-2" aria-labelledby="home-month">
      <div className="relative flex items-center justify-between gap-3">
        <h2 id="home-month" className="text-[16.5px] font-semibold tracking-tight first-letter:uppercase">
          {t('home.monthTitle', { month: i18n.monthInline(month) })}
        </h2>
        <a href={href('/reports')} className={cn(link, 'gap-1')}>
          {t('nav.reports')}
          <LuArrowRight className="size-3.5" aria-hidden />
        </a>
      </div>
      {/* Os três lado a lado só com o cartão largo (41rem); senão, "Sobrou" numa linha e Entrou e Saiu
          na outra, como no celular. Pela largura do cartão, não da janela: com a janela larga e o
          cartão estreito (notebook com 125%), os números eram cortados ("R$ 5.8…"). */}
      <div className="relative mt-4 @container">
        <div className="grid grid-cols-2 gap-4 @min-[41rem]:grid-cols-3">
          <Stat label={t('home.income')} cents={summary.income} className="text-income" to={href('/transactions', { kind: 'income' })} title={t('home.seeIncome')} />
          <Stat label={t('home.expense')} cents={summary.expense} to={href('/transactions', { kind: 'expense' })} title={t('home.seeExpense')} />
          <Stat
            label={t('home.balance')}
            cents={summary.balance}
            className={summary.balance < 0 ? 'text-expense' : undefined}
            large
            wrapper="col-span-2 order-first @min-[41rem]:order-none @min-[41rem]:col-span-1"
          />
        </div>
      </div>
      {/* Mês sem nada lançado: trilho neutro (verde inteiro sugeria "guardou tudo"). Com os valores
          ocultos também: a proporção gasta revelaria o percentual guardado, que está escondido. */}
      <div
        className={cn('relative mt-5 h-2 overflow-hidden rounded-full', !hidden && (summary.income || summary.expense) ? 'bg-income/25' : 'bg-fill-2')}
        aria-hidden
        data-testid="month-bar"
      >
        {!hidden && <div className="h-full rounded-full bg-expense/85 transition-[width] duration-1000 ease-out-expo" style={{ width: `${spentShare}%` }} />}
      </div>
      <div className="relative mt-3 flex flex-wrap items-center justify-between gap-2 text-[13.5px] text-label-2">
        <span>{note}</span>
        {summary.contributions > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-invest" aria-hidden />
            {t('home.invested')}: <Amount cents={summary.contributions} className="font-semibold text-label" />
          </span>
        )}
      </div>
    </Card>
  )
}

function Stat({
  label,
  cents,
  className,
  large,
  wrapper,
  to,
  title,
}: {
  label: string
  cents: number
  className?: string
  large?: boolean
  wrapper?: string
  /** Endereço da lista filtrada (Entrou/Saiu levam aos lançamentos do mês). */
  to?: string
  title?: string
}) {
  const body = (
    <>
      <span className="block text-[13px] font-medium text-label-2">{label}</span>
      <FitAmount cents={cents} max={large ? '[--fit-max:26px] sm:[--fit-max:32px]' : '[--fit-max:20px] sm:[--fit-max:23px]'} className={cn('font-semibold tracking-[-0.02em]', className)} />
    </>
  )
  if (!to) return <div className={cn('min-w-0', wrapper)}>{body}</div>
  return (
    <a href={to} title={title} className={cn('-m-2 min-w-0 rounded-xl p-2 transition-colors hover:bg-fill-2', wrapper)}>
      {body}
    </a>
  )
}

// ---------------------------------------------------------------- saldos

function BalancesCard({ data, today }: { data: DataState; today: ISODate }) {
  const { t } = useI18n()
  const overview = useMemo(() => balanceOverview(data, today), [data, today])
  const topBanks = useMemo(
    () =>
      data.banks
        .map((bank) => ({ bank, balance: overview.byBank.get(bank.id) ?? 0 }))
        .filter((x) => x.balance !== 0 || x.bank.isPrimary)
        .sort((a, b) => Number(b.bank.isPrimary) - Number(a.bank.isPrimary) || b.balance - a.balance)
        .slice(0, 5),
    [data.banks, overview],
  )
  const showProjected = overview.futureCount > 0 && overview.projected !== overview.total

  return (
    <Card className="fx-rise flex flex-col p-6" aria-labelledby="home-balances">
      <div className="flex items-center justify-between gap-3">
        <h2 id="home-balances" className="text-[16.5px] font-semibold tracking-tight">
          {t('home.balances')}
        </h2>
        <a href={href('/banks')} className={link}>
          {t('common.seeAll')}
        </a>
      </div>
      <p className="mt-3 text-[13px] text-label-2">{t('home.totalBalance')}</p>
      <FitAmount cents={overview.total} max="[--fit-max:28px]" className={cn('font-semibold tracking-[-0.02em]', overview.total < 0 && 'text-expense')} />
      {showProjected && (
        <p className="mt-0.5 text-[13px] text-label-2">
          {t('home.projected')} <Amount cents={overview.projected} className={cn('font-semibold text-label', overview.projected < 0 && 'text-expense')} />
        </p>
      )}
      {data.banks.length === 0 ? (
        <p className="mt-3 text-[14px] text-label-2">
          {t('home.noBanks')}{' '}
          <a href={href('/banks')} className={inlineLink}>
            {t('form.addBank')}
          </a>
        </p>
      ) : topBanks.length === 0 ? (
        // Bancos cadastrados, mas nenhum com saldo nem principal (começou do zero e pulou as
        // boas-vindas): antes o cartão ficava só com "R$ 0,00", sem dizer o que fazer.
        <p className="mt-3 text-[14px] text-label-2">
          {t('home.noBalances')}{' '}
          <a href={href('/banks')} className={inlineLink}>
            {t('home.setBalances')}
          </a>
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {topBanks.map(({ bank, balance }) => (
            <li key={bank.id} className="flex items-center gap-2.5 text-[14px]">
              <BankAvatar name={bank.name} color={bank.color} size="sm" />
              {/* Nome comprido quebra em duas linhas em vez de virar "XP Investim…"; só um nome de mais
                  de duas linhas leva "…". */}
              <span className="line-clamp-2 min-w-0 flex-1 break-words">{bank.name}</span>
              <Amount cents={balance} className={cn('font-medium', balance < 0 && 'text-expense')} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- lançamentos

function EntriesCard({ data, today }: { data: DataState; today: ISODate }) {
  const { t } = useI18n()
  const lookups = useLookups(data)
  const { recent, upcoming, upcomingCount } = useMemo(() => homeEntries(data, today), [data, today])
  const empty = recent.length === 0 && upcoming.length === 0

  return (
    <Card className="fx-rise lg:col-span-3" aria-labelledby="home-recent">
      <CardHeader
        id="home-recent"
        title={t('home.recent')}
        action={
          <a href={href('/transactions')} className={link}>
            {t('common.seeAll')}
          </a>
        }
      />
      <div className="px-2 pb-2">
        {empty ? (
          <EmptyState
            title={t('home.emptyRecent')}
            hint={t('transactions.emptyHint')}
            action={
              <Button variant="primary" onClick={() => openNewEntry()}>
                {t('nav.new')}
              </Button>
            }
          />
        ) : (
          <>
            {recent.length === 0 ? (
              <p className="px-4 py-3 text-[14px] text-label-2">{t('home.noRecent')}</p>
            ) : (
              recent.map((entry) => <EntryRow key={entry.id} entry={entry} lookups={lookups} showDate />)
            )}
            {upcoming.length > 0 && (
              <section aria-labelledby="home-upcoming" className="mt-1 border-t border-sep/50 pt-2">
                <h3 id="home-upcoming" className="flex items-center gap-2 px-3 py-1 text-[12.5px] font-semibold tracking-wide text-label-2 uppercase">
                  {t('home.upcoming')}
                  {/* O número é o total de futuros (a lista mostra os 3 mais perto): dito por extenso
                      para leitores de tela, que antes ouviam só "Próximos 5". */}
                  <span className="rounded-full bg-fill-2 px-1.5 text-[11.5px] tabular-nums" aria-hidden>
                    {upcomingCount}
                  </span>
                  <span className="sr-only">{t('home.upcomingCount', { count: upcomingCount })}</span>
                </h3>
                {upcoming.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} lookups={lookups} showDate />
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- contas chegando

/** Quantos lembretes o Início mostra (os outros ficam em "e mais N"). */
const HOME_REMINDERS = 3

/** Só aparece quando há conta atrasada, de hoje ou dos próximos 7 dias: o resto fica em Lembretes. */
function RemindersCard({ data, today }: { data: DataState; today: ISODate }) {
  const { t } = useI18n()
  const due = useMemo(() => {
    const g = groupReminders(data.reminders, today)
    return [...g.overdue, ...g.today, ...g.soon]
  }, [data.reminders, today])
  if (due.length === 0) return null
  const more = due.length - HOME_REMINDERS
  return (
    <Card className="fx-rise" aria-labelledby="home-reminders" data-testid="home-reminders">
      <CardHeader
        id="home-reminders"
        title={t('reminders.homeTitle')}
        action={
          <a href={href('/reminders')} className={link}>
            {t('reminders.seeAll')}
          </a>
        }
      />
      <ul className="px-2 pb-2">
        {due.slice(0, HOME_REMINDERS).map((r) => (
          <ReminderRow key={r.id} reminder={r} today={today} compact />
        ))}
      </ul>
      {more > 0 && (
        <p className="-mt-1 px-6 pb-4 text-[13px] text-label-2">
          <a href={href('/reminders')} className={inlineLink}>
            {t('reminders.homeMore', { count: more })}
          </a>
        </p>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- lembrete

/** Enquanto o dono não guardou o código de recuperação, um lembrete discreto no Início. */
function RecoveryReminder() {
  const account = useAccount()
  const { t } = useI18n()
  if (!account || (account.recovery.createdAt && account.recovery.confirmed)) return null
  return (
    <a
      href={href('/account', { section: 'recovery' })}
      className="fx-rise flex items-center gap-3 rounded-2xl bg-warn/12 px-4 py-3 text-[14.5px] ring-1 ring-warn/30 transition-colors hover:bg-warn/18"
    >
      <LuLifeBuoy className="size-5 shrink-0 text-warn" aria-hidden />
      <span className="min-w-0 flex-1">{t('home.recoveryBanner')}</span>
      <span className="flex shrink-0 items-center gap-1 font-medium text-accent">
        {t('home.recoveryAction')}
        <LuArrowRight className="size-3.5" aria-hidden />
      </span>
    </a>
  )
}
