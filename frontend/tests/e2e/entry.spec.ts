// Folha "Novo": salvar e criar outro, envio único, descartar, desfazer, lembrar nome, datas (e os
// atalhos Hoje e Ontem numa folha aberta antes da meia-noite), cadastros que faltam, pagar um lembrete pelo atalho, duas abas, quantidade e total calculado do
// investimento, "Ocultar valores", o que o leitor de tela lê junto com cada campo, as setas nos grupos
// de opções, o teto do cofre, o botão Novo da barra lateral numa janela baixa e o foco ao voltar do
// "Descartar?".

import type { Locator, Page } from '@playwright/test'
import { createSeedData } from '../../src/data/model'
import { saveReminder } from '../../src/data/reminders'
import type { DataState, Investment } from '../../src/data/types'
import { addDays } from '../../src/lib/dates'
import { brl, createVault, expect, mockApi, test, TODAY } from './fixtures'

function toast(page: Page, message: string): Locator {
  return page.getByRole('status').locator(':scope > div', { hasText: message }).last()
}

/** Abre uma despesa nova na lista de lançamentos (atalho N). */
async function openExpense(page: Page) {
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  return sheet
}

async function fillExpense(page: Page, sheet: Locator, { cents, who, category }: { cents: string; who: string; category: string }) {
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type(cents)
  await sheet.locator('#entry-counterparty').fill(who)
  await sheet.locator('#entry-category').click()
  await page.getByRole('option', { name: category, exact: true }).click()
}

