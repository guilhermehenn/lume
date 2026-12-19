// Campo de data do Lume: texto no formato do idioma do Lume (não o do navegador), calendário num
// painel com mouse e teclado, o painel dentro das folhas (Ctrl + Enter e Esc ficam com ele), data
// pela metade que não vira "sem data", data colada com espaços, período De/Até com limites,
// contraste, celular e janela baixa (1366×768 com 125%).

import type { Locator, Page } from '@playwright/test'
import { saveCard } from '../../src/data/cards'
import { createSeedData } from '../../src/data/model'
import type { DataState, Reminder, Transaction } from '../../src/data/types'
import { addDays, addMonths, formatDate, formatMonth, monthOf } from '../../src/lib/dates'
import { contrastRatio, createVault, expect, mockApi, test } from './fixtures'

/** Como o campo mostra a data em português e em inglês. */
const br = (iso: string) => iso.split('-').reverse().join('/')
const us = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8)}/${iso.slice(0, 4)}`
/** Nome de um dia no calendário ("terça-feira, 8 de dezembro de 2026") e de um mês ("Dezembro de 2026"). */
const full = (iso: string, locale = 'pt-BR') => formatDate(iso, locale, 'full')
const monthName = (iso: string, locale = 'pt-BR') => formatMonth(monthOf(iso), locale)

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

const picker = (page: Page, label = 'Data') => page.getByRole('dialog', { name: `${label}: escolher data` })
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')

async function vaultData(page: Page): Promise<DataState> {
  return ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
}

async function openExpense(page: Page): Promise<Locator> {
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog', { name: 'Nova despesa' })
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  return sheet
}

async function fillExpense(page: Page, sheet: Locator, who: string) {
  await sheet.locator('#entry-amount').click()
  await page.keyboard.type('1250')
  await sheet.locator('#entry-counterparty').fill(who)
  await sheet.locator('#entry-category').click()
  await page.getByRole('option', { name: 'Mercado', exact: true }).click()
}

/** Apaga o texto do campo e digita tecla por tecla (a máscara põe as barras). */
async function typeDate(page: Page, field: Locator, keys: string) {
  await field.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(keys)
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('na folha de lançamento', () => {
  test.beforeEach(async ({ page }) => {
    await createVault(page)
    await page.goto('/#/transactions')
  })

  test('abrir pelo ícone e escolher com o mouse: o texto, Hoje e Ontem acompanham e o foco volta ao botão', async ({ page }) => {
    const today = await browserToday(page)
    const sheet = await openExpense(page)
    const field = sheet.locator('#entry-date')
    await expect(field).toHaveValue(br(today))
    await expect(field).toHaveAttribute('placeholder', 'dd/mm/aaaa')
    await expect(field).toHaveAttribute('type', 'text')
    await expect(field).toHaveAttribute('inputmode', 'numeric')

    const button = sheet.getByRole('button', { name: `Data: mudar data, ${full(today)}`, exact: true })
    await expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await button.click()
    const panel = picker(page)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('aria-modal', 'true')
    await expect(panel).toHaveAttribute('data-picker', '')
    await expect(button).toHaveAttribute('aria-expanded', 'true')

    // Abre no dia escolhido (hoje), com o foco nele; sempre 6 semanas, a partir do domingo.
    const todayCell = panel.getByRole('gridcell', { name: full(today), exact: true })
    await expect(todayCell).toBeFocused()
    await expect(todayCell).toHaveAttribute('aria-current', 'date')
    await expect(todayCell).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByRole('grid')).toHaveAccessibleName(monthName(today))
    await expect(panel.locator('tbody tr')).toHaveCount(6)
    await expect(panel.locator('tbody td')).toHaveCount(42)
    await expect(panel.getByRole('columnheader')).toHaveText(['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'])
    await expect(panel.getByRole('columnheader').first()).toHaveAttribute('abbr', 'domingo')

    // Dia 15 do mês anterior, com o mouse.
    await panel.getByRole('button', { name: 'Mês anterior' }).click()
    const target = `${addMonths(monthOf(today), -1)}-15`
    await expect(panel.getByRole('grid')).toHaveAccessibleName(monthName(target))
    await expect(panel.getByRole('button', { name: `${monthName(target)}. Escolher mês e ano` })).toBeVisible()
    await panel.getByRole('gridcell', { name: full(target), exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(field).toHaveValue(br(target))
    const changed = sheet.getByRole('button', { name: `Data: mudar data, ${full(target)}`, exact: true })
    await expect(changed).toBeFocused()
    await expect(sheet.getByRole('button', { name: 'Hoje', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()

    // "Hoje" no rodapé do painel.
    await changed.click()
    await expect(panel.getByRole('gridcell', { name: full(target), exact: true })).toBeFocused()
    await panel.getByRole('button', { name: 'Hoje', exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(field).toHaveValue(br(today))
    await expect(sheet.getByRole('button', { name: 'Hoje', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // O chip "Ontem" troca o texto também.
    await sheet.getByRole('button', { name: 'Ontem', exact: true }).click()
    await expect(field).toHaveValue(br(addDays(today, -1)))

    // Amanhã pelo painel: aparece "Data no futuro", lido com o texto e com o botão.
    await sheet.getByRole('button', { name: /^Data: mudar data/ }).click()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => focused(page)).toBe(full(addDays(today, 1)))
    await page.keyboard.press('Enter')
    await expect(sheet.locator('#entry-date-hint')).toHaveText('Data no futuro. Confira se é isso mesmo.')
    await expect(field).toHaveAttribute('aria-describedby', 'entry-date-hint entry-date-format')
    await expect(sheet.getByRole('button', { name: /^Data: mudar data/ })).toHaveAttribute('aria-describedby', 'entry-date-hint')

    // Gravado com a data escolhida no painel.
    await fillExpense(page, sheet, 'Feira')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect.poll(async () => (await vaultData(page)).transactions.map((t: Transaction) => t.date)).toEqual([addDays(today, 1)])
  })

  test('teclado: Alt + ↓ abre; setas, PageUp/PageDown, Home/End e as vistas de mês e ano; Enter escolhe; Esc fecha só o painel', async ({ page }) => {
    const sheet = await openExpense(page)
    const field = sheet.locator('#entry-date')
    await field.fill('2026-01-31')
    await field.press('Alt+ArrowDown')
    const panel = picker(page)
    const grid = panel.getByRole('grid')
    await expect.poll(() => focused(page)).toBe('sábado, 31 de janeiro de 2026')

    // PageDown: mesmo dia no mês seguinte, ajustado (31/01 → 28/02); Shift + PageUp: um ano antes.
    await page.keyboard.press('PageDown')
    await expect.poll(() => focused(page)).toBe('sábado, 28 de fevereiro de 2026')
    await expect(grid).toHaveAccessibleName('Fevereiro de 2026')
    await page.keyboard.press('Shift+PageUp')
    await expect.poll(() => focused(page)).toBe('sexta-feira, 28 de fevereiro de 2025')
    // As setas passam de mês; os dias de outro mês nunca ficam com o foco.
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de março de 2025')
    await expect(grid).toHaveAccessibleName('Março de 2025')
    await page.keyboard.press('Home')
    await expect.poll(() => focused(page)).toBe('domingo, 23 de fevereiro de 2025')
    await page.keyboard.press('End')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de março de 2025')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => focused(page)).toBe('sábado, 22 de fevereiro de 2025')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('PageUp')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de fevereiro de 2025')
    await expect(panel.locator('[tabindex="0"]')).toHaveCount(1)

    // Tab dá a volta dentro do painel: dia → Hoje → título → … e Shift + Tab volta.
    await page.keyboard.press('Tab')
    await expect(panel.getByRole('button', { name: 'Hoje', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(panel.getByRole('button', { name: 'Fevereiro de 2025. Escolher mês e ano' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(panel.getByRole('button', { name: 'Hoje', exact: true })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de fevereiro de 2025')

    // Enter escolhe: fecha, o foco volta ao botão e a folha continua aberta.
    await page.keyboard.press('Enter')
    await expect(panel).toHaveCount(0)
    await expect(field).toHaveValue('01/02/2025')
    await expect(sheet.getByRole('button', { name: 'Data: mudar data, sábado, 1 de fevereiro de 2025', exact: true })).toBeFocused()

    // Vistas de mês e de ano pelo teclado: o dia é mantido.
    await page.keyboard.press('Enter')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de fevereiro de 2025')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(panel.getByRole('button', { name: 'Fevereiro de 2025. Escolher mês e ano' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(grid).toHaveAccessibleName('2025')
    await expect.poll(() => focused(page)).toBe('Fevereiro de 2025')
    await expect(panel.getByRole('gridcell', { name: 'Fevereiro de 2025' })).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByRole('gridcell')).toHaveText(['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'])
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect.poll(() => focused(page)).toBe('sábado, 1 de março de 2025')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(panel.getByRole('button', { name: '2025. Escolher ano' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(grid).toHaveAccessibleName('2020 a 2031')
    await expect(panel.getByText('2020 – 2031')).toBeVisible()
    await expect.poll(() => focused(page)).toBe('2025')
    await page.keyboard.press('PageUp')
    await expect(grid).toHaveAccessibleName('2008 a 2019')
    await expect.poll(() => focused(page)).toBe('2013')
    await page.keyboard.press('Enter')
    await expect.poll(() => focused(page)).toBe('Março de 2013')
    await page.keyboard.press('Enter')
    await expect.poll(() => focused(page)).toBe('sexta-feira, 1 de março de 2013')
    await page.keyboard.press(' ')
    await expect(field).toHaveValue('01/03/2013')

    // Esc fecha só o painel, sem mudar nada; a folha continua.
    await page.keyboard.press('Enter')
    await expect(panel).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await expect(field).toHaveValue('01/03/2013')
    await expect(sheet.getByRole('button', { name: /^Data: mudar data, sexta-feira, 1 de março de 2013/ })).toBeFocused()
    // O Esc seguinte é da folha, como antes (a data mudou: pergunta antes de descartar).
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toContainText('Descartar')
  })

  test('aberto de novo logo depois de escolher (sem esperar o painel sair), o foco vai para o dia escolhido', async ({ page }) => {
    const today = await browserToday(page)
    const sheet = await openExpense(page)
    const button = sheet.getByRole('button', { name: /^Data: mudar data/ })
    for (const back of [1, 2, 3]) {
      await button.focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => focused(page)).toBe(full(addDays(today, 1 - back)))
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Enter')
      // Enter no botão, logo em seguida, abre de novo: um calendário novo, no dia escolhido, com o foco.
      await page.keyboard.press('Enter')
      await expect(picker(page)).toBeVisible()
      await expect.poll(() => focused(page)).toBe(full(addDays(today, -back)))
      await expect(picker(page).getByRole('gridcell', { selected: true })).toHaveAccessibleName(full(addDays(today, -back)))
      await page.keyboard.press('Escape')
      await expect(picker(page)).toHaveCount(0)
    }
    await expect(sheet.locator('#entry-date')).toHaveValue(br(addDays(today, -3)))
  })

  test('digitando o dia e o mês tecla por tecla, sem o ano: vale o ano de hoje (a barra que entra sozinha não pede o ano)', async ({ page }) => {
    const today = await browserToday(page)
    // Ontem, como o cunhado; em 1º de janeiro, ontem é de outro ano: vale hoje.
    const sameYear = addDays(today, -1).slice(0, 4) === today.slice(0, 4)
    const yesterday = sameYear ? addDays(today, -1) : today
    const sheet = await openExpense(page)
    await fillExpense(page, sheet, 'Feira')
    const field = sheet.locator('#entry-date')
    for (const typed of [`${Number(yesterday.slice(8))}/${yesterday.slice(5, 7)}`, `${yesterday.slice(8)}/${yesterday.slice(5, 7)}`]) {
      await field.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      await page.keyboard.type(typed)
      await expect(field).toHaveValue(`${typed}/`)
      await page.keyboard.press('Tab')
      await expect(field).toHaveValue(br(yesterday))
      await expect(sheet.getByRole('button', { name: sameYear ? 'Ontem' : 'Hoje', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    }
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect.poll(async () => (await vaultData(page)).transactions.map((t: Transaction) => [t.counterparty, t.date])).toEqual([['Feira', yesterday]])
  })

  test('Ctrl + Enter com o painel aberto escolhe o dia e não salva; o seguinte salva', async ({ page }) => {
    const today = await browserToday(page)
    const sheet = await openExpense(page)
    await fillExpense(page, sheet, 'Padaria')
    await sheet.getByRole('button', { name: /^Data: mudar data/ }).click()
    await expect.poll(() => focused(page)).toBe(full(today))
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Control+Enter')
    await expect(picker(page)).toHaveCount(0)
    // A folha continua aberta, com a data escolhida, e nada foi gravado.
    await expect(sheet.getByRole('heading', { name: 'Nova despesa' })).toBeVisible()
    await expect(sheet.locator('#entry-date')).toHaveValue(br(addDays(today, -1)))
    expect((await vaultData(page)).transactions).toEqual([])
    // O próximo Ctrl + Enter (o foco voltou ao botão) é o da folha: salva e fecha.
    await page.keyboard.press('Control+Enter')
    await expect(sheet).toHaveCount(0)
    await expect.poll(async () => (await vaultData(page)).transactions.map((t: Transaction) => [t.counterparty, t.date])).toEqual([['Padaria', addDays(today, -1)]])
  })

  test('digitando: barras sozinhas, 1/2 + Enter grava no ano de hoje, ↑/↓ mudam a parte do cursor e 31/02 mostra o erro', async ({ page }) => {
    const today = await browserToday(page)
    const year = today.slice(0, 4)
    let sheet = await openExpense(page)
    await fillExpense(page, sheet, 'Sem ano')
    const field = sheet.locator('#entry-date')
    await typeDate(page, field, '1/2')
    await expect(field).toHaveValue('1/2')
    await page.keyboard.press('Enter')
    await expect(sheet).toHaveCount(0)
    await expect.poll(async () => (await vaultData(page)).transactions.map((t: Transaction) => t.date)).toEqual([`${year}-02-01`])

    sheet = await openExpense(page)
    await fillExpense(page, sheet, 'Ano errado')
    // Só números: as barras entram sozinhas; ao sair, o texto fica completo.
    await typeDate(page, field, '0812')
    await expect(field).toHaveValue('08/12/')
    await page.keyboard.type('26')
    await page.keyboard.press('Tab')
    await expect(field).toHaveValue('08/12/2026')
    // ↑/↓ mudam o dia, o mês ou o ano onde está o cursor, e a parte fica selecionada.
    await field.focus()
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4))
    await page.keyboard.press('ArrowUp')
    await expect(field).toHaveValue('08/01/2026')
    expect(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([3, 5])
    await page.keyboard.press('ArrowDown')
    await expect(field).toHaveValue('08/12/2026')

    // Uma data que não existe: o texto fica como está e o formulário avisa, com o foco no campo.
    await typeDate(page, field, '31/02/2026')
    await expect(field).toHaveValue('31/02/2026')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Escolha uma data válida, entre 1900 e 2199.')).toBeVisible()
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveValue('31/02/2026')
    await expect(sheet.getByRole('button', { name: 'Data: escolher data', exact: true })).toBeVisible()
    expect((await vaultData(page)).transactions).toHaveLength(1)
  })
})

test('lembrete "Uma vez" com a data pela metade não é gravado sem data', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/reminders')
  await page.getByRole('button', { name: 'Novo', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Lembrete' }).click()
  const sheet = page.getByRole('dialog', { name: 'Novo lembrete' })
  await sheet.locator('#reminder-title').fill('Conserto do carro')
  const field = sheet.locator('#reminder-due')
  await expect(field).toHaveValue('')
  await expect(field).toHaveAttribute('placeholder', 'dd/mm/aaaa')
  await expect(sheet.getByRole('button', { name: 'Vencimento: escolher data', exact: true })).toBeVisible()
  await typeDate(page, field, '15/0')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet.locator('#reminder-due-err')).toHaveText('Informe o vencimento')
  // O erro é lido com o campo e com o botão do calendário.
  await expect(field).toHaveAttribute('aria-describedby', 'reminder-due-err reminder-due-format')
  await expect(sheet.getByRole('button', { name: 'Vencimento: escolher data', exact: true })).toHaveAttribute('aria-describedby', 'reminder-due-err')
  await expect(field).toBeFocused()
  expect((await vaultData(page)).reminders).toEqual([])

  // "Todo mês": a linha e o campo se chamam "Próximo vencimento".
  await sheet.getByRole('radio', { name: 'Todo mês' }).click()
  await typeDate(page, field, '10/1/2027')
  await page.keyboard.press('Tab')
  await expect(field).toHaveValue('10/01/2027')
  await expect(sheet.getByRole('button', { name: 'Próximo vencimento: mudar data, domingo, 10 de janeiro de 2027', exact: true })).toBeFocused()
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect.poll(async () => (await vaultData(page)).reminders.map((r: Reminder) => r.dueDate)).toEqual(['2027-01-10'])
})

test('nas outras folhas: o painel escolhe, Enter e Ctrl + Enter não enviam e Esc fecha só ele', async ({ page }) => {
  let s = createSeedData()
  ;[s] = saveCard(s, { name: 'Roxinho', bankId: s.banks.find((b) => b.name === 'Nubank')!.id, closingDay: 3, dueDay: 10, color: '#8A05BE' }, '2026-12-08')
  await createVault(page, { data: s })
  await page.goto('/#/transactions')
  const cases = [
    { menu: 'Compra no cartão', title: 'Nova compra no cartão', id: '#purchase-date', label: 'Data da compra' },
    { menu: 'Transferência', title: 'Nova transferência', id: '#transfer-date', label: 'Data' },
    { menu: 'Lembrete', title: 'Novo lembrete', id: '#reminder-due', label: 'Vencimento' },
  ]
  for (const c of cases) {
    await page.getByRole('button', { name: 'Novo', exact: true }).first().click()
    await page.getByRole('menuitem', { name: c.menu }).click()
    const sheet = page.getByRole('dialog', { name: c.title })
    await expect(sheet.getByRole('heading', { name: c.title })).toBeVisible()
    const field = sheet.locator(c.id)
    await sheet.getByRole('button', { name: new RegExp(`^${c.label}: (mudar|escolher) data`) }).click()
    const panel = picker(page, c.label)
    await expect(panel).toBeVisible()
    // Esc: fecha o painel; a folha fica.
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: c.title })).toBeVisible()
    // Enter num dia escolhe e não envia o formulário (nenhum erro de validação aparece).
    await sheet.getByRole('button', { name: new RegExp(`^${c.label}: (mudar|escolher) data`) }).click()
    await page.keyboard.press('ArrowRight')
    const chosen = await focused(page)
    await page.keyboard.press('Enter')
    await expect(panel).toHaveCount(0)
    await expect(field).not.toHaveValue('')
    await expect(sheet.getByRole('button', { name: `${c.label}: mudar data, ${chosen}`, exact: true })).toBeFocused()
    await expect(sheet.locator('[data-invalid]')).toHaveCount(0)
    // Ctrl + Enter num dia também só escolhe.
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Control+Enter')
    await expect(panel).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: c.title })).toBeVisible()
    await expect(sheet.locator('[data-invalid]')).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Fechar' }).click()
    const discard = page.getByRole('alertdialog')
    // O aviso termina de abrir antes do clique: "Descartar" no meio da animação de entrada deixava o aviso aberto.
    await expect(discard.getByRole('button', { name: 'Descartar' })).toBeVisible()
    await expect(discard.locator('[data-enter]')).toHaveCount(0)
    await discard.getByRole('button', { name: 'Descartar' }).click()
    await expect(discard).toHaveCount(0)
    await expect(sheet).toHaveCount(0)
  }
  const data = await vaultData(page)
  expect([data.purchases.length, data.transfers.length, data.reminders.length]).toEqual([0, 0, 0])
})

test('data inválida na compra no cartão e na transferência: o foco vai para o texto da data, não para "Hoje"', async ({ page }) => {
  let s = createSeedData()
  ;[s] = saveCard(s, { name: 'Roxinho', bankId: s.banks.find((b) => b.name === 'Nubank')!.id, closingDay: 3, dueDay: 10, color: '#8A05BE' }, '2026-12-08')
  await createVault(page, { data: s })
  await page.goto('/#/transactions')
  for (const c of [
    { menu: 'Compra no cartão', title: 'Nova compra no cartão', id: '#purchase-date', prefix: 'purchase' },
    { menu: 'Transferência', title: 'Nova transferência', id: '#transfer-date', prefix: 'transfer' },
  ]) {
    await page.getByRole('button', { name: 'Novo', exact: true }).first().click()
    await page.getByRole('menuitem', { name: c.menu }).click()
    const sheet = page.getByRole('dialog', { name: c.title })
    await expect(sheet.getByRole('heading', { name: c.title })).toBeVisible()
    // Só a data com erro (os bancos da transferência e o cartão da compra já vêm escolhidos)
    await sheet.locator(`#${c.prefix}-amount`).click()
    await page.keyboard.type('5000')
    if (c.prefix === 'purchase') {
      await sheet.locator('#purchase-counterparty').fill('Loja')
      await sheet.locator('#purchase-category').click()
      await page.getByRole('option', { name: 'Mercado', exact: true }).click()
    }
    const field = sheet.locator(c.id)
    await typeDate(page, field, '31022026')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await sheet.getByRole('button', { name: 'Fechar' }).click()
    const discard = page.getByRole('alertdialog')
    await expect(discard.getByRole('button', { name: 'Descartar' })).toBeVisible()
    await expect(discard.locator('[data-enter]')).toHaveCount(0)
    await discard.getByRole('button', { name: 'Descartar' }).click()
    await expect(sheet).toHaveCount(0)
  }
})

