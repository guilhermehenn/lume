// Lembretes de contas a pagar e a receber.
//
// Fluxos: criar pelo menu Novo, pagar a parcela pelo Lume (lançamento e lembrete juntos, com
// "Desfazer" dos dois e gravado no servidor), conta informal paga por partes, marcar sem lançar,
// pular o mês, encerrar e reabrir, o aviso no Início e no menu, e o "Desfazer" que não passa por cima
// do que mudou depois.
// Bordas: campos obrigatórios, parcelas, filtro guardado no endereço, lembrete excluído em outra aba
// com a edição aberta, clique duplo em Salvar, muitos lembretes ("Mostrar mais"), "Ocultar valores"
// (também na folha), apagar tudo, contraste e celular.

import type { Page } from '@playwright/test'
import { addDays } from '../../src/lib/dates'
import { createSeedData, LIMITS, saveTransaction } from '../../src/data/model'
import { saveReminder, type ReminderInput } from '../../src/data/reminders'
import type { DataState } from '../../src/data/types'
import { brl, contrastRatio, createVault, expect, mockApi, test, TODAY } from './fixtures'

const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })
const rowOf = (page: Page, title: string) => page.getByTestId('reminder-row').filter({ hasText: title })
const group = (page: Page, id: string) => page.getByTestId(`reminders-group-${id}`)
const formatted = (date: string) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00`))

/** Cadastros de fábrica, os lembretes dados e, se pedido, um lançamento antigo com o mesmo nome. */
function withReminders(inputs: ReminderInput[], options: { pastPurchase?: string } = {}): DataState {
  let s = createSeedData()
  if (options.pastPurchase) {
    const category = s.categories.find((c) => c.nameKey === 'shopping')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 5000, date: addDays(TODAY, -40), bankId: s.banks[0].id, categoryId: category, counterparty: options.pastPurchase, paymentMethod: 'credit' })
  }
  for (const input of inputs) [s] = saveReminder(s, input)
  return s
}

async function openReminders(page: Page, data: DataState) {
  await createVault(page, { data })
  await page.goto('/#/reminders')
  await expect(page.getByRole('heading', { name: 'Lembretes', level: 1 })).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test.describe('fluxos', () => {
  test('cofre sem lembretes: explica e cria o primeiro pelo menu Novo; "Desfazer" tira', async ({ page }) => {
    await openReminders(page, createSeedData())
    await expect(page.getByText('Nenhum lembrete ainda')).toBeVisible()

    await page.getByRole('button', { name: 'Novo', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Lembrete' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Novo lembrete' })).toBeVisible()
    await expect(sheet.locator('#reminder-title')).toBeFocused()
    await sheet.locator('#reminder-title').fill('Conta de luz')
    await sheet.locator('#reminder-counterparty').fill('CEEE Equatorial')
    await sheet.getByRole('radio', { name: 'Todo mês' }).click()
    const due = addDays(TODAY, 3)
    await sheet.locator('#reminder-due').fill(due)
    await expect(sheet.getByText(new RegExp(`Todo mês no dia ${Number(due.slice(8))}`))).toBeVisible()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()

    await expect(toast(page, 'Lembrete criado')).toBeVisible()
    await expect(sheet).toBeHidden()
    const row = rowOf(page, 'Conta de luz')
    await expect(group(page, 'soon')).toContainText('Conta de luz')
    await expect(row).toContainText(`CEEE Equatorial · Todo mês, dia ${Number(due.slice(8))}`)
    await expect(row).toContainText('A definir')
    await expect(row).toContainText('Em 3 dias')

    // O servidor guardou
    await page.reload()
    await expect(rowOf(page, 'Conta de luz')).toBeVisible()
    // "Desfazer" do aviso: some de novo (o aviso já fechou com a recarga; edita e desfaz a edição)
    await rowOf(page, 'Conta de luz').getByRole('button', { name: /^Conta de luz/ }).click()
    await sheet.locator('#reminder-title').fill('Luz')
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(toast(page, 'Lembrete atualizado')).toBeVisible()
    await toast(page, 'Lembrete atualizado').getByRole('button', { name: 'Desfazer' }).click()
    await expect(rowOf(page, 'Conta de luz')).toBeVisible()
  })

  test('pagar a parcela pelo Lume: lançamento preenchido, próxima parcela e "Desfazer" dos dois', async ({ page }) => {
    const due = addDays(TODAY, 5)
    await openReminders(
      page,
      withReminders([{ kind: 'expense', title: 'Celular em 12x', counterparty: 'Magazine Luiza', amount: 18990, repeat: 'installments', installments: 12, paid: 4, dueDate: due }], {
        pastPurchase: 'Magazine Luiza',
      }),
    )
    const row = rowOf(page, 'Celular em 12x')
    await expect(row).toContainText('Parcela 5 de 12 · faltam 8')
    await row.getByRole('button', { name: 'Pagar: Celular em 12x' }).click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Pagar Celular em 12x' })).toBeVisible()
    await expect(sheet.getByTestId('paying-reminder')).toContainText('Parcela 5 de 12 · faltam 8 · Em 5 dias')
    await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 189,90'))
    await expect(sheet.locator('#entry-counterparty')).toHaveValue('Magazine Luiza')
    // Nome que já apareceu: categoria e forma de pagamento da última compra com ele
    await expect(sheet.locator('#entry-category')).toContainText('Compras')
    await expect(sheet.getByRole('radio', { name: 'Crédito' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.locator('#entry-note')).toHaveValue('Celular em 12x · Parcela 5 de 12')
    // Sem "Salvar e criar outro" nem troca de tipo no pagamento
    await expect(sheet.getByRole('button', { name: 'Salvar e criar outro' })).toHaveCount(0)
    await expect(sheet.getByRole('radiogroup', { name: 'Tipo' })).toHaveCount(0)

    const saved = page.waitForResponse((r) => r.url().endsWith('/api/vault/changes') && r.ok())
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    const request = (await saved).request().postDataJSON()
    // Lançamento e lembrete na mesma gravação
    expect(Object.keys(request.upserts).sort()).toEqual(['reminders', 'transactions'])
    await expect(toast(page, /Pagamento lançado\. Próximo vencimento:/)).toBeVisible()
    await expect(row).toContainText('Parcela 6 de 12 · faltam 7')
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await expect.poll(async () => (await vault()).transactions.find((t) => t.note === 'Celular em 12x · Parcela 5 de 12')?.amount).toBe(18990)
    expect((await vault()).reminders[0].paid).toBe(5)

    await toast(page, /Pagamento lançado/).hover()
    await toast(page, /Pagamento lançado/).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Lançamento desfeito')).toBeVisible()
    await expect(row).toContainText('Parcela 5 de 12 · faltam 8')
    // O servidor também voltou: sem a parcela lançada e com o lembrete como antes
    await expect.poll(async () => (await vault()).transactions.length).toBe(1)
    expect((await vault()).reminders[0]).toMatchObject({ paid: 4, dueDate: due })
    await page.reload()
    await expect(rowOf(page, 'Celular em 12x')).toContainText('Parcela 5 de 12')
  })

  test('conta informal sem data: recebimento parcial, depois o resto conclui', async ({ page }) => {
    await openReminders(page, withReminders([{ kind: 'income', title: 'João me deve', amount: 20000, repeat: 'once' }]))
    const row = rowOf(page, 'João me deve')
    await expect(group(page, 'undated')).toContainText('João me deve')
    await expect(row).toContainText('Sem data')

    await row.getByRole('button', { name: 'Receber: João me deve' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { name: 'Receber João me deve' })).toBeVisible()
    await expect(sheet.locator('#entry-counterparty')).toHaveValue('João me deve')
    await sheet.locator('#entry-amount').click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type('5000')
    await expect(sheet.getByText('Um valor menor que R$ 200,00 fica como recebimento parcial.')).toBeVisible()
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Outras receitas', exact: true }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, /Recebimento parcial lançado\. Faltam R\$\s150,00/)).toBeVisible()
    await expect(row).toContainText(/R\$\s50,00 recebidos de R\$\s200,00/)
    await expect(row).toContainText(/R\$\s150,00/)

    await row.getByRole('button', { name: 'Receber: João me deve' }).click()
    await expect(sheet.locator('#entry-amount')).toHaveValue(brl('R$ 150,00'))
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Outras receitas', exact: true }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Recebimento lançado: João me deve concluído')).toBeVisible()
    await expect(rowOf(page, 'João me deve')).toHaveCount(0)
    await page.getByRole('button', { name: 'Mostrar concluídos (1)' }).click()
    await expect(group(page, 'done')).toContainText('João me deve')
    await expect(rowOf(page, 'João me deve').getByRole('button', { name: /^Receber/ })).toHaveCount(0)
  })

  test('atrasado: aviso no menu e no Início; marcar sem lançar, pular, encerrar e reabrir', async ({ page }) => {
    await createVault(page, { data: withReminders([{ kind: 'expense', title: 'Academia', counterparty: 'Smart Fit', amount: 11990, repeat: 'monthly', dueDate: addDays(TODAY, -2) }]) })
    await page.goto('/#/')
    const badge = page.getByTestId('nav-reminders-badge')
    await expect(badge).toHaveText('1')
    await expect(page.getByRole('link', { name: /Lembretes \(1 lembrete atrasado ou para hoje\)/ })).toBeVisible()
    const home = page.getByTestId('home-reminders')
    await expect(home.getByRole('heading', { name: 'Contas chegando' })).toBeVisible()
    await expect(home).toContainText('Atrasado há 2 dias')

    await page.goto('/#/reminders')
    const row = rowOf(page, 'Academia')
    await expect(group(page, 'overdue')).toContainText('Academia')
    await expect(page.getByTestId('reminders-overdue')).toContainText('1 conta passou do vencimento')

    // Marcar como pago (sem lançamento): vai para o mês seguinte e o aviso some
    await row.getByRole('button', { name: 'Mais opções de Academia' }).click()
    await page.getByRole('menuitem', { name: /Marcar como pago/ }).click()
    await expect(toast(page, /Marcado\. Próximo vencimento:/)).toBeVisible()
    await expect(badge).toHaveCount(0)
    await expect(page.getByTestId('reminders-overdue')).toContainText('Nada atrasado')
    await toast(page, /Marcado\./).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Desfeito')).toBeVisible()
    await expect(badge).toHaveText('1')

    // Pular o mês
    await row.getByRole('button', { name: 'Mais opções de Academia' }).click()
    await page.getByRole('menuitem', { name: 'Pular este mês' }).click()
    await expect(toast(page, /Pulado\. Próximo vencimento:/)).toBeVisible()

    // Encerrar e reabrir
    await row.getByRole('button', { name: 'Mais opções de Academia' }).click()
    await page.getByRole('menuitem', { name: 'Encerrar' }).click()
    await expect(toast(page, 'Lembrete encerrado: Academia')).toBeVisible()
    await page.getByRole('button', { name: 'Mostrar concluídos (1)' }).click()
    await rowOf(page, 'Academia').getByRole('button', { name: 'Mais opções de Academia' }).click()
    await page.getByRole('menuitem', { name: 'Reabrir' }).click()
    await expect(toast(page, 'Lembrete reaberto: Academia')).toBeVisible()
    await expect(page.getByRole('button', { name: /Mostrar concluídos/ })).toHaveCount(0)

    // Nenhum lançamento foi criado por marcar, pular ou encerrar
    const data = await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()
    expect(data.data.transactions).toHaveLength(0)
  })

  test('"Desfazer" do marcar como pago depois de pagar a parcela seguinte pelo Lume: recusado, e o vencimento não volta', async ({ page }) => {
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Conta de luz', amount: 15000, repeat: 'monthly', dueDate: addDays(TODAY, -2) }], { pastPurchase: 'Conta de luz' }))
    const row = rowOf(page, 'Conta de luz')
    await row.getByRole('button', { name: 'Mais opções de Conta de luz' }).click()
    await page.getByRole('menuitem', { name: /Marcar como pago/ }).click()
    await expect(toast(page, /Marcado\. Próximo vencimento:/)).toBeVisible()
    // Com o relógio parado (LUME_E2E_NOW), as duas ações ganhariam o mesmo carimbo e o "Desfazer" não
    // veria a segunda; quem usa leva segundos entre uma e outra.
    if (process.env.LUME_E2E_NOW) await page.clock.setFixedTime(new Date(new Date(process.env.LUME_E2E_NOW).getTime() + 5_000))
    // A conta seguinte paga pelo Lume, ainda com o aviso do "marcar" na tela
    await row.getByRole('button', { name: 'Pagar: Conta de luz' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(toast(page, /Pagamento lançado/)).toBeVisible()
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await expect.poll(async () => (await vault()).transactions.filter((t) => t.counterparty === 'Conta de luz').length).toBe(2)
    const paidDue = (await vault()).reminders[0].dueDate

    // Antes, o vencimento voltava para o de antes de marcar, com o pagamento seguinte já lançado
    await toast(page, /Marcado\./).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Não deu para desfazer: o lembrete mudou depois.')).toBeVisible()
    await page.waitForTimeout(500)
    expect((await vault()).reminders[0].dueDate).toBe(paidDue)
    // O mais recente (o pagamento) continua desfazendo os dois: lançamento e lembrete
    await toast(page, /Pagamento lançado/).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Lançamento desfeito')).toBeVisible()
    await expect.poll(async () => (await vault()).transactions.filter((t) => t.counterparty === 'Conta de luz').length).toBe(1)
    expect((await vault()).reminders[0].dueDate).not.toBe(paidDue)
  })

  test('parcelado novo: total, já pagas e o que falta; editar mantém o dia combinado', async ({ page }) => {
    await openReminders(page, createSeedData())
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#reminder-title').fill('Geladeira')
    await sheet.locator('#reminder-amount').click()
    await page.keyboard.type('25000')
    await sheet.getByRole('radio', { name: 'Parcelado' }).click()
    await expect(sheet.getByText('Valor da parcela')).toBeVisible()
    await sheet.locator('#reminder-installments').fill('10')
    await sheet.locator('#reminder-paid').fill('3')
    await expect(sheet.getByText(/Próxima: parcela 4 de 10\. Faltam 7, R\$\s1\.750,00 no total\./)).toBeVisible()
    // Longe o bastante para aparecer com a data (e não "Em N dias"), qualquer que seja o dia de hoje
    const due = addDays(TODAY, 45)
    await sheet.locator('#reminder-due').fill(due)
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Lembrete criado')).toBeVisible()
    const row = rowOf(page, 'Geladeira')
    await expect(row).toContainText('Parcela 4 de 10 · faltam 7')
    await expect(row).toContainText(formatted(due))
    await expect(group(page, 'later')).toContainText('Geladeira')

    await row.getByRole('button', { name: /^Geladeira/ }).click()
    await expect(sheet.getByRole('heading', { name: 'Editar lembrete' })).toBeVisible()
    await expect(sheet.locator('#reminder-installments')).toHaveValue('10')
    await expect(sheet.locator('#reminder-paid')).toHaveValue('3')
    await expect(sheet.locator('#reminder-due')).toHaveValue(due.split('-').reverse().join('/'))
    await expect(sheet.getByRole('radio', { name: 'Parcelado' })).toHaveAttribute('aria-checked', 'true')
  })
})

test.describe('bordas', () => {
  test('campos obrigatórios e números de parcelas fora do limite', async ({ page }) => {
    await openReminders(page, createSeedData())
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('radio', { name: 'Todo mês' }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('Diga o que é')).toBeVisible()
    await expect(sheet.getByText('Informe o vencimento')).toBeVisible()
    await expect(sheet.locator('#reminder-title')).toBeFocused()
    await expect(sheet.locator('#reminder-title')).toHaveAttribute('aria-invalid', 'true')

    await sheet.locator('#reminder-title').fill('Curso')
    await sheet.getByRole('radio', { name: 'Parcelado' }).click()
    await sheet.locator('#reminder-installments').fill('1')
    await sheet.locator('#reminder-due').fill(addDays(TODAY, 10))
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('De 2 a 420 parcelas')).toBeVisible()
    await sheet.locator('#reminder-installments').fill('6')
    await sheet.locator('#reminder-paid').fill('7')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(sheet.getByText('No máximo o total de parcelas')).toBeVisible()
    // Letras não entram no número de parcelas
    await sheet.locator('#reminder-paid').fill('2a')
    await expect(sheet.locator('#reminder-paid')).toHaveValue('2')
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, 'Lembrete criado')).toBeVisible()

    // Fechar com algo preenchido pergunta antes de descartar
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    await sheet.locator('#reminder-title').fill('Rascunho')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toContainText('Descartar o lembrete?')
  })

  test('filtro A pagar e A receber fica no endereço; nova conta abre no tipo do filtro', async ({ page }) => {
    await openReminders(
      page,
      withReminders([
        { kind: 'expense', title: 'Aluguel', amount: 150000, repeat: 'monthly', dueDate: addDays(TODAY, 4) },
        { kind: 'income', title: 'Vaga de garagem', amount: 25000, repeat: 'monthly', dueDate: addDays(TODAY, 6) },
      ]),
    )
    await expect(page.getByTestId('reminders-total-expense')).toContainText(/R\$\s1\.500,00/)
    await expect(page.getByTestId('reminders-total-income')).toContainText(/R\$\s250,00/)
    await page.getByRole('radio', { name: 'A receber' }).click()
    await expect(page).toHaveURL(/kind=income/)
    await expect(rowOf(page, 'Aluguel')).toHaveCount(0)
    await expect(rowOf(page, 'Vaga de garagem')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('radio', { name: 'A receber' })).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    await expect(page.getByRole('dialog').getByRole('radio', { name: 'A receber' })).toHaveAttribute('aria-checked', 'true')
  })

  test('lembrete excluído em outra aba com a edição aberta aqui: avisa e fecha, sem criar outro', async ({ page, context }) => {
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Conta de luz', amount: 15000, repeat: 'monthly', dueDate: addDays(TODAY, 3) }]))
    await rowOf(page, 'Conta de luz').getByRole('button', { name: /^Conta de luz/ }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#reminder-title').fill('Conta de luz (Enel)')

    const reloaded = page.waitForResponse((r) => r.url().includes('/api/vault/data') && r.request().method() === 'GET')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/reminders')
    await other.getByRole('button', { name: 'Mais opções de Conta de luz' }).click()
    await other.getByRole('menuitem', { name: 'Excluir' }).click()
    await other.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await expect.poll(async () => (await vault()).reminders.length).toBe(0)
    await reloaded
    await other.close()

    // Antes, a folha continuava aberta e "Salvar alterações" criava um lembrete novo
    await expect(toast(page, 'Não encontrado. Talvez já tenha sido excluído.')).toBeVisible()
    await expect(sheet).toBeHidden()
    expect((await vault()).reminders).toEqual([])
  })

  test('excluído em outra aba com uma pergunta aberta aqui: a pergunta fecha junto com a folha', async ({ page, context }) => {
    await openReminders(
      page,
      withReminders([
        { kind: 'expense', title: 'Conta de luz', amount: 15000, repeat: 'monthly', dueDate: addDays(TODAY, 3) },
        { kind: 'expense', title: 'Internet', amount: 9990, repeat: 'monthly', dueDate: addDays(TODAY, 4) },
      ]),
    )
    const deleteElsewhere = async (title: string) => {
      const reloaded = page.waitForResponse((r) => r.url().includes('/api/vault/data') && r.request().method() === 'GET')
      const other = await context.newPage()
      await mockApi(other)
      await other.goto('/#/reminders')
      await other.getByRole('button', { name: `Mais opções de ${title}` }).click()
      await other.getByRole('menuitem', { name: 'Excluir' }).click()
      await other.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
      await reloaded
      await other.close()
    }
    // Na folha do lembrete, com "Excluir este lembrete?" aberta
    await rowOf(page, 'Conta de luz').getByRole('button', { name: /^Conta de luz/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Excluir este lembrete?')
    await deleteElsewhere('Conta de luz')
    await expect(toast(page, 'Não encontrado. Talvez já tenha sido excluído.')).toBeVisible()
    // Antes, a pergunta continuava sobre a lista, sem folha nem lembrete
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Na folha de pagar, com "Descartar…?" aberta
    await rowOf(page, 'Internet').getByRole('button', { name: 'Pagar: Internet' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#entry-amount').click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type('5000')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toContainText('Descartar')
    await deleteElsewhere('Internet')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('folha de pagar aberta e a parcela marcada como paga em outra aba: avisa e fecha, sem lançar', async ({ page, context }) => {
    await openReminders(
      page,
      withReminders([{ kind: 'expense', title: 'Celular em 12x', amount: 18990, repeat: 'installments', installments: 12, paid: 4, dueDate: addDays(TODAY, 5) }], { pastPurchase: 'Celular em 12x' }),
    )
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    const txBefore = (await vault()).transactions.length
    await rowOf(page, 'Celular em 12x').getByRole('button', { name: 'Pagar: Celular em 12x' }).click()
    await expect(page.getByTestId('paying-reminder')).toBeVisible()

    const reloaded = page.waitForResponse((r) => r.url().includes('/api/vault/data') && r.request().method() === 'GET')
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/reminders')
    await other.getByRole('button', { name: 'Mais opções de Celular em 12x' }).click()
    await other.getByRole('menuitem', { name: /Marcar como pago/ }).click()
    await reloaded
    await other.close()

    // Antes, "Salvar" lançava a parcela 5 com o lembrete já contando a 6
    await expect(toast(page, 'O lembrete mudou em outra janela. Confira e abra de novo.')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const after = await vault()
    expect(after.transactions).toHaveLength(txBefore)
    expect(after.reminders[0].paid).toBe(5)
  })

  test('"Desfazer" do pagamento depois de excluir o lembrete: fala do lembrete, e o lançamento fica', async ({ page }) => {
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Conta de luz', amount: 15000, repeat: 'monthly', dueDate: addDays(TODAY, 3) }], { pastPurchase: 'Conta de luz' }))
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await rowOf(page, 'Conta de luz').getByRole('button', { name: 'Pagar: Conta de luz' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(toast(page, /Pagamento lançado/)).toBeVisible()
    await rowOf(page, 'Conta de luz').getByRole('button', { name: 'Mais opções de Conta de luz' }).click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, 'Lembrete excluído: Conta de luz')).toBeVisible()
    await expect.poll(async () => (await vault()).reminders.length).toBe(0)
    const paidTx = (await vault()).transactions.filter((t) => t.counterparty === 'Conta de luz').length

    // Antes: "Não deu para desfazer: o lançamento mudou depois." (o lançamento não tinha mudado)
    await toast(page, /Pagamento lançado/).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Não deu para desfazer: o lembrete mudou depois.')).toBeVisible()
    await page.waitForTimeout(500)
    expect((await vault()).transactions.filter((t) => t.counterparty === 'Conta de luz')).toHaveLength(paidTx)
  })

  test('Ctrl+Enter salva a folha do lembrete; com o calendário aberto, escolhe o dia sem salvar', async ({ page }) => {
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Aluguel', amount: 150000, repeat: 'monthly', dueDate: addDays(TODAY, 3) }]))
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#reminder-title').fill('Internet')
    // Antes, nada acontecia (só a folha de lançamento tinha o atalho)
    await page.keyboard.press('Control+Enter')
    await expect(toast(page, 'Lembrete criado')).toBeVisible()
    await expect(sheet).toHaveCount(0)
    await expect.poll(async () => (await vault()).reminders.map((r) => r.title).sort()).toEqual(['Aluguel', 'Internet'])

    // Na observação (várias linhas), também salva
    await rowOf(page, 'Aluguel').getByRole('button', { name: /^Aluguel/ }).click()
    await sheet.locator('#reminder-note').fill('Pago no Pix')
    await page.keyboard.press('Control+Enter')
    await expect(toast(page, 'Lembrete atualizado')).toBeVisible()
    await expect.poll(async () => (await vault()).reminders.find((r) => r.title === 'Aluguel')?.note).toBe('Pago no Pix')

    // Calendário aberto: o Ctrl+Enter é dele (escolhe o dia) e a folha continua
    await rowOf(page, 'Aluguel').getByRole('button', { name: /^Aluguel/ }).click()
    await sheet.locator('#reminder-due').click()
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.locator('[data-picker]')).toBeVisible()
    await page.keyboard.press('Control+Enter')
    await expect(page.locator('[data-picker]')).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: 'Editar lembrete' })).toBeVisible()
  })

  test('clique duplo ou Enter duas vezes em Salvar: um lembrete só', async ({ page }) => {
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Aluguel', amount: 150000, repeat: 'monthly', dueDate: addDays(TODAY, 3) }]))
    const vault = async () => (await (await page.request.get('/api/vault/data', { headers: { 'X-App-Request': '1' } })).json()).data as DataState
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    await page.getByRole('dialog').locator('#reminder-title').fill('Internet')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).dblclick()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    await page.getByRole('dialog').locator('#reminder-title').fill('Academia')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Antes: dois de cada
    await expect(rowOf(page, 'Internet')).toHaveCount(1)
    await expect(rowOf(page, 'Academia')).toHaveCount(1)
    await expect.poll(async () => (await vault()).reminders.map((r) => r.title).sort()).toEqual(['Academia', 'Aluguel', 'Internet'])
  })

  test('muitos lembretes: 50 por grupo com "Mostrar mais", e o foco vai para o primeiro que apareceu', async ({ page }) => {
    const many: ReminderInput[] = []
    for (let i = 1; i <= 60; i++) many.push({ kind: 'expense', title: `Conta ${String(i).padStart(2, '0')}`, amount: 1000 * i, repeat: 'monthly', dueDate: addDays(TODAY, -3) })
    many.push({ kind: 'income', title: 'Freela', amount: 320000, repeat: 'once', dueDate: addDays(TODAY, 2) })
    await openReminders(page, withReminders(many))
    // Antes, os 60 atrasados eram desenhados de uma vez (com 2 mil, a tela travava por segundos)
    const overdue = group(page, 'overdue').getByTestId('reminder-row')
    await expect(overdue).toHaveCount(50)
    await expect(group(page, 'soon').getByTestId('reminder-row')).toHaveCount(1)
    // Os totais contam todos, não só os que estão à vista
    await expect(page.getByTestId('reminders-total-expense')).toContainText('60 contas')
    await expect(page.getByTestId('reminders-overdue')).toContainText('60')
    const more = page.getByRole('button', { name: 'Mostrar mais (10 restantes)' })
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(overdue).toHaveCount(60)
    await expect(more).toHaveCount(0)
    // O botão some com o clique: o foco vai para o primeiro lembrete que apareceu, não para o corpo da página
    await expect(overdue.nth(50).getByRole('button').first()).toBeFocused()
  })

  test('"Ocultar valores" esconde os valores dos lembretes, inclusive o já pago por partes', async ({ page }) => {
    let data = withReminders([{ kind: 'income', title: 'Ana me deve', amount: 60000, repeat: 'once' }])
    data = { ...data, reminders: data.reminders.map((r) => ({ ...r, paidAmount: 20000 })) }
    await openReminders(page, data)
    await expect(rowOf(page, 'Ana me deve')).toContainText(/R\$\s200,00 recebidos/)
    await page.getByRole('button', { name: 'Ocultar valores' }).click()
    await expect(rowOf(page, 'Ana me deve')).not.toContainText('R$')
    await expect(page.getByTestId('reminders-total-income')).not.toContainText('R$')

    // Na folha: o que já foi pago e o erro do valor também. Antes: "Já foram R$ 200,00 por partes."
    await rowOf(page, 'Ana me deve').getByRole('button', { name: /^Ana me deve/ }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toContainText('Já foram ••••• por partes.')
    await sheet.locator('#reminder-amount').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('10000')
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(sheet.getByRole('alert').first()).toContainText('•••••')
    await expect(sheet).not.toContainText('200,00')
    // O total das parcelas que faltam, calculado na folha, também some (o valor digitado fica à vista)
    await page.keyboard.press('Escape')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    const fresh = page.getByRole('dialog')
    await fresh.locator('#reminder-amount').click()
    await page.keyboard.type('18990')
    await fresh.getByRole('radio', { name: 'Parcelado' }).click()
    await fresh.locator('#reminder-installments').fill('12')
    await fresh.locator('#reminder-paid').fill('4')
    await expect(fresh).toContainText('Próxima: parcela 5 de 12. Faltam 8, ••••• no total.')
    await expect(fresh.locator('#reminder-amount')).toHaveValue(brl('R$ 189,90'))
  })

  test('celular: os totais cabem inteiros (320 px) e a parcela da vez não é cortada pelo nome (390 px)', async ({ page }) => {
    await openReminders(
      page,
      withReminders([
        { kind: 'expense', title: 'Celular em 12x', counterparty: 'Magazine Luiza', amount: 18990, repeat: 'installments', installments: 12, paid: 4, dueDate: addDays(TODAY, 5) },
        { kind: 'income', title: 'Freela do site', amount: 320000, repeat: 'once', dueDate: addDays(TODAY, 20) },
        { kind: 'expense', title: 'Luz', counterparty: 'Companhia Estadual de Distribuição de Energia Elétrica do Rio Grande do Sul', amount: 18750, repeat: 'monthly', dueDate: addDays(TODAY, 9) },
      ]),
    )
    // Cortado: o texto inteiro (medido pela seleção, em fração de pixel) é mais largo que a caixa.
    // scrollWidth arredonda: um corte de 0,06 px (o "8" de "faltam 8" virando "…") passava.
    const cut = (locator: ReturnType<Page['locator']>) =>
      locator.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.01
      })
    await page.setViewportSize({ width: 320, height: 700 })
    // Antes: "R$ 3.200…" no celular de 320 px
    const income = page.getByTestId('reminders-total-income').locator('.tabular')
    await expect(income).toHaveText(brl('R$ 3.200,00'))
    expect(await cut(income)).toBe(false)
    await page.setViewportSize({ width: 390, height: 800 })
    // Antes: "Magazine Luiza · Parcela 5 de …" (o nome inteiro e a parcela cortada)
    const detail = rowOf(page, 'Celular em 12x').getByText('Parcela 5 de 12 · faltam 8', { exact: true })
    await expect(detail).toBeVisible()
    expect(await cut(detail)).toBe(false)
    // Com um nome enorme, no celular estreito e no notebook (1366×768 com 125%), o "Todo mês" também fica inteiro
    const monthly = rowOf(page, 'Luz').getByText(/^Todo mês, dia \d+$/)
    for (const [width, height] of [[320, 700], [1093, 614]] as const) {
      await page.setViewportSize({ width, height })
      await expect(monthly).toBeVisible()
      expect(await cut(monthly), `${width} px`).toBe(false)
    }
    // O nome some de vez ou aparece com "…" e o " · " depois dele: nunca um pedaço de letra grudado
    // na parcela ("lParcela 5 de 12") nem o "…" comendo o separador ("Magazine…Parcela").
    const nameOf = (title: string, name: string) =>
      rowOf(page, title)
        .getByText(name, { exact: true })
        .evaluate((el) => {
          const wrapper = el.parentElement!
          const line = wrapper.parentElement!
          const sep = wrapper.lastElementChild!
          return {
            hidden: wrapper.getBoundingClientRect().top >= line.getBoundingClientRect().bottom - 0.5,
            width: el.getBoundingClientRect().width,
            sep: sep !== el && sep.textContent === ' · ',
          }
        })
    for (let width = 320; width <= 400; width += 2) {
      await page.setViewportSize({ width, height: 800 })
      const name = await nameOf('Celular em 12x', 'Magazine Luiza')
      expect(name.sep, `${width} px`).toBe(true)
      if (!name.hidden) expect(name.width, `${width} px`).toBeGreaterThanOrEqual(20)
      expect(await cut(detail), `${width} px`).toBe(false)
    }
    await page.setViewportSize({ width: 1093, height: 614 })
    const long = await nameOf('Luz', 'Companhia Estadual de Distribuição de Energia Elétrica do Rio Grande do Sul')
    expect(long).toMatchObject({ hidden: false, sep: true })
  })

  test('celular (320 px) com um valor na casa dos bilhões: o "Pagar" fica inteiro dentro do cartão', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openReminders(page, withReminders([{ kind: 'expense', title: 'Imóvel', amount: 9_999_999_999_999, repeat: 'once', dueDate: addDays(TODAY, 5) }]))
    const row = rowOf(page, 'Imóvel')
    const pay = row.getByRole('button', { name: 'Pagar: Imóvel' })
    await expect(pay).toBeVisible()
    await expect(row).toContainText(/R\$\s99\.999\.999\.999,99/)
    // Antes, o botão saía do cartão e da tela
    const [button, box] = await Promise.all([pay.boundingBox(), row.boundingBox()])
    expect(button!.x + button!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5)
    expect(button!.x + button!.width).toBeLessThanOrEqual(320)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })

  test('"Ocultar valores" ligado em outra aba esconde também o erro que já estava na folha', async ({ page, context }) => {
    let data = withReminders([{ kind: 'income', title: 'Ana me deve', amount: 60000, repeat: 'once' }])
    data = { ...data, reminders: data.reminders.map((r) => ({ ...r, paidAmount: 20000 })) }
    await openReminders(page, data)
    await rowOf(page, 'Ana me deve').getByRole('button', { name: /^Ana me deve/ }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#reminder-amount').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('15000')
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click()
    await expect(sheet.getByRole('alert').first()).toContainText(/R\$\s200,00/)
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/reminders')
    await other.getByRole('button', { name: 'Ocultar valores' }).click()
    await other.close()
    // Antes, a dica mudava para ••••• e o erro continuava com "R$ 200,00"
    await expect(sheet).toContainText('Já foram ••••• por partes.')
    await expect(sheet.getByRole('alert').first()).toContainText('•••••')
    await expect(sheet).not.toContainText('200,00')
  })

  test('no teto de 2.000 lembretes, o "Desfazer" da exclusão diz o limite', async ({ page }) => {
    const many: ReminderInput[] = []
    for (let i = 0; i < LIMITS.reminders; i++) many.push({ kind: 'expense', title: `Conta ${i}`, repeat: 'once' })
    await openReminders(page, withReminders(many))
    const menu = page.getByTestId('reminder-row').first().getByRole('button', { name: /^Mais opções de / })
    const name = (await menu.getAttribute('aria-label'))!.replace('Mais opções de ', '')
    await menu.click()
    await page.getByRole('menuitem', { name: 'Excluir' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(toast(page, `Lembrete excluído: ${name}`)).toBeVisible()
    await page.getByRole('button', { name: 'Novo lembrete' }).first().click()
    await page.getByRole('dialog').locator('#reminder-title').fill('Outra conta')
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Antes: "Não deu para desfazer: o lembrete mudou depois."
    await toast(page, `Lembrete excluído: ${name}`).getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, /O cofre chegou ao limite de 2\.000 lembretes\./)).toBeVisible()
  })


  test('"Apagar tudo" conta e apaga os lembretes; "Desfazer" devolve', async ({ page }) => {
    await createVault(page, { data: withReminders([{ kind: 'expense', title: 'IPVA', amount: 98000, repeat: 'once', dueDate: addDays(TODAY, 30) }]) })
    await page.goto('/#/settings')
    await expect(page.getByText(/nenhum relatório salvo · 1 lembrete/)).toBeVisible()
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('1 lembrete')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(toast(page, 'Dados apagados')).toBeVisible()
    await toast(page, 'Dados apagados').getByRole('button', { name: 'Desfazer' }).click()
    await page.goto('/#/reminders')
    await expect(rowOf(page, 'IPVA')).toBeVisible()
  })

  test('contraste e celular: avisos legíveis nos dois temas e nada passa da tela', async ({ page }) => {
    const data = withReminders([
      { kind: 'expense', title: 'Academia com um nome bem comprido para testar o corte', counterparty: 'Smart Fit', amount: 11990, repeat: 'monthly', dueDate: addDays(TODAY, -2) },
      { kind: 'income', title: 'Aluguel da vaga', amount: 25000, repeat: 'monthly', dueDate: TODAY },
    ])
    await openReminders(page, data)
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.classList.remove('dark', 'light') || document.documentElement.classList.add(t), theme)
      for (const locator of [
        page.getByTestId('nav-reminders-badge'),
        rowOf(page, 'Academia').getByText('Atrasado há 2 dias').last(),
        rowOf(page, 'Aluguel da vaga').getByText('Vence hoje').last(),
        group(page, 'overdue').getByRole('heading'),
      ]) {
        expect(await contrastRatio(locator), `${theme}: ${await locator.textContent()}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(rowOf(page, 'Academia').getByRole('button', { name: /^Pagar/ }).last()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const main = page.locator('#main')
    expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
})
