// Personalizado: filtros (período, tipos, bancos, categorias, texto), agrupamento, exportação e
// relatórios salvos. O estado fica na tela de Relatórios, para não se perder ao trocar de aba.

import { useDeferredValue, useMemo, useState, type FormEvent } from 'react'
import { LuBookmark, LuEraser, LuSave, LuX } from 'react-icons/lu'
import { useMail } from '../../app/mail'
import { reportPeriod, type Period } from '../../lib/period'
import { transactionsCsv } from '../../data/exporters'
import { DataError, LIMITS, type ReportDeletion } from '../../data/model'
import { counterpartyLabels, filterTransactions, groupTransactions } from '../../data/selectors'
import { sessionLost, useOwnerName } from '../../data/session'
import { actions, useData } from '../../data/store'
import type { Kind, ReportFilters, ReportGroupBy, SavedReport } from '../../data/types'
import { exportContext, useI18n } from '../../i18n'
import { cn } from '../../lib/cn'
import { MultiSelect, Select } from '../../ui/inputs'
import { Button, Card, IconButton, SearchField } from '../../ui/primitives'
import { PeriodPicker } from '../../ui/period'
import { toast } from '../../ui/toast'
import { bankOptions, categoryOptions } from '../entry/options'
import { CustomResults } from './CustomResults'

export interface CustomState {
  kinds: Kind[]
  bankIds: string[]
  categoryIds: string[]
  text: string
  groupBy: ReportGroupBy
  name: string
  /** Relatório salvo aberto agora (Salvar atualiza este; "Salvar como novo" cria outro). */
  currentId?: string
}

export const emptyCustom = (): CustomState => ({ kinds: [], bankIds: [], categoryIds: [], text: '', groupBy: 'category', name: '' })

const GROUPS: ReportGroupBy[] = ['category', 'bank', 'month', 'counterparty']


