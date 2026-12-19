// Início: saldo de hoje e previsto, próximos lançamentos, resumo do mês, mercado e notícias em
// situações difíceis (sem internet, back-end fora, datas estranhas), o relógio virando, a
// veracidade dos números da tela e os números inteiros em janelas estreitas.

import type { Page } from '@playwright/test'
import { createSeedData, saveInvestment, saveTransaction } from '../../src/data/model'
import { addDays } from '../../src/lib/dates'
import { brl, createVault, expect, MARKET, mockApi, NEWS, test } from './fixtures'
import type { DataState } from '../../src/data/types'
import { createSampleData } from '../../src/data/sample'

/** "Hoje" no relógio e no fuso do navegador dos testes. */
async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

const balancesCard = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Saldo nos bancos' }) })
const entriesCard = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: 'Últimos lançamentos' }) })
const monthCard = (page: Page) => page.locator('section', { has: page.getByRole('heading', { name: /^Resumo de/ }) })

test.describe('com lançamentos de hoje e futuros', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page)
    const today = await browserToday(page)
    let s = createSeedData()
    const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    s = { ...s, banks: s.banks.map((b) => (b.name === 'Nubank' ? { ...b, initialBalance: 100000, isPrimary: true } : b)) }
    const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string) => {
      ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank('Nubank'), categoryId: cat(key), counterparty: who })
    }
    add('income', 300000, today, 'Salário de hoje', 'salary')
    add('expense', 45000, today, 'Mercado de hoje', 'groceries')
    add('expense', 120000, addDays(today, 10), 'Aluguel agendado', 'housing')
    add('expense', 9900, addDays(today, 3), 'Academia agendada', 'other_expense')
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 50000, date: addDays(today, 40), bankId: bank('Nubank'), asset: '', issuer: 'Nu' })
    await createVault(page, { data: s })
  })

  test('saldo de hoje, previsto e próximos; Bancos mostra o mesmo', async ({ page }) => {
    await page.goto('/')
    const balances = balancesCard(page)
    // 1.000 + 3.000 − 450 = 3.550 hoje; com os futuros: − 1.200 − 99 − 500 = 1.751
    await expect(balances.getByText('Saldo hoje')).toBeVisible()
    await expect(balances.getByText('R$ 3.550,00').first()).toBeVisible()
    await expect(balances.getByText('Com os lançamentos futuros:')).toBeVisible()
    await expect(balances.getByText('R$ 1.751,00')).toBeVisible()

    const entries = entriesCard(page)
    await expect(entries.getByRole('button', { name: /Mercado de hoje/ })).toBeVisible()
    const upcoming = entries.locator('section', { has: page.getByRole('heading', { name: /Próximos/ }) })
    await expect(upcoming.getByRole('heading', { name: /Próximos/ })).toContainText('3')
    // Os mais próximos primeiro; os futuros não aparecem entre os últimos.
    await expect(upcoming.getByRole('button')).toHaveCount(3)
    await expect(upcoming.getByRole('button').first()).toContainText('Academia agendada')
    await expect(upcoming.getByRole('button').nth(1)).toContainText('Aluguel agendado')
    await expect(entries.getByRole('button', { name: /Aluguel agendado/ })).toHaveCount(1)

    // Ocultar valores esconde também o previsto.
    await page.keyboard.press('h')
    await expect(balances.getByText('R$ 1.751,00')).toHaveCount(0)
    await expect(balances.getByText('•••••').first()).toBeVisible()
    await page.keyboard.press('h')

    await balances.getByRole('link', { name: 'Ver tudo' }).click()
    await expect(page).toHaveURL(/#\/banks/)
    await expect(page.getByText('Saldo hoje')).toBeVisible()
    await expect(page.getByText('R$ 3.550,00').first()).toBeVisible()
    await expect(page.getByText('R$ 1.751,00')).toBeVisible()
  })

  test('Entrou e Saiu levam aos lançamentos do mês já filtrados', async ({ page }) => {
    await page.goto('/')
    const month = monthCard(page)
    await month.getByRole('link', { name: /Entrou/ }).click()
    await expect(page).toHaveURL(/#\/transactions\?kind=income/)
    await expect(page.getByRole('button', { name: /Salário de hoje/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Mercado de hoje/ })).toHaveCount(0)
    await page.goBack()
    await monthCard(page).getByRole('link', { name: /Saiu/ }).click()
    await expect(page).toHaveURL(/#\/transactions\?kind=expense/)
    await expect(page.getByRole('button', { name: /Mercado de hoje/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Salário de hoje/ })).toHaveCount(0)
  })
})

test('mês só com despesas: avisa que não houve receita', async ({ page }) => {
  await mockApi(page)
  const today = await browserToday(page)
  let s = createSeedData()
  const bankId = s.banks[0].id
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 1000, date: today, bankId, categoryId: s.categories.find((c) => c.kind === 'expense')!.id, counterparty: 'Café' })
  await createVault(page, { data: s })
  await page.goto('/')
  await expect(monthCard(page).getByText('Nenhuma receita neste mês ainda.')).toBeVisible()
  await expect(monthCard(page).getByText('Nenhum lançamento neste mês.')).toHaveCount(0)
})

