// Lançamentos: filtros por banco e categoria, totais que não somem com o filtro de tipo, busca
// sem acento e por valor em todos os meses, "Mostrar mais", rótulos dos dias (e a virada na
// meia-noite), o endereço como fonte da verdade, o "Desfazer" de uma exclusão, a veracidade dos
// totais da lista e a parcela de compra no cartão com a data da compra. A folha "Novo" está em
// entry.spec.ts.

import type { Page } from '@playwright/test'
import { saveCard, savePurchase } from '../../src/data/cards'
import { createSeedData, saveInvestment, saveTransaction } from '../../src/data/model'
import { addDays, addMonths, monthOf } from '../../src/lib/dates'
import type { DataState, Transaction } from '../../src/data/types'
import { createVault, expect, mockApi, test } from './fixtures'

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

function builder() {
  let s = createSeedData()
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string, bankName = 'Nubank', extra: Partial<Transaction> = {}) => {
    ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank(bankName), categoryId: cat(key), counterparty: who, ...extra })
  }
  return {
    get data(): DataState {
      return s
    },
    set data(v: DataState) {
      s = v
    },
    bank,
    add,
  }
}

const pill = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')
const row = (page: Page, who: string | RegExp) => page.getByRole('button', { name: who })

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('mês com despesas, receitas e investimentos', () => {
  let today = ''

  test.beforeEach(async ({ page }) => {
    today = await browserToday(page)
    // No último dia do mês, "amanhã" cai no mês seguinte e sairia da tela: o teste fixa o relógio
    // no meio do mês para que Hoje e Amanhã fiquem sempre no mesmo mês.
    if (addDays(today, 1).slice(0, 7) !== today.slice(0, 7)) {
      await page.clock.setFixedTime(new Date(`${today.slice(0, 8)}15T12:00:00`))
      today = await browserToday(page)
    }
    const b = builder()
    b.add('income', 500000, today, 'Salário Empresa', 'salary', 'Itaú')
    b.add('expense', 4590, today, 'Café Bom Dia', 'groceries', 'Nubank', { note: 'pão de queijo' })
    b.add('expense', 12000, today, 'Posto Shell', 'transport', 'Itaú')
    b.add('expense', 30000, addDays(today, 1), 'Conta de Luz', 'housing', 'Nubank')
    ;[b.data] = saveInvestment(b.data, { operation: 'contribution', type: 'cdb', amount: 100000, date: today, bankId: b.bank('Nubank'), asset: 'CDB Liquidez', issuer: 'Banco Inter' })
    b.add('expense', 4590, `${String(Number(today.slice(0, 4)) - 1)}-03-10`, 'Café do Ano Passado', 'groceries')
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
  })

  test('filtro de tipo não zera os outros totais; banco e categoria ficam no endereço', async ({ page }) => {
    await expect(pill(page, 'Entrou')).toContainText('R$ 5.000,00')
    await expect(pill(page, 'Saiu')).toContainText('R$ 465,90')
    await expect(pill(page, 'Investido (líquido)')).toContainText('R$ 1.000,00')

    await page.getByRole('radio', { name: 'Despesas' }).click()
    await expect(pill(page, 'Entrou')).toContainText('R$ 5.000,00')
    await expect(row(page, /Salário Empresa/)).toHaveCount(0)
    await expect(row(page, /Café Bom Dia/)).toBeVisible()

    await page.locator('#filter-bank').click()
    await page.getByRole('option', { name: 'Itaú' }).click()
    await expect(page).toHaveURL(/bank=/)
    await expect(row(page, /Posto Shell/)).toBeVisible()
    await expect(row(page, /Café Bom Dia/)).toHaveCount(0)
    await expect(pill(page, 'Saiu')).toContainText('R$ 120,00')
    await expect(pill(page, 'Entrou')).toContainText('R$ 5.000,00')

    // Categoria de despesa some ao trocar para Receitas (não serve para receita).
    await page.locator('#filter-bank').click()
    await page.getByRole('option', { name: 'Todos os bancos' }).click()
    await page.locator('#filter-category').click()
    await page.getByRole('option', { name: 'Mercado', exact: true }).click()
    await expect(page).toHaveURL(/category=/)
    await expect(row(page, /Café Bom Dia/)).toBeVisible()
    await expect(row(page, /Posto Shell/)).toHaveCount(0)
    await page.getByRole('radio', { name: 'Receitas' }).click()
    await expect(page).not.toHaveURL(/category=/)
    await expect(row(page, /Salário Empresa/)).toBeVisible()

    // Recarregar mantém o que está no endereço.
    await page.reload()
    await expect(page.getByRole('radio', { name: 'Receitas' })).toBeChecked()
    await page.getByRole('button', { name: 'Limpar filtros' }).click()
    await expect(page).not.toHaveURL(/kind=|bank=|category=/)
    await expect(row(page, /Posto Shell/)).toBeVisible()
  })

  test('busca sem acento, por categoria, banco e valor, em todos os meses', async ({ page }) => {
    const search = page.getByRole('searchbox')
    await search.fill('cafe')
    await expect(row(page, /Café Bom Dia/)).toBeVisible()
    await expect(row(page, /Café do Ano Passado/)).toBeVisible()
    await expect(page.getByText('2 resultados em todos os meses')).toBeVisible()
    await expect(pill(page, 'Saiu (busca)')).toContainText('R$ 91,80')
    // Busca de outro ano mostra o ano no dia.
    const lastYear = String(Number((await browserToday(page)).slice(0, 4)) - 1)
    await expect(page.getByRole('heading', { name: new RegExp(`10 de março de ${lastYear}`) })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Próximo mês' })).toBeDisabled()

    await search.fill('45,90')
    await expect(page.getByText('2 resultados em todos os meses')).toBeVisible()
    await search.fill('PÃO DE QUEIJO')
    await expect(row(page, /Café Bom Dia/)).toBeVisible()
    await expect(page.getByText('1 resultado em todos os meses')).toBeVisible()
    await search.fill('inter')
    await expect(row(page, /CDB Liquidez/)).toBeVisible()
    await search.fill('itau')
    await expect(row(page, /Posto Shell/)).toBeVisible()
    await expect(row(page, /Salário Empresa/)).toBeVisible()

    await search.fill('nada parecido')
    await expect(page.getByText('Nada encontrado com esses filtros.')).toBeVisible()
    await page.getByRole('button', { name: 'Limpar filtros' }).last().click()
    await expect(search).toHaveValue('')
    await expect(pill(page, 'Entrou')).toBeVisible()
    await expect(row(page, /Café do Ano Passado/)).toHaveCount(0)
  })

  test('dias com Hoje e Amanhã, futuro marcado; endereço com outra busca atualiza a caixa', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Hoje' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Amanhã' })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Amanhã' }).getByText('futuro')).toBeVisible()
    await expect(page.getByRole('group', { name: 'Hoje' }).getByText('futuro')).toHaveCount(0)

    await page.getByRole('searchbox').fill('posto')
    await page.goto('/#/transactions?q=luz')
    await expect(page.getByRole('searchbox')).toHaveValue('luz')
    await expect(row(page, /Conta de Luz/)).toBeVisible()
    await expect(row(page, /Posto Shell/)).toHaveCount(0)
  })

  test('o que a tela soma é o que está gravado no cofre', async ({ page }) => {
    await row(page, /Posto Shell/).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(row(page, /Posto Shell/)).toHaveCount(0)
    await expect(page.getByText('Salvo no cofre').first()).toBeVisible()

    const response = await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })
    const { data } = (await response.json()) as { data: DataState }
    const month = today.slice(0, 7)
    const sum = (kind: string) => data.transactions.filter((t) => t.kind === kind && t.date.startsWith(month)).reduce((a, t) => a + t.amount, 0)
    expect(sum('expense')).toBe(4590 + 30000)
    expect(sum('income')).toBe(500000)
    await expect(pill(page, 'Saiu')).toContainText('R$ 345,90')
    await expect(pill(page, 'Entrou')).toContainText('R$ 5.000,00')
  })
})

