// Cartões de crédito e compras parceladas.
//
// Fluxos: cadastrar o primeiro cartão (a compra pede o cartão antes), compra parcelada nova com a
// prévia e os centavos na primeira parcela, compra antiga com parcelas pagas antes do Lume (e a à
// vista ou toda vencida, que salva sem mexer em "Já pagas antes"), faturas
// (situação, totais, o que entra em cada uma), a parcela em Lançamentos abrindo a compra, editar o
// número de parcelas, antecipar, excluir compra e cartão com "Desfazer" (a compra com uma parcela
// mexida depois fica em Lançamentos), "Lançar no cartão" a partir
// de uma despesa no crédito, vários cartões e o banco que paga a fatura sendo excluído. Trocar de
// folha ("Novo cartão" na compra, "Lançar no cartão" na despesa): o foco fica na folha nova.
// Fatura da compra: editar os dias do cartão (as compras vão para a fatura certa, com "Desfazer"),
// a folha sem fatura que fechou antes da compra (e o erro no campo, se chegar a ser enviada), a
// compra gravada assim antes (aviso e a certa) e o atalho "Ontem" já marcado.
// Bordas: campos obrigatórios, valor acima do teto, limite estourado, cartão excluído em outra aba
// com a edição aberta, clique duplo em Salvar, muitas compras ("Mostrar mais"), "Ocultar valores",
// "Apagar tudo", contraste, celular e o teto de lançamentos do cofre (as parcelas contam).
//
// Quase todos os testes rodam com o relógio do navegador parado em 05/01/2027: com o cartão que
// fecha no dia 3 e vence no dia 10, a fatura de janeiro está fechada (a pagar), a de fevereiro está
// aberta e a de dezembro já venceu. Assim as contas abaixo são fixas e conferidas à mão.

import type { Page } from '@playwright/test'
import { saveCard, savePurchase, type PurchaseInput } from '../../src/data/cards'
import { createSeedData } from '../../src/data/model'
import type { DataState } from '../../src/data/types'
import { brl, contrastRatio, createVault, escapeRegExp, expect, mockApi, test } from './fixtures'

const DAY = '2027-01-05'
const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })
const purchaseRow = (page: Page, name: string) => page.getByTestId('purchase-row').filter({ hasText: name })
const invoiceRow = (page: Page, month: string) => page.getByTestId('invoice-row').filter({ hasText: month })
/** Valor como o Intl formata, dentro de um texto maior (espaço não separável depois do símbolo). */
const money = (text: string) => new RegExp(escapeRegExp(text).replace(/ /g, '\\s'))

async function vault(page: Page): Promise<DataState> {
  const response = await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })
  return ((await response.json()) as { data: DataState }).data
}

/** Parcelas de uma compra no servidor, da primeira à última. */
async function parcels(page: Page, counterparty: string) {
  return (await vault(page)).transactions.filter((t) => t.counterparty === counterparty && t.purchaseId).sort((a, b) => a.installment! - b.installment!)
}

interface Options {
  /** Compras da fábrica: Fast Shop 10x (desde dez/2026), Decathlon 3x (jan/2027) e Amazon à vista (fev/2027). */
  purchases?: boolean
  /** Um segundo cartão, sem limite, pago pelo Itaú. */
  second?: boolean
  name?: string
}

/**
 * Cofre com o cartão "Nubank Roxinho" (fecha dia 3, vence dia 10, limite de R$ 3.000,00).
 * Com as compras, no dia 05/01/2027:
 * - dez/2026 (venceu): Fast Shop 1/10 — R$ 100,00
 * - jan/2027 (fechada): Fast Shop 2/10 + Decathlon 1/3 — R$ 300,00
 * - fev/2027 (aberta): Fast Shop 3/10 + Decathlon 2/3 + Amazon — R$ 450,00
 * - mar/2027: Fast Shop 4/10 + Decathlon 3/3 — R$ 300,00; abr a set/2027: Fast Shop — R$ 100,00
 * Limite usado: tudo que vence de hoje em diante = R$ 1.650,00.
 */
function cardVault(options: Options = {}): DataState {
  let s = createSeedData()
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const category = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  let card
  ;[s, card] = saveCard(s, { name: options.name ?? 'Nubank Roxinho', bankId: bank('Nubank'), closingDay: 3, dueDay: 10, creditLimit: 300000, color: '#8A05BE' }, DAY)
  if (options.purchases) {
    ;[s] = savePurchase(s, { cardId: card.id, counterparty: 'Fast Shop', categoryId: category('shopping'), amount: 100000, installments: 10, purchaseDate: '2026-11-20', note: 'Geladeira' })
    ;[s] = savePurchase(s, { cardId: card.id, counterparty: 'Decathlon', categoryId: category('leisure'), amount: 60000, installments: 3, purchaseDate: '2027-01-02', note: 'Bicicleta' })
    ;[s] = savePurchase(s, { cardId: card.id, counterparty: 'Amazon', categoryId: category('shopping'), amount: 15000, installments: 1, purchaseDate: '2027-01-04' })
  }
  if (options.second) {
    let other
    ;[s, other] = saveCard(s, { name: 'Itaú Click', bankId: bank('Itaú'), closingDay: 25, dueDay: 5, color: '#EC7000' }, DAY)
    ;[s] = savePurchase(s, { cardId: other.id, counterparty: 'Magalu', categoryId: category('shopping'), amount: 90000, installments: 3, purchaseDate: '2027-01-04' })
  }
  return s
}

async function openCards(page: Page, data: DataState, path = '/#/cards') {
  await page.clock.setFixedTime(new Date(`${DAY}T12:00:00`))
  await createVault(page, { data })
  await page.goto(path)
  await expect(page.locator('#main h1')).toBeVisible()
}

