// Componentes básicos da interface: botões, cartões, listas agrupadas (estilo iOS),
// controle segmentado, interruptor e estados vazios.

import { Switch as HSwitch } from '@headlessui/react'
import { useRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from 'react'
import { LuCheck, LuX } from 'react-icons/lu'
import { useI18n } from '../i18n'
import { cn } from '../lib/cn'

// ---------------------------------------------------------------- botões

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'tinted'
type ButtonSize = 'sm' | 'md' | 'lg'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent-fill text-white hover:brightness-110',
  secondary: 'bg-fill text-label hover:bg-fill-2',
  ghost: 'text-accent hover:bg-fill-2',
  danger: 'bg-expense text-white hover:brightness-110',
  tinted: 'bg-accent/15 text-accent-strong hover:bg-accent/20',
}
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-[14px] gap-1.5 rounded-[10px]',
  md: 'h-10 px-4 text-[15px] gap-2 rounded-[11px]',
  lg: 'h-12 px-5 text-[16.5px] gap-2 rounded-xl',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  // No React 19, o `ref` chega como prop e vai para o <button> junto com o resto. Os atributos de
  // HTML não o incluem: sem declarar, quem passa um `ref` (para devolver o foco ao botão) não
  // passa no typecheck, como o `Field`.
  ref?: Ref<HTMLButtonElement>
  variant?: ButtonVariant
  size?: ButtonSize
}) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-semibold whitespace-nowrap transition-[filter,background-color,transform,opacity] duration-150 ease-out select-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  )
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full text-label-2 transition-[background-color,color,transform] duration-150 hover:bg-fill hover:text-label active:scale-90 disabled:opacity-40',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------- estrutura

export function Card({ className, children, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn('rounded-2xl bg-surface shadow-card ring-1 ring-sep/40', className)} {...props}>
      {children}
    </section>
  )
}

/** Título do cartão. Com `id`, o cartão pode se nomear por ele (`aria-labelledby`) para leitores de tela. */
export function CardHeader({ title, action, className, id }: { title: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn('flex min-h-12 items-center justify-between gap-3 px-6 pt-5 pb-2', className)}>
      <h2 id={id} className="text-[16.5px] font-semibold tracking-tight">
        {title}
      </h2>
      {action}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="fx-rise mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-[15px] text-label-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="fx-fade flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon && <div className="mb-2 grid size-12 place-items-center rounded-2xl bg-fill-2 text-label-3 [&>svg]:size-6">{icon}</div>}
      {/* Só o título (ex.: "Sem dados neste período"): um aviso discreto, não um chamado. */}
      <p className={icon || hint || action ? 'text-[16.5px] font-semibold' : 'text-[14.5px] text-label-2'}>{title}</p>
      {hint && <p className="max-w-sm text-[14px] text-label-2">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton', className)} aria-hidden />
}

export function Badge({ children, className, ...rest }: { children: ReactNode; className?: string; title?: string; 'aria-label'?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md bg-fill-2 px-1.5 py-0.5 text-[12px] font-semibold text-label-2', className)} {...rest}>
      {children}
    </span>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn('fx-spin inline-block size-4 rounded-full border-2 border-current border-r-transparent', className)} aria-hidden />
}

// ---------------------------------------------------------------- listas agrupadas

export function Group({ title, footer, children, className }: { title?: ReactNode; footer?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      {title && <div className="mb-2 px-4 text-[13px] font-medium tracking-wide text-label-2 uppercase">{title}</div>}
      <div className="divide-y divide-sep/70 overflow-hidden rounded-xl bg-surface-2/60 ring-1 ring-sep/40 dark:bg-surface-2/55">{children}</div>
      {footer && <div className="mt-1.5 px-4 text-[13px] text-label-2">{footer}</div>}
    </div>
  )
}