test('mês com 700 lançamentos: 300 por vez, com "Mostrar mais"', async ({ page }) => {
  const today = await browserToday(page)
  const b = builder()
  const bankId = b.bank('Nubank')
  const categoryId = b.data.categories.find((c) => c.kind === 'expense')!.id
  b.data = {
    ...b.data,
    transactions: Array.from({ length: 700 }, (_, i) => ({
      id: `t${i}`,
      kind: 'expense' as const,
      amount: 100 + i,
      date: `${today.slice(0, 7)}-${String((i % 28) + 1).padStart(2, '0')}`,
      bankId,
      categoryId,
      counterparty: `Loja ${i}`,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })),
  }
  await createVault(page, { data: b.data })
  await page.goto('/#/transactions')
  const rows = page.locator('#main [role="group"] button')
  await expect(rows).toHaveCount(300)
  await expect(page.getByText('700 lançamentos')).toBeVisible()
  await page.getByRole('button', { name: 'Mostrar mais (400 restantes)' }).click()
  await expect(rows).toHaveCount(600)
  await page.getByRole('button', { name: 'Mostrar mais (100 restantes)' }).click()
  await expect(rows).toHaveCount(700)
  await expect(page.getByRole('button', { name: /Mostrar mais/ })).toHaveCount(0)
  // Trocar o filtro volta ao primeiro bloco.
  await page.getByRole('radio', { name: 'Despesas' }).click()
  await expect(rows).toHaveCount(300)
})

