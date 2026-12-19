// Ocultar valores, Minha conta, Trocar de cofre e Sair: sair grava antes (e, sem conexão,
// pergunta em vez de perder); sair em outra aba tranca esta com o aviso certo; e-mail novo na tela
// de entrada; nada de valor com "Ocultar valores"; remover o e-mail de envio pede confirmação; o
// código de recuperação novo não se perde; a espera depois de várias senhas erradas; o e-mail para
// envio aponta o erro no campo certo; outra janela não é desfeita; celular, contraste e leitores de
// tela.

import type { Page } from '@playwright/test'
import { saveTransaction } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import type { DataState } from '../../src/data/types'
import { contrastRatio, createVault, EMAIL, expect, mockApi, PASSWORD, SLOW_CRYPTO, test, TODAY } from './fixtures'

const H = { 'X-App-Request': '1' }

async function openMenu(page: Page) {
  await page.getByRole('button', { name: 'Conta e cofre' }).click()
}

async function savedTransactions(page: Page): Promise<number> {
  const resp = await page.request.get('/api/vault/data')
  return ((await resp.json()) as { data: DataState }).data.transactions.length
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('sair sem conexão pergunta antes de perder; com a conexão de volta, grava e sai', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/settings')
  // O Lume para de responder às gravações.
  await page.route('**/api/vault/changes', (route) => route.abort())
  await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Carregar dados de exemplo' }).click()
  await expect(page.getByText('Sem conexão com o Lume').first()).toBeVisible()

  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Há alterações não salvas')
  await dialog.getByRole('button', { name: 'Ficar e esperar' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible()

  // A conexão volta: as alterações são gravadas, e sair funciona sem perguntar.
  await page.unroute('**/api/vault/changes')
  await expect(page.getByText('Salvo no cofre', { exact: true })).toBeVisible({ timeout: 20_000 })
  expect(await savedTransactions(page)).toBeGreaterThan(50)
  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await expect(page.getByText('Você saiu do cofre.')).toBeVisible()
  expect((await page.request.get('/api/vault/data')).status()).toBe(401)
})

test('sair logo depois de uma alteração grava antes de fechar', async ({ page }) => {
  const { vault } = await createVault(page)
  await page.goto('/#/settings')
  // Gravação lenta: o clique em "Sair" chega antes de o cofre responder.
  await page.route('**/api/vault/changes', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Carregar dados de exemplo' }).click()
  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Trocar de cofre' }).click()
  await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
  // Trocar de cofre não repete o título num aviso.
  await expect(page.getByText('Escolha o cofre que quer abrir.')).toHaveCount(0)
  // O que estava sendo gravado está no cofre.
  const login = await page.request.post(`/api/vaults/${vault.id}/session`, { headers: H, data: { email: 'maria@example.com', password: PASSWORD } })
  expect(login.status()).toBe(200)
  expect(await savedTransactions(page)).toBeGreaterThan(50)
})

test('sair em outra aba: esta tranca com o aviso certo e volta ao mesmo cofre', async ({ page, context }) => {
  const { vault } = await createVault(page)
  await page.goto('/#/')
  const other = await context.newPage()
  await mockApi(other)
  await other.goto('/#/banks')
  await expect(other.getByRole('heading', { name: 'Bancos' })).toBeVisible()

  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await expect(page.getByText('Você saiu do cofre.')).toBeVisible()
  // A mensagem diz que a pessoa saiu, e não que outra janela abriu outro cofre.
  await expect(other.getByText('Você saiu deste cofre em outra janela.', { exact: false })).toBeVisible()
  await expect(other.getByRole('heading', { name: vault.name })).toBeVisible()
  await other.getByLabel('E-mail').fill('maria@example.com')
  await other.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await other.keyboard.press('Enter')
  await expect(other.getByRole('heading', { name: 'Bancos' })).toBeVisible()
})

test('trocar o e-mail: a tela de entrada já sugere o e-mail novo', async ({ page }) => {
  const { vault } = await createVault(page)
  await page.goto('/#/account')
  const email = `novo-${Date.now()}@example.com`
  await page.locator('#acc-email').fill(email)
  await page.getByRole('button', { name: 'Salvar perfil' }).click()
  await page.locator('#acc-pass').fill(PASSWORD)
  await page.getByRole('button', { name: 'Salvar perfil' }).click()
  await expect(page.getByText('Perfil salvo')).toBeVisible()

  await openMenu(page)
  await expect(page.getByRole('menu')).toContainText(`Cofre: ${vault.name}`)
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  // Vem o e-mail novo.
  await expect(page.getByLabel('E-mail')).toHaveValue(email)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Conta e cofre' })).toBeVisible()
})

test('ocultar valores: nenhum valor nem percentual na tela; o botão diz o que faz', async ({ page }) => {
  // Uma receita hoje garante o "Você guardou x% do que entrou" em qualquer dia do mês.
  let data = createSampleData(TODAY)
  const salary = data.categories.find((c) => c.nameKey === 'salary')!.id
  ;[data] = saveTransaction(data, { kind: 'income', amount: 300000, date: TODAY, bankId: data.banks[0].id, categoryId: salary, counterparty: 'Extra' })
  await createVault(page, { data })
  await page.goto('/#/')
  const toggle = page.getByRole('button', { name: 'Ocultar valores' })
  await expect(toggle).not.toHaveAttribute('aria-pressed', /.*/)
  await toggle.click()
  await expect(page.getByRole('button', { name: 'Mostrar valores' })).toBeVisible()
  await expect(page.getByText(/^Você guardou ••••• do que entrou$/)).toBeVisible()
  for (const path of ['/', '/transactions', '/cards', '/reminders', '/investments', '/banks', '/categories', '/reports', '/reports?tab=evolution', '/reports?tab=investments']) {
    await page.goto(`/#${path}`)
    await expect(page.locator('#main h1')).toBeVisible()
    // Cotações e notícias são públicas: ficam de fora da conferência.
    const text = await page.locator('#main').evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement
      copy.querySelectorAll('[aria-labelledby="market-title"], [aria-busy]').forEach((n) => n.remove())
      return copy.innerText
    })
    expect(text, path).not.toMatch(/R\$\s?-?\d|\d\s?%/)
  }
  await page.keyboard.press('h')
  await expect(page.getByRole('button', { name: 'Ocultar valores' })).toBeVisible()
  // Só o que está à vista: a tabela larga de Relatórios tem uma versão em lista para telas
  // estreitas, escondida aqui.
  await expect(page.locator('#main').getByText(/R\$\s?\d/).filter({ visible: true }).first()).toBeVisible()
})

test('minha conta: contagem do cofre, nome repetido, Esc desiste e remover e-mail pede confirmação', async ({ page }) => {
  const stamp = Date.now() % 1_000_000
  const taken = `Casa ${stamp}`
  await createVault(page, { name: taken, email: 'casa@example.com' })
  const { vault } = await createVault(page)
  const mail = await page.request.put('/api/account/mail', {
    headers: H,
    data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
  })
  expect(mail.status()).toBe(200)
  await page.goto('/#/account')

  await expect(page.getByText('19 bancos · 24 categorias · nenhum lançamento · nenhuma transferência · nenhuma operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão', { exact: false })).toBeVisible()

  const name = page.locator('#vault-name')
  await name.fill(taken.toUpperCase())
  await name.press('Enter')
  await expect(page.getByText('Já existe um cofre com esse nome.')).toBeVisible()
  await expect(name).toHaveValue(vault.name)
  await name.fill('Rascunho')
  await name.press('Escape')
  await expect(name).toHaveValue(vault.name)
  await expect(page.getByText('Cofre renomeado')).toHaveCount(0)

  await page.getByRole('button', { name: 'Remover', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('esquece a senha de app guardada')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(/^Envia por /)).toBeVisible()
  await page.getByRole('button', { name: 'Remover', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remover' }).click()
  await expect(page.getByText('E-mail para envio removido')).toBeVisible()
  await expect(page.getByText('Não configurado')).toBeVisible()
})

test.describe('Minha conta: senha, recuperação e e-mail para envio', () => {


  async function openAccount(page: Page) {
    await page.goto('/#/account')
    await expect(page.getByRole('heading', { name: 'Minha conta' })).toBeVisible()
  }

  async function newCode(page: Page): Promise<string> {
    await page.getByRole('button', { name: 'Gerar novo código' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('Senha atual').fill(PASSWORD)
    await sheet.getByRole('button', { name: 'Gerar', exact: true }).click()
    const code = sheet.getByRole('group', { name: 'Código de recuperação', exact: true })
    await expect(code).toBeVisible()
    return (await code.textContent())!.replace(/\s/g, '')
  }

  // ---------------------------------------------------------------- código de recuperação

  test('código novo: fechar a folha pergunta antes, e a confirmação que falha não some com o código', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    const code = await newCode(page)
    const sheet = page.getByRole('dialog')
    // A folha não repete o título do cartão ("Guarde seu código…").
    await expect(sheet.getByRole('heading', { name: 'Código de recuperação', exact: true })).toBeVisible()

    // O código anterior já não vale: Esc pergunta antes de fechar.
    await page.keyboard.press('Escape')
    const ask = page.getByRole('alertdialog')
    await expect(ask).toHaveAccessibleName('Fechar sem guardar o código?')
    await expect(ask).toHaveAccessibleDescription(/O código anterior já deixou de valer/)
    await ask.getByRole('button', { name: 'Voltar ao código' }).click()
    await expect(ask).toHaveCount(0)
    await expect(sheet.getByRole('group', { name: 'Código de recuperação', exact: true })).toHaveText(new RegExp(code.split('-').join('\\s*-\\s*')))

    // A confirmação não chega ao servidor: o erro aparece e o código continua na tela.
    await page.route('**/api/account/recovery-code/confirm', (route) => route.abort())
    await sheet.getByRole('checkbox', { name: 'Guardei o código em lugar seguro' }).check()
    await sheet.getByRole('button', { name: 'Pronto' }).click()
    await expect(sheet.getByRole('alert')).toHaveText('O Lume não está respondendo')
    await expect(sheet.getByRole('group', { name: 'Código de recuperação', exact: true })).toBeVisible()
    await page.unroute('**/api/account/recovery-code/confirm')
    await sheet.getByRole('button', { name: 'Pronto' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(/^Guardado\. Gerado em/)).toBeVisible()

    // Fechar mesmo assim: o aviso diz que falta guardar.
    await newCode(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Fechar mesmo assim' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Você ainda não confirmou que guardou o código. Gere um novo e guarde.')).toBeVisible()
  })

  test('várias senhas erradas: a tela diz quanto esperar, no campo da senha', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    await page.getByRole('button', { name: 'Gerar novo código' }).click()
    const field = page.getByRole('dialog').getByLabel('Senha atual')
    for (let i = 1; i <= 6; i++) {
      await field.fill(`senha errada ${i}`)
      await page.getByRole('button', { name: 'Gerar', exact: true }).click()
      await expect(field).toHaveAccessibleDescription('Senha atual incorreta.')
      await field.fill('')
    }
    await field.fill(PASSWORD)
    await page.getByRole('button', { name: 'Gerar', exact: true }).click()
    // Diz quanto falta, e não um erro genérico.
    await expect(field).toHaveAccessibleDescription(/^Muitas tentativas\. Tente de novo em \d+ s\.$/)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await page.getByRole('button', { name: 'Cancelar' }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    // A mesma espera vale para trocar a senha: a mensagem fica no campo da senha atual.
    await page.getByLabel('Senha atual', { exact: true }).fill(PASSWORD)
    await page.getByLabel('Nova senha', { exact: true }).fill('outra senha bem comprida')
    await page.getByLabel('Confirmar nova senha').fill('outra senha bem comprida')
    await page.getByRole('button', { name: 'Trocar senha' }).click()
    await expect(page.getByLabel('Senha atual', { exact: true })).toHaveAccessibleDescription(/^Muitas tentativas/)
    await expect(page.getByLabel('Senha atual', { exact: true })).toBeFocused()
  })

  // ---------------------------------------------------------------- e-mail para envio

  test('e-mail para envio: erro em cada campo, usuário que não é e-mail, remetente e teste com alterações', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    // Sem e-mail configurado, a cópia por e-mail fica indisponível.
    await expect(page.getByRole('switch', { name: 'Cópia por e-mail' })).toBeDisabled()

    await page.locator('#mail-provider').click()
    await page.getByRole('option', { name: 'Outro (SMTP)' }).click()
    await page.locator('#mail-host').fill('smtp://smtp.exemplo.com')
    await page.locator('#mail-port').fill('0')
    await page.locator('#mail-user').fill('apikey')
    await page.getByRole('button', { name: 'Salvar', exact: true }).click()
    // O servidor com "smtp://" é recusado; "apikey" vale como usuário.
    await expect(page.locator('#mail-host')).toBeFocused()
    await expect(page.locator('#mail-host')).toHaveAccessibleDescription(/^Use só o endereço do servidor/)
    await expect(page.locator('#mail-port')).toHaveAccessibleDescription('Use uma porta de 1 a 65535.')
    await expect(page.locator('#mail-pass')).toHaveAccessibleDescription('Digite a senha de app.')
    await expect(page.locator('#mail-user')).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#mail-user')).toHaveAccessibleDescription(/os arquivos saem com maria@example\.com como remetente/)

    await page.locator('#mail-host').fill('SMTP.Exemplo.com')
    await page.locator('#mail-port').fill('2525')
    await page.locator('#mail-security').click()
    await page.getByRole('option', { name: 'Nenhuma (só localhost)' }).click()
    await page.locator('#mail-pass').fill('senha-de-app')
    await page.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.locator('#mail-security')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#mail-security-err')).toHaveText(/^Sem criptografia, só um servidor neste computador/)
    await page.locator('#mail-security').click()
    await page.getByRole('option', { name: 'SSL/TLS' }).click()
    // Remetente: 60 caracteres, como o servidor guarda.
    await page.locator('#mail-from').fill('R'.repeat(100))
    await expect(page.locator('#mail-from')).toHaveValue('R'.repeat(60))
    await page.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(page.getByText('E-mail para envio salvo')).toBeVisible()
    // A tela mostra o que ficou salvo (o endereço do servidor em minúsculas).
    await expect(page.locator('#mail-host')).toHaveValue('smtp.exemplo.com')
    const saved = (await (await page.request.get('/api/account', { headers: H })).json()) as { mail: Record<string, unknown> }
    expect(saved.mail).toMatchObject({ provider: 'custom', host: 'smtp.exemplo.com', port: 2525, security: 'ssl', username: 'apikey', fromName: 'R'.repeat(60), hasPassword: true })

    // Com alterações na tela, o teste mandaria pela configuração antiga: fica indisponível até salvar.
    const testButton = page.getByRole('button', { name: 'Enviar teste' })
    await expect(testButton).toBeEnabled()
    await expect(page.getByRole('switch', { name: 'Cópia por e-mail' })).toBeEnabled()
    await page.locator('#mail-port').fill('465')
    await expect(testButton).toBeDisabled()
    await expect(testButton).toHaveAccessibleDescription('Salve as alterações para enviar um teste.')
    await page.locator('#mail-port').fill('2525')
    await expect(testButton).toBeEnabled()
  })

  // ---------------------------------------------------------------- duas janelas

  test('outra janela mudou o perfil: esta mostra o novo e salvar não desfaz', async ({ page, context }) => {
    await createVault(page)
    await openAccount(page)
    await expect(page.locator('#acc-first')).toHaveValue('Maria')
    const other = await context.newPage()
    const resp = await other.request.put('/api/account', { headers: H, data: { firstName: 'Bruna', lastName: 'Souza', email: 'maria@example.com' } })
    expect(resp.status()).toBe(200)
    await other.request.patch('/api/vault', { headers: H, data: { name: `Renomeado ${Date.now() % 100000}` } })
    await other.close()

    // Volta para esta janela: o campo mostra o nome novo, e salvar o sobrenome não o desfaz.
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('#acc-first')).toHaveValue('Bruna')
    await expect(page.locator('#vault-name')).toHaveValue(/^Renomeado /)
    await page.locator('#acc-last').fill('Silva')
    await page.getByRole('button', { name: 'Salvar perfil' }).click()
    await expect(page.getByText('Perfil salvo')).toBeVisible()
    const account = (await (await page.request.get('/api/account', { headers: H })).json()) as { firstName: string; lastName: string }
    expect([account.firstName, account.lastName]).toEqual(['Bruna', 'Silva'])
  })

  // ---------------------------------------------------------------- celular

  test('depois de cada ação o foco fica no lugar: perfil, senha, e-mail de envio e renomear', async ({ page }) => {
    // Antes, todas deixavam o foco no corpo da página: o Tab e o leitor de tela recomeçavam do alto.
    await createVault(page)
    const mail = await page.request.put('/api/account/mail', {
      headers: H,
      data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
    })
    expect(mail.status()).toBe(200)
    await openAccount(page)

    await page.locator('#acc-first').fill('Mariana')
    const saveProfile = page.getByRole('button', { name: 'Salvar perfil' })
    await saveProfile.click()
    await expect(page.getByText('Perfil salvo')).toBeVisible()
    await expect(saveProfile).toBeFocused()
    // Sem nada a salvar, continua indisponível (esmaecido), sem sair do lugar.
    await expect(saveProfile).toBeDisabled()

    await page.getByLabel('Senha atual', { exact: true }).fill(PASSWORD)
    await page.getByLabel('Nova senha', { exact: true }).fill('outra senha de teste')
    await page.getByLabel('Confirmar nova senha', { exact: true }).fill('outra senha de teste')
    const change = page.getByRole('button', { name: 'Trocar senha' })
    await change.click()
    await expect(page.getByText('Senha trocada')).toBeVisible(SLOW_CRYPTO)
    await expect(change).toBeFocused()

    const sendTest = page.getByRole('button', { name: 'Enviar teste' })
    await sendTest.click()
    await expect(page.locator('form').filter({ has: page.locator('#mail-pass') }).getByRole('alert')).toBeVisible({ timeout: 20_000 })
    await expect(sendTest).toBeFocused()

    await page.locator('#mail-from').fill('Maria')
    const saveMail = page.getByRole('button', { name: 'Salvar', exact: true })
    await saveMail.click()
    await expect(page.getByText('E-mail para envio salvo')).toBeVisible()
    await expect(saveMail).toBeFocused()

    // "Remover" some junto com o e-mail: o foco vai para "Salvar".
    await page.getByRole('button', { name: 'Remover', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remover' }).click()
    await expect(page.getByText('E-mail para envio removido')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remover', exact: true })).toHaveCount(0)
    await expect(saveMail).toBeFocused()

    // Enter renomeia e Esc desiste, sem tirar o foco do campo.
    const name = page.locator('#vault-name')
    await name.fill(`Renomeado ${Date.now() % 100000}`)
    await name.press('Enter')
    await expect(page.getByText('Cofre renomeado')).toBeVisible()
    await expect(name).toBeFocused()
    const renamed = await name.inputValue()
    await name.fill('Rascunho')
    await name.press('Escape')
    await expect(name).toHaveValue(renamed)
    await expect(name).toBeFocused()
  })

  test('remover o e-mail de envio logo depois de "Enviar teste": o foco fica no formulário', async ({ page }) => {
    await createVault(page)
    const mail = await page.request.put('/api/account/mail', {
      headers: H,
      data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
    })
    expect(mail.status()).toBe(200)
    await openAccount(page)
    const sendTest = page.getByRole('button', { name: 'Enviar teste' })
    await sendTest.click()
    await expect(page.locator('form').filter({ has: page.locator('#mail-pass') }).getByRole('alert')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Remover', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remover' }).click()
    await expect(page.getByText('E-mail para envio removido')).toBeVisible()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.waitForTimeout(600)
    // Antes, a pergunta devolvia o foco a "Enviar teste", desligado, e ele ia para o corpo da página.
    expect(await page.evaluate(() => document.activeElement?.closest('form')?.querySelector('#mail-pass') != null)).toBe(true)
  })

  test('outra janela trocou o e-mail: salvar o nome nesta não pede senha nem conta tentativa', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    // Outra janela troca o e-mail (com a senha); esta continua mostrando o antigo.
    const changed = await page.request.put('/api/account', {
      headers: H,
      data: { firstName: 'Maria', lastName: 'Souza', email: 'maria.nova@example.com', currentPassword: PASSWORD },
    })
    expect(changed.status()).toBe(200)
    await page.locator('#acc-first').fill('Mariana')
    await page.getByRole('button', { name: 'Salvar perfil' }).click()
    // Antes: "Senha atual incorreta." (o e-mail antigo ia como troca de e-mail sem senha, e contava
    // como tentativa errada), e o nome não era salvo.
    await expect(page.getByText('Perfil salvo')).toBeVisible()
    await expect(page.getByText('Senha atual incorreta.')).toHaveCount(0)
    const account = (await (await page.request.get('/api/account')).json()) as { firstName: string; email: string }
    expect([account.firstName, account.email]).toEqual(['Mariana', 'maria.nova@example.com'])
    await expect(page.locator('#acc-email')).toHaveValue('maria.nova@example.com')
  })

  test('perfil: o que se digita enquanto o anterior ainda grava continua no campo', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    await page.route('**/api/account', async (route) => {
      if (route.request().method() === 'PUT') await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fallback()
    })
    await page.locator('#acc-first').fill('Mariana')
    await page.getByRole('button', { name: 'Salvar perfil' }).click()
    await page.locator('#acc-first').fill('Mariana Clara')
    await expect(page.getByText('Perfil salvo')).toBeVisible()
    // Antes, o campo voltava para "Mariana" (o que foi gravado) e o texto novo sumia sem aviso.
    await expect(page.locator('#acc-first')).toHaveValue('Mariana Clara')
    await expect(page.getByRole('button', { name: 'Salvar perfil' })).toBeEnabled()
  })

  test('foto: avisa ao pôr e ao tirar, e o foco continua no botão da foto', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Adicionar foto' }).click()])
    await chooser.setFiles({ name: 'eu.png', mimeType: 'image/png', buffer: png })
    // Antes, nada dizia que a foto foi gravada, e o botão desabilitado enquanto gravava perdia o foco.
    await expect(page.getByText('Foto salva')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Trocar foto' })).toBeFocused()
    await page.getByRole('button', { name: 'Remover foto' }).click()
    await expect(page.getByText('Foto removida')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remover foto' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Adicionar foto' })).toBeFocused()
  })

  test('código novo: o foco vai para o título do código, dentro da folha', async ({ page }) => {
    await createVault(page)
    await openAccount(page)
    await newCode(page)
    // "Gerar" some quando o código aparece: o foco ia para fora da folha aberta (o corpo da página).
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Guarde seu código de recuperação' })).toBeFocused()
  })

  test('excluir com alteração ainda não gravada: grava antes; sem conseguir, avisa e não exclui', async ({ page }) => {
    const { vault } = await createVault(page)
    await page.goto('/#/settings')
    await page.route('**/api/vault/changes', (route) => route.abort())
    await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Carregar dados de exemplo' }).click()
    await expect(page.getByText('Sem conexão com o Lume').first()).toBeVisible()
    // Pelo endereço, sem recarregar (o que falta gravar está só nesta aba).
    await page.evaluate(() => (location.hash = '#/account'))
    await page.getByRole('button', { name: 'Excluir cofre' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByLabel('Senha', { exact: true }).fill(PASSWORD)
    await dialog.getByRole('button', { name: 'Excluir' }).click()
    // Antes, excluía na hora, e a cópia da lixeira ficava sem os dados de exemplo. O aviso é dele, e
    // não um erro no campo: a senha está certa.
    await expect(dialog.getByRole('alert')).toContainText('As últimas alterações ainda não foram gravadas no cofre')
    await expect(dialog.getByLabel('Senha', { exact: true })).not.toHaveAttribute('aria-invalid', 'true')
    const listed = (await (await page.request.get('/api/vaults')).json()) as { id: string }[]
    expect(listed.map((v) => v.id)).toContain(vault.id)

    // Com o Lume respondendo de novo, grava e só então exclui.
    const order: string[] = []
    page.on('response', (response) => {
      if (response.ok() && /\/api\/vault\/(changes|delete)$/.test(response.url())) order.push(new URL(response.url()).pathname)
    })
    await page.unroute('**/api/vault/changes')
    // Como o aviso pede: espera gravar e tenta de novo.
    await expect.poll(() => savedTransactions(page), { timeout: 30_000 }).toBeGreaterThan(0)
    await dialog.getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByText('Cofre excluído. Uma cópia de segurança foi guardada.')).toBeVisible()
    await expect.poll(() => order.at(-1)).toBe('/api/vault/delete')
    expect(order).toContain('/api/vault/changes')
  })

  test('sair e excluir: o endereço volta ao começo, o foco vai para o título e o aviso entra depois', async ({ page }) => {
    // Registra avisos (role=status) que já entram na página com o texto: alguns leitores de tela
    // não leem esses.
    await page.addInitScript(() => {
      const born: string[] = ((window as unknown as { __born: string[] }).__born = [])
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const node of change.addedNodes) {
            if (!(node instanceof Element)) continue
            const regions = [node, ...node.querySelectorAll('[role=status]')].filter((el) => el.getAttribute('role') === 'status')
            for (const region of regions) if (/Você saiu do cofre|Cofre excluído/.test(region.textContent ?? '')) born.push(region.textContent ?? '')
          }
      }).observe(document, { childList: true, subtree: true })
    })
    const { vault } = await createVault(page)
    await page.goto('/#/transactions?q=farm%C3%A1cia')
    await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible()
    await openMenu(page)
    await page.getByRole('menuitem', { name: 'Sair' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Você saiu do cofre.' })).toBeVisible()
    // A busca do cofre anterior não fica no endereço, e o próximo cofre não abre nela.
    expect(new URL(page.url()).hash).toBe('#/')
    await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeFocused()
    expect(await page.evaluate(() => (window as unknown as { __born: string[] }).__born)).toEqual([])

    await page.getByRole('button').filter({ hasText: vault.name }).click()
    await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
    await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await expect(page.locator('#main h1')).toContainText('Maria', SLOW_CRYPTO)
    expect(await page.evaluate((id) => localStorage.getItem(`lume.lastEmail.${id}`), vault.id)).toBe(EMAIL)

    await page.evaluate(() => (location.hash = '#/account?section=mail'))
    await page.getByRole('button', { name: 'Excluir cofre' }).click()
    await page.getByRole('alertdialog').getByLabel('Senha', { exact: true }).fill(PASSWORD)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Excluir' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Cofre excluído.' })).toBeVisible()
    expect(new URL(page.url()).hash).toBe('#/')
    // O e-mail de um cofre que não existe mais não fica no navegador.
    expect(await page.evaluate((id) => localStorage.getItem(`lume.lastEmail.${id}`), vault.id)).toBeNull()
    expect(await page.evaluate(() => (window as unknown as { __born: string[] }).__born)).toEqual([])
  })

  test('celular: nome e e-mail inteiros, "Salvar" na ponta e o aviso de excluir dentro da tela', async ({ page }) => {
    await createVault(page, { firstName: 'Maria Eduarda de Albuquerque', email: 'maria.eduarda.cavalcanti@exemplo-longo.com.br' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openAccount(page)
    // Os dois aparecem inteiros, sem reticências.
    for (const text of ['Maria Eduarda de Albuquerque Souza', 'maria.eduarda.cavalcanti@exemplo-longo.com.br']) {
      const el = page.locator('#main').getByText(text, { exact: true }).first()
      await expect(el).toBeVisible()
      expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth && getComputedStyle(e).textOverflow !== 'ellipsis'), text).toBe(true)
    }

    // Com o e-mail configurado, os botões não cabem numa linha: "Salvar" continua na ponta direita.
    await page.request.put('/api/account/mail', { headers: H, data: { provider: 'gmail', username: 'maria@gmail.com', password: 'abcd efgh ijkl mnop' } })
    await page.reload()
    const save = (await page.getByRole('button', { name: 'Salvar', exact: true }).boundingBox())!
    const sendTest = (await page.getByRole('button', { name: 'Enviar teste' }).boundingBox())!
    // "Salvar" fica na ponta direita, alinhado com "Enviar teste".
    expect(Math.abs(save.x + save.width - (sendTest.x + sendTest.width))).toBeLessThan(2)

    await page.getByRole('button', { name: 'Excluir cofre' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByLabel('Senha', { exact: true })).toBeVisible()
    // O texto do aviso é lido junto com o título.
    await expect(dialog).toHaveAccessibleDescription(/O cofre sai da lista/)
    await expect.poll(async () => {
      const panel = await dialog.getByRole('button', { name: 'Cancelar' }).evaluate((b) => b.closest('[id^="headlessui-dialog-panel"]')!.getBoundingClientRect().right)
      return panel
    }).toBeLessThanOrEqual(390 - 16)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  // ---------------------------------------------------------------- contraste

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): dica da foto e "Não configurado"`, async ({ page }) => {
      await createVault(page, { settings: { theme } })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openAccount(page)
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      // Textos secundários com contraste de pelo menos 4,5:1.
      await expect.poll(() => contrastRatio(page.getByText(/^JPG, PNG ou WebP/))).toBeGreaterThanOrEqual(4.5)
      await expect.poll(() => contrastRatio(page.getByText('Não configurado', { exact: true }))).toBeGreaterThanOrEqual(4.5)
    })
  }
})
