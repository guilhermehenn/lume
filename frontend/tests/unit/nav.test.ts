import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { NAV_GROUPS } from '../../src/app/nav'
import { LANGUAGES, translate } from '../../src/i18n'

// As telas que a barra lateral leva; Conta e Impressão abrem por outros caminhos.
const SCREENS = ['/', '/transactions', '/cards', '/reminders', '/investments', '/banks', '/reports', '/export', '/categories', '/settings']

describe('menu lateral', () => {
  test('cada tela aparece uma vez, e só o primeiro grupo (o Início) fica sem título', () => {
    const paths = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.path))
    assert.deepEqual([...paths].sort(), [...SCREENS].sort())
    assert.equal(NAV_GROUPS[0].title, undefined)
    for (const group of NAV_GROUPS.slice(1)) {
      assert.ok(group.title, `${group.id} sem título`)
      assert.ok(group.items.length >= 2, `${group.id}: grupo de um item só não ajuda a separar`)
    }
  })

  for (const lang of LANGUAGES) {
    test(`${lang}: títulos de grupo traduzidos, diferentes entre si e diferentes do nome de qualquer tela`, () => {
      // Em espanhol, "Ajustes" já é o nome da tela Configurações; um grupo com o mesmo nome confundiria
      // quem lê a lista com leitor de tela ("Ajustes, lista" e "Ajustes, link").
      const titles = NAV_GROUPS.flatMap((g) => (g.title ? [translate(lang, g.title)] : []))
      const names = NAV_GROUPS.flatMap((g) => g.items.map((i) => translate(lang, i.key)))
      for (const title of titles) assert.ok(!title.startsWith('nav.'), `${lang}: ${title} sem tradução`)
      assert.equal(new Set(titles).size, titles.length)
      for (const title of titles) assert.ok(!names.includes(title), `${lang}: "${title}" é grupo e tela`)
    })
  }
})