const row = (page: Page, who: string) => page.getByRole('button', { name: new RegExp(who) })
/** Data como o campo mostra em português (dd/mm/aaaa) e de volta para AAAA-MM-DD. */
const br = (iso: string) => iso.split('-').reverse().join('/')
const isoOf = (text: string) => text.split('/').reverse().join('-')

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('com cadastros prontos', () => {
  test.beforeEach(async ({ page }) => {
    await createVault(page)
    await page.goto('/#/transactions')
  })

  test('salvar e criar outro: mantém banco e data, limpa o resto e volta para o valor', async ({ page }) => {
    const sheet = await openExpense(page)
    await sheet.locator('#entry-bank').click()
    await page.getByRole('option', { name: 'Itaú' }).click()
    await sheet.getByRole('button', { name: 'Ontem' }).click()
    const yesterday = isoOf(await sheet.locator('#entry-date').inputValue())
    await fillExpense(page, sheet, { cents: '1250', who: 'Feira do Bom Fim', category: 'Mercado' })
    await sheet.getByRole('radio', { name: 'Pix' }).click()
    await sheet.locator('#entry-note').fill('verduras')
    await sheet.getByRole('button', { name: 'Salvar e criar outro' }).click()

    await expect(toast(page, 'Despesa salva')).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await expect(sheet.locator('#entry-amount')).toBeFocused()
    await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 0,00'))
    await expect(sheet.locator('#entry-counterparty')).toHaveValue('')
    await expect(sheet.locator('#entry-note')).toHaveValue('')
    await expect(sheet.locator('#entry-category')).toContainText('Selecione')
    await expect(sheet.getByRole('radio', { name: 'Pix' })).toHaveAttribute('aria-checked', 'false')
    await expect(sheet.locator('#entry-bank')).toContainText('Itaú')
    await expect(sheet.locator('#entry-date')).toHaveValue(br(yesterday))

    // O segundo pelo atalho (Ctrl + Shift + Enter); depois fecha com Salvar.
    await fillExpense(page, sheet, { cents: '890', who: 'Banca do Zé', category: 'Mercado' })
    await sheet.locator('#entry-counterparty').press('Control+Shift+Enter')
    await expect(sheet.locator('#entry-counterparty')).toHaveValue('')
    await fillExpense(page, sheet, { cents: '300', who: 'Pastel da Feira', category: 'Restaurantes e delivery' })
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)

    // Gravados no cofre: continuam lá depois de recarregar (no mês de ontem). Espera a gravação
    // terminar: recarregar no meio descarta o que falta, como fechar a aba (o navegador pergunta
    // antes, e o teste aceita); com a máquina carregada, a gravação leva mais que o teste.
    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    await page.goto(`/#/transactions?month=${yesterday.slice(0, 7)}`)
    await page.reload()
    for (const who of ['Feira do Bom Fim', 'Banca do Zé', 'Pastel da Feira']) await expect(row(page, who)).toHaveCount(1)
    await expect(row(page, 'Feira do Bom Fim')).toContainText('verduras')
    await expect(row(page, 'Feira do Bom Fim')).toContainText('Itaú')
  })

  test('envio único: clique duplo, Enter repetido e clique duplo em "criar outro" geram um lançamento cada', async ({ page }) => {
    let sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '1000', who: 'Clique Duplo', category: 'Mercado' })
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).dblclick()
    await expect(sheet).toHaveCount(0)

    sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '2000', who: 'Enter Repetido', category: 'Mercado' })
    await sheet.locator('#entry-note').click()
    await sheet.locator('#entry-counterparty').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+Enter')
    await expect(sheet).toHaveCount(0)

    sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '3000', who: 'Criar Outro Duplo', category: 'Mercado' })
    await sheet.getByRole('button', { name: 'Salvar e criar outro' }).dblclick()
    await expect(sheet.locator('#entry-counterparty')).toHaveValue('')
    // O segundo clique não vira uma tentativa com o formulário vazio.
    await expect(sheet.getByText('Digite um valor maior que zero.')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)

    for (const who of ['Clique Duplo', 'Enter Repetido', 'Criar Outro Duplo']) await expect(row(page, who)).toHaveCount(1)
    // Espera a gravação terminar antes de recarregar (veja "salvar e criar outro").
    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    await page.reload()
    for (const who of ['Clique Duplo', 'Enter Repetido', 'Criar Outro Duplo']) await expect(row(page, who)).toHaveCount(1)
  })

  test('fechar com algo preenchido pede confirmação; vazio fecha direto', async ({ page }) => {
    let sheet = await openExpense(page)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)

    // Trocar só o tipo não conta como preenchido (nem para Investimento, que tem outros campos).
    sheet = await openExpense(page)
    await sheet.getByRole('radio', { name: 'Receita' }).click()
    await sheet.getByRole('radio', { name: 'Investimento' }).click()
    await sheet.getByRole('button', { name: 'Fechar' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.keyboard.press('n')
    await sheet.getByRole('radio', { name: 'Despesa' }).click()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)

    sheet = await openExpense(page)
    await page.keyboard.type('4500')
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByRole('heading', { name: 'Descartar este lançamento?' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Continuar editando' }).click()
    await expect(confirm).toHaveCount(0)
    await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 45,00'))

    await sheet.getByRole('button', { name: 'Cancelar' }).click()
    await confirm.getByRole('button', { name: 'Descartar' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText('Nenhum lançamento neste mês.')).toBeVisible()

    // Edição: só pergunta se algo mudou.
    sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '1000', who: 'Para Editar', category: 'Mercado' })
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await row(page, 'Para Editar').click()
    await expect(sheet.getByRole('heading', { name: 'Editar despesa' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await row(page, 'Para Editar').click()
    await sheet.locator('#entry-note').fill('mudei')
    await page.keyboard.press('Escape')
    await expect(confirm.getByRole('heading', { name: 'Descartar as alterações?' })).toBeVisible()
    await confirm.getByRole('button', { name: 'Descartar' }).click()
    await expect(row(page, 'Para Editar')).not.toContainText('mudei')
  })

  test('desfazer: o novo some (também no cofre) e a edição volta ao que era', async ({ page }) => {
    let sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '7700', who: 'Compra Errada', category: 'Mercado' })
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(row(page, 'Compra Errada')).toHaveCount(1)
    await toast(page, 'Despesa salva').getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, 'Compra Errada')).toHaveCount(0)
    await expect(toast(page, 'Lançamento desfeito')).toBeVisible()
    // Espera a gravação terminar antes de recarregar (veja "salvar e criar outro").
    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Nenhum lançamento neste mês.')).toBeVisible()

    sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '1000', who: 'Aluguel da Vaga', category: 'Moradia' })
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await row(page, 'Aluguel da Vaga').click()
    await sheet.locator('#entry-amount').click()
    await page.keyboard.type('0')
    await sheet.locator('#entry-counterparty').fill('Aluguel da Garagem')
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(row(page, 'Aluguel da Garagem')).toContainText('R$ 100,00')
    await toast(page, 'Alterações salvas').getByRole('button', { name: 'Desfazer' }).click()
    await expect(row(page, 'Aluguel da Vaga')).toContainText('R$ 10,00')
    await expect(row(page, 'Aluguel da Garagem')).toHaveCount(0)

    // Com a folha ainda aberta ("Salvar e criar outro"): o aviso continua clicável e a folha não fecha.
    sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '5500', who: 'Duplicado Sem Querer', category: 'Mercado' })
    await sheet.getByRole('button', { name: 'Salvar e criar outro' }).click()
    // Com a folha aberta, a lista atrás fica fora da árvore de acessibilidade: confere pelo texto.
    const behind = page.locator('#main').getByText('Duplicado Sem Querer')
    await expect(behind).toHaveCount(1)
    await toast(page, 'Despesa salva').getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Lançamento desfeito')).toBeVisible()
    await expect(behind).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(sheet.locator('#entry-amount')).toBeFocused()
  })

  test('N logo depois de salvar: o que se digita cai no valor, mesmo com a folha anterior saindo', async ({ page }) => {
    const sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '1000', who: 'Rápido', category: 'Mercado' })
    await sheet.locator('#entry-counterparty').press('Control+Enter')
    await page.keyboard.press('n')
    await page.keyboard.type('123')
    await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 1,23'))
    await expect(sheet.locator('#entry-amount')).toBeFocused()
  })

  test('lembra categoria e forma de pagamento pelo nome, sem passar por cima da escolha', async ({ page }) => {
    let sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '15000', who: 'Zaffari', category: 'Mercado' })
    await sheet.getByRole('radio', { name: 'Débito' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)

    sheet = await openExpense(page)
    await page.keyboard.type('2000')
    await sheet.locator('#entry-counterparty').fill('ZAFFARI')
    await expect(sheet.locator('#entry-category')).toContainText('Mercado')
    await expect(sheet.getByRole('radio', { name: 'Débito' })).toHaveAttribute('aria-checked', 'true')
    // Sem categoria escolhida à mão, o erro de categoria some junto.
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)

    sheet = await openExpense(page)
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Restaurantes e delivery', exact: true }).click()
    await sheet.getByRole('radio', { name: 'Crédito' }).click()
    await sheet.locator('#entry-counterparty').fill('Zaffari')
    await expect(sheet.locator('#entry-category')).toContainText('Restaurantes e delivery')
    await expect(sheet.getByRole('radio', { name: 'Crédito' })).toHaveAttribute('aria-checked', 'true')

    // Receita não usa o que foi lembrado das despesas.
    await sheet.getByRole('radio', { name: 'Receita' }).click()
    await expect(sheet.locator('#entry-category')).toContainText('Selecione')
    await sheet.locator('#entry-counterparty').fill('Zaffari ')
    await expect(sheet.locator('#entry-category')).toContainText('Selecione')
  })

  test('validação leva o foco ao primeiro campo com problema', async ({ page }) => {
    const sheet = await openExpense(page)
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.locator('#entry-amount')).toBeFocused()
    await page.keyboard.type('100')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.locator('#entry-counterparty')).toBeFocused()
    await page.keyboard.type('Alguém')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.locator('#entry-category')).toBeFocused()
    await expect(sheet.getByText('Preencha este campo.')).toHaveCount(0)
  })

  test('datas: Hoje e Ontem, aviso de futuro e limite de anos', async ({ page }) => {
    const sheet = await openExpense(page)
    const [today, yesterday, tomorrow] = await page.evaluate(() => {
      const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const at = (days: number) => {
        const d = new Date()
        d.setDate(d.getDate() + days)
        return iso(d)
      }
      return [at(0), at(-1), at(1)]
    })
    const date = sheet.locator('#entry-date')
    await expect(date).toHaveValue(br(today))
    await expect(sheet.getByRole('button', { name: 'Hoje' })).toHaveAttribute('aria-pressed', 'true')
    await sheet.getByRole('button', { name: 'Ontem' }).click()
    await expect(date).toHaveValue(br(yesterday))
    await expect(sheet.getByRole('button', { name: 'Ontem' })).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet.getByRole('button', { name: 'Hoje' })).toHaveAttribute('aria-pressed', 'false')

    await date.fill(tomorrow)
    await expect(sheet.getByText('Data no futuro. Confira se é isso mesmo.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Hoje' }).click()
    await expect(sheet.getByText('Data no futuro. Confira se é isso mesmo.')).toHaveCount(0)

    await fillExpense(page, sheet, { cents: '100', who: 'Ano Errado', category: 'Mercado' })
    await date.fill('2300-01-01')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Escolha uma data válida, entre 1900 e 2199.')).toBeVisible()
    await expect(date).toBeFocused()
    await sheet.getByRole('button', { name: 'Hoje' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(row(page, 'Ano Errado')).toHaveCount(1)
  })

  test('N abre o último tipo usado; trocar o tipo tira a categoria que não serve', async ({ page }) => {
    await page.getByRole('button', { name: 'Novo' }).first().click()
    await page.getByRole('menuitem', { name: 'Receita' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Nova receita' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await page.keyboard.press('n')
    await expect(sheet.getByRole('heading', { name: 'Nova receita' })).toBeVisible()

    await sheet.getByRole('radio', { name: 'Despesa' }).click()
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Mercado', exact: true }).click()
    // Investimento não usa categoria: ao voltar, ela continua lá.
    await sheet.getByRole('radio', { name: 'Investimento' }).click()
    // Valor vazio: o foco vai para ele na hora, para já digitar.
    await expect(sheet.locator('#entry-amount')).toBeFocused()
    await sheet.getByRole('radio', { name: 'Despesa' }).click()
    await expect(sheet.locator('#entry-category')).toContainText('Mercado')
    await sheet.getByRole('radio', { name: 'Receita' }).click()
    await expect(sheet.locator('#entry-category')).toContainText('Selecione')
  })
})

test('folha aberta antes da meia-noite: "Hoje" e "Ontem" valem o dia da hora do clique', async ({ page }) => {
  const before = new Date('2026-12-07T23:58:00-03:00')
  await page.clock.setFixedTime(before)
  await createVault(page)
  await page.goto('/#/transactions')
  const saved: Record<string, string> = {}
  for (const chip of ['Ontem', 'Hoje']) {
    await page.clock.setFixedTime(before)
    const sheet = await openExpense(page)
    await fillExpense(page, sheet, { cents: '100', who: `${chip} depois da meia-noite`, category: 'Mercado' })
    // Passa da meia-noite com a folha aberta; o primeiro gesto depois dela é o atalho
    await page.clock.setFixedTime(new Date('2026-12-08T00:03:00-03:00'))
    await sheet.getByRole('button', { name: chip, exact: true }).click()
    await expect(sheet.getByRole('button', { name: chip, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toBeHidden()
  }
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })
      const { data } = (await response.json()) as { data: DataState }
      for (const t of data.transactions) saved[t.counterparty] = t.date
      return Object.keys(saved).length
    })
    .toBe(2)
  expect(saved).toEqual({ 'Ontem depois da meia-noite': '2026-12-07', 'Hoje depois da meia-noite': '2026-12-08' })
})