async function choose(page: Page, field: string, option: string) {
  await page.locator(field).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('fluxos', () => {
  test('sem cartão: a compra pede um cartão antes; cadastrar com dias, limite e a cor do banco', async ({ page }) => {
    await createVault(page)
    await page.goto('/#/cards')
    await expect(page.getByText('Nenhum cartão ainda')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nova compra' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Novo', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Compra no cartão' }).click()
    let sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova compra no cartão' })).toBeVisible()
    await expect(sheet).toContainText('Cadastre um cartão primeiro')
    // A folha termina de abrir antes do clique: fechada no meio da animação de entrada, ela ficava
    // aberta por baixo da do cartão (com a máquina carregada).
    await expect(page.locator('[data-enter]')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Novo cartão' }).click()

    sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Novo cartão' })).toBeVisible()
    await expect(sheet.locator('#card-name')).toBeFocused()
    await sheet.locator('#card-name').fill('Nubank Roxinho')
    await choose(page, '#card-bank', 'Nubank')
    await sheet.locator('#card-closing').fill('3')
    await sheet.locator('#card-due').fill('10')
    await expect(sheet).toContainText('Compras feitas antes do dia 3 entram na fatura que vence no dia 10; do dia 3 em diante, na seguinte.')
    await sheet.locator('#card-limit').click()
    await page.keyboard.type('500000')
    await expect(sheet.locator('#card-limit')).toHaveValue(brl('R$ 5.000,00'))
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()

    await expect(toast(page, 'Cartão cadastrado')).toBeVisible()
    // As duas folhas saem. Num computador rápido o cartão fica pronto antes de a folha da compra
    // terminar de sair (0,3 s): ela volta a contar como diálogo quando a do cartão fecha, e um
    // localizador de um elemento só falha na hora ao achar dois. A contagem espera as duas.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const panel = page.getByTestId('card-panel')
    await expect(panel.getByRole('heading', { name: 'Nubank Roxinho' })).toBeVisible()
    await expect(panel).toContainText('Fatura paga pelo Nubank · fecha dia 3 · vence dia 10')
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 5.000,00'))
    await expect(page.getByTestId('card-installments')).toContainText('Nenhuma compra parcelada em aberto')
    await expect(page.getByRole('button', { name: 'Nova compra' }).first()).toBeVisible()

    // O servidor guardou, com a cor do banco escolhido
    await expect.poll(async () => (await vault(page)).cards.length).toBe(1)
    const saved = await vault(page)
    expect(saved.cards[0]).toMatchObject({ name: 'Nubank Roxinho', closingDay: 3, dueDay: 10, creditLimit: 500000, color: '#8A05BE', bankId: saved.banks.find((b) => b.name === 'Nubank')!.id })
    await page.reload()
    await expect(page.getByTestId('card-panel')).toContainText('Nubank Roxinho')
  })

  test('compra parcelada nova: prévia com os centavos na primeira, limite e faturas; "Desfazer" tira', async ({ page }) => {
    await openCards(page, cardVault())
    await expect(page.getByTestId('card-next')).toContainText('Fatura atual')
    await page.getByRole('button', { name: 'Nova compra' }).first().click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova compra no cartão' })).toBeVisible()
    await expect(sheet.locator('#purchase-amount')).toBeFocused()
    await page.keyboard.type('100001')
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 1.000,01'))
    await expect(sheet.locator('#purchase-card')).toContainText('Nubank Roxinho')
    await choose(page, '#purchase-installments', '10x')
    await sheet.locator('#purchase-counterparty').fill('Fast Shop')
    await choose(page, '#purchase-category', 'Compras')
    await sheet.locator('#purchase-note').fill('Geladeira')

    // Compra de hoje (05/01, depois do fechamento do dia 3): primeira parcela na fatura de fevereiro
    await expect(sheet.locator('#purchase-invoice')).toContainText('Fevereiro de 2027 · vence 10/02')
    await expect(sheet).toContainText('10x de R$ 100,00, de fev/2027 a nov/2027. A primeira fica com os centavos que sobram: R$ 100,01.')
    await expect(sheet.getByTestId('purchase-limit')).toHaveText(/^Limite disponível depois desta compra: R\$\s1\.999,99$/)
    await expect(sheet.locator('#purchase-paid')).toHaveCount(0)

    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada: 10 parcelas, de fev/2027 a nov/2027')).toBeVisible()
    await expect(sheet).toBeHidden()

    // O servidor tem a compra e as 10 parcelas, cada uma no vencimento da sua fatura
    await expect.poll(async () => (await parcels(page, 'Fast Shop')).length).toBe(10)
    const data = await vault(page)
    const nubank = data.banks.find((b) => b.name === 'Nubank')!.id
    expect(data.purchases[0]).toMatchObject({ counterparty: 'Fast Shop', amount: 100001, installments: 10, firstInstallment: 1, invoice: '2027-02', purchaseDate: DAY, note: 'Geladeira' })
    const list = await parcels(page, 'Fast Shop')
    expect(list.map((t) => t.installment)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(list.map((t) => t.amount)).toEqual([10001, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000])
    expect(list.map((t) => t.date)).toEqual(['02', '03', '04', '05', '06', '07', '08', '09', '10', '11'].map((m) => `2027-${m}-10`))
    expect(list.every((t) => t.kind === 'expense' && t.paymentMethod === 'credit' && t.bankId === nubank && t.note === 'Geladeira')).toBe(true)

    // A tela do cartão
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 1.999,99'))
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 1.000,01 usados de R$ 3.000,00'))
    await expect(page.getByTestId('card-installments')).toContainText(money('R$ 1.000,01'))
    await expect(page.getByTestId('card-installments')).toContainText('1 compra parcelada · até nov/2027')
    await expect(page.getByTestId('card-next')).toContainText(money('R$ 100,01'))
    await expect(page.getByTestId('card-next')).toContainText('Fatura de fev/2027 · fecha em 03/02 · vence em 10/02')
    const row = purchaseRow(page, 'Fast Shop')
    await expect(row).toContainText('Geladeira · Parcela 1 de 10 · faltam 10')
    await expect(row).toContainText(money('R$ 100,01/mês'))
    await expect(row).toContainText(money('faltam R$ 1.000,01'))
    await expect(page.getByTestId('invoice-row')).toHaveCount(6)
    await expect(invoiceRow(page, 'fevereiro de 2027')).toContainText('Aberta')
    await expect(invoiceRow(page, 'fevereiro de 2027')).toContainText('fecha em 03/02 · vence em 10/02 · 1 compra')
    await page.getByRole('button', { name: 'Mostrar mais 4 faturas' }).click()
    await expect(page.getByTestId('invoice-row')).toHaveCount(10)

    // "Desfazer": a compra e as parcelas saem, aqui e no servidor
    await toast(page, 'Compra lançada').hover()
    await toast(page, 'Compra lançada').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Desfeito')).toBeVisible()
    await expect(page.getByTestId('purchase-row')).toHaveCount(0)
    await expect.poll(async () => (await vault(page)).transactions.length).toBe(0)
    expect((await vault(page)).purchases).toEqual([])
  })

  test('compra antiga: troca de fatura e parcelas pagas antes do Lume, que não viram lançamento', async ({ page }) => {
    await openCards(page, cardVault())
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('120000')
    await choose(page, '#purchase-installments', '12x')
    await sheet.locator('#purchase-counterparty').fill('Magazine Luiza')
    await choose(page, '#purchase-category', 'Compras')
    // 15/09/2026, depois do fechamento: fatura de outubro; out, nov e dez já venceram
    await sheet.locator('#purchase-date').fill('2026-09-15')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Outubro de 2026 · vence 10/10')
    await expect(sheet.locator('#purchase-paid')).toHaveValue('3')
    await expect(sheet).toContainText('Pela data da compra, 3 parcelas já venceram. As já pagas não viram lançamento.')
    await expect(sheet).toContainText('12x de R$ 100,00, de out/2026 a set/2027. As 3 primeiras já foram pagas e não viram lançamento.')
    await expect(sheet.getByTestId('purchase-limit')).toContainText(money('R$ 2.100,00'))

    // O banco lançou na fatura seguinte: a conta das já pagas acompanha
    await choose(page, '#purchase-invoice', 'Novembro de 2026 · vence 10/11')
    await expect(sheet.locator('#purchase-paid')).toHaveValue('2')
    await expect(sheet).toContainText('de nov/2026 a out/2027. As 2 primeiras já foram pagas')
    await choose(page, '#purchase-invoice', 'Outubro de 2026 · vence 10/10')

    // Já pagas precisa ser menos que o total
    await sheet.locator('#purchase-paid').fill('12')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Menos que o total de parcelas')).toBeVisible()
    await expect(sheet.locator('#purchase-paid')).toBeFocused()
    await sheet.locator('#purchase-paid').fill('3')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada: 12 parcelas, de out/2026 a set/2027')).toBeVisible()

    await expect.poll(async () => (await parcels(page, 'Magazine Luiza')).length).toBe(9)
    const list = await parcels(page, 'Magazine Luiza')
    expect(list.map((t) => t.installment)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(list[0].date).toBe('2027-01-10')
    expect((await vault(page)).purchases[0]).toMatchObject({ firstInstallment: 4, invoice: '2026-10', installments: 12 })

    await expect(purchaseRow(page, 'Magazine Luiza')).toContainText('Parcela 4 de 12 · faltam 9')
    await expect(purchaseRow(page, 'Magazine Luiza')).toContainText(money('faltam R$ 900,00'))
    // A fatura de janeiro fechou no dia 3: é a que está a pagar
    await expect(page.getByTestId('card-next')).toContainText('Fatura a pagar')
    await expect(page.getByTestId('card-next')).toContainText('Fatura de jan/2027 · vence em 10/01')
    await expect(invoiceRow(page, 'janeiro de 2027')).toContainText('Fechada')
    // As pagas antes do Lume não aparecem como faturas anteriores
    await expect(page.getByRole('button', { name: /Faturas? anteriores?/ })).toHaveCount(0)
  })

  test('compra à vista de antes do vencimento e compra com todas as parcelas vencidas: "Já pagas antes" vem num número que salva', async ({ page }) => {
    await openCards(page, cardVault())
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('5000')
    await sheet.locator('#purchase-counterparty').fill('Padaria Central')
    await choose(page, '#purchase-category', 'Compras')
    // 20/11/2026: fatura de dezembro, que venceu em 10/12. À vista não tem parcela para pagar antes:
    // o campo não aparece (antes vinha com 1 e o Salvar recusava com "Menos que o total de parcelas")
    await sheet.locator('#purchase-date').fill('2026-11-20')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Dezembro de 2026 · vence 10/12')
    await expect(sheet.locator('#purchase-paid')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada na fatura de dez/2026')).toBeVisible()
    await expect.poll(async () => (await parcels(page, 'Padaria Central')).map((t) => [t.installment, t.date, t.amount])).toEqual([[1, '2026-12-10', 5000]])

    // 3x de 15/09/2026: outubro, novembro e dezembro já venceram. O padrão das já pagas para na
    // penúltima, para que ao menos uma parcela vire lançamento
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    await page.keyboard.type('30000')
    await choose(page, '#purchase-installments', '3x')
    await sheet.locator('#purchase-counterparty').fill('Ótica Visão')
    await choose(page, '#purchase-category', 'Compras')
    await sheet.locator('#purchase-date').fill('2026-09-15')
    await expect(sheet.locator('#purchase-paid')).toHaveValue('2')
    await expect(sheet).toContainText('Pela data da compra, 3 parcelas já venceram.')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada: 3 parcelas, de out/2026 a dez/2026')).toBeVisible()
    await expect.poll(async () => (await parcels(page, 'Ótica Visão')).map((t) => [t.installment, t.date, t.amount])).toEqual([[3, '2026-12-10', 10000]])
    expect((await vault(page)).purchases.find((p) => p.counterparty === 'Ótica Visão')).toMatchObject({ firstInstallment: 3, installments: 3 })
  })

  test('faturas: situação, totais e o que entra em cada uma; a parcela da fatura abre a compra', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    const next = page.getByTestId('card-next')
    await expect(next).toContainText('Fatura a pagar')
    await expect(next).toContainText(money('R$ 300,00'))
    await expect(next).toContainText('Fatura de jan/2027 · vence em 10/01')
    await expect(page.getByTestId('card-limit')).toContainText('Limite disponível')
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 1.350,00'))
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 1.650,00 usados de R$ 3.000,00'))
    await expect(page.getByTestId('card-installments')).toContainText(money('R$ 1.500,00'))
    await expect(page.getByTestId('card-installments')).toContainText('2 compras parceladas · até set/2027')

    const rows = page.getByTestId('invoice-row')
    await expect(rows).toHaveCount(6)
    await expect(rows.nth(0)).toContainText(/janeiro de 2027/i)
    await expect(rows.nth(0)).toContainText('Fechada')
    await expect(rows.nth(0)).toContainText('vence em 10/01 · 2 compras')
    await expect(rows.nth(0)).toContainText(money('R$ 300,00'))
    await expect(rows.nth(1)).toContainText('Aberta')
    await expect(rows.nth(1)).toContainText('fecha em 03/02 · vence em 10/02 · 3 compras')
    await expect(rows.nth(1)).toContainText(money('R$ 450,00'))
    await expect(rows.nth(2)).toContainText('vence em 10/03 · 2 compras')
    await expect(rows.nth(2)).toContainText(money('R$ 300,00'))
    await expect(rows.nth(3)).toContainText('vence em 10/04 · 1 compra')
    await expect(rows.nth(3)).toContainText(money('R$ 100,00'))
    await page.getByRole('button', { name: 'Mostrar mais 3 faturas' }).click()
    await expect(rows).toHaveCount(9)
    await expect(rows.nth(8)).toContainText(/setembro de 2027/i)
    await page.getByRole('button', { name: 'Mostrar menos' }).click()
    await expect(rows).toHaveCount(6)
    await page.getByRole('button', { name: 'Fatura anterior (1)' }).click()
    await expect(invoiceRow(page, 'dezembro de 2026')).toContainText('venceu em 10/12 · 1 compra')
    await expect(invoiceRow(page, 'dezembro de 2026')).not.toContainText(/Fechada|Aberta/)

    // Abrir a fatura de fevereiro: do maior valor ao menor, com a parcela de cada compra
    const february = invoiceRow(page, 'fevereiro de 2027')
    await february.getByRole('button').first().click()
    await expect(february.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
    const items = page.locator('#invoice-2027-02 li')
    await expect(items).toHaveCount(3)
    await expect(items.nth(0)).toContainText('Decathlon · Bicicleta')
    await expect(items.nth(0)).toContainText('2/3')
    await expect(items.nth(1)).toContainText('Amazon')
    await expect(items.nth(1)).not.toContainText('/')
    await expect(items.nth(2)).toContainText('Fast Shop · Geladeira')
    await expect(items.nth(2)).toContainText('3/10')
    await items.nth(2).getByRole('button').click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Editar compra no cartão' })).toBeVisible()
    await expect(sheet.getByTestId('purchase-opened-installment')).toHaveText('Você abriu a parcela 3 de 10. O que mudar aqui vale para a compra toda.')
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    // Compras parceladas: a mais próxima de vencer primeiro; a à vista não entra na lista
    const purchases = page.getByTestId('purchase-row')
    await expect(purchases).toHaveCount(2)
    await expect(purchases.nth(0)).toContainText('Fast Shop')
    await expect(purchases.nth(0)).toContainText('Geladeira · Parcela 2 de 10 · faltam 9')
    await expect(purchases.nth(0)).toContainText(money('R$ 100,00/mês'))
    await expect(purchases.nth(0)).toContainText(money('faltam R$ 900,00'))
    await expect(purchases.nth(1)).toContainText('Bicicleta · Parcela 1 de 3 · faltam 3')
    await expect(purchases.nth(1)).toContainText(money('faltam R$ 600,00'))
  })

  test('parcela em Lançamentos: "2/10" na linha abre a compra; 10x vira 12x mantendo as parcelas e "Desfazer" volta', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }), '/#/transactions')
    await expect(page.getByText('Janeiro de 2027', { exact: true })).toBeVisible()
    const fastShop = page.getByRole('button', { name: /Fast Shop/ })
    await expect(fastShop).toContainText('Compras · Nubank Roxinho · 2/10 · compra em 20/11/2026 · Geladeira')
    await expect(fastShop).toContainText(money('−R$ 100,00'))
    await expect(page.getByRole('button', { name: /Decathlon/ })).toContainText('Lazer · Nubank Roxinho · 1/3 · compra em 02/01 · Bicicleta')
    const before = await parcels(page, 'Fast Shop')

    await fastShop.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Editar compra no cartão' })).toBeVisible()
    await expect(sheet.getByTestId('purchase-opened-installment')).toContainText('Você abriu a parcela 2 de 10.')
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 1.000,00'))
    await expect(sheet.locator('#purchase-invoice')).toContainText('Dezembro de 2026 · vence 10/12')
    await expect(sheet.locator('#purchase-paid')).toHaveValue('0')

    await choose(page, '#purchase-installments', '12x')
    await expect(sheet).toContainText('12x de R$ 83,33, de dez/2026 a nov/2027. A primeira fica com os centavos que sobram: R$ 83,37.')
    // Ver o valor da parcela e voltar não muda o total
    await sheet.getByRole('radio', { name: 'A parcela' }).click()
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 83,33'))
    await expect(sheet.getByText('Valor de cada parcela', { exact: true })).toBeVisible()
    await sheet.getByRole('radio', { name: 'O total' }).click()
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 1.000,00'))

    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Compra atualizada')).toBeVisible()
    await expect(fastShop).toContainText('2/12')
    await expect(fastShop).toContainText(money('−R$ 83,33'))
    await expect.poll(async () => (await parcels(page, 'Fast Shop')).length).toBe(12)
    const after = await parcels(page, 'Fast Shop')
    // As 10 que existiam continuam sendo os mesmos lançamentos
    expect(after.slice(0, 10).map((t) => t.id)).toEqual(before.map((t) => t.id))
    expect(after.map((t) => t.amount)).toEqual([8337, ...Array(11).fill(8333)])
    expect(after[11].date).toBe('2027-11-10')

    await toast(page, 'Compra atualizada').hover()
    await toast(page, 'Compra atualizada').getByRole('button', { name: 'Desfazer' }).click()
    await expect(fastShop).toContainText('2/10')
    await expect.poll(async () => (await parcels(page, 'Fast Shop')).length).toBe(10)
    expect((await parcels(page, 'Fast Shop')).map((t) => [t.id, t.amount])).toEqual(before.map((t) => [t.id, t.amount]))
  })

  test('antecipar: as parcelas que faltam vão para a fatura aberta e "Desfazer" devolve', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    await page.getByRole('button', { name: 'Mais opções da compra em Fast Shop' }).click()
    const item = page.getByRole('menuitem', { name: /Antecipar parcelas/ })
    await expect(item).toContainText('As que faltam vencem em 10/02')
    await item.click()
    await expect(toast(page, 'Parcelas antecipadas: Fast Shop')).toBeVisible()

    // 3/10 a 10/10 em fevereiro; janeiro (fechada) não muda
    await expect(page.getByTestId('invoice-row')).toHaveCount(3)
    await expect(invoiceRow(page, 'janeiro de 2027')).toContainText(money('R$ 300,00'))
    await expect(invoiceRow(page, 'fevereiro de 2027')).toContainText(money('R$ 1.150,00'))
    await expect(invoiceRow(page, 'fevereiro de 2027')).toContainText('3 compras')
    await expect(invoiceRow(page, 'março de 2027')).toContainText(money('R$ 200,00'))
    await expect(purchaseRow(page, 'Fast Shop')).toContainText('Parcela 2 de 10 · faltam 9')
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 1.350,00'))
    await expect.poll(async () => (await vault(page)).purchases.find((p) => p.counterparty === 'Fast Shop')?.anticipated).toBe('2027-02')
    const list = await parcels(page, 'Fast Shop')
    expect(list.slice(2).every((t) => t.date === '2027-02-10')).toBe(true)
    expect(list[1].date).toBe('2027-01-10')
    // Nada mais a antecipar
    await page.getByRole('button', { name: 'Mais opções da compra em Fast Shop' }).click()
    await expect(page.getByRole('menuitem', { name: /Antecipar parcelas/ })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await toast(page, 'Parcelas antecipadas').hover()
    await toast(page, 'Parcelas antecipadas').getByRole('button', { name: 'Desfazer' }).click()
    await expect(invoiceRow(page, 'março de 2027')).toContainText(money('R$ 300,00'))
    await expect(page.getByTestId('invoice-row')).toHaveCount(6)
    await expect.poll(async () => (await vault(page)).purchases.find((p) => p.counterparty === 'Fast Shop')?.anticipated).toBeUndefined()
    expect((await parcels(page, 'Fast Shop')).map((t) => t.date.slice(0, 7))).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09'])
  })

  test('excluir compra pela lista: confirma, tira as parcelas de Lançamentos e "Desfazer" devolve as mesmas', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    const before = await parcels(page, 'Decathlon')
    await page.getByRole('button', { name: 'Mais opções da compra em Decathlon' }).click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Excluir esta compra?')
    await expect(dialog).toContainText('As 3 parcelas dela saem de Lançamentos, inclusive as que já venceram. Para manter o que já foi pago, edite a compra.')
    await dialog.getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Compra excluída: Decathlon')).toBeVisible()
    await expect(purchaseRow(page, 'Decathlon')).toHaveCount(0)
    await expect(invoiceRow(page, 'janeiro de 2027')).toContainText(money('R$ 100,00'))
    await expect.poll(async () => (await vault(page)).transactions.filter((t) => t.counterparty === 'Decathlon').length).toBe(0)
    expect((await vault(page)).purchases.map((p) => p.counterparty).sort()).toEqual(['Amazon', 'Fast Shop'])

    await toast(page, 'Compra excluída').hover()
    await toast(page, 'Compra excluída').getByRole('button', { name: 'Desfazer' }).click()
    await expect(purchaseRow(page, 'Decathlon')).toContainText('Parcela 1 de 3')
    await expect.poll(async () => (await parcels(page, 'Decathlon')).map((t) => t.id)).toEqual(before.map((t) => t.id))
  })

  test('excluir o cartão: as compras saem, as parcelas ficam em Lançamentos com "2/10" na observação; "Desfazer" religa', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    const deleteCard = async () => {
      await page.getByRole('button', { name: 'Mais opções de Nubank Roxinho' }).click()
      await page.getByRole('menuitem', { name: 'Editar cartão' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Excluir o cartão Nubank Roxinho?')
      await expect(dialog).toContainText('As 3 compras dele saem de Cartões. As parcelas continuam em Lançamentos como despesas no crédito.')
      await dialog.getByRole('button', { name: 'Excluir' }).click()
      await expect(toast(page, 'Cartão excluído: Nubank Roxinho').last()).toBeVisible()
      await expect(page.getByText('Nenhum cartão ainda')).toBeVisible()
    }
    await deleteCard()
    await expect.poll(async () => (await vault(page)).cards.length).toBe(0)
    let data = await vault(page)
    expect(data.purchases).toEqual([])
    expect(data.transactions).toHaveLength(14)
    expect(data.transactions.some((t) => t.purchaseId || t.installment)).toBe(false)
    expect(data.transactions.find((t) => t.counterparty === 'Fast Shop' && t.date === '2027-01-10')?.note).toBe('Geladeira · 2/10')

    await toast(page, 'Cartão excluído').getByRole('button', { name: 'Desfazer' }).click()
    await expect(page.getByTestId('card-panel')).toContainText('Nubank Roxinho')
    await expect(page.getByTestId('purchase-row')).toHaveCount(2)
    await expect.poll(async () => (await vault(page)).transactions.filter((t) => t.purchaseId).length).toBe(14)
    data = await vault(page)
    expect(data.purchases).toHaveLength(3)
    expect(data.transactions.find((t) => t.counterparty === 'Fast Shop' && t.date === '2027-01-10')?.note).toBe('Geladeira')

    // De novo, sem desfazer: em Lançamentos a parcela vira uma despesa comum, com a pista na observação
    await deleteCard()
    await page.goto('/#/transactions')
    const row = page.getByRole('button', { name: /Fast Shop/ })
    await expect(row).toContainText('Geladeira · 2/10')
    await expect(row).not.toContainText('Nubank Roxinho')
    await row.click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Editar despesa' })).toBeVisible()
  })

  test('excluir o cartão, mudar uma parcela em Lançamentos e "Desfazer": a compra mexida fica em Lançamentos, as outras voltam inteiras', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    await page.getByRole('button', { name: 'Mais opções de Nubank Roxinho' }).click()
    await page.getByRole('menuitem', { name: 'Editar cartão' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Cartão excluído: Nubank Roxinho')).toBeVisible()
    // Instantes depois, a parcela 3/3 da Decathlon (agora uma despesa comum, em março) ganha uma observação
    await page.clock.setFixedTime(new Date(`${DAY}T12:00:05`))
    await page.goto('/#/transactions?month=2027-03')
    await page.locator('#main').getByRole('button', { name: /Decathlon/ }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#entry-note').fill('Bicicleta · 3/3 · conferida')
    await sheet.getByRole('button', { name: /^Salvar/ }).first().click()
    await expect(sheet).toHaveCount(0)

    // Antes, a Decathlon voltava com 2 das 3 parcelas: Cartões contava a 3ª como paga e editar a
    // compra a criava de novo, com a despesa editada ainda solta (em dobro no saldo)
    await toast(page, 'Cartão excluído').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Desfeito. 1 compra ficou em Lançamentos: uma parcela dela mudou depois.')).toBeVisible()
    await expect.poll(async () => (await vault(page)).cards.length).toBe(1)
    const data = await vault(page)
    expect(data.purchases.map((p) => p.counterparty).sort()).toEqual(['Amazon', 'Fast Shop'])
    expect(data.transactions.filter((t) => t.purchaseId)).toHaveLength(11)
    const decathlon = data.transactions.filter((t) => t.counterparty === 'Decathlon').sort((a, b) => a.date.localeCompare(b.date))
    expect(decathlon.map((t) => [t.purchaseId ?? null, t.note])).toEqual([
      [null, 'Bicicleta · 1/3'],
      [null, 'Bicicleta · 2/3'],
      [null, 'Bicicleta · 3/3 · conferida'],
    ])
    await page.goto('/#/cards')
    await expect(page.getByTestId('purchase-row')).toHaveCount(1)
    await expect(purchaseRow(page, 'Fast Shop')).toBeVisible()
  })

  test('"Lançar no cartão": a despesa no crédito vira compra no cartão com o que já foi digitado', async ({ page }) => {
    await openCards(page, cardVault(), '/#/transactions')
    await page.keyboard.press('n')
    let sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await page.keyboard.type('25000')
    await sheet.locator('#entry-counterparty').fill('Renner')
    await choose(page, '#entry-category', 'Compras')
    await sheet.locator('#entry-note').fill('Jaqueta')
    await expect(sheet.getByTestId('entry-card-hint')).toHaveCount(0)
    await sheet.getByRole('radio', { name: 'Débito' }).click()
    await expect(sheet.getByTestId('entry-card-hint')).toHaveCount(0)
    await sheet.getByRole('radio', { name: 'Crédito' }).click()
    await expect(sheet.getByTestId('entry-card-hint')).toContainText('Compra no cartão? Lance na fatura certa, à vista ou parcelada.')
    await sheet.getByRole('button', { name: 'Lançar no cartão' }).click()

    sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova compra no cartão' })).toBeVisible()
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 250,00'))
    await expect(sheet.locator('#purchase-counterparty')).toHaveValue('Renner')
    await expect(sheet.locator('#purchase-category')).toContainText('Compras')
    await expect(sheet.locator('#purchase-note')).toHaveValue('Jaqueta')
    await expect(sheet.locator('#purchase-installments')).toContainText('À vista')
    await expect(sheet).toContainText('Entra na fatura de fevereiro de 2027, que vence em 10/02.')
    await choose(page, '#purchase-installments', '5x')
    await expect(sheet).toContainText('5x de R$ 50,00, de fev/2027 a jun/2027.')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada: 5 parcelas, de fev/2027 a jun/2027')).toBeVisible()
    await expect.poll(async () => (await vault(page)).transactions.filter((t) => t.counterparty === 'Renner').length).toBe(5)
    expect((await vault(page)).transactions.every((t) => t.purchaseId)).toBe(true)

    // Sem cartão cadastrado, a dica não aparece (outro cofre: recarrega para entrar nele)
    await createVault(page)
    await page.reload()
    await expect(page.getByText('Nenhum lançamento', { exact: false }).first()).toBeVisible()
    await page.keyboard.press('n')
    sheet = page.getByRole('dialog')
    await sheet.getByRole('radio', { name: 'Crédito' }).click()
    await expect(sheet.getByTestId('entry-card-hint')).toHaveCount(0)
  })

  test('vários cartões: a escolha fica no endereço e a nova compra já vem nele', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true, second: true }))
    const chooser = page.getByRole('navigation', { name: 'Escolher o cartão' })
    await expect(chooser.getByRole('button', { name: 'Nubank Roxinho' })).toHaveAttribute('aria-pressed', 'true')
    await chooser.getByRole('button', { name: 'Itaú Click' }).click()
    await expect(page).toHaveURL(/card=/)
    const panel = page.getByTestId('card-panel')
    await expect(panel).toContainText('Itaú Click')
    await expect(panel).toContainText('Fatura paga pelo Itaú · fecha dia 25 · vence dia 5')
    // Sem limite cadastrado: mostra o que está preso em parcelas
    await expect(page.getByTestId('card-limit')).toContainText('em parcelas a vencer (sem limite cadastrado)')
    await expect(page.getByTestId('card-limit')).toContainText(money('R$ 900,00'))
    await expect(purchaseRow(page, 'Magalu')).toBeVisible()
    await expect(purchaseRow(page, 'Fast Shop')).toHaveCount(0)

    await page.reload()
    await expect(page.getByTestId('card-panel')).toContainText('Itaú Click')
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('#purchase-card')).toContainText('Itaú Click')
    await expect(sheet.getByTestId('purchase-limit')).toHaveCount(0)
    // Trocar o cartão leva a fatura junto (Nubank: fevereiro; Itaú, que fecha dia 25: fevereiro também, vence 05/02)
    await expect(sheet.locator('#purchase-invoice')).toContainText('Fevereiro de 2027 · vence 05/02')
    await choose(page, '#purchase-card', 'Nubank Roxinho')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Fevereiro de 2027 · vence 10/02')
  })

  test('excluir o banco que paga a fatura: o cartão e as parcelas vão para o banco escolhido', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }), '/#/banks')
    await page.getByRole('button', { name: 'Mais opções de Nubank' }).click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('14 lançamentos usam este banco. Escolha para onde eles vão.')
    await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
    await page.getByRole('option', { name: 'Itaú' }).click()
    await expect(dialog).toContainText('O cartão pago por este banco passa a ter a fatura paga pelo escolhido.')
    await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
    await expect(page.getByText('Nubank excluído. 14 lançamentos foram para Itaú.')).toBeVisible()

    await expect.poll(async () => (await vault(page)).banks.some((b) => b.name === 'Nubank')).toBe(false)
    const data = await vault(page)
    const itau = data.banks.find((b) => b.name === 'Itaú')!.id
    expect(data.cards[0].bankId).toBe(itau)
    expect(data.transactions.every((t) => t.bankId === itau)).toBe(true)
    await page.goto('/#/cards')
    await expect(page.getByTestId('card-panel')).toContainText('Fatura paga pelo Itaú')
  })
})