test('vencimento do título: o rótulo chega ao calendário e o texto pela metade abre em hoje, sem dia escolhido', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openExpense(page)
  await sheet.getByRole('radio', { name: 'Investimento' }).click()
  const inv = page.getByRole('dialog', { name: 'Novo investimento' })
  await inv.locator('#inv-type').click()
  await page.getByRole('option', { name: /^Tesouro Direto/ }).click()
  await inv.locator('#inv-treasury').click()
  await page.getByRole('option', { name: /^Tesouro Selic/ }).first().click()
  const field = inv.locator('#inv-maturity')
  await expect(field).toHaveValue('')
  await expect(inv.getByRole('button', { name: 'Vencimento: escolher data', exact: true })).toBeVisible()
  await typeDate(page, field, '1/3/203')
  await expect(field).toHaveValue('1/3/203')
  await inv.getByRole('button', { name: 'Vencimento: escolher data', exact: true }).click()
  // Texto que não forma data: o calendário abre em hoje, sem dia escolhido.
  const panel = picker(page, 'Vencimento')
  await expect(panel.locator('[aria-selected="true"]')).toHaveCount(0)
  await panel.getByRole('button', { name: /Escolher mês e ano$/ }).click()
  await panel.getByRole('button', { name: /Escolher ano$/ }).click()
  await panel.getByRole('button', { name: 'Próximos anos' }).click()
  await panel.getByRole('gridcell', { name: '2035' }).click()
  await panel.getByRole('gridcell', { name: 'Março de 2035' }).click()
  await panel.getByRole('gridcell', { name: 'quinta-feira, 1 de março de 2035', exact: true }).click()
  await expect(field).toHaveValue('01/03/2035')
})

