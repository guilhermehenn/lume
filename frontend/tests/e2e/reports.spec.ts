// Relatórios: números do período com as datas à vista, médias só quando fazem sentido, detalhe
// de uma categoria, busca sem acento, filtros mantidos entre abas, relatório salvo (período
// relativo, salvar alterações, salvar como novo, nome repetido, "Desfazer" da exclusão), duas
// janelas, valores ocultos nos gráficos, investimentos para o IR, leitores de tela, celular,
// impressão, a veracidade dos números, valores altos em qualquer largura (cartões de número, nomes
// de categoria, tabelas que viram lista) e a virada do dia com a tela aberta.

import type { Locator, Page } from '@playwright/test'
import { createSeedData, saveInvestment, saveReport, saveTransaction, type InvestmentInput } from '../../src/data/model'
import type { DataState, Kind } from '../../src/data/types'
import { createI18n } from '../../src/i18n'
import { createVault, escapeRegExp, expect, mockApi, test } from './fixtures'

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

function monthBounds(today: string, delta = 0) {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7)) - 1 + delta
  const first = new Date(Date.UTC(y, m, 1))
  const last = new Date(Date.UTC(y, m + 1, 0))
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) }
}

async function data(page: Page, extra?: (s: DataState, today: string) => DataState): Promise<{ s: DataState; today: string }> {
  const today = await browserToday(page)
  let s = createSeedData()
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string) => {
    ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank('Nubank'), categoryId: cat(key), counterparty: who })
  }
  const thisMonth = monthBounds(today)
  const lastMonth = monthBounds(today, -1)
  add('income', 500000, thisMonth.from, 'Salário', 'salary')
  add('expense', 120000, thisMonth.from, 'Zaffari', 'groceries')
  add('expense', 45000, thisMonth.from, 'Café Colombo', 'restaurants')
  add('expense', 30000, lastMonth.from, 'Zaffari', 'groceries')
  if (extra) s = extra(s, today)
  return { s, today }
}

// Os cartões de número vêm antes da legenda do gráfico, que repete "Receitas" e "Despesas".
const kpi = (page: Page, label: string) => page.getByText(label, { exact: true }).first().locator('..')

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('visão geral: datas do período à vista; médias só com 2 meses ou mais', async ({ page }) => {
  const { s, today } = await data(page)
  await createVault(page, { data: s })
  await page.goto('/#/reports')
  const month = monthBounds(today)
  await expect(page.getByText(`${br(month.from)} a ${br(month.to)}`, { exact: true })).toBeVisible()
  await expect(kpi(page, 'Receitas')).toContainText('R$ 5.000,00')
  await expect(kpi(page, 'Despesas')).toContainText('R$ 1.650,00')
  // Um mês só: o gráfico mostra os 6 meses até ele, e não há "média" que repita o total.
  await expect(page.getByRole('heading', { name: 'Últimos 6 meses' })).toBeVisible()
  await expect(page.getByText('Média mensal de despesas')).toHaveCount(0)

  await page.getByRole('button', { name: 'Período' }).click()
  await page.getByRole('option', { name: 'Últimos 3 meses' }).click()
  await expect(page.getByRole('heading', { name: 'Mês a mês' })).toBeVisible()
  // (1.650 + 300) ÷ 3 meses
  await expect(page.getByText('Média mensal de despesas').locator('..')).toContainText('R$ 650,00')
})

