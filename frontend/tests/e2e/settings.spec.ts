// Configurações: o aviso de cada troca diz o que sai e o que entra; desfazer a restauração volta
// também idioma, tema e moeda (mesmo com outra troca no meio); o servidor guarda uma cópia do
// cofre antes de trocar tudo (e, sem a cópia, nada muda); backup antigo com relatório apontando
// para o que não existe; duas janelas; celular, atalhos, contraste e o Sobre.

import type { Page } from '@playwright/test'
import { APP_VERSION } from '../../src/app/version'
import { createBackup } from '../../src/data/backup'
import { createSeedData, saveInvestment, saveReport, saveTransaction, setPrimaryBank, type InvestmentInput } from '../../src/data/model'
import { saveReminder } from '../../src/data/reminders'
import { saveTransfer } from '../../src/data/transfers'
import { createSampleData } from '../../src/data/sample'
import type { DataState } from '../../src/data/types'
import { contrastRatio, createVault, expect, mockApi, test, TODAY } from './fixtures'

/** Cofre com 2 lançamentos e 1 operação de investimento. */
function smallVault(): DataState {
  let s = createSeedData()
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  ;[s] = saveTransaction(s, { kind: 'income', amount: 500000, date: TODAY, bankId: bank('Nubank'), categoryId: cat('salary'), counterparty: 'Empresa' })
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 12000, date: TODAY, bankId: bank('Nubank'), categoryId: cat('groceries'), counterparty: 'Zaffari' })
  ;[s] = saveInvestment(s, {
    operation: 'contribution',
    type: 'stock',
    asset: 'PETR4',
    amount: 100000,
    quantity: 100,
    unitPrice: 1000,
    date: TODAY,
    bankId: bank('XP Investimentos'),
  } as InvestmentInput)
  return s
}

async function copies(page: Page): Promise<{ count: number; latest: { reason: string } | null }> {
  return (await page.request.get('/api/vault/backups')).json()
}

const stats = (page: Page) => page.locator('main').getByText(/^\d+ bancos? · /)

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('fechar o aviso rapidamente libera a tela e permite abrir outro', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/settings')
  const dialog = page.getByRole('alertdialog')
  const open = page.getByRole('button', { name: 'Carregar dados de exemplo' })

  // Dispara o clique assim que o aviso aparece, inclusive durante a animação de entrada.
  for (let i = 0; i < 3; i++) {
    await open.click()
    await expect(dialog).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Cancelar' }).dispatchEvent('click')
    await expect(dialog).toHaveCount(0)
  }

  await open.click()
  await expect(dialog).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Carregar dados de exemplo' }).dispatchEvent('click')
  await expect(page.getByText('Dados de exemplo carregados')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  await expect(dialog).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
})

test.describe('restaurar', () => {
  test.use({ timezoneId: 'America/Sao_Paulo' })

  test('o aviso diz o que sai e o que entra; desfazer volta os dados e o idioma', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await page.goto('/#/settings')
    await expect(stats(page)).toHaveText('19 bancos · 24 categorias · 2 lançamentos · nenhuma transferência · 1 operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão')
    const before = (await copies(page)).count

    const sample = createSampleData(TODAY)
    // Feito às 23h30 de Brasília: em Greenwich já é dia 21.
    const file = createBackup(
      sample,
      { language: 'en', currency: 'USD', theme: 'light', hideValues: false, onboardingDone: true, emailCopies: false },
      new Date('2026-11-21T02:30:00.000Z'),
    )
    await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('20 de nov. de 2026, 23:30')
    await expect(dialog).toContainText('(2 lançamentos e 1 operação de investimento)')
    // O que entra: cada tipo que o backup tem (aqui, o exemplo tem lançamentos, transferências,
    // operações, lembretes e um cartão).
    await expect(dialog).toContainText(`(${sample.transactions.length} lançamentos, ${sample.transfers.length} transferências, ${sample.investments.length} operações de investimento, ${sample.reminders.length} lembretes e ${sample.cards.length} cartão)`)
    await expect(dialog).toContainText('junto com idioma, tema e moeda')
    await dialog.getByRole('button', { name: 'Restaurar backup' }).click()

    // O backup trouxe o inglês e o dólar. O aviso com "Desfazer" é o do momento da confirmação.
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await expect(page.locator('#set-currency')).toContainText('US dollar')
    await page.getByRole('button', { name: 'Desfazer' }).click()
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible()
    await expect(stats(page)).toHaveText('19 bancos · 24 categorias · 2 lançamentos · nenhuma transferência · 1 operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão')
    await expect(page.locator('#set-currency')).toContainText('Real brasileiro')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.getByText('Salvo no cofre')).toBeVisible()
    // Antes de trocar tudo, o servidor guardou uma cópia do cofre; e outra antes de desfazer
    // (o que mudar depois da troca não se perde).
    await expect.poll(async () => (await copies(page)).count).toBe(before + 2)
    expect((await copies(page)).latest?.reason).toBe('before-restore')
    // Gravado no cofre: recarregando, continua como antes da restauração.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible()
    await expect(stats(page)).toContainText('2 lançamentos')
  })
})