test('1366×768 com 125% (janela de 1093×614): o painel aberto na metade de baixo aparece inteiro, com a última semana e o "Hoje"', async ({ page }) => {
  await page.setViewportSize({ width: 1093, height: 614 })
  let s = createSeedData()
  ;[s] = saveCard(s, { name: 'Roxinho', bankId: s.banks.find((b) => b.name === 'Nubank')!.id, closingDay: 3, dueDay: 10, color: '#8A05BE' }, '2026-12-08')
  await createVault(page, { data: s })
  await page.goto('/#/transactions')
  /** Põe o campo no meio da folha (não cabe nem embaixo nem em cima), abre e confere o painel. */
  const check = async (sheet: Locator, id: string, label: string) => {
    const field = sheet.locator(id)
    await field.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await field.focus()
    await page.keyboard.press('Alt+ArrowDown')
    const panel = picker(page, label)
    await expect(panel).toBeVisible()
    const today = panel.getByRole('button', { name: 'Hoje', exact: true })
    // Nada escondido dentro do painel, e o rodapé dentro da janela.
    await expect.poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight), { message: `${label}: painel cortado` }).toBeLessThanOrEqual(1)
    await expect.poll(async () => { const b = (await today.boundingBox())!; return b.y + b.height }).toBeLessThanOrEqual(614)
    // Dentro da janela, sem cobrir o texto da data (embaixo, em cima ou, sem espaço, à esquerda dele).
    const p = (await panel.boundingBox())!
    expect(p.y).toBeGreaterThanOrEqual(0)
    expect(p.x).toBeGreaterThanOrEqual(0)
    expect(p.x + p.width).toBeLessThanOrEqual(1093)
    const f = (await field.boundingBox())!
    const apart = p.y >= f.y + f.height || p.y + p.height <= f.y || p.x >= f.x + f.width || p.x + p.width <= f.x
    expect(apart, `${label}: o painel cobre o campo`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
  }
  const sheet = await openExpense(page)
  await check(sheet, '#entry-date', 'Data')
  await sheet.getByRole('radio', { name: 'Investimento' }).click()
  const inv = page.getByRole('dialog', { name: 'Novo investimento' })
  await inv.locator('#inv-type').click()
  await page.getByRole('option', { name: /^Tesouro Direto/ }).click()
  await check(inv, '#inv-maturity', 'Vencimento')
  /** Fecha a folha (com o tipo trocado, ela pede para descartar). */
  const close = async (sheet: Locator, discard = false) => {
    await sheet.getByRole('button', { name: 'Fechar' }).click()
    if (discard) {
      const ask = page.getByRole('alertdialog')
      await expect(ask.getByRole('button', { name: 'Descartar' })).toBeVisible()
      await expect(ask.locator('[data-enter]')).toHaveCount(0)
      await ask.getByRole('button', { name: 'Descartar' }).click()
    }
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await close(inv, true)
  for (const c of [
    { menu: 'Compra no cartão', title: 'Nova compra no cartão', id: '#purchase-date', label: 'Data da compra' },
    { menu: 'Lembrete', title: 'Novo lembrete', id: '#reminder-due', label: 'Vencimento' },
  ]) {
    await page.getByRole('button', { name: 'Novo', exact: true }).first().click()
    await page.getByRole('menuitem', { name: c.menu }).click()
    const other = page.getByRole('dialog', { name: c.title })
    await expect(other.getByRole('heading', { name: c.title })).toBeVisible()
    await check(other, c.id, c.label)
    await close(other)
  }
})

