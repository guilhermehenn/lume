// Campos de formulário: valor em dinheiro (centavos entram pela direita), seleção,
// sugestões, quantidade, data e CNPJ.

import {
  Combobox,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
  Popover,
  PopoverButton,
  PopoverPanel,
} from '@headlessui/react'
import { useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react'
import { LuCalendar, LuCheck, LuChevronsUpDown } from 'react-icons/lu'
import { cn } from '../lib/cn'
import { DATE_ORDER, formatTypedDate, isISODate, maskTypedDate, MAX_DATE, MIN_DATE, parseTypedDate, stepTypedDate, todayISO, type ISODate } from '../lib/dates'
import { digitsToCents, formatEditableNumber, parseDecimal, parseMoneyText } from '../lib/money'
import { clip, formatCnpj } from '../data/model'
import { useI18n } from '../i18n'
import { Calendar } from './calendar'
import { CheckBox, inputClass } from './primitives'

const MAX_CENTS = 9_999_999_999_999

/**
 * `aria-describedby` nos campos do Headless UI: eles põem o próprio (vazio fora de um `<Field>`)
 * por cima do que vem pelas props, e o erro ou a dica da linha não era lido com o campo. O atributo
 * vai direto no elemento; o React não mexe nele, porque o valor que ele recebe é sempre vazio.
 */
function useDescribedByAttr<T extends HTMLElement>(value: string | undefined) {
  const ref = useRef<T | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (value) el.setAttribute('aria-describedby', value)
    else el.removeAttribute('aria-describedby')
  }, [value])
  return ref
}

// ---------------------------------------------------------------- dinheiro

interface MoneyProps {
  value: number
  onChange: (cents: number) => void
  format: (cents: number) => string
  id?: string
  label?: string
  allowNegative?: boolean
  autoFocus?: boolean
  className?: string
  invalid?: boolean
  /** O erro ou a dica do campo (ids de `describedBy` em primitives). */
  'aria-describedby'?: string
}

function useMoneyInput({ value, onChange, allowNegative }: Pick<MoneyProps, 'value' | 'onChange' | 'allowNegative'>) {
  const ref = useRef<HTMLInputElement>(null)
  // Ctrl/Cmd+A logo depois do clique: o cursor só vai para o fim no próximo quadro, e sem isso
  // desfaria a seleção — o número digitado seria somado ao valor antigo em vez de trocá-lo.
  const selectedAll = useRef(false)
  // "-" com o campo zerado guarda o sinal num zero negativo (mostrado como "−R$ 0,00"), e os dígitos
  // seguintes já entram negativos. Antes, o sinal se perdia: "-123456" virava R$ 1.234,56.
  const sign = value < 0 || Object.is(value, -0) ? -1 : 1
  const abs = Math.abs(value)

  const toEnd = () => {
    const el = ref.current
    if (!el) return
    selectedAll.current = false
    requestAnimationFrame(() => {
      if (selectedAll.current) return
      const n = el.value.length
      el.setSelectionRange(n, n)
    })
  }

  useLayoutEffect(() => {
    const el = ref.current
    if (el && document.activeElement === el) {
      const n = el.value.length
      el.setSelectionRange(n, n)
    }
  }, [value])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (e.key.toLowerCase() === 'a') selectedAll.current = true
      return
    }
    selectedAll.current = false
    const el = e.currentTarget
    const allSelected = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0
    if (/^\d$/.test(e.key)) {
      e.preventDefault()
      const digit = Number(e.key)
      const base = allSelected ? 0 : abs
      const next = base * 10 + digit
      if (next <= MAX_CENTS) onChange(sign * next)
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      onChange(allSelected ? 0 : sign * Math.floor(abs / 10))
    } else if (e.key === '-' && allowNegative) {
      e.preventDefault()
      // Com tudo selecionado, o "-" troca o valor, como um dígito: começa um negativo do zero. Antes,
      // invertia o valor antigo e os dígitos seguintes entravam depois dele (R$ 200,00 com Ctrl+A e
      // "-123456" virava −R$ 200.001.234,56).
      onChange(allSelected ? -0 : -value)
    } else if (e.key === '+' && allowNegative) {
      e.preventDefault()
      onChange(allSelected ? 0 : abs)
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const parsed = parseMoneyText(e.clipboardData.getData('text'))
    e.preventDefault()
    if (parsed === null) return
    const next = Math.min(Math.abs(parsed), MAX_CENTS)
    onChange(allowNegative && parsed < 0 ? -next : next)
  }

  // Teclados virtuais e preenchimento automático chegam pelo onChange, sem a tecla: o sinal sai do
  // próprio texto. Ele já traz o "−" do valor atual; cada "-" ou "−" a mais troca o sinal e "+" deixa
  // positivo, como no teclado do computador. Antes, o "-" do celular se perdia.
  const onInputChange = (text: string) => {
    const cents = Math.min(digitsToCents(text), MAX_CENTS)
    if (!allowNegative) return onChange(sign * cents)
    const minus = text.match(/[-\u2212]/g)?.length ?? 0
    onChange(!text.includes('+') && minus % 2 === 1 ? -cents : cents)
  }

  return { ref, onKeyDown, onPaste, onInputChange, toEnd }
}