test('cofre sem bancos: explica e leva ao cadastro', async ({ page }) => {
  await mockApi(page)
  await createVault(page, { data: { ...createSeedData(), banks: [] } })
  await page.goto('/')
  const balances = balancesCard(page)
  await expect(balances.getByText('Cadastre seus bancos para ver os saldos aqui.')).toBeVisible()
  await balances.getByRole('link', { name: 'Cadastrar banco' }).click()
  await expect(page).toHaveURL(/#\/banks/)
})

test.describe('mercado e notícias', () => {
  test('primeira vez sem internet: aviso de sem conexão, não uma seção vazia', async ({ page }) => {
    await mockApi(page)
    await page.route('**/api/market**', (route) =>
      route.fulfill({ json: { updated_at: null, stale: true, quotes: [], indicators: [], sources: MARKET.sources, errors: ['cotações: sem internet'] } }),
    )
    await page.route('**/api/news**', (route) => route.fulfill({ json: { updated_at: null, stale: true, items: [], errors: ['InfoMoney: sem internet'] } }))
    await createVault(page)
    await page.goto('/')
    await expect(page.getByText('Sem conexão com as cotações agora.')).toBeVisible()
    await expect(page.getByText('Não deu para buscar as notícias agora.')).toBeVisible()
  })

  test('back-end cai depois: os valores ficam, com o aviso de desatualizado; fontes aparecem', async ({ page }) => {
    await mockApi(page)
    await createVault(page)
    let down = false
    await page.route('**/api/market**', (route) => (down ? route.fulfill({ status: 503, body: '{}' }) : route.fulfill({ json: MARKET })))
    await page.goto('/')
    const market = page.locator('section[aria-labelledby="market-title"]')
    await expect(market.getByText('R$ 5,43')).toBeVisible()
    await expect(market.getByText('Fontes: AwesomeAPI · Banco Central do Brasil (SGS)')).toBeVisible()
    await expect(market.getByRole('img', { name: 'Pode estar desatualizado' })).toHaveCount(0)
    down = true
    await market.getByRole('button', { name: 'Atualizar' }).click()
    await expect(market.getByRole('img', { name: 'Pode estar desatualizado' })).toBeVisible()
    await expect(market.getByText('R$ 5,43')).toBeVisible()
  })

  test('voltar ao Início não pisca nem busca de novo logo em seguida', async ({ page }) => {
    await mockApi(page)
    await createVault(page)
    let calls = 0
    page.on('request', (r) => {
      if (r.url().includes('/api/market')) calls++
    })
    await page.goto('/')
    const market = page.locator('section[aria-labelledby="market-title"]')
    await expect(market.getByText('R$ 5,43')).toBeVisible()
    expect(calls).toBe(1)
    await page.getByRole('link', { name: 'Lançamentos' }).first().click()
    await expect(page).toHaveURL(/#\/transactions/)
    await page.getByRole('link', { name: 'Início' }).first().click()
    // Já aparece com os valores (sem esqueleto) e sem nova busca.
    await expect(market.getByText('R$ 5,43')).toBeVisible()
    await expect(market).not.toHaveAttribute('aria-busy', 'true')
    expect(calls).toBe(1)
  })

  test('notícia com data no futuro aparece como "agora"', async ({ page }) => {
    await mockApi(page)
    // "Futuro" no relógio do navegador (que pode estar fixo em outra data nos testes).
    const browserNow = await page.evaluate(() => Date.now())
    await page.route('**/api/news**', (route) =>
      route.fulfill({
        json: { ...NEWS, items: [{ ...NEWS.items[0], published_at: new Date(browserNow + 3 * 3600_000).toISOString() }] },
      }),
    )
    await createVault(page)
    await page.goto('/')
    const link = page.getByRole('link', { name: /Ibovespa fecha em alta/ })
    await expect(link).toContainText('agora')
    await expect(link).not.toContainText('em 3')
    await expect(link).toHaveAccessibleName(/abre em outra aba/)
  })
})

test.describe('relógio', () => {
  test.skip(Boolean(process.env.LUME_E2E_NOW), 'usa o próprio relógio')

  test('a saudação, a data e o mês do resumo acompanham a hora com o app aberto', async ({ page }) => {
    await mockApi(page)
    await page.clock.install({ time: new Date('2026-11-30T17:59:00-03:00') })
    await createVault(page)
    await page.goto('/')
    const h1 = page.getByRole('heading', { level: 1 })
    await expect(h1).toContainText('Boa tarde')
    await expect(page.getByText('segunda-feira, 30 de novembro')).toBeVisible()
    await page.clock.fastForward('02:00')
    await expect(h1).toContainText('Boa noite')

    await page.clock.fastForward('06:00:00')
    await expect(page.getByText('terça-feira, 1 de dezembro')).toBeVisible()
    await expect(page.getByRole('heading', { name: /^Resumo de dezembro/ })).toBeVisible()
  })
})

test('boas-vindas: nada escolhido por palpite, Pular fecha e não volta', async ({ page }) => {
  await mockApi(page)
  await createVault(page, { settings: { onboardingDone: false } })
  await page.goto('/')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Boas-vindas ao Lume')).toBeVisible()
  await expect(sheet.locator('#onb-bank')).toContainText('Selecione')
  await expect(sheet.getByRole('button', { name: 'Começar' })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Pular' }).click()
  await expect(sheet).toHaveCount(0)
  // Espera gravar a escolha: recarregar no meio descarta o que falta, como fechar a aba.
  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Boas-vindas ao Lume')).toHaveCount(0)
  // Nenhum banco virou principal sem a pessoa escolher.
  await expect(balancesCard(page).getByText(brl('R$ 0,00')).first()).toBeVisible()
})

test.describe('Início: números da tela', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page)
  })


  /** Valor como o app escreve, montado aqui de forma independente (Intl + sinal de menos tipográfico). */
  function money(cents: number): RegExp {
    const text = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(cents) / 100)
    const escaped = text.replace(/[.*+?^${}()|[\]\\$]/g, '\\$&').replace(/\s/g, '\\s')
    return new RegExp(`^${cents < 0 ? '−' : ''}${escaped}$`)
  }

  const monthCard = (page: Page) => page.getByRole('region', { name: /^Resumo de/ })
  const balancesCard = (page: Page) => page.getByRole('region', { name: 'Saldo nos bancos' })
  const entriesCard = (page: Page) => page.getByRole('region', { name: 'Últimos lançamentos' })

  /** Contraste WCAG entre o texto e o fundo efetivo (soma as transparências dos ancestrais). */
  async function contrastOf(page: Page, locator: ReturnType<Page['locator']>): Promise<number> {
    return locator.evaluate((el) => {
      const parse = (c: string) => {
        const m = c.match(/rgba?\(([^)]+)\)/)
        if (!m) return [0, 0, 0, 0]
        const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean)
        return [Number(r), Number(g), Number(b), Number(a)]
      }
      const over = (top: number[], bottom: number[]) => {
        const a = top[3] + bottom[3] * (1 - top[3])
        return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a)
      }
      const layers: number[][] = []
      for (let node: Element | null = el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor)
        if (bg[3] > 0) layers.push(bg)
        if (bg[3] >= 1) break
      }
      let background = parse(getComputedStyle(document.body).backgroundColor)
      if (background[3] < 1) background = [0, 0, 0, 1]
      for (const layer of layers.reverse()) background = over(layer, background)
      // Opacidade do próprio elemento e dos ancestrais (cartões desatualizados ficam em 60%).
      let opacity = 1
      for (let node: Element | null = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
      const color = parse(getComputedStyle(el).color)
      const text = over([color[0], color[1], color[2], color[3] * opacity], background)
      const lum = (c: number[]) => {
        const [r, g, b] = c.slice(0, 3).map((v) => {
          const s = v / 255
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const [hi, lo] = [lum(text), lum(background)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    })
  }

  test('celular: cartões dentro da tela e o valor de cada lançamento à vista', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await createVault(page, { data: createSampleData() })
    await page.goto('/')
    await expect(entriesCard(page).getByRole('button').first()).toBeVisible()
    const layout = await page.evaluate(() => {
      const width = window.innerWidth
      const cards = [...document.querySelectorAll('#main section')].map((s) => Math.round(s.getBoundingClientRect().right))
      const amounts = [...document.querySelectorAll('#main section[aria-labelledby="home-recent"] button .tabular')].map((a) => Math.round(a.getBoundingClientRect().right))
      return { width, widestCard: Math.max(...cards), widestAmount: Math.max(...amounts), amounts: amounts.length }
    })
    expect(layout.amounts).toBeGreaterThan(0)
    expect(layout.widestCard).toBeLessThanOrEqual(layout.width)
    expect(layout.widestAmount).toBeLessThanOrEqual(layout.width)
    const seeAll = await entriesCard(page).getByRole('link', { name: 'Ver tudo' }).boundingBox()
    expect((seeAll?.x ?? 0) + (seeAll?.width ?? 0)).toBeLessThanOrEqual(layout.width)
  })

  test('valores ocultos: a barra do mês não mostra mais a proporção gasta', async ({ page }) => {
    // Receita e despesa no mês de hoje do navegador (vale também com o relógio dos testes adiantado).
    const today = await browserToday(page)
    let s = createSeedData()
    const bankId = s.banks[0].id
    const categoryOf = (kind: 'income' | 'expense') => s.categories.find((c) => c.kind === kind)!.id
    ;[s] = saveTransaction(s, { kind: 'income', amount: 300_000, date: today, bankId, categoryId: categoryOf('income'), counterparty: 'Salário' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 100_000, date: today, bankId, categoryId: categoryOf('expense'), counterparty: 'Mercado' })
    await createVault(page, { data: s })
    await page.goto('/')
    await expect(monthCard(page).getByText('Você guardou 67% do que entrou')).toBeVisible()
    const bar = monthCard(page).getByTestId('month-bar')
    await expect(bar.locator('div')).toHaveCount(1)
    await page.keyboard.press('h')
    await expect(monthCard(page).getByText(/^Você guardou ••••• do que entrou$/)).toBeVisible()
    await expect(bar.locator('div')).toHaveCount(0)
    await page.keyboard.press('h')
    await expect(bar.locator('div')).toHaveCount(1)
  })

  test('começou do zero e pulou as boas-vindas: o cartão de saldos diz o que fazer', async ({ page }) => {
    await createVault(page, { data: createSeedData() })
    await page.goto('/')
    const card = balancesCard(page)
    await expect(card.getByText('Nenhum banco com saldo ainda.')).toBeVisible()
    await card.getByRole('link', { name: 'Informar os saldos' }).click()
    await expect(page).toHaveURL(/#\/banks/)
  })

  test('boas-vindas: foco na escolha do banco; Começar grava o principal e o saldo', async ({ page }) => {
    await createVault(page, { data: createSeedData(), settings: { onboardingDone: false } })
    await page.goto('/')
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Boas-vindas ao Lume' })).toBeVisible()
    const select = sheet.getByRole('button', { name: 'Qual é o seu banco principal?' })
    await expect(select).toBeFocused()
    // Espaço abre a lista (como um <select>; o Enter fica para enviar formulários).
    await page.keyboard.press(' ')
    await page.getByRole('option', { name: 'Itaú' }).click()
    await sheet.locator('#onb-balance').click()
    await page.keyboard.type('123456')
    await sheet.getByRole('button', { name: 'Começar' }).click()
    await expect(sheet).toHaveCount(0)

    const card = balancesCard(page)
    await expect(card.getByText(money(123456)).first()).toBeVisible()
    await expect(card.getByText('Itaú')).toBeVisible()
    // O que ficou gravado no cofre (lido pela API)
    await expect
      .poll(async () => {
        const { data } = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
        const itau = data.banks.find((b) => b.name === 'Itaú')
        return { primary: itau?.isPrimary, balance: itau?.initialBalance, primaries: data.banks.filter((b) => b.isPrimary).length }
      })
      .toEqual({ primary: true, balance: 123456, primaries: 1 })
    await expect.poll(async () => (await (await page.request.get('/api/session')).json()).settings.onboardingDone).toBe(true)
    await page.reload()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('veracidade: os números do Início batem com o cofre e com Relatórios', async ({ page }) => {
    const today = await browserToday(page)
    // Exemplo + um lançamento e uma aplicação para depois de hoje (entram no previsto, não no saldo).
    let s = createSampleData()
    const bankId = s.banks[0].id
    const category = s.categories.find((c) => c.kind === 'expense')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 77_700, date: addDays(today, 3), bankId, categoryId: category, counterparty: 'Conta futura' })
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 25_000, date: addDays(today, 5), bankId, asset: '', issuer: 'Banco' })
    await createVault(page, { data: s })
    await page.goto('/')

    const { data } = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
    const month = today.slice(0, 7)
    let income = 0
    let expense = 0
    let contributions = 0
    let saldo = data.banks.reduce((sum, b) => sum + b.initialBalance, 0)
    let future = 0
    for (const t of data.transactions) {
      const value = t.kind === 'income' ? t.amount : -t.amount
      if (t.date > today) future += value
      else saldo += value
      if (t.date.startsWith(month)) {
        if (t.kind === 'income') income += t.amount
        else expense += t.amount
      }
    }
    for (const i of data.investments) {
      const value = i.operation === 'contribution' ? -i.amount : i.amount
      if (i.date > today) future += value
      else saldo += value
      if (i.date.startsWith(month) && i.operation === 'contribution') contributions += i.amount
    }
    // Os dois que acrescentamos estão no futuro (com o relógio dos testes em outra data, os dados de
    // exemplo também podem ter lançamentos depois de "hoje": o previsto conta todos).
    expect(data.transactions.some((t) => t.counterparty === 'Conta futura' && t.date > today)).toBe(true)
    expect(future).not.toBe(0)

    const summary = monthCard(page)
    await expect(summary.getByRole('link', { name: /^Entrou/ }).locator('.tabular')).toHaveText(money(income))
    await expect(summary.getByRole('link', { name: /^Saiu/ }).locator('.tabular')).toHaveText(money(expense))
    await expect(summary.locator('.tabular').filter({ hasText: /R\$/ }).nth(2)).toHaveText(money(income - expense))
    if (contributions > 0) await expect(summary.getByText(money(contributions))).toBeVisible()
    const balances = balancesCard(page)
    await expect(balances.getByText(money(saldo)).first()).toBeVisible()
    await expect(balances.getByText(money(saldo + future))).toBeVisible()

    // Relatórios, "Este mês": os mesmos números do resumo.
    await summary.getByRole('link', { name: /Relatórios/ }).click()
    await expect(page).toHaveURL(/#\/reports/)
    const kpi = (label: string) => page.locator('section', { has: page.getByText(label, { exact: true }) }).locator('.tabular').first()
    await expect(kpi('Receitas')).toHaveText(money(income))
    await expect(kpi('Despesas')).toHaveText(money(expense))
    await expect(kpi('Saldo do período')).toHaveText(money(income - expense))
  })

  test('leitores de tela: cartões com nome, próximos por extenso e cotação desatualizada avisada', async ({ page }) => {
    const today = await browserToday(page)
    let s = createSeedData()
    const bankId = s.banks[0].id
    const category = s.categories.find((c) => c.kind === 'expense')!.id
    for (let i = 1; i <= 5; i++) {
      ;[s] = saveTransaction(s, { kind: 'expense', amount: 1000 * i, date: addDays(today, i), bankId, categoryId: category, counterparty: `Futuro ${i}` })
    }
    await page.route('**/api/market**', (route) =>
      route.fulfill({ json: { ...MARKET, stale: true, quotes: MARKET.quotes.map((q, i) => ({ ...q, stale: i === 0 })) } }),
    )
    await createVault(page, { data: s })
    await page.goto('/')
    for (const name of [/^Resumo de/, 'Saldo nos bancos', 'Mercado', 'Últimos lançamentos', 'Notícias de investimentos']) {
      await expect(page.getByRole('region', { name })).toBeVisible()
    }
    await expect(page.getByRole('heading', { name: 'Próximos 5 lançamentos futuros' })).toBeVisible()
    const market = page.getByRole('region', { name: 'Mercado' })
    await expect(market.getByText('Pode estar desatualizado', { exact: true })).toHaveCount(1) // só o dólar
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): textos do mercado e links dos cartões`, async ({ page }) => {
      // Sem as animações de entrada: a medida é do estado final, não de um cartão ainda aparecendo.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await createVault(page, { data: createSampleData(), settings: { theme } })
      await page.goto('/')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      const market = page.getByRole('region', { name: 'Mercado' })
      await expect(market.getByText('12 meses')).toBeVisible()
      for (const locator of [market.getByText('12 meses'), market.getByText(/^Fontes:/), market.getByText('a.a.').first()]) {
        // Repete até a animação de entrada acabar: com "menos movimento" ela dura 1 ms, mas com a
        // máquina carregada o primeiro quadro atrasa e o cartão ainda está com opacidade zero.
        // Um contraste baixo de verdade continua falhando, depois do tempo de espera.
        await expect.poll(() => contrastOf(page, locator)).toBeGreaterThanOrEqual(4.5)
      }
      for (const link of [entriesCard(page).getByRole('link', { name: 'Ver tudo' }), monthCard(page).getByRole('link', { name: /Relatórios/ })]) {
        const box = await link.boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
      }
    })
  }

  test('Atualizar o mercado manda o pedido do app (com o cabeçalho que outro site não consegue mandar)', async ({ page }) => {
    await createVault(page)
    const refreshes: (string | null)[] = []
    await page.route('**/api/market**', (route) => {
      if (route.request().url().includes('refresh=true')) refreshes.push(route.request().headers()['x-app-request'] ?? null)
      return route.fulfill({ json: MARKET })
    })
    await page.goto('/')
    await page.getByRole('region', { name: 'Mercado' }).getByRole('button', { name: 'Atualizar' }).click()
    // O servidor só busca de novo com esse cabeçalho (teste do servidor: test_home.py).
    await expect.poll(() => refreshes).toEqual(['1'])
  })
})

// Sobra de 4 dígitos, de 6 e de 6 negativa; saldos de 5 e 7 dígitos. O inglês ("R$864,197.53",
// sem espaço) é mais largo por caractere que o português, e o espanhol ("899.999,99 BRL") mais comprido.
const WIDTHS = [[1024, 640], [1093, 614], [1280, 720], [1366, 768], [1380, 800], [1440, 900], [1920, 1080], [390, 844]] as const
const SCENARIOS = [
  { income: 820_000, expense: 232_399, balance: 1_305_628 },
  { income: 82_000_000, expense: 23_239_900, balance: 130_562_800 },
  { income: 10_000, expense: 90_009_999, balance: 130_562_800 },
]
for (const language of ['pt', 'en', 'es'] as const) {
  test(`números inteiros em qualquer largura (1366×768 com 125% dá 1093 px), ${language}: o resumo e o saldo não cortam, e os nomes dos bancos aparecem inteiros`, async ({ page }) => {
    test.setTimeout(120_000)
    // Sem a contagem animada: a medida é do valor final.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockApi(page)
    const today = await browserToday(page)
    // "Caixa Econômica Federal": nome comprido de verdade (o catálogo traz "Caixa").
    const named = ['Nubank', 'XP Investimentos', 'Banco do Brasil', 'Caixa Econômica Federal']
    for (const scenario of SCENARIOS) {
      let s = createSeedData()
      s = { ...s, banks: s.banks.map((b) => (b.name === 'Caixa' ? { ...b, name: 'Caixa Econômica Federal' } : b)) }
      s = { ...s, banks: s.banks.map((b) => (named.includes(b.name) ? { ...b, initialBalance: scenario.balance, isPrimary: b.name === 'Nubank' } : b)) }
      const bankId = s.banks.find((b) => b.name === 'Nubank')!.id
      const categoryOf = (kind: 'income' | 'expense') => s.categories.find((c) => c.kind === kind)!.id
      ;[s] = saveTransaction(s, { kind: 'income', amount: scenario.income, date: today, bankId, categoryId: categoryOf('income'), counterparty: 'Salário' })
      ;[s] = saveTransaction(s, { kind: 'expense', amount: scenario.expense, date: today, bankId, categoryId: categoryOf('expense'), counterparty: 'Mercado' })
      await createVault(page, { data: s, settings: { language } })
      for (const [width, height] of WIDTHS) {
        await page.setViewportSize({ width, height })
        await page.goto('/')
        await expect(page.locator('[aria-labelledby="home-balances"] li')).toHaveCount(4)
        const layout = await page.evaluate((names) => {
          const fits = (el: Element) => (el as HTMLElement).scrollWidth <= (el as HTMLElement).clientWidth + 1
          const month = document.querySelector('[aria-labelledby="home-month"]')!
          const stats = [...month.querySelectorAll('.tabular')].slice(0, 3).map((el) => ({ text: el.textContent, fits: fits(el), size: parseFloat(getComputedStyle(el).fontSize) }))
          const card = document.querySelector('[aria-labelledby="home-balances"]')!
          const total = card.querySelector('.tabular')!
          const cut = [...card.querySelectorAll('li span')]
            .filter((el) => names.includes(el.textContent ?? ''))
            .filter((el) => !fits(el) || el.scrollHeight > el.clientHeight + 1)
            .map((el) => el.textContent)
          const links = [month, card].map((c) => c.querySelector(':scope > div:first-of-type > a')!.getBoundingClientRect().height)
          return {
            stats,
            total: { text: total.textContent, fits: fits(total), inside: total.getBoundingClientRect().right <= card.getBoundingClientRect().right },
            cut,
            tallestLink: Math.max(...links),
          }
        }, named)
        const where = `${width} px, ${language}`
        for (const stat of layout.stats) {
          expect(stat.fits, `${where}: ${stat.text} cortado`).toBe(true)
          expect(stat.size, `${where}: ${stat.text} pequeno demais`).toBeGreaterThanOrEqual(16)
        }
        expect(layout.total.fits && layout.total.inside, `${where}: saldo ${layout.total.text}`).toBe(true)
        expect(layout.cut, `${where}: nomes de banco cortados`).toEqual([])
        // "Ver tudo" e "Relatórios" numa linha só (antes, "Ver / tudo" em 1093 px).
        expect(layout.tallestLink, where).toBeLessThan(32)
      }
    }
  })
}

test('contagem dos valores: ao mostrar de novo, nenhum quadro fica negativo nem recua (o primeiro quadro chega com um horário anterior ao do efeito)', async ({ page }) => {
  // O navegador passa a cada quadro o horário do começo do quadro, que pode ser anterior ao momento
  // em que a contagem começou; aqui ele vem sempre 50 ms antes, para o caso acontecer toda vez.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => raf((time) => callback(time - 50))
  })
  await mockApi(page)
  const today = await browserToday(page)
  let s = createSeedData()
  const bankId = s.banks[0].id
  const categoryOf = (kind: 'income' | 'expense') => s.categories.find((c) => c.kind === kind)!.id
  ;[s] = saveTransaction(s, { kind: 'income', amount: 820_000, date: today, bankId, categoryId: categoryOf('income'), counterparty: 'Salário' })
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 232_399, date: today, bankId, categoryId: categoryOf('expense'), counterparty: 'Mercado' })
  await createVault(page, { data: s })
  await page.goto('/')
  await expect(monthCard(page).getByRole('link', { name: /^Entrou/ })).toContainText('8.200,00')
  await page.keyboard.press('h')
  await expect(monthCard(page).getByText(/^Você guardou ••••• do que entrou$/)).toBeVisible()
  // Cada texto que os quatro valores mostram, quadro a quadro, a partir de agora.
  await page.evaluate(() => {
    const frames: string[][] = []
    ;(window as unknown as { frames_: string[][] }).frames_ = frames
    const read = () => {
      const month = [...document.querySelectorAll('[aria-labelledby="home-month"] .tabular')].slice(0, 3)
      const total = document.querySelector('[aria-labelledby="home-balances"] .tabular')
      frames.push([...month, total].map((el) => el?.textContent ?? ''))
    }
    new MutationObserver(read).observe(document.querySelector('#main')!, { subtree: true, childList: true, characterData: true })
  })
  await page.keyboard.press('h')
  await expect(monthCard(page).getByRole('link', { name: /^Entrou/ })).toContainText('8.200,00')
  await expect(balancesCard(page).locator('.tabular').first()).not.toHaveText(/•/)
  await page.waitForTimeout(1_200)
  const frames = await page.evaluate(() => (window as unknown as { frames_: string[][] }).frames_)
  const shown = frames.filter((f) => f.every((text) => /\d/.test(text)))
  expect(shown.length).toBeGreaterThan(5)
  expect(shown.flat().filter((text) => text.includes('−'))).toEqual([])
  const cents = (text: string) => Number(text.replace(/\D/g, ''))
  for (let i = 0; i < 4; i++) {
    const values = shown.map((f) => cents(f[i]))
    expect(values.every((v, k) => k === 0 || v >= values[k - 1]), `valor ${i}: ${values.join(' ')}`).toBe(true)
  }
})
