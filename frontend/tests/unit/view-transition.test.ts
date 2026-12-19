import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { withViewTransition } from '../../src/lib/viewTransition'

/** Um `document` com `startViewTransition` cujas promessas falham com o erro dado. */
function withFailingTransition(name: string, run: () => void) {
  const g = globalThis as { document?: unknown }
  const previous = g.document
  g.document = {
    startViewTransition(update: () => void) {
      update()
      const fail = () => Promise.reject(new DOMException('Transition was aborted', name))
      return { ready: fail(), finished: fail(), updateCallbackDone: fail() }
    },
  }
  try {
    run()
  } finally {
    g.document = previous
  }
}

/** Erros sem tratamento que aparecem até as promessas assentarem. */
async function unhandledDuring(run: () => void): Promise<string[]> {
  const seen: string[] = []
  const onRejection = (reason: unknown) => seen.push(reason instanceof Error ? reason.name : String(reason))
  process.on('unhandledRejection', onRejection)
  try {
    run()
    await new Promise((resolve) => setTimeout(resolve, 20))
  } finally {
    process.off('unhandledRejection', onRejection)
  }
  return seen
}

describe('animação entre telas', () => {
  for (const name of ['AbortError', 'TimeoutError']) {
    test(`${name}: a tela muda e nada vira erro na página`, async () => {
      // Antes, o TimeoutError (computador muito carregado) aparecia como erro não tratado.
      let updated = 0
      const errors = await unhandledDuring(() => withFailingTransition(name, () => withViewTransition(() => updated++)))
      assert.equal(updated, 1)
      assert.deepEqual(errors, [])
    })
  }
})