export function Row({
  label,
  htmlFor,
  children,
  error,
  hint,
  className,
  stacked,
  stackOnMobile,
  fitLabel,
}: {
  label: ReactNode
  htmlFor?: string
  children: ReactNode
  error?: string
  hint?: ReactNode
  className?: string
  stacked?: boolean
  /** No celular, o rótulo fica em cima e o controle ocupa a largura toda (ex.: opções lado a lado). */
  stackOnMobile?: boolean
  /**
   * No celular, o rótulo curto ocupa só o que precisa, e o resto fica para o controle (ex.: o
   * idioma e a moeda em Configurações, que a 320 px apareciam cortados, "Português (…").
   */
  fitLabel?: boolean
}) {
  return (
    <div className={cn('px-4 py-3', error && 'fx-shake bg-expense/[0.06]', className)} data-invalid={error ? '' : undefined}>
      <div
        className={cn(
          'flex min-h-9 gap-3',
          stacked ? 'flex-col items-stretch gap-2' : 'items-center',
          stackOnMobile && !stacked && 'max-sm:flex-col max-sm:items-stretch max-sm:gap-2',
        )}
      >
        <label htmlFor={htmlFor} className={cn('shrink-0 text-[15px] text-label', !stacked && (stackOnMobile || fitLabel ? 'w-44 max-sm:w-auto' : 'w-44 max-sm:w-28'))}>
          {label}
        </label>
        <div className={cn('flex min-w-0 flex-1 items-center', stacked ? 'justify-start' : 'justify-end', stackOnMobile && 'max-sm:justify-start')}>
          {children}
        </div>
      </div>
      {/* Com `htmlFor`, a dica e o erro ganham ids (`<id>-hint`, `<id>-err`) para o campo apontar
          para eles com aria-describedby (veja `describedBy`). */}
      {hint && !error && (
        <p id={htmlFor ? `${htmlFor}-hint` : undefined} className="mt-1 text-[13px] text-label-2">
          {hint}
        </p>
      )}
      {error && (
        <p id={htmlFor ? `${htmlFor}-err` : undefined} className="mt-1 text-[13px] font-medium text-expense" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

// text-ellipsis: no celular, um texto de exemplo longo termina em "…" em vez de parar no meio da palavra.
export const inputClass =
  'w-full min-w-0 bg-transparent text-right text-[15px] text-ellipsis text-label placeholder:text-label-3 outline-none focus-visible:outline-none'

export function TextField({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(inputClass, className)} autoComplete="off" spellCheck={false} {...props} />
}

export function SearchField({
  value,
  onChange,
  placeholder,
  inputRef,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  inputRef?: Ref<HTMLInputElement>
  className?: string
}) {
  const { t } = useI18n()
  const own = useRef<HTMLInputElement | null>(null)
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el
    if (typeof inputRef === 'function') inputRef(el)
    else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el
  }
  return (
    <label className={cn('flex h-10 items-center gap-2 rounded-[11px] bg-fill-2 px-3.5 text-label-2 ring-accent/60 transition-shadow focus-within:ring-2', className)}>
      <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={setRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Esc com texto limpa a busca e para aí (em todos os navegadores, como no Chrome); sem texto, segue.
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            e.stopPropagation()
            onChange('')
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        // text-ellipsis: no celular o placeholder longo termina em "…" em vez de cortar no meio da palavra.
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ellipsis text-label outline-none placeholder:text-label-3 focus-visible:outline-none"
      />
      {/* O "×" do Lume (o do navegador fica escondido no CSS), só com texto no campo. */}
      {value && (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          onClick={() => {
            onChange('')
            own.current?.focus()
          }}
          className="grid size-[18px] shrink-0 place-items-center rounded-full bg-label-3 text-surface transition-colors hover:bg-label-2"
        >
          <LuX className="size-[11px]" strokeWidth={3} aria-hidden />
        </button>
      )}
    </label>
  )
}

/**
 * Caixa de seleção do Lume (só o desenho; a caixa de verdade é o campo escondido ao lado ou a opção
 * da lista). Borda a 3:1 nos dois temas e ✓ branco sobre o azul de botão (5,3:1).
 */
export function CheckBox({ checked, small }: { checked: boolean; small?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        // A borda transparente só aparece no alto contraste do Windows (cores forçadas), que apaga o
        // anel (sombra): sem ela, a caixa vazia sumia.
        'grid shrink-0 place-items-center border-[1.5px] border-transparent ring-[1.5px] transition-colors',
        small ? 'size-4 rounded-[5px]' : 'size-5 rounded-[6px]',
        checked ? 'bg-accent-fill ring-accent-fill' : 'ring-label-2/80',
      )}
    >
      {checked && <LuCheck className={cn('text-white', small ? 'size-3' : 'size-3.5')} strokeWidth={3} />}
    </span>
  )
}

// ---------------------------------------------------------------- segmentado e interruptor

/** Setas num grupo de opções: → e ↓ vão para a próxima; ← e ↑, para a anterior (dá a volta). */
const ARROW_STEP: Partial<Record<string, number>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

export interface SegmentOption<T extends string> {
  value: T
  label: ReactNode
  /** Cor do indicador quando selecionado (ex.: verde para receitas). */
  tone?: string
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  size = 'md',
  disabled,
}: {
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
  label: string
  className?: string
  size?: 'sm' | 'md'
  /** Travado de verdade: nem o mouse nem o teclado trocam a opção. */
  disabled?: boolean
}) {
  const found = options.findIndex((o) => o.value === value)
  const index = Math.max(0, found)
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn('relative grid rounded-[11px] bg-fill-2 p-0.5', size === 'sm' ? 'h-9' : 'h-10', disabled && 'opacity-50', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      onKeyDown={(e) => {
        const delta = disabled ? 0 : ARROW_STEP[e.key]
        if (!delta) return
        e.preventDefault()
        const next = (index + delta + options.length) % options.length
        const radios = (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]')
        onChange(options[next].value)
        // O foco vai junto com a escolha, como num grupo de opções do sistema: o leitor de tela
        // anuncia a nova, e a próxima seta continua dela. Depois do onChange, para valer mesmo que
        // a tela leve o foco para outro campo ao trocar (como o tipo do lançamento, que leva ao valor).
        radios[next]?.focus()
      }}
    >
      {/* No tema claro, a parte escolhida é branca (como no iOS): sobre cinza, o texto vermelho ou
          verde da escolhida ficaria em 4,3:1, abaixo dos 4,5:1. */}
      <span
        aria-hidden
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[8px] bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.18),0_0_0_0.5px_rgba(0,0,0,0.04)] transition-transform duration-300 ease-apple dark:bg-[#636366]/70"
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)`, opacity: found < 0 ? 0 : 1 }}
      />
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            tabIndex={selected || (found < 0 && option === options[0]) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative z-10 flex min-w-0 items-center justify-center gap-1.5 truncate rounded-[8px] px-2 font-semibold transition-colors duration-200 disabled:cursor-not-allowed',
              size === 'sm' ? 'text-[13.5px]' : 'text-[14px]',
              selected ? (option.tone ?? 'text-label') : cn('text-label-2', !disabled && 'hover:text-label'),
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Atributos de acessibilidade de um campo dentro de uma `Row` com `htmlFor`: o leitor de tela lê
 * a dica (ou o erro) junto com o rótulo, e o campo fica marcado como inválido quando há erro.
 */
export function describedBy(id: string, { error, hint }: { error?: string; hint?: unknown }) {
  return {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-err` : hint ? `${id}-hint` : undefined,
  } as const
}