/** Valor grande no topo dos formulários, como no app do banco. */
export function AmountInput(props: MoneyProps & { tone?: string }) {
  const { ref, onKeyDown, onPaste, onInputChange, toEnd } = useMoneyInput(props)
  const empty = props.value === 0
  return (
    <input
      ref={ref}
      id={props.id}
      aria-label={props.label}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props['aria-describedby']}
      inputMode="numeric"
      autoComplete="off"
      autoFocus={props.autoFocus}
      value={props.format(props.value)}
      onChange={(e) => onInputChange(e.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={toEnd}
      onClick={toEnd}
      className={cn(
        'tabular w-full bg-transparent text-center text-[48px] leading-none font-semibold tracking-[-0.03em] caret-accent outline-none focus-visible:outline-none',
        empty ? 'text-label-3' : (props.tone ?? 'text-label'),
        props.className,
      )}
    />
  )
}

/** Valor em dinheiro dentro de uma linha do formulário. */
export function MoneyField(props: MoneyProps & { placeholderZero?: boolean }) {
  const { ref, onKeyDown, onPaste, onInputChange, toEnd } = useMoneyInput(props)
  return (
    <input
      ref={ref}
      id={props.id}
      aria-label={props.label}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props['aria-describedby']}
      inputMode="numeric"
      autoComplete="off"
      value={props.format(props.value)}
      onChange={(e) => onInputChange(e.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={toEnd}
      onClick={toEnd}
      className={cn(inputClass, 'tabular caret-accent', props.value === 0 && 'text-label-3', props.className)}
    />
  )
}

// ---------------------------------------------------------------- quantidade

export function DecimalField({
  value,
  onChange,
  id,
  label,
  format,
  placeholder,
  invalid,
  max,
  'aria-describedby': describedBy,
}: {
  value: number | undefined
  onChange: (value: number | undefined) => void
  id?: string
  label?: string
  /** Como o número aparece fora do campo ("1.500"). Para editar, ele vai sem o separador de milhar. */
  format: (value: number) => string
  placeholder?: string
  invalid?: boolean
  /** Teto (exclusivo): um número a mais que passe dele não entra, como nos campos de valor. */
  max?: number
  'aria-describedby'?: string
}) {
  const { locale } = useI18n()
  const editable = (v: number | undefined) => (v === undefined ? '' : formatEditableNumber(v, locale))
  const [text, setText] = useState(() => editable(value))
  const [focused, setFocused] = useState(false)
  const shown = focused ? text : value === undefined ? '' : format(value)
  const ref = useRef<HTMLInputElement>(null)
  /** O texto todo estava selecionado ao entrar (Tab): continua, para o que se digita trocar o número. */
  const selectAll = useRef(false)
  /** Entrou pelo clique: o cursor vai para o fim, como nos campos de valor (os seguintes posicionam). */
  const clickedIn = useRef(false)
  // Trocar "1.500" por "1500" ao entrar no campo desfaz a seleção do navegador; ela volta aqui.
  useLayoutEffect(() => {
    const el = ref.current
    if (!focused || !el) return
    if (selectAll.current) el.setSelectionRange(0, el.value.length)
    else el.setSelectionRange(el.value.length, el.value.length)
    selectAll.current = false
  }, [focused])
  return (
    <input
      ref={ref}
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder ?? '0'}
      value={shown}
      onFocus={(e) => {
        const el = e.currentTarget
        selectAll.current = el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length
        // Sem o separador de milhar: "1.500" (1500 cotas) com um dígito a mais viraria 1,5000.
        setText(editable(value))
        setFocused(true)
      }}
      onMouseDown={() => {
        clickedIn.current = document.activeElement !== ref.current
      }}
      onClick={(e) => {
        // O número fica à direita: um clique no vazio à esquerda punha o cursor no começo, e o
        // dígito digitado ia para a frente do número ("01500").
        const el = e.currentTarget
        if (clickedIn.current && el.selectionStart === el.selectionEnd) el.setSelectionRange(el.value.length, el.value.length)
        clickedIn.current = false
      }}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.,]/g, '').slice(0, 24)
        // "1.500" no idioma do app (como o próprio Lume mostra) é mil e quinhentos.
        const parsed = parseDecimal(raw, locale)
        if (parsed !== null && max !== undefined && parsed >= max) return
        setText(raw)
        // Até 8 casas; o que arredonda para zero conta como vazio. Pelo texto (toFixed), não por
        // × 1e8: com 15 dígitos, a multiplicação perdia precisão e 999… virava 999…,1.
        const rounded = parsed === null ? 0 : Number(parsed.toFixed(8))
        onChange(rounded === 0 ? undefined : rounded)
      }}
      className={cn(inputClass, 'tabular')}
    />
  )
}

