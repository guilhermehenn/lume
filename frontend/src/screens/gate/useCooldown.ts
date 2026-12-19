// Espera imposta pelo servidor depois de muitas tentativas (429 com Retry-After), com contagem
// regressiva para o botão. O relógio só anda enquanto falta tempo; performance.now() não pula se
// o relógio do sistema for acertado.

import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client'

export function useCooldown() {
  const [until, setUntil] = useState(0)
  const [now, setNow] = useState(() => performance.now())
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  const running = seconds > 0
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(performance.now()), 500)
    return () => window.clearInterval(timer)
  }, [running])
  /** Começa a contar se o erro trouxe um tempo de espera. Devolve os segundos (0 = sem espera). */
  const start = (err: unknown): number => {
    if (!(err instanceof ApiError) || !err.retryAfter) return 0
    const at = performance.now()
    setNow(at)
    setUntil(at + err.retryAfter * 1000)
    return err.retryAfter
  }
  return { seconds, start }
}
