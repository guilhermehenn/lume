// Lista de cofres da tela de entrada.

import { useEffect, useRef } from 'react'
import { LuChevronRight, LuPlus, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu'
import type { VaultSummary } from '../../api/vault'
import { useI18n, type TKey } from '../../i18n'
import { cn } from '../../lib/cn'
import { Avatar, initialsOf } from '../../ui/Avatar'

export function VaultList({
  vaults,
  focusTitle = false,
  onPick,
  onCreate,
}: {
  vaults: VaultSummary[]
  /** Leva o foco ao título ao aparecer (quando o botão usado para chegar aqui sumiu). */
  focusTitle?: boolean
  onPick: (vault: VaultSummary) => void
  onCreate: () => void
}) {
  const i18n = useI18n()
  const { t } = i18n
  const titleRef = useRef<HTMLHeadingElement>(null)
  // Só ao aparecer: a lista que se atualiza depois (renomear, outro cofre) não puxa o foco.
  const focusOnShow = useRef(focusTitle)
  useEffect(() => {
    if (focusOnShow.current) titleRef.current?.focus()
  }, [])
  return (
    <section className="w-full" aria-labelledby="gate-title">
      <header className="fx-rise mb-7 text-center">
        <h1 ref={titleRef} id="gate-title" tabIndex={-1} className="text-[28px] font-semibold tracking-[-0.02em] outline-none">
          {t('gate.title')}
        </h1>
        <p className="mx-auto mt-2 max-w-lg text-[16px] text-balance text-label-2">{t('gate.subtitle')}</p>
      </header>
      {/* grid-cols-1 (minmax(0, 1fr)): sem ele, um nome comprido alarga a coluna além da tela no celular. */}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {vaults.map((vault) => {
          const blocked = vault.status === 'error' || vault.status === 'too-new'
          // Um arquivo ilegível não tem nome que se leia: o servidor manda "Cofre ilegível", em
          // português; a tela usa o do idioma escolhido.
          const name = vault.status === 'error' ? t('gate.damagedName') : vault.name
          const owner = `${vault.ownerFirstName} ${vault.ownerLastName}`.trim()
          return (
            <li key={vault.id} className="fx-rise">
              {/* Bloqueado continua focável (aria-disabled em vez de disabled): pelo teclado e pelo leitor
                  de tela também dá para chegar ao aviso de por que ele não abre. */}
              <button
                type="button"
                onClick={() => !blocked && onPick(vault)}
                aria-disabled={blocked || undefined}
                title={name}
                className={cn(
                  'group flex h-full w-full items-center gap-4 rounded-2xl bg-surface p-5 text-left shadow-card ring-1 ring-sep/50 transition-[box-shadow,background-color] duration-150 max-sm:gap-3 max-sm:p-4',
                  blocked ? 'cursor-not-allowed opacity-70' : 'hover:ring-accent/50 active:scale-[0.99]',
                )}
              >
                <Avatar photo={vault.photo} initials={vault.initials || initialsOf(vault.ownerFirstName, vault.ownerLastName)} size="lg" />
                {/* @container: com pouco espaço (celular, duas colunas estreitas), lançamentos e "aberto"
                    ficam um em cada linha, sem o "·" pendurado no fim da primeira. */}
                {/* Nome do cofre e do dono em até duas linhas (o nome inteiro também no title): numa
                    linha só, a 320 px até "Teste 799-3-605698" virava "Teste 799-3-…". Sem `block`
                    junto: ele anularia o line-clamp. */}
                <span className="@container min-w-0 flex-1">
                  <span className="line-clamp-2 text-[18px] font-semibold tracking-tight break-words">{name}</span>
                  <span className="line-clamp-2 text-[14.5px] text-label-2 break-words">{owner || vault.emailHint}</span>
                  {/* De um arquivo ilegível não se sabe quantos lançamentos tem nem quando foi aberto:
                      "Nenhum lançamento · Ainda não aberto" enganava. */}
                  {vault.status !== 'error' && (
                    <span className="mt-1 flex flex-col text-[13px] text-label-2 @[17rem]:flex-row @[17rem]:gap-x-2">
                      <span>{t('gate.entries', { count: vault.entries })}</span>
                      <span aria-hidden className="hidden @[17rem]:inline">
                        ·
                      </span>
                      <span>{vault.lastOpenedAt ? t('gate.lastOpened', { when: i18n.relative(vault.lastOpenedAt) }) : t('gate.neverOpened')}</span>
                    </span>
                  )}
                  {vault.status !== 'ok' && (
                    <span className={cn('mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] font-medium', blocked ? 'bg-expense/15 text-expense-strong' : 'bg-accent/15 text-accent-strong')}>
                      {blocked ? <LuTriangleAlert className="size-3.5" aria-hidden /> : <LuRefreshCw className="size-3.5" aria-hidden />}
                      {t(`gate.status.${vault.status}` as TKey)}
                    </span>
                  )}
                  {/* O começo do id é o que o `restore --cofre` aceita de um cofre sem nome legível, e
                      separa dois arquivos danificados, que antes apareciam iguais. */}
                  {blocked && (
                    <span className="mt-1 block text-[12.5px] break-words text-label-2">
                      {vault.status === 'error' ? t('gate.damagedHint', { id: vault.id.slice(0, 8) }) : t('gate.tooNewHint')}
                    </span>
                  )}
                </span>
                {!blocked && <LuChevronRight className="size-5 shrink-0 text-label-3 transition-transform group-hover:translate-x-0.5 group-hover:text-label-2" aria-hidden />}
              </button>
            </li>
          )
        })}
        <li className="fx-rise">
          <button
            type="button"
            onClick={onCreate}
            className="group flex h-full min-h-[104px] w-full items-center gap-4 rounded-2xl border-[1.5px] border-dashed border-sep p-5 text-left transition-colors duration-200 hover:border-accent/60 hover:bg-fill-2"
          >
            <span className="grid size-14 place-items-center rounded-full bg-accent/15 text-accent transition-transform group-hover:scale-105">
              <LuPlus className="size-6" strokeWidth={2.4} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-[17px] font-semibold tracking-tight">{t('gate.create')}</span>
              <span className="block text-[14px] text-label-2">{t('gate.createHint')}</span>
            </span>
          </button>
        </li>
      </ul>
    </section>
  )
}