// ---------------------------------------------------------------- data e CNPJ

/**
 * Campo de data do Lume: texto digitável no formato do idioma do Lume (dd/mm/aaaa em português e
 * espanhol, mm/dd/yyyy em inglês, nunca o do navegador) e o calendário num painel, pelo ícone ou
 * por Alt + ↓.
 *
 * `onChange` recebe a data em AAAA-MM-DD, '' (vazio) ou o próprio texto quando ele não forma uma
 * data: assim uma data pela metade nunca vira "sem data" calada, e a validação do formulário mostra
 * o erro.
 */
export function DateField({
  value,
  onChange,
  label,
  id: givenId,
  invalid,
  min = MIN_DATE,
  max = MAX_DATE,
  size = 'md',
  disabled,
  waitForYear,
  'aria-describedby': describedBy,
}: {
  value: string
  onChange: (value: string) => void
  /** Nome do campo, para o texto, o botão do calendário e o painel. */
  label: string
  id?: string
  invalid?: boolean
  min?: ISODate
  max?: ISODate
  /** md nas linhas das folhas; sm na pílula do período. */
  size?: 'md' | 'sm'
  disabled?: boolean
  /**
   * Digitando, só manda a data com o ano completo; "8/12" e "8/12/26" valem ao sair do campo (ou
   * com Enter). No período: "10/03/20", no meio de "10/03/2026", puxaria a outra ponta para 2020.
   */
  waitForYear?: boolean
  'aria-describedby'?: string
}) {
  const i18n = useI18n()
  const { t } = i18n
  const order = DATE_ORDER[i18n.language]
  const autoId = useId()
  const id = givenId ?? `date-${autoId}`
  const show = (v: string) => (isISODate(v) ? formatTypedDate(v, order) : v)
  const parse = (v: string) => (v.trim() ? parseTypedDate(v, order, todayISO()) : null)

  // O texto acompanha o valor quando ele muda por fora (Hoje, Ontem, o calendário, "Tirar a data");
  // o que veio da própria digitação não reescreve o que está sendo digitado. Ao sair do campo
  // (`tidy`), o texto fica completo (8/12/26 → 08/12/2026) ou, se o valor recusou o que foi
  // digitado (o período), volta a mostrar o valor.
  const [state, setState] = useState(() => ({ text: show(value), seen: value, emitted: value, order, tidy: false }))
  let next = state
  if (value !== next.seen || order !== next.order) {
    const external = value !== next.seen && value !== next.emitted
    const text = external || (order !== next.order && isISODate(value)) ? show(value) : next.text
    next = { ...next, text, seen: value, emitted: value, order }
  }
  if (next.tidy) {
    const parsed = parse(next.text)
    next = { ...next, tidy: false, text: isISODate(value) && parsed !== value ? show(value) : parsed ? formatTypedDate(parsed, order) : next.text }
  }
  if (next !== state) setState(next)
  const { text } = next

  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  /** Calendário à esquerda do campo, a essa distância do botão (veja `placePicker`); false: embaixo ou em cima. */
  const [beside, setBeside] = useState<number | false>(false)
  const buttonRef = useDescribedByAttr<HTMLButtonElement>(describedBy)
  /** Parte (dia, mês ou ano) a selecionar depois de ↑/↓. */
  const selection = useRef<[number, number] | null>(null)
  /** Se o painel está aberto e quantas vezes abriu. */
  const opening = useRef({ open: false, count: 0 })
  useLayoutEffect(() => {
    if (selection.current && document.activeElement === inputRef.current) inputRef.current?.setSelectionRange(...selection.current)
    selection.current = null
  })

  const emit = (nextText: string, nextValue: string, tidy = false) => {
    setState((s) => ({ ...s, text: nextText, emitted: nextValue, tidy }))
    if (nextValue !== value) onChange(nextValue)
  }
  const type = (nextText: string) => {
    const parsed = parse(nextText)
    const early = waitForYear && parsed !== null && !/\d{4}/.test(nextText)
    emit(nextText, nextText.trim() === '' ? '' : parsed && !early ? parsed : nextText)
  }
  /** Ao sair do campo (ou Enter fora de um formulário): manda a data digitada e arruma o texto. */
  const commit = () => {
    const parsed = parse(text)
    emit(text, parsed ?? (text.trim() === '' ? '' : text), true)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault()
      if (buttonRef.current?.getAttribute('aria-expanded') !== 'true') buttonRef.current?.click()
      return
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault()
      const delta = e.key === 'ArrowUp' ? 1 : -1
      if (!text.trim()) {
        selection.current = [0, 2]
        type(formatTypedDate(todayISO(), order))
        return
      }
      const step = stepTypedDate(text, e.currentTarget.selectionStart ?? 0, delta, order, todayISO())
      if (!step) return
      selection.current = step.selection
      emit(step.text, step.date)
      return
    }
    // Numa folha, Enter envia o formulário (o valor já está atualizado); fora dela, vale como sair do campo.
    if (e.key === 'Enter' && !e.currentTarget.form) commit()
  }

  const bad = !focused && text.trim() !== '' && parseTypedDate(text, order, todayISO()) === null
  const red = Boolean(invalid) || bad
  const sm = size === 'sm'
  const buttonLabel = isISODate(value) ? t('datePicker.change', { label, date: i18n.date(value, 'full') }) : t('datePicker.choose', { label })

  return (
    <Popover
      className={cn(
        'relative inline-flex shrink-0 items-center gap-0.5 rounded-lg pr-0.5 transition-colors',
        sm ? 'h-7 pl-1.5' : '-mr-1.5 h-8 pl-2',
        // Em vermelho, sem o fundo ao passar o mouse ou com o foco: sobre ele o vermelho ficaria abaixo de 4,5:1.
        disabled ? 'opacity-40' : red ? '' : sm ? 'hover:bg-fill has-[input:focus]:bg-fill data-open:bg-fill' : 'hover:bg-fill-2 has-[input:focus]:bg-fill-2 data-open:bg-fill-2',
      )}
    >
      {({ open }: { open: boolean }) => {
        // Cada abertura é um calendário novo (no dia escolhido, com o foco), mesmo que o painel da
        // abertura anterior ainda não tenha saído da página.
        if (open !== opening.current.open) {
          if (open) opening.current.count++
          opening.current.open = open
        }
        return (
          <>
            <input
              ref={inputRef}
              id={id}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              maxLength={10}
              disabled={disabled}
              aria-label={label}
              aria-invalid={red || undefined}
              aria-describedby={[describedBy, `${id}-format`].filter(Boolean).join(' ')}
              placeholder={t('datePicker.placeholder')}
              value={text}
              onChange={(e) => {
                const next = maskTypedDate(text, e.target.value)
                if (next !== text) type(next)
              }}
              onPaste={(e) => {
                // Colada com espaço nas pontas (" 08/12/2026", comum ao copiar de um extrato ou de uma
                // mensagem): o limite de 10 caracteres cortava o último dígito antes de a data ser lida.
                // Também saem os caracteres invisíveis que alguns apps põem no texto copiado (marcas
                // de direção como U+200E, espaço de largura zero).
                const pasted = e.clipboardData.getData('text')
                const clean = pasted.replace(/\p{Cf}/gu, '').trim()
                if (clean === pasted) return
                e.preventDefault()
                const start = e.currentTarget.selectionStart ?? text.length
                const end = e.currentTarget.selectionEnd ?? text.length
                const next = maskTypedDate(text, (text.slice(0, start) + clean + text.slice(end)).slice(0, 10))
                if (next !== text) type(next)
              }}
              onKeyDown={onKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false)
                commit()
              }}
              className={cn(inputClass, 'tabular w-[10.5ch] caret-accent', sm && 'text-[14px]', red && 'text-expense')}
            />
            <span id={`${id}-format`} className="sr-only">
              {t('datePicker.format')}
            </span>
            <PopoverButton
              ref={buttonRef}
              disabled={disabled}
              aria-haspopup="dialog"
              aria-label={buttonLabel}
              // Antes de abrir (o clique, Enter, Espaço e Alt + ↓ passam por aqui): o lugar do painel.
              onClick={() => {
                if (!opening.current.open && inputRef.current && buttonRef.current) setBeside(placePicker(inputRef.current, buttonRef.current))
              }}
              className={cn(
                // Anel de foco junto do botão: com a folga padrão ele passaria por cima do último dígito.
                'grid shrink-0 place-items-center rounded-md text-label-2 transition-colors focus-visible:outline-offset-0 data-open:text-accent',
                sm ? 'size-[26px]' : 'size-7',
                !disabled && 'hover:text-label',
              )}
            >
              <LuCalendar className={sm ? 'size-[15px]' : 'size-4'} aria-hidden />
            </PopoverButton>
            {/* Sem a transição do Headless UI: fechado logo depois de abrir (ainda na animação de entrada), o
                painel podia ficar montado na tela. A entrada é só CSS; ao fechar, ele sai de uma vez. */}
            <PopoverPanel
              ref={panelRef}
              anchor={beside === false ? 'bottom end' : { to: 'left', gap: beside, padding: PICKER_PADDING }}
              data-picker=""
              role="dialog"
              aria-modal="true"
              aria-label={t('datePicker.choose', { label })}
              className="bg-popover z-[70] w-[276px] overscroll-contain rounded-[14px] p-3 shadow-popover ring-1 ring-sep/60 [--anchor-gap:6px] [--anchor-padding:12px] fx-popover origin-top-right outline-none data-[anchor^=left]:origin-right data-[anchor^=top]:origin-bottom-right pointer-coarse:w-[304px]"
            >
              {({ close }: { close: () => void }) => (
                <>
                  <MeasurePicker panel={panelRef} />
                  <Calendar
                    key={opening.current.count}
                    value={value}
                    min={min}
                    max={max}
                    today={todayISO()}
                    onPick={(date) => {
                      emit(formatTypedDate(date, order), date)
                      // Fecha e devolve o foco ao botão, que já diz a data nova.
                      close()
                    }}
                  />
                </>
              )}
            </PopoverPanel>
          </>
        )
      }}
    </Popover>
  )
}