// ---------------------------------------------------------------- fatura da compra

const D7 = '2026-12-07'
const D8 = '2026-12-08'
/** 08/12/2026 de manhã, em Brasília: "Ontem" é 07/12. */
const MORNING = new Date('2026-12-08T11:30:00-03:00')

/** Cofre com o cartão "Nubank" (pago pelo Nubank) com os dias dados e compras de 07/12 (Pedágio, R$ 5,40, à vista). */
function nubankVault(days: { closingDay: number; dueDay: number }, purchases: Partial<PurchaseInput>[] = []): DataState {
  let s = createSeedData()
  const bankId = s.banks.find((b) => b.name === 'Nubank')!.id
  const categoryId = s.categories.find((c) => c.nameKey === 'transport')!.id
  let card
  ;[s, card] = saveCard(s, { name: 'Nubank', bankId, ...days, color: '#8A05BE' }, D8)
  for (const extra of purchases) [s] = savePurchase(s, { cardId: card.id, counterparty: 'Pedágio', categoryId, amount: 540, installments: 1, purchaseDate: D7, ...extra })
  return s
}

async function openMorning(page: Page, data: DataState, path: string) {
  await page.clock.setFixedTime(MORNING)
  await createVault(page, { data })
  await page.goto(path)
  await expect(page.locator('#main h1')).toBeVisible()
}

