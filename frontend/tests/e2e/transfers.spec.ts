// Transferências entre contas e a Carteira (dinheiro em espécie).
//
// Fluxos: saque pelo menu Novo (saldo de cada banco, total igual, gravado e "Desfazer"), a linha em
// Lançamentos (sem sinal; com o sinal do banco filtrado; fora dos totais; editar e excluir com
// "Desfazer"), depósito e entre contas pelo tipo, "Dinheiro" e Carteira andando juntos na despesa,
// cofre antigo ganhando a Carteira, conferir o dinheiro (faltou, sobrou, bate) e a junção de bancos.
// Bordas: validações, "Ocultar valores", "Apagar tudo", contraste e celular.
//
// O relógio do navegador fica parado em 07/12/2026, para as datas das contas serem fixas.

import type { Page } from '@playwright/test'
import { createSeedData, saveTransaction, setPrimaryBank } from '../../src/data/model'
import { saveTransfer, type TransferInput } from '../../src/data/transfers'
import type { DataState } from '../../src/data/types'
import { brl, contrastRatio, createVault, escapeRegExp, expect, mockApi, test } from './fixtures'

const DAY = '2026-12-07'
const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })
const bankRow = (page: Page, name: string) => page.locator('#main li').filter({ has: page.getByText(name, { exact: true }) })
const money = (text: string) => new RegExp(escapeRegExp(text).replace(/ /g, '\\s'))

async function vault(page: Page): Promise<DataState> {
  const response = await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })
  return ((await response.json()) as { data: DataState }).data
}

interface Options {
  transfers?: (ids: Ids) => Partial<TransferInput>[]
  /** Cofre de antes da v1.3.0: sem a Carteira. */
  noWallet?: boolean
  expense?: boolean
}
type Ids = Record<'nubank' | 'itau' | 'carteira', string>

/** Cadastros de fábrica com o Nubank principal (saldo inicial de R$ 1.000,00). */
function data(options: Options = {}): DataState {
  let s = createSeedData()
  if (options.noWallet) s = { ...s, banks: s.banks.filter((b) => b.kind !== 'cash') }
  const id = (name: string) => s.banks.find((b) => b.name === name)?.id ?? ''
  const ids: Ids = { nubank: id('Nubank'), itau: id('Itaú'), carteira: id('Carteira') }
  s = setPrimaryBank({ ...s, banks: s.banks.map((b) => (b.id === ids.nubank ? { ...b, initialBalance: 100000 } : b)) }, ids.nubank)
  for (const extra of options.transfers?.(ids) ?? []) {
    ;[s] = saveTransfer(s, { fromBankId: ids.nubank, toBankId: ids.carteira, amount: 20000, date: DAY, note: 'Caixa eletrônico', ...extra })
  }
  if (options.expense) {
    const category = s.categories.find((c) => c.nameKey === 'restaurants')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 5000, date: DAY, bankId: ids.carteira, categoryId: category, counterparty: 'Padaria', paymentMethod: 'cash' })
  }
  return s
}

async function open(page: Page, state: DataState, path = '/#/banks') {
  await page.clock.setFixedTime(new Date(`${DAY}T12:00:00`))
  await createVault(page, { data: state })
  await page.goto(path)
  await expect(page.locator('#main h1')).toBeVisible()
  return Object.fromEntries(['Nubank', 'Itaú', 'Carteira'].map((n) => [n, state.banks.find((b) => b.name === n)?.id ?? ''])) as Record<string, string>
}

