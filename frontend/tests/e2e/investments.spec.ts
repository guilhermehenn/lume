// Investimentos: carteira até hoje, resgate de renda fixa com ganho, posição encerrada, filtro
// por tipo (legenda e fatia do gráfico), código do IR do ETF, resgate com a quantidade em carteira,
// CNPJ alfanumérico, fundos pelas cotas, a veracidade da carteira (tela, cofre e Relatórios), as
// larguras do notebook e do tablet, o histórico longo de uma posição e o foco do teclado.

import type { Page } from '@playwright/test'
import { createSeedData, saveInvestment, type InvestmentInput } from '../../src/data/model'
import { addDays } from '../../src/lib/dates'
import type { DataState, Investment } from '../../src/data/types'
import { createVault, escapeRegExp, expect, mockApi, test } from './fixtures'

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

type Op = Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>

/** Cofre do começo do zero com operações montadas no teste, todas na XP. */
function builder() {
  let s: DataState = createSeedData()
  const xp = s.banks.find((b) => b.name === 'XP Investimentos')!.id
  let n = 0
  return {
    get data() {
      return s
    },
    op(input: Op) {
      ;[s] = saveInvestment(s, { asset: '', bankId: xp, ...input } as InvestmentInput, new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString())
    },
  }
}

const card = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')
const position = (page: Page, asset: string) => page.locator('button[aria-expanded]').filter({ has: page.getByText(asset, { exact: true }) })
const FUND = { type: 'fund', asset: 'Fundo Multimercado X', fundClass: 'multi' } as const

/** A carteira, calculada de novo aqui (sem o código do app) a partir do que o cofre guarda. */
function expectedPortfolio(investments: Investment[], today: string) {
  const ops = investments.filter((i) => i.date <= today).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
  const byKey = new Map<string, { type: string; cost: number; quantity: number; realized: number; shares: boolean }>()
  for (const op of ops) {
    const key = `${op.type}|${op.asset.toUpperCase()}|${op.bankId}`
    const p = byKey.get(key) ?? { type: op.type, cost: 0, quantity: 0, realized: 0, shares: true }
    const counted = ['stock', 'crypto', 'fii'].includes(op.type) || (op.type === 'fund' && p.shares)
    if (op.operation === 'contribution') {
      if (op.type === 'fund' && !op.quantity) p.shares = false
      p.cost += op.amount
      p.quantity += op.quantity ?? 0
    } else if (op.operation === 'redemption') {
      if (counted && op.quantity) {
        const out = Math.round((p.cost / p.quantity) * op.quantity)
        p.realized += op.amount - out
        p.cost -= out
        p.quantity = Math.round((p.quantity - op.quantity) * 1e8) / 1e8
        if (p.quantity === 0) p.cost = 0
      } else {
        p.realized += Math.max(0, op.amount - p.cost)
        p.cost = Math.max(0, p.cost - op.amount)
      }
    }
    byKey.set(key, p)
  }
  const list = [...byKey.values()]
  const byType = new Map<string, number>()
  for (const p of list) if (p.cost > 0) byType.set(p.type, (byType.get(p.type) ?? 0) + p.cost)
  return { total: list.reduce((s, p) => s + p.cost, 0), realized: list.reduce((s, p) => s + p.realized, 0), byType }
}

/** Relatórios → Investimentos no ano de hoje (até junho, a aba abre no ano anterior: época do IR). */
async function reportOfThisYear(page: Page, today: string) {
  await page.goto('/#/reports?tab=investments')
  await page.getByRole('button', { name: 'Ano' }).click()
  await page.getByRole('option', { name: today.slice(0, 4) }).click()
  return page.getByRole('table', { name: `Posição em 31/12/${today.slice(0, 4)}` })
}