/** Tamanho do calendário aberto da última vez (antes da primeira, um pouco acima do real). */
const pickerSize = { width: 304, height: 360 }
/** Folga entre o campo e o painel, e do painel até a beira da janela (`--anchor-gap` e `--anchor-padding`). */
const PICKER_GAP = 6
const PICKER_PADDING = 12

/** Mede o calendário ao abrir (na vista dos dias, a mais alta), para a próxima abertura. */
function MeasurePicker({ panel }: { panel: RefObject<HTMLElement | null> }) {
  useLayoutEffect(() => {
    const box = panel.current
    if (box && box.scrollHeight > 0) Object.assign(pickerSize, { width: box.offsetWidth, height: box.scrollHeight })
  }, [panel])
  return null
}

/**
 * Onde abrir o calendário do campo `field` (o botão `button` é a âncora do painel). Cabendo embaixo
 * ou em cima, como sempre (false). Numa janela baixa (1366×768 com 125%, ou um celular pequeno), a
 * folha rola o que falta para ele caber embaixo ou, se ela já está no fim, em cima; se nem assim,
 * o painel abre à esquerda do texto da data (devolve a distância do botão até ele). Antes, abria
 * cortado: a última semana e o "Hoje" do rodapé só apareciam rolando dentro do painel.
 */