test('celular pequeno (390×640), folha rolada até o fim: o painel abre inteiro, em cima do campo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openExpense(page)
  const field = sheet.locator('#entry-date')
  await sheet.locator('#entry-note').evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await field.focus()
  await page.keyboard.press('Alt+ArrowDown')
  const panel = picker(page)
  await expect(panel).toBeVisible()
  await expect.poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight), { message: 'painel cortado' }).toBeLessThanOrEqual(1)
  const p = (await panel.boundingBox())!
  const f = (await field.boundingBox())!
  expect(p.y).toBeGreaterThanOrEqual(0)
  expect(p.y + p.height).toBeLessThanOrEqual(640)
  expect(p.y + p.height <= f.y || p.y >= f.y + f.height, 'o painel cobre o campo').toBe(true)
  await expect(panel.getByRole('button', { name: 'Hoje', exact: true })).toBeInViewport()
})

test('colar uma data com espaço nas pontas (copiada de um extrato ou de uma mensagem): a data fica inteira', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await createVault(page)
  await page.goto('/#/transactions')
  const sheet = await openExpense(page)
  const field = sheet.locator('#entry-date')
  const paste = async (text: string) => {
    await page.evaluate((t) => navigator.clipboard.writeText(t), text)
    await field.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+v')
  }
  // Antes: o limite de 10 caracteres cortava o último dígito (" 08/12/202").
  await paste(' 08/12/2026 ')
  await expect(field).toHaveValue('08/12/2026')
  await paste('\u00a005/03/2026\n')
  await expect(field).toHaveValue('05/03/2026')
  // Marcas invisíveis que alguns apps põem no texto copiado (direção, largura zero) também saem.
  await paste('\u200e06/03/2026\u200f')
  await expect(field).toHaveValue('06/03/2026')
  await paste('\u200b 04/03/2026')
  await expect(field).toHaveValue('04/03/2026')
  // Sem espaço continua como antes (2026-12-08 vira 08/12/2026 ao sair do campo).
  await paste('2026-12-08')
  await sheet.locator('#entry-note').click()
  await expect(field).toHaveValue('08/12/2026')
  await expect(sheet.getByRole('button', { name: 'Ontem', exact: true })).toBeVisible()
  await fillExpense(page, sheet, 'Feira')
  await paste(' 07/12/2026')
  await page.keyboard.press('Control+Enter')
  await expect(sheet).toHaveCount(0)
  await expect.poll(async () => (await vaultData(page)).transactions.map((t) => t.date)).toEqual(['2026-12-07'])
})