const brl = (cents: number) =>
  `R$ ${(Math.abs(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

test('celular: o nome do ativo aparece inteiro; o código do IR e o preço médio ficam na posição aberta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'treasury', amount: 90_000, date: addDays(today, -30), treasuryTitle: 'ipca', maturity: '2035-05-15', quantity: 0.2811, unitPrice: 320_171 })
  b.op({ operation: 'contribution', type: 'fii', amount: 300_000, date: addDays(today, -20), asset: 'HGLG11', quantity: 18, unitPrice: 16_667 })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const tesouro = position(page, 'Tesouro IPCA+ 2035')
  await expect(tesouro).toBeVisible()
  // O código do IR saiu da linha (no celular ele quebrava em três e espremia o nome).
  await expect(tesouro.getByLabel(/Imposto de Renda/)).toBeHidden()
  const name = tesouro.getByText('Tesouro IPCA+ 2035', { exact: true })
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(tesouro).toContainText('Qtd. 0,2811')
  // O nome do tipo na legenda também aparece inteiro.
  const legend = page.getByRole('button', { name: /^Fundos imobiliários \(FII\)/ })
  expect(await legend.locator('span').nth(1).evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth)).toBe(true)
  await tesouro.click()
  const panel = page.locator(`[id="${await tesouro.getAttribute('aria-controls')}"]`)
  await expect(panel.getByText('Imposto de Renda: Bens e Direitos, grupo 04, código 02')).toBeVisible()
  await expect(panel).toContainText('Preço médio: R$ 3.201,71')
  // Nada passa da largura da tela.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('tablet: os três valores do resumo ficam na mesma altura', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.emulateMedia({ reducedMotion: 'reduce' }) // mede o lugar final, não a animação de entrada
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'cdb', amount: 100_000, date: addDays(today, -40), asset: 'CDB Banco X' })
  b.op({ operation: 'redemption', type: 'cdb', amount: 110_000, date: addDays(today, -10), asset: 'CDB Banco X' })
  b.op({ operation: 'contribution', type: 'cdb', amount: 50_000, date: addDays(today, -5), asset: 'CDB Outro' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  // "Resultado em vendas e resgates" quebra em duas linhas nessa largura.
  const tops = async () => {
    const out = []
    for (const label of ['Total investido', /^Rendimentos em/, 'Resultado em vendas e resgates']) {
      const value = page.locator('#main section').filter({ has: page.getByText(label, { exact: typeof label === 'string' }) }).first().locator('p + *')
      out.push(Math.round((await value.boundingBox())!.y))
    }
    return new Set(out).size
  }
  await expect.poll(tops).toBe(1)
})

test('celular, tablet e notebook: a legenda mostra o nome de cada tipo e os totais cabem no cartão (320 a 1440 px, três idiomas)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 1_543_210, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 15_432 })
  b.op({ operation: 'contribution', type: 'fii', amount: 123_456_750, date: addDays(today, -40), asset: 'HGLG11', quantity: 50, unitPrice: 2_469_135 })
  b.op({ operation: 'contribution', type: 'treasury', amount: 9_876_543, date: addDays(today, -30), treasuryTitle: 'ipca', maturity: '2035-05-15', quantity: 30, unitPrice: 329_218 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 123_456_789, date: addDays(today, -30), asset: 'CDB Banco Inter' })
  b.op({ operation: 'redemption', type: 'cdb', amount: 23_456_789, date: addDays(today, -3), asset: 'CDB Banco Inter' })
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -60), asset: 'VALE3', quantity: 10, unitPrice: 10_000 })
  b.op({ operation: 'redemption', type: 'stock', amount: 123_456_700, date: addDays(today, -2), asset: 'VALE3', quantity: 10, unitPrice: 12_345_670 })
  for (const language of ['pt', 'en', 'es'] as const) {
    await createVault(page, { data: b.data, settings: { language } })
    await page.goto('/#/investments')
    await expect(page.locator('#main li > button[aria-expanded]').first()).toBeVisible()
    for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1024, 700], [1093, 614], [1280, 800], [1440, 900]] as const) {
      await page.setViewportSize({ width, height })
      const where = `${language} ${width} px`
      // Logo depois de mudar a largura, o Chrome pode ainda mostrar um quadro com a letra calculada
      // para a largura anterior; a conferência vale para a tela já assentada.
      const problems = () => page.evaluate(() => {
        const out: string[] = []
        const textWidth = (el: Element) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return range.getBoundingClientRect()
        }
        // Antes, entre 1024 e 1279 px, o nome do tipo ficava com 0 a 30 px ("Aç ões", "CD B…"); a
        // 320 px, com valores de milhões, saía "Fundos imobiliári…".
        for (const name of document.querySelectorAll<HTMLElement>('[aria-labelledby="inv-by-type"] li button > span:nth-child(2)')) {
          if (name.clientWidth < 60 || name.scrollHeight > name.clientHeight + 1) out.push(`nome do tipo "${name.textContent}" com ${name.clientWidth} px`)
          // Palavra partida entre duas linhas ("imobiliá" / "rios"): o trecho dela ocupa dois retângulos.
          const text = name.firstChild as Text
          for (const word of text.data.matchAll(/\S+/g)) {
            const range = document.createRange()
            range.setStart(text, word.index)
            range.setEnd(text, word.index + word[0].length)
            if (range.getClientRects().length > 1) out.push(`"${word[0]}" partida no nome "${name.textContent}"`)
          }
          // No celular, o percentual fica embaixo do valor; em telas largas, ao lado. Os dois só
          // não podem se sobrepor.
          const [percent, value] = name.nextElementSibling!.children
          if (percent) {
            const v = textWidth(value)
            const p = textWidth(percent)
            if (v.left < p.right + 4 && v.right > p.left - 4 && v.top < p.bottom && v.bottom > p.top) out.push(`valor por cima do percentual em "${name.textContent}"`)
          }
        }
        // Antes, "R$ 1.122.962,96" passava da borda do cartão do resumo.
        for (const card of document.querySelectorAll<HTMLElement>('#main .grid.sm\\:grid-cols-3 > section')) {
          const value = card.querySelector<HTMLElement>('.tabular')!
          const box = card.getBoundingClientRect()
          const text = textWidth(value)
          if (text.right > box.right - 8 || value.scrollWidth > value.clientWidth) out.push(`total "${value.textContent}" fora do cartão`)
        }
        return out
      })
      await expect.poll(problems, { message: where }).toEqual([])
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }
})

test('posição com 120 operações: o histórico mostra 50 por vez, com "Mostrar mais", e o foco vai para a primeira que apareceu', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'cdb', amount: 1_000_000, date: addDays(today, -200), asset: 'CDB Liquidez Diária' })
  for (let i = 1; i < 120; i++) b.op({ operation: 'earning', type: 'cdb', amount: 500 + i, date: addDays(today, -200 + i), asset: 'CDB Liquidez Diária', earningKind: 'interest' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const savings = position(page, 'CDB Liquidez Diária')
  await savings.click()
  const panel = page.locator(`[id="${await savings.getAttribute('aria-controls')}"]`)
  const history = panel.getByRole('button', { name: /^(Aplicação|Rendimento) / })
  // Antes, abria com as 120 de uma vez (com 5.000, a tela travava por 8 s).
  await expect(history).toHaveCount(50)
  await panel.getByRole('button', { name: 'Mostrar mais (70 restantes)' }).click()
  await expect(history).toHaveCount(100)
  const last = panel.getByRole('button', { name: 'Mostrar mais (20 restantes)' })
  await last.focus()
  await page.keyboard.press('Enter')
  await expect(history).toHaveCount(120)
  // O botão sumiu: o foco vai para a 101ª operação, não para o corpo da página.
  await expect(history.nth(100)).toBeFocused()
  await expect(history.last()).toContainText('Aplicação')
  // Fechar e abrir de novo volta às 50 primeiras.
  await savings.click()
  await savings.click()
  await expect(history).toHaveCount(50)
})

test('teclado: o último "Mostrar mais" da carteira e o "×" do filtro de tipo não deixam o foco no corpo da página', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  for (let i = 0; i < 201; i++) {
    const stock = i < 100
    b.op({ operation: 'contribution', type: stock ? 'stock' : 'cdb', amount: 100_000 - i, date: addDays(today, -30), asset: `ATV${i}`, ...(stock ? { quantity: 1, unitPrice: 100_000 - i } : {}) })
  }
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const rows = page.locator('#main li > button[aria-expanded]')
  await page.getByRole('button', { name: 'Mostrar mais (1 restante)' }).focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(201)
  await expect(rows.last()).toBeFocused()
  await expect(rows.last()).toContainText('ATV200')

  await page.getByRole('button', { name: /^Ações/ }).click()
  await page.getByRole('button', { name: 'Mostrar todos os tipos (tirar o filtro Ações)' }).focus()
  await page.keyboard.press('Enter')
  // O filtro saiu: o foco vai para o tipo na legenda, que dá para escolher de novo com Enter.
  const stocks = page.getByRole('button', { name: /^Ações/ })
  await expect(stocks).toBeFocused()
  await expect(stocks).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Enter')
  await expect(stocks).toHaveAttribute('aria-pressed', 'true')
})

test('clicar numa fatia do gráfico filtra a carteira, como a legenda', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 300_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 3000 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 100_000, date: addDays(today, -30), asset: 'CDB Banco X' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await expect(position(page, 'CDB Banco X')).toBeVisible()
  await page.waitForTimeout(1000) // o anel termina de se desenhar
  // Ações tem 75%: a fatia vai do topo, no sentido do relógio, até as 9 horas. O meio dela fica
  // embaixo à direita, no anel (raio 42 de 100).
  const box = (await page.getByRole('img', { name: /Ações/ }).boundingBox())!
  const radius = (42 / 100) * box.width
  const middle = { x: box.x + box.width / 2 + radius * Math.SQRT1_2, y: box.y + box.height / 2 + radius * Math.SQRT1_2 }
  await page.mouse.move(middle.x, middle.y)
  await expect(page.getByRole('region', { name: 'Por tipo' }).locator('p').first()).toHaveText('Ações')
  await page.mouse.click(middle.x, middle.y)
  // Antes, a camada do centro cobria o anel: a fatia não destacava nem filtrava.
  await expect(page.getByRole('button', { name: /^Ações/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(position(page, 'CDB Banco X')).toHaveCount(0)
  await expect(position(page, 'PETR4')).toBeVisible()
  await page.mouse.click(middle.x, middle.y)
  await expect(page.getByRole('button', { name: /^Ações/ })).toHaveAttribute('aria-pressed', 'false')
  await expect(position(page, 'CDB Banco X')).toBeVisible()
})

test('filtro de um tipo que saiu da legenda: ao excluir ou resgatar inteira a última posição dele, o filtro sai sozinho', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 300_000, date: addDays(today, -30), asset: 'CDB Banco X' })
  const chip = page.getByRole('button', { name: /tirar o filtro/ })
  // Excluir a única operação de Ações.
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await page.getByRole('button', { name: /^Ações/ }).click()
  await expect(position(page, 'CDB Banco X')).toHaveCount(0)
  await position(page, 'PETR4').click()
  await page.locator('#main li').getByRole('button', { name: /^Aplicação / }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
  // Antes, o "× Ações" ficava e a carteira dizia "Nenhuma posição em carteira." com o CDB lá.
  await expect(chip).toHaveCount(0)
  await expect(position(page, 'CDB Banco X')).toBeVisible()
  await expect(page.locator('#main')).not.toContainText('Nenhuma posição em carteira.')
  // Resgatar todas as ações: a posição fica encerrada e Ações sai da legenda. (Outro cofre, no
  // mesmo endereço: o recarregamento abre o novo.)
  await createVault(page, { data: b.data })
  await page.reload()
  await expect(position(page, 'CDB Banco X')).toBeVisible()
  await page.getByRole('button', { name: /^Ações/ }).click()
  await position(page, 'PETR4').click()
  await page.getByRole('button', { name: 'Resgate', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.locator('#inv-qty').fill('100')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('120000')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(chip).toHaveCount(0)
  await expect(position(page, 'CDB Banco X')).toBeVisible()
  await expect(page.locator('#main')).not.toContainText('Nenhuma posição em carteira.')
})

test('valores no teto e nome de 80 caracteres: o total cabe no furo do gráfico e o nome inteiro aparece com o mouse', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const today = await browserToday(page)
  const b = builder()
  const long = 'Fundo de Investimento Multimercado Crédito Privado Longo Prazo Classe A Res. 175'
  for (let i = 0; i < 12; i++) b.op({ operation: 'contribution', type: 'cdb', amount: 9_999_999_999_999, date: addDays(today, -30), asset: `CDB ${i}` })
  b.op({ operation: 'contribution', type: 'fund', fundClass: 'multi', amount: 9_999_999_999_999, date: addDays(today, -30), asset: long })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const region = page.getByRole('region', { name: 'Por tipo' })
  await expect(region).toContainText('Total')
  // O furo tem 136 px; o miolo, 112. Antes, "R$ 1.299.999.999.999,87" passava por cima do anel.
  const fits = await region.locator('.tabular').first().evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().width
  })
  expect(fits).toBeLessThanOrEqual(112.5)
  await expect(page.getByText(long, { exact: true })).toHaveAttribute('title', long)
})

test('celular: nomes compridos aparecem inteiros e o valor desce de linha só quando falta espaço (320 a 480 px)', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'fund', fundClass: 'multi', amount: 3_500_000, date: addDays(today, -30), asset: 'Fundo Multimercado XP Macro' })
  b.op({ operation: 'contribution', type: 'pension', plan: 'pgbl', issuer: 'Previdência Brasilprev', amount: 2_900_000, date: addDays(today, -30) })
  b.op({ operation: 'contribution', type: 'treasury', amount: 2_000_000, date: addDays(today, -30), treasuryTitle: 'ipca', maturity: '2035-05-15', quantity: 6.2, unitPrice: 322_581 })
  b.op({ operation: 'contribution', type: 'treasury', amount: 2_000_000, date: addDays(today, -30), treasuryTitle: 'ipca', maturity: '2045-05-15', quantity: 9.1, unitPrice: 219_780 })
  b.op({ operation: 'contribution', type: 'stock', amount: 300_000, date: addDays(today, -30), asset: 'PETR4', quantity: 10, unitPrice: 30_000 })
  b.op({ operation: 'contribution', type: 'cdb', issuer: 'Banco Intermedium Pós-fixado', amount: 3_000_000, date: addDays(today, -30) })
  b.op({ operation: 'contribution', type: 'fund', fundClass: 'multi', amount: 9_999_999_999_999, date: addDays(today, -30), asset: 'Fundo Banco Intermedium Pós-fixado' })
  b.op({ operation: 'contribution', type: 'other', amount: 3_000_000, date: addDays(today, -30), asset: 'COE Bolsa Americana Capital Protegido Série 12' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await expect(position(page, 'Tesouro IPCA+ 2045')).toBeVisible()
  for (const width of [480, 414, 400, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    // Antes, numa linha só e espremido pelo valor: "Fundo Multimer…", "PGBL Previdên…" e os dois
    // "Tesouro IPCA+ …" iguais; um nome médio, em duas linhas, "CDB Banco / Intermedium Pós-…".
    const cut: string[] = []
    const assets = ['Fundo Multimercado XP Macro', 'PGBL Previdência Brasilprev', 'Tesouro IPCA+ 2035', 'Tesouro IPCA+ 2045', 'PETR4', 'CDB Banco Intermedium Pós-fixado', 'Fundo Banco Intermedium Pós-fixado', 'COE Bolsa Americana Capital Protegido Série 12']
    for (const asset of assets) {
      const name = position(page, asset).getByText(asset, { exact: true })
      if (await name.evaluate((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) cut.push(asset)
      // O nome fica ao lado do ícone, não embaixo dele.
      const icon = (await position(page, asset).locator('> *').first().boundingBox())!
      const box = (await name.boundingBox())!
      if (box.x < icon.x + icon.width) cut.push(`${asset} embaixo do ícone`)
    }
    expect(cut, `${width} px`).toEqual([])
    // Um nome curto não manda o valor para baixo.
    const petr = position(page, 'PETR4')
    const name = (await petr.getByText('PETR4', { exact: true }).boundingBox())!
    const value = (await petr.getByText('R$ 3.000,00').boundingBox())!
    expect(value.y, `${width} px`).toBeLessThan(name.y + name.height)
  }
})
test('atalho "Rendimento" de um FII: já vem como "Rendimento de FII" e é gravado assim', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'fii', amount: 500_000, date: addDays(today, -30), asset: 'HGLG11', quantity: 50, unitPrice: 10_000 })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await position(page, 'HGLG11').click()
  await page.getByRole('button', { name: 'Rendimento', exact: true }).click()
  const sheet = page.getByRole('dialog')
  // Antes, "Selecione", e o rendimento era gravado como "Outro" sem aviso.
  await expect(sheet.locator('#inv-earning')).toContainText('Rendimento de FII')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('1000')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect
    .poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data.investments.find((i) => i.operation === 'earning')?.earningKind)
    .toBe('fii_income')
})

test('fatia destacada: sai inteira, com a borda de fora redonda', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 300_000, date: addDays(today, -30), asset: 'CDB Banco X' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const svg = page.getByRole('region', { name: 'Por tipo' }).getByRole('img')
  await expect(svg).toBeVisible()
  const box = (await svg.boundingBox())!
  const x = box.x + box.width / 2 + 3
  // O CDB, o maior, começa no alto do anel; o mouse no nome dele na legenda o destaca.
  await page.getByRole('region', { name: 'Por tipo' }).getByRole('button', { name: /^CDB/ }).hover()
  await expect(page.getByRole('region', { name: 'Por tipo' }).locator('p').first()).not.toHaveText('Total')
  // A fatia destacada engrossa 1,5% para fora: 1 px acima do desenho, a cor tem de ser a dela, e
  // não a do cartão (antes, o desenho a cortava ali, com a borda reta).
  const shot = await page.screenshot({ clip: { x: Math.floor(x), y: Math.floor(box.y) - 2, width: 1, height: 12 } })
  const [outside, inside] = await page.evaluate(async (png) => {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const g = canvas.getContext('2d')!
    g.drawImage(img, 0, 0)
    const at = (y: number) => [...g.getImageData(0, y, 1, 1).data.slice(0, 3)]
    return [at(Math.round(1 * devicePixelRatio)), at(img.height - 1)]
  }, shot.toString('base64'))
  for (let i = 0; i < 3; i++) expect(Math.abs(outside[i] - inside[i]), `${outside} × ${inside}`).toBeLessThanOrEqual(24)
})

test('histórico da posição: a operação, a data e a quantidade; a agendada é marcada', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'earning', type: 'stock', amount: 2_500, date: addDays(today, -10), asset: 'PETR4', earningKind: 'dividend' })
  b.op({ operation: 'contribution', type: 'stock', amount: 30_000, date: addDays(today, 5), asset: 'PETR4', quantity: 30, unitPrice: 1000 })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await position(page, 'PETR4').click()
  const history = page.locator('#main li').getByRole('button', { name: /^(Aplicação|Resgate|Rendimento) / })
  await expect(history).toHaveCount(3)
  // Da mais nova para a mais antiga; o ativo, o tipo e a corretora não se repetem em cada linha.
  await expect(history.nth(0)).toContainText('Aplicação')
  await expect(history.nth(0)).toContainText('agendada')
  await expect(history.nth(0)).toContainText('Qtd. 30')
  await expect(history.nth(1)).toContainText('Rendimento')
  await expect(history.nth(1)).toContainText('Dividendos')
  await expect(history.nth(2)).toContainText('Qtd. 100')
  for (let i = 0; i < 3; i++) {
    await expect(history.nth(i)).not.toContainText('PETR4')
    await expect(history.nth(i)).not.toContainText('XP Investimentos')
  }
  await expect(history.nth(1)).not.toContainText('agendada')
  // A agendada ainda não conta: a posição é de 100 ações.
  await expect(position(page, 'PETR4')).toContainText('100 × R$ 10,00')
})

test('valores ocultos: o gráfico fica neutro e as quantidades somem', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 300_000, date: addDays(today, -30), asset: 'CDB Banco X' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const donut = page.getByRole('img', { name: /Ações/ })
  await expect(donut.locator('circle')).toHaveCount(3) // o fundo do anel e duas fatias
  await page.getByRole('button', { name: 'Ocultar valores' }).click()
  // Só o fundo do anel: o tamanho das fatias diria a proporção que a legenda esconde.
  await expect(page.getByRole('img', { name: /Ações/ }).locator('circle')).toHaveCount(1)
  await expect(position(page, 'PETR4')).not.toContainText('100')
  await position(page, 'PETR4').click()
  await expect(page.locator('#main li').getByRole('button', { name: /^Aplicação / })).not.toContainText('Qtd.')
  await page.getByRole('button', { name: 'Mostrar valores' }).click()
  await expect(position(page, 'PETR4')).toContainText('100 × R$ 10,00')
})

test('fundo com cotas: resgatar tudo com prejuízo encerra a posição, em Investimentos e em Relatórios', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: addDays(today, -60), quantity: 10 })
  b.op({ operation: 'contribution', type: 'cdb', amount: 100_000, date: addDays(today, -50), asset: 'CDB Banco X' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await expect(card(page, 'Total investido')).toContainText('R$ 11.000,00')
  await position(page, FUND.asset).click()
  await page.getByRole('button', { name: 'Resgate', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('#inv-asset')).toHaveValue(FUND.asset)
  // Fundo com as cotas anotadas: o formulário mostra quantas havia.
  await expect(sheet.getByText('Em carteira nessa data: 10')).toBeVisible()
  await sheet.locator('#inv-qty').fill('10')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('920000')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  // Nada fica em carteira, e o prejuízo aparece.
  await expect(card(page, 'Total investido')).toContainText('R$ 1.000,00')
  await expect(card(page, 'Resultado em vendas e resgates').first()).toContainText('−R$ 800,00')
  await expect(position(page, FUND.asset)).toHaveCount(0)
  await page.getByRole('button', { name: 'Mostrar 1 encerrada' }).click()
  await expect(position(page, FUND.asset)).toContainText('Encerrada')
  await expect(position(page, FUND.asset)).toContainText('−R$ 800,00')

  // Relatórios → Investimentos (a ficha do IR): o fundo com custo zero em 31/12 e o prejuízo no ano.
  const fundRow = (await reportOfThisYear(page, today)).getByRole('row').filter({ hasText: FUND.asset })
  await expect(fundRow).toContainText('−R$ 800,00')
  await expect(fundRow.locator('td').nth(4)).toHaveText('R$ 0,00')
})

test('resgate de CDB: o formulário mostra o custo em carteira na data', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'cdb', amount: 600_000, date: addDays(today, -60), asset: 'CDB Banco X' })
  b.op({ operation: 'redemption', type: 'cdb', amount: 100_000, date: addDays(today, -30), asset: 'CDB Banco X' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await position(page, 'CDB Banco X').click()
  await page.getByRole('button', { name: 'Resgate', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Custo em carteira nessa data: R$ 5.000,00')).toBeVisible()
  // Numa data antes do primeiro resgate, o custo era outro.
  await sheet.locator('#inv-date').fill(addDays(today, -40))
  await expect(sheet.getByText('Custo em carteira nessa data: R$ 6.000,00')).toBeVisible()
})

test('veracidade: total, por tipo e resultado batem com o cofre e com Relatórios', async ({ page }) => {
  const today = await browserToday(page)
  const ago = (days: number) => addDays(today, -days)
  const b = builder()
  b.op({ operation: 'contribution', type: 'cdb', amount: 100_000, date: ago(90), asset: 'CDB Banco X' })
  b.op({ operation: 'redemption', type: 'cdb', amount: 30_000, date: ago(30), asset: 'CDB Banco X' })
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: ago(80), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'contribution', type: 'stock', amount: 60_000, date: ago(70), asset: 'PETR4', quantity: 50, unitPrice: 1200 })
  b.op({ operation: 'redemption', type: 'stock', amount: 75_000, date: ago(20), asset: 'PETR4', quantity: 60, unitPrice: 1250 })
  b.op({ ...FUND, operation: 'contribution', amount: 1_000_000, date: ago(60), quantity: 10 })
  b.op({ ...FUND, operation: 'redemption', amount: 450_000, date: ago(10), quantity: 4 })
  b.op({ operation: 'contribution', type: 'fii', amount: 160_000, date: ago(50), asset: 'HGLG11', quantity: 10, unitPrice: 16_000 })
  b.op({ operation: 'earning', type: 'fii', amount: 1_200, date: ago(5), asset: 'HGLG11', earningKind: 'fii_income' })
  b.op({ operation: 'contribution', type: 'crypto', amount: 300_000, date: ago(40), asset: 'BTC', quantity: 0.01, unitPrice: 30_000_000, cryptoClass: 'bitcoin' })
  b.op({ operation: 'redemption', type: 'crypto', amount: 280_000, date: ago(3), asset: 'BTC', quantity: 0.01, unitPrice: 28_000_000, cryptoClass: 'bitcoin' })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')

  const { data } = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
  const expected = expectedPortfolio(data.investments, today)
  // Conta feita à mão: CDB 700 + PETR4 960 + fundo 6.000 + HGLG11 1.600; resultado 110 + 500 − 200.
  expect(expected.total).toBe(926_000)
  expect(expected.realized).toBe(41_000)
  await expect(card(page, 'Total investido')).toContainText(brl(expected.total))
  await expect(card(page, 'Resultado em vendas e resgates').first()).toContainText(`+${brl(expected.realized)}`)
  for (const [label, type] of [['Fundos de investimento', 'fund'], ['Fundos imobiliários (FII)', 'fii'], ['Ações', 'stock'], ['CDB / RDB / LC', 'cdb']] as const) {
    await expect(page.getByRole('button', { name: new RegExp(`^${escapeRegExp(label)}`) })).toContainText(brl(expected.byType.get(type)!))
  }
  await expect(position(page, 'PETR4')).toContainText('90 × R$ 10,67')
  await expect(position(page, FUND.asset)).toContainText('6 × R$ 1.000,00')

  // Relatórios → Investimentos, no ano de hoje: a mesma carteira em 31/12 (não há nada agendado).
  const table = await reportOfThisYear(page, today)
  await expect(table.locator('tfoot tr').locator('td').nth(1)).toHaveText(brl(expected.total))
})

test('excluir uma operação pela posição e desfazer: a carteira volta igual', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
  b.op({ operation: 'redemption', type: 'stock', amount: 60_000, date: addDays(today, -10), asset: 'PETR4', quantity: 40, unitPrice: 1500 })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  await expect(card(page, 'Total investido')).toContainText('R$ 600,00')
  await position(page, 'PETR4').click()
  await page.locator('#main li').getByRole('button', { name: /^Resgate / }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
  // Sem a venda, as 100 ações voltam à carteira.
  await expect(card(page, 'Total investido')).toContainText('R$ 1.000,00')
  await page.locator('[data-toaster] > div', { hasText: 'PETR4' }).getByRole('button', { name: 'Desfazer' }).click()
  await expect(card(page, 'Total investido')).toContainText('R$ 600,00')
  await expect(card(page, 'Resultado em vendas e resgates').first()).toContainText('+R$ 200,00')
  await expect.poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data.investments.length).toBe(2)
})

test('carteira grande: 200 posições por vez, com "Mostrar mais"', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  for (let i = 0; i < 230; i++) b.op({ operation: 'contribution', type: 'stock', amount: 100_000 - i, date: addDays(today, -30), asset: `ATV${i}`, quantity: 1, unitPrice: 100_000 - i })
  await createVault(page, { data: b.data })
  await page.goto('/#/investments')
  const rows = page.locator('#main li > button[aria-expanded]')
  await expect(rows).toHaveCount(200)
  await page.getByRole('button', { name: 'Mostrar mais (30 restantes)' }).click()
  await expect(rows).toHaveCount(230)
  // A maior primeiro: ATV0 no topo, ATV229 no fim.
  await expect(rows.first()).toContainText('ATV0')
  await expect(rows.last()).toContainText('ATV229')
})

for (const theme of ['dark', 'light'] as const) {
  test(`contraste e alvos (${theme === 'dark' ? 'escuro' : 'claro'}): percentuais, filtro e encerradas; a carteira tem nome`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    const b = builder()
    b.op({ operation: 'contribution', type: 'stock', amount: 100_000, date: addDays(today, -40), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
    b.op({ operation: 'contribution', type: 'cdb', amount: 300_000, date: addDays(today, -30), asset: 'CDB Banco X' })
    b.op({ operation: 'redemption', type: 'cdb', amount: 310_000, date: addDays(today, -10), asset: 'CDB Banco X' })
    b.op({ operation: 'contribution', type: 'cdb', amount: 50_000, date: addDays(today, -5), asset: 'CDB Outro' })
    await createVault(page, { data: b.data, settings: { theme } })
    await page.goto('/#/investments')
    await expect(page.locator('html')).toHaveClass(new RegExp(theme))
    await expect(page.getByRole('region', { name: 'Carteira' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Por tipo' })).toBeVisible()
    const ratio = (locator: ReturnType<Page['locator']>) =>
      locator.evaluate((el) => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
        const lum = ([r, g, bb]: number[]) =>
          [r, g, bb].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
        let bg = [0, 0, 0, 0]
        for (let n: Element | null = el; n && bg[3] < 1; n = n.parentElement) {
          const c = rgb(getComputedStyle(n).backgroundColor)
          if ((c[3] ?? 1) > 0 && c.length >= 3) bg = [c[0], c[1], c[2], c[3] ?? 1]
        }
        if (bg[3] === 0) bg = rgb(getComputedStyle(document.body).backgroundColor)
        const fg = rgb(getComputedStyle(el).color)
        const a = fg[3] ?? 1
        const mixed = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a))
        const [hi, lo] = [lum(mixed), lum(bg)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      })
    const ações = page.getByRole('button', { name: /^Ações/ })
    await expect.poll(() => ratio(ações.getByText(/%$/))).toBeGreaterThanOrEqual(4.5)
    await ações.hover()
    await expect.poll(() => ratio(page.getByRole('region', { name: 'Por tipo' }).locator('p').filter({ hasText: /%$/ }))).toBeGreaterThanOrEqual(4.5)
    // Alvos de toque: "Mostrar encerradas" e o filtro de tipo com pelo menos 24 px.
    const closed = page.getByRole('button', { name: 'Mostrar 1 encerrada' })
    expect((await closed.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
    await ações.click()
    const chip = page.getByRole('button', { name: 'Mostrar todos os tipos (tirar o filtro Ações)' })
    expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
  })
}

test.describe('carteira de exemplo', () => {

  // Só o botão que abre/fecha a posição (as operações dentro dela também começam pelo ativo).
  const position = (page: Page, asset: string) =>
    page.locator('button[aria-expanded]').filter({ has: page.getByText(asset, { exact: true }) })

  test.beforeEach(async ({ page }) => {
    const today = await browserToday(page)
    let s: DataState = createSeedData()
    const xp = s.banks.find((b) => b.name === 'XP Investimentos')!.id
    let n = 0
    const op = (input: Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>) => {
      ;[s] = saveInvestment(s, { asset: '', bankId: xp, ...input } as InvestmentInput, new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString())
    }
    const ago = (days: number) => addDays(today, -days)
    op({ operation: 'contribution', type: 'stock', amount: 100000, date: ago(60), asset: 'PETR4', quantity: 100, unitPrice: 1000 })
    op({ operation: 'contribution', type: 'etf', amount: 50000, date: ago(50), asset: 'BOVA11', quantity: 5, unitPrice: 10000 })
    op({ operation: 'contribution', type: 'cdb', amount: 100000, date: ago(40), asset: 'CDB Banco X' })
    op({ operation: 'redemption', type: 'cdb', amount: 110000, date: ago(10), asset: 'CDB Banco X' })
    // Aplicação agendada: ainda não entra na carteira.
    op({ operation: 'contribution', type: 'stock', amount: 30000, date: addDays(today, 5), asset: 'PETR4', quantity: 30, unitPrice: 1000 })
    await createVault(page, { data: s })
    await page.goto('/#/investments')
  })

  test('carteira até hoje, resgate acima do custo vira ganho e posição encerrada mostra o resultado', async ({ page }) => {
    // PETR4 1.000 + BOVA11 500 (o CDB foi resgatado; a aplicação agendada não conta).
    await expect(card(page, 'Total investido')).toContainText('R$ 1.500,00')
    await expect(card(page, 'Resultado em vendas e resgates')).toContainText('R$ 100,00')
    await expect(page.getByText('1 operação com data futura ainda não entra na carteira.')).toBeVisible()
    await expect(position(page, 'CDB Banco X')).toHaveCount(0)

    await page.getByRole('button', { name: 'Mostrar 1 encerrada' }).click()
    const cdb = position(page, 'CDB Banco X')
    await expect(cdb).toContainText('Encerrada')
    await expect(cdb).toContainText('+R$ 100,00')
    await expect(cdb).toContainText('Resultado')
  })

  test('tipo escolhido no gráfico filtra a carteira; ETF com o código do IR 2026', async ({ page }) => {
    const etf = position(page, 'BOVA11')
    await expect(etf.getByLabel('Imposto de Renda: Bens e Direitos, grupo 07, código 06')).toBeVisible()
    await expect(etf).toContainText('07 · 06')

    await page.getByRole('button', { name: /^Ações/ }).click()
    await expect(page.getByRole('button', { name: /^Ações/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(position(page, 'PETR4')).toBeVisible()
    await expect(position(page, 'BOVA11')).toHaveCount(0)
    await page.getByRole('button', { name: 'Mostrar todos os tipos (tirar o filtro Ações)' }).click()
    await expect(position(page, 'BOVA11')).toBeVisible()

    // Pelo teclado: o foco destaca o tipo no gráfico e Enter filtra.
    await page.getByRole('button', { name: /^ETF/ }).focus()
    await page.keyboard.press('Enter')
    await expect(position(page, 'PETR4')).toHaveCount(0)
  })

  test('resgate: o formulário mostra quanto há em carteira e avisa quando passa', async ({ page }) => {
    await position(page, 'PETR4').click()
    await page.getByRole('button', { name: 'Resgate' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Novo investimento' })).toBeVisible()
    await expect(sheet.locator('#inv-asset')).toHaveValue('PETR4')
    await expect(sheet.getByText('Em carteira nessa data: 100')).toBeVisible()
    await sheet.locator('#inv-qty').fill('150')
    await expect(sheet.getByText('Mais do que havia em carteira nessa data (100). O resultado conta só o que existia.')).toBeVisible()
    await sheet.locator('#inv-qty').fill('40')
    await expect(sheet.getByText('Em carteira nessa data: 100')).toBeVisible()
    await sheet.locator('#inv-price').click()
    await page.keyboard.type('1200')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(position(page, 'PETR4')).toContainText('60 × R$ 10,00')
    // 40 × R$ 12 − 40 × R$ 10 (custo médio): R$ 80 de PETR4 + R$ 100 do CDB. O painel aberto da posição
    // repete o rótulo com o resultado só de PETR4.
    await expect(card(page, 'Resultado em vendas e resgates').first()).toContainText('R$ 180,00')
    await expect(page.getByRole('listitem').filter({ has: position(page, 'PETR4') })).toContainText('R$ 80,00')
  })

  test('CNPJ alfanumérico e taxas maiores que o valor', async ({ page }) => {
    await page.getByRole('button', { name: 'Nova operação' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#inv-type').click()
    await page.getByRole('option', { name: /Fundos imobiliários/ }).click()
    await sheet.locator('#inv-asset').fill('NOVO11')
    await sheet.locator('#inv-cnpj').fill('12abc34501de35')
    await expect(sheet.locator('#inv-cnpj')).toHaveValue('12.ABC.345/01DE-35')
    await sheet.locator('#inv-qty').fill('10')
    await sheet.locator('#inv-price').click()
    await page.keyboard.type('1000')
    await sheet.locator('#inv-fees').click()
    await page.keyboard.type('20000')
    await sheet.locator('#entry-amount').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('5000')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('As taxas não podem passar do valor da aplicação.')).toBeVisible()
    await sheet.locator('#inv-fees').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('0')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(position(page, 'NOVO11')).toBeVisible()
  })
})
