// Folha (sheet) central para formulários e diálogo de confirmação.
// Headless UI cuida do foco preso, Esc para fechar e leitores de tela.

import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { LuX } from 'react-icons/lu'
import { cn } from '../lib/cn'
import { Button } from './primitives'

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  onSubmit,
  size = 'md',
  closeLabel,
  headerExtra,
  initialFocus,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  size?: 'sm' | 'md' | 'lg'
  closeLabel: string
  headerExtra?: ReactNode
  /**
   * Campo que recebe o foco ao abrir. Sem isso, abrir uma folha enquanto a anterior ainda faz a
   * animação de saída (salvar e logo apertar N) deixava o foco no painel, e o que se digitava sumia.
   */
  initialFocus?: { readonly current: HTMLElement | null }
}) {
  useShellInert(open)
  // O campo do começo recebe o foco ao abrir, e só ao abrir. Entregue ao Headless UI, ele era
  // forçado de novo sempre que a folha voltava a ser a de cima: ao fechar o "Descartar?" com
  // "Continuar editando", o foco ia para o primeiro campo, e não para onde a pessoa estava.
  const first = useRef(initialFocus)
  first.current = initialFocus
  useEffect(() => {
    if (!open) return
    // Depois do foco que o Headless UI dá ao abrir (o primeiro botão da folha).
    queueMicrotask(() => first.current?.current?.focus())
  }, [open])
  const body = (
    <>
      <div className="flex items-center gap-3 border-b border-sep/50 px-6 pt-5 pb-4">
        <DialogTitle className="min-w-0 flex-1 truncate text-[18.5px] font-semibold tracking-tight">{title}</DialogTitle>
        {headerExtra}
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="grid size-8 place-items-center rounded-full bg-fill-2 text-label-2 transition-colors hover:bg-fill hover:text-label"
        >
          <LuX className="size-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6">{children}</div>
      {footer && <div className="flex items-center gap-2 border-t border-sep/50 bg-surface/80 px-6 py-4">{footer}</div>}
    </>
  )
  return (
    <Dialog open={open} onClose={onClose} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-black/40 transition-opacity duration-200 ease-out data-closed:opacity-0 dark:bg-black/60"
      />
      <div className="fixed inset-0 flex items-end justify-center p-0 sm:items-center sm:p-6">
        <DialogPanel
          transition
          className={cn(
            'flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[18px] bg-surface shadow-popover ring-1 ring-sep/60 sm:max-h-[min(860px,92dvh)] sm:rounded-[18px]',
            'transition duration-300 ease-apple data-closed:translate-y-6 data-closed:scale-[0.98] data-closed:opacity-0 sm:data-closed:translate-y-3',
            size === 'sm' ? 'sm:max-w-lg' : size === 'lg' ? 'sm:max-w-4xl' : 'sm:max-w-2xl',
          )}
        >
          {onSubmit ? (
            <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
              {body}
            </form>
          ) : (
            body
          )}
        </DialogPanel>
      </div>
    </Dialog>
  )
}

/** Folhas abertas agora (uma abrindo e outra saindo contam as duas). */
let openSheets = 0

/**
 * Com uma folha aberta, a página atrás (barra lateral e telas, em `#root`) fica inerte: não recebe
 * foco nem clique. Uma folha que abre outra ("Novo cartão" na compra sem cartão, "Lançar no cartão"
 * na despesa) sai com animação e, ao terminar, o Headless UI devolve o foco para onde ele estava
 * antes de ela abrir (o botão "Novo" da barra lateral), por cima da folha nova: o que se digitava
 * ia para lá, e uma lista ou o calendário recém-abertos na folha nova fechavam. Com a página
 * inerte, essa devolução não acontece. Os avisos e as folhas ficam fora de `#root` (portais) e
 * continuam usáveis. Ao fechar a última folha, a página volta antes da devolução do foco ao botão
 * que a abriu.
 */
function useShellInert(open: boolean) {
  useEffect(() => {
    if (!open) return
    const shell = document.getElementById('root')
    openSheets++
    if (shell) shell.inert = true
    return () => {
      openSheets--
      if (shell && openSheets === 0) shell.inert = false
    }
  }, [open])
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel,
  cancelLabel,
  destructive = true,
  children,
  confirmDisabled,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: ReactNode
  body?: ReactNode
  confirmLabel: string
  cancelLabel: string
  destructive?: boolean
  children?: ReactNode
  confirmDisabled?: boolean
}) {
  // A transição normal termina em 250 ms. Fechado no meio da entrada, o Headless UI pode deixar o
  // aviso montado e invisível, tapando os cliques (D12); passado o tempo da saída, ele desmonta.
  const [keepMounted, setKeepMounted] = useState(open)
  useEffect(() => {
    if (open) {
      setKeepMounted(true)
      return
    }
    if (!keepMounted) return
    const timer = window.setTimeout(() => setKeepMounted(false), 600)
    return () => window.clearTimeout(timer)
  }, [open, keepMounted])

  if (!open && !keepMounted) return null
  return (
    <Dialog open={open} onClose={onClose} className="relative z-[55]" role="alertdialog">
      <DialogBackdrop transition className="fixed inset-0 bg-black/40 transition-opacity duration-200 data-closed:opacity-0 dark:bg-black/60" />
      <div className="fixed inset-0 grid place-items-center p-6">
        {/* min-w-0: com um campo dentro (a senha, ao excluir o cofre), o aviso ficava 4 px mais
            largo que a tela de 390 px e a borda direita era cortada. */}
        <DialogPanel
          transition
          className="bg-popover w-full min-w-0 max-w-[380px] rounded-[18px] p-6 text-center shadow-popover ring-1 ring-sep/60 transition duration-200 ease-apple data-closed:scale-95 data-closed:opacity-0"
        >
          {/* Nome longo sem espaço (o de um cofre, por exemplo) quebra em vez de sair do aviso. */}
          <DialogTitle className="text-[17.5px] font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</DialogTitle>
          {/* O texto é a descrição do aviso: o leitor de tela lê junto com o título. */}
          {body && <Description as="div" className="mt-1.5 text-[14px] text-label-2">{body}</Description>}
          {children && <div className="mt-4 text-left">{children}</div>}
          {/* Lado a lado quando cabem; senão, um embaixo do outro, com a confirmação em cima: em
              colunas fixas, um rótulo longo ("Carregar dados de exemplo") sairia do botão no
              celular. */}
          <div className="mt-5 flex flex-wrap-reverse gap-2 [&>*]:grow [&>*]:basis-0">
            <Button onClick={onClose} size="lg">
              {cancelLabel}
            </Button>
            <Button
              variant={destructive ? 'danger' : 'primary'}
              size="lg"
              disabled={confirmDisabled}
              onClick={() => {
                onConfirm()
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  )
}