test('sem banco cadastrado: explica e leva para Bancos', async ({ page }) => {
  await createVault(page, { data: { ...createSeedData(), banks: [] } })
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Cadastre um banco primeiro')).toBeVisible()
  await expect(sheet.locator('#entry-amount')).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Salvar', exact: true })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Cadastrar banco' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/#\/banks/)
})

test('sem categoria do tipo: explica, e o outro tipo continua lançando', async ({ page }) => {
  const data = createSeedData()
  await createVault(page, { data: { ...data, categories: data.categories.filter((c) => c.kind === 'income') } })
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Não há categorias de despesa')).toBeVisible()
  await sheet.getByRole('radio', { name: 'Receita' }).click()
  await expect(sheet.locator('#entry-amount')).toBeVisible()
  await sheet.getByRole('radio', { name: 'Despesa' }).click()
  await sheet.getByRole('button', { name: 'Cadastrar categoria' }).click()
  await expect(page).toHaveURL(/#\/categories/)
})

// ---------------------------------------------------------------- pagar um lembrete pelo atalho

test('pagar um lembrete com Ctrl + Shift + Enter salva e fecha: o seguinte não paga de novo', async ({ page }) => {
  let data = createSeedData()
  ;[data] = saveReminder(data, { kind: 'expense', title: 'Academia', counterparty: 'Smart Fit', amount: 11990, repeat: 'monthly', dueDate: addDays(TODAY, -2) })
  ;[data] = saveReminder(data, { kind: 'expense', title: 'Conserto', counterparty: 'Oficina', amount: 30000, repeat: 'once', dueDate: addDays(TODAY, 1) })
  await createVault(page, { data })
  await page.goto('/#/reminders')
  const sheet = page.getByRole('dialog')
  for (const title of ['Academia', 'Conserto']) {
    await page.getByTestId('reminder-row').filter({ hasText: title }).getByRole('button', { name: /^Pagar/ }).click()
    await expect(sheet.getByRole('heading', { name: `Pagar ${title}` })).toBeVisible()
    // Pagando, não existe "Salvar e criar outro"; o atalho dele salva e fecha, como o Salvar.
    await expect(sheet.getByRole('button', { name: 'Salvar e criar outro' })).toHaveCount(0)
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Mercado', exact: true }).click()
    await sheet.locator('#entry-counterparty').press('Control+Shift+Enter')
    await expect(sheet).toHaveCount(0)
  }
  await expect(page.getByText('Pagamento lançado: Conserto concluído')).toBeVisible()
  // A conta única concluída não vira o aviso de "não encontrado".
  await expect(page.getByText('Não encontrado. Talvez já tenha sido excluído.')).toHaveCount(0)

  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
  assert(saved.data.transactions.map((t) => `${t.counterparty} ${t.amount}`).sort(), ['Oficina 30000', 'Smart Fit 11990'])
  // Academia pagou um mês só: o próximo vencimento é um mês depois do que venceu.
  const gym = saved.data.reminders.find((r) => r.title === 'Academia')!
  const due = addDays(TODAY, -2)
  const [y, m] = due.split('-').map(Number)
  assert(gym.dueDate, `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, '0')}-${due.slice(8)}`)
})

function assert(actual: unknown, expected: unknown) {
  expect(actual).toEqual(expected)
}

// ---------------------------------------------------------------- duas abas

test('duas abas: excluída numa, a edição na outra fecha com aviso; lançar nas duas grava os dois', async ({ page, context }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('1000')
  await sheet.locator('#entry-counterparty').fill('Disputado')
  await sheet.locator('#entry-category').click()
  await page.getByRole('option', { name: 'Mercado', exact: true }).click()
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText('Salvo no cofre')).toBeVisible()

  const other = await context.newPage()
  await mockApi(other)
  await other.goto('/#/transactions')
  await other.getByRole('button', { name: /Disputado/ }).click()
  const otherSheet = other.getByRole('dialog')
  await expect(otherSheet.getByRole('heading', { name: 'Editar despesa' })).toBeVisible()
  await otherSheet.locator('#entry-note').fill('editando aqui')

  await page.getByRole('button', { name: /Disputado/ }).click()
  await sheet.getByRole('button', { name: 'Excluir' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
  await expect(otherSheet).toHaveCount(0)
  await expect(other.getByText('Não encontrado. Talvez já tenha sido excluído.')).toBeVisible()

  for (const [tab, who] of [
    [page, 'Aba Um'],
    [other, 'Aba Dois'],
  ] as const) {
    await tab.keyboard.press('n')
    const form = tab.getByRole('dialog')
    await expect(form.locator('#entry-amount')).toBeFocused()
    await tab.keyboard.type('500')
    await form.locator('#entry-counterparty').fill(who)
    await form.locator('#entry-category').click()
    await tab.getByRole('option', { name: 'Mercado', exact: true }).click()
  }
  await Promise.all([page.keyboard.press('Control+Enter'), other.keyboard.press('Control+Enter')])
  await expect
    .poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data.transactions.map((t) => t.counterparty).sort())
    .toEqual(['Aba Dois', 'Aba Um'])
})

// ---------------------------------------------------------------- investimento

/** Cofre com 1.500 cotas de um FII e um CDB, aplicados num ano passado. */
function withPositions(): DataState {
  const data = createSeedData()
  const bankId = data.banks[0].id
  const stamp = '2025-01-10T12:00:00.000Z'
  const ops: Investment[] = [
    { id: 'inv-fii', operation: 'contribution', type: 'fii', amount: 150_000, date: '2025-01-10', bankId, asset: 'HGLG11', quantity: 1500, unitPrice: 100, createdAt: stamp, updatedAt: stamp },
    { id: 'inv-cdb', operation: 'contribution', type: 'cdb', amount: 500_000, date: '2025-01-10', bankId, asset: 'CDB Banco X', issuer: 'Banco X', createdAt: stamp, updatedAt: stamp },
  ]
  return { ...data, investments: ops }
}

async function openInvestment(page: Page, type: RegExp, operation = 'Aplicação') {
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('radio', { name: 'Investimento' }).click()
  await sheet.getByRole('radio', { name: operation }).click()
  await sheet.locator('#inv-type').click()
  await page.getByRole('option', { name: type }).click()
  return sheet
}

test('quantidade: mexer em "1.500" cotas não vira 1,5 (no editar e no novo)', async ({ page }) => {
  await createVault(page, { data: withPositions() })
  await page.goto('/#/transactions')
  const sheet = await openInvestment(page, /^Fundos imobiliários/)
  const qty = sheet.locator('#inv-qty')
  await qty.fill('1500')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('1.500')
  // Ao voltar ao campo, o número aparece sem o separador de milhar, pronto para editar.
  await qty.click()
  await expect(qty).toHaveValue('1500')
  await qty.press('End')
  await page.keyboard.type('0')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('15.000')
  await qty.click()
  await qty.press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('5,25')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('1.505,25')

  // Entrar pelo Tab seleciona o número todo: o que se digita troca o número.
  await sheet.locator('#inv-cnpj').focus()
  await page.keyboard.press('Tab')
  await expect(qty).toBeFocused()
  await page.keyboard.type('20')
  await expect(qty).toHaveValue('20')

  // Do 1 quatrilhão em diante (o que o cofre não aceita), o dígito a mais não entra.
  await page.keyboard.press('Control+a')
  await page.keyboard.type('9999999999999999')
  await expect(qty).toHaveValue('999999999999999')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('999.999.999.999.999')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Descartar' }).click()

  // Editar a operação gravada: um dígito a mais, e a quantidade gravada é a digitada.
  await page.goto('/#/transactions?month=2025-01')
  await page.getByRole('button', { name: /HGLG11/ }).click()
  await qty.click()
  await expect(qty).toHaveValue('1500')
  await qty.press('End')
  await page.keyboard.type('0')
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
  await expect(sheet).toHaveCount(0)
  await expect
    .poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data.investments.find((i) => i.id === 'inv-fii')?.quantity)
    .toBe(15000)
})