function placePicker(field: HTMLElement, button: HTMLElement): number | false {
  // Dois pixels de sobra: com a conta exata, o arredondamento às vezes deixava o painel 1 px cortado.
  const need = pickerSize.height + PICKER_GAP + PICKER_PADDING + 2
  // Em cima e embaixo, a conta é pelo botão (a âncora, um pouco mais alto que o texto).
  const anchor = button.getBoundingClientRect()
  const below = window.innerHeight - anchor.bottom
  if (below >= need || anchor.top >= need) return false
  const scroller = scrollParent(field)
  // A folha rola, mas o campo continua à vista dentro dela (não passa para baixo do rodapé).
  const page = scroller === document.scrollingElement || scroller === document.documentElement
  const view = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
  const down = need - below
  if (down <= scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop && anchor.top - down >= view.top) {
    scroller.scrollTop += down
    return false
  }
  // Sem espaço para subir o campo (a folha já está no fim): desce o campo e o painel abre em cima.
  const up = need - anchor.top
  if (up <= scroller.scrollTop && anchor.bottom + up <= view.bottom) {
    scroller.scrollTop -= up
    return false
  }
  const left = field.getBoundingClientRect().left
  if (left >= pickerSize.width + PICKER_GAP + PICKER_PADDING && window.innerHeight >= pickerSize.height + 2 * PICKER_PADDING) return anchor.left - left + PICKER_GAP
  return false
}

