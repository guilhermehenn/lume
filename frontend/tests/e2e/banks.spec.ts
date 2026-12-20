// Bancos: lista com os sem uso recolhidos, busca sem acento e pelo código, cadastro (nome
// repetido, código COMPE, dinheiro sem código, descartar), exclusão como junção (saldo total
// igual, saldo inicial e principal indo junto), "Desfazer" de cada exclusão, duas janelas trocando
// o principal, "Ver lançamentos", celular, contraste e a veracidade dos saldos.

import type { Page } from '@playwright/test'
import { createSeedData, saveInvestment, saveTransaction } from '../../src/data/model'
import type { DataState } from '../../src/data/types'
import { createVault, expect, mockApi, test } from './fixtures'
import { addDays } from '../../src/lib/dates'

const row = (page: Page, name: string) => page.locator('#main li').filter({ has: page.getByText(name, { exact: true }) })
const total = (page: Page) => page.getByText('Saldo hoje', { exact: true }).locator('..')

async function openMenu(page: Page, name: string, item: string) {
  await row(page, name).getByRole('button', { name: 'Mais opções' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

function data(): DataState {
  let s = createSeedData()
  const id = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  s = {
    ...s,
    banks: s.banks.map((b) =>
      b.name === 'Nubank' ? { ...b, initialBalance: 450000, isPrimary: true } : b.name === 'Safra' ? { ...b, initialBalance: 7000 } : b,
    ),
  }
  ;[s] = saveTransaction(s, { kind: 'income', amount: 500000, date: '2026-01-05', bankId: id('Nubank'), categoryId: cat('salary'), counterparty: 'Salário' })
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 12000, date: '2026-01-10', bankId: id('Nubank'), categoryId: cat('groceries'), counterparty: 'Zaffari' })
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 3000, date: '2026-01-11', bankId: id('Itaú'), categoryId: cat('groceries'), counterparty: 'Padaria' })
  return s
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('com bancos em uso', () => {
  test.beforeEach(async ({ page }) => {
    await createVault(page, { data: data() })
    await page.goto('/#/banks')
  })

  test('em uso primeiro, sem uso recolhidos; busca sem acento e pelo código', async ({ page }) => {
    // Nubank 4.500 + 5.000 − 120; Itaú −30; Safra 70.
    await expect(total(page)).toContainText('R$ 9.420,00')
    await expect(page.getByRole('heading', { name: 'Em uso' })).toBeVisible()
    await expect(row(page, 'Nubank')).toContainText('Principal')
    await expect(row(page, 'Nubank')).toContainText('Banco digital · 2 lançamentos · Cód. 260')
    await expect(row(page, 'Safra')).toContainText('R$ 70,00')
    await expect(row(page, 'Banco BV')).toHaveCount(0)

    const toggle = page.getByRole('button', { name: 'Mostrar 15 bancos sem uso' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(row(page, 'Banco BV')).toBeVisible()
    await page.getByRole('button', { name: 'Ocultar bancos sem uso' }).click()
    await expect(row(page, 'Banco BV')).toHaveCount(0)

    const search = page.getByPlaceholder('Buscar banco')
    await search.fill('itau')
    await expect(page.locator('#main li')).toHaveCount(1)
    await expect(row(page, 'Itaú')).toBeVisible()
    await search.fill('237')
    await expect(row(page, 'Bradesco')).toBeVisible()
    await search.fill('zzz')
    await expect(page.getByText('Nada encontrado')).toBeVisible()
    // Limpa pelo botão da lista vazia e pelo "×" do Lume no campo (o do navegador fica escondido).
    await page.getByText('Nada encontrado').locator('..').getByRole('button', { name: 'Limpar busca' }).click()
    await expect(search).toHaveValue('')
    await expect(row(page, 'Nubank')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Limpar busca' })).toHaveCount(0)
    await search.fill('zzz')
    await page.locator('label').filter({ has: search }).getByRole('button', { name: 'Limpar busca' }).click()
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await expect(row(page, 'Nubank')).toBeVisible()
  })

  test('cadastro: nome repetido, código com 3 dígitos, dinheiro sem código e descartar', async ({ page }) => {
    await page.getByRole('button', { name: 'Novo banco' }).first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('#bank-name')).toBeFocused()
    await sheet.locator('#bank-name').fill('itau')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Já existe um banco com esse nome.')).toBeVisible()
    await expect(sheet.locator('#bank-name')).toBeFocused()

    await sheet.locator('#bank-name').fill('Itaú PJ')
    await expect(sheet.getByText('Já existe um banco com esse nome.')).toHaveCount(0)
    await sheet.locator('#bank-code').fill('1')
    await sheet.locator('#bank-code').blur()
    await expect(sheet.locator('#bank-code')).toHaveValue('001')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByText('Banco salvo')).toBeVisible()
    await page.getByPlaceholder('Buscar banco').fill('pj')
    await expect(row(page, 'Itaú PJ')).toContainText('Cód. 001')
    await page.getByPlaceholder('Buscar banco').fill('')

    // Dinheiro em espécie não tem código; fechar com algo preenchido pergunta antes.
    await page.getByRole('button', { name: 'Novo banco' }).first().click()
    await sheet.locator('#bank-name').fill('Cofrinho')
    await sheet.locator('#bank-kind').click()
    await page.getByRole('option', { name: 'Dinheiro em espécie' }).click()
    await expect(sheet.locator('#bank-code')).toHaveCount(0)
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByRole('heading', { name: 'Descartar este banco?' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Continuar editando' }).click()
    await expect(sheet.locator('#bank-name')).toHaveValue('Cofrinho')
    await sheet.getByRole('button', { name: 'Cancelar' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByPlaceholder('Buscar banco').fill('cofrinho')
    await expect(page.getByText('Nada encontrado')).toBeVisible()
  })

  test('excluir o principal com lançamentos: junção sem mudar o saldo total', async ({ page }) => {
    await expect(total(page)).toContainText('R$ 9.420,00')
    await openMenu(page, 'Nubank', 'Excluir')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('2 lançamentos usam este banco. Escolha para onde eles vão.')
    await expect(dialog).toContainText('O saldo inicial (R$ 4.500,00) vai junto.')
    await expect(dialog).toContainText('O banco escolhido passa a ser o principal.')
    await expect(dialog.getByRole('button', { name: 'Mover e excluir' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
    await page.getByRole('option', { name: 'Itaú' }).click()
    await expect(dialog).toContainText('Itaú passa a ser o principal.')
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(page.getByText('Nubank excluído. 2 lançamentos foram para Itaú.')).toBeVisible()
    await expect(row(page, 'Nubank')).toHaveCount(0)
    await expect(total(page)).toContainText('R$ 9.420,00')
    await expect(row(page, 'Itaú')).toContainText('Principal')
    await expect(row(page, 'Itaú')).toContainText('R$ 9.350,00')

    // O que ficou gravado no cofre é o mesmo que a tela mostra.
    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
    const itau = saved.data.banks.find((b) => b.name === 'Itaú')!
    expect(itau.initialBalance).toBe(450000)
    expect(itau.isPrimary).toBe(true)
    expect(saved.data.transactions.every((t) => t.bankId === itau.id)).toBe(true)

    await page.getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, 'Nubank')).toContainText('Principal')
    await expect(row(page, 'Itaú')).toContainText('−R$ 30,00')
  })

  test('sem lançamentos: o aviso diz que o saldo inicial deixa de contar', async ({ page }) => {
    await openMenu(page, 'Safra', 'Excluir')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('O saldo inicial de R$ 70,00 deixa de contar no saldo total.')
    await dialog.getByRole('button', { name: 'Excluir', exact: true }).click()
    await expect(page.getByText('Banco excluído')).toBeVisible()
    await expect(total(page)).toContainText('R$ 9.350,00')
  })

  test('"Ver lançamentos" abre a lista filtrada pelo banco', async ({ page }) => {
    await openMenu(page, 'Itaú', 'Ver lançamentos')
    await expect(page).toHaveURL(/#\/transactions\?bank=/)
    await expect(page.locator('#filter-bank')).toContainText('Itaú')
    // Os lançamentos são de janeiro: a busca (que vale para todos os meses) acha só os do Itaú.
    await page.getByRole('searchbox').fill('a')
    await expect(page.getByText('Padaria')).toBeVisible()
    await expect(page.getByText('Zaffari')).toHaveCount(0)
  })

  test('celular: o selo de principal não esconde o nome do banco', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const name = row(page, 'Nubank').getByText('Nubank', { exact: true })
    await expect(name).toBeVisible()
    const cut = await name.evaluate((el) => el.scrollWidth > el.clientWidth)
    expect(cut).toBe(false)
    // A segunda linha mostra o uso inteiro, sem reticências.
    const usage = row(page, 'Nubank').getByText('2 lançamentos')
    await expect(usage).toBeVisible()
    expect(await usage.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
  })
})

test('único banco com lançamentos: explica que é preciso outro banco antes', async ({ page }) => {
  const s = data()
  const nubank = s.banks.find((b) => b.name === 'Nubank')!
  await createVault(page, { data: { ...s, banks: [nubank], transactions: s.transactions.filter((t) => t.bankId === nubank.id) } })
  await page.goto('/#/banks')
  await openMenu(page, 'Nubank', 'Excluir')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('2 lançamentos usam este banco e não há outro banco para recebê-los. Crie outro banco antes de excluir este.')
  await expect(dialog.getByRole('button', { name: 'Mover e excluir' })).toBeDisabled()
})

test.describe('Bancos: desfazer, duas janelas e saldos', () => {

  async function browserToday(page: Page): Promise<string> {
    return page.evaluate(() => {
      const d = new Date()
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    })
  }

  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })

  async function openMenu(page: Page, name: string, item: string) {
    await row(page, name).getByRole('button', { name: `Mais opções de ${name}` }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }

  async function apiData(page: Page): Promise<DataState> {
    return ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
  }

  /** Cofre do começo do zero com lançamentos em Nubank (principal), Itaú e Inter. */
  function vault(today: string) {
    let s = createSeedData()
    const id = (name: string) => s.banks.find((b) => b.name === name)!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    s = { ...s, banks: s.banks.map((b) => (b.name === 'Nubank' ? { ...b, initialBalance: 450_000, isPrimary: true } : b.name === 'Itaú' ? { ...b, initialBalance: 20_000 } : b)) }
    const add = (kind: 'income' | 'expense', amount: number, days: number, bank: string, who: string) => {
      ;[s] = saveTransaction(s, { kind, amount, date: addDays(today, days), bankId: id(bank), categoryId: cat(kind === 'income' ? 'salary' : 'groceries'), counterparty: who })
    }
    add('income', 500_000, -20, 'Nubank', 'Salário')
    add('expense', 12_000, -10, 'Nubank', 'Zaffari')
    add('expense', 3_000, -5, 'Itaú', 'Padaria')
    add('expense', 4_500, -4, 'Itaú', 'Farmácia')
    add('expense', 9_900, -3, 'Inter', 'Uber')
    add('expense', 70_000, 3, 'Nubank', 'Aluguel') // agendado: fica fora do saldo de hoje
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 100_000, date: addDays(today, -8), bankId: id('Inter'), asset: '', issuer: 'Banco Inter' })
    return s
  }

  test('duas exclusões seguidas: cada "Desfazer" traz o seu banco, com os lançamentos dele', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    const before = await apiData(page)
    const itau = before.banks.find((b) => b.name === 'Itaú')!
    const nubank = before.banks.find((b) => b.name === 'Nubank')!
    // Itaú vai para o Nubank (junção); depois Inter também.
    await openMenu(page, 'Itaú', 'Excluir')
    // O aviso termina de abrir antes do clique: fechado no meio da animação de entrada, ele ficava aberto.
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Itaú excluído')).toBeVisible()
    await openMenu(page, 'Inter', 'Excluir')
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Inter excluído')).toBeVisible()
    // O "Desfazer" do primeiro aviso: volta o Itaú; o Inter continua excluído.
    // Desfaz a exclusão do Itaú, e não a do Inter.
    await toast(page, 'Itaú excluído').hover()
    await toast(page, 'Itaú excluído').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Itaú voltou para a lista.')).toBeVisible()
    await expect(row(page, 'Itaú')).toBeVisible()
    await expect(row(page, 'Inter')).toHaveCount(0)
    await expect
      .poll(async () => {
        const after = await apiData(page)
        const back = after.banks.find((b) => b.id === itau.id)
        const mine = after.transactions.filter((t) => t.bankId === itau.id).map((t) => t.counterparty).sort()
        const target = after.banks.find((b) => b.id === nubank.id)!
        return { back: back?.initialBalance, mine, target: target.initialBalance, inter: after.banks.some((b) => b.name === 'Inter') }
      })
      .toEqual({ back: 20_000, mine: ['Farmácia', 'Padaria'], target: 450_000, inter: false })
  })

  test('"Desfazer" depois de outra alteração: o banco volta e a outra alteração fica', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    await openMenu(page, 'Itaú', 'Excluir')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Itaú excluído')).toBeVisible()
    // Outra alteração no meio (o Inter vira o principal): o "Desfazer" do banco continua valendo.
    // (Com um lançamento novo no meio, o mesmo: veja tests/unit/banks.test.ts.)
    await openMenu(page, 'Inter', 'Tornar principal')
    await expect(toast(page, 'Inter agora é o principal')).toBeVisible()
    await toast(page, 'Itaú excluído').hover()
    await toast(page, 'Itaú excluído').getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, 'Itaú')).toBeVisible()
    await expect
      .poll(async () => {
        const d = await apiData(page)
        const itau = d.banks.find((b) => b.name === 'Itaú')
        return { mine: itau ? d.transactions.filter((t) => t.bankId === itau.id).length : -1, primary: d.banks.filter((b) => b.isPrimary).map((b) => b.name) }
      })
      .toEqual({ mine: 2, primary: ['Inter'] })
  })

  test('duas janelas trocando o principal: a edição desta janela é gravada e só um banco fica principal', async ({ page, context }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    // Esta janela não ouve a outra (como quando o aviso entre abas não chega a tempo).
    await page.addInitScript(() => {
      delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await page.goto('/#/banks')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/banks')
    await other.locator('#main li').filter({ has: other.getByText('Itaú', { exact: true }) }).getByRole('button', { name: 'Mais opções de Itaú' }).click()
    await other.getByRole('menuitem', { name: 'Tornar principal' }).click()
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.isPrimary)?.name).toBe('Itaú')
    // Aqui, o Nubank ainda aparece como principal: renomear grava o Nubank como principal.
    await row(page, 'Nubank').locator('button').first().click()
    await page.locator('#bank-name').fill('Nubank PF')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    // Só um principal vai no lote: o servidor aceita e o novo nome fica.
    await expect(page.getByText('Outra janela mudou os dados', { exact: false })).toBeVisible()
    await expect.poll(async () => {
      const d = await apiData(page)
      return { names: d.banks.filter((b) => b.isPrimary).map((b) => b.name), renamed: d.banks.some((b) => b.name === 'Nubank PF') }
    }).toEqual({ names: ['Nubank PF'], renamed: true })
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
  })

  test('celular: nomes longos em duas linhas, nada passando da tela', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const today = await browserToday(page)
    const s = vault(today)
    const xp = s.banks.find((b) => b.name === 'XP Investimentos')!
    const data: DataState = { ...s, transactions: [...s.transactions, { ...s.transactions[0], id: 'xp-1', bankId: xp.id, counterparty: 'Aporte' }] }
    await createVault(page, { data })
    await page.goto('/#/banks')
    const name = row(page, 'XP Investimentos').getByText('XP Investimentos', { exact: true })
    await expect(name).toBeVisible()
    // "XP Investimentos" inteiro, em até duas linhas.
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('veracidade: saldo de cada banco e o total batem com o cofre, com o Início e depois de uma junção', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    const data = await apiData(page)
    // Conta feita aqui, sem o código do app: saldo inicial + entradas − saídas, até hoje.
    const balance = new Map(data.banks.map((b) => [b.id, b.initialBalance]))
    for (const t of data.transactions) if (t.date <= today) balance.set(t.bankId, balance.get(t.bankId)! + (t.kind === 'income' ? t.amount : -t.amount))
    for (const i of data.investments) if (i.date <= today) balance.set(i.bankId, balance.get(i.bankId)! + (i.operation === 'contribution' ? -i.amount : i.amount))
    const total = [...balance.values()].reduce((a, b) => a + b, 0)
    const brl = (c: number) => `${c < 0 ? '−' : ''}R$ ${(Math.abs(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
    const byName = (name: string) => balance.get(data.banks.find((b) => b.name === name)!.id)!
    expect(byName('Nubank')).toBe(938_000) // 4.500 + 5.000 − 120 (o aluguel é agendado)
    expect(byName('Itaú')).toBe(12_500) // 200 − 30 − 45
    expect(byName('Inter')).toBe(-109_900) // − 99 de Uber − 1.000 de aplicação
    for (const name of ['Nubank', 'Itaú', 'Inter']) await expect(row(page, name)).toContainText(brl(byName(name)))
    const totalCard = page.getByText('Saldo hoje', { exact: true }).locator('..')
    await expect(totalCard).toContainText(brl(total))
    await expect(totalCard).toContainText(`Com os lançamentos futuros: ${brl(total - 70_000)}`)
    // Junção: o Itaú vai para o Nubank, e o total não muda.
    await openMenu(page, 'Itaú', 'Excluir')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(row(page, 'Nubank')).toContainText(brl(byName('Nubank') + byName('Itaú')))
    await expect(totalCard).toContainText(brl(total))
    // O Início mostra o mesmo total.
    await page.goto('/')
    await expect(page.getByRole('region', { name: 'Saldo nos bancos' })).toContainText(brl(total))
  })

  test('edição aberta aqui e junção no mesmo banco na outra aba: salvar o nome não desfaz a junção', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    const totalCard = page.getByText('Saldo hoje', { exact: true }).locator('..')
    const before = (await totalCard.textContent())!
    await row(page, 'Itaú').locator('button').first().click()
    // Na outra aba, o Nubank (principal, saldo inicial de R$ 4.500) vai para o Itaú.
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/banks')
    await other.getByRole('button', { name: 'Mais opções de Nubank' }).click()
    await other.getByRole('menuitem', { name: 'Excluir' }).click()
    await other.getByRole('alertdialog').getByRole('button', { name: 'Mover lançamentos para' }).click()
    await other.getByRole('option', { name: 'Itaú' }).click()
    await other.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect.poll(async () => (await apiData(page)).banks.some((b) => b.name === 'Nubank')).toBe(false)
    await expect(row(page, 'Nubank')).toHaveCount(0)
    // Aqui, a folha aberta antes só muda o nome.
    await page.locator('#bank-name').fill('Itaú PF')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    // Antes, a folha gravava o saldo inicial e o principal de quando abriu: R$ 4.500 sumiam do
    // saldo total e o cofre ficava sem principal.
    await expect
      .poll(async () => {
        const itau = (await apiData(page)).banks.find((b) => b.name === 'Itaú PF')
        return itau && { initialBalance: itau.initialBalance, isPrimary: itau.isPrimary }
      })
      .toEqual({ initialBalance: 470_000, isPrimary: true })
    await expect(totalCard).toHaveText(before)
  })

  test('banco excluído em outra aba com a folha aberta aqui: avisa "Não encontrado" e fecha; a pergunta de excluir também', async ({ page, context }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/banks')
    const removeThere = async (name: string) => {
      const show = other.getByRole('button', { name: /Mostrar .* sem uso/ })
      if (await show.count()) await show.click()
      await other.getByRole('button', { name: `Mais opções de ${name}` }).click()
      await other.getByRole('menuitem', { name: 'Excluir' }).click()
      await other.getByRole('alertdialog').getByRole('button', { name: 'Excluir', exact: true }).click()
      await expect.poll(async () => (await apiData(page)).banks.some((b) => b.name === name)).toBe(false)
    }
    // A folha de edição, com algo digitado e o "Descartar?" aberto.
    await page.getByRole('button', { name: /Mostrar .* sem uso/ }).click()
    await row(page, 'Safra').locator('button').first().click()
    await page.locator('#bank-name').fill('Safra PJ')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Safra')
    // Antes, a folha ficava e Salvar dizia "Não deu para salvar. Confira os campos.".
    await expect(toast(page, 'Não encontrado')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect((await apiData(page)).banks.some((b) => b.name.startsWith('Safra'))).toBe(false)
    // A pergunta "Excluir…?" aberta aqui também fecha (antes, confirmar dizia "Algo deu errado").
    await openMenu(page, 'Banco BV', 'Excluir')
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Banco BV')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(toast(page, 'Não encontrado').first()).toBeVisible()
    // "Excluir" pela folha, e a outra aba exclui antes: a folha e a pergunta fecham com um aviso só.
    for (const t of await page.locator('[data-toaster] > div').all()) await t.getByRole('button', { name: /Fechar/ }).click().catch(() => {})
    await expect(toast(page, 'Não encontrado')).toHaveCount(0, { timeout: 15_000 })
    await row(page, 'Sicredi').locator('button').first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Sicredi')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(toast(page, 'Não encontrado')).toHaveCount(1)
  })

  test('folha: clique duplo em Salvar grava uma vez; o código colado fica só com os dígitos; o "-" antes dos números deixa o saldo inicial negativo', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    await row(page, 'Itaú').locator('button').first().click()
    await page.locator('#bank-name').fill('Itaú Personnalité')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).dblclick()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Antes: "Banco salvo" duas vezes, e o banco gravado duas vezes.
    await expect(toast(page, 'Banco salvo')).toHaveCount(1)
    await page.getByRole('button', { name: 'Novo banco' }).first().click()
    const code = page.locator('#bank-code')
    // Colado de um extrato ou de uma mensagem. Antes, o limite de 3 caracteres cortava o texto antes
    // de tirar o que não é dígito: " 341" virava "34" ("034" ao sair) e "Banco 033" ficava vazio.
    for (const [pasted, kept] of [[' 341', '341'], ['Banco 033', '033'], ['341-7', '341'], ['\u200b260', '260']]) {
      await code.fill('')
      await code.focus()
      await page.keyboard.insertText(pasted)
      await expect(code, JSON.stringify(pasted)).toHaveValue(kept)
    }
    await code.fill('')
    await code.focus()
    await page.keyboard.type('12345')
    await expect(code).toHaveValue('123')
    // Saldo inicial negativo com o "-" antes dos números (antes, o sinal se perdia: R$ 1.234,56).
    await page.locator('#bank-name').fill('Conta Garantida')
    await page.locator('#bank-initial').click()
    await page.keyboard.type('-123456')
    await expect(page.locator('#bank-initial')).toHaveValue(/^−R\$\s1\.234,56$/)
    await page.keyboard.type('-')
    await expect(page.locator('#bank-initial')).toHaveValue(/^R\$\s1\.234,56$/)
    await page.keyboard.type('-')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.name === 'Conta Garantida')?.initialBalance).toBe(-123_456)
  })

  test('saldo inicial: com tudo selecionado, "-123456" troca pelo negativo; o "-" do teclado do celular também vale', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    await row(page, 'Itaú').locator('button').first().click()
    const field = page.locator('#bank-initial')
    await expect(field).toHaveValue(/^R\$\s200,00$/)
    // Antes, o "-" invertia o valor selecionado e os dígitos entravam depois dele: −R$ 200.001.234,56.
    await field.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('-123456')
    await expect(field).toHaveValue(/^−R\$\s1\.234,56$/)
    // Partindo de um negativo, o mesmo (antes, −R$ 0,05 virava R$ 51.234,56).
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('-5')
    await expect(field).toHaveValue(/^−R\$\s0,05$/)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('-123456')
    await expect(field).toHaveValue(/^−R\$\s1\.234,56$/)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('+7')
    await expect(field).toHaveValue(/^R\$\s0,07$/)
    // Teclado do celular e preenchimento automático: o texto chega sem a tecla (antes, o "-" se perdia).
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.insertText('-')
    await expect(field).toHaveValue(/^−R\$\s0,00$/)
    for (const digit of '123456') await page.keyboard.insertText(digit)
    await expect(field).toHaveValue(/^−R\$\s1\.234,56$/)
    await page.keyboard.insertText('-')
    await expect(field).toHaveValue(/^R\$\s1\.234,56$/)
    await field.fill('-98765')
    await expect(field).toHaveValue(/^−R\$\s987,65$/)
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.name === 'Itaú')?.initialBalance).toBe(-98_765)
    // Zero com o "-" ("−R$ 0,00" no campo): gravado, é zero, e a folha reaberta não mostra o sinal.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await row(page, 'Itaú').locator('button').first().click()
    await field.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('-')
    await expect(field).toHaveValue(/^−R\$\s0,00$/)
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.name === 'Itaú')?.initialBalance).toBe(0)
    await row(page, 'Itaú').locator('button').first().click()
    await expect(field).toHaveValue(/^R\$\s0,00$/)
  })

  test('nome com emoji: o avatar mostra a letra (ou o emoji inteiro), nunca "�"; colar "−R$ 50,00" no saldo inicial fica negativo', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/banks')
    for (const [name, avatar] of [['🐷 Porquinho', 'P'], ['Poupança 💰', 'P'], ['💰', '💰']]) {
      await page.getByRole('button', { name: 'Novo banco' }).first().click()
      await page.locator('#bank-name').fill(name)
      if (name === '🐷 Porquinho') {
        // O Lume escreve o negativo com o sinal de menos tipográfico; colado, continua negativo.
        await page.evaluate(() => navigator.clipboard.writeText('−R$ 50,00'))
        await page.locator('#bank-initial').click()
        await page.keyboard.press('ControlOrMeta+v')
        await expect(page.locator('#bank-initial')).toHaveValue(/^−R\$\s50,00$/)
      }
      await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const show = page.getByRole('button', { name: /Mostrar .* sem uso/ })
      if (await show.count()) await show.click()
      // Antes: "�P", "P�" e "�" (metade do emoji).
      await expect(row(page, name).locator('button > span').first(), name).toHaveText(avatar)
    }
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.name === '🐷 Porquinho')?.initialBalance).toBe(-5000)
  })

  test('teclado: "Limpar busca" e "Adicionar a Carteira" somem com o clique, e o foco vai para a lista', async ({ page }) => {
    const today = await browserToday(page)
    const s = vault(today)
    await createVault(page, { data: { ...s, banks: s.banks.filter((b) => b.kind !== 'cash') } })
    await page.goto('/#/banks')
    await page.getByRole('searchbox').fill('zzz')
    await page.locator('#main').getByRole('button', { name: 'Limpar busca' }).last().press('Enter')
    // Antes, o foco ia para o corpo da página.
    await expect(row(page, 'Nubank').locator('button').first()).toBeFocused()
    await page.getByRole('button', { name: 'Adicionar a Carteira' }).press('Enter')
    await expect(row(page, 'Carteira').locator('button').first()).toBeFocused()
  })

  test('junção que passaria do teto do saldo inicial: diz o motivo e a pergunta fica para escolher outro banco', async ({ page }) => {
    const today = await browserToday(page)
    const s = vault(today)
    const banks = s.banks.map((b) => (b.name === 'Nubank' || b.name === 'Itaú' ? { ...b, initialBalance: 9_000_000_000_000 } : b))
    await createVault(page, { data: { ...s, banks } })
    await page.goto('/#/banks')
    await openMenu(page, 'Itaú', 'Excluir')
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    // Antes: "Algo deu errado. Tente de novo." e a pergunta fechava.
    await expect(toast(page, /^O saldo inicial de Nubank passaria do valor máximo \(R\$\s99\.999\.999\.999,99\)\. Escolha outro banco\.$/)).toBeVisible()
    await expect(dialog).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
    await page.getByRole('option', { name: 'Inter' }).click()
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(row(page, 'Itaú')).toHaveCount(0)
    await expect.poll(async () => (await apiData(page)).banks.find((b) => b.name === 'Inter')?.initialBalance).toBe(9_000_000_000_000)
  })

  test('"Adicionar a Carteira" com 500 bancos: o aviso do limite, como na folha', async ({ page }) => {
    const today = await browserToday(page)
    const s = vault(today)
    const others = s.banks.filter((b) => b.kind !== 'cash')
    const extra = Array.from({ length: 500 - others.length }, (_, i) => ({ ...others[1], id: crypto.randomUUID(), name: `Conta ${i + 1}`, isPrimary: false, initialBalance: 0 }))
    await createVault(page, { data: { ...s, banks: [...others, ...extra] } })
    await page.goto('/#/banks')
    await page.getByRole('button', { name: 'Adicionar a Carteira' }).click()
    // Antes: "Não deu para salvar. Confira os campos."
    await expect(toast(page, 'O cofre chegou ao limite de 500 bancos.')).toBeVisible()
    // A despesa em dinheiro oferece a mesma Carteira, com o mesmo aviso.
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('radio', { name: 'Dinheiro' }).click()
    await sheet.getByTestId('entry-wallet-hint').getByRole('button', { name: 'Adicionar a Carteira' }).click()
    await expect(toast(page, 'O cofre chegou ao limite de 500 bancos.')).toHaveCount(2)
    await expect(toast(page, 'Não deu para salvar')).toHaveCount(0)
  })

  test('celular: o nome do banco fica inteiro e o saldo desce de linha quando falta espaço; o "Saldo hoje" cabe (320 a 390 px)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    let s = vault(today)
    const rename: Record<string, string> = { Caixa: 'Caixa Econômica Federal', 'Banco BV': 'Cooperativa de Crédito Raízes do Sul' }
    s = { ...s, banks: s.banks.map((b) => (rename[b.name] ? { ...b, name: rename[b.name] } : b)) }
    const id = (name: string) => s.banks.find((b) => b.name === name)!.id
    const salary = s.transactions.find((t) => t.kind === 'income')!
    const income = (name: string, amount: number) => ({ ...salary, id: `${name}-in`, bankId: id(name), amount })
    s = {
      ...s,
      transactions: [
        ...s.transactions,
        income('Caixa Econômica Federal', 12_345_678),
        income('Cooperativa de Crédito Raízes do Sul', 12_345_678),
        income('Banco do Brasil', 9_999_999_999_999),
        income('Inter', 9_999_999_999_999),
      ],
    }
    await createVault(page, { data: s })
    await page.goto('/#/banks')
    await expect(row(page, 'Nubank')).toBeVisible()
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 800 })
      // Antes, a 320 px: "N…", "Ban co…" e, no teto, o saldo por cima do "…" e o "Saldo hoje" fora da tela.
      const problems = () =>
        page.evaluate(() => {
          const out: string[] = []
          for (const li of document.querySelectorAll<HTMLElement>('#main ul > li')) {
            const [button, menu] = li.querySelectorAll<HTMLElement>(':scope > button')
            const avatar = button.firstElementChild!.getBoundingClientRect()
            const name = button.querySelector<HTMLElement>(':scope > span span span')!
            const amount = button.lastElementChild!.getBoundingClientRect()
            if (name.scrollWidth > name.clientWidth + 1 || name.scrollHeight > name.clientHeight + 1) out.push(`"${name.textContent}" cortado`)
            // A linha de baixo (no celular, só o uso: "3 lançamentos") também inteira.
            const usage = name.parentElement!.nextElementSibling as HTMLElement
            if (usage.scrollWidth > usage.clientWidth + 1) out.push(`uso de "${name.textContent}" cortado`)
            if (name.getBoundingClientRect().left < avatar.right) out.push(`"${name.textContent}" embaixo do avatar`)
            if (amount.right > menu.getBoundingClientRect().left) out.push(`saldo de "${name.textContent}" por cima do menu`)
          }
          const value = [...document.querySelectorAll('#main p')].find((p) => p.textContent === 'Saldo hoje')!.parentElement!.querySelector('.tabular')!
          const range = document.createRange()
          range.selectNodeContents(value)
          if (range.getBoundingClientRect().right > window.innerWidth - 16) out.push('"Saldo hoje" fora da tela')
          return out
        })
      await expect.poll(problems, { message: `${width} px` }).toEqual([])
      // Um nome curto, com um saldo comum, continua com o saldo ao lado (a 360 e 320 px, com o uso
      // "3 lançamentos" inteiro embaixo do nome, o saldo de R$ 9.380,00 não cabe e desce).
      // Nome e saldo medidos de uma vez só, no mesmo quadro: logo depois da troca de tamanho a lista
      // ainda desce uns 35 px, e duas medidas separadas pegavam o nome antes e o saldo depois disso.
      if (width >= 390) {
        const sameLine = () =>
          row(page, 'Nubank').evaluate((li) => {
            const box = (test: (text: string) => boolean) => {
              const found = [...li.querySelectorAll<HTMLElement>('*')].filter((el) => test(el.textContent ?? ''))
              return found[found.length - 1].getBoundingClientRect()
            }
            const name = box((text) => text === 'Nubank')
            const value = box((text) => /^R\$\s9\.380,00$/.test(text))
            return value.top < name.bottom
          })
        await expect.poll(sameLine, { message: `${width} px` }).toBe(true)
      }
    }
  })

  test('sem nenhum banco: só o aviso e o "Novo banco", sem a busca', async ({ page }) => {
    const s = createSeedData()
    await createVault(page, { data: { ...s, banks: [] } })
    await page.goto('/#/banks')
    await expect(page.getByText('Nenhum banco cadastrado.')).toBeVisible()
    await expect(page.getByPlaceholder('Buscar banco')).toHaveCount(0)
    await page.locator('#main').getByRole('button', { name: 'Novo banco' }).last().click()
    await expect(page.locator('#bank-name')).toBeFocused()
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste e alvos (${theme === 'dark' ? 'escuro' : 'claro'}): saldo zero, menu de cada banco e "Mostrar sem uso"`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const today = await browserToday(page)
      const s = vault(today)
      // Um banco em uso com saldo zero.
      const c6 = s.banks.find((b) => b.name === 'C6 Bank')!
      const data: DataState = {
        ...s,
        transactions: [
          ...s.transactions,
          { ...s.transactions[0], id: 'c6-in', bankId: c6.id, kind: 'income', amount: 5_000, counterparty: 'Pix' },
          { ...s.transactions[1], id: 'c6-out', bankId: c6.id, kind: 'expense', amount: 5_000, counterparty: 'Pix' },
        ],
      }
      await createVault(page, { data, settings: { theme } })
      await page.goto('/#/banks')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      const ratio = (locator: ReturnType<Page['locator']>, prop: 'color' = 'color') =>
        locator.evaluate((el, p) => {
          const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
          const lum = ([r, g, bb]: number[]) =>
            [r, g, bb].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0)
          let bg = [0, 0, 0, 0]
          for (let n: Element | null = el; n && bg[3] < 1; n = n.parentElement) {
            const c = rgb(getComputedStyle(n).backgroundColor)
            if ((c[3] ?? 1) > 0 && c.length >= 3) bg = [c[0], c[1], c[2], c[3] ?? 1]
          }
          if (bg[3] === 0) bg = rgb(getComputedStyle(document.body).backgroundColor)
          const fg = rgb(getComputedStyle(el)[p])
          const a = fg[3] ?? 1
          const mixed = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a))
          const [hi, lo] = [lum(mixed), lum(bg)].sort((x, y) => y - x)
          return (hi + 0.05) / (lo + 0.05)
        }, prop)
      await expect.poll(() => ratio(row(page, 'C6 Bank').getByText('R$ 0,00'))).toBeGreaterThanOrEqual(4.5)
      // O ícone do menu é o único sinal do botão: pelo menos 3:1 (WCAG 1.4.11).
      const menu = row(page, 'Nubank').getByRole('button', { name: 'Mais opções de Nubank' })
      await expect.poll(() => ratio(menu)).toBeGreaterThanOrEqual(3)
      // Cada menu diz de qual banco é.
      await expect(page.getByRole('button', { name: /^Mais opções de / })).toHaveCount(await page.locator('#main li').count())
      const toggle = page.getByRole('button', { name: /bancos sem uso/ })
      expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
    })
  }
})