export function Switch({
  checked,
  onChange,
  label,
  id,
  disabled,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  id?: string
  /** Desligada e sem resposta ao toque: uma chave sem efeito não pode parecer que funciona. */
  disabled?: boolean
}) {
  // No alto contraste do Windows os fundos somem: sem as cores do sistema, o trilho e a bolinha
  // ficavam invisíveis (ligada ou desligada). Borda no trilho (com 1 px a menos de respiro, para a
  // bolinha caber), bolinha na cor do texto e, ligada, as cores de seleção.
  return (
    <HSwitch
      id={id}
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      aria-label={label}
      className="group relative inline-flex h-[30px] w-[50px] shrink-0 cursor-pointer rounded-full bg-fill p-0.5 transition-colors duration-200 ease-out data-checked:bg-income data-disabled:cursor-not-allowed data-disabled:opacity-50 forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-[Canvas] forced-colors:p-px forced-colors:forced-color-adjust-none forced-colors:data-checked:border-[Highlight] forced-colors:data-checked:bg-[Highlight] forced-colors:data-disabled:border-[GrayText]"
    >
      <span className="pointer-events-none size-[26px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.25)] transition-transform duration-300 ease-spring group-data-checked:translate-x-[20px] forced-colors:bg-[CanvasText] forced-colors:shadow-none forced-colors:group-data-checked:bg-[HighlightText] forced-colors:group-data-disabled:bg-[GrayText]" />
    </HSwitch>
  )
}

/**
 * Chips de escolha única opcional (clique de novo, ou Espaço, para desmarcar). Teclado de grupo de
 * opções: uma parada só no Tab (a escolhida, ou a primeira) e as setas andam e escolhem. Antes
 * eram seis paradas e as setas não faziam nada, embora o leitor de tela anunciasse um grupo de opções.
 */
export function ChoiceChips<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T | undefined
  options: { value: T; label: string }[]
  onChange: (value: T | undefined) => void
  label: string
}) {
  const found = options.findIndex((o) => o.value === value)
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap gap-1.5"
      onKeyDown={(e) => {
        const delta = ARROW_STEP[e.key]
        if (!delta) return
        e.preventDefault()
        const chips = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]')]
        // Anda a partir do chip com o foco (que pode estar desmarcado depois de um Espaço).
        const from = chips.indexOf(document.activeElement as HTMLElement)
        const next = ((from < 0 ? Math.max(0, found) : from) + delta + options.length) % options.length
        onChange(options[next].value)
        chips[next]?.focus()
      }}
    >
      {options.map((option, i) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (found < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(selected ? undefined : option.value)}
            className={cn(
              'h-8 rounded-full px-3.5 text-[14px] font-medium transition-all duration-200 ease-apple active:scale-95',
              selected ? 'bg-accent-fill text-white' : 'bg-fill-2 text-label-2 hover:bg-fill hover:text-label',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