export function Custom({
  period,
  setPeriod,
  state,
  setState,
}: {
  period: Period
  setPeriod: (p: Period) => void
  state: CustomState
  setState: (update: (s: CustomState) => CustomState) => void
}) {
  const data = useData()
  const owner = useOwnerName()
  const mail = useMail()
  const i18n = useI18n()
  const { t } = i18n
  const [nameError, setNameError] = useState<string | null>(null)
  const { kinds, bankIds, categoryIds, text, groupBy, name } = state
  const set = <K extends keyof CustomState>(key: K, value: CustomState[K]) => setState((s) => ({ ...s, [key]: value }))
  const current = data.reports.find((r) => r.id === state.currentId)
  // O relatório aberto que a outra janela excluiu deixa de estar aberto: o botão volta a ser
  // "Salvar relatório" e salva um novo com o que está na tela (antes, "Salvar alterações" dava
  // "Algo deu errado"). Se a outra janela desfizer a exclusão, ele volta aberto.
  const currentId = current?.id

  // A busca acompanha a digitação sem segurar o campo: com 100 mil lançamentos, filtrar e agrupar
  // a cada tecla leva perto de 0,1 s, e o React faz isso depois de mostrar a letra.
  const searchText = useDeferredValue(text)
  const filters = useMemo<ReportFilters>(() => {
    const f: ReportFilters = { from: period.from, to: period.to, kinds, bankIds, categoryIds, text: searchText.trim() || undefined }
    if (period.preset !== 'custom') f.preset = period.preset
    return f
  }, [period, kinds, bankIds, categoryIds, searchText])
  const list = useMemo(() => filterTransactions(data, filters), [data, filters])
  const rows = useMemo(() => groupTransactions(list, groupBy), [list, groupBy])
  const labels = useMemo(() => counterpartyLabels(list), [list])
  const lookups = useMemo(
    () => ({ categories: new Map(data.categories.map((c) => [c.id, c])), banks: new Map(data.banks.map((b) => [b.id, b.name])) }),
    [data.categories, data.banks],
  )

  // Categorias acompanham o filtro de tipo; com os dois tipos, cada uma diz de qual é
  // (receita e despesa podem ter o mesmo nome).
  const shownKinds: Kind[] = kinds.length === 1 ? kinds : ['expense', 'income']
  const catOptions = shownKinds.flatMap((k) => categoryOptions(data, k, i18n).map((o) => ({ ...o, hint: shownKinds.length > 1 ? t(`kinds.${k}`) : undefined })))
  const setKinds = (next: Kind[]) =>
    setState((s) => {
      const keep = next.length === 1 ? new Set(data.categories.filter((c) => c.kind === next[0]).map((c) => c.id)) : null
      return { ...s, kinds: next, categoryIds: keep ? s.categoryIds.filter((id) => keep.has(id)) : s.categoryIds }
    })

  const labelFor = (key: string) => {
    if (groupBy === 'category') return i18n.categoryName(lookups.categories.get(key))
    if (groupBy === 'bank') return lookups.banks.get(key) ?? '—'
    if (groupBy === 'month') return i18n.month(key)
    return labels.get(key) ?? key
  }
  const filtered = kinds.length > 0 || bankIds.length > 0 || categoryIds.length > 0 || text.trim() !== '' || currentId !== undefined

  const load = (report: SavedReport) => {
    setState(() => ({
      kinds: report.filters.kinds,
      bankIds: report.filters.bankIds,
      categoryIds: report.filters.categoryIds,
      text: report.filters.text ?? '',
      groupBy: report.groupBy,
      name: report.name,
      currentId: report.id,
    }))
    // "Este mês" salvo abre no mês de hoje; datas escolhidas abrem como foram salvas.
    const saved = reportPeriod(report.filters)
    if (saved) setPeriod(saved)
    setNameError(null)
  }
  const save = (asNew: boolean) => {
    try {
      // O texto como está no campo (a busca na tela pode estar uma tecla atrás).
      const report = actions.saveReport({ id: asNew ? undefined : currentId, name, filters: { ...filters, text: text.trim() || undefined }, groupBy })
      setState((s) => ({ ...s, name: report.name, currentId: report.id }))
      toast(asNew || !currentId ? t('reports.savedReport') : t('reports.updatedReport'))
      setNameError(null)
    } catch (err) {
      const code = err instanceof DataError ? err.code : null
      if (code === 'duplicate') setNameError(t('reports.duplicateName'))
      else if (code === 'invalid' && (err as DataError).field === 'name') setNameError(t('form.errors.name'))
      else if (code === 'invalid' && (err as DataError).field === 'period') toast.error(t('reports.invalidPeriod'))
      else if (code === 'limit') toast.error(t('reports.limit', { max: LIMITS.reports }))
      else toast.error(t('errors.generic'))
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) save(false)
  }
  // O "Desfazer" do aviso põe de volta só este relatório, mesmo com outra mudança no meio.
  const remove = (report: SavedReport) => {
    const deletion = actions.deleteReport(report.id)
    const wasOpen = currentId === report.id
    if (wasOpen) set('currentId', undefined)
    toast(t('reports.deletedNamed', { name: report.name }), { action: { label: t('common.undo'), onClick: () => undoDeletion(deletion, wasOpen) } })
  }
  const undoDeletion = (deletion: ReportDeletion, wasOpen: boolean) => {
    const { report } = deletion
    try {
      actions.restoreReport(deletion)
      // Se ele estava aberto e nada mudou no campo do nome, volta aberto.
      if (wasOpen) setState((s) => (s.currentId === undefined && s.name === report.name ? { ...s, currentId: report.id } : s))
      toast(t('reports.restored', { name: report.name }))
    } catch (err) {
      const code = err instanceof DataError ? err.code : null
      if (code === 'duplicate') toast.error(t('reports.undoDuplicate', { name: report.name }))
      else if (code === 'limit') toast.error(t('reports.limit', { max: LIMITS.reports }))
      else toast.error(t('reports.undoFailed'))
    }
  }
  const clear = () => {
    setState(() => emptyCustom())
    setNameError(null)
  }
  const csvFile = () => {
    const csv = transactionsCsv(data, exportContext(i18n, owner.full), undefined, list)
    const label = t('mail.labels.report', { name: current?.name ?? t('reports.range', { from: i18n.date(period.from, 'short'), to: i18n.date(period.to, 'short') }) })
    return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename: `lume-${period.from}-${period.to}.csv`, label }
  }
  // Como em Exportar e no backup: com a sessão vencida, a tela tranca e o arquivo não sai.
  const exportCsv = async () => {
    if (await sessionLost()) return
    await mail.deliver(csvFile())
  }
  const emailCsv = () => void mail.email(csvFile())

  return (
    <div className="space-y-4">
      {data.reports.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span className="mr-1 flex items-center gap-1.5 text-[13px] font-medium text-label-2">
            <LuBookmark className="size-3.5" aria-hidden />
            {t('reports.savedReports')}
          </span>
          {data.reports.map((r) => (
            <span
              key={r.id}
              className={cn('fx-pop flex items-center rounded-full text-[13.5px] font-medium transition-colors', currentId === r.id ? 'bg-accent-fill text-white' : 'bg-fill-2 text-label hover:bg-fill')}
            >
              <button type="button" onClick={() => load(r)} aria-pressed={currentId === r.id} className="py-1 pr-1 pl-3">
                {r.name}
              </button>
              <IconButton label={t('reports.deleteReport', { name: r.name })} onClick={() => remove(r)} className={cn('mr-0.5 size-6', currentId === r.id ? 'text-white/80 hover:bg-white/20 hover:text-white' : '')}>
                <LuX className="size-3" aria-hidden />
              </IconButton>
            </span>
          ))}
        </div>
      )}

      <Card className="fx-rise space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <PeriodPicker value={period} onChange={setPeriod} />
          {/* Nunca mais larga que o cartão: em espanhol, a 320 px, "Pagado a / Recibido de" a
              empurrava para fora dele; o nome escolhido termina em "…" e é lido inteiro pelo leitor
              de tela. */}
          <div className="flex h-9 max-w-full min-w-0 items-center gap-2 rounded-[10px] bg-fill-2 pr-1 pl-3 text-[14px]">
            <span className="shrink-0 text-label-2">{t('reports.groupBy')}</span>
            <Select label={t('reports.groupBy')} value={groupBy} options={GROUPS.map((g) => ({ value: g, label: t(`reports.groups.${g}`) }))} placeholder="" onChange={(v) => set('groupBy', v)} />
          </div>
          {filtered && (
            <Button size="sm" variant="ghost" onClick={clear} className="ml-auto print:hidden">
              <LuEraser className="size-3.5" aria-hidden />
              {t('reports.clear')}
            </Button>
          )}
        </div>
        {/* Uma coluna que não passa da largura do cartão no celular (sem "grid-cols-1", a busca e as
            listas a 320 px saíam pela direita do cartão); quatro só com espaço para "Todas as
            categorias" inteiro. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MultiSelect
            label={t('reports.kinds')}
            allLabel={`${t('reports.kinds')}: ${t('common.all').toLowerCase()}`}
            value={kinds}
            onChange={setKinds}
            options={[
              { value: 'expense', label: t('kinds.expenses') },
              { value: 'income', label: t('kinds.incomes') },
            ]}
          />
          <MultiSelect label={t('reports.banks')} allLabel={t('reports.allBanks')} value={bankIds} onChange={(v) => set('bankIds', v)} options={bankOptions(data)} />
          <MultiSelect label={t('reports.categories')} allLabel={t('reports.allCategories')} value={categoryIds} onChange={(v) => set('categoryIds', v)} options={catOptions} />
          <SearchField value={text} onChange={(v) => set('text', v)} placeholder={t('reports.text')} />
        </div>
      </Card>

      <CustomResults
        count={list.length}
        rows={rows}
        groupBy={groupBy}
        labelFor={labelFor}
        pageKey={`${JSON.stringify(filters)}|${groupBy}`}
        sending={mail.sending}
        onEmail={emailCsv}
        onExport={exportCsv}
      />

      <Card className="fx-rise p-3 print:hidden">
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label htmlFor="report-name" className="sr-only">
            {t('reports.reportName')}
          </label>
          <input
            id="report-name"
            value={name}
            maxLength={LIMITS.name}
            onChange={(e) => {
              set('name', e.target.value)
              setNameError(null)
            }}
            placeholder={t('reports.reportNamePlaceholder')}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? 'report-name-error' : undefined}
            className="h-9 min-w-48 flex-1 rounded-[10px] bg-fill-2 px-3 text-[15px] outline-none placeholder:text-label-3 focus:ring-2 focus:ring-accent/60"
          />
          <Button type="submit" variant="tinted" disabled={!name.trim()}>
            <LuSave className="size-4" aria-hidden />
            {currentId ? t('reports.updateReport') : t('reports.saveReport')}
          </Button>
          {currentId && (
            <Button onClick={() => save(true)} disabled={!name.trim()}>
              {t('reports.saveAsNew')}
            </Button>
          )}
        </form>
        {nameError && (
          <p id="report-name-error" role="alert" className="mt-2 px-1 text-[13px] font-medium text-expense">
            {nameError}
          </p>
        )}
        <p className="mt-2 px-1 text-[12.5px] text-label-2">
          {period.preset !== 'custom' ? t('reports.relativeHint', { period: t(`reports.presets.${period.preset}`) }) : t('reports.fixedHint')}
        </p>
      </Card>
      {data.reports.length === 0 && <p className="px-1 text-[13px] text-label-2 print:hidden">{t('reports.noSaved')}</p>}
    </div>
  )
}