test('quantidade como o Lume mostra ("1.500") e clique no campo: o número fica certo', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openInvestment(page, /^Fundos imobiliários/)
  const qty = sheet.locator('#inv-qty')
  // Com o separador de milhar do português: mil e quinhentos. Começando por zero, é decimal.
  await qty.fill('1.500')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('1.500')
  // Clicar no vazio à esquerda do número põe o cursor no fim: o dígito vai depois dele.
  await qty.click({ position: { x: 4, y: 4 } })
  await page.keyboard.type('0')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('15.000')
  await qty.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('0.001')
  await sheet.locator('#inv-asset').click()
  await expect(qty).toHaveValue('0,001')
})

test('código do ativo em maiúsculas não passa do limite ("ß" vira "SS")', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openInvestment(page, /^Ações/)
  const asset = sheet.locator('#inv-asset')
  await asset.fill('ß'.repeat(60))
  // O que aparece é o que vai ser gravado: 80 letras.
  await expect(asset).toHaveValue('S'.repeat(80))
})

test('Ctrl + Shift + Enter com o foco numa lista deixa a folha pronta para o próximo', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openExpense(page)
  await fillExpense(page, sheet, { cents: '100', who: 'Foco na Lista', category: 'Mercado' })
  await expect(sheet.locator('#entry-category')).toBeFocused()
  await page.keyboard.press('Control+Shift+Enter')
  await expect(toast(page, 'Despesa salva')).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
  await expect(sheet.locator('#entry-counterparty')).toHaveValue('')
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  // Com a lista aberta, o atalho é da lista: escolhe a opção marcada e fecha a lista, sem salvar.
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('300')
  await sheet.locator('#entry-counterparty').fill('Lista Aberta')
  await sheet.locator('#entry-category').click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+Enter')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(sheet.locator('#entry-category')).not.toContainText('Selecione')
  await expect(sheet.getByText('Escolha uma categoria.')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Descartar' }).click()
  await expect(sheet).toHaveCount(0)
  await page.keyboard.press('n')

  // Ctrl + Enter com o foco no Banco salva e fecha.
  await fillExpense(page, sheet, { cents: '200', who: 'Foco no Banco', category: 'Mercado' })
  await sheet.locator('#entry-bank').focus()
  await page.keyboard.press('Control+Enter')
  await expect(sheet).toHaveCount(0)
  for (const who of ['Foco na Lista', 'Foco no Banco']) await expect(row(page, who)).toHaveCount(1)
})