async function choose(page: Page, field: string, option: string) {
  await page.locator(field).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('fluxos', () => {
  test('saque pelo menu Novo: sai da principal e entra na Carteira; o total não muda; "Desfazer" tira', async ({ page }) => {
    const ids = await open(page, data())
    // A Carteira vem pronta e fica à vista mesmo sem uso
    await expect(bankRow(page, 'Carteira')).toContainText('Dinheiro em espécie')
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 0,00'))

    await page.getByRole('button', { name: 'Novo', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Transferência' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova transferência' })).toBeVisible()
    await expect(sheet.getByRole('radio', { name: 'Saque' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.locator('#transfer-from')).toContainText('Nubank')
    await expect(sheet.locator('#transfer-to')).toContainText('Carteira')
    await expect(sheet.locator('#transfer-amount')).toBeFocused()
    await page.keyboard.type('20000')
    await expect(sheet.locator('#transfer-amount')).toHaveValue(brl('R$ 200,00'))
    await expect(sheet.getByTestId('transfer-cash-after')).toHaveText(/^Carteira fica com R\$\s200,00\.$/)
    await expect(sheet).toContainText('Não conta como despesa nem receita: o dinheiro só muda de conta.')
    await sheet.locator('#transfer-note').fill('Caixa eletrônico')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()

    await expect(toast(page, 'Saque lançado')).toBeVisible()
    await expect(sheet).toBeHidden()
    await expect(bankRow(page, 'Nubank')).toContainText(money('R$ 800,00'))
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 200,00'))
    await expect(page.getByText('Saldo hoje', { exact: true }).locator('..')).toContainText(money('R$ 1.000,00'))
    await expect.poll(async () => (await vault(page)).transfers.length).toBe(1)
    expect((await vault(page)).transfers[0]).toMatchObject({ fromBankId: ids.Nubank, toBankId: ids.Carteira, amount: 20000, date: DAY, note: 'Caixa eletrônico' })

    await toast(page, 'Saque lançado').hover()
    await toast(page, 'Saque lançado').getByRole('button', { name: 'Desfazer' }).click()
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 0,00'))
    await expect.poll(async () => (await vault(page)).transfers.length).toBe(0)
  })

  test('Lançamentos: sem sinal; com o banco filtrado, com o sinal dele; fora dos totais; editar e excluir com "Desfazer"', async ({ page }) => {
    const ids = await open(page, data({ transfers: () => [{}], expense: true }), '/#/transactions')
    const row = page.getByTestId('transfer-row')
    await expect(row).toContainText('Saque')
    await expect(row).toContainText('Nubank → Carteira · Caixa eletrônico')
    await expect(row).toContainText(money('R$ 200,00'))
    await expect(row).not.toContainText(/[−+]R\$/)
    // Fora dos totais: só a padaria saiu
    await expect(page.getByText('Saiu', { exact: true }).locator('..')).toContainText(money('R$ 50,00'))
    await expect(page.getByText('Entrou', { exact: true }).locator('..')).toContainText(money('R$ 0,00'))

    await page.goto(`/#/transactions?bank=${ids.Carteira}`)
    await expect(row).toContainText(money('+R$ 200,00'))
    await page.goto(`/#/transactions?bank=${ids.Nubank}`)
    await expect(row).toContainText(money('−R$ 200,00'))
    const restaurants = (await vault(page)).categories.find((c) => c.nameKey === 'restaurants')!.id
    await page.goto(`/#/transactions?category=${restaurants}`)
    await expect(page.getByRole('button', { name: /Padaria/ })).toBeVisible()
    await expect(row).toHaveCount(0)
    await page.goto('/#/transactions?q=caixa%20eletronico')
    await expect(row).toHaveCount(1)
    await page.goto('/#/transactions?q=saque')
    await expect(row).toHaveCount(1)

    // Editar: a data vira ontem; "Desfazer" volta
    await page.goto('/#/transactions')
    await row.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Editar transferência' })).toBeVisible()
    await expect(sheet.locator('#transfer-amount')).toHaveValue(brl('R$ 200,00'))
    await sheet.getByRole('button', { name: 'Ontem' }).click()
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Transferência atualizada')).toBeVisible()
    await expect.poll(async () => (await vault(page)).transfers[0].date).toBe('2026-12-06')
    await toast(page, 'Transferência atualizada').hover()
    await toast(page, 'Transferência atualizada').getByRole('button', { name: 'Desfazer' }).click()
    await expect.poll(async () => (await vault(page)).transfers[0].date).toBe(DAY)

    // Excluir: confirma; "Desfazer" volta a mesma
    const before = (await vault(page)).transfers[0]
    await row.click()
    await sheet.getByRole('button', { name: 'Excluir' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Excluir esta transferência?')
    await expect(confirm).toContainText('O saldo das duas contas volta ao que era antes dela.')
    await confirm.getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Transferência excluída: Nubank → Carteira')).toBeVisible()
    await expect(row).toHaveCount(0)
    await expect.poll(async () => (await vault(page)).transfers.length).toBe(0)
    await toast(page, 'Transferência excluída').hover()
    await toast(page, 'Transferência excluída').getByRole('button', { name: 'Desfazer' }).click()
    await expect(row).toHaveCount(1)
    await expect.poll(async () => (await vault(page)).transfers).toEqual([before])
  })

  test('depósito e entre contas pelo tipo, trocar as contas e o que a folha recusa', async ({ page }) => {
    await open(page, data({ transfers: () => [{}] }))
    await page.getByRole('button', { name: 'Mais opções de Carteira' }).click()
    await page.getByRole('menuitem', { name: 'Depositar num banco' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('radio', { name: 'Depósito' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.locator('#transfer-from')).toContainText('Carteira')
    await expect(sheet.locator('#transfer-to')).toContainText('Nubank')
    await page.keyboard.type('25000')
    // A carteira tem R$ 200,00: depositar R$ 250,00 deixaria negativa
    await expect(sheet.getByTestId('transfer-cash-after')).toHaveText(/^Carteira ficaria com −R\$\s50,00\. Confira o valor\.$/)

    await sheet.getByRole('radio', { name: 'Entre contas' }).click()
    await expect(sheet.locator('#transfer-from')).toContainText('Nubank')
    await expect(sheet.locator('#transfer-to')).not.toContainText(/Nubank|Carteira/)
    await expect(sheet.getByTestId('transfer-cash-after')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Trocar as contas' }).click()
    await expect(sheet.locator('#transfer-to')).toContainText('Nubank')
    await expect(sheet.getByRole('radio', { name: 'Entre contas' })).toHaveAttribute('aria-checked', 'true')

    await choose(page, '#transfer-from', 'Nubank')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('As duas contas são a mesma')).toBeVisible()
    await choose(page, '#transfer-to', 'Itaú')
    await expect(sheet.getByText('As duas contas são a mesma')).toHaveCount(0)

    await page.keyboard.press('Escape')
    const discard = page.getByRole('alertdialog')
    await expect(discard).toContainText('Descartar a transferência?')
    await discard.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Sem valor
    await page.getByRole('button', { name: 'Transferir' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Digite um valor maior que zero.')).toBeVisible()
    await expect(sheet.locator('#transfer-amount')).toBeFocused()
    expect((await vault(page)).transfers).toHaveLength(1)
  })

  test('na despesa, "Dinheiro" e a Carteira andam juntos', async ({ page }) => {
    const ids = await open(page, data(), '/#/transactions')
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await page.keyboard.type('1500')
    await expect(sheet.locator('#entry-bank')).toContainText('Nubank')
    await sheet.getByRole('radio', { name: 'Dinheiro' }).click()
    await expect(sheet.locator('#entry-bank')).toContainText('Carteira')
    await sheet.getByRole('radio', { name: 'Pix' }).click()
    await expect(sheet.locator('#entry-bank')).toContainText('Nubank')
    await choose(page, '#entry-bank', 'Carteira')
    await expect(sheet.getByRole('radio', { name: 'Dinheiro' })).toHaveAttribute('aria-checked', 'true')
    await sheet.locator('#entry-counterparty').fill('Padaria')
    await choose(page, '#entry-category', 'Restaurantes e delivery')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Despesa salva')).toBeVisible()
    await expect.poll(async () => (await vault(page)).transactions.length).toBe(1)
    expect((await vault(page)).transactions[0]).toMatchObject({ bankId: ids.Carteira, paymentMethod: 'cash', amount: 1500 })

    // O nome lembra o "Dinheiro": a próxima padaria já sai da Carteira
    await page.keyboard.press('n')
    await page.keyboard.type('900')
    await sheet.locator('#entry-counterparty').fill('Padaria')
    await expect(sheet.getByRole('radio', { name: 'Dinheiro' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.locator('#entry-bank')).toContainText('Carteira')
  })

  test('cofre antigo, sem Carteira: Bancos oferece criar, e a despesa em dinheiro também', async ({ page }) => {
    await open(page, data({ noWallet: true }))
    const offer = page.getByTestId('wallet-offer')
    await expect(offer).toContainText('Carteira física')
    await expect(offer).toContainText('Anote o dinheiro em espécie: o que você saca, o que gasta em dinheiro e o que sobra na carteira.')
    // Na busca, a oferta sai
    await page.getByPlaceholder('Buscar banco').fill('itau')
    await expect(offer).toHaveCount(0)
    await page.getByPlaceholder('Buscar banco').fill('')
    await offer.getByRole('button', { name: 'Adicionar a Carteira' }).click()
    await expect(toast(page, 'Carteira adicionada aos bancos')).toBeVisible()
    await expect(offer).toHaveCount(0)
    await expect(bankRow(page, 'Carteira')).toContainText('Dinheiro em espécie')
    await expect.poll(async () => (await vault(page)).banks.filter((b) => b.kind === 'cash').map((b) => [b.name, b.code ?? null])).toEqual([['Carteira', null]])

    // Outro cofre antigo: a despesa em dinheiro oferece criar e já lança nela
    await createVault(page, { data: data({ noWallet: true }) })
    await page.goto('/#/transactions')
    await page.reload()
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('radio', { name: 'Dinheiro' }).click()
    const hint = sheet.getByTestId('entry-wallet-hint')
    await expect(hint).toContainText('Pagou em dinheiro? Com a Carteira nos bancos, o dinheiro sai dela.')
    await hint.getByRole('button', { name: 'Adicionar a Carteira' }).click()
    await expect(hint).toHaveCount(0)
    await expect(sheet.locator('#entry-bank')).toContainText('Carteira')
  })

  test('conferir o dinheiro: faltou vira gasto sem anotar (com "Desfazer"), sobrou vira receita, bate não lança nada', async ({ page }) => {
    const ids = await open(page, data({ transfers: () => [{ date: '2026-12-05' }] }))
    const check = async () => {
      await page.getByRole('button', { name: 'Mais opções de Carteira' }).click()
      await page.getByRole('menuitem', { name: 'Conferir o dinheiro' }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('heading', { name: 'Conferir Carteira' })).toBeVisible()
      await expect(sheet.getByTestId('wallet-in-lume')).toContainText(money('R$ 200,00'))
      await expect(sheet.locator('#wallet-counted')).toBeFocused()
      return sheet
    }
    let sheet = await check()
    await sheet.getByRole('button', { name: 'Conferir' }).click()
    await expect(sheet.getByText('Digite quanto tem (R$ 0,00 se está vazia).')).toBeVisible()
    await page.keyboard.type('14300')
    await expect(sheet.getByTestId('wallet-difference')).toHaveText(/^Faltam R\$\s57,00: vira um gasto sem anotar, em dinheiro, hoje\.$/)
    await expect(sheet.locator('#wallet-category')).toContainText('Outras despesas')
    await sheet.getByRole('button', { name: 'Lançar a diferença' }).click()
    await expect(toast(page, /^Dinheiro conferido: R\$\s57,00 em gastos sem anotar/)).toBeVisible()
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 143,00'))
    await expect.poll(async () => (await vault(page)).transactions.length).toBe(1)
    expect((await vault(page)).transactions[0]).toMatchObject({ kind: 'expense', amount: 5700, bankId: ids.Carteira, paymentMethod: 'cash', counterparty: 'Gasto sem anotar', note: 'Conferência do dinheiro', date: DAY })
    await toast(page, 'Dinheiro conferido').hover()
    await toast(page, 'Dinheiro conferido').getByRole('button', { name: 'Desfazer' }).click()
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 200,00'))
    await expect.poll(async () => (await vault(page)).transactions.length).toBe(0)

    // Bate: nada a lançar
    sheet = await check()
    await page.keyboard.type('20000')
    await expect(sheet.getByTestId('wallet-difference')).toHaveText('Bate com o Lume. Nada a lançar.')
    await expect(sheet.locator('#wallet-category')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Conferir' }).click()
    await expect(toast(page, 'Dinheiro conferido: bate com o Lume')).toBeVisible()

    // Sobrou: receita, com a categoria de receitas
    sheet = await check()
    await page.keyboard.type('21000')
    await expect(sheet.getByTestId('wallet-difference')).toHaveText(/^Sobram R\$\s10,00: vira dinheiro sem anotar, hoje\.$/)
    await expect(sheet.locator('#wallet-category')).toContainText('Outras receitas')
    await sheet.getByRole('button', { name: 'Lançar a diferença' }).click()
    await expect(toast(page, /^Dinheiro conferido: R\$\s10,00 a mais/)).toBeVisible()
    await expect.poll(async () => (await vault(page)).transactions.map((t) => [t.kind, t.amount, t.counterparty])).toEqual([['income', 1000, 'Dinheiro sem anotar']])
  })

  test('excluir um banco com transferências: a junção leva o saque, tira a que seria dele para ele, e "Desfazer" devolve', async ({ page }) => {
    const ids = await open(page, data({ transfers: (i) => [{ fromBankId: i.itau, amount: 10000 }, { fromBankId: i.nubank, toBankId: i.itau, amount: 30000 }] }))
    const before = (await vault(page)).transfers
    await page.getByRole('button', { name: 'Mais opções de Itaú' }).click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('2 lançamentos usam este banco. Escolha para onde eles vão.')
    await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
    await page.getByRole('option', { name: 'Nubank' }).click()
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(page.getByText('Itaú excluído. 2 lançamentos foram para Nubank.')).toBeVisible()
    await expect.poll(async () => (await vault(page)).transfers.map((r) => [r.fromBankId, r.toBankId, r.amount])).toEqual([[ids.Nubank, ids.Carteira, 10000]])
    await expect(bankRow(page, 'Carteira')).toContainText(money('R$ 100,00'))

    await page.getByRole('button', { name: 'Desfazer' }).click()
    await expect(bankRow(page, 'Itaú')).toBeVisible()
    await expect.poll(async () => new Set((await vault(page)).transfers.map((r) => JSON.stringify(r)))).toEqual(new Set(before.map((r) => JSON.stringify(r))))
  })
})

test.describe('bordas', () => {
  test('"Ocultar valores" esconde os valores da transferência e da conferência', async ({ page }) => {
    await open(page, data({ transfers: () => [{}] }), '/#/transactions')
    await page.getByRole('button', { name: 'Ocultar valores' }).click()
    await expect(page.getByTestId('transfer-row')).not.toContainText('R$')
    await page.goto('/#/banks')
    await page.getByRole('button', { name: 'Mais opções de Carteira' }).click()
    await page.getByRole('menuitem', { name: 'Sacar dinheiro' }).click()
    await page.keyboard.type('5000')
    await expect(page.getByTestId('transfer-cash-after')).not.toContainText('R$')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Saque lançado')).toBeVisible()
    await page.getByRole('button', { name: 'Mais opções de Carteira' }).click()
    await page.getByRole('menuitem', { name: 'Conferir o dinheiro' }).click()
    await expect(page.getByTestId('wallet-in-lume')).not.toContainText('R$')
    await page.keyboard.type('100')
    await expect(page.getByTestId('wallet-difference')).not.toContainText('R$')
  })

  test('"Apagar tudo" conta e apaga as transferências; a Carteira volta com os cadastros', async ({ page }) => {
    await open(page, data({ transfers: () => [{}, { amount: 5000 }] }), '/#/settings')
    await expect(page.getByText(/^19 bancos · 24 categorias · nenhum lançamento · 2 transferências · /)).toBeVisible()
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Serão apagados nenhum lançamento, 2 transferências,')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(toast(page, 'Dados apagados')).toBeVisible()
    await expect.poll(async () => (await vault(page)).transfers.length).toBe(0)
    expect((await vault(page)).banks.filter((b) => b.kind === 'cash').map((b) => b.name)).toEqual(['Carteira'])
    await toast(page, 'Dados apagados').getByRole('button', { name: 'Desfazer' }).click()
    await expect.poll(async () => (await vault(page)).transfers.length).toBe(2)
  })

  test('contraste e celular: a linha da transferência e a oferta da Carteira, nos dois temas, sem passar da tela', async ({ page }) => {
    await open(page, data({ transfers: () => [{ note: 'Caixa eletrônico do shopping, perto da praça de alimentação' }] }), '/#/transactions')
    const row = page.getByTestId('transfer-row')
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.classList.remove('dark', 'light') || document.documentElement.classList.add(t), theme)
      for (const locator of [row.getByText('Saque', { exact: true }), row.getByText(/R\$\s200,00/), row.getByText(/Nubank → Carteira/)]) {
        expect(await contrastRatio(locator), `${theme}: ${await locator.textContent()}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(row).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(await page.locator('#main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await row.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('button', { name: 'Trocar as contas' })).toBeInViewport()
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  })
})