test('apagar tudo: o aviso conta o que sai, o cofre ganha uma cópia e o vazio não pede backup', async ({ page }) => {
  await createVault(page, { data: smallVault() })
  await page.goto('/#/settings')
  const before = (await copies(page)).count

  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  let dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Serão apagados 2 lançamentos, nenhuma transferência, 1 operação de investimento, nenhum relatório salvo, nenhum lembrete e nenhum cartão.')
  await expect(dialog.getByRole('button', { name: 'Fazer backup' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Apagar tudo' }).click()
  await expect(page.getByText('Dados apagados')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(stats(page)).toHaveText('19 bancos · 24 categorias · nenhum lançamento · nenhuma transferência · nenhuma operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão')
  await expect.poll(async () => (await copies(page)).latest?.reason).toBe('before-reset')
  expect((await copies(page)).count).toBe(before + 1)
  await expect(page.getByTestId('vault-copies')).toContainText(`${before + 1} cópia`)

  // Com o cofre vazio, o aviso diz isso e não oferece backup; o exemplo não é tratado como perigoso.
  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Não há lançamentos, transferências, investimentos, relatórios salvos, lembretes nem cartões.')
  await expect(dialog.getByRole('button', { name: 'Fazer backup' })).toHaveCount(0)
  // O aviso termina de abrir antes do clique: fechado no meio da animação de entrada, ele ficava aberto.
  await expect(page.locator('[data-enter]')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
  await expect(page.getByRole('alertdialog')).toContainText('para você conhecer o Lume')
  await expect(page.getByRole('alertdialog')).not.toContainText('serão trocados')
})

test('sem a cópia do cofre, nada é apagado', async ({ page }) => {
  await createVault(page, { data: smallVault() })
  await page.goto('/#/settings')
  // O servidor não consegue guardar a cópia (disco cheio, por exemplo).
  await page.route('**/api/vault/changes', (route) =>
    route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'Não deu para guardar uma cópia do cofre antes de trocar os dados.' } } }),
  )
  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
  // O aviso diz o que faltou; antes, o genérico "Não deu para salvar a última alteração", junto
  // com "Dados apagados" e um "Desfazer" que dizia que tudo tinha voltado.
  await expect(page.getByText('O Lume não conseguiu guardar uma cópia do cofre antes de trocar os dados (sem espaço no disco ou o arquivo em uso por outro programa). Nada foi trocado.')).toBeVisible()
  await expect(page.getByText('Dados apagados')).toHaveCount(0)
  await expect(stats(page)).toContainText('2 lançamentos · nenhuma transferência · 1 operação de investimento')
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: DataState }
  expect(saved.data.transactions).toHaveLength(2)
})

