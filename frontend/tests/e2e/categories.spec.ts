// Categorias: total do mês e aba de receitas no endereço; cadastro (grade de ícones, teclado,
// nomes traduzidos, nome repetido, descartar); tipo travado; exclusão com "Outras despesas"
// sugerida e o "Desfazer" dela; outra janela usando ou excluindo uma categoria; "Ver lançamentos";
// backup de versão anterior; celular, contraste e a veracidade dos totais do mês.

import type { Page } from '@playwright/test'
import { createSeedData, saveReport, saveTransaction } from '../../src/data/model'
import type { DataState, Transaction } from '../../src/data/types'
import { createVault, expect, mockApi, test } from './fixtures'
import { addDays, monthOf } from '../../src/lib/dates'

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

const card = (page: Page, name: string) => page.locator('#main li').filter({ has: page.getByText(name, { exact: true }) })

async function openMenu(page: Page, name: string, item: string) {
  await card(page, name).getByRole('button', { name: 'Mais opções' }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function data(page: Page): Promise<DataState> {
  const today = await browserToday(page)
  let s = createSeedData()
  const bank = s.banks.find((b) => b.name === 'Nubank')!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (key: string, amount: number, who: string, kind: 'expense' | 'income' = 'expense') => {
    ;[s] = saveTransaction(s, { kind, amount, date: today, bankId: bank, categoryId: cat(key), counterparty: who })
  }
  add('groceries', 12000, 'Zaffari')
  add('groceries', 4590, 'Padaria')
  add('salary', 500000, 'Salário', 'income')
  ;[s] = saveReport(s, { name: 'Só mercado', filters: { kinds: [], categoryIds: [cat('groceries')], bankIds: [] }, groupBy: 'month' })
  return s
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('com lançamentos no mês', () => {
  test.beforeEach(async ({ page }) => {
    await createVault(page, { data: await data(page) })
    await page.goto('/#/categories')
  })

  test('total do mês em cada categoria; a aba de receitas fica no endereço', async ({ page }) => {
    await expect(card(page, 'Mercado')).toContainText('2 lançamentos')
    await expect(card(page, 'Mercado')).toContainText('R$ 165,90')
    await expect(card(page, 'Outras despesas')).toContainText('Sem lançamentos')
    // "Outras despesas" fica no fim da lista.
    await expect(page.locator('#main li').last()).toContainText('Outras despesas')

    await page.getByRole('radio', { name: 'Receitas' }).click()
    await expect(page).toHaveURL(/#\/categories\?kind=income/)
    await expect(card(page, 'Salário')).toContainText('R$ 5.000,00')
    await page.reload()
    await expect(page.getByRole('radio', { name: 'Receitas' })).toHaveAttribute('aria-checked', 'true')
    await expect(card(page, 'Salário')).toBeVisible()
  })

  test('cadastro: grade de ícones em várias colunas, teclado, nome repetido e descartar', async ({ page }) => {
    await page.getByRole('button', { name: 'Nova categoria' }).first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('#cat-name')).toBeFocused()

    const icons = sheet.getByRole('radiogroup', { name: 'Ícone' })
    // Mede com a folha parada (subindo, os dois ícones são medidos em momentos diferentes)
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    const first = await icons.getByRole('radio').nth(0).boundingBox()
    const second = await icons.getByRole('radio').nth(1).boundingBox()
    expect(second!.y).toBe(first!.y) // lado a lado, não uma coluna só
    expect(second!.x).toBeGreaterThan(first!.x)
    // Um só ponto de parada no Tab; as setas trocam o ícone.
    await expect(icons.locator('[tabindex="0"]')).toHaveCount(1)
    await icons.getByRole('radio', { name: 'Etiqueta' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(icons.getByRole('radio', { name: 'Chave', exact: true })).toHaveAttribute('aria-checked', 'true')
    await expect(icons.getByRole('radio', { name: 'Chave', exact: true })).toBeFocused()
    await expect(sheet.getByRole('radiogroup', { name: 'Cor' }).getByRole('radio', { name: 'Azul', exact: true })).toBeVisible()

    // "Groceries" é o nome em inglês de "Mercado": repetido.
    await sheet.locator('#cat-name').fill('Groceries')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Já existe uma categoria desse tipo com esse nome.')).toBeVisible()
    await expect(sheet.locator('#cat-name')).toBeFocused()

    await sheet.locator('#cat-name').fill('Academia')
    await icons.getByRole('radio', { name: 'Haltere' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByText('Categoria salva')).toBeVisible()
    await expect(card(page, 'Academia')).toBeVisible()

    await page.getByRole('button', { name: 'Nova categoria' }).first().click()
    await sheet.locator('#cat-name').fill('Rascunho')
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByRole('heading', { name: 'Descartar esta categoria?' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(card(page, 'Rascunho')).toHaveCount(0)
  })

  test('tipo travado de verdade quando a categoria já tem lançamentos', async ({ page }) => {
    await card(page, 'Mercado').getByRole('button').first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('Já tem lançamentos: o tipo não pode mudar.')).toBeVisible()
    await expect(sheet.getByRole('radio', { name: 'Receita', exact: true })).toBeDisabled()
    await expect(sheet.getByRole('radio', { name: 'Despesa', exact: true })).toBeDisabled()
    // Nem pelo teclado.
    await sheet.getByRole('radiogroup', { name: 'Tipo' }).dispatchEvent('keydown', { key: 'ArrowRight' })
    await expect(sheet.getByRole('radio', { name: 'Despesa', exact: true })).toHaveAttribute('aria-checked', 'true')
  })

  test('excluir: "Outras despesas" sugerida, relatório salvo segue a escolhida, Desfazer', async ({ page }) => {
    await openMenu(page, 'Mercado', 'Excluir')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('2 lançamentos usam esta categoria. Escolha outra para eles.')
    await expect(dialog.getByRole('button', { name: 'Mover lançamentos para' })).toContainText('Outras despesas')
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(page.getByText('Categoria Mercado excluída. 2 lançamentos foram para Outras despesas.')).toBeVisible()
    await expect(card(page, 'Mercado')).toHaveCount(0)
    await expect(card(page, 'Outras despesas')).toContainText('R$ 165,90')

    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
    const other = saved.data.categories.find((c) => c.nameKey === 'other_expense')!
    expect(saved.data.reports[0].filters.categoryIds).toEqual([other.id])
    expect(saved.data.transactions.filter((t) => t.kind === 'expense').every((t) => t.categoryId === other.id)).toBe(true)

    await page.getByRole('button', { name: 'Desfazer' }).click()
    await expect(card(page, 'Mercado')).toContainText('2 lançamentos')
  })

  test('celular: os cartões cabem na tela, com o menu à vista', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(card(page, 'Mercado')).toBeVisible()
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
    const menu = await card(page, 'Mercado').getByRole('button', { name: 'Mais opções' }).boundingBox()
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(390)
  })

  test('"Ver lançamentos" abre a lista filtrada pela categoria', async ({ page }) => {
    await openMenu(page, 'Mercado', 'Ver lançamentos')
    await expect(page).toHaveURL(/#\/transactions\?.*category=/)
    await expect(page.locator('#filter-category')).toContainText('Mercado')
    await expect(page.getByText('Zaffari')).toBeVisible()
    await expect(page.getByText('Salário')).toHaveCount(0)
  })
})

test('única categoria do tipo com lançamentos: explica que é preciso outra antes', async ({ page }) => {
  const s = await data(page)
  const salary = s.categories.find((c) => c.nameKey === 'salary')!
  await createVault(page, { data: { ...s, categories: s.categories.filter((c) => c.kind === 'expense' || c.id === salary.id) } })
  await page.goto('/#/categories?kind=income')
  await openMenu(page, 'Salário', 'Excluir')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('não há outra do mesmo tipo para recebê-lo')
  await expect(dialog.getByRole('button', { name: 'Mover e excluir' })).toBeDisabled()
})

test('restaurar backup de versão anterior: volta como era, sem ser recusado ao gravar', async ({ page }) => {
  const s = await data(page)
  // O que versões anteriores gravavam e os formulários de hoje não aceitariam: código de banco
  // com 1 dígito, bancos e categorias com o mesmo nome.
  const nubank = s.banks.find((b) => b.name === 'Nubank')!
  const legacy: DataState = {
    ...s,
    banks: [...s.banks.map((b) => (b.id === nubank.id ? { ...b, code: '1' } : b)), { ...nubank, id: 'legado-banco', name: 'nubank', isPrimary: false }],
    categories: [
      ...s.categories,
      { id: 'legado-1', kind: 'expense', name: 'Academia', icon: 'dumbbell', color: '#FF453A', createdAt: s.banks[0].createdAt, updatedAt: s.banks[0].createdAt },
      { id: 'legado-2', kind: 'expense', name: 'academia', icon: 'dumbbell', color: '#FF453A', createdAt: s.banks[0].createdAt, updatedAt: s.banks[0].createdAt },
    ],
  }
  await createVault(page, {})
  await page.goto('/#/settings')
  const file = JSON.stringify({ app: 'lume', format: 1, exportedAt: '2026-06-01T10:00:00.000Z', data: legacy })
  await page.locator('input[type=file]').setInputFiles({ name: 'antigo.json', mimeType: 'application/json', buffer: Buffer.from(file) })
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restaurar backup' }).click()
  await expect(page.getByText('Backup restaurado')).toBeVisible()
  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  await expect(page.getByText('Não deu para salvar a última alteração.', { exact: false })).toHaveCount(0)
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
  expect(saved.data.banks.find((b) => b.id === nubank.id)!.code).toBe('1')
  expect(saved.data.banks.some((b) => b.id === 'legado-banco')).toBe(true)
  expect(saved.data.categories.filter((c) => c.id.startsWith('legado-'))).toHaveLength(2)
})

test.describe('Categorias: desfazer, duas janelas e totais', () => {


  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })

  async function openMenu(page: Page, name: string, item: string) {
    await card(page, name).getByRole('button', { name: `Mais opções de ${name}` }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }

  async function api(page: Page): Promise<{ data: DataState; revision: number }> {
    return (await (await page.request.get('/api/vault/data')).json()) as { data: DataState; revision: number }
  }

  /** Cofre do começo do zero com despesas em Mercado, Transporte e Lazer, e um salário. */
  function vault(today: string) {
    let s = createSeedData()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    const add = (key: string, amount: number, who: string, date = today, kind: 'expense' | 'income' = 'expense') => {
      ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank, categoryId: cat(key), counterparty: who })
    }
    add('groceries', 12_000, 'Zaffari')
    add('groceries', 4_590, 'Padaria')
    add('transport', 2_640, 'Uber')
    add('leisure', 8_000, 'Cinema')
    add('groceries', 30_000, 'Atacado', addDays(today, -40)) // mês passado: fora do total do mês
    add('salary', 500_000, 'Salário', today, 'income')
    return s
  }

  test('duas exclusões seguidas: cada "Desfazer" traz a sua categoria, com os lançamentos dela', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    const before = (await api(page)).data
    const groceries = before.categories.find((c) => c.nameKey === 'groceries')!
    await openMenu(page, 'Mercado', 'Excluir')
    // O aviso termina de abrir antes do clique: fechado no meio da animação de entrada, ele ficava aberto.
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Categoria Mercado excluída')).toBeVisible()
    await openMenu(page, 'Transporte', 'Excluir')
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Categoria Transporte excluída')).toBeVisible()
    // O "Desfazer" do primeiro aviso: volta Mercado; Transporte continua excluída.
    // Desfaz a exclusão de Mercado, e não a de Transporte.
    await toast(page, 'Categoria Mercado excluída').hover()
    await toast(page, 'Categoria Mercado excluída').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Mercado voltou para a lista.')).toBeVisible()
    await expect(card(page, 'Mercado')).toContainText('3 lançamentos')
    await expect(card(page, 'Transporte')).toHaveCount(0)
    await expect
      .poll(async () => {
        const d = (await api(page)).data
        return {
          mine: d.transactions.filter((t) => t.categoryId === groceries.id).map((t) => t.counterparty).sort(),
          transport: d.categories.some((c) => c.nameKey === 'transport'),
        }
      })
      .toEqual({ mine: ['Atacado', 'Padaria', 'Zaffari'], transport: false })
  })

  test('"Desfazer" depois de outra alteração: a categoria volta e a outra alteração fica', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    await openMenu(page, 'Lazer', 'Excluir')
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(toast(page, 'Categoria Lazer excluída')).toBeVisible()
    // Outra alteração no meio (Pets muda de nome): o "Desfazer" continua valendo.
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await card(page, 'Pets').locator('button').first().click()
    await page.locator('#cat-name').fill('Bichos')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await toast(page, 'Categoria Lazer excluída').hover()
    await toast(page, 'Categoria Lazer excluída').getByRole('button', { name: 'Desfazer' }).click()
    await expect(card(page, 'Lazer')).toContainText('1 lançamento')
    await expect(card(page, 'Bichos')).toBeVisible()
  })

  test('outra janela usa a categoria que esta exclui: a exclusão é cancelada e nada se perde', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    // Esta janela não ouve a outra (como quando o aviso entre abas não chega a tempo).
    await page.addInitScript(() => {
      delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await page.goto('/#/categories')
    // A outra janela grava um lançamento novo em Transporte.
    const { data, revision } = await api(page)
    const transport = data.categories.find((c) => c.nameKey === 'transport')!
    const extra: Transaction = { ...data.transactions.find((t) => t.counterparty === 'Uber')!, id: 'outra-janela', counterparty: '99 Táxi' }
    const sent = await page.request.post('/api/vault/changes', { headers: { 'X-App-Request': '1' }, data: { base_revision: revision, upserts: { transactions: [extra] } } })
    expect(sent.status()).toBe(200)
    // Aqui, Transporte (com o Uber) vai para Outras despesas.
    await openMenu(page, 'Transporte', 'Excluir')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(page.getByText('Outra janela mudou os dados', { exact: false })).toBeVisible()
    // O Uber vai para Outras despesas e Transporte fica, com o 99 Táxi (que não pode apontar para
    // uma categoria excluída).
    await expect
      .poll(async () => {
        const d = (await api(page)).data
        const other = d.categories.find((c) => c.nameKey === 'other_expense')!
        return {
          transport: d.categories.some((c) => c.id === transport.id),
          uber: d.transactions.find((t) => t.counterparty === 'Uber')!.categoryId === other.id,
          taxi: d.transactions.find((t) => t.counterparty === '99 Táxi')!.categoryId === transport.id,
        }
      })
      .toEqual({ transport: true, uber: true, taxi: true })
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
    await expect(card(page, 'Transporte')).toContainText('1 lançamento')
  })

  test('outra janela exclui a categoria em que esta lança: o lançamento não se perde', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.addInitScript(() => {
      delete (window as { BroadcastChannel?: unknown }).BroadcastChannel
    })
    await page.goto('/#/categories')
    // A outra janela exclui Pets (sem lançamentos).
    const { data, revision } = await api(page)
    const pets = data.categories.find((c) => c.nameKey === 'pets')!
    const sent = await page.request.post('/api/vault/changes', { headers: { 'X-App-Request': '1' }, data: { base_revision: revision, deletes: { categories: [pets.id] } } })
    expect(sent.status()).toBe(200)
    // Aqui, um lançamento novo em Pets.
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await sheet.locator('#entry-amount').click()
    await page.keyboard.type('8990')
    await sheet.locator('#entry-counterparty').fill('Ração')
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Pets', exact: true }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByText('Outra janela mudou os dados', { exact: false })).toBeVisible()
    // A ração fica, sem recusa do servidor.
    await expect
      .poll(async () => {
        const d = (await api(page)).data
        const tx = d.transactions.find((t) => t.counterparty === 'Ração')
        return { saved: Boolean(tx), pets: d.categories.some((c) => c.id === pets.id && c.id === tx?.categoryId) }
      })
      .toEqual({ saved: true, pets: true })
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
  })

  test('celular: nome longo em duas linhas, nada passando da tela', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const today = await browserToday(page)
    let s = vault(today)
    const restaurants = s.categories.find((c) => c.nameKey === 'restaurants')!
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 36_352, date: today, bankId: s.banks[0].id, categoryId: restaurants.id, counterparty: 'iFood' })
    await createVault(page, { data: s })
    await page.goto('/#/categories')
    const name = card(page, 'Restaurantes e delivery').getByText('Restaurantes e delivery', { exact: true })
    // "Restaurantes e delivery" inteiro, em até duas linhas.
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('categoria excluída em outra aba com a folha aberta aqui: avisa "Não encontrado" e fecha; a pergunta de excluir também', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/categories')
    const removeThere = async (name: string) => {
      await other.getByRole('button', { name: `Mais opções de ${name}` }).click()
      await other.getByRole('menuitem', { name: 'Excluir' }).click()
      await other.getByRole('alertdialog').getByRole('button', { name: 'Excluir', exact: true }).click()
      await expect(card(other, name)).toHaveCount(0)
      // O aviso entre as abas chegou aqui.
      await expect(card(page, name)).toHaveCount(0)
    }
    // A folha de edição, com algo digitado e o "Descartar?" aberto.
    await card(page, 'Pets').locator('button').first().click()
    await page.locator('#cat-name').fill('Bichos')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Pets')
    // Antes, a folha ficava e Salvar dizia "Não deu para salvar. Confira os campos.".
    await expect(toast(page, 'Não encontrado')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect((await api(page)).data.categories.some((c) => c.name === 'Bichos')).toBe(false)
    // A pergunta "Excluir…?" aberta aqui também fecha (antes, confirmar dizia "Algo deu errado").
    await openMenu(page, 'Viagens', 'Excluir')
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Viagens')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(toast(page, 'Não encontrado').first()).toBeVisible()
    // "Excluir" pela folha, e a outra aba exclui antes: a folha e a pergunta fecham com um aviso só.
    for (const t of await page.locator('[data-toaster] > div').all()) await t.getByRole('button', { name: /Fechar/ }).click().catch(() => {})
    await expect(toast(page, 'Não encontrado')).toHaveCount(0, { timeout: 15_000 })
    await card(page, 'Educação').locator('button').first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(1)
    await removeThere('Educação')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(toast(page, 'Não encontrado')).toHaveCount(1)
  })

  test('folha: clique duplo em Salvar grava uma vez; com o tipo trocado aqui e um lançamento novo na outra aba, vale o tipo da categoria', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    await card(page, 'Pets').locator('button').first().click()
    await page.locator('#cat-name').fill('Bichos')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).dblclick()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Uma gravação só (antes, duas, com dois avisos "Categoria salva").
    await expect(toast(page, 'Categoria salva').first()).toBeVisible()
    await page.waitForTimeout(500)
    expect((await page.locator('[data-toaster] > div').allInnerTexts()).filter((text) => text.includes('Categoria salva'))).toHaveLength(1)
    // O tipo trocado para Receita aqui; a outra aba lança uma despesa em Bichos.
    await card(page, 'Bichos').locator('button').first().click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('radio', { name: 'Receita' }).click()
    await expect(sheet.getByRole('radio', { name: 'Receita' })).toHaveAttribute('aria-checked', 'true')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/transactions')
    await other.bringToFront()
    await expect(other.locator('#main')).toBeVisible()
    await other.keyboard.press('n')
    const entry = other.getByRole('dialog')
    await entry.locator('#entry-amount').click()
    await other.keyboard.type('8990')
    await entry.locator('#entry-counterparty').fill('Ração')
    await entry.locator('#entry-category').click()
    await other.getByRole('option', { name: 'Bichos', exact: true }).click()
    await entry.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(other.getByText('Despesa salva')).toBeVisible()
    await page.bringToFront()
    // O tipo trava e volta a Despesa (antes, ficava travado em Receita, e Salvar dizia "Não deu para salvar").
    await expect(sheet.getByText('Já tem lançamentos: o tipo não pode mudar.')).toBeVisible()
    await expect(sheet.getByRole('radio', { name: 'Despesa' })).toHaveAttribute('aria-checked', 'true')
    await sheet.locator('#cat-name').fill('Bichos de casa')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Não deu para salvar', { exact: false })).toHaveCount(0)
    await expect
      .poll(async () => (await api(page)).data.categories.find((c) => c.name === 'Bichos de casa')?.kind)
      .toBe('expense')
  })

  test('duas abas na mesma categoria: a edição grava só o que foi mudado nela, e o nome dado na outra fica', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    // Aqui, a folha de Pets aberta; na outra aba, Pets vira Bichos.
    await card(page, 'Pets').locator('button').first().click()
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/categories')
    await card(other, 'Pets').locator('button').first().click()
    await other.locator('#cat-name').fill('Bichos')
    await other.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(other.getByRole('dialog')).toHaveCount(0)
    await expect(card(page, 'Bichos')).toHaveCount(1)
    // Aqui, só a cor muda. Antes, o nome voltava a "Pets".
    const sheet = page.getByRole('dialog')
    const pets = (await api(page)).data.categories.find((c) => c.name === 'Bichos')!
    await sheet.getByRole('radiogroup', { name: 'Cor' }).locator('[role="radio"][aria-checked="false"]').nth(2).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect
      .poll(async () => {
        const c = (await api(page)).data.categories.find((x) => x.id === pets.id)!
        return { name: c.name, colorChanged: c.color !== pets.color }
      })
      .toEqual({ name: 'Bichos', colorChanged: true })
    await expect(card(page, 'Bichos')).toHaveCount(1)
    await expect(card(page, 'Pets')).toHaveCount(0)
  })

  test('exclusões em sequência: o "Desfazer" da primeira é recusado e nada muda; na ordem inversa, todas voltam', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    const moveAndDelete = async (name: string, to: string) => {
      await openMenu(page, name, 'Excluir')
      const dialog = page.getByRole('alertdialog')
      await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
      await page.getByRole('option', { name: to, exact: true }).click()
      await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(card(page, name)).toHaveCount(0)
    }
    const undo = async (name: string) => {
      await toast(page, `Categoria ${name} excluída`).hover()
      await toast(page, `Categoria ${name} excluída`).getByRole('button', { name: 'Desfazer' }).click()
    }
    const before = (await api(page)).data
    const where = async () => (await api(page)).data.transactions.map((t) => `${t.counterparty}:${t.categoryId}`).sort()
    // Na ordem inversa (Lazer, depois Mercado), as duas voltam com os seus lançamentos.
    // Três exclusões seguidas: o aviso da primeira continua na tela depois do "Desfazer" da terceira
    // (antes, o aviso que saía ainda contava no limite de três, e o da primeira sumia).
    await moveAndDelete('Mercado', 'Lazer')
    await moveAndDelete('Lazer', 'Transporte')
    await moveAndDelete('Transporte', 'Pets')
    await undo('Transporte')
    await expect(card(page, 'Transporte')).toBeVisible()
    await undo('Lazer')
    await expect(card(page, 'Lazer')).toBeVisible()
    await undo('Mercado')
    await expect(card(page, 'Mercado')).toContainText('3 lançamentos')
    await expect(card(page, 'Lazer')).toContainText('1 lançamento')
    await expect(card(page, 'Transporte')).toContainText('1 lançamento')
    await expect.poll(where).toEqual(before.transactions.map((t) => `${t.counterparty}:${t.categoryId}`).sort())
    // Na mesma ordem das exclusões, o "Desfazer" de Mercado é recusado e nada muda. Antes, Mercado
    // voltava vazia ("Mercado voltou para a lista.") e os lançamentos ficavam em Transporte.
    // Os avisos de antes saem da frente da lista de destino.
    for (const t of await page.locator('[data-toaster] > div').all()) await t.getByRole('button', { name: /Fechar/ }).click({ timeout: 1_000 }).catch(() => {})
    await expect(page.locator('[data-toaster] > div')).toHaveCount(0, { timeout: 20_000 })
    await moveAndDelete('Mercado', 'Lazer')
    await moveAndDelete('Lazer', 'Transporte')
    // O cofre é lido depois de a segunda exclusão ser gravada: a tela tira o cartão antes de gravar, e
    // no Windows carregado a leitura chegava antes, com os lançamentos ainda em Lazer.
    await expect.poll(async () => (await api(page)).data.categories.some((c) => c.nameKey === 'leisure')).toBe(false)
    const after = await where()
    await undo('Mercado')
    await expect(toast(page, 'Não deu para desfazer: os dados mudaram depois.')).toBeVisible()
    await expect(toast(page, 'Mercado voltou para a lista.')).toHaveCount(0)
    await expect(card(page, 'Mercado')).toHaveCount(0)
    await expect(card(page, 'Transporte')).toContainText('5 lançamentos')
    expect(await where()).toEqual(after)
  })

  test('celular e notebook: nome e uso inteiros, sem palavra partida, e o total do mês desce de linha só quando falta espaço (320 a 1920 px)', async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const today = await browserToday(page)
    let s = createSeedData()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    // Um total comum em cada categoria; um no teto; e um nome de 60 caracteres.
    for (const c of s.categories) {
      const amount = c.nameKey === 'health' ? 9_999_999_999_999 : 123_456
      ;[s] = saveTransaction(s, { kind: c.kind, amount, date: today, bankId: bank, categoryId: c.id, counterparty: 'Loja' })
    }
    const long = 'Lazer, viagens, passeios e cultura da família toda no ano todo'.slice(0, 60)
    s = { ...s, categories: s.categories.map((c) => (c.nameKey === 'leisure' ? { ...c, nameKey: undefined, name: long } : c)) }
    for (const language of ['pt', 'en', 'es'] as const) {
      await createVault(page, { data: s, settings: { language } })
      for (const width of [320, 360, 390, 414, 768, 1024, 1093, 1280, 1366, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/#/categories')
        await page.reload()
        await expect(page.locator('#main ul > li').first()).toBeVisible()
        // Antes, a 320 px e a 1280 px (três colunas estreitas), com R$ 1.234,56: "Assinat/uras",
        // "Cuidad/os pessoai/s" e "2 lança…"; no teto, uma letra por linha.
        const problems = await page.evaluate((longName) => {
          const out: string[] = []
          for (const li of document.querySelectorAll<HTMLElement>('#main ul > li')) {
            const button = li.querySelector<HTMLElement>(':scope > button')!
            const icon = button.firstElementChild!.getBoundingClientRect()
            const name = button.querySelector<HTMLElement>('.line-clamp-2')!
            const usage = name.nextElementSibling as HTMLElement
            const amount = button.querySelector<HTMLElement>(':scope > span:last-child')!
            const menu = li.querySelector<HTMLElement>('[aria-haspopup]')!
            const text = name.textContent ?? ''
            if (name.title !== text) out.push(`"${text}" sem o nome inteiro com o mouse em cima`)
            if (text !== longName && name.scrollHeight > name.clientHeight + 1) out.push(`"${text}" cortado`)
            // O de 60 caracteres: no máximo duas linhas, terminando em "…" quando não cabe (antes,
            // "block" anulava o corte e ele ocupava até quatro linhas).
            const lines = Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight))
            if (lines > 2) out.push(`"${text}" em ${lines} linhas`)
            const range = document.createRange()
            let i = 0
            for (const word of text.split(' ')) {
              range.setStart(name.firstChild!, i)
              range.setEnd(name.firstChild!, i + word.length)
              const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)))
              if (lines.size > 1) out.push(`"${word}" partido em "${text}"`)
              i += word.length + 1
            }
            if (usage.scrollWidth > usage.clientWidth + 1) out.push(`uso de "${text}" cortado`)
            if (name.getBoundingClientRect().left < icon.right) out.push(`"${text}" embaixo do ícone`)
            if (amount.getBoundingClientRect().right > menu.getBoundingClientRect().left) out.push(`total de "${text}" por cima do menu`)
          }
          if (document.documentElement.scrollWidth > window.innerWidth) out.push('rolagem lateral')
          return out
        }, long)
        expect(problems, `${language} ${width}px`).toEqual([])
        // Com um total comum, um nome curto fica com o total ao lado a partir de 360 px (a 1024 px, com
        // a barra lateral, as duas colunas são estreitas: em espanhol, "1234,56 €" desce por 3 px).
        if (width >= 360 && width !== 1024) {
          const short = { pt: 'Pets', en: 'Pets', es: 'Mascotas' }[language]
          const beside = await card(page, short).evaluate((li) => {
            const name = li.querySelector('.line-clamp-2')!.getBoundingClientRect()
            const amount = li.querySelector(':scope > button > span:last-child')!.getBoundingClientRect()
            return amount.top < name.bottom
          })
          expect(beside, `${language} ${width}px`).toBe(true)
        }
      }
    }
  })

  test('folha de edição no celular (320 a 414 px, três idiomas): os botões do rodapé e o tipo cabem', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const language of ['pt', 'en', 'es'] as const) {
      await createVault(page, { data: createSeedData(), settings: { language } })
      for (const width of [320, 360, 375, 390, 414]) {
        await page.setViewportSize({ width, height: 700 })
        await page.goto('/#/categories')
        await page.reload()
        await page.locator('#main ul > li').first().locator('button').first().click()
        await expect(page.locator('#cat-name')).toBeVisible()
        await expect(page.locator('[data-enter]')).toHaveCount(0)
        // Antes, a 320 px: "Salvar" até 331 px e, em espanhol, "Guard…"; "Despesa" e "Receita" passando
        // da borda dos botões do tipo.
        const problems = await page.evaluate((w) => {
          const out: string[] = []
          for (const b of document.querySelectorAll<HTMLElement>('[role="dialog"] button')) {
            const text = (b.textContent ?? '').trim()
            if (b.getBoundingClientRect().right > w) out.push(`"${text}" passa da tela`)
            if (text && b.scrollWidth > b.clientWidth + 1) out.push(`"${text}" cortado`)
          }
          return out
        }, width)
        expect(problems, `${language} ${width}px`).toEqual([])
        // Só o ícone no celular estreito, mas o nome continua para o leitor de tela.
        await expect(page.getByRole('dialog').getByRole('button', { name: { pt: 'Excluir', en: 'Delete', es: 'Eliminar' }[language] })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }
    }
  })

  test('veracidade: total do mês de cada categoria bate com o cofre, com o Início e com Relatórios', async ({ page }) => {
    const today = await browserToday(page)
    await createVault(page, { data: vault(today) })
    await page.goto('/#/categories')
    const { data } = await api(page)
    const month = monthOf(today)
    // Conta feita aqui, sem o código do app: despesas do mês de hoje, por categoria.
    const totals = new Map<string, number>()
    for (const t of data.transactions) if (t.kind === 'expense' && t.date.startsWith(month)) totals.set(t.categoryId, (totals.get(t.categoryId) ?? 0) + t.amount)
    const brl = (c: number) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
    const byKey = (key: string) => totals.get(data.categories.find((c) => c.nameKey === key)!.id) ?? 0
    expect(byKey('groceries')).toBe(16_590) // o Atacado, do mês passado, fica fora
    for (const [name, key] of [['Mercado', 'groceries'], ['Transporte', 'transport'], ['Lazer', 'leisure']] as const) {
      await expect(card(page, name)).toContainText(brl(byKey(key)))
    }
    const sum = [...totals.values()].reduce((a, b) => a + b, 0)
    // Início: "Saiu" do mês é a soma das categorias.
    await page.goto('/')
    await expect(page.getByRole('region', { name: /^Resumo de/ })).toContainText(brl(sum))
    // Relatórios → Por categoria, este mês: Mercado com o mesmo total.
    await page.goto('/#/reports?tab=byCategory')
    await expect(page.getByRole('button', { name: 'Ver o detalhe de Mercado' })).toContainText(brl(byKey('groceries')))
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste e nomes (${theme === 'dark' ? 'escuro' : 'claro'}): mês, menu de cada categoria e total lido por extenso`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const today = await browserToday(page)
      await createVault(page, { data: vault(today), settings: { theme } })
      await page.goto('/#/categories')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      const ratio = (locator: ReturnType<Page['locator']>) =>
        locator.evaluate((el) => {
          const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
          const lum = ([r, g, bb]: number[]) =>
            [r, g, bb].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0)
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
      const mercado = card(page, 'Mercado')
      const monthLabel = mercado.locator('[aria-hidden="true"]').filter({ hasText: /^[A-Za-zç]{3}/ }).first()
      await expect.poll(() => ratio(monthLabel)).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => ratio(mercado.getByRole('button', { name: 'Mais opções de Mercado' }))).toBeGreaterThanOrEqual(3)
      await expect(page.getByRole('button', { name: /^Mais opções de / })).toHaveCount(await page.locator('#main li').count())
      // O leitor de tela ouve "Total de <mês por extenso>" antes do valor, não só a abreviação.
      await expect(mercado.getByRole('button').first()).toHaveAccessibleName(/Total de \S+ de \d{4}: R\$\s165,90/)
    })
  }
})