test('trocar o tipo: taxas e CNPJ do tipo anterior não entram no valor nem travam o Salvar', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  let sheet = await openInvestment(page, /^Ações/)
  const amount = sheet.locator('#entry-amount')
  await sheet.locator('#inv-qty').fill('10')
  await sheet.locator('#inv-price').click()
  await page.keyboard.type('10000')
  await sheet.locator('#inv-fees').click()
  await page.keyboard.type('500')
  await expect(amount).toHaveValue(brl('R$ 1.005,00'))
  // Tesouro não tem taxas: o valor fica só a quantidade pelo preço.
  await sheet.locator('#inv-type').click()
  await page.getByRole('option', { name: /^Tesouro Direto/ }).click()
  await expect(sheet.locator('#inv-fees')).toHaveCount(0)
  await expect(amount).toHaveValue(brl('R$ 1.000,00'))
  await amount.click()
  await page.keyboard.type('1')
  await expect(sheet.getByText('Quantidade × preço = R$ 1.000,00')).toBeVisible()
  await sheet.getByRole('button', { name: 'Usar este valor' }).click()
  await sheet.locator('#inv-treasury').click()
  await page.getByRole('option', { name: /^Tesouro Selic/ }).click()
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  // FII com CNPJ inválido e taxas maiores que o valor; depois CDB, que não tem nenhum dos dois.
  sheet = await openInvestment(page, /^Fundos imobiliários/)
  await sheet.locator('#inv-cnpj').fill('11.111.111/1111-11')
  await sheet.locator('#inv-fees').click()
  await page.keyboard.type('5000')
  await sheet.locator('#inv-type').click()
  await page.getByRole('option', { name: /^CDB/ }).click()
  await sheet.locator('#inv-cnpj').fill('')
  await sheet.locator('#inv-issuer').fill('Banco Y')
  await amount.click()
  await page.keyboard.type('1000')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)

  await expect
    .poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data.investments.map((i) => [i.type, i.amount, i.fees ?? null]).sort())
    .toEqual([
      ['cdb', 1000, null],
      ['treasury', 100000, null],
    ])
})