test('celular: tema na largura toda, nada passando da tela; atalho de salvar do sistema', async ({ page }) => {
  await createVault(page, { data: smallVault() })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible()
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
  const theme = await page.getByRole('radiogroup', { name: 'Tema' }).boundingBox()
  expect(theme!.width).toBeGreaterThan(300)
  // O texto de Minha conta não é cortado no celular.
  const hint = page.getByText('Minha conta · Nome, foto, e-mail e senha de acesso')
  expect(await hint.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  // Navegador de teste no Linux: Ctrl + Enter (no Mac aparece ⌘ Enter).
  await expect(page.getByText('Ctrl + Enter', { exact: true })).toBeVisible()
  await expect(page.getByText('Salvar o formulário aberto')).toBeVisible()
  // Arquivo que não é JSON.
  await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{nada') })
  await expect(page.getByText('Esse arquivo não é um JSON válido.')).toBeVisible()
})

test('sobre: versão 1.0 e link para o código aberto, numa aba nova e sem passar a origem', async ({ page }) => {
  await createVault(page, { data: smallVault() })
  await page.goto('/#/settings')
  await expect(page.locator('main').getByText(`Versão ${APP_VERSION}`)).toBeVisible()
  const link = page.getByRole('link', { name: /Código aberto, licença AGPL-3\.0/ })
  await expect(link).toHaveAttribute('href', 'https://github.com/guilhermehenn/lume')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
})

test.describe('Configurações: desfazer, backups antigos e duas janelas', () => {

  /** Cofre com 2 lançamentos e um relatório salvo. */
  function smallVault(): DataState {
    let s = createSeedData()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    ;[s] = saveTransaction(s, { kind: 'income', amount: 500000, date: TODAY, bankId: bank, categoryId: cat('salary'), counterparty: 'Empresa' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 12000, date: TODAY, bankId: bank, categoryId: cat('groceries'), counterparty: 'Zaffari' })
    ;[s] = saveReport(s, { name: 'Mercado', filters: { kinds: ['expense'], categoryIds: [cat('groceries')], bankIds: [] }, groupBy: 'month' })
    return s
  }

  async function api(page: Page): Promise<{ data: DataState; settings: Record<string, unknown> }> {
    const data = ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
    const settings = ((await (await page.request.get('/api/session')).json()) as { settings: Record<string, unknown> }).settings
    return { data, settings }
  }

  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })

  async function confirm(page: Page, row: string, button = row) {
    await page.getByRole('button', { name: row }).first().click()
    await page.getByRole('alertdialog').getByRole('button', { name: button }).click()
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' })).toHaveCount(0)
  }

  // ---------------------------------------------------------------- "Desfazer"

  test('o "Desfazer" de cada troca volta a ela, mesmo com outra troca depois', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await page.goto('/#/settings')
    await expect(stats(page)).toContainText('2 lançamentos')
    await confirm(page, 'Apagar tudo')
    await expect(stats(page)).toContainText('nenhum lançamento')
    // Outra troca logo depois (apagar de novo, já vazio: rápido, dentro dos 10 s do primeiro aviso).
    await confirm(page, 'Apagar tudo')
    await expect(toast(page, 'Dados apagados')).toHaveCount(2)
    // O "Desfazer" do primeiro aviso volta à troca dele (e não à última, do vazio para o vazio):
    // os dados voltam.
    await toast(page, 'Dados apagados').first().getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Tudo voltou ao que era antes.')).toBeVisible()
    await expect(stats(page)).toHaveText('19 bancos · 24 categorias · 2 lançamentos · nenhuma transferência · nenhuma operação de investimento · 1 relatório salvo · nenhum lembrete · nenhum cartão')
    await expect.poll(async () => {
      const { data } = await api(page)
      return [data.transactions.map((t) => t.counterparty).sort(), data.reports.map((r) => r.name)]
    }).toEqual([['Empresa', 'Zaffari'], ['Mercado']])
    await page.reload()
    await expect(stats(page)).toContainText('2 lançamentos')
  })

  // ---------------------------------------------------------------- falha ao restaurar

  test('restaurar sem a cópia do cofre: nada muda, nem o idioma e a moeda do backup', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await page.goto('/#/settings')
    await expect(stats(page)).toContainText('2 lançamentos')
    await page.route('**/api/vault/changes', (route) =>
      route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'Não deu para guardar uma cópia do cofre antes de trocar os dados.' } } }),
    )
    const file = createBackup(createSampleData(TODAY), { language: 'en', currency: 'USD', theme: 'light', hideValues: true, onboardingDone: true, emailCopies: false })
    await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restaurar backup' }).click()
    await expect(page.getByText('O Lume não conseguiu guardar uma cópia do cofre antes de trocar os dados (sem espaço no disco ou o arquivo em uso por outro programa). Nada foi trocado.')).toBeVisible()
    await expect(page.getByText('Backup restaurado')).toHaveCount(0)
    await expect(stats(page)).toContainText('2 lançamentos')
    // Voltam também o idioma, a moeda, o tema e "Ocultar valores".
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible()
    await expect(page.locator('#set-currency')).toContainText('Real brasileiro')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.getByRole('switch', { name: 'Ocultar valores' })).not.toBeChecked()
    const { data, settings } = await api(page)
    expect(data.transactions).toHaveLength(2)
    expect([settings.language, settings.currency]).toEqual(['pt', 'BRL'])
  })

  // ---------------------------------------------------------------- backup antigo

  test('backup antigo com relatório filtrando uma categoria que não existe: volta sem ela', async ({ page }) => {
    await createVault(page, { data: createSeedData() })
    await page.goto('/#/settings')
    const old = smallVault()
    const groceries = old.categories.find((c) => c.nameKey === 'groceries')!.id
    old.reports = old.reports.map((r) => ({ ...r, filters: { ...r.filters, categoryIds: [groceries, 'categoria-que-sumiu'] } }))
    const file = createBackup(old, { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false })
    await page.locator('input[type=file]').setInputFiles({ name: 'antigo.json', mimeType: 'application/json', buffer: Buffer.from(file) })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restaurar backup' }).click()
    // O relatório não volta apontando para a categoria que não existe.
    await expect.poll(async () => (await api(page)).data.reports.map((r) => r.filters.categoryIds)).toEqual([[groceries]])
  })

  // ---------------------------------------------------------------- celular

  test('celular: os botões dos avisos não passam um por cima do outro', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/#/settings')
    for (const row of ['Carregar dados de exemplo', 'Restaurar backup', 'Apagar tudo']) {
      if (row === 'Restaurar backup') {
        const file = createBackup(createSampleData(TODAY), { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false })
        await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
      } else {
        await page.getByRole('button', { name: row }).first().click()
      }
      const dialog = page.getByRole('alertdialog')
      const buttons = dialog.getByRole('button', { name: new RegExp(`^(Cancelar|${row})$`) })
      await expect(buttons).toHaveCount(2)
      // "Carregar dados de exemplo" cabe no botão, sem passar por cima de "Cancelar".
      const fit = await buttons.evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth + 1))
      expect(fit, row).toEqual([true, true])
      const [a, b] = await buttons.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
      const overlap = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
      expect(overlap, row).toBe(false)
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toHaveCount(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  // ---------------------------------------------------------------- duas janelas

  test('duas janelas: idioma, moeda e "Ocultar valores" mudados numa chegam na outra', async ({ page, context }) => {
    await createVault(page, { data: smallVault() })
    await page.goto('/#/')
    await expect(page.getByText(/R\$\s5\.000,00/).first()).toBeVisible()
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/settings')
    await other.getByRole('switch', { name: 'Ocultar valores' }).click()
    await expect(page.getByText(/R\$\s5\.000,00/)).toHaveCount(0)
    await other.getByRole('button', { name: /^Idioma/ }).click()
    await other.getByRole('option', { name: 'English' }).click()
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/Início|Bom dia|Boa tarde|Boa noite/)
    await expect.poll(async () => (await api(page)).settings.language).toBe('en')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  })

  // ---------------------------------------------------------------- contraste e alvos

  for (const theme of ['dark', 'light'] as const) {
    test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}) e alvos no Sobre`, async ({ page }) => {
      await createVault(page, { data: smallVault(), settings: { theme } })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/#/settings')
      await expect(page.locator('html')).toHaveClass(new RegExp(theme))
      // Contraste de pelo menos 4,5:1.
      await expect.poll(() => contrastRatio(page.getByText(/^Cotações:/))).toBeGreaterThanOrEqual(4.5)
      const link = page.getByRole('link', { name: /GitHub/ })
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24)
    })
  }
})

test.describe('Configurações: backup, avisos de troca, celular, atalhos e "Ocultar valores"', () => {
  const toast = (page: Page, text: string | RegExp) => page.locator('[data-toaster] > div', { hasText: text })

  /** O que está gravado no cofre: dados e configurações. */
  async function api(page: Page): Promise<{ data: DataState; settings: Record<string, unknown> }> {
    const data = ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
    const settings = ((await (await page.request.get('/api/session')).json()) as { settings: Record<string, unknown> }).settings
    return { data, settings }
  }

  /** Abre Configurações já no cofre recém-criado (o endereço é o mesmo: recarrega). */
  async function openSettings(page: Page) {
    await page.goto('/#/settings')
    await page.reload()
    await expect(page.locator('#main h1')).toBeVisible()
  }

  // ---------------------------------------------------------------- Fazer backup

  test('Fazer backup com a sessão vencida: nenhum arquivo sai e a tela tranca, como em Exportar', async ({ page, context }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    await expect(stats(page)).toContainText('2 lançamentos')
    let files = 0
    page.on('download', () => files++)
    await context.clearCookies()
    await page.getByRole('button', { name: 'Fazer backup' }).click()
    // Antes, o cofre inteiro saía da memória sem passar pelo Lume.
    await expect(page.getByText('Sua sessão expirou')).toBeVisible()
    await page.waitForTimeout(500)
    expect(files).toBe(0)
  })

  test('clique duplo em Fazer backup baixa um arquivo só', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    const files: string[] = []
    page.on('download', (d) => files.push(d.suggestedFilename()))
    const first = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Fazer backup' }).dblclick()
    await first
    await page.waitForTimeout(800)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^lume-backup-\d{4}-\d{2}-\d{2}\.json$/)
  })

  // ---------------------------------------------------------------- avisos de troca

  test('restaurar: o aviso conta também transferências, lembretes e cartões; só o que existe', async ({ page }) => {
    // Cofre sem lançamento nem operação, mas com um lembrete: antes, "nenhum lançamento e nenhuma
    // operação de investimento", como se nada fosse sair.
    let s = createSeedData()
    ;[s] = saveReminder(s, { kind: 'expense', title: 'Aluguel', amount: 150000, repeat: 'monthly', dueDate: TODAY })
    await createVault(page, { data: s })
    await openSettings(page)
    const sample = createSampleData(TODAY)
    const file = createBackup(sample, { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false })
    await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Os dados de agora (1 lembrete) serão trocados')
    const parts = [
      `${sample.transactions.length} lançamentos`,
      `${sample.transfers.length} transferências`,
      `${sample.investments.length} operações de investimento`,
      `${sample.reminders.length} lembretes`,
      `${sample.cards.length} cartão`,
    ]
    expect(sample.reports).toHaveLength(0)
    await expect(dialog).toContainText(`(${parts.slice(0, -1).join(', ')} e ${parts.at(-1)})`)
  })

  test('dados de exemplo e apagar tudo num cofre só com o banco principal e o saldo inicial: o aviso diz que eles saem', async ({ page }) => {
    // As boas-vindas: banco principal com saldo inicial, nenhum lançamento.
    let s = createSeedData()
    const nubank = s.banks.find((b) => b.name === 'Nubank')!.id
    s = setPrimaryBank(s, nubank)
    s = { ...s, banks: s.banks.map((b) => (b.id === nubank ? { ...b, initialBalance: 500000 } : b)) }
    await createVault(page, { data: s })
    await openSettings(page)
    await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
    const dialog = page.getByRole('alertdialog')
    // Antes: "Seis meses de lançamentos fictícios entram no cofre…", com o botão azul.
    await expect(dialog).toContainText('Os dados de agora (os bancos e as categorias que você ajustou) serão trocados por seis meses de lançamentos fictícios.')
    await expect(dialog.getByRole('button', { name: 'Carregar dados de exemplo' })).toHaveClass(/bg-expense/)
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toHaveCount(0)
    // Apagar tudo oferece o backup antes: o saldo inicial e o banco principal vão embora.
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(dialog).toContainText('Bancos e categorias voltam ao padrão.')
    await expect(dialog.getByRole('button', { name: 'Fazer backup' })).toBeVisible()
  })

  test('"Desfazer" sem a cópia do cofre: o erro aparece, a troca continua e dá para tentar de novo', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    const done = toast(page, 'Dados apagados')
    await expect(stats(page)).toContainText('nenhum lançamento')
    // O disco enche entre a troca e o "Desfazer".
    let refuse = true
    await page.route('**/api/vault/changes', (route) =>
      refuse
        ? route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'Não deu para guardar uma cópia do cofre antes de trocar os dados.' } } })
        : route.fallback(),
    )
    await done.getByRole('button', { name: 'Desfazer' }).click()
    // Antes: "Tudo voltou ao que era antes.", com o cofre ainda vazio e sem como tentar de novo.
    await expect(page.getByText('O Lume não conseguiu guardar uma cópia do cofre antes de trocar os dados (sem espaço no disco ou o arquivo em uso por outro programa). Nada foi trocado.')).toBeVisible()
    await expect(page.getByText('Tudo voltou ao que era antes.')).toHaveCount(0)
    await expect(stats(page)).toContainText('nenhum lançamento')
    const again = toast(page, 'A troca continua no cofre.')
    refuse = false
    await again.getByRole('button', { name: 'Desfazer' }).click()
    await expect(toast(page, 'Tudo voltou ao que era antes.')).toBeVisible()
    await expect(stats(page)).toContainText('2 lançamentos')
    expect((await api(page)).data.transactions).toHaveLength(2)
  })

  test('duas trocas seguidas, só a segunda sem a cópia: a primeira, gravada, mantém o aviso com "Desfazer"', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    let calls = 0
    await page.route('**/api/vault/changes', async (route) => {
      calls++
      if (calls === 1) {
        // A primeira demora a responder (cofre grande), mas grava.
        const response = await route.fetch()
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.fulfill({ response })
      } else {
        await route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'Não deu para guardar uma cópia do cofre antes de trocar os dados.' } } })
      }
    })
    await page.getByRole('button', { name: 'Carregar dados de exemplo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Carregar dados de exemplo' }).click()
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(page.getByText('O Lume não conseguiu guardar uma cópia do cofre antes de trocar os dados (sem espaço no disco ou o arquivo em uso por outro programa). Nada foi trocado.')).toBeVisible()
    // Antes, a recusa da segunda levava também o aviso da primeira, que ficou gravada.
    await expect(toast(page, 'Dados de exemplo carregados').getByRole('button', { name: 'Desfazer' })).toBeVisible()
    await expect(page.getByText('Dados apagados')).toHaveCount(0)
    expect((await api(page)).data.transactions.length).toBeGreaterThan(2)
  })

  test('"Desfazer" recusado de uma restauração: os dados e o idioma do backup continuam juntos', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    const sample = createSampleData(TODAY)
    await page.locator('input[type=file]').setInputFiles({
      name: 'lume.json',
      mimeType: 'application/json',
      buffer: Buffer.from(createBackup(sample, { language: 'en', currency: 'USD', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false })),
    })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restaurar backup' }).click()
    const restored = toast(page, 'Backup restaurado')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    await page.route('**/api/vault/changes', (route) =>
      route.fulfill({ status: 503, json: { detail: { code: 'storage', message: 'x' } } }),
    )
    await restored.getByRole('button', { name: 'Desfazer' }).click()
    // Os avisos da troca ficam no idioma da hora da confirmação, como o "Backup restaurado".
    await expect(toast(page, 'A troca continua no cofre.')).toBeVisible()
    // Antes, o idioma e a moeda voltavam na hora (pt, R$), com os dados do backup ainda no cofre.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    const vault = await api(page)
    expect([vault.settings.language, vault.settings.currency]).toEqual(['en', 'USD'])
    expect(vault.data.transactions).toHaveLength(sample.transactions.length)
    // Com o disco de volta, o "Desfazer" do aviso volta os dois.
    await page.unroute('**/api/vault/changes')
    await toast(page, 'A troca continua no cofre.').getByRole('button', { name: 'Desfazer' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
    await expect.poll(async () => {
      const after = await api(page)
      return [after.data.transactions.length, after.settings.language, after.settings.currency]
    }).toEqual([2, 'pt', 'BRL'])
  })

  test('restaurar: o aviso cita só as configurações que o backup muda, também "Ocultar valores" e a cópia por e-mail', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    const dialog = page.getByRole('alertdialog')
    const pick = async (file: string) => {
      await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
      await expect(dialog.getByRole('button', { name: 'Restaurar backup' })).toBeVisible()
    }
    const cancel = async () => {
      await dialog.getByRole('button', { name: 'Cancelar' }).click()
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toHaveCount(0)
    }
    const sample = createSampleData(TODAY)
    // Backup sem configurações: antes, "junto com idioma, tema e moeda" mesmo assim.
    const bare = JSON.parse(createBackup(sample, { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false }))
    delete bare.settings
    await pick(JSON.stringify(bare))
    await expect(dialog).not.toContainText('junto com')
    await cancel()
    // As mesmas de agora: nada muda, nada a dizer.
    await pick(createBackup(sample, { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false }))
    await expect(dialog).not.toContainText('junto com')
    await cancel()
    // Ocultar valores e a cópia por e-mail também vêm do arquivo.
    await pick(createBackup(sample, { language: 'pt', currency: 'EUR', theme: 'dark', hideValues: true, onboardingDone: true, emailCopies: true }))
    await expect(dialog).toContainText('junto com moeda, “Ocultar valores” e a cópia por e-mail.')
    await cancel()
  })

  test('outra aba em Configurações: "Última cópia" acompanha a troca feita aqui', async ({ page, context }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/settings')
    await expect(other.locator('#main h1')).toBeVisible()
    const line = (p: Page) => p.getByText(/^Última cópia|^O cofre ainda não tem cópia/)
    const before = await line(other).innerText()
    await page.getByRole('button', { name: 'Apagar tudo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
    await expect(toast(page, 'Dados apagados')).toBeVisible()
    await expect(stats(other)).toContainText('nenhum lançamento')
    // Antes, a outra aba continuava na cópia de antes (ou em "ainda não tem cópia").
    await expect(line(other)).not.toHaveText(before)
    await expect(line(other)).toHaveText(await line(page).innerText())
  })

  test('duas abas mudando ao mesmo tempo: as duas e o cofre terminam iguais', async ({ page, context }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    const other = await context.newPage()
    await mockApi(other)
    await other.goto('/#/settings')
    await expect(other.locator('#main h1')).toBeVisible()
    // A outra aba fica ocupada (sem receber nada) e, no fim, escolhe o tema claro; enquanto isso,
    // esta oculta os valores. Antes, a mensagem da outra aba levava as configurações inteiras, com
    // os valores à vista: esta voltava a mostrá-los, e o cofre ficava com eles ocultos.
    const busy = other.evaluate(() => {
      const until = performance.now() + 1500
      while (performance.now() < until) {
        /* ocupada */
      }
      ;[...document.querySelectorAll<HTMLElement>('[role=radio]')].find((b) => b.textContent?.trim() === 'Claro')?.click()
    })
    await page.waitForTimeout(300)
    await page.keyboard.press('h')
    await busy
    for (const p of [page, other]) {
      await expect(p.locator('html')).toHaveClass(/light/)
      await expect(p.getByRole('switch', { name: 'Ocultar valores' })).toBeChecked()
    }
    await expect.poll(async () => {
      const { settings } = await api(page)
      return [settings.theme, settings.hideValues]
    }).toEqual(['light', true])
  })

  test('segurar a tecla H oculta uma vez só (as repetições do teclado não contam)', async ({ page }) => {
    await createVault(page, { data: smallVault() })
    await openSettings(page)
    let puts = 0
    page.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().endsWith('/api/vault/settings')) puts++
    })
    await page.keyboard.down('h')
    await page.evaluate(() => {
      for (let i = 0; i < 9; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', repeat: true, bubbles: true }))
    })
    await page.keyboard.up('h')
    // Antes, cada repetição trocava: com 10, os valores voltavam a aparecer.
    await expect(page.getByRole('switch', { name: 'Ocultar valores' })).toBeChecked()
    await expect.poll(async () => (await api(page)).settings.hideValues).toBe(true)
    expect(puts).toBe(1)
  })

  test('arquivo logo acima do limite: o aviso não repete o mesmo tamanho', async ({ page }) => {
    await createVault(page)
    await openSettings(page)
    // O arquivo é montado no próprio navegador: 256 MB e 1 byte.
    await page.evaluate((size) => {
      const input = document.querySelector('input[type=file]') as HTMLInputElement
      const files = new DataTransfer()
      files.items.add(new File([new Uint8Array(size)], 'grande.json', { type: 'application/json' }))
      input.files = files.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }, 256 * 1024 * 1024 + 1)
    // Antes: "Esse arquivo tem 256 MB, mais do que cabe num backup do Lume (256 MB)."
    await expect(page.getByText('Esse arquivo passa de 256 MB, o máximo de um backup do Lume. Nada foi alterado.')).toBeVisible()
  })

  // ---------------------------------------------------------------- celular, alto contraste e atalhos

  test('celular de 320 px: o idioma e a moeda escolhidos aparecem inteiros, nos três idiomas e nas três moedas', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    for (const language of ['pt', 'en', 'es']) {
      for (const currency of ['BRL', 'USD', 'EUR']) {
        await createVault(page, { settings: { language, currency } })
        await openSettings(page)
        for (const id of ['#set-language', '#set-currency']) {
          // Antes, "Português (…", "Real brasile…" e "Dólar estadounidens…" (sem o "US$").
          const cut = await page.locator(id).evaluate((el) => [...el.querySelectorAll('span')].some((span) => span.scrollWidth > span.clientWidth + 0.5))
          expect(cut, `${language} ${currency} ${id}`).toBe(false)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      }
    }
  })

  /**
   * Parte da chave que se vê: pixels da captura dela que se distinguem do fundo (o canto da
   * captura). As cores calculadas não bastam: no alto contraste o navegador troca as cores, mas
   * mantém a transparência, e um trilho invisível ainda "difere" do fundo no texto da cor.
   */
  async function visibleShare(page: Page, sw: ReturnType<Page['locator']>): Promise<number> {
    const png = (await sw.screenshot({ animations: 'disabled' })).toString('base64')
    const blank = await page.context().newPage()
    try {
      return await blank.evaluate(async (b64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
        const [r, g, b] = data
        let seen = 0
        for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) > 96) seen++
        return seen / (data.length / 4)
      }, png)
    } finally {
      await blank.close()
    }
  }

  test('alto contraste do Windows: a chave de "Ocultar valores" aparece, ligada e desligada, nos dois fundos', async ({ page }) => {
    await createVault(page)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ forcedColors: 'active', colorScheme, reducedMotion: 'reduce' })
      await openSettings(page)
      const sw = page.locator('#set-hide')
      for (const on of [false, true]) {
        await expect(sw).toHaveAttribute('aria-checked', String(on))
        // Antes, trilho e bolinha ficavam na cor do fundo: a chave sumia (nada se via).
        await expect.poll(() => visibleShare(page, sw), `${colorScheme} ${on ? 'ligada' : 'desligada'}`).toBeGreaterThan(0.15)
        await sw.click()
      }
    }
  })

  test('atalhos: a lista tem também o de salvar e criar outro', async ({ page }) => {
    await createVault(page)
    await openSettings(page)
    const shortcut = page.locator('#main :has(> kbd)').filter({ hasText: 'Salvar e criar outro lançamento' })
    await expect(shortcut.locator('kbd')).toHaveText(/^(Ctrl \+ Shift \+ Enter|⇧⌘ Enter)$/)
  })

  // ---------------------------------------------------------------- "Ocultar valores" nos avisos

  test('aviso com valor: "Ocultar valores" ligado com o aviso na tela esconde o valor dele, e desligado mostra de novo', async ({ page }) => {
    let s = createSeedData()
    const nubank = s.banks.find((b) => b.name === 'Nubank')!.id
    const wallet = s.banks.find((b) => b.kind === 'cash')!.id
    ;[s] = saveTransfer(s, { fromBankId: nubank, toBankId: wallet, amount: 20000, date: TODAY })
    ;[s] = saveReminder(s, { kind: 'income', title: 'João me deve', amount: 20000, repeat: 'once' })
    await createVault(page, { data: s })
    // Conferir o dinheiro: faltaram R$ 57,00.
    await page.goto('/#/banks')
    await page.reload()
    await page.getByRole('button', { name: 'Mais opções de Carteira' }).click()
    await page.getByRole('menuitem', { name: 'Conferir o dinheiro' }).click()
    await expect(page.locator('#wallet-counted')).toBeFocused()
    await page.keyboard.type('14300')
    await page.getByRole('dialog').getByRole('button', { name: 'Lançar a diferença' }).click()
    const walletToast = toast(page, 'Dinheiro conferido')
    await expect(walletToast).toContainText(/R\$\s57,00/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('h')
    await expect(page.getByRole('button', { name: 'Mostrar valores' }).first()).toBeVisible()
    // Antes, o aviso continuava com "R$ 57,00" até sair da tela.
    await expect(walletToast).toHaveText(/Dinheiro conferido: ••••• em gastos sem anotar/)
    await page.keyboard.press('h')
    await expect(walletToast).toContainText(/R\$\s57,00/)

    // Pagamento parcial de um lembrete, feito com os valores ocultos: o aviso já sai mascarado e
    // mostra o valor ao desligar.
    await page.keyboard.press('h')
    await page.goto('/#/reminders')
    await page.getByRole('button', { name: 'Receber: João me deve' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('#entry-amount').click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type('5000')
    await sheet.locator('#entry-category').click()
    await page.getByRole('option', { name: 'Outras receitas', exact: true }).click()
    await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
    const paidToast = toast(page, 'Recebimento parcial lançado')
    await expect(paidToast).toHaveText(/Faltam •••••/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('h')
    await expect(paidToast).toContainText(/Faltam R\$\s150,00/)
  })
})
