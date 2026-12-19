// A folga dos limites de tempo (tests/unit/desempenho.ts) e a regra de que todo limite passa por ela.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { lerFolga, menorTempo, VARIAVEL } from './desempenho'

describe('limites de tempo dos testes', () => {
  test('folga lida da variável', () => {
    assert.equal(lerFolga(undefined), 1)
    assert.equal(lerFolga(''), 1)
    assert.equal(lerFolga('1'), 1)
    assert.equal(lerFolga('3'), 3)
  })

  test('folga inválida para os testes', () => {
    for (const valor of ['três', '0.5', '0', '-2', 'Infinity']) {
      assert.throws(() => lerFolga(valor), new RegExp(VARIAVEL), valor)
    }
  })

  test('menor tempo: aquece e devolve a rodada mais rápida', () => {
    let chamadas = 0
    const ms = menorTempo(() => chamadas++, 4)
    assert.equal(chamadas, 5)
    assert.ok(ms >= 0)
  })

  test('nenhum limite de tempo escrito sem limite()', () => {
    // Uma conferência de tempo com um número solto não ganharia a folga da máquina.
    const dir = join(process.cwd(), 'tests', 'unit') // os testes rodam da pasta frontend
    const soltos: string[] = []
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.test.ts')).sort()) {
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const tempo = /\bms\b|performance\.now\(\)/.test(line)
          if (line.includes('assert.ok(') && /<=?\s*\d/.test(line) && tempo && !line.includes('limite(')) {
            soltos.push(`${file}:${i + 1}: ${line.trim()}`)
          }
        })
    }
    assert.deepEqual(soltos, [])
  })
})