test('total calculado: no resgate as taxas saem; some com os campos escondidos e o valor que veio dele sai junto', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openInvestment(page, /^Ações/)
  const amount = sheet.locator('#entry-amount')
  await sheet.locator('#inv-qty').fill('10')
  await sheet.locator('#inv-price').click()
  await page.keyboard.type('10000')
  await expect(amount).toHaveValue(brl('R$ 1.000,00'))

  // Rendimento: quantidade e preço somem, e o valor que veio da conta também.
  await sheet.getByRole('radio', { name: 'Rendimento' }).click()
  await expect(sheet.locator('#inv-qty')).toHaveCount(0)
  await expect(amount).toHaveValue(brl('R$ 0,00'))
  await amount.click()
  await page.keyboard.type('4550')
  await expect(sheet.getByText(/Quantidade × preço/)).toHaveCount(0)

  // Resgate com taxa: a conta e o texto descontam a taxa.
  await sheet.getByRole('radio', { name: 'Resgate' }).click()
  await sheet.locator('#inv-fees').click()
  await page.keyboard.type('500')
  await expect(sheet.getByText('Quantidade × preço − taxas = R$ 995,00')).toBeVisible()
  await sheet.getByRole('button', { name: 'Usar este valor' }).click()
  await expect(amount).toHaveValue(brl('R$ 995,00'))
  await sheet.getByRole('radio', { name: 'Aplicação' }).click()
  await expect(sheet.getByText('Quantidade × preço + taxas = R$ 1.005,00')).toBeVisible()

  // Tipo sem quantidade nem preço: a conta não aparece.
  await sheet.locator('#inv-type').click()
  await page.getByRole('option', { name: /^CDB/ }).click()
  await expect(sheet.getByText(/Quantidade × preço/)).toHaveCount(0)
})

test('valor acima do máximo pela conta da quantidade: o erro diz o máximo', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openInvestment(page, /^Ações/)
  await sheet.locator('#inv-asset').fill('PETR4')
  await sheet.locator('#inv-qty').fill('1000000')
  await sheet.locator('#inv-price').click()
  await page.keyboard.type('20000000000')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet.getByText('O valor máximo é R$ 99.999.999.999,99.')).toBeVisible()
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  await expect(sheet.getByText('Digite um valor maior que zero.')).toHaveCount(0)
  // Mudar a quantidade muda o valor: o erro sai junto.
  await sheet.locator('#inv-qty').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('100')
  await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 20.000.000.000,00'))
  await expect(sheet.getByText('O valor máximo é R$ 99.999.999.999,99.')).toHaveCount(0)
})