test.describe('idioma do Lume, não o do navegador', () => {
  test.use({ locale: 'en-US' })

  test('Lume em português num navegador em inglês: dd/mm/aaaa e semana no domingo', async ({ page }) => {
    await createVault(page)
    await page.goto('/#/transactions')
    const today = await browserToday(page)
    const sheet = await openExpense(page)
    const field = sheet.locator('#entry-date')
    await expect(field).toHaveValue(br(today))
    await typeDate(page, field, '05/12/2026')
    await page.keyboard.press('Tab')
    await expect(sheet.getByRole('button', { name: 'Data: mudar data, sábado, 5 de dezembro de 2026', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(() => focused(page)).toBe('sábado, 5 de dezembro de 2026')
    await expect(picker(page).getByRole('columnheader').first()).toHaveText('DOM')
  })

  test('Lume em inglês: mm/dd/yyyy, 12/05/2026 é 5 de dezembro e a semana começa no domingo', async ({ page }) => {
    await createVault(page, { settings: { language: 'en' } })
    await page.goto('/#/transactions')
    const today = await browserToday(page)
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog', { name: 'New expense' })
    const field = sheet.locator('#entry-date')
    await expect(field).toHaveValue(us(today))
    await expect(field).toHaveAttribute('placeholder', 'mm/dd/yyyy')
    await expect(sheet.locator('#entry-date-format')).toHaveText('Format: mm/dd/yyyy')
    await typeDate(page, field, '12/05/2026')
    await page.keyboard.press('Tab')
    await expect(sheet.getByRole('button', { name: 'Date: change date, Saturday, December 5, 2026', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Date: choose date' })
    await expect.poll(() => focused(page)).toBe('Saturday, December 5, 2026')
    await expect(panel.getByRole('grid')).toHaveAccessibleName('December 2026')
    await expect(panel.getByRole('columnheader')).toHaveText(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'])
    await expect(panel.getByRole('button', { name: 'Today', exact: true })).toBeVisible()
  })

  test('Lume em espanhol: dd/mm/aaaa e a semana começa na segunda', async ({ page }) => {
    await createVault(page, { settings: { language: 'es' } })
    await page.goto('/#/transactions')
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog', { name: 'Nuevo gasto' })
    const field = sheet.locator('#entry-date')
    await typeDate(page, field, '05/12/2026')
    await page.keyboard.press('Tab')
    await expect(sheet.getByRole('button', { name: 'Fecha: cambiar fecha, sábado, 5 de diciembre de 2026', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Fecha: elegir fecha' })
    await expect(panel.getByRole('grid')).toHaveAccessibleName('Diciembre de 2026')
    await expect(panel.getByRole('columnheader')).toHaveText(['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'])
    await expect(panel.locator('tbody td').first()).toHaveText('30')
    await expect(panel.getByRole('button', { name: 'Hoy', exact: true })).toBeVisible()
  })
})

test('período De/Até: limites cruzados no calendário, a outra ponta acompanha e texto inválido volta à data', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/reports?tab=custom')
  await page.getByRole('button', { name: /^Período/ }).click()
  await page.getByRole('option', { name: 'Escolher datas' }).click()
  const from = page.getByRole('textbox', { name: 'De', exact: true })
  const to = page.getByRole('textbox', { name: 'Até', exact: true })
  await typeDate(page, from, '10/03/2026')
  await typeDate(page, to, '31/03/2026')
  await page.keyboard.press('Tab')
  await expect(from).toHaveValue('10/03/2026')
  await expect(to).toHaveValue('31/03/2026')

  // No "Até", os dias antes do "De" ficam apagados e não podem ser escolhidos; o mês anterior também.
  await page.getByRole('button', { name: /^Até: mudar data/ }).click()
  const panel = picker(page, 'Até')
  await expect(panel.getByRole('gridcell', { name: 'segunda-feira, 9 de março de 2026', exact: true })).toHaveAttribute('aria-disabled', 'true')
  await expect(panel.getByRole('gridcell', { name: 'terça-feira, 10 de março de 2026', exact: true })).not.toHaveAttribute('aria-disabled', 'true')
  await expect(panel.locator('[aria-disabled="true"]')).toHaveCount(9)
  await expect(panel.getByRole('button', { name: 'Mês anterior' })).toBeDisabled()
  await panel.getByRole('gridcell', { name: 'segunda-feira, 9 de março de 2026', exact: true }).click({ force: true })
  await expect(panel).toBeVisible()
  await expect(to).toHaveValue('31/03/2026')
  // O teclado passa pelo dia apagado, mas Enter não o escolhe.
  await page.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(to).toHaveValue('31/03/2026')

  // Painel aberto nos Relatórios: N não abre um lançamento e os avisos não saem do centro.
  await page.getByRole('button', { name: /^De: mudar data/ }).click()
  await expect(picker(page, 'De')).toBeVisible()
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog', { name: 'Nova despesa' })).toHaveCount(0)
  expect(await page.locator('[data-toaster]').evaluate((el) => getComputedStyle(el).alignItems)).not.toBe('flex-start')
  await page.keyboard.press('Escape')

  // Uma ponta depois da outra leva a outra junto.
  await typeDate(page, from, '15/04/2026')
  await expect(to).toHaveValue('15/04/2026')
  // Texto que não forma data (ou vazio) não muda o período: ao sair, o campo volta à data.
  await typeDate(page, from, '15/0')
  await page.keyboard.press('Tab')
  await expect(from).toHaveValue('15/04/2026')
  await typeDate(page, to, '')
  await page.keyboard.press('Tab')
  await expect(to).toHaveValue('15/04/2026')
  // Fora de 1900–2199 também não.
  await typeDate(page, to, '01/01/2300')
  await page.keyboard.press('Enter')
  await expect(to).toHaveValue('15/04/2026')
})

for (const theme of ['dark', 'light'] as const) {
  test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): hoje, escolhido, hoje escolhido, dias da semana e o campo`, async ({ page }) => {
    await createVault(page, { settings: { theme } })
    await page.goto('/#/transactions')
    const today = await browserToday(page)
    const sheet = await openExpense(page)
    const field = sheet.locator('#entry-date')
    const circle = (date: string) => picker(page).getByRole('gridcell', { name: full(date), exact: true }).locator('span')
    // As cores mudam com transição: mede depois que ela termina.
    const check = async (what: string, locator: Locator) => expect.poll(() => contrastRatio(locator), { message: what }).toBeGreaterThanOrEqual(4.5)

    // Hoje escolhido: círculo azul cheio, número branco.
    await sheet.getByRole('button', { name: /^Data: mudar data/ }).click()
    await check('hoje escolhido', circle(today))
    await check('dias da semana', picker(page).getByRole('columnheader').first())
    await check('título', picker(page).getByRole('button', { name: /Escolher mês e ano$/ }))
    await check('Hoje no rodapé', picker(page).getByRole('button', { name: 'Hoje', exact: true }))
    // Outro dia escolhido: hoje fica só com o número azul (e com o mouse em cima).
    const other = today.endsWith('-15') ? today.slice(0, 8) + '16' : today.slice(0, 8) + '15'
    await circle(other).click()
    await sheet.getByRole('button', { name: /^Data: mudar data/ }).click()
    await check('escolhido', circle(other))
    await check('hoje', circle(today))
    await check('dia comum', circle(today.endsWith('-20') ? today.slice(0, 8) + '21' : today.slice(0, 8) + '20'))
    await circle(today).hover()
    await check('hoje com o mouse em cima', circle(today))
    await page.keyboard.press('Escape')
    await check('texto do campo', field)
    await field.hover()
    await check('texto do campo com o mouse em cima', field)
    // Texto que não forma data, depois de sair do campo: vermelho legível, com e sem o mouse em cima.
    await typeDate(page, field, '15/0')
    await page.keyboard.press('Tab')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await check('texto inválido com o mouse em cima', field)
    await page.mouse.move(0, 0)
    await check('texto inválido', field)
    // O erro do formulário, com o foco no campo.
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.locator('#entry-date-err')).toBeVisible()
    await field.focus()
    await check('texto inválido com o foco', field)
    await check('mensagem de erro', sheet.locator('#entry-date-err'))
  })
}

test('celular (390 px): o painel cabe na tela e não cobre o campo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog', { name: 'Nova despesa' })
  const field = sheet.locator('#entry-date')
  const button = sheet.getByRole('button', { name: /^Data: mudar data/ })
  // Data, Hoje, Ontem e o campo cabem na linha.
  const row = await field.locator('xpath=ancestor::div[@data-invalid or contains(@class,"px-4")][1]').boundingBox()
  const box = (await field.boundingBox())!
  const btn = (await button.boundingBox())!
  expect(btn.x + btn.width).toBeLessThanOrEqual(row!.x + row!.width)
  await button.click()
  const panel = picker(page)
  await expect(panel).toBeVisible()
  await page.waitForTimeout(300)
  const p = (await panel.boundingBox())!
  expect(p.x).toBeGreaterThanOrEqual(0)
  expect(p.x + p.width).toBeLessThanOrEqual(390)
  expect(p.y).toBeGreaterThanOrEqual(0)
  expect(p.y + p.height).toBeLessThanOrEqual(844)
  const overlaps = !(p.y >= box.y + box.height || p.y + p.height <= box.y)
  expect(overlaps, 'o painel cobre o campo').toBe(false)
  await expect(panel.locator('tbody td').first()).toBeVisible()
})