test('por categoria: Enter numa categoria abre o personalizado filtrado, por quem recebeu', async ({ page }) => {
  const { s } = await data(page)
  await createVault(page, { data: s })
  await page.goto('/#/reports?tab=byCategory')
  const donut = page.getByRole('img', { name: /^Mercado / })
  await expect(donut).toBeVisible()
  // O mouse na fatia destaca a categoria (antes, a camada do centro cobria o anel e engolia o
  // mouse); sem ação no clique, a fatia não tem cursor de clique.
  await page.waitForTimeout(1000) // o anel termina de se desenhar
  const box = (await donut.boundingBox())!
  const top = { x: box.x + box.width / 2 + 2, y: box.y + (box.height * 9) / 200 }
  const centerLabel = donut.locator('xpath=..').locator('p').first()
  await expect(centerLabel).toHaveText('Total')
  await page.mouse.move(top.x, top.y)
  await expect(centerLabel).not.toHaveText('Total')
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, top)).not.toBe('pointer')
  await page.mouse.move(0, 0)
  await page.getByRole('button', { name: 'Ver o detalhe de Mercado' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/tab=custom/)
  await expect(page.getByRole('button', { name: 'Categorias' })).toContainText('Mercado')
  await expect(page.getByRole('button', { name: 'Agrupar por' })).toContainText('Pago a / Recebido de')
  await expect(page.getByRole('rowheader', { name: 'Zaffari' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Café Colombo' })).toHaveCount(0)
})

test('personalizado: busca sem acento, categorias seguem o tipo e os filtros ficam ao trocar de aba', async ({ page }) => {
  const { s } = await data(page)
  await createVault(page, { data: s })
  await page.goto('/#/reports?tab=custom')
  await page.getByPlaceholder('Contém o texto').fill('cafe')
  await expect(page.getByText('1 lançamento encontrado')).toBeVisible()
  await expect(page.getByRole('rowheader', { name: 'Restaurantes e delivery' })).toBeVisible()

  // Com os dois tipos, cada categoria diz de qual é; só Receitas, só as de receita.
  await page.getByRole('button', { name: 'Categorias' }).click()
  await expect(page.getByRole('option', { name: /Mercado.*Despesa/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Tipos' }).click()
  await page.getByRole('option', { name: 'Receitas' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Categorias' }).click()
  await expect(page.getByRole('option', { name: /^Salário/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /^Mercado/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.getByRole('radio', { name: 'Visão geral' }).click()
  await page.getByRole('radio', { name: 'Personalizado' }).click()
  await expect(page.getByPlaceholder('Contém o texto')).toHaveValue('cafe')
  await expect(page.getByRole('button', { name: 'Tipos' })).toContainText('Receitas')
  await page.getByRole('button', { name: 'Limpar filtros' }).click()
  await expect(page.getByPlaceholder('Contém o texto')).toHaveValue('')
  await expect(page.getByText('3 lançamentos encontrados')).toBeVisible()
})

test('relatório salvo: "Este mês" acompanha a data; salvar alterações, salvar como novo e nome repetido', async ({ page }) => {
  const { s, today } = await data(page, (state) => ({
    ...state,
    // Salvo num janeiro passado com "Este mês": ao abrir, mostra o mês de hoje.
    reports: [{ id: 'antigo', name: 'Do mês', filters: { from: '2025-01-01', to: '2025-01-31', preset: 'thisMonth', kinds: [], categoryIds: [], bankIds: [] }, groupBy: 'category', createdAt: state.banks[0].createdAt }],
  }))
  await createVault(page, { data: s })
  await page.goto('/#/reports?tab=custom')
  const month = monthBounds(today)
  await page.getByRole('button', { name: 'Do mês', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Do mês', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText(`${br(month.from)} a ${br(month.to)}`, { exact: true })).toBeVisible()
  await expect(page.getByText('3 lançamentos encontrados')).toBeVisible()

  // Aberto: "Salvar alterações" atualiza este; "Salvar como novo" cria outro.
  await page.getByRole('button', { name: 'Agrupar por' }).click()
  await page.getByRole('option', { name: 'Banco' }).click()
  await page.getByRole('button', { name: 'Salvar alterações' }).click()
  await expect(page.getByText('Relatório atualizado')).toBeVisible()
  await page.getByRole('button', { name: 'Salvar como novo' }).click()
  await expect(page.getByText('Já existe um relatório com esse nome.')).toBeVisible()
  await page.getByLabel('Nome do relatório').fill('Por banco')
  await page.getByRole('button', { name: 'Salvar como novo' }).click()
  await expect(page.getByText('Relatório salvo')).toBeVisible()

  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
  expect(saved.data.reports.map((r) => [r.name, r.groupBy, r.filters.preset])).toEqual([
    ['Do mês', 'bank', 'thisMonth'],
    ['Por banco', 'bank', 'thisMonth'],
  ])
})

test('investimentos: PGBL sem código da ficha e o resultado de vendas no ano', async ({ page }) => {
  const { s, today } = await data(page, (state, now) => {
    let next = state
    const xp = next.banks.find((b) => b.name === 'XP Investimentos')!.id
    const year = Number(now.slice(0, 4))
    const op = (input: Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date'>, i: number) => {
      ;[next] = saveInvestment(next, { asset: '', bankId: xp, ...input } as InvestmentInput, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString())
    }
    op({ operation: 'contribution', type: 'stock', amount: 100000, date: `${year - 1}-06-01`, asset: 'PETR4', quantity: 100, unitPrice: 1000 }, 0)
    op({ operation: 'redemption', type: 'stock', amount: 60000, date: `${year}-01-15`, asset: 'PETR4', quantity: 50, unitPrice: 1200 }, 1)
    op({ operation: 'contribution', type: 'pension', plan: 'pgbl', amount: 200000, date: `${year}-01-20`, asset: 'PGBL XP' }, 2)
    return next
  })
  await createVault(page, { data: s })
  await page.goto('/#/reports?tab=investments')
  const year = today.slice(0, 4)
  // Até junho abre o ano anterior (época do IR); escolhe o ano atual para conferir.
  await page.getByRole('button', { name: 'Ano' }).click()
  await page.getByRole('option', { name: year }).click()
  const table = page.getByRole('table', { name: `Posição em 31/12/${year}` })
  const pgbl = table.getByRole('row').filter({ hasText: 'PGBL XP' })
  await expect(pgbl.getByLabel('PGBL não entra em Bens e Direitos')).toHaveText('—')
  // O que não vai em Bens e Direitos fica no fim da lista.
  await expect(table.locator('tbody tr').last()).toContainText('PGBL XP')
  await expect(table.getByRole('row').filter({ hasText: 'PETR4' })).toContainText('+R$ 100,00')
  await expect(table.getByRole('columnheader', { name: 'Resultado no ano' })).toBeVisible()
})

test('celular: aba numa lista de escolha e números inteiros nos cartões', async ({ page }) => {
  const { s } = await data(page)
  await createVault(page, { data: s })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/reports')
  await expect(page.getByRole('radio', { name: 'Visão geral' })).toBeHidden()
  const income = kpi(page, 'Receitas').getByText('R$ 5.000,00')
  await expect(income).toBeVisible()
  expect(await income.evaluate((el) => (el.parentElement?.scrollWidth ?? 0) <= (el.parentElement?.clientWidth ?? 0))).toBe(true)
  await page.locator('#reports-tab').click()
  await page.getByRole('option', { name: 'Evolução' }).click()
  await expect(page).toHaveURL(/tab=evolution/)
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
})

test('impressão: o topo diz a aba e o período', async ({ page }) => {
  const { s, today } = await data(page)
  await createVault(page, { data: s })
  await page.goto('/#/reports')
  await page.emulateMedia({ media: 'print' })
  const month = monthBounds(today)
  await expect(page.getByRole('heading', { name: `Lume · Visão geral · ${br(month.from)} a ${br(month.to)}` })).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
})

test.describe('Relatórios: desfazer, duas janelas e números', () => {


  async function api(page: Page): Promise<{ data: DataState; revision: number }> {
    return (await (await page.request.get('/api/vault/data')).json()) as { data: DataState; revision: number }
  }

  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })
  const brl = (cents: number) => `R$ ${(Math.abs(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const brlRe = (cents: number) => new RegExp(`${cents < 0 ? '[-−]' : ''}R\\$\\s${escapeRegExp(brl(cents).slice(3))}`)

  /** Cofre com lançamentos do mês e do mês passado e três relatórios salvos. */
  function vault(today: string, reports: string[] = []) {
    let s = createSeedData()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    const month = today.slice(0, 8)
    const add = (kind: Kind, amount: number, day: string, who: string, key: string) => {
      ;[s] = saveTransaction(s, { kind, amount, date: `${month}${day}`, bankId: bank, categoryId: cat(key), counterparty: who })
    }
    add('income', 500000, '01', 'Salário', 'salary')
    add('expense', 120000, '01', 'Zaffari', 'groceries')
    add('expense', 45000, '01', 'Café Colombo', 'restaurants')
    for (const name of reports) {
      ;[s] = saveReport(s, { name, filters: { kinds: ['expense'], categoryIds: name === 'Mercado' ? [cat('groceries')] : [], bankIds: [], preset: 'thisMonth' }, groupBy: 'category' })
    }
    return s
  }

  // ---------------------------------------------------------------- "Desfazer"

  test('duas exclusões de relatório salvo: cada "Desfazer" traz o seu, e o aberto volta aberto', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today, ['Carro', 'Mercado', 'Lazer']) })
    await page.goto('/#/reports?tab=custom')
    await page.getByRole('button', { name: 'Mercado', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Mercado', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Excluir o relatório Carro' }).click()
    await page.getByRole('button', { name: 'Excluir o relatório Mercado' }).click()
    await expect(toast(page, 'Relatório excluído: Carro')).toBeVisible()
    // O primeiro "Desfazer" volta o Carro, e não a última ação (a exclusão de Mercado).
    await toast(page, 'Relatório excluído: Carro').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Carro voltou para a lista.')).toBeVisible()
    await expect.poll(async () => (await api(page)).data.reports.map((r) => r.name).sort()).toEqual(['Carro', 'Lazer'])
    await toast(page, 'Relatório excluído: Mercado').getByRole('button', { name: 'Desfazer' }).click()
    await expect.poll(async () => (await api(page)).data.reports.map((r) => r.name).sort()).toEqual(['Carro', 'Lazer', 'Mercado'])
    await expect(page.getByRole('button', { name: 'Mercado', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: 'Salvar alterações' })).toBeVisible()
  })

  test('"Desfazer" depois de salvar outro relatório: o outro fica e o excluído volta', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today, ['Carro', 'Lazer']) })
    await page.goto('/#/reports?tab=custom')
    await page.getByRole('button', { name: 'Excluir o relatório Carro' }).click()
    await page.locator('#report-name').fill('Viagem')
    await page.locator('#report-name').press('Enter')
    await expect(page.getByRole('button', { name: 'Viagem', exact: true })).toBeVisible()
    // Volta o Carro, e não o "Viagem".
    await toast(page, 'Relatório excluído: Carro').getByRole('button', { name: 'Desfazer' }).click()
    await expect.poll(async () => (await api(page)).data.reports.map((r) => r.name).sort()).toEqual(['Carro', 'Lazer', 'Viagem'])
  })

  // ---------------------------------------------------------------- duas janelas

  test('outra janela exclui a categoria que o relatório daqui filtra: o relatório é salvo sem ela', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.addInitScript(() => {
      delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await page.goto('/#/reports?tab=custom')
    await expect(page.getByText(/lançamentos encontrados/).first()).toBeVisible()
    // A outra janela exclui Pets (sem lançamentos).
    const { data, revision } = await api(page)
    const pets = data.categories.find((c) => c.nameKey === 'pets')!
    const groceries = data.categories.find((c) => c.nameKey === 'groceries')!
    const sent = await page.request.post('/api/vault/changes', { headers: { 'X-App-Request': '1' }, data: { base_revision: revision, deletes: { categories: [pets.id] } } })
    expect(sent.status()).toBe(200)
    // Aqui: despesas de Pets e Mercado, salvo com nome.
    await page.getByRole('button', { name: /^Tipos/ }).click()
    await page.getByRole('option', { name: 'Despesas' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^Categorias/ }).click()
    await page.getByRole('option', { name: 'Pets' }).click()
    await page.getByRole('option', { name: 'Mercado' }).click()
    await page.keyboard.press('Escape')
    await page.locator('#report-name').fill('Bichos e mercado')
    await page.locator('#report-name').press('Enter')
    await expect(page.getByText('Outra janela mudou os dados', { exact: false })).toBeVisible()
    // O relatório fica, sem a categoria excluída no filtro.
    await expect
      .poll(async () => (await api(page)).data.reports.map((r) => ({ name: r.name, categories: r.filters.categoryIds })))
      .toEqual([{ name: 'Bichos e mercado', categories: [groceries.id] }])
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
  })

  test('esta janela exclui a categoria que um relatório salvo na outra filtra: nada fica apontando para ela', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.addInitScript(() => {
      delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await page.goto('/#/categories')
    await expect(page.getByRole('button', { name: 'Mais opções de Pets' })).toBeVisible()
    // A outra janela salva um relatório só de Pets.
    const { data, revision } = await api(page)
    const pets = data.categories.find((c) => c.nameKey === 'pets')!
    const report = { id: 'outra-janela', name: 'Bichos', filters: { kinds: ['expense'], categoryIds: [pets.id], bankIds: [] }, groupBy: 'category', createdAt: new Date().toISOString() }
    const sent = await page.request.post('/api/vault/changes', { headers: { 'X-App-Request': '1' }, data: { base_revision: revision, upserts: { reports: [report] } } })
    expect(sent.status()).toBe(200)
    // Aqui, Pets sai.
    await page.getByRole('button', { name: 'Mais opções de Pets' }).click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Outra janela mudou os dados', { exact: false })).toBeVisible()
    await expect
      .poll(async () => {
        const d = (await api(page)).data
        return { pets: d.categories.some((c) => c.id === pets.id), filter: d.reports.find((r) => r.id === 'outra-janela')?.filters.categoryIds }
      })
      .toEqual({ pets: false, filter: [] })
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
  })

  // ---------------------------------------------------------------- privacidade e leitores de tela

  /** Alturas das barras de cada gráfico de barras da tela. */
  const barHeights = (page: Page) => page.locator('#main [role=img] .fx-grow').evaluateAll((bars) => bars.map((b) => Math.round(b.getBoundingClientRect().height)))

  test('relatório aberto que a outra janela excluiu: "Salvar relatório" salva um novo, sem erro', async ({ page, context }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today, ['Mercado', 'Lazer']) })
    await page.goto('/#/reports?tab=custom')
    await page.getByRole('button', { name: 'Mercado', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Salvar alterações' })).toBeVisible()

    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/reports?tab=custom')
    await other.getByRole('button', { name: 'Excluir o relatório Mercado' }).click()
    await expect.poll(async () => (await api(other)).data.reports.map((r) => r.name)).toEqual(['Lazer'])

    // Aqui ele deixa de estar aberto: o botão volta a ser "Salvar relatório", com o nome no campo.
    await page.bringToFront()
    await expect(page.getByRole('button', { name: 'Mercado', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Salvar relatório' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Salvar como novo' })).toHaveCount(0)
    await expect(page.locator('#report-name')).toHaveValue('Mercado')
    await page.getByRole('button', { name: 'Salvar relatório' }).click()
    await expect(toast(page, 'Relatório salvo')).toBeVisible()
    await expect(toast(page, 'Algo deu errado')).toHaveCount(0)
    await expect.poll(async () => (await api(page)).data.reports.map((r) => r.name)).toEqual(['Lazer', 'Mercado'])
    await expect(page.getByRole('button', { name: 'Mercado', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('valores ocultos: gráficos de barras e barras por categoria sem a proporção', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today), settings: { hideValues: true } })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const tab of ['overview', 'evolution']) {
      await page.goto(`/#/reports?tab=${tab}`)
      await expect(page.locator('#main [role=img]').first()).toBeVisible()
      // Barras da mesma altura: a altura revelaria receitas contra despesas (a taxa de poupança).
      await expect.poll(async () => new Set(await barHeights(page)).size, { message: tab }).toBe(1)
      await expect(page.locator('#main [role=img]').first()).not.toHaveAccessibleName(/R\$/)
    }
    await page.goto('/#/reports')
    await expect(page.locator('#main [role=img]').first()).toBeVisible()
    // Depois de a barra crescer a partir do zero (dois quadros).
    await page.waitForTimeout(400)
    const fills = await page.locator('#main [aria-hidden] > div').evaluateAll((els) => els.filter((e) => e.parentElement?.className.includes('h-1.5')).map((e) => (e as HTMLElement).style.width))
    expect(fills.length).toBeGreaterThan(0)
    expect(new Set(fills)).toEqual(new Set(['0%']))
  })

  test('valores ocultos: a taxa de poupança leva a máscara; o "—" fica para o mês sem receitas', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today), settings: { hideValues: true } })
    await page.goto('/#/reports')
    // Antes, "—" (que quer dizer "sem receitas") também com receitas no período.
    const card = kpi(page, 'Taxa de poupança')
    await expect(card.getByLabel('Valor oculto')).toHaveText('•••••')
    await expect(card).not.toContainText('—')
    await page.goto('/#/reports?tab=evolution')
    const rates = page.locator('#main table tbody tr td:nth-of-type(4)')
    await expect(rates.first().getByLabel('Valor oculto')).toHaveText('•••••')
    await expect(rates.nth(1)).toHaveText('—')
    await expect(page.locator('#main table tfoot td:nth-of-type(4)').getByLabel('Valor oculto')).toBeVisible()
  })

  test('personalizado: "Exportar CSV" com a sessão vencida tranca a tela e nada sai, como em Exportar', async ({ page, context }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/reports?tab=custom')
    const button = page.getByRole('button', { name: 'Exportar CSV' })
    await expect(button).toBeEnabled()
    let files = 0
    page.on('download', () => files++)
    await context.clearCookies()
    await button.click()
    // Antes, a planilha com os lançamentos saía sem passar pelo Lume.
    await expect(page.getByText('Sua sessão expirou')).toBeVisible()
    await page.waitForTimeout(500)
    expect(files).toBe(0)
  })

  test('leitores de tela: o gráfico lê os números, as listas de escolha dizem o escolhido e cada categoria diz o valor', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/reports')
    const chart = page.locator('#main [role=img]').first()
    await expect(chart).toHaveAccessibleName(/Receitas R\$\s5\.000,00, Despesas R\$\s1\.650,00/)
    // O botão diz qual é o período.
    await expect(page.getByRole('button', { name: 'Período: Este mês', exact: true })).toBeVisible()
    await page.goto('/#/reports?tab=byCategory')
    await expect(page.getByRole('button', { name: /^Ver o detalhe de Mercado\s*1 lançamento\s*R\$\s1\.200,00\s*72,7%$/ })).toBeVisible()
    await page.goto('/#/reports?tab=custom')
    await expect(page.getByRole('button', { name: 'Agrupar por: Categoria', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tipos: todos', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Bancos: Todos os bancos', exact: true })).toBeVisible()
  })

  // ---------------------------------------------------------------- celular

  /** Rótulos de texto que se sobrepõem ou saem cortados por reticências. */
  async function overlappingLabels(chart: Locator): Promise<string[]> {
    return chart.evaluate((el) => {
      const boxes: { text: string; left: number; right: number }[] = []
      for (const label of el.querySelectorAll('[aria-hidden] > div')) {
        const text = label.textContent ?? ''
        if (!text || getComputedStyle(label).textOverflow === 'ellipsis') {
          if (text) boxes.push({ text: `${text} (reticências)`, left: 0, right: 1e9 })
          continue
        }
        const range = document.createRange()
        range.selectNodeContents(label)
        const r = range.getBoundingClientRect()
        boxes.push({ text, left: r.left, right: r.right })
      }
      return boxes.filter((b, i) => i > 0 && b.left < boxes[i - 1].right + 2).map((b) => b.text)
    })
  }

  test('celular: evolução, personalizado e investimentos viram listas; nada cortado nem fora da tela', async ({ page }) => {
    const today = await browserToday(page)
    let s = vault(today)
    const xp = s.banks.find((b) => b.name === 'XP Investimentos')!.id
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 600000, date: `${today.slice(0, 4)}-01-02`, bankId: xp, asset: '', issuer: 'Nu Financeira', issuerCnpj: '30.680.829/0001-43', indexer: 'cdi', rate: '100% CDI' })
    await createVault(page, { data: s })
    await page.setViewportSize({ width: 390, height: 844 })
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

    await page.goto('/#/reports?tab=evolution')
    const months = page.getByRole('list', { name: 'Últimos 12 meses' })
    await expect(months).toBeVisible()
    await expect(page.getByRole('table', { name: 'Últimos 12 meses' })).toBeHidden()
    // No celular, a tabela vira lista, com Saldo, Taxa de poupança e Investido à vista.
    await expect(months.getByRole('listitem').first()).toContainText(/Saldo.*Receitas.*Despesas.*Taxa de poupança.*Investido \(líquido\)/s)
    const cut = await months.locator('dt').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent))
    expect(cut).toEqual([])
    expect(await overlappingLabels(page.locator('#main [role=img]').first())).toEqual([])
    expect(await fits()).toBe(true)

    await page.goto('/#/reports?tab=custom')
    const results = page.getByRole('list', { name: /lançamentos encontrados/ })
    await expect(results.getByRole('listitem').filter({ hasText: 'Restaurantes e delivery' })).toContainText(/Saldo.*Qtd\..*Despesas/s)
    expect(await fits()).toBe(true)

    await page.goto('/#/reports?tab=byCategory')
    const name = page.locator('#main li button').filter({ hasText: 'Restaurantes e delivery' }).locator('.line-clamp-2')
    expect(await name.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)

    await page.goto('/#/reports?tab=investments')
    await page.getByRole('button', { name: /^Ano/ }).click()
    await page.getByRole('option', { name: today.slice(0, 4) }).click()
    const positions = page.getByRole('list', { name: /^Posição em 31\/12/ })
    const cdb = positions.getByRole('listitem').filter({ hasText: 'CDB Nu Financeira' })
    await expect(cdb).toContainText('30.680.829/0001-43')
    await expect(cdb).toContainText(/Resultado no ano.*Rendimentos/s)
    await expect(cdb).toContainText(/R\$\s6\.000,00/)
    expect(await fits()).toBe(true)
  })

  // ---------------------------------------------------------------- volume

  test('personalizado grande: 200 grupos por vez, com "Mostrar mais", e o total de todos', async ({ page }) => {
    const today = await browserToday(page)
    let s = createSeedData()
    const bank = s.banks[0].id
    const cat = s.categories.find((c) => c.nameKey === 'groceries')!.id
    for (let i = 0; i < 450; i++) [s] = saveTransaction(s, { kind: 'expense', amount: 100 + i, date: today, bankId: bank, categoryId: cat, counterparty: `Loja ${i}` })
    await createVault(page, { data: s })
    await page.goto('/#/reports?tab=custom')
    await page.getByRole('button', { name: /^Agrupar por/ }).click()
    await page.getByRole('option', { name: 'Pago a / Recebido de' }).click()
    const table = page.getByRole('table', { name: '450 lançamentos encontrados' })
    await expect(table.locator('tbody tr')).toHaveCount(200)
    const total = (450 * 100 + (449 * 450) / 2) * 1
    await expect(table.locator('tfoot')).toContainText(brl(total))
    await page.getByRole('button', { name: 'Mostrar mais (250 restantes)' }).click()
    await expect(table.locator('tbody tr')).toHaveCount(400)
    await page.getByRole('button', { name: 'Mostrar mais (50 restantes)' }).click()
    await expect(table.locator('tbody tr')).toHaveCount(450)
    await expect(page.getByRole('button', { name: /Mostrar mais/ })).toHaveCount(0)
  })

  // ---------------------------------------------------------------- veracidade

  test('veracidade: visão geral, médias, por categoria, evolução e personalizado batem com a conta feita a partir do cofre', async ({ page }) => {
    const today = await browserToday(page)
    const year = today.slice(0, 4)
    let s = vault(today)
    const bank = s.banks[0].id
    const housing = s.categories.find((c) => c.nameKey === 'housing')!.id
    // Aluguel em todos os meses do ano, inclusive os que ainda não chegaram (agendado).
    for (let m = 1; m <= 12; m++) [s] = saveTransaction(s, { kind: 'expense', amount: 230000, date: `${year}-${String(m).padStart(2, '0')}-05`, bankId: bank, categoryId: housing, counterparty: 'Imobiliária' })
    await createVault(page, { data: s })
    await page.goto('/#/reports')
    await page.getByRole('button', { name: /^Período/ }).click()
    await page.getByRole('option', { name: 'Este ano' }).click()

    const { data } = await api(page)
    const inYear = data.transactions.filter((t) => t.date.startsWith(year))
    const sum = (kind: Kind, list = inYear) => list.filter((t) => t.kind === kind).reduce((a, t) => a + t.amount, 0)
    const kpi = (label: string) => page.getByText(label, { exact: true }).first().locator('..')
    await expect(kpi('Receitas')).toContainText(brl(sum('income')))
    await expect(kpi('Despesas')).toContainText(brl(sum('expense')))
    await expect(kpi('Saldo do período')).toContainText(brl(sum('income') - sum('expense')))
    // Médias: só os meses que já começaram, com os valores deles (sem o aluguel agendado).
    const thisMonth = today.slice(0, 7)
    const elapsed = Number(today.slice(5, 7))
    const sofar = inYear.filter((t) => t.date.slice(0, 7) <= thisMonth)
    await expect(page.getByText('Média mensal de despesas').locator('..')).toContainText(brl(Math.round(sum('expense', sofar) / elapsed)))
    await expect(page.getByText('Média mensal de receitas').locator('..')).toContainText(brl(Math.round(sum('income', sofar) / elapsed)))

    await page.goto('/#/reports?tab=byCategory')
    for (const c of data.categories.filter((x) => x.kind === 'expense')) {
      const total = inYear.filter((t) => t.categoryId === c.id).reduce((a, t) => a + t.amount, 0)
      if (!total) continue
      await expect(page.locator('#main li button').filter({ hasText: c.nameKey === 'housing' ? 'Moradia' : c.nameKey === 'groceries' ? 'Mercado' : 'Restaurantes e delivery' })).toContainText(brl(total))
    }

    await page.goto('/#/reports?tab=evolution')
    const table = page.getByRole('table', { name: 'Últimos 12 meses' })
    const row = table.getByRole('row').filter({ has: page.getByRole('rowheader').filter({ hasText: new RegExp(`de ${year}$`) }) }).first()
    const rowMonth = await row.getByRole('rowheader').textContent()
    const monthIndex = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'].indexOf(rowMonth!.split(' ')[0].toLowerCase()) + 1
    const ofMonth = data.transactions.filter((t) => t.date.startsWith(`${year}-${String(monthIndex).padStart(2, '0')}`))
    await expect(row).toContainText(brl(sum('expense', ofMonth)))
    await expect(row).toContainText(brl(sum('income', ofMonth)))

    await page.goto('/#/reports?tab=custom')
    const custom = page.getByRole('table', { name: /lançamentos encontrados/ })
    await expect(custom.locator('tfoot')).toContainText(String(inYear.length))
    await expect(custom.locator('tfoot')).toContainText(brl(sum('expense')))
    await expect(custom.locator('tfoot')).toContainText(brlRe(sum('income') - sum('expense')))
  })

  // ---------------------------------------------------------------- contraste

  for (const theme of ['dark', 'light'] as const) {
    // O navegador dos testes está no tema escuro do sistema: o tema claro do Lume confere também que
    // a parte escolhida do seletor segue o tema do Lume, e não o do sistema.
    test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): meses do gráfico, percentuais, zeros, aviso e tipo escolhido`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const today = await browserToday(page)
      await createVault(page, { data: vault(today, ['Mercado']), settings: { theme } })
      await page.goto('/#/reports')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      /** Contraste do texto de `el` sobre o fundo de `bg` (ou do próprio elemento e dos de baixo). */
      const ratio = async (locator: Locator, bg?: Locator) =>
        locator.evaluate(
          (el, under) => {
            const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
            const lum = ([r, g, b]: number[]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
            const blend = (top: number[], below: number[]) => [0, 1, 2].map((i) => top[i] * (top[3] ?? 1) + below[i] * (1 - (top[3] ?? 1)))
            const layers: number[][] = []
            for (let n: Element | null = under ?? el; n; n = n.parentElement) {
              const c = rgb(getComputedStyle(n).backgroundColor)
              if (c.length >= 3 && (c[3] ?? 1) > 0) layers.push(c)
            }
            let bg = document.documentElement.classList.contains('dark') ? [0, 0, 0] : [242, 242, 247]
            for (const c of layers.reverse()) bg = blend(c, bg)
            const fg = blend(rgb(getComputedStyle(el).color), bg)
            const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x)
            return (hi + 0.05) / (lo + 0.05)
          },
          bg ? await bg.elementHandle() : null,
        )
      const chartLabel = page.locator('#main [role=img] [aria-hidden] > div').filter({ hasText: /\S/ }).last()
      await expect.poll(() => ratio(chartLabel)).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(page.getByText('73%', { exact: true }))).toBeGreaterThanOrEqual(4.5)

      await page.goto('/#/reports?tab=byCategory')
      const expenses = page.getByRole('radio', { name: 'Despesas' })
      const pill = expenses.locator('xpath=..').locator('span[aria-hidden]').first()
      await expect.poll(() => ratio(expenses, pill)).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(page.getByText('72,7%', { exact: true }))).toBeGreaterThanOrEqual(4.5)

      await page.goto('/#/reports?tab=custom')
      const zero = page.getByRole('table').locator('tbody td').filter({ hasText: /^R\$\s0,00$/ }).first()
      await expect.poll(() => ratio(zero.locator('span'))).toBeGreaterThanOrEqual(4.5)
      // Receita em texto de 14 px (no tema claro, o verde de antes ficava em 4,4:1).
      await expect.poll(() => ratio(page.getByRole('table').locator('tbody .text-income').first())).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(page.getByText(/^Salvo com/))).toBeGreaterThanOrEqual(4.5)
    })
  }
})

test.describe('Relatórios: valores altos, larguras, impressão e a virada do dia', () => {
  const LANGS = [
    ['pt', 'BRL'],
    ['en', 'USD'],
    ['es', 'EUR'],
  ] as const
  const KEYS = ['housing', 'groceries', 'restaurants', 'transport', 'gifts', 'personal_care', 'taxes', 'travel'] as const

  /**
   * Receita de R$ 58 mil por mês (salário e um extra), oito categorias de despesa, uma aplicação
   * por mês e uma ação comprada no ano passado com dividendo neste ano: valores altos, mas de gente
   * de verdade. `months`: quantos meses até o de hoje.
   */
  function bigVault(today: string, months = 1): DataState {
    let s = createSeedData()
    const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    const y = Number(today.slice(0, 4))
    const m = Number(today.slice(5, 7)) - 1
    for (let back = months - 1; back >= 0; back--) {
      const date = new Date(Date.UTC(y, m - back, 1)).toISOString().slice(0, 10)
      ;[s] = saveTransaction(s, { kind: 'income', amount: 5_100_000, date, bankId: bank('Nubank'), categoryId: cat('salary'), counterparty: 'Empresa Exemplo Ltda' })
      ;[s] = saveTransaction(s, { kind: 'income', amount: 740_736, date, bankId: bank('Nubank'), categoryId: cat('freelance'), counterparty: 'Cliente' })
      KEYS.forEach((key, i) => {
        ;[s] = saveTransaction(s, { kind: 'expense', amount: 1_500_000 - i * 123_457, date, bankId: bank('Nubank'), categoryId: cat(key), counterparty: `Loja ${i}` })
      })
      ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 900_000, date, bankId: bank('XP Investimentos'), asset: '', issuer: 'Banco Inter', issuerCnpj: '00.416.968/0001-01', indexer: 'cdi', rate: '120% CDI' } as InvestmentInput)
    }
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'stock', amount: 27_407_340, date: `${y - 1}-03-10`, bankId: bank('XP Investimentos'), asset: 'BBAS3', quantity: 6000, unitPrice: 4568 } as InvestmentInput)
    ;[s] = saveInvestment(s, { operation: 'earning', type: 'stock', amount: 740_736, date: `${y}-01-01`, bankId: bank('XP Investimentos'), asset: 'BBAS3', earningKind: 'dividend' } as InvestmentInput)
    return s
  }

  /** Textos de `texts` cortados com "…" (ou fora da caixa) ou com uma palavra partida entre duas linhas. */
  async function brokenTexts(page: Page, texts: string[]): Promise<string[]> {
    return page.evaluate((list) => {
      const out: string[] = []
      const walker = document.createTreeWalker(document.querySelector('#main')!, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const raw = node.textContent ?? ''
        const text = raw.trim()
        if (!list.includes(text)) continue
        const el = node.parentElement!
        if (el.closest('.sr-only, [aria-hidden="true"]') || el.getClientRects().length === 0) continue
        const range = document.createRange()
        let at = raw.indexOf(text)
        for (const word of text.split(' ')) {
          range.setStart(node, at)
          range.setEnd(node, at + word.length)
          if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(`${text}: "${word}" partida`)
          at += word.length + 1
        }
        for (let e: Element | null = el, k = 0; e && k < 3; e = e.parentElement, k++) {
          if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) {
            out.push(`${text}: cortado`)
            break
          }
        }
      }
      return out
    }, texts)
  }

  test('cartões de número: o valor inteiro, sem "…", do celular ao computador e nos três idiomas', async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    const s = bigVault(today)
    for (const [language, currency] of LANGS) {
      await createVault(page, { data: s, settings: { language, currency } })
      const i18n = createI18n(language, currency)
      // Receitas, despesas, saldo e investido (o percentual também entra na conta da letra).
      const values = [5_840_736, 1_500_000 * 8 - 123_457 * 28, 5_840_736 - (1_500_000 * 8 - 123_457 * 28), 900_000].map((c) => i18n.money(c))
      for (const width of [320, 1024, 1093, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/#/reports')
        await page.reload()
        for (const value of values) {
          const shown = page.locator('#main').getByText(value, { exact: true }).filter({ visible: true }).first()
          await expect(shown, `${language} ${width}`).toBeVisible()
          // Inteiro e legível: só diminuir a letra deixava o valor menor que o rótulo (13 px).
          expect(await shown.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), `${language} ${width} ${value}`).toBeGreaterThanOrEqual(width < 640 ? 14 : 16)
        }
        // A 1024 px, com cinco cartões lado a lado, "R$ 58.407,36" terminava em "…".
        expect(await brokenTexts(page, values), `${language} ${width}`).toEqual([])
      }
    }
  })

  test('cartões de número com dezenas de milhões: letra de 16 px ou mais de 1280 a 1440 px', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    let s = createSeedData()
    const bank = s.banks[0].id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    ;[s] = saveTransaction(s, { kind: 'income', amount: 2_500_000_000, date: today, bankId: bank, categoryId: cat('salary'), counterparty: 'Venda da empresa' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 2_623_456_789, date: today, bankId: bank, categoryId: cat('housing'), counterparty: 'Construtora' })
    for (const [language, currency] of [LANGS[0], LANGS[2]]) {
      await createVault(page, { data: s, settings: { language, currency } })
      const i18n = createI18n(language, currency)
      const values = [2_500_000_000, 2_623_456_789, -123_456_789].map((c) => i18n.money(c))
      for (const width of [1280, 1300, 1340, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/#/reports')
        await page.reload()
        for (const value of values) {
          const shown = page.locator('#main').getByText(value, { exact: true }).filter({ visible: true }).first()
          await expect(shown, `${language} ${width}`).toBeVisible()
          // Com cinco cartões lado a lado, a letra ia a 14,6 px: com valores assim, ficam quatro por linha.
          expect(await shown.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), `${language} ${width} ${value}`).toBeGreaterThanOrEqual(16)
        }
        expect(await brokenTexts(page, values), `${language} ${width}`).toEqual([])
      }
    }
  })

  test('nomes de categoria inteiros, sem palavra partida: "Por categoria" e "Onde o dinheiro foi"', async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    const s = bigVault(today)
    for (const [language, currency] of LANGS) {
      await createVault(page, { data: s, settings: { language, currency } })
      const i18n = createI18n(language, currency)
      const names = s.categories.filter((c) => (KEYS as readonly string[]).includes(c.nameKey ?? '')).map((c) => i18n.categoryName(c))
      for (const width of [320, 390, 1093, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        for (const tab of ['overview', 'byCategory']) {
          await page.goto(`/#/reports?tab=${tab}`)
          await page.reload()
          await expect(page.locator('#main li').filter({ hasText: names[0] }).filter({ visible: true }).first()).toBeVisible()
          // A 320 px, "Transporte" virava "Transpor/te" (por categoria) e "Restaurantes e delivery",
          // "Restaurantes e deliv…" (onde o dinheiro foi).
          expect(await brokenTexts(page, names), `${language} ${width} ${tab}`).toEqual([])
        }
      }
    }
  })

  test('por categoria: o total no centro do gráfico cabe no furo, com milhões, nos três idiomas', async ({ page }) => {
    const today = await browserToday(page)
    let s = createSeedData()
    const cat = s.categories.find((c) => c.nameKey === 'housing')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 123_456_789, date: today, bankId: s.banks[0].id, categoryId: cat, counterparty: 'Construtora' })
    for (const [language, currency] of LANGS) {
      await createVault(page, { data: s, settings: { language, currency } })
      await page.goto('/#/reports?tab=byCategory')
      await page.reload()
      const total = page.locator('#main').getByText(createI18n(language, currency).money(123_456_789), { exact: true }).filter({ visible: true }).first()
      await expect(total).toBeVisible()
      // A caixa do centro tem 130 px; antes, "R$ 1.234.567,89" media 152 px e passava por cima do anel.
      expect(await total.evaluate((el) => el.getBoundingClientRect().width <= el.closest('.w-\\[130px\\]')!.getBoundingClientRect().width + 0.5), language).toBe(true)
    }
  })

  test('por categoria: com uma categoria destacada, o nome em duas linhas fica dentro do furo do gráfico', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: bigVault(today) })
    await page.goto('/#/reports?tab=byCategory')
    await page.getByRole('button', { name: /^Ver o detalhe de Presentes e doações/ }).focus()
    const label = page.locator('#main').getByText('Presentes e doações', { exact: true }).filter({ visible: true }).first()
    await expect(label).toBeVisible()
    // O furo: o anel tem 18 de 100 de espessura (21 na fatia destacada), num desenho de 220 px.
    const out = await label.evaluate((el) => {
      const svg = el.closest('.relative')!.querySelector('svg')!.getBoundingClientRect()
      const cx = svg.left + svg.width / 2
      const cy = svg.top + svg.height / 2
      const hole = ((50 - 18 - 1.5) / 100) * svg.width
      const r = el.getBoundingClientRect()
      return [
        [r.left, r.top],
        [r.right, r.top],
        [r.left, r.bottom],
        [r.right, r.bottom],
      ].map(([x, y]) => Math.round(Math.hypot(x - cx, y - cy) - hole))
    })
    // Antes, os cantos de um nome de 130 px passavam uns 4 px por cima do anel.
    for (const beyond of out) expect(beyond).toBeLessThanOrEqual(0)
  })

  test('tabelas em inglês: um valor negativo não parte depois do "−"', async ({ page }) => {
    test.setTimeout(120_000)
    const today = await browserToday(page)
    let s = bigVault(today, 12)
    const bank = s.banks[0].id
    const cat = s.categories.find((c) => c.nameKey === 'travel')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 9_999_999, date: today, bankId: bank, categoryId: cat, counterparty: 'Agência' })
    await createVault(page, { data: s, settings: { language: 'en', currency: 'USD' } })
    const i18n = createI18n('en', 'USD')
    for (const width of [726, 768, 782, 1048, 1104, 1180]) {
      await page.setViewportSize({ width, height: 900 })
      for (const tab of ['evolution', 'custom']) {
        await page.goto(`/#/reports?tab=${tab}`)
        await page.reload()
        await expect(page.locator('#main h1')).toBeVisible()
        // Os valores negativos à vista, como aparecem.
        const negatives = await page.locator('#main').evaluate((main) => [...main.querySelectorAll('td span, dd span, p span')].map((e) => e.textContent ?? '').filter((t) => t.startsWith('−')))
        // "−$21,364.20" ficava com o "−" sozinho numa linha: na impressão em preto e branco, parecia positivo.
        expect(await brokenTexts(page, [...new Set(negatives)]), `${width} ${tab}`).toEqual([])
      }
    }
    expect(i18n.money(-100)).toBe('−$1.00')
  })

  test('tabela que não cabe vira lista: evolução, investimentos e personalizado, na tela e na impressão', async ({ page }) => {
    test.setTimeout(150_000)
    const today = await browserToday(page)
    await createVault(page, { data: bigVault(today, 12) })
    const year = today.slice(0, 4)
    /** Tabela visível mais larga que o cartão (o que passa fica fora dele, ou da folha). */
    const overflow = () =>
      page.evaluate(() => {
        const table = [...document.querySelectorAll('#main table')].find((t) => t.getClientRects().length > 0)
        if (!table) return 0
        return Math.max(0, Math.round(table.getBoundingClientRect().width - table.closest('section')!.getBoundingClientRect().width))
      })
    for (const [width, media] of [[1024, 'screen'], [1093, 'screen'], [1280, 'screen'], [1440, 'screen'], [688, 'print']] as const) {
      await page.setViewportSize({ width, height: 900 })
      for (const tab of ['evolution', 'investments', 'custom']) {
        await page.goto(`/#/reports?tab=${tab}`)
        await page.reload()
        await expect(page.locator('#main h1')).toBeVisible()
        if (tab === 'investments') {
          await page.getByRole('button', { name: /^Ano/ }).click()
          await page.getByRole('option', { name: year }).click()
          await expect(page.locator('#main').getByText('BBAS3').filter({ visible: true }).first()).toBeVisible()
        }
        if (tab === 'custom') {
          await page.getByRole('button', { name: /^Período/ }).click()
          await page.getByRole('option', { name: 'Últimos 12 meses' }).click()
        }
        await page.emulateMedia({ media })
        // Antes, a 1024 px, "Investido (líquido)" ficava fora do cartão; a 1280 px, "Rendimentos".
        expect(await overflow(), `${width} ${media} ${tab}`).toBe(0)
        await page.emulateMedia({ media: 'screen' })
      }
    }
    // Com espaço, continua a tabela.
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const [tab, name] of [['evolution', 'Últimos 12 meses'], ['investments', `Posição em 31/12/${year}`]]) {
      await page.goto(`/#/reports?tab=${tab}`)
      if (tab === 'investments') {
        await page.getByRole('button', { name: /^Ano/ }).click()
        await page.getByRole('option', { name: year }).click()
      }
      await expect(page.getByRole('table', { name })).toBeVisible()
    }
  })

  test('com valores comuns e nomes curtos, a tabela do Personalizado e a da Evolução aparecem no notebook de 1093 px', async ({ page }) => {
    const today = await browserToday(page)
    let s = createSeedData()
    const bank = s.banks[0].id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    ;[s] = saveTransaction(s, { kind: 'income', amount: 450_000, date: today, bankId: bank, categoryId: cat('salary'), counterparty: 'Salário' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 120_000, date: today, bankId: bank, categoryId: cat('groceries'), counterparty: 'Zaffari' })
    await createVault(page, { data: s })
    await page.setViewportSize({ width: 1093, height: 900 })
    // Com um limite fixo, escolhido para valores altos, as duas viravam lista onde cabiam.
    await page.goto('/#/reports?tab=custom')
    await expect(page.getByRole('table', { name: /lançamentos encontrados/ })).toBeVisible()
    await page.goto('/#/reports?tab=evolution')
    await expect(page.getByRole('table', { name: 'Últimos 12 meses' })).toBeVisible()
  })

  test('personalizado: filtros dentro do cartão no celular e com o nome inteiro no notebook', async ({ page }) => {
    for (const [language, currency] of LANGS) {
      await createVault(page, { data: createSeedData(), settings: { language, currency } })
      await page.setViewportSize({ width: 320, height: 800 })
      await page.goto('/#/reports?tab=custom')
      await page.reload()
      const filters = page.locator('#main section').filter({ has: page.locator('input[type=search]') })
      await expect(filters).toBeVisible()
      // Sem "grid-cols-1", a busca e as listas a 320 px saíam pela direita do cartão.
      const out = await filters.evaluate((card) => {
        const edge = card.getBoundingClientRect().right
        return [...card.querySelectorAll('button, label')].filter((el) => el.getBoundingClientRect().right > edge + 0.5).map((el) => el.textContent?.trim())
      })
      expect(out, language).toEqual([])
      await page.setViewportSize({ width: 1093, height: 800 })
      const t = createI18n(language, currency).t
      expect(await brokenTexts(page, [t('reports.allBanks'), t('reports.allCategories')]), language).toEqual([])
    }
  })

  test('celular: com "Escolher datas", De e Até cabem na tela', async ({ page }) => {
    test.setTimeout(120_000)
    for (const [language, currency] of [LANGS[0], LANGS[2]]) {
      await createVault(page, { data: createSeedData(), settings: { language, currency } })
      const t = createI18n(language, currency).t
      for (const width of [320, 360, 400]) {
        await page.setViewportSize({ width, height: 800 })
        for (const tab of ['overview', 'custom']) {
          await page.goto(`/#/reports?tab=${tab}`)
          await page.reload()
          await page.getByRole('button', { name: new RegExp(`^${t('common.period')}`) }).click()
          await page.getByRole('option', { name: t('reports.presets.custom') }).click()
          // Antes, o calendário do "Até" ficava fora da tela (até 360 px em português e 400 px em
          // espanhol), e a tela rolava de lado.
          const calendars = page.locator('#main').getByRole('button', { name: new RegExp(`^(${t('common.from')}|${t('common.to')}): `) })
          await expect(calendars).toHaveCount(2)
          for (const right of await calendars.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right))) expect(right, `${language} ${width} ${tab}`).toBeLessThanOrEqual(width)
          expect(await page.locator('#main').evaluate((m) => m.scrollWidth <= m.clientWidth), `${language} ${width} ${tab}`).toBe(true)
        }
      }
    }
  })

  test('celular: a caixa "Agrupar por" fica dentro do cartão com o nome mais longo', async ({ page }) => {
    for (const [language, currency] of LANGS) {
      await createVault(page, { data: createSeedData(), settings: { language, currency } })
      const t = createI18n(language, currency).t
      await page.setViewportSize({ width: 320, height: 800 })
      await page.goto('/#/reports?tab=custom')
      await page.reload()
      const group = page.getByRole('button', { name: new RegExp(`^${t('reports.groupBy')}`) })
      await group.click()
      await page.getByRole('option', { name: t('reports.groups.counterparty') }).click()
      // Em espanhol, "Pagado a / Recibido de" empurrava a caixa para fora do cartão.
      await expect(group).toHaveAccessibleName(`${t('reports.groupBy')}: ${t('reports.groups.counterparty')}`)
      expect(await group.evaluate((b) => b.parentElement!.getBoundingClientRect().right <= b.closest('section')!.getBoundingClientRect().right + 0.5), language).toBe(true)
    }
  })

  test('celular: no relatório do IR, o nome do ativo e o CNPJ inteiros', async ({ page }) => {
    test.setTimeout(120_000)
    const today = await browserToday(page)
    let s = createSeedData()
    const xp = s.banks.find((b) => b.name === 'XP Investimentos')!.id
    const cnpj = '30.680.829/0001-43'
    const assets = ['XP Investor Crédito Privado Longo Prazo FIC FIM', 'CDB Banco Original do Agronegócio S.A.', 'Fundo de Desenvolvimento Imobiliário']
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'fund', fundClass: 'fixed', amount: 600_000, date: today, bankId: xp, asset: assets[0], issuerCnpj: cnpj } as InvestmentInput)
    // Com um valor de milhões ao lado, a 320 px, "Desenvolvimento" partia em "Desenvolvime/nto".
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'fund', fundClass: 'fixed', amount: 250_000_000, date: today, bankId: xp, asset: assets[2], issuerCnpj: cnpj } as InvestmentInput)
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 600_000, date: today, bankId: xp, asset: '', issuer: 'Banco Original do Agronegócio S.A.', issuerCnpj: cnpj, indexer: 'cdi', rate: '100% CDI' } as InvestmentInput)
    for (const [language, currency] of [LANGS[0], LANGS[2]]) {
      await createVault(page, { data: s, settings: { language, currency } })
      const t = createI18n(language, currency).t
      for (const width of [320, 360, 400, 412]) {
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/#/reports?tab=investments')
        await page.reload()
        await page.getByRole('button', { name: new RegExp(`^${t('reports.year')}`) }).click()
        await page.getByRole('option', { name: today.slice(0, 4) }).click()
        await expect(page.locator('#main li').filter({ hasText: assets[0] })).toBeVisible()
        // O nome do ativo terminava em "…" (sem outro lugar com ele inteiro) e o CNPJ partia em
        // "30.680.829/0001-" e "43".
        expect(await brokenTexts(page, [...assets, cnpj]), `${language} ${width}`).toEqual([])
      }
    }
  })

  for (const preset of ['thisMonth', 'custom'] as const) {
    test(`virada do dia com a tela aberta: ${preset === 'thisMonth' ? '"Este mês" passa para o mês novo' : 'datas escolhidas ficam como estão'}`, async ({ page }) => {
      let s = createSeedData()
      const bank = s.banks[0].id
      const cat = s.categories.find((c) => c.nameKey === 'groceries')!.id
      ;[s] = saveTransaction(s, { kind: 'expense', amount: 12345, date: '2026-12-31', bankId: bank, categoryId: cat, counterparty: 'Zaffari' })
      ;[s] = saveTransaction(s, { kind: 'expense', amount: 999, date: '2027-01-01', bankId: bank, categoryId: cat, counterparty: 'Padaria' })
      await page.clock.install({ time: new Date('2026-12-31T23:59:00-03:00') })
      await createVault(page, { data: s })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/#/reports')
      await expect(page.getByText('01/12/2026 a 31/12/2026', { exact: true })).toBeVisible()
      if (preset === 'custom') {
        await page.getByRole('button', { name: /^Período/ }).click()
        await page.getByRole('option', { name: 'Escolher datas' }).click()
      }
      // Relógio parado às 23:59:50; só anda quando o teste manda.
      await page.clock.pauseAt(new Date('2026-12-31T23:59:50-03:00'))
      await expect(kpi(page, 'Despesas')).toContainText('R$ 123,45')
      await page.clock.runFor(15_000)
      if (preset === 'thisMonth') {
        // Antes, "Este mês" continuava em dezembro depois da meia-noite.
        await expect(page.getByText('01/01/2027 a 31/01/2027', { exact: true })).toBeVisible({ timeout: 2000 })
        await expect(kpi(page, 'Despesas')).toContainText('R$ 9,99')
      } else {
        await page.waitForTimeout(500)
        await expect(page.getByRole('button', { name: 'Período: Escolher datas' })).toBeVisible()
        await expect(kpi(page, 'Despesas')).toContainText('R$ 123,45')
      }
    })
  }
})