/** A compra de 07/12 gravada na fatura de dezembro (vence 08/12), que fechou em 01/12: como ficava antes. */
function closedInvoiceVault(): DataState {
  const s = nubankVault({ closingDay: 1, dueDay: 8 }, [{}])
  return {
    ...s,
    purchases: s.purchases.map((p) => ({ ...p, invoice: '2026-12' })),
    transactions: s.transactions.map((t) => (t.purchaseId ? { ...t, date: D8 } : t)),
  }
}

test.describe('fatura da compra', () => {
  test('editar os dias do cartão leva as compras para a fatura certa, diz quantas e "Desfazer" volta', async ({ page }) => {
    // Cadastrado com os dias errados (fecha 8, vence 15): as compras de 07/12 foram para a fatura que vence 15/12
    await openMorning(page, nubankVault({ closingDay: 8, dueDay: 15 }, [{}, {}, { counterparty: 'Pneu', installments: 3, amount: 60000 }]), '/#/cards')
    const before = await vault(page)
    expect(before.purchases.map((p) => p.invoice)).toEqual(['2026-12', '2026-12', '2026-12'])

    await page.getByRole('button', { name: 'Mais opções de Nubank' }).click()
    await page.getByRole('menuitem', { name: 'Editar cartão' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#card-closing').fill('1')
    await sheet.locator('#card-due').fill('8')
    await expect(sheet).toContainText('Compras feitas antes do dia 1 entram na fatura que vence no dia 8; do dia 1 em diante, na seguinte.')
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    const notice = toast(page, 'Cartão atualizado: 3 compras mudaram de fatura')
    await expect(notice).toBeVisible()
    await notice.hover()

    // Pelos dias certos (fecha 1, vence 8), a compra de 07/12 é da fatura de janeiro: nada vai para hoje
    await expect.poll(async () => (await vault(page)).purchases.map((p) => p.invoice)).toEqual(['2027-01', '2027-01', '2027-01'])
    expect((await parcels(page, 'Pedágio')).map((t) => t.date)).toEqual(['2027-01-08', '2027-01-08'])
    expect((await parcels(page, 'Pneu')).map((t) => t.date)).toEqual(['2027-01-08', '2027-02-08', '2027-03-08'])
    await expect(page.getByTestId('card-panel')).toContainText('fecha dia 1 · vence dia 8')

    await notice.getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Desfeito')).toBeVisible()
    await expect(page.getByTestId('card-panel')).toContainText('fecha dia 8 · vence dia 15')
    await expect.poll(async () => (await vault(page)).purchases.map((p) => p.invoice)).toEqual(['2026-12', '2026-12', '2026-12'])
    const back = await vault(page)
    const byId = (list: DataState['transactions']) => Object.fromEntries(list.map((t) => [t.id, t.date]))
    expect(byId(back.transactions)).toEqual(byId(before.transactions))
    expect(back.cards[0]).toMatchObject({ closingDay: 8, dueDay: 15 })
  })

  test('a folha não oferece fatura que fechou antes da compra; a anterior só no dia do fechamento', async ({ page }) => {
    let data = nubankVault({ closingDay: 1, dueDay: 8 })
    const bankId = data.banks.find((b) => b.name === 'Inter')!.id
    ;[data] = saveCard(data, { name: 'Inter', bankId, closingDay: 7, dueDay: 15, color: '#FF7A00' }, D8)
    await openMorning(page, data, '/#/cards')
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('540')
    await sheet.locator('#purchase-counterparty').fill('Pedágio')
    await choose(page, '#purchase-category', 'Transporte')
    await sheet.getByRole('button', { name: 'Ontem', exact: true }).click()

    // Nubank (fecha 1): dezembro fechou em 01/12, antes da compra de 07/12, e não aparece
    await expect(sheet.locator('#purchase-invoice')).toContainText('Janeiro de 2027 · vence 08/01')
    await sheet.locator('#purchase-invoice').click()
    await expect(page.getByRole('option')).toHaveText(['Janeiro de 2027 · vence 08/01', 'Fevereiro de 2027 · vence 08/02', 'Março de 2027 · vence 08/03'])
    await page.getByRole('option', { name: 'Janeiro de 2027 · vence 08/01' }).click()

    // Inter (fecha 7): a compra é do dia do fechamento; a fatura que fecha nesse dia também vale
    await choose(page, '#purchase-card', 'Inter')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Janeiro de 2027 · vence 15/01')
    await sheet.locator('#purchase-invoice').click()
    await expect(page.getByRole('option')).toHaveText(['Dezembro de 2026 · vence 15/12', 'Janeiro de 2027 · vence 15/01', 'Fevereiro de 2027 · vence 15/02', 'Março de 2027 · vence 15/03'])
    await page.getByRole('option', { name: 'Dezembro de 2026 · vence 15/12' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada na fatura de dez/2026')).toBeVisible()
    await expect.poll(async () => (await vault(page)).purchases.map((p) => [p.invoice, p.purchaseDate])).toEqual([['2026-12', D7]])
    expect((await parcels(page, 'Pedágio')).map((t) => t.date)).toEqual(['2026-12-15'])
  })

  test('compra gravada numa fatura que fechou antes dela: aparece explicada, a folha avisa e oferece a certa', async ({ page }) => {
    await openMorning(page, closedInvoiceVault(), '/#/cards')
    // Em Cartões, a fatura de dezembro (fechou em 01/12) diz que tem compra de depois do fechamento
    await expect(invoiceRow(page, 'dezembro de 2026')).toContainText('1 compra feita depois do fechamento')

    // Em Lançamentos, a parcela está em "Hoje" (o vencimento dessa fatura), com a data da compra
    await page.goto('/#/transactions')
    const today = page.getByRole('group', { name: 'Hoje' })
    await expect(today.getByRole('button', { name: /Pedágio/ })).toContainText('Transporte · Nubank · compra em 07/12')
    await today.getByRole('button', { name: /Pedágio/ }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Editar compra no cartão' })).toBeVisible()
    const warning = sheet.getByTestId('purchase-invoice-closed')
    await expect(warning).toContainText(
      'Essa fatura fechou em 01/12, antes da compra, e por isso a compra aparece em Lançamentos em 08/12. Pelos dias do cartão, a compra é da fatura de janeiro de 2027.',
    )
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.classList.remove('dark', 'light') || document.documentElement.classList.add(t), theme)
      // O fundo da folha muda de cor aos poucos: confere depois da transição
      await expect.poll(() => contrastRatio(warning), { message: theme }).toBeGreaterThanOrEqual(4.5)
    }
    await expect(sheet.locator('#purchase-invoice')).toContainText('Dezembro de 2026 · vence 08/12')
    await sheet.locator('#purchase-invoice').click()
    await expect(page.getByRole('option', { name: /Dezembro de 2026/ })).toContainText('fechou antes da compra')
    await page.getByRole('option', { name: /Dezembro de 2026/ }).click()

    // Salvar sem trocar continua valendo, e nada muda sozinho
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Compra atualizada')).toBeVisible()
    await expect(sheet).toBeHidden()
    expect((await vault(page)).purchases[0].invoice).toBe('2026-12')
    expect((await parcels(page, 'Pedágio')).map((t) => t.date)).toEqual([D8])

    // A certa, com um toque
    await today.getByRole('button', { name: /Pedágio/ }).click()
    await sheet.getByRole('button', { name: 'Usar a fatura de janeiro de 2027' }).click()
    await expect(sheet.locator('#purchase-invoice')).toContainText('Janeiro de 2027 · vence 08/01')
    await expect(sheet.getByTestId('purchase-invoice-closed')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Compra atualizada')).toHaveCount(2)
    await expect(page.getByRole('group', { name: 'Hoje' })).toHaveCount(0)
    await expect.poll(async () => (await vault(page)).purchases[0].invoice).toBe('2027-01')
    expect((await parcels(page, 'Pedágio')).map((t) => t.date)).toEqual(['2027-01-08'])
  })

  test('fatura que fechou antes da compra não é gravada: erro no campo, com a certa (folha antiga numa aba, compra corrigida na outra)', async ({ page, context }) => {
    await openMorning(page, closedInvoiceVault(), '/#/transactions')
    await page.getByRole('group', { name: 'Hoje' }).getByRole('button', { name: /Pedágio/ }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Dezembro de 2026 · vence 08/12')

    // Na outra aba, a compra vai para a fatura certa; esta aba recebe os dados novos
    const reloaded = page.waitForResponse((r) => r.url().includes('/api/vault/data') && r.request().method() === 'GET')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/transactions')
    await other.getByRole('group', { name: 'Hoje' }).getByRole('button', { name: /Pedágio/ }).click()
    await choose(other, '#purchase-invoice', 'Janeiro de 2027 · vence 08/01')
    await other.getByRole('dialog').getByRole('button', { name: 'Salvar alterações' }).click()
    await expect.poll(async () => (await vault(page)).purchases[0].invoice).toBe('2027-01')
    await reloaded
    await other.close()

    // Aqui a folha ainda está com dezembro, que fechou antes da compra: não grava por cima
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(sheet.getByRole('alert')).toHaveText('Essa fatura fechou em 01/12, antes da compra. Escolha a de janeiro de 2027 ou uma seguinte.')
    await expect(sheet.locator('#purchase-invoice')).toHaveAttribute('aria-invalid', 'true')
    await expect(sheet.locator('#purchase-invoice')).toBeFocused()
    expect((await vault(page)).purchases[0].invoice).toBe('2027-01')
    await choose(page, '#purchase-invoice', 'Janeiro de 2027 · vence 08/01')
    await expect(sheet.getByRole('alert')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(sheet).toBeHidden()
    expect((await parcels(page, 'Pedágio')).map((t) => t.date)).toEqual(['2027-01-08'])
  })

  test('tocar em "Ontem" já marcado não troca a fatura escolhida; outra data volta à que a data indica', async ({ page }) => {
    await openMorning(page, nubankVault({ closingDay: 1, dueDay: 8 }), '/#/cards')
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('540')
    await sheet.locator('#purchase-counterparty').fill('Pedágio')
    await choose(page, '#purchase-category', 'Transporte')
    const yesterday = sheet.getByRole('button', { name: 'Ontem', exact: true })
    await yesterday.click()
    await expect(sheet.locator('#purchase-invoice')).toContainText('Janeiro de 2027 · vence 08/01')
    // O banco lançou na fatura seguinte
    await choose(page, '#purchase-invoice', 'Fevereiro de 2027 · vence 08/02')
    await yesterday.click()
    await expect(yesterday).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet.locator('#purchase-invoice')).toContainText('Fevereiro de 2027 · vence 08/02')
    await sheet.getByRole('button', { name: 'Hoje', exact: true }).click()
    await expect(sheet.locator('#purchase-invoice')).toContainText('Janeiro de 2027 · vence 08/01')
    await yesterday.click()
    await choose(page, '#purchase-invoice', 'Fevereiro de 2027 · vence 08/02')
    await yesterday.click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada na fatura de fev/2027')).toBeVisible()
    await expect.poll(async () => (await vault(page)).purchases.map((p) => [p.invoice, p.purchaseDate])).toEqual([['2027-02', D7]])
  })
})

test.describe('bordas', () => {
  test('cadastro do cartão: campos obrigatórios, dia fora de 1 a 31 e nome repetido', async ({ page }) => {
    await openCards(page, cardVault())
    await page.getByRole('button', { name: 'Novo cartão' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Dê um nome ao cartão')).toBeVisible()
    await expect(sheet.getByText('Um dia de 1 a 31')).toHaveCount(2)
    await expect(sheet.locator('#card-name')).toBeFocused()

    await sheet.locator('#card-name').fill('nubank roxinho')
    await sheet.locator('#card-closing').fill('32')
    await sheet.locator('#card-due').fill('0')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Um dia de 1 a 31')).toHaveCount(2)
    // Só números: letras não entram
    await sheet.locator('#card-closing').fill('3a')
    await expect(sheet.locator('#card-closing')).toHaveValue('3')
    await sheet.locator('#card-due').fill('10')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Já existe um cartão com esse nome')).toBeVisible()

    await page.keyboard.press('Escape')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Descartar o cartão?')
    await confirm.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect((await vault(page)).cards).toHaveLength(1)
  })

  test('cartão excluído em outra aba com a edição aberta aqui: avisa e fecha, sem cadastrar outro cartão', async ({ page, context }) => {
    await openCards(page, cardVault())
    await page.getByRole('button', { name: 'Mais opções de Nubank Roxinho' }).click()
    await page.getByRole('menuitem', { name: 'Editar cartão' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#card-name').fill('Nubank Ultravioleta')

    const reloaded = page.waitForResponse((r) => r.url().includes('/api/vault/data') && r.request().method() === 'GET')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/cards')
    await other.getByRole('button', { name: 'Mais opções de Nubank Roxinho' }).click()
    await other.getByRole('menuitem', { name: 'Editar cartão' }).click()
    await other.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await other.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect.poll(async () => (await vault(page)).cards.length).toBe(0)
    await reloaded
    await other.close()

    // Antes, a folha continuava aberta e "Salvar alterações" cadastrava um cartão novo, vazio
    await expect(toast(page, 'Não encontrado. Talvez já tenha sido excluído.')).toBeVisible()
    await expect(sheet).toBeHidden()
    expect((await vault(page)).cards).toEqual([])
  })

  test('clique duplo em "Salvar alterações" do cartão grava uma vez só, e o "Desfazer" volta os dias e as faturas', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    const dates = (data: DataState) => data.transactions.map((t) => `${t.id} ${t.date}`).sort()
    const before = await vault(page)
    await page.getByRole('button', { name: 'Mais opções de Nubank Roxinho' }).click()
    await page.getByRole('menuitem', { name: 'Editar cartão' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#card-closing').fill('25')
    await sheet.locator('#card-due').fill('5')
    // Antes, o segundo clique gravava de novo: dois avisos, e o "Desfazer" do primeiro não valia mais
    await sheet.getByRole('button', { name: 'Salvar alterações' }).dblclick()
    await expect(sheet).toBeHidden()
    await expect(toast(page, /^Cartão atualizado/)).toHaveCount(1)
    await expect.poll(async () => (await vault(page)).cards[0].closingDay).toBe(25)
    await toast(page, /^Cartão atualizado/).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Desfeito')).toBeVisible()
    await expect.poll(async () => (await vault(page)).cards[0].closingDay).toBe(3)
    expect(dates(await vault(page))).toEqual(dates(before))
  })

  test('compra no modo "A parcela" que passa do teto do valor: diz o valor máximo', async ({ page }) => {
    await openCards(page, cardVault())
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await choose(page, '#purchase-installments', '48x')
    await sheet.getByRole('radio', { name: 'A parcela' }).click()
    await sheet.locator('#purchase-amount').click()
    await page.keyboard.type('9999999999999')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    // Antes: "Digite um valor maior que zero."
    await expect(sheet.getByRole('alert').first()).toHaveText(/^O valor máximo é R\$\s99\.999\.999\.999,99\.$/)
    await expect(sheet.locator('#purchase-amount')).toBeFocused()
  })

  test('compra: campos obrigatórios, parcela menor que 1 centavo e limite estourado (avisa, mas deixa salvar)', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Digite um valor maior que zero.')).toBeVisible()
    await expect(sheet.getByText('Preencha este campo.')).toBeVisible()
    await expect(sheet.getByText('Escolha uma categoria.')).toBeVisible()
    await expect(sheet.locator('#purchase-amount')).toBeFocused()

    await page.keyboard.type('5')
    await choose(page, '#purchase-installments', '10x')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Cada parcela precisa de pelo menos 1 centavo')).toBeVisible()

    // R$ 2.000,05 em 2x: passa do disponível (R$ 1.350,00) em R$ 650,05
    await sheet.locator('#purchase-amount').click()
    await page.keyboard.press('Backspace')
    await page.keyboard.type('200005')
    await expect(sheet.locator('#purchase-amount')).toHaveValue(brl('R$ 2.000,05'))
    await choose(page, '#purchase-installments', '2x')
    await expect(sheet.getByTestId('purchase-limit')).toHaveText(/^Passa do limite do cartão em R\$\s650,05\.$/)
    await sheet.locator('#purchase-counterparty').fill('Apple')
    await choose(page, '#purchase-category', 'Compras')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Compra lançada: 2 parcelas')).toBeVisible()
    await expect(page.getByTestId('card-limit')).toContainText(money('−R$ 650,05'))
  })

  test('muitas compras em aberto: 50 de cada vez com "Mostrar mais", e o foco vai para a primeira que apareceu', async ({ page }) => {
    let data = cardVault()
    const cardId = data.cards[0].id
    const categoryId = data.categories.find((c) => c.nameKey === 'shopping')!.id
    for (let i = 1; i <= 60; i++) {
      ;[data] = savePurchase(data, { cardId, counterparty: `Loja ${String(i).padStart(2, '0')}`, categoryId, amount: 30000, installments: 3, purchaseDate: '2027-01-04' })
    }
    await openCards(page, data)
    // Antes, as 60 eram desenhadas de uma vez (com centenas, a tela travava por segundos)
    const rows = page.getByTestId('card-purchases').getByTestId('purchase-row')
    await expect(rows).toHaveCount(50)
    const more = page.getByRole('button', { name: 'Mostrar mais (10 restantes)' })
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(60)
    await expect(more).toHaveCount(0)
    // O botão some com o clique: o foco vai para a primeira compra que apareceu, não para o corpo da página
    await expect(rows.nth(50).getByRole('button').first()).toBeFocused()
  })

  test('"Ocultar valores" esconde os valores de Cartões e da prévia da compra', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }))
    await page.getByRole('button', { name: 'Ocultar valores' }).click()
    await page.getByRole('button', { name: 'Fatura anterior (1)' }).click()
    await invoiceRow(page, 'fevereiro de 2027').getByRole('button').first().click()
    await expect(page.locator('#invoice-2027-02 li')).toHaveCount(3)
    expect(await page.locator('#main').innerText()).not.toMatch(/R\$\s?-?\d/)

    await page.getByRole('button', { name: 'Nova compra' }).first().click()
    const sheet = page.getByRole('dialog')
    await page.keyboard.type('100000')
    await choose(page, '#purchase-installments', '10x')
    await expect(sheet.getByText(/^10x de •+, de fev\/2027 a nov\/2027\.$/)).toBeVisible()
    await expect(sheet.getByTestId('purchase-limit')).not.toContainText('R$')
  })

  test('"Apagar tudo" conta e apaga os cartões; "Desfazer" devolve', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true }), '/#/settings')
    await expect(page.getByText(/nenhum lembrete · 1 cartão$/)).toBeVisible()
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('14 lançamentos, nenhuma transferência, nenhuma operação de investimento, nenhum relatório salvo, nenhum lembrete e 1 cartão.')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(toast(page, 'Dados apagados')).toBeVisible()
    await expect(page.getByText(/nenhum lembrete · nenhum cartão$/)).toBeVisible()
    await expect.poll(async () => (await vault(page)).cards.length).toBe(0)
    expect((await vault(page)).purchases).toEqual([])
    await toast(page, 'Dados apagados').getByRole('button', { name: 'Desfazer' }).click()
    await expect(page.getByText(/nenhum lembrete · 1 cartão$/)).toBeVisible()
    await page.goto('/#/cards')
    await expect(page.getByTestId('purchase-row')).toHaveCount(2)
  })

  test('contraste e celular: situação das faturas legível nos dois temas e nada passa da tela', async ({ page }) => {
    await openCards(page, cardVault({ purchases: true, name: 'Cartão de crédito com um nome bem comprido para testar o corte' }))
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.classList.remove('dark', 'light') || document.documentElement.classList.add(t), theme)
      for (const locator of [
        invoiceRow(page, 'janeiro de 2027').getByText('Fechada'),
        invoiceRow(page, 'fevereiro de 2027').getByText('Aberta'),
        page.getByTestId('card-next').getByText('Fatura de jan/2027 · vence em 10/01'),
        purchaseRow(page, 'Fast Shop').getByText('Geladeira · Parcela 2 de 10 · faltam 9'),
      ]) {
        expect(await contrastRatio(locator), `${theme}: ${await locator.textContent()}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByTestId('card-panel')).toBeVisible()
    await expect(invoiceRow(page, 'janeiro de 2027').getByText('Fechada')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const main = page.locator('#main')
    expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    // O nome da compra cabe inteiro no celular (o ícone da categoria sai para dar espaço)
    const name = purchaseRow(page, 'Fast Shop').getByText('Fast Shop', { exact: true })
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    // A folha da compra no celular também cabe
    await page.getByRole('button', { name: 'Mais opções da compra em Fast Shop' }).click()
    await page.getByRole('menuitem', { name: 'Editar' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('button', { name: 'Salvar alterações' })).toBeVisible()
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  })
})

test('teto de lançamentos: uma compra cujas parcelas passariam do teto avisa, não grava e a folha fica aberta', async ({ page }) => {
  // Antes: "Compra lançada" e, segundos depois, o servidor recusava as parcelas e a compra sumia.
  const s = cardVault()
  const bank = s.banks.find((b) => b.name === 'Nubank')!.id
  const category = s.categories.find((c) => c.nameKey === 'groceries')!.id
  const one = { kind: 'expense' as const, amount: 100, date: '2026-06-01', bankId: bank, categoryId: category, counterparty: 'Feira', createdAt: '2026-06-01T12:00:00.000Z', updatedAt: '2026-06-01T12:00:00.000Z' }
  await openCards(page, { ...s, transactions: Array.from({ length: 200_000 - 5 }, () => ({ ...one, id: crypto.randomUUID() })) })
  await page.getByRole('button', { name: 'Nova compra' }).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('#purchase-amount')).toBeFocused()
  await page.keyboard.type('120000')
  await choose(page, '#purchase-installments', '12x')
  await sheet.locator('#purchase-counterparty').fill('Fast Shop')
  await choose(page, '#purchase-category', 'Compras')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(toast(page, 'O cofre chegou ao limite de 200.000 lançamentos.')).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Nova compra no cartão' })).toBeVisible()
  await expect(sheet.locator('#purchase-counterparty')).toHaveValue('Fast Shop')
  await expect(toast(page, /Compra lançada/)).toHaveCount(0)
  // 5 parcelas cabem exatamente no teto.
  await choose(page, '#purchase-installments', '5x')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(toast(page, /Compra lançada: 5 parcelas/)).toBeVisible()
  await expect.poll(async () => (await vault(page)).transactions.length, { timeout: 20_000 }).toBe(200_000)
  expect((await vault(page)).purchases).toHaveLength(1)
})

test('trocar de folha: "Novo cartão" na compra e "Lançar no cartão" na despesa deixam o foco na folha nova, também depois que a anterior sai', async ({ page }) => {
  // Onde está o foco: o título da folha em que ele está, ou "fora".
  const focusIn = () =>
    page.evaluate(() => {
      const dialog = document.activeElement?.closest('[role=dialog]')
      const title = dialog?.getAttribute('aria-labelledby')
      return title ? document.getElementById(title)?.textContent : 'fora'
    })
  await createVault(page)
  await page.goto('/#/cards')
  await page.getByRole('button', { name: 'Novo', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Compra no cartão' }).click()
  let sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Cadastre um cartão primeiro')
  await expect(page.locator('[data-enter]')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Novo cartão' }).click()
  sheet = page.getByRole('dialog', { name: 'Novo cartão' })
  await expect(sheet.locator('#card-name')).toBeFocused()
  // A folha da compra termina de sair (antes, ao sair, ela levava o foco para o botão "Novo" da
  // barra lateral, e o que se digitava sumia).
  await expect(page.locator('[role=dialog]')).toHaveCount(1)
  await page.waitForTimeout(500)
  await expect(sheet.locator('#card-name')).toBeFocused()
  await page.keyboard.type('Nubank Roxinho')
  await expect(sheet.locator('#card-name')).toHaveValue('Nubank Roxinho')
  await choose(page, '#card-bank', 'Nubank')
  await sheet.locator('#card-closing').fill('3')
  await sheet.locator('#card-due').fill('10')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
  // Uma despesa salva antes, com o "Desfazer" ainda no aviso.
  await page.keyboard.type('1000')
  await sheet.locator('#entry-counterparty').fill('Padaria')
  await choose(page, '#entry-category', 'Mercado')
  await sheet.getByRole('button', { name: 'Salvar e criar outro' }).click()
  await expect(sheet.locator('#entry-counterparty')).toHaveValue('')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('25000')
  await sheet.locator('#entry-counterparty').fill('Renner')
  await choose(page, '#entry-category', 'Compras')
  await sheet.getByRole('radio', { name: 'Crédito' }).click()
  await sheet.getByRole('button', { name: 'Lançar no cartão' }).click()
  await expect(page.getByRole('heading', { name: 'Nova compra no cartão' })).toBeVisible()
  // Uma lista aberta logo depois da troca continua aberta quando a folha da despesa termina de sair.
  await page.locator('#purchase-category').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('listbox')).toBeVisible()
  await expect(page.locator('[role=dialog]')).toHaveCount(1)
  await page.waitForTimeout(500)
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  expect(await focusIn()).toBe('Nova compra no cartão')
  // O "Desfazer" do aviso da despesa de antes: desfaz, e o foco volta para a folha da compra.
  await toast(page, 'Despesa salva').getByRole('button', { name: 'Desfazer' }).click()
  await expect(toast(page, 'Lançamento desfeito')).toBeVisible()
  expect(await focusIn()).toBe('Nova compra no cartão')
})

test('com um cartão já cadastrado, "Novo cartão" abre com o foco no Nome, o rótulo é o do campo e nenhum id se repete na tela', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/cards')
  await page.getByRole('button', { name: 'Novo cartão' }).first().click()
  let sheet = page.getByRole('dialog', { name: 'Novo cartão' })
  await sheet.locator('#card-name').fill('Nubank Roxinho')
  await choose(page, '#card-bank', 'Nubank')
  await sheet.locator('#card-closing').fill('3')
  await sheet.locator('#card-due').fill('10')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByTestId('card-panel').getByRole('heading', { name: 'Nubank Roxinho' })).toBeVisible()
  await expect(page.locator('[role=dialog]')).toHaveCount(0)

  await page.getByRole('button', { name: 'Novo cartão' }).first().click()
  sheet = page.getByRole('dialog', { name: 'Novo cartão' })
  // Antes, o título do cartão na tela tinha o mesmo id do campo: o foco e o rótulo iam para ele.
  await expect(sheet.getByLabel('Nome', { exact: true })).toBeFocused()
  await page.keyboard.type('Inter')
  await expect(sheet.locator('#card-name')).toHaveValue('Inter')
  const repeated = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    return ids.filter((id, i) => ids.indexOf(id) !== i)
  })
  expect(repeated).toEqual([])
})