test('"Ocultar valores": o que vem do cofre e a conta somem da folha', async ({ page }) => {
  let data = withPositions()
  ;[data] = saveReminder(data, { kind: 'expense', title: 'Conserto', counterparty: 'Oficina', amount: 30000, repeat: 'once', dueDate: TODAY })
  await createVault(page, { data, settings: { hideValues: true } })
  await page.goto('/#/transactions')
  let sheet = await openInvestment(page, /^Fundos imobiliários/, 'Resgate')
  await sheet.locator('#inv-asset').fill('HGLG11')
  await expect(sheet.getByText('Em carteira nessa data: •••••')).toBeVisible()
  await sheet.locator('#inv-qty').fill('2000')
  await expect(sheet.getByText(/^Mais do que havia em carteira nessa data \(•••••\)/)).toBeVisible()
  await sheet.locator('#inv-price').click()
  await page.keyboard.type('100')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('1')
  await expect(sheet.getByText('Quantidade × preço − taxas = •••••')).toBeVisible()
  await sheet.locator('#inv-type').click()
  await page.getByRole('option', { name: /^CDB/ }).click()
  await sheet.locator('#inv-asset').fill('')
  await sheet.locator('#inv-issuer').fill('Banco X')
  await expect(sheet.getByText('Custo em carteira nessa data: •••••')).toBeVisible()
  await expect(sheet).not.toContainText('R$ 5.000,00')
  await expect(sheet).not.toContainText('1.500')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Descartar' }).click()

  // Pagar parte de um lembrete: o que falta também some.
  await page.goto('/#/reminders')
  await page.getByTestId('reminder-row').filter({ hasText: 'Conserto' }).getByRole('button', { name: /^Pagar/ }).click()
  sheet = page.getByRole('dialog')
  await sheet.locator('#entry-amount').click()
  await page.keyboard.press('Backspace')
  await expect(sheet.locator('#entry-amount-hint')).toContainText('•••••')
  await expect(sheet.locator('#entry-amount-hint')).not.toContainText('R$')
})

test('leitor de tela: erros e avisos são lidos junto com cada campo', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  for (const id of ['entry-amount', 'entry-counterparty', 'entry-category']) {
    const field = sheet.locator(`#${id}`)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAttribute('aria-describedby', `${id}-err`)
    await expect(sheet.locator(`#${id}-err`)).toHaveText(/./)
  }
  await expect(sheet.locator('#entry-bank')).not.toHaveAttribute('aria-describedby')

  const date = sheet.locator('#entry-date')
  await date.fill(addDays(TODAY, 3))
  // A dica e o formato esperado (dd/mm/aaaa) são lidos com o texto; a dica também com o botão do calendário.
  await expect(date).toHaveAttribute('aria-describedby', 'entry-date-hint entry-date-format')
  await expect(sheet.locator('#entry-date-hint')).toHaveText('Data no futuro. Confira se é isso mesmo.')
  await expect(sheet.locator('#entry-date-format')).toHaveText('Formato: dd/mm/aaaa')
  await expect(sheet.getByRole('button', { name: /^Data: mudar data/ })).toHaveAttribute('aria-describedby', 'entry-date-hint')
  await sheet.getByRole('button', { name: 'Hoje' }).click()
  await expect(date).toHaveAttribute('aria-describedby', 'entry-date-format')
  await expect(sheet.getByRole('button', { name: /^Data: mudar data/ })).not.toHaveAttribute('aria-describedby')
})

