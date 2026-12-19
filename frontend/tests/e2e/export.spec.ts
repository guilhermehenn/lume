// Exportar: o ano que abre e o que há nele, nada de arquivo vazio, quantidade sem notação
// científica, nome do backup com a data deste computador, e-mail grande demais barrado antes de
// sair, relatório anual (sem dados, no celular, com valores ocultos, PGBL e resultado do ano) e a
// veracidade do pacote para o contador, do CSV e do backup contra o cofre.

import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { availableYears, defaultTaxYear } from '../../src/data/exporters'
import { createSeedData, saveInvestment, saveTransaction, type InvestmentInput } from '../../src/data/model'
import type { DataState, Kind, Transaction } from '../../src/data/types'
import { createVault, DATA_YEAR, expect, mockApi, test } from './fixtures'
import JSZip from 'jszip'
import { bankBalances } from '../../src/data/selectors'

const H = { 'X-App-Request': '1' }

async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

/** Cofre com 3 lançamentos e 2 operações em DATA_YEAR, só uma operação em 2020 e só um lançamento em 2019. */
function exportData(): DataState {
  let s = createSeedData()
  const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
  const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
  const add = (kind: 'expense' | 'income', amount: number, date: string, who: string, key: string) => {
    ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank('Nubank'), categoryId: cat(key), counterparty: who })
  }
  const op = (input: Partial<InvestmentInput> & Pick<InvestmentInput, 'operation' | 'type' | 'amount' | 'date' | 'asset'>, i: number) => {
    ;[s] = saveInvestment(s, { bankId: bank('XP Investimentos'), ...input } as InvestmentInput, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString())
  }
  add('income', 500000, `${DATA_YEAR}-01-05`, 'Salário', 'salary')
  add('expense', 120000, `${DATA_YEAR}-01-10`, 'Zaffari', 'groceries')
  add('expense', 45000, `${DATA_YEAR}-02-10`, 'Café Colombo', 'restaurants')
  add('expense', 9900, '2019-05-10', 'Livraria', 'education')
  op({ operation: 'contribution', type: 'crypto', amount: 5, date: `${DATA_YEAR}-01-12`, asset: 'BTC', quantity: 0.00000001, unitPrice: 500_000_000 }, 0)
  op({ operation: 'contribution', type: 'pension', plan: 'pgbl', amount: 200000, date: `${DATA_YEAR}-01-20`, asset: 'PGBL XP' }, 1)
  op({ operation: 'contribution', type: 'stock', amount: 100000, date: '2020-06-01', asset: 'PETR4', quantity: 100, unitPrice: 1000 }, 2)
  return s
}

