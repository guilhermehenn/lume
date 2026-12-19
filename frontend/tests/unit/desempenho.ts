/**
 * Limites de tempo dos testes de volume da interface: a mesma regra de backend/tests/desempenho.py.
 *
 * Cada limite é escrito para um computador comum, várias vezes o tempo medido, para pegar uma
 * mudança que deixa a conta muitas vezes mais lenta, não uma variação de poucos milissegundos. Numa
 * máquina compartilhada, como os executores do GitHub Actions, o mesmo trabalho às vezes leva várias
 * vezes mais. A variável FOLGA_DE_TEMPO_DOS_TESTES multiplica todos os limites de uma vez; os
 * workflows a definem. Sem ela, vale o limite escrito no teste.
 *
 * Comparações entre dois tempos ("5 vezes mais rápido que ordenar tudo") não usam a folga: a máquina
 * lenta deixa os dois lados lentos. Elas usam o menor tempo de várias rodadas (menorTempo), porque o
 * ruído da máquina só soma tempo: a rodada mais rápida é a que mais se aproxima do custo da conta.
 */

export const VARIAVEL = 'FOLGA_DE_TEMPO_DOS_TESTES'

/** A folga pedida, 1 se não houver. Valor inválido para os testes em vez de ser ignorado. */
export function lerFolga(valor: string | undefined): number {
  if (valor === undefined || valor.trim() === '') return 1
  const folga = Number(valor)
  if (Number.isNaN(folga)) throw new Error(`${VARIAVEL} precisa ser um número, veio ${JSON.stringify(valor)}`)
  if (!Number.isFinite(folga) || folga < 1) throw new Error(`${VARIAVEL} precisa ser 1 ou mais, veio ${JSON.stringify(valor)}`)
  return folga
}

export const FOLGA = lerFolga(process.env[VARIAVEL])

/** Limite de tempo (ms) de um teste de volume, já com a folga da máquina. */
export function limite(ms: number): number {
  return ms * FOLGA
}

/** Menor tempo (ms) de `vezes` rodadas de `fn`, depois de uma rodada de aquecimento. */
export function menorTempo(fn: () => unknown, vezes = 5): number {
  fn()
  let menor = Infinity
  for (let i = 0; i < vezes; i++) {
    const started = performance.now()
    fn()
    menor = Math.min(menor, performance.now() - started)
  }
  return menor
}