/** O primeiro ancestral que rola (a folha); sem nenhum, a página. */
function scrollParent(el: HTMLElement): HTMLElement {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

export function CnpjField({
  value,
  onChange,
  id,
  label,
  invalid,
  'aria-describedby': describedBy,
}: {
  value: string
  onChange: (value: string) => void
  id?: string
  label?: string
  invalid?: boolean
  'aria-describedby'?: string
}) {
  return (
    <input
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      // Texto, não só números: CNPJ novo pode ter letras (12.ABC.345/01DE-35).
      autoCapitalize="characters"
      autoComplete="off"
      spellCheck={false}
      placeholder="00.000.000/0000-00"
      value={value}
      onChange={(e) => onChange(formatCnpj(e.target.value))}
      className={cn(inputClass, 'tabular')}
    />
  )
}

// ---------------------------------------------------------------- seleção

export interface SelectOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  hint?: string
}

const optionsPanel =
  'bg-popover z-[70] max-h-96 min-w-(--button-width) overflow-y-auto overscroll-contain rounded-[14px] p-1.5 shadow-popover ring-1 ring-sep/60 [--anchor-gap:6px] [--anchor-padding:12px] origin-top transition duration-200 ease-apple outline-none data-closed:scale-95 data-closed:opacity-0 data-[anchor^=top]:origin-bottom'