async function pickYear(page: Page, year: number) {
  await page.getByRole('button', { name: /^Ano-calendário/ }).click()
  await page.getByRole('option', { name: String(year), exact: true }).click()
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('ano que abre, o que há em cada ano e nada de CSV vazio', async ({ page }) => {
  const s = exportData()
  await createVault(page, { data: s })
  await page.goto('/#/export')
  // Até junho abre o ano anterior (época da declaração); depois, o ano atual.
  const today = await browserToday(page)
  const expected = defaultTaxYear(availableYears(s, new Date(`${today}T12:00:00`)), today)
  await expect(page.getByRole('button', { name: /^Ano-calendário/ })).toContainText(String(expected))

  await pickYear(page, DATA_YEAR)
  await expect(page.getByText(`${DATA_YEAR}: 3 lançamentos e 2 operações de investimento.`)).toBeVisible()

  // Quantidade de cripto sai como 0,00000001 (não 1e-8).
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Investimentos', exact: true }).click()
  const csv = readFileSync(await (await download).path(), 'utf8')
  expect(csv).toContain(';0,00000001;')
  expect(csv).not.toMatch(/\de-\d/)

  // 2020 só tem uma operação: o CSV de lançamentos avisa em vez de baixar só o cabeçalho.
  let downloads = 0
  page.on('download', () => downloads++)
  await pickYear(page, 2020)
  await expect(page.getByText('2020: nenhum lançamento e 1 operação de investimento.')).toBeVisible()
  await page.getByRole('button', { name: 'Receitas e despesas' }).click()
  await expect(page.getByText('Não há receitas nem despesas em 2020.')).toBeVisible()
  await pickYear(page, 2019)
  await expect(page.getByText('2019: 1 lançamento e nenhuma operação de investimento.')).toBeVisible()
  await page.getByRole('button', { name: 'Investimentos', exact: true }).click()
  await expect(page.getByText('Não há operações de investimento em 2019.')).toBeVisible()
  expect(downloads).toBe(0)

  // O aviso de privacidade não promete o que o e-mail desmente.
  await expect(page.getByText('Só saem dele se você mandar por e-mail.')).toBeVisible()
})

test.describe('backup à noite', () => {
  test.use({ timezoneId: 'America/Sao_Paulo' })

  test('nome com a data deste computador e JSON compacto que volta igual', async ({ page }) => {
    // 23h30 em Brasília: em Greenwich já é o dia seguinte.
    await page.clock.setFixedTime(new Date('2026-11-21T23:30:00-03:00'))
    const s = exportData()
    await createVault(page, { data: s })
    await page.goto('/#/export')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar backup (.json)' }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('lume-backup-2026-11-21.json')
    const text = readFileSync(await file.path(), 'utf8')
    expect(text).not.toContain('\n')
    const backup = JSON.parse(text) as { data: DataState }
    expect(backup.data.transactions.map((t) => t.id).sort()).toEqual(s.transactions.map((t) => t.id).sort())
    expect(backup.data.investments.find((i) => i.asset === 'BTC')?.quantity).toBe(0.00000001)
  })
})

test('e-mail com arquivo grande demais nem sai do computador', async ({ page }) => {
  test.slow()
  const seed = createSeedData()
  const bankId = seed.banks[0].id
  const categoryId = seed.categories.find((c) => c.kind === 'expense')!.id
  const stamp = '2026-01-01T00:00:00.000Z'
  // Uns 18 MB de backup: acima do limite de 15 MB para anexos.
  const transactions: Transaction[] = Array.from({ length: 48_000 }, (_, i) => ({
    id: `t${String(i).padStart(6, '0')}-0000-4000-8000-000000000000`,
    kind: 'expense',
    amount: 1000 + i,
    date: `${DATA_YEAR}-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    bankId,
    categoryId,
    counterparty: `Mercado do bairro ${i % 300}`,
    paymentMethod: 'pix',
    note: 'compra do mês com observação',
    createdAt: stamp,
    updatedAt: stamp,
  }))
  await createVault(page, { data: { ...seed, transactions } })
  const mail = await page.request.put('/api/account/mail', {
    headers: H,
    data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
  })
  expect(mail.status(), await mail.text()).toBe(200)
  const sends: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/mail/send')) sends.push(r.url())
  })
  await page.goto('/#/export')
  await page.getByRole('button', { name: /Enviar por e-mail: Backup do cofre/ }).click()
  await expect(page.getByText(/O arquivo tem 1\d,\d MB e o limite para e-mail é 15 MB\./)).toBeVisible({ timeout: 20_000 })
  expect(sends).toEqual([])
})

test('o ano escolhido fica no endereço: F5 e a volta do relatório mostram o mesmo ano', async ({ page }) => {
  await createVault(page, { data: exportData() })
  await page.goto('/#/export')
  await pickYear(page, 2019)
  await expect(page).toHaveURL(/#\/export\?year=2019$/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Ano-calendário: 2019', exact: true })).toBeVisible()
  // Volta do relatório de 2019 e escolhe 2020: o endereço acompanha (antes, ficava em 2019 e o F5
  // voltava para ele).
  await page.getByRole('button', { name: 'Abrir relatório' }).click()
  await expect(page.getByRole('heading', { name: 'Relatório anual 2019' })).toBeVisible()
  await page.getByRole('button', { name: 'Voltar' }).click()
  await expect(page.getByRole('button', { name: 'Ano-calendário: 2019', exact: true })).toBeVisible()
  await pickYear(page, 2020)
  await expect(page).toHaveURL(/#\/export\?year=2020$/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Ano-calendário: 2020', exact: true })).toBeVisible()
  // Um ano que não está na lista (endereço velho ou digitado) abre no ano padrão.
  const today = await browserToday(page)
  const expected = defaultTaxYear(availableYears(exportData(), new Date(`${today}T12:00:00`)), today)
  await page.goto('/#/export?year=1999')
  await expect(page.getByRole('button', { name: `Ano-calendário: ${expected}`, exact: true })).toBeVisible()
})

test('e-mail sem conta configurada: avisa na hora, sem montar o arquivo', async ({ page }) => {
  await createVault(page, { data: exportData() })
  await page.goto('/#/export')
  await pickYear(page, DATA_YEAR)
  const scripts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url())
  })
  await page.getByRole('button', { name: `Enviar por e-mail: Pacote para o contador (ano-calendário ${DATA_YEAR})` }).click()
  await expect(page.getByText('Configure o e-mail para envio em Minha conta.')).toBeVisible()
  // O gerador de planilha, carregado só quando a planilha é montada, nem foi buscado: com 100 mil
  // lançamentos, eram uns segundos de espera para ler que falta configurar o e-mail.
  expect(scripts).toEqual([])
  await expect(page.getByRole('button', { name: 'Baixar planilha (.xlsx)' })).toBeEnabled()
})

test('e-mail dos CSVs e do relatório anual chega ao servidor de e-mail, com o tipo do anexo sem o charset', async ({ page }) => {
  await createVault(page, { data: exportData() })
  const mail = await page.request.put('/api/account/mail', {
    headers: H,
    data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
  })
  expect(mail.status(), await mail.text()).toBe(200)
  await page.goto('/#/export')
  await pickYear(page, DATA_YEAR)
  // Não há servidor de e-mail na porta 1: o Lume tenta mandar e diz que não conseguiu conectar (502).
  // Antes, o próprio Lume recusava o pedido (422) por causa do "charset" no tipo do anexo, e o CSV e
  // o relatório nunca saíam por e-mail.
  const send = async (button: Locator) => {
    const [response] = await Promise.all([page.waitForResponse('**/api/mail/send'), button.click()])
    const body = response.request().postDataJSON() as { attachments: { contentType: string }[] }
    expect(response.status(), await response.text()).toBe(502)
    expect(((await response.json()) as { detail: { code: string } }).detail.code).toBe('mail-connect')
    return body.attachments[0].contentType
  }
  expect(await send(page.getByRole('button', { name: `Enviar por e-mail: Lançamentos de ${DATA_YEAR} (CSV)` }))).toBe('text/csv')
  expect(await send(page.getByRole('button', { name: `Enviar por e-mail: Investimentos de ${DATA_YEAR} (CSV)` }))).toBe('text/csv')
  await page.getByRole('button', { name: 'Abrir relatório' }).click()
  await expect(page.getByRole('heading', { name: `Relatório anual ${DATA_YEAR}` })).toBeVisible()
  expect(await send(page.getByRole('button', { name: 'Enviar por e-mail', exact: true }))).toBe('text/html')
  await expect(page.getByText('Não deu para conectar', { exact: false }).first()).toBeVisible()
})

test('relatório anual: ano sem dados avisa; no celular nada passa da tela', async ({ page }) => {
  await createVault(page, { data: exportData() })
  await page.goto('/#/print?year=2015')
  await expect(page.getByRole('heading', { name: 'Relatório anual 2015' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Não há lançamentos em 2015.' })).toBeVisible()

  // PGBL não vai em Bens e Direitos: grupo e código com traço.
  await page.goto(`/#/print?year=${DATA_YEAR}`)
  const pgbl = page.getByRole('row').filter({ hasText: 'PGBL XP' })
  await expect(pgbl.getByRole('cell').nth(0)).toHaveText('—')
  await expect(pgbl.getByRole('cell').nth(1)).toHaveText('—')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/#/print?year=${DATA_YEAR}`)
  await expect(page.getByRole('heading', { name: `Relatório anual ${DATA_YEAR}` })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Não há lançamentos' })).toHaveCount(0)
  // A página não rola de lado: as tabelas largas viram listas no celular.
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
  // Os quatro números do topo cabem nas suas caixas, sem se sobrepor.
  const kpis = page.locator('article section').first().locator('> div')
  await expect(kpis).toHaveCount(4)
  const boxes = await kpis.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
      expect(overlap, `caixas ${i} e ${j} se sobrepõem`).toBe(false)
    }
  }
  // No celular, o PGBL na lista também com traço no grupo e no código.
  await expect(page.getByRole('listitem').filter({ hasText: 'PGBL XP' })).toContainText(/Grupo \(Bens e Direitos\)\s*—\s*Código \(Bens e Direitos\)\s*—/)
})

test.describe('Exportar: conteúdo dos arquivos', () => {


  async function api(page: Page): Promise<DataState> {
    return ((await (await page.request.get('/api/vault/data')).json()) as { data: DataState }).data
  }


  /** Baixa pelo botão e devolve o caminho e o nome sugerido. */
  async function download(page: Page, button: string): Promise<{ path: string; name: string }> {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button, exact: true }).click()])
    return { path: await file.path(), name: file.suggestedFilename() }
  }

  /** As abas de uma planilha .xlsx: nome → linhas (cada célula como texto ou número). */
  async function readXlsx(path: string): Promise<Map<string, (string | number)[][]>> {
    const zip = await JSZip.loadAsync(readFileSync(path))
    const workbook = await zip.file('xl/workbook.xml')!.async('string')
    const names = [...workbook.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
    const sheets = new Map<string, (string | number)[][]>()
    for (const [i, name] of names.entries()) {
      const xml = await zip.file(`xl/worksheets/sheet${i + 1}.xml`)!.async('string')
      const rows: (string | number)[][] = []
      for (const row of xml.matchAll(/<row r="\d+">(.*?)<\/row>/g)) {
        const cells: (string | number)[] = []
        for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/g)) {
          const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
          const text = /<t[^>]*>(.*?)<\/t>/.exec(c[2])
          const value = /<v>(.*?)<\/v>/.exec(c[2])
          cells[col] = text ? text[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') : Number(value?.[1])
        }
        rows.push(cells)
      }
      sheets.set(name, rows)
    }
    return sheets
  }

  /** Cofre com lançamentos e operações em DATA_YEAR, um lançamento em 2019 e saldos iniciais. */
  function vault(): DataState {
    let s = createSeedData()
    const bank = (name: string) => s.banks.find((b) => b.name === name)!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    s = { ...s, banks: s.banks.map((b) => (b.name === 'Nubank' ? { ...b, initialBalance: 150000 } : b)) }
    const add = (kind: Kind, amount: number, date: string, who: string, key: string, note?: string) => {
      ;[s] = saveTransaction(s, { kind, amount, date, bankId: bank('Nubank'), categoryId: cat(key), counterparty: who, note })
    }
    add('income', 500000, `${DATA_YEAR}-01-05`, 'Salário', 'salary')
    add('expense', 120000, `${DATA_YEAR}-01-10`, 'Zaffari', 'groceries')
    add('expense', 45000, `${DATA_YEAR}-02-10`, 'Café; "Colombo"', 'restaurants', '=SOMA(A1:A9)')
    add('income', 230055, `${DATA_YEAR}-03-05`, 'Freela', 'freelance')
    add('expense', 9900, '2019-05-10', 'Livraria', 'education')
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 600000, date: `${DATA_YEAR}-01-02`, bankId: bank('XP Investimentos'), asset: '', issuer: 'Nu Financeira', issuerCnpj: '30.680.829/0001-43', indexer: 'cdi', rate: '100% CDI' })
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'pension', plan: 'pgbl', amount: 200000, date: `${DATA_YEAR}-01-20`, bankId: bank('XP Investimentos'), asset: 'PGBL XP' })
    return s
  }

  const cents = (reais: number | string) => Math.round(Number(reais) * 100)

  // ---------------------------------------------------------------- veracidade

  test('veracidade: pacote do contador, CSV e backup batem com o cofre', async ({ page }) => {
    await createVault(page, { data: vault() })
    await page.goto('/#/export')
    await pickYear(page, DATA_YEAR)
    const data = await api(page)
    const txs = data.transactions.filter((t) => t.date.startsWith(`${DATA_YEAR}-`))
    const sum = (kind: Kind) => txs.filter((t) => t.kind === kind).reduce((a, t) => a + t.amount, 0)

    const xlsx = await download(page, 'Baixar planilha (.xlsx)')
    expect(xlsx.name).toBe(`lume-ir-${DATA_YEAR}.xlsx`)
    const sheets = await readXlsx(xlsx.path)
    expect(sheets.get('Leia-me')![0][0]).toBe(`Lume: dados do ano-calendário ${DATA_YEAR} (declaração do Imposto de Renda de ${DATA_YEAR + 1})`)
    const launches = sheets.get('Lançamentos')!
    expect(launches.length - 2).toBe(txs.length) // cabeçalho e total
    expect(launches.some((row) => row.includes('=SOMA(A1:A9)'))).toBe(true) // texto, não fórmula
    const monthly = sheets.get('Resumo mensal')!
    const total = monthly[monthly.length - 1]
    expect(total[0]).toBe('Total')
    expect(cents(total[1])).toBe(sum('income'))
    expect(cents(total[2])).toBe(sum('expense'))
    expect(cents(total[3])).toBe(sum('income') - sum('expense'))
    expect(cents(total[4])).toBe(800000)
    const banks = sheets.get('Bancos')!
    const nubank = banks.find((row) => row[0] === 'Nubank')!
    const nubankId = data.banks.find((b) => b.name === 'Nubank')!.id
    expect(cents(nubank[3])).toBe(150000)
    expect(cents(nubank[4])).toBe(bankBalances(data, `${DATA_YEAR - 1}-12-31`).get(nubankId))
    expect(cents(nubank[5])).toBe(bankBalances(data, `${DATA_YEAR}-12-31`).get(nubankId))
    const positions = sheets.get('Posição 31-12')!
    const cdb = positions.find((row) => String(row[3]).startsWith('CDB'))!
    expect([cdb[0], cdb[1], cdb[5], cents(cdb[9])]).toEqual(['04', '02', '30.680.829/0001-43', 600000])

    const csv = readFileSync((await download(page, 'Receitas e despesas')).path, 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n')
    expect(csv.length - 1).toBe(txs.length)
    // Separador ";" dentro de aspas, aspas dobradas e fórmula como texto.
    expect(csv.some((line) => line.includes('"Café; ""Colombo"""') && line.includes(";'=SOMA(A1:A9)"))).toBe(true)

    const backup = JSON.parse(readFileSync((await download(page, 'Baixar backup (.json)')).path, 'utf8')) as { data: DataState }
    const sorted = (d: DataState) =>
      Object.fromEntries((['banks', 'categories', 'transactions', 'investments', 'reports'] as const).map((k) => [k, [...d[k]].sort((a, b) => a.id.localeCompare(b.id))]))
    expect(sorted(backup.data)).toEqual(sorted(data))
  })

  // ---------------------------------------------------------------- ano em andamento

  test('ano que ainda não terminou: a tela, o Leia-me e o relatório dizem quantos são agendados', async ({ page }) => {
    const today = await browserToday(page)
    test.skip(today.endsWith('-12-31'), 'no último dia do ano não há o que agendar no ano')
    const year = Number(today.slice(0, 4))
    let s = vault()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const housing = s.categories.find((c) => c.nameKey === 'housing')!.id
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 230000, date: `${year}-12-31`, bankId: bank, categoryId: housing, counterparty: 'Imobiliária' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 9900, date: today, bankId: bank, categoryId: housing, counterparty: 'Hoje' })
    await createVault(page, { data: s })
    await page.goto('/#/export')
    await pickYear(page, year)
    // O aviso diz que o agendado (aluguel de 31/12) entra nos arquivos.
    await expect(page.getByRole('status').filter({ hasText: '1 deles está agendado para depois de hoje.' })).toBeVisible()
    const sheets = await readXlsx((await download(page, 'Baixar planilha (.xlsx)')).path)
    expect(sheets.get('Leia-me')!.flat().some((c) => String(c).startsWith('O ano ainda não terminou: os valores incluem 1 lançamento'))).toBe(true)
    await page.getByRole('button', { name: 'Abrir relatório' }).click()
    await expect(page.locator('article')).toContainText('O ano ainda não terminou: os valores incluem 1 lançamento')
  })

  // ---------------------------------------------------------------- valores ocultos

  test('valores ocultos: o relatório anual esconde os valores na tela e os imprime', async ({ page }) => {
    await createVault(page, { data: vault(), settings: { hideValues: true } })
    await page.goto(`/#/print?year=${DATA_YEAR}`)
    const article = page.locator('article')
    await expect(article.getByRole('heading', { name: `Relatório anual ${DATA_YEAR}` })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Os valores estão ocultos na tela.' })).toBeVisible()
    // Com "Ocultar valores" ligado, nenhum valor à vista.
    expect(await article.innerText()).not.toMatch(/R\$\s?\d/)
    await page.emulateMedia({ media: 'print' })
    expect(await article.innerText()).toMatch(/R\$\s5\.000,00/)
    await expect(page.getByRole('status').filter({ hasText: 'Os valores estão ocultos na tela.' })).toBeHidden()
  })

  // ---------------------------------------------------------------- celular

  test('celular: o relatório anual vira lista, com cada valor nomeado e nada fora da tela', async ({ page }) => {
    await createVault(page, { data: vault() })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/#/print?year=${DATA_YEAR}`)
    const months = page.getByRole('list', { name: 'Mês a mês' })
    await expect(months).toBeVisible()
    await expect(page.getByRole('table', { name: 'Mês a mês' })).toBeHidden()
    // No celular, a tabela vira lista, com o saldo e as aplicações à vista.
    await expect(months.getByRole('listitem').filter({ hasText: `Janeiro de ${DATA_YEAR}` })).toContainText(/Saldo\s*R\$\s3\.800,00\s*Aplicações\s*R\$\s8\.000,00/)
    await expect(months.getByRole('listitem').filter({ hasText: `Abril de ${DATA_YEAR}` })).toHaveText(new RegExp(`^Abril de ${DATA_YEAR}\\s*—$`))
    const positions = page.getByRole('list', { name: /^Posição em 31\/12/ })
    await expect(positions.getByRole('listitem').filter({ hasText: 'CDB Nu Financeira' })).toContainText(/CNPJ\s*30\.680\.829\/0001-43.*Custo em 31\/12 do ano\s*R\$\s6\.000,00/s)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  // ---------------------------------------------------------------- ano e nomes

  test('o relatório volta com o mesmo ano, o PDF tem o nome do relatório e o aviso diz o arquivo baixado', async ({ page }) => {
    await createVault(page, { data: vault() })
    await page.goto('/#/export')
    await pickYear(page, 2019)
    await page.getByRole('button', { name: 'Abrir relatório' }).click()
    await expect(page.getByRole('heading', { name: 'Relatório anual 2019' })).toBeVisible()
    // O navegador usa o título da página como nome do PDF.
    await expect(page).toHaveTitle('Relatório anual 2019 - Lume')
    await page.getByRole('button', { name: 'Voltar' }).click()
    // Volta ao ano escolhido, e não ao padrão.
    await expect(page.getByRole('button', { name: 'Ano-calendário: 2019', exact: true })).toBeVisible()
    await expect(page).toHaveTitle('Lume')
    await download(page, 'Receitas e despesas')
    await expect(page.getByText('Baixado: lume-lancamentos-2019.csv')).toBeVisible()
  })

  // ---------------------------------------------------------------- contraste e alvos

  test('contraste (claro) e alvos: link da cópia por e-mail e textos do relatório', async ({ page }) => {
    await createVault(page, { data: vault(), settings: { theme: 'light' } })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    /** Contraste do texto sobre o fundo de baixo (camadas semitransparentes somadas). */
    const ratio = async (locator: Locator) =>
      locator.evaluate((el) => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number)
        const lum = ([r, g, b]: number[]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
        const blend = (top: number[], below: number[]) => [0, 1, 2].map((i) => top[i] * (top[3] ?? 1) + below[i] * (1 - (top[3] ?? 1)))
        const layers: number[][] = []
        for (let n: Element | null = el; n; n = n.parentElement) {
          const c = rgb(getComputedStyle(n).backgroundColor)
          if (c.length >= 3 && (c[3] ?? 1) > 0) layers.push(c)
        }
        let bg = [242, 242, 247]
        for (const c of layers.reverse()) bg = blend(c, bg)
        const fg = blend(rgb(getComputedStyle(el).color), bg)
        const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      })
    await page.goto('/#/export')
    const link = page.getByRole('link', { name: 'Cópia por e-mail' })
    await expect(page.locator('html')).toHaveClass(/light/)
    await expect.poll(() => ratio(link)).toBeGreaterThanOrEqual(4.5)
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24)

    await page.goto(`/#/print?year=${DATA_YEAR}`)
    for (const text of [/^Gerado em/, /^Valores pelo custo de aquisição/, /^Os códigos são sugestões/]) {
      await expect.poll(() => ratio(page.locator('article').getByText(text).first()), { message: String(text) }).toBeGreaterThanOrEqual(4.5)
    }
  })
})