test('teto do cofre (100 mil operações de investimento): a folha avisa, não grava e fica aberta com o que foi digitado; o "Desfazer" também avisa', async ({ page }) => {
  // Antes, a folha dizia "Investimento salvo" e, segundos depois, o servidor recusava e a operação sumia.
  const s = createSeedData()
  const bankId = s.banks.find((b) => b.name === 'Nubank')!.id
  const one: Investment = { id: '', operation: 'contribution', type: 'cdb', amount: 100, date: '2026-01-05', bankId, asset: 'CDB Banco X', createdAt: '2026-01-05T12:00:00.000Z', updatedAt: '2026-01-05T12:00:00.000Z' }
  const investments = Array.from({ length: 100_000 }, () => ({ ...one, id: crypto.randomUUID() }))
  // Uma delas hoje, para aparecer na lista do mês e ser excluída no fim.
  investments[0] = { ...investments[0], date: TODAY, asset: 'CDB Teto' }
  await createVault(page, { data: { ...s, investments } })
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('radio', { name: 'Investimento' }).click()
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('25000')
  await page.keyboard.press('Control+Enter')
  await expect(page.getByText('O cofre chegou ao limite de 100.000 operações de investimento.')).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Novo investimento' })).toBeVisible()
  await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 250,00'))
  await expect(page.getByText('Investimento salvo')).toHaveCount(0)
  // Nada foi para o cofre, e nenhum "não deu para salvar" chega depois.
  await page.waitForTimeout(1500)
  await expect(page.getByText(/Não deu para salvar a última alteração/)).toHaveCount(0)
  const data = ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
  expect(data.investments.length).toBe(100_000)
  // Excluir uma e lançar outra no lugar: o "Desfazer" da exclusão diz que o cofre está no teto
  // (antes dizia "o lançamento mudou depois").
  await sheet.getByRole('button', { name: 'Fechar' }).click()
  const discard = page.getByRole('alertdialog')
  await expect(discard.getByRole('button', { name: 'Descartar' })).toBeVisible()
  await expect(discard.locator('[data-enter]')).toHaveCount(0)
  await discard.getByRole('button', { name: 'Descartar' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await row(page, 'CDB Teto').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm.locator('[data-enter]')).toHaveCount(0)
  await confirm.getByRole('button', { name: 'Excluir' }).click()
  await expect(toast(page, 'Lançamento excluído: CDB Teto')).toBeVisible()
  await page.keyboard.press('n')
  const again = page.getByRole('dialog')
  await expect(again.locator('#entry-amount')).toBeFocused()
  await again.getByRole('radio', { name: 'Investimento' }).click()
  await expect(again.getByRole('heading', { name: 'Novo investimento' })).toBeVisible()
  await again.locator('#entry-amount').click()
  await page.keyboard.type('30000')
  await page.keyboard.press('Control+Enter')
  await expect(toast(page, 'Investimento salvo')).toBeVisible()
  await toast(page, 'Lançamento excluído: CDB Teto').getByRole('button', { name: 'Desfazer' }).click()
  await expect(page.getByText('O cofre chegou ao limite de 100.000 operações de investimento.')).toBeVisible()
  await expect(page.getByText('Não deu para desfazer: o lançamento mudou depois.')).toHaveCount(0)
})

test('teclado: as setas no Tipo, na Operação e na Forma de pagamento escolhem e levam o foco junto; a forma de pagamento é uma parada do Tab', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  const radio = (name: string) => sheet.getByRole('radio', { name, exact: true })
  // Tipo: antes, a primeira seta levava o foco ao valor e a segunda mexia nele.
  await page.keyboard.press('Shift+Tab')
  await expect(radio('Despesa')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(radio('Receita')).toBeFocused()
  await expect(radio('Receita')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(radio('Investimento')).toBeFocused()
  await expect(sheet.getByRole('heading', { name: 'Novo investimento' })).toBeVisible()
  // Operação: antes, o foco ficava na anterior, desmarcada.
  await radio('Aplicação').focus()
  await page.keyboard.press('ArrowRight')
  await expect(radio('Resgate')).toBeFocused()
  await expect(radio('Resgate')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(radio('Rendimento')).toBeFocused()
  await expect(radio('Rendimento')).toHaveAttribute('aria-checked', 'true')
  // De volta à despesa, com o clique: o foco vai para o valor, como antes.
  await radio('Despesa').click()
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  // Forma de pagamento: uma parada do Tab (a primeira, sem nenhuma escolhida); antes eram seis.
  await sheet.getByRole('button', { name: /^Data: mudar data/ }).focus()
  await page.keyboard.press('Tab')
  await expect(radio('Pix')).toBeFocused()
  await expect(radio('Pix')).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Tab')
  await expect(sheet.locator('#entry-note')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(radio('Pix')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(radio('Crédito')).toBeFocused()
  await expect(radio('Crédito')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(radio('Transferência')).toBeFocused()
  await expect(radio('Transferência')).toHaveAttribute('aria-checked', 'true')
  // Com uma escolhida, o Tab volta a ela; Espaço desmarca, como o clique.
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(radio('Transferência')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(sheet.locator('[role="radio"][aria-checked="true"]', { hasText: /Pix|Débito|Crédito|Boleto|Dinheiro|Transferência/ })).toHaveCount(0)
  // Dinheiro pelas setas leva para a Carteira e, seguindo adiante, volta ao banco de antes.
  await page.keyboard.press('ArrowLeft')
  await expect(radio('Dinheiro')).toHaveAttribute('aria-checked', 'true')
  await expect(sheet.locator('#entry-bank')).toContainText('Carteira')
  await page.keyboard.press('ArrowRight')
  await expect(radio('Transferência')).toHaveAttribute('aria-checked', 'true')
  await expect(sheet.locator('#entry-bank')).not.toContainText('Carteira')
})

test('janela baixa (1366×768 com 125% dá 1093×614): o botão Novo da barra lateral fica com a altura inteira em todas as telas, e a barra rola até a conta', async ({ page }) => {
  await mockApi(page)
  await createVault(page)
  for (const [width, height] of [[1093, 614], [1024, 600]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const sidebar = page.locator('aside')
    const paths = await sidebar.getByRole('navigation').getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')!))
    expect(paths.length).toBeGreaterThan(5)
    for (const path of paths) {
      await page.goto(path)
      const button = sidebar.getByRole('button', { name: 'Novo', exact: true })
      await expect(button).toBeVisible()
      // Antes, a coluna espremia o botão para 22 px (o desenho é 40).
      expect((await button.boundingBox())!.height, `${width}×${height} ${path}`).toBeGreaterThanOrEqual(39.5)
    }
    // A conta, no pé da barra, aparece rolando a própria barra.
    const account = sidebar.getByRole('button', { name: 'Conta e cofre' })
    await account.scrollIntoViewIfNeeded()
    await expect(account).toBeInViewport({ ratio: 1 })
    await sidebar.getByRole('button', { name: 'Novo', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: /Despesa/ })).toBeVisible()
    await page.keyboard.press('Escape')
  }
})

test('"Continuar editando" no "Descartar?" devolve o foco ao campo em que a pessoa estava, e o que se digita entra nele', async ({ page }) => {
  await mockApi(page)
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openExpense(page)
  await page.keyboard.type('1000')
  const note = sheet.locator('#entry-note')
  await note.click()
  await page.keyboard.type('ab')
  await page.keyboard.press('Escape')
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Descartar')
  await expect(ask.locator('[data-enter]')).toHaveCount(0)
  await ask.getByRole('button', { name: 'Continuar editando' }).click()
  await expect(ask).toHaveCount(0)
  // Antes, o foco ia para o valor (o primeiro campo) e o "cd" se perdia.
  await expect(note).toBeFocused()
  await page.keyboard.type('cd')
  await expect(note).toHaveValue('abcd')
})