const optionRow =
  'group flex cursor-pointer items-center gap-3 rounded-[9px] px-3 py-2 text-[15px] text-label select-none data-focus:bg-fill'

/**
 * Nome da lista de escolha para leitores de tela: o rótulo e o que está escolhido ("Período: Este
 * mês"). Só o rótulo deixava de fora o valor, que quem enxerga lê no botão. Quando o texto já começa
 * pelo rótulo ("Tipos: todos"), ele basta.
 */
function spokenChoice(label: string, choice: string | undefined): string {
  if (!choice) return label
  return choice.toLocaleLowerCase().startsWith(label.toLocaleLowerCase()) ? choice : `${label}: ${choice}`
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  label,
  id,
  invalid,
  className,
  ref,
  'aria-describedby': describedBy,
}: {
  value: T | undefined
  onChange: (value: T) => void
  options: SelectOption<T>[]
  placeholder: string
  label: string
  id?: string
  invalid?: boolean
  className?: string
  /** O botão da lista (ex.: para receber o foco ao abrir uma folha). */
  ref?: Ref<HTMLButtonElement>
  'aria-describedby'?: string
}) {
  const selected = options.find((o) => o.value === value)
  const described = useDescribedByAttr<HTMLButtonElement>(describedBy)
  const buttonRef = (el: HTMLButtonElement | null) => {
    described.current = el
    if (typeof ref === 'function') ref(el)
    else if (ref) (ref as { current: HTMLButtonElement | null }).current = el
  }
  return (
    <Listbox value={value ?? null} onChange={(v: T | null) => v !== null && onChange(v)}>
      <ListboxButton
        ref={buttonRef}
        id={id}
        aria-label={spokenChoice(label, selected?.label)}
        aria-invalid={invalid || undefined}
        className={cn(
          '-mr-2 flex max-w-full min-w-0 items-center gap-2 rounded-lg py-1 pr-1.5 pl-2 text-[15px] transition-colors hover:bg-fill-2 data-open:bg-fill-2',
          className,
        )}
      >
        {selected?.icon}
        <span className={cn('min-w-0 truncate', selected ? 'text-label' : invalid ? 'text-expense' : 'text-label-3')}>
          {selected?.label ?? placeholder}
        </span>
        <LuChevronsUpDown className="size-3.5 shrink-0 text-label-3" aria-hidden />
      </ListboxButton>
      <ListboxOptions anchor="bottom end" transition className={cn(optionsPanel, 'w-80')}>
        {options.map((option) => (
          <ListboxOption key={option.value} value={option.value} className={optionRow}>
            {option.icon}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{option.label}</span>
              {option.hint && <span className="block truncate text-[12.5px] text-label-2">{option.hint}</span>}
            </span>
            <LuCheck className="invisible size-4 shrink-0 group-data-selected:visible" aria-hidden />
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  )
}

export function MultiSelect<T extends string>({
  value,
  onChange,
  options,
  allLabel,
  label,
  id,
}: {
  value: T[]
  onChange: (value: T[]) => void
  options: SelectOption<T>[]
  allLabel: string
  label: string
  id?: string
}) {
  const { t } = useI18n()
  const chosen = options.filter((o) => value.includes(o.value))
  const summary =
    chosen.length === 0
      ? allLabel
      : chosen.length <= 2
        ? chosen.map((o) => o.label).join(', ')
        : t('common.andMore', { first: chosen[0].label, count: chosen.length - 1 })
  return (
    <Listbox value={value} onChange={onChange} multiple>
      <ListboxButton
        id={id}
        aria-label={spokenChoice(label, summary)}
        className="flex h-9 w-full min-w-0 items-center gap-2 rounded-[10px] bg-fill-2 px-3 text-left text-[14px] transition-colors hover:bg-fill data-open:bg-fill"
      >
        <span className={cn('min-w-0 flex-1 truncate', value.length === 0 && 'text-label-2')}>{summary}</span>
        <LuChevronsUpDown className="size-3.5 shrink-0 text-label-3" aria-hidden />
      </ListboxButton>
      <ListboxOptions anchor="bottom start" transition className={cn(optionsPanel, 'w-80')}>
        {options.map((option) => (
          <ListboxOption key={option.value} value={option.value} className={optionRow}>
            {({ selected }: { selected: boolean }) => (
              <>
                <CheckBox checked={selected} small />
                {option.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.label}</span>
                  {option.hint && <span className="block truncate text-[12.5px] text-label-2">{option.hint}</span>}
                </span>
              </>
            )}
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  )
}

// ---------------------------------------------------------------- sugestões ("Pago a")

export function Autocomplete({
  value,
  onChange,
  suggestions,
  id,
  label,
  placeholder,
  maxLength,
  invalid,
  uppercase,
  'aria-describedby': describedBy,
}: {
  value: string
  /** Digitação e escolha de uma sugestão chegam aqui. */
  onChange: (value: string) => void
  suggestions: string[]
  id?: string
  label?: string
  placeholder?: string
  maxLength?: number
  invalid?: boolean
  uppercase?: boolean
  'aria-describedby'?: string
}) {
  const described = useDescribedByAttr<HTMLInputElement>(describedBy)
  const query = value.trim().toLocaleLowerCase()
  const filtered = useMemo(
    () =>
      query
        ? suggestions.filter((s) => {
            const low = s.toLocaleLowerCase()
            return low.includes(query) && low !== query
          }).slice(0, 7)
        : [],
    [query, suggestions],
  )
  return (
    <Combobox
      value={value}
      onChange={(next: string | null) => {
        if (next !== null) onChange(next)
      }}
    >
      <div className="w-full">
        <ComboboxInput
          ref={described}
          id={id}
          aria-label={label}
          aria-invalid={invalid || undefined}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          spellCheck={false}
          displayValue={(v: string | null) => v ?? ''}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            // Em maiúsculas, "ß" vira "SS": o texto podia passar do limite e aparecer maior do que
            // é gravado. O corte é o mesmo da gravação (`clip`).
            const text = uppercase ? e.target.value.toUpperCase() : e.target.value
            onChange(uppercase && maxLength !== undefined ? clip(text, maxLength) : text)
          }}
          className={cn(inputClass, uppercase && 'uppercase placeholder:normal-case')}
        />
      </div>
      {filtered.length > 0 && (
        <ComboboxOptions anchor="bottom end" transition className={cn(optionsPanel, 'w-80')}>
          {filtered.map((item) => (
            <ComboboxOption key={item} value={item} className={optionRow}>
              <span className="truncate">{item}</span>
            </ComboboxOption>
          ))}
        </ComboboxOptions>
      )}
    </Combobox>
  )
}