test.describe('Exportar: relatório anual, menu e botões', () => {
  /** Cofre com valores de 8 dígitos no ano (os quatro números do topo do relatório). */
  function bigVault(): DataState {
    let s = exportData()
    const bank = s.banks.find((b) => b.name === 'Nubank')!.id
    const cat = (key: string) => s.categories.find((c) => c.nameKey === key)!.id
    ;[s] = saveTransaction(s, { kind: 'income', amount: 1_234_567_890, date: `${DATA_YEAR}-03-05`, bankId: bank, categoryId: cat('salary'), counterparty: 'Venda do imóvel' })
    ;[s] = saveTransaction(s, { kind: 'expense', amount: 123_456_789, date: `${DATA_YEAR}-03-06`, bankId: bank, categoryId: cat('housing'), counterparty: 'Reforma' })
    return s
  }

  /** Os quatro números do topo: nenhum cortado e a letra de cada um. */
  async function kpis(page: Page) {
    const values = page.locator('article section').first().locator('> div p.tabular')
    await expect(values).toHaveCount(4)
    return values.evaluateAll((els) => els.map((el) => ({ text: el.textContent ?? '', cut: el.scrollWidth > el.clientWidth, size: parseFloat(getComputedStyle(el).fontSize) })))
  }

  test('os quatro números do relatório anual saem inteiros no celular, no notebook e na impressão', async ({ page }) => {
    await createVault(page, { data: bigVault() })
    for (const [width, height, media] of [[320, 640, 'screen'], [390, 844, 'screen'], [1093, 614, 'screen'], [718, 1000, 'print']] as const) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ media })
      await page.goto(`/#/print?year=${DATA_YEAR}`)
      await expect(page.getByRole('heading', { name: `Relatório anual ${DATA_YEAR}` })).toBeVisible()
      for (const k of await kpis(page)) {
        // Antes: "R$ 12.345.6…" a 320 px e "R$ 12.345.678…" no PDF.
        expect(k.cut, `${width} px (${media}): ${k.text}`).toBe(false)
        expect(k.size, `${width} px (${media}): ${k.text}`).toBeGreaterThanOrEqual(12)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }
  })

  test('relatório aberto na virada do dia: "Gerado em" acompanha a data', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-19T23:59:50-03:00') })
    await createVault(page, { data: exportData() })
    await page.goto(`/#/print?year=${DATA_YEAR}`)
    const article = page.locator('article')
    await expect(article).toContainText('Gerado em 19 de dez. de 2026')
    await page.clock.runFor(20_000)
    // Antes, o PDF salvo depois da meia-noite saía com a data do dia anterior.
    await expect(article).toContainText('Gerado em 20 de dez. de 2026')
  })

  test('no relatório anual, Exportar fica marcado no menu', async ({ page }) => {
    await createVault(page, { data: exportData() })
    await page.goto(`/#/print?year=${DATA_YEAR}`)
    await expect(page.locator('[data-sidebar]').getByRole('link', { name: 'Exportar' })).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-sidebar] [aria-current="page"]')).toHaveCount(1)
  })

  test('relatório de um ano sem dados não vai por e-mail: avisa, como o Exportar', async ({ page }) => {
    await createVault(page, { data: exportData() })
    const mail = await page.request.put('/api/account/mail', {
      headers: H,
      data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
    })
    expect(mail.status(), await mail.text()).toBe(200)
    const sends: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/api/mail/send')) sends.push(r.url())
    })
    await page.goto('/#/print?year=2015')
    await page.getByRole('button', { name: 'Enviar por e-mail' }).click()
    // O aviso da tela e o aviso do clique.
    await expect(page.getByRole('status').filter({ hasText: 'Não há lançamentos em 2015.' })).toHaveCount(2)
    await page.waitForTimeout(500)
    expect(sends).toEqual([])
  })

  test('em inglês, a 320 px, o botão de e-mail de cada arquivo fica dentro do cartão', async ({ page }) => {
    await createVault(page, { data: exportData(), settings: { language: 'en', currency: 'USD' } })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/#/export')
    const buttons = page.getByRole('button', { name: /^Send by email: / })
    await expect(buttons).toHaveCount(4)
    for (const button of await buttons.all()) {
      const card = button.locator('xpath=ancestor::*[contains(@class,"p-6")][1]')
      const [b, c] = [await button.boundingBox(), await card.boundingBox()]
      // Antes, o de "Download workbook (.xlsx)" ia de 298 a 338 px, com o cartão terminando em 304.
      expect(b!.x + b!.width, await button.getAttribute('aria-label')).toBeLessThanOrEqual(c!.x + c!.width - 24)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

test.describe('Exportar: sessão e e-mail', () => {
  async function setUpMail(page: Page) {
    const mail = await page.request.put('/api/account/mail', {
      headers: H,
      data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
    })
    expect(mail.status(), await mail.text()).toBe(200)
  }

  test('com a sessão vencida, nenhum arquivo sai: a tela tranca', async ({ page }) => {
    await createVault(page, { data: exportData() })
    await page.goto('/#/export')
    let downloads = 0
    page.on('download', () => downloads++)
    // Sessão vencida (2 h sem uso, ou o Lume reiniciado): o cookie não vale mais.
    await page.context().clearCookies()
    await page.getByRole('button', { name: 'Baixar backup (.json)' }).click()
    await expect(page.getByText(/Sua sessão expirou/)).toBeVisible()
    await page.waitForTimeout(500)
    // Antes, o backup inteiro saía da memória, sem passar pelo Lume.
    expect(downloads).toBe(0)
  })

  test('e-mail com o Lume fechado: o aviso diz que o Lume não está respondendo', async ({ page }) => {
    await createVault(page, { data: exportData() })
    await setUpMail(page)
    await page.goto('/#/export')
    await pickYear(page, DATA_YEAR)
    await page.route('**/api/mail/send', (route) => route.abort('connectionrefused'))
    await page.getByRole('button', { name: `Enviar por e-mail: Lançamentos de ${DATA_YEAR} (CSV)` }).click()
    // Antes: "Não deu para conectar ao servidor de e-mail. Verifique a internet...".
    await expect(page.getByText('O Lume não está respondendo.', { exact: false })).toBeVisible()
    await expect(page.getByText('servidor de e-mail', { exact: false })).toHaveCount(0)
  })

  test('e-mail configurado em outra aba passa a valer aqui, sem recarregar', async ({ page }) => {
    await createVault(page, { data: exportData() })
    await page.goto('/#/export')
    await pickYear(page, DATA_YEAR)
    // Como se Minha conta tivesse sido salva em outra aba.
    await setUpMail(page)
    const [response] = await Promise.all([
      page.waitForResponse('**/api/mail/send'),
      page.getByRole('button', { name: `Enviar por e-mail: Lançamentos de ${DATA_YEAR} (CSV)` }).click(),
    ])
    // Chega ao servidor de e-mail (que não existe na porta 1); antes, a tela pedia para configurar.
    expect(response.status()).toBe(502)
    await expect(page.getByText('Configure o e-mail para envio em Minha conta.')).toHaveCount(0)
  })
})

test('baixar pelo teclado: o foco fica no botão do arquivo', async ({ page }) => {
  await createVault(page, { data: exportData() })
  await page.goto('/#/export')
  await pickYear(page, DATA_YEAR)
  for (const name of ['Baixar planilha (.xlsx)', 'Receitas e despesas', 'Baixar backup (.json)']) {
    const button = page.getByRole('button', { name, exact: true })
    await button.focus()
    const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
    await expect(page.getByText(`Baixado: ${file.suggestedFilename()}`)).toBeVisible()
    // Antes, o botão se desligava enquanto o arquivo era gerado e o foco ia para o começo da página.
    await expect(button).toBeFocused()
  }
})

test('clique duplo nos botões de baixar gera um arquivo só', async ({ page }) => {
  await createVault(page, { data: exportData() })
  await page.goto('/#/export')
  await pickYear(page, DATA_YEAR)
  let downloads = 0
  page.on('download', () => downloads++)
  // Os botões não se desligam mais enquanto o arquivo é gerado (o foco fica neles): o segundo
  // clique é ignorado pela própria tela.
  await page.getByRole('button', { name: 'Baixar planilha (.xlsx)', exact: true }).dblclick()
  await expect.poll(() => downloads).toBe(1)
  await expect(page.getByRole('button', { name: 'Receitas e despesas', exact: true })).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: 'Receitas e despesas', exact: true }).dblclick()
  await expect.poll(() => downloads).toBe(2)
  await page.waitForTimeout(1000)
  expect(downloads).toBe(2)
})

test('Enter apertado de novo enquanto o arquivo sai, com a tela parada, não baixa outra vez', async ({ page }) => {
  // Como num cofre grande: cada arquivo leva 0,6 s para sair, com a tela parada (montar o CSV de
  // 100 mil lançamentos), e o segundo Enter fica na fila até lá.
  await page.addInitScript(() => {
    const original = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const end = performance.now() + 600
      while (performance.now() < end) {
        /* tela parada */
      }
      return original(blob)
    }
  })
  await createVault(page, { data: exportData() })
  await page.goto('/#/export')
  await pickYear(page, DATA_YEAR)
  let downloads = 0
  page.on('download', () => downloads++)
  await page.getByRole('button', { name: 'Receitas e despesas', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  await page.keyboard.press('Enter')
  await expect.poll(() => downloads).toBe(1)
  await page.waitForTimeout(1500)
  expect(downloads).toBe(1)
})

test('mandar o relatório anual por e-mail pelo teclado: o foco fica no botão', async ({ page }) => {
  await createVault(page, { data: exportData() })
  const mail = await page.request.put('/api/account/mail', {
    headers: H,
    data: { provider: 'custom', host: 'localhost', port: 1, security: 'none', username: 'maria@example.com', password: 'senha-de-app' },
  })
  expect(mail.status(), await mail.text()).toBe(200)
  // Um envio que demora: o botão fica "enviando" por um tempo.
  await page.route('**/api/mail/send', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800))
    await route.fulfill({ status: 502, json: { detail: { code: 'mail-connect', message: 'x' } } })
  })
  await page.goto(`/#/print?year=${DATA_YEAR}`)
  const button = page.getByRole('button', { name: 'Enviar por e-mail', exact: true })
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Não deu para conectar', { exact: false }).first()).toBeVisible()
  // Antes, o botão se desligava durante o envio e o foco ia para o começo da página.
  await expect(button).toBeFocused()
})