test('"Hoje" vira "Ontem" exatamente na meia-noite, com a lista aberta', async ({ page }) => {
  const b = builder()
  b.add('expense', 8000, '2026-12-07', 'Jantar', 'restaurants')
  await page.clock.install({ time: new Date('2026-12-07T23:59:00-03:00') })
  await createVault(page, { data: b.data })
  await page.goto('/')
  // Relógio parado: a lista abre às 23:59:50 em ponto e só anda quando o teste manda
  await page.clock.pauseAt(new Date('2026-12-07T23:59:50-03:00'))
  await page.getByRole('link', { name: 'Lançamentos' }).first().click()
  const label = page.locator('#day-2026-12-07')
  await expect(label).toHaveText('Hoje')
  await page.clock.runFor(9_000)
  await expect(label).toHaveText('Hoje')
  // 00:00:01: sem esperar o próximo "tique" de meio minuto
  await page.clock.runFor(2_000)
  await expect(label).toHaveText('Ontem', { timeout: 2000 })
})

test.describe('parcela de compra no cartão', () => {
  /**
   * 08/12/2026 de manhã. Cartão "Nubank", pago pelo banco Nubank (fecha 1, vence 8): o Pedágio de
   * 07/12 vence em 08/01/2027; o Pneu (20/11, 3x) vence em 08/12, 08/01 e 08/02. A Padaria é uma
   * despesa comum no banco Nubank.
   */
  test.beforeEach(async ({ page }) => {
    const b = builder()
    let s = b.data
    const transport = s.categories.find((c) => c.nameKey === 'transport')!.id
    let card
    ;[s, card] = saveCard(s, { name: 'Nubank', bankId: b.bank('Nubank'), closingDay: 1, dueDay: 8, color: '#8A05BE' }, '2026-12-08')
    ;[s] = savePurchase(s, { cardId: card.id, counterparty: 'Pedágio', categoryId: transport, amount: 540, installments: 1, purchaseDate: '2026-12-07' })
    ;[s] = savePurchase(s, {
      cardId: card.id,
      counterparty: 'Pneu',
      categoryId: transport,
      amount: 60000,
      installments: 3,
      purchaseDate: '2026-11-20',
      note: 'Dianteiro, com alinhamento e balanceamento',
    })
    b.data = s
    b.add('expense', 2500, '2026-12-08', 'Padaria', 'groceries')
    await page.clock.setFixedTime(new Date('2026-12-08T11:30:00-03:00'))
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
  })

  test('a linha diz que é compra no cartão e a data da compra (lista, busca, Início, valores ocultos)', async ({ page }) => {
    const today = page.getByRole('group', { name: 'Hoje' })
    await expect(row(page, /Pneu/)).toContainText('Transporte · Nubank · 1/3 · compra em 20/11 · Dianteiro, com alinhamento')
    // O leitor de tela ouve a data da compra antes da observação, na ordem da tela
    await expect(row(page, /Pneu/)).toHaveAccessibleName(/compra no cartão em 20 de novembro de 2026.*Dianteiro/)
    await expect(today.getByRole('button', { name: /Padaria/ })).toContainText('Mercado · Nubank')
    await expect(today.getByRole('button', { name: /Padaria/ })).not.toContainText('compra')

    // De outro ano que a parcela, com o ano
    await page.goto('/#/transactions?month=2027-01')
    await expect(row(page, /Pedágio/)).toContainText('Transporte · Nubank · compra em 07/12/2026')
    await expect(row(page, /Pneu/)).toContainText('Transporte · Nubank · 2/3 · compra em 20/11/2026')

    await page.getByRole('searchbox').fill('pedagio')
    await expect(row(page, /Pedágio/)).toContainText('compra em 07/12/2026')
    await expect(page.getByRole('button', { name: /Pneu/ })).toHaveCount(0)

    await page.goto('/')
    const upcoming = page.getByRole('region', { name: 'Últimos lançamentos' })
    await expect(upcoming.getByRole('button', { name: /Pedágio/ })).toContainText('08/01/2027 · Transporte · Nubank · compra em 07/12/2026')

    // Com "Ocultar valores", a data da compra continua e nenhum valor aparece na linha
    await page.goto('/#/transactions')
    await page.keyboard.press('h')
    await expect(row(page, /Pneu/)).toContainText('compra em 20/11')
    expect(await row(page, /Pneu/).innerText()).not.toMatch(/R\$\s?-?\d/)
  })

  test('computador: a observação é a primeira a ser cortada; a data da compra nunca, e nada passa por baixo do valor', async ({ page }) => {
    for (const [width, screen] of [
      [1440, '/#/transactions'],
      [1024, '/#/transactions'],
      [1280, '/'],
    ] as const) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(screen)
      const pneu = page.getByRole('button', { name: /^Pneu/ }).first()
      await expect(pneu).toBeVisible()
      const layout = await pneu.evaluate((button) => {
        const bought = button.querySelector('[data-testid="entry-bought"]') as HTMLElement
        const head = bought.parentElement!.parentElement!.firstElementChild as HTMLElement
        const note = bought.nextElementSibling as HTMLElement
        const amount = button.lastElementChild!.getBoundingClientRect()
        return {
          // Na lista, categoria, cartão e parcela cabem inteiros; no Início (coluna estreita, com a
          // data da parcela na frente) eles podem ser cortados, mas continuam à vista.
          head: head.scrollWidth <= head.clientWidth + 1 ? 'inteiro' : head.getBoundingClientRect().width >= 120 ? 'cortado' : 'sumiu',
          boughtWhole: bought.scrollWidth <= bought.clientWidth + 1 && bought.getBoundingClientRect().right <= amount.left,
          noteClear: note.getBoundingClientRect().right <= amount.left,
        }
      })
      expect({ ...layout, head: screen === '/' && layout.head === 'cortado' ? 'inteiro' : layout.head }, `${width} px em ${screen}`).toEqual({ head: 'inteiro', boughtWhole: true, noteClear: true })
    }
  })

  test('tela estreita: a data da compra não é cortada; ela e a observação vão para a linha de baixo', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    const pneu = row(page, /Pneu/)
    await expect(pneu).toBeVisible()
    const bought = pneu.getByTestId('entry-bought')
    // Na linha de baixo, sem o "·" do começo
    expect(await bought.innerText()).toBe('compra em 20/11')
    const layout = await bought.evaluate((el) => {
      const box = el.getBoundingClientRect()
      // A primeira linha: categoria, cartão e parcela
      const head = el.parentElement!.parentElement!.firstElementChild!.getBoundingClientRect()
      const amount = el.closest('button')!.lastElementChild!.getBoundingClientRect()
      return { inside: box.right <= amount.left && box.width > 0, below: box.top >= head.bottom - 1 }
    })
    expect(layout).toEqual({ inside: true, below: true })
    // A observação na tela (o leitor de tela a ouve num texto à parte, depois da data da compra)
    const note = bought.locator('xpath=following-sibling::span[1]')
    await expect(note).toContainText('Dianteiro, com alinhamento e balanceamento')
    expect(await note.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

test('endereço com valores inválidos não quebra a tela', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions?month=2026-13&kind=xyz&bank=nao-existe&category=nao-existe')
  await expect(page.getByRole('radio', { name: 'Tudo' })).toBeChecked()
  await expect(page.locator('#filter-bank')).toContainText('Todos os bancos')
  await expect(page.locator('#filter-category')).toContainText('Todas as categorias')
  await expect(page.getByRole('button', { name: 'Limpar filtros' })).toHaveCount(0)
})

test('mês fora de 1900–2199 no endereço é ignorado, e as setas param nas pontas', async ({ page }) => {
  // Antes, "0026-12" mostrava "Dezembro de 1926" no título (o ano 26 lido como 1926) e listava outro mês.
  await page.clock.setFixedTime(new Date('2026-12-10T12:00:00-03:00'))
  await createVault(page)
  const month = page.locator('#main header').getByRole('button', { name: /de \d{4}$/ })
  for (const outside of ['0026-12', '0000-01', '1899-12', '2200-01', '9999-12']) {
    await page.goto(`/#/transactions?month=${outside}`)
    await expect(month, outside).toHaveText('Dezembro de 2026')
  }
  await page.goto('/#/transactions?month=2199-12')
  await expect(month).toHaveText('Dezembro de 2199')
  await expect(page.getByRole('button', { name: 'Próximo mês' })).toBeDisabled()
  await page.getByRole('button', { name: 'Mês anterior' }).click()
  await expect(page).toHaveURL(/month=2199-11/)
  await page.goto('/#/transactions?month=1900-01')
  await expect(month).toHaveText('Janeiro de 1900')
  await expect(page.getByRole('button', { name: 'Mês anterior' })).toBeDisabled()
  await page.getByRole('button', { name: 'Próximo mês' }).click()
  await expect(page).toHaveURL(/month=1900-02/)

  // Pelo teclado, o botão que fica sem efeito com o próprio clique continua com o foco (antes ia
  // para o corpo da página): a seta na ponta e o mês do meio ao voltar para o mês atual.
  const previous = page.getByRole('button', { name: 'Mês anterior' })
  await previous.focus()
  await page.keyboard.press('Enter')
  await expect(month).toHaveText('Janeiro de 1900')
  await expect(previous).toBeDisabled()
  await expect(previous).toBeFocused()
  await page.keyboard.press('Enter') // sem efeito na ponta
  await expect(page).toHaveURL(/month=1900-01/)
  await month.focus()
  await page.keyboard.press('Enter')
  await expect(month).toHaveText('Dezembro de 2026')
  await expect(month).toBeFocused()
})

test('"/" foca a busca, também vindo de outra tela', async ({ page }) => {
  await createVault(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.keyboard.press('/')
  await expect(page).toHaveURL(/#\/transactions/)
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('searchbox').blur()
  await page.keyboard.press('/')
  await expect(page.getByRole('searchbox')).toBeFocused()
})

test.describe('Lançamentos: gravação e totais', () => {


  /** Cofre com bancos e categorias do começo do zero e lançamentos montados no teste. */
  function builder() {
    let s = createSeedData()
    const bankId = (name: string) => s.banks.find((b) => b.name === name)!.id
    const categoryId = (kind: 'income' | 'expense') => s.categories.find((c) => c.kind === kind)!.id
    return {
      get data(): DataState {
        return s
      },
      add(kind: 'expense' | 'income', amount: number, date: string, who: string, extra: { note?: string; bank?: string } = {}) {
        ;[s] = saveTransaction(s, { kind, amount, date, bankId: bankId(extra.bank ?? 'Nubank'), categoryId: categoryId(kind), counterparty: who, note: extra.note })
      },
      invest(operation: 'contribution' | 'redemption', amount: number, date: string) {
        ;[s] = saveInvestment(s, { operation, type: 'cdb', amount, date, bankId: bankId('Nubank'), asset: '', issuer: 'Banco X' })
      },
    }
  }

  const row = (page: Page, who: string | RegExp) => page.locator('#main').getByRole('button', { name: who })
  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })

  async function apiTransactions(page: Page) {
    const { data } = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
    return data.transactions
  }

  async function deleteRow(page: Page, who: string) {
    await row(page, who).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(row(page, who)).toHaveCount(0)
  }

  test('celular com busca: os filtros continuam usáveis e o resumo vai para a linha de baixo', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const b = builder()
    b.add('expense', 2640, await browserToday(page), 'Uber')
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions?q=nada%20parecido')
    const status = page.locator('#main').getByRole('status')
    await expect(status).toHaveText('Nenhum resultado em todos os meses')
    const layout = await page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.closest('div.flex.h-10')!.getBoundingClientRect()
      const bank = box('#filter-bank')
      const category = box('#filter-category')
      const text = document.querySelector('#main [role="status"]')!.getBoundingClientRect()
      return { bank: bank.width, category: category.width, below: text.top >= Math.max(bank.bottom, category.bottom) }
    })
    expect(layout.bank).toBeGreaterThan(140)
    expect(layout.category).toBeGreaterThan(140)
    expect(layout.below).toBe(true)
  })

  test('duas exclusões seguidas: o "Desfazer" da primeira traz a primeira, não a segunda', async ({ page }) => {
    const today = await browserToday(page)
    const b = builder()
    b.add('expense', 1000, today, 'Padaria')
    b.add('expense', 2000, today, 'Farmácia')
    b.add('expense', 3000, today, 'Mercado')
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
    await deleteRow(page, 'Padaria')
    // Com o mouse em cima, o aviso não some sozinho (passa dos 10 s que ele duraria).
    const first = toast(page, 'Lançamento excluído: Padaria')
    await first.hover()
    await page.waitForTimeout(10_500)
    await expect(first).toBeVisible()
    // Segunda exclusão só pelo teclado: o mouse continua sobre o primeiro aviso.
    await row(page, 'Farmácia').press('Enter')
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Excluir' }).press('Enter')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).press('Enter')
    await expect(row(page, 'Farmácia')).toHaveCount(0)
    await expect(toast(page, 'Lançamento excluído: Farmácia')).toBeVisible()
    await first.getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, /Padaria/)).toBeVisible()
    await expect(row(page, /Farmácia/)).toHaveCount(0)
    await expect.poll(async () => (await apiTransactions(page)).map((t) => t.counterparty).sort()).toEqual(['Mercado', 'Padaria'])
    // Depois de outra gravação, o "Desfazer" da Farmácia ainda põe a Farmácia de volta
    await toast(page, 'Lançamento excluído: Farmácia').getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, /Farmácia/)).toBeVisible()
    await expect.poll(async () => (await apiTransactions(page)).map((t) => t.counterparty).sort()).toEqual(['Farmácia', 'Mercado', 'Padaria'])
  })

  test('disco cheio ou arquivo travado: a alteração não se perde e é gravada quando o disco volta', async ({ page }) => {
    await createVault(page, { data: builder().data })
    let failures = 2
    await page.route('**/api/vault/changes', async (route) => {
      if (failures > 0) {
        failures--
        return route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'Não foi possível gravar no disco agora.' } } })
      }
      return route.fallback()
    })
    await page.goto('/#/transactions')
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('4590')
    await sheet.getByLabel('Pago a').fill('Livraria')
    await sheet.getByRole('button', { name: /Categoria/ }).click()
    await page.getByRole('option').first().click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, /não conseguiu gravar no disco/)).toBeVisible()
    await expect(row(page, /Livraria/)).toBeVisible() // continua na tela
    await expect(toast(page, 'Gravado no disco. Tudo salvo.')).toBeVisible({ timeout: 15_000 })
    await expect(toast(page, /Não deu para salvar/)).toHaveCount(0)
    await expect.poll(async () => (await apiTransactions(page)).map((t) => t.counterparty)).toEqual(['Livraria'])
  })

  test('dias: grupos com nome (não marcos), total do dia por extenso, e o dia inteiro mesmo cortado pelo "Mostrar mais"', async ({ page }) => {
    const today = await browserToday(page)
    const b = builder()
    // 1 receita + 305 despesas no mesmo dia: a primeira página (300) corta o dia ao meio.
    b.add('income', 500_000, today, 'Salário')
    for (let i = 0; i < 305; i++) b.add('expense', 100, today, `Gasto ${i}`)
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
    const day = page.getByRole('group', { name: 'Hoje' })
    await expect(day).toBeVisible()
    await expect(page.locator('#main').getByRole('region')).toHaveCount(0)
    await expect(day.getByText('Saldo do dia:', { exact: false })).toHaveCount(1)
    // 5.000,00 − 305 × 1,00 = 4.695,00 (o dia inteiro, não só as 300 primeiras linhas)
    await expect(day.locator('h2 ~ span').last()).toHaveText(/^Saldo do dia:\s*\+R\$\s4\.695,00$/)
    await expect(page.getByRole('button', { name: /Mostrar mais/ })).toBeVisible()
  })

  test('busca pelo valor copiado da lista, com o sinal', async ({ page }) => {
    const b = builder()
    b.add('expense', 2640, await browserToday(page), 'Uber')
    b.add('expense', 9999, await browserToday(page), 'Outro')
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
    await page.getByRole('searchbox').fill('−R$ 26,40')
    await expect(row(page, /Uber/)).toBeVisible()
    await expect(row(page, /Outro/)).toHaveCount(0)
  })

  test('veracidade: totais do mês, com banco e categoria, batem com o cofre; "Investido" é o líquido', async ({ page }) => {
    const today = await browserToday(page)
    const b = builder()
    b.add('income', 800_000, today, 'Salário', { bank: 'Nubank' })
    b.add('expense', 12_345, today, 'Mercado', { bank: 'Nubank' })
    b.add('expense', 6_789, today, 'Posto', { bank: 'Itaú' })
    b.invest('contribution', 100_000, today)
    b.invest('redemption', 30_000, today)
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
    const pill = (label: string) => page.locator('#main').getByText(label, { exact: true }).locator('..').locator('.tabular')
    await expect(pill('Entrou')).toHaveText(/R\$\s8\.000,00/)
    await expect(pill('Saiu')).toHaveText(/R\$\s191,34/)
    await expect(pill('Investido (líquido)')).toHaveText(/R\$\s700,00/) // 1.000 aplicados − 300 resgatados

    const tx = await apiTransactions(page)
    const month = today.slice(0, 7)
    const nubank = tx.filter((t) => t.date.startsWith(month) && t.kind === 'expense' && t.bankId === tx.find((x) => x.counterparty === 'Mercado')!.bankId)
    await page.locator('#filter-bank').click()
    await page.getByRole('option', { name: 'Nubank' }).click()
    await expect(pill('Saiu')).toHaveText(new RegExp(`R\\$\\s${(nubank.reduce((s, t) => s + t.amount, 0) / 100).toFixed(2).replace('.', ',')}`))
  })

  test('mês: o botão do meio volta para o mês atual e diz isso', async ({ page }) => {
    await createVault(page, { data: builder().data })
    await page.goto('/#/transactions')
    const today = await browserToday(page)
    await page.getByRole('button', { name: 'Mês anterior' }).click()
    const previous = addMonths(monthOf(today), -1)
    await expect(page).toHaveURL(new RegExp(`month=${previous}`))
    const middle = page.locator('#main header').getByRole('button', { name: /de \d{4}$/ })
    await expect(middle).toHaveAttribute('title', 'Voltar para o mês atual')
    expect((await middle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(28)
    await middle.click()
    await expect(page).not.toHaveURL(/month=/)
    await expect(middle).not.toHaveAttribute('title', /.+/)
  })

  test('data apagada: o aviso aparece junto com os outros e nada é gravado', async ({ page }) => {
    await createVault(page, { data: builder().data })
    await page.goto('/#/transactions')
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await sheet.locator('#entry-date').fill('')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Digite um valor maior que zero.')).toBeVisible()
    await expect(sheet.getByText('Escolha uma data válida, entre 1900 e 2199.')).toBeVisible()
    expect(await apiTransactions(page)).toEqual([])
  })

  test('totais grandes cabem inteiros de 1024 a 1440 px e no celular (a letra diminui, sem "…")', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    const b = builder()
    const MAX = 99_999_999_999_99 // MAX_CENTS
    for (let i = 0; i < 3; i++) b.add('income', MAX, today, `Entrada ${i}`)
    for (let i = 0; i < 2; i++) b.add('expense', MAX, today, `Saída ${i}`)
    // Em outro mês: só a busca soma (Investido líquido: −R$ 899.999.999.999,91, com rótulo comprido)
    for (let i = 0; i < 9; i++) b.invest('redemption', MAX, '2020-01-15')
    await createVault(page, { data: b.data })
    const amount = (label: string) => page.locator('#main').getByText(label, { exact: true }).locator('..').locator('.tabular')
    for (const [width, height] of [
      [1440, 900],
      [1280, 800],
      [1093, 614], // 1366 × 768 com 125%
      [1024, 768],
      [390, 844],
      [360, 740],
      [320, 640],
    ] as const) {
      await page.setViewportSize({ width, height })
      // Com busca, os rótulos são mais compridos ("Investido líquido (busca)")
      for (const [address, suffix] of [
        ['/#/transactions', ''],
        ['/#/transactions?q=a', ' (busca)'],
      ]) {
        await page.goto(address)
        const labels = suffix ? ['Entrou (busca)', 'Saiu (busca)', 'Investido líquido (busca)'] : ['Entrou', 'Saiu', 'Investido (líquido)']
        await expect(amount(labels[0])).toHaveText(/R\$\s299\.999\.999\.999,97/)
        // Repete até a tela assentar (troca de largura e de busca)
        for (const label of labels) {
          // Inteiro e legível: no celular estreito, o valor desce para a linha de baixo em vez de encolher demais
          await expect
            .poll(() => amount(label).evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && parseFloat(getComputedStyle(el).fontSize) >= 12), { message: `${label} a ${width} px` })
            .toBe(true)
        }
        // Com espaço, o tamanho do desenho continua (20 px no computador, 17 px no celular).
        if (!suffix) await expect.poll(() => amount(labels[2]).evaluate((el) => getComputedStyle(el).fontSize)).toBe(width >= 640 ? '20px' : '17px')
      }
    }
  })

  test('"Mostrar mais": o dia com uma linha só à vista também mostra o saldo do dia inteiro', async ({ page }) => {
    // Antes, o saldo do dia só aparecia com duas linhas à vista: o dia 09, cortado com 1 de 5, ficava sem.
    await page.clock.setFixedTime(new Date('2026-12-10T12:00:00-03:00'))
    const b = builder()
    for (let i = 0; i < 299; i++) b.add('expense', 100, '2026-12-10', `Hoje ${i}`)
    for (let i = 0; i < 5; i++) b.add('expense', 1000, '2026-12-09', `Ontem ${i}`)
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions')
    await expect(page.locator('#main [role="group"] > button')).toHaveCount(300)
    const day = page.getByRole('group', { name: 'Ontem' })
    await expect(day.getByRole('button')).toHaveCount(1)
    await expect(day.locator('h2 ~ span').last()).toHaveText(/^Saldo do dia:\s*−R\$\s50,00$/)
  })

  test('teclado: "Limpar filtros" e o último "Mostrar mais" somem, e o foco não vai para o corpo da página', async ({ page }) => {
    const today = await browserToday(page)
    const b = builder()
    for (let i = 0; i < 305; i++) b.add('expense', 100 + i, today, `Gasto ${i}`)
    await createVault(page, { data: b.data })
    await page.goto('/#/transactions?kind=expense')
    await page.getByRole('button', { name: 'Limpar filtros' }).focus()
    await page.keyboard.press('Enter')
    await expect(page).not.toHaveURL(/kind=/)
    // No tipo, com "Tudo" escolhido (a busca abriria o teclado do celular)
    await expect(page.getByRole('radio', { name: 'Tudo' })).toBeFocused()

    // O "Limpar filtros" do aviso de lista vazia também
    await page.goto('/#/transactions?q=nada%20parecido')
    await page.getByRole('button', { name: 'Limpar filtros' }).last().focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('searchbox')).toHaveValue('')
    await expect(page.getByRole('radio', { name: 'Tudo' })).toBeFocused()

    // Mês vazio com filtro: o aviso troca "Limpar filtros" por "Novo"; o foco não fica no "Novo"
    await page.goto('/#/transactions?month=2020-01&kind=expense')
    await page.getByRole('button', { name: 'Limpar filtros' }).last().focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#main').getByRole('button', { name: 'Novo' })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Tudo' })).toBeFocused()

    // Último bloco: o botão some e o foco vai para a primeira linha nova
    await page.goto('/#/transactions')
    const more = page.getByRole('button', { name: 'Mostrar mais (5 restantes)' })
    await more.focus()
    await page.keyboard.press('Enter')
    const rows = page.locator('#main [role="group"] > button')
    await expect(rows).toHaveCount(305)
    await expect(rows.nth(300)).toBeFocused()
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): total do dia, observação, contagem e os totais com filtro de tipo`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const today = await browserToday(page)
      const b = builder()
      b.add('expense', 1000, today, 'Padaria', { note: 'pão e leite' })
      b.add('expense', 2000, today, 'Farmácia')
      await createVault(page, { data: b.data, settings: { theme } })
      await page.goto('/#/transactions')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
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
          // A transparência do próprio elemento e dos que estão em volta também conta.
          let opacity = 1
          for (let n: Element | null = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity)
          const a = (fg[3] ?? 1) * opacity
          const mixed = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a))
          const [hi, lo] = [lum(mixed), lum(bg)].sort((x, y) => y - x)
          return (hi + 0.05) / (lo + 0.05)
        })
      // Repete até a troca de tema e a entrada terminarem: com a máquina carregada, a cor ainda
      // estava na transição de um tema para o outro (1,6:1 numa bateria). Contraste baixo de verdade
      // continua falhando, depois do tempo de espera.
      await expect.poll(() => ratio(page.getByRole('group', { name: 'Hoje' }).locator('h2 ~ span').last())).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(row(page, /Padaria/).getByText(/pão e leite/))).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(page.locator('#main').getByText('2 lançamentos', { exact: true }))).toBeGreaterThanOrEqual(4.5)

      // Com "Despesas", Entrou e Investido ficam em segundo plano, mas legíveis (antes: 1,9 a 2,6:1)
      const total = (label: string) => page.locator('#main').getByText(label, { exact: true }).locator('..').locator('.tabular')
      const before = await total('Entrou').evaluate((el) => getComputedStyle(el).color)
      await page.getByRole('radio', { name: 'Despesas' }).click()
      await expect(page).toHaveURL(/kind=expense/)
      for (const label of ['Entrou', 'Investido (líquido)']) {
        await expect.poll(() => ratio(page.locator('#main').getByText(label, { exact: true })), label).toBeGreaterThanOrEqual(4.5)
        await expect.poll(() => ratio(total(label)), label).toBeGreaterThanOrEqual(4.5)
      }
      // e continuam diferentes do total escolhido (sem a cor do tipo)
      expect(await total('Entrou').evaluate((el) => getComputedStyle(el).color)).not.toBe(before)
    })
  }
})
