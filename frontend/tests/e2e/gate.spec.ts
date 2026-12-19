// Tela de entrada (escolher cofre, criar, entrar, esqueci a senha): validações, mensagens, teclado
// e casos difíceis. Os fluxos básicos estão em vaults.spec.ts.

import type { Page } from '@playwright/test'
import { createVault, EMAIL, expect, mockApi, PASSWORD, SLOW_CRYPTO, test } from './fixtures'

const H = { 'X-App-Request': '1' }

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

/** Cofre novo pela API e sem sessão aberta: a tela de entrada mostra a lista. */
async function vaultAtGate(page: Page, options: Parameters<typeof createVault>[1] = {}) {
  const created = await createVault(page, options)
  await page.request.delete('/api/session', { headers: H })
  return created
}

/** Contraste WCAG entre a cor do texto e o fundo efetivo (sobe pelos ancestrais somando transparências). */
async function contrastOf(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((el) => {
    const parse = (c: string) => {
      const m = c.match(/rgba?\(([^)]+)\)/)
      if (!m) return [0, 0, 0, 0]
      const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean)
      return [Number(r), Number(g), Number(b), Number(a)]
    }
    const over = (top: number[], bottom: number[]) => {
      const a = top[3] + bottom[3] * (1 - top[3])
      if (a === 0) return [0, 0, 0, 0]
      return [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a)
    }
    const layers: number[][] = []
    for (let node: Element | null = el; node; node = node.parentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor)
      if (bg[3] > 0) layers.push(bg)
      if (bg[3] >= 1) break
    }
    let background = parse(getComputedStyle(document.body).backgroundColor)
    if (background[3] < 1) background = [0, 0, 0, 1]
    for (const layer of layers.reverse()) background = over(layer, background)
    const text = over(parse(getComputedStyle(el).color), background)
    const lum = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const [hi, lo] = [lum(text), lum(background)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  })
}

test('celular: nome comprido não empurra os cartões para fora da tela', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const name = `Casa da família Gonçalves de Albuquerque ${Date.now() % 100000}`
  await vaultAtGate(page, { name })
  await vaultAtGate(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
  const overflow = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('main li')].map((li) => li.getBoundingClientRect().right)
    const root = document.querySelector('[data-gate-ready]') as HTMLElement
    return { widest: Math.max(...cards), viewport: window.innerWidth, scroll: root.scrollWidth - root.clientWidth }
  })
  expect(overflow.widest).toBeLessThanOrEqual(overflow.viewport)
  expect(overflow.scroll).toBe(0)
  // O nome completo continua acessível (o corte é só visual)
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible()
})

test('entrar: campos vazios mostram o erro de cada campo e o erro some ao corrigir o e-mail', async ({ page }) => {
  const { vault } = await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByText('Digite um e-mail válido.')).toBeVisible()
  await expect(page.getByText('Digite a senha.')).toBeVisible()
  await expect(page.getByLabel('E-mail')).toBeFocused()

  await page.getByLabel('E-mail').fill(EMAIL)
  await expect(page.getByText('Digite um e-mail válido.')).toHaveCount(0)
  await page.getByLabel('Senha', { exact: true }).fill('senha errada demais')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible()
  await expect(page.getByLabel('Senha', { exact: true })).toBeFocused()
  // "E-mail ou senha incorretos" vale para os dois: corrigir o e-mail também tira o aviso
  await page.getByLabel('E-mail').fill('outro@example.com')
  await expect(page.getByText('E-mail ou senha incorretos.')).toHaveCount(0)
})

test('entrar: depois de muitas tentativas o botão conta o tempo e o leitor de tela é avisado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }) // a contagem precisa caber no celular
  const { vault } = await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByLabel('E-mail').fill(EMAIL)
  const button = page.getByRole('button', { name: /^(Entrar|Muitas tentativas)/ })
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('Senha', { exact: true }).fill(`errada número ${i}`)
    await button.click()
    await expect(page.getByLabel('Senha', { exact: true })).toHaveValue('')
  }
  await expect(button).toHaveText(/Muitas tentativas\. Tente de novo em \d+ s\./)
  await expect(button).toBeDisabled()
  expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true) // sem texto cortado
  await expect(page.getByRole('status').filter({ hasText: 'Muitas tentativas' })).toHaveCount(1)
  // Nem a senha certa passa durante a espera (o servidor também recusa)
  const blocked = await page.request.post(`/api/vaults/${vault.id}/session`, { headers: H, data: { email: EMAIL, password: PASSWORD } })
  expect(blocked.status()).toBe(429)
})

test('criar: clique duplo em "Continuar" não pula as opções do passo 3 e o foco vai para elas', async ({ page }) => {
  await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Criar novo cofre/ }).click()
  const name = `Família Gonçalves ${Date.now() % 100000}`
  await page.getByLabel('Nome do cofre').fill(name)
  await page.getByLabel('Nome', { exact: true }).fill('Ana')
  await page.getByLabel('E-mail').fill('ana@example.com')
  await page.getByRole('button', { name: 'Continuar' }).dblclick()
  // O segundo clique não valida o passo 2 vazio
  await expect(page.getByRole('heading', { name: 'Senha de acesso' })).toBeVisible()
  await expect(page.getByText('Use pelo menos 8 caracteres.')).toHaveCount(0)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirmar senha').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continuar' }).dblclick()
  await expect(page.getByRole('heading', { name: 'Como começar' })).toBeVisible()
  await page.waitForTimeout(400)
  await expect(page.getByRole('heading', { name: 'Guarde seu código de recuperação' })).toHaveCount(0)

  // Voltar com clique duplo também volta um passo só
  await page.getByRole('button', { name: 'Voltar' }).dblclick()
  await expect(page.getByRole('heading', { name: 'Senha de acesso' })).toBeVisible()
  // Com um clique, o foco vai para a opção marcada do passo 3 (no clique duplo, o 2º clique o leva ao botão)
  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByRole('radio', { name: /Começar do zero/ })).toBeFocused()
  await page.getByRole('button', { name: 'Criar cofre' }).click()
  await expect(page.getByRole('heading', { name: 'Guarde seu código de recuperação' })).toBeVisible(SLOW_CRYPTO)
  // O botão "Criar cofre" some: o foco vai para o título do código (antes, para o corpo da página).
  await expect(page.getByRole('heading', { name: 'Guarde seu código de recuperação' })).toBeFocused()

  // Arquivo do código: nome sem acento e com o nome do cofre
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar .txt' }).click()])
  expect(download.suggestedFilename()).toMatch(/^lume-codigo-de-recuperacao-familia-goncalves-\d+\.txt$/)
})

test('código de recuperação: sem acesso à área de transferência, avisa e deixa o código selecionado', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('negado')) } })
  })
  await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Criar novo cofre/ }).click()
  await page.getByLabel('Nome do cofre').fill(`Copiar ${Date.now() % 100000}`)
  await page.getByLabel('Nome', { exact: true }).fill('Ana')
  await page.getByLabel('E-mail').fill('ana@example.com')
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirmar senha').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByRole('button', { name: 'Criar cofre' }).click()
  const code = page.locator('#recovery-code')
  await expect(code).toBeVisible(SLOW_CRYPTO)
  await page.getByRole('button', { name: 'Copiar' }).click()
  await expect(page.getByText(/Não deu para copiar\. O código ficou selecionado/)).toBeVisible()
  const selected = await page.evaluate(() => window.getSelection()?.toString().replace(/[^0-9A-Z]/g, ''))
  expect(selected).toHaveLength(20)
  await expect(page.getByRole('group', { name: 'Código de recuperação' })).toBeVisible()
  await page.getByLabel('Guardei o código em lugar seguro').check()
  await page.getByRole('button', { name: 'Entrar no cofre' }).click()
  await expect(page.locator('#main')).toBeVisible()
})

test('esqueci a senha: foco no e-mail vazio, formato do código e comando seguro no terminal', async ({ page }) => {
  const { vault } = await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await expect(page.getByLabel('E-mail')).toBeFocused()
  await page.getByLabel('E-mail').fill(EMAIL)
  await page.getByLabel('Código de recuperação').fill('ABC-123')
  await page.getByLabel('Nova senha', { exact: true }).fill('minha senha nova')
  await page.getByLabel('Confirmar nova senha').fill('minha senha nova')
  await page.getByRole('button', { name: 'Trocar a senha e entrar' }).click()
  await expect(page.getByText('O código tem 20 letras e números, em 4 grupos de 5.')).toBeVisible()
  await expect(page.getByLabel('Código de recuperação')).toBeFocused()

  await page.getByRole('button', { name: 'Não tenho o código' }).click()
  await expect(page.getByRole('button', { name: 'Não tenho o código' })).toHaveAttribute('aria-expanded', 'true')
  // O id do cofre (só 0-9 e a-f), nunca o nome: aspas, $ ou acentos no nome não quebram o comando.
  await expect(page.getByText(`uv run python -m app.cli redefinir-senha --cofre ${vault.id}`)).toBeVisible()
  expect(vault.id).toMatch(/^[0-9a-f]{32}$/)
})

test('cofre bloqueado (danificado ou de versão mais nova) é focável, explica o motivo e não abre', async ({ page }) => {
  await vaultAtGate(page)
  const fake = (id: string, name: string, status: string) => ({
    id: id.repeat(32),
    name,
    ownerFirstName: 'Zé',
    ownerLastName: '',
    initials: 'Z',
    emailHint: 'z•••@example.com',
    photo: null,
    createdAt: '2026-01-01T00:00:00+00:00',
    lastOpenedAt: null,
    entries: 0,
    status,
  })
  await page.route('**/api/vaults', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const real = (await (await route.fetch()).json()) as unknown[]
    await route.fulfill({ json: [fake('e', 'Cofre do futuro', 'too-new'), fake('d', 'Cofre ilegível', 'error'), ...real] })
  })
  await page.goto('/')
  const future = page.getByRole('button', { name: /Cofre do futuro/ })
  await expect(future).toHaveAttribute('aria-disabled', 'true')
  await expect(future).toContainText('Atualize o Lume neste computador para abrir este cofre.')
  await expect(page.getByRole('button', { name: /Cofre ilegível/ })).toContainText('Para recuperar, restaure um backup')
  await future.focus()
  await expect(future).toBeFocused()
  await page.keyboard.press('Enter')
  await future.click({ force: true }) // aria-disabled: o Playwright não clica sem force
  await page.waitForTimeout(300)
  await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
  await expect(page.getByLabel('Senha', { exact: true })).toHaveCount(0)
})

for (const theme of ['dark', 'light'] as const) {
  test(`contraste (${theme === 'dark' ? 'escuro' : 'claro'}): botão principal e rodapé passam de 4,5:1`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('lume.prefs.v1', JSON.stringify({ language: 'pt', theme: t })), theme)
    const { vault } = await vaultAtGate(page)
    await page.goto('/')
    await expect(page.locator('html')).toHaveClass(new RegExp(theme))
    expect(await contrastOf(page, 'footer button[lang="en"]')).toBeGreaterThanOrEqual(4.5)
    expect(await contrastOf(page, 'footer > span:last-child')).toBeGreaterThanOrEqual(4.5)
    await page.getByRole('button', { name: new RegExp(vault.name) }).click()
    expect(await contrastOf(page, 'form button[type="submit"]')).toBeGreaterThanOrEqual(4.5)
    // Alvos de toque do rodapé com pelo menos 24 px (WCAG 2.2, 2.5.8)
    const box = await page.locator('footer button[lang="es"]').boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
  })
}

test('outra aba abriu outro cofre: dá para entrar nele por esta aba, sem recarregar', async ({ page, context }) => {
  const stamp = Date.now() % 100_000
  const first = await createVault(page, { name: `Cofre um ${stamp}` })
  const second = await createVault(page, { name: `Cofre dois ${stamp}` })
  const login = (vaultId: string, p: Page = page) => p.request.post(`/api/vaults/${vaultId}/session`, { headers: H, data: { email: EMAIL, password: PASSWORD } })
  expect((await login(first.vault.id)).status()).toBe(200)
  await page.goto('/')
  await expect(page.locator('#main h1')).toBeVisible()
  // A outra aba entra no segundo cofre: esta tranca com o aviso.
  const other = await context.newPage()
  await mockApi(other)
  await other.goto('/')
  expect((await login(second.vault.id, other)).status()).toBe(200)
  await other.evaluate((vaultId) => new BroadcastChannel('lume.session').postMessage({ type: 'opened', vaultId }), second.vault.id)
  await expect(page.getByText('Outra janela abriu um cofre diferente.')).toBeVisible()
  await page.getByRole('button', { name: 'Todos os cofres' }).click()
  await page.getByRole('button').filter({ hasText: `Cofre dois ${stamp}` }).click()
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  // Antes: "Não deu para entrar. Tente de novo." até recarregar a página (as leituras iam com o id
  // do cofre anterior, e o servidor respondia 409).
  await expect(page.locator('#main h1')).toBeVisible(SLOW_CRYPTO)
  await expect(page.getByText('Não deu para entrar')).toHaveCount(0)
  await page.goto('/#/account')
  await expect(page.locator('#vault-name')).toHaveValue(`Cofre dois ${stamp}`)
})

test('lista de cofres no celular: nome do cofre e do dono em até duas linhas, e a versão embaixo', async ({ page, context }) => {
  const stamp = Date.now() % 100_000
  await createVault(page, { name: `Teste 799-3-${stamp}` })
  await createVault(page, { name: `Cofre da família Figueiredo dos Santos ${stamp}`, firstName: 'Maria Eduarda' })
  await context.clearCookies()
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
    const long = `Cofre da família Figueiredo dos Santos ${stamp}`
    for (const name of [`Teste 799-3-${stamp}`, long]) {
      const card = page.getByRole('button').filter({ hasText: name })
      await expect(card).toHaveAttribute('title', name)
      // O nome do cofre e o do dono (os dois primeiros textos do cartão).
      const lines = await card.locator('span span').evaluateAll((spans) =>
        spans
          .filter((s) => s.children.length === 0)
          .slice(0, 2)
          .map((s) => ({ text: s.textContent, cut: s.scrollHeight > s.clientHeight + 1 || s.scrollWidth > s.clientWidth + 1, lines: Math.round(s.clientHeight / parseFloat(getComputedStyle(s).lineHeight)) })),
      )
      expect(lines.map((l) => l.text)).toEqual([name, 'Maria Souza'].map((t, i) => (i === 1 && name === long ? 'Maria Eduarda Souza' : t)))
      // O nome curto e o dono aparecem inteiros (antes, "Teste 799-3-…" e "Maria Eduarda S…" a 320
      // px); o de 45 letras usa as duas linhas e termina em "…" (inteiro no title).
      for (const line of lines) {
        if (line.text === long) expect(line.lines, `${width} ${line.text}`).toBe(2)
        else expect(line.cut, `${width} ${line.text}`).toBe(false)
      }
    }
    // O "·" entre os idiomas e a versão não sobra sozinho no fim de uma linha.
    const dot = page.locator('footer span[aria-hidden]').filter({ hasText: '·' })
    await expect(dot).toBeHidden()
    const [languages, version] = await Promise.all([page.locator('footer [role=group]').boundingBox(), page.locator('footer').getByText(/^Lume \d/).boundingBox()])
    expect(version!.y).toBeGreaterThan(languages!.y + languages!.height - 1)
  }
})


test('cofre ilegível no idioma da tela, sem contagem inventada e com o começo do id para o terminal', async ({ page }) => {
  await vaultAtGate(page)
  // O servidor manda sempre "Cofre ilegível" (não há nome que se leia num arquivo danificado).
  const damaged = (id: string) => ({
    id: id.repeat(32),
    name: 'Cofre ilegível',
    ownerFirstName: '',
    ownerLastName: '',
    initials: '',
    emailHint: '',
    photo: null,
    createdAt: '',
    lastOpenedAt: null,
    entries: 0,
    status: 'error',
  })
  await page.route('**/api/vaults', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const real = (await (await route.fetch()).json()) as unknown[]
    await route.fulfill({ json: [damaged('c'), damaged('d'), ...real] })
  })
  await page.goto('/')
  for (const [language, name, entries, opened] of [
    ['English', 'Unreadable vault', 'No entries', 'Not opened yet'],
    ['Español', 'Bóveda ilegible', 'Ningún movimiento', 'Aún no abierta'],
    ['Português', 'Cofre ilegível', 'Nenhum lançamento', 'Ainda não aberto'],
  ]) {
    await page.getByRole('button', { name: language, exact: true }).click()
    const cards = page.getByRole('listitem').filter({ has: page.locator('[aria-disabled=true]') })
    await expect(cards).toHaveCount(2)
    for (const [i, id] of ['cccccccc', 'dddddddd'].entries()) {
      const card = cards.nth(i)
      await expect(card.getByRole('button')).toHaveAttribute('title', name)
      // Os dois arquivos se distinguem pelo começo do id, que é o que o `restore --cofre` aceita.
      await expect(card).toContainText(`--cofre ${id}`)
      await expect(card).toContainText('docs/operacao.md')
      // Nem quantos lançamentos tem nem quando foi aberto: de um arquivo ilegível não se sabe.
      await expect(card).not.toContainText(entries)
      await expect(card).not.toContainText(opened)
    }
  }
})

test('criar no celular de 320 px: nome e sobrenome cabem no cartão, sem rolar para o lado', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Criar novo cofre/ }).click()
  const first = page.getByLabel('Nome', { exact: true })
  await expect(first).toBeVisible()
  // Antes, os dois campos ficavam com 280 px e passavam 8 px da tela.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const field of [first, page.getByLabel('Sobrenome')]) {
    const box = (await field.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(320 - 16)
  }
  // Os botões do rodapé também ficam no cartão, nos três passos e em espanhol (antes, "Continuar"
  // ia até 321 px e "Crear bóveda" até 320, com o cartão terminando em 300).
  const inside = async () => {
    const card = (await page.locator('form').filter({ has: page.getByRole('button', { name: /Continu|Crear|Criar/ }) }).boundingBox())!
    for (const button of await page.locator('form button[type=submit], form button:has-text("Cancelar"), form button:has-text("Atrás"), form button:has-text("Voltar")').all()) {
      const box = (await button.boundingBox())!
      expect(box.x + box.width, await button.textContent()).toBeLessThanOrEqual(card.x + card.width - 8)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  }
  for (const language of ['Português', 'Español']) {
    await page.getByRole('button', { name: language, exact: true }).click()
    await inside()
  }
  await page.getByLabel('Nombre de la bóveda').fill(`Estrecha ${Date.now() % 100000}`)
  await page.getByLabel('Nombre', { exact: true }).fill('Ana')
  await page.getByLabel('Correo', { exact: true }).fill('ana@example.com')
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirmar contraseña').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continuar' }).click()
  await expect(page.getByRole('button', { name: 'Crear bóveda' })).toBeVisible()
  await inside()
})

test('esqueci a senha com o código: foco no código novo, arquivo com a data do computador e sair pergunta antes', async ({ page }) => {
  const { vault, recoveryCode } = await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await page.getByLabel('E-mail').fill(EMAIL)
  await page.getByLabel('Código de recuperação').fill(recoveryCode)
  await page.getByLabel('Nova senha', { exact: true }).fill('minha senha nova')
  await page.getByLabel('Confirmar nova senha').fill('minha senha nova')
  await page.getByRole('button', { name: 'Trocar a senha e entrar' }).click()
  const title = page.getByRole('heading', { name: 'Guarde seu código de recuperação' })
  await expect(title).toBeVisible(SLOW_CRYPTO)
  await expect(title).toBeFocused()

  // A data do arquivo é a deste computador: em UTC, às 21:30 de 31/12 no Brasil saía 1º de janeiro.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar .txt' }).click()])
  const text = await (await import('node:fs/promises')).readFile((await download.path())!, 'utf-8')
  const today = await page.evaluate(() => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date()))
  expect(text).toContain(`Gerado em: ${today}`)

  // Com o código na tela, fechar ou recarregar a aba pergunta antes (o antigo já não vale).
  let asked = ''
  page.on('dialog', (dialog) => {
    asked = dialog.type()
    void dialog.dismiss()
  })
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => asked).toBe('beforeunload')
})

test('esqueci a senha: depois de muitos códigos errados, o leitor de tela ouve quanto falta esperar', async ({ page }) => {
  const { vault } = await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await page.getByLabel('E-mail').fill(EMAIL)
  await page.getByLabel('Nova senha', { exact: true }).fill('minha senha nova')
  await page.getByLabel('Confirmar nova senha').fill('minha senha nova')
  const code = page.getByLabel('Código de recuperação')
  const submit = page.getByRole('button', { name: /^(Trocar a senha e entrar|Muitas tentativas)/ })
  for (let i = 0; i < 6 && !/Muitas/.test((await submit.textContent()) ?? ''); i++) {
    await code.fill(`AAAAA-BBBBB-CCCCC-DDDD${i}`)
    await submit.click()
    await expect(code).toHaveAccessibleDescription('E-mail ou código incorretos.')
  }
  await expect(submit).toHaveText(/Muitas tentativas\. Tente de novo em \d+ s\./)
  // Como na tela de Entrar: antes, só o botão mudava, e o leitor de tela não ouvia a espera.
  await expect(page.getByRole('status').filter({ hasText: /Muitas tentativas\. Tente de novo em \d+ s\./ })).toHaveCount(1)

  // Com a espera já correndo (outra aba, ou a página recarregada): o aviso vem de novo, e o foco
  // fica no código, como em Entrar fica na senha (e não no corpo da página).
  await page.reload()
  await page.getByRole('button', { name: new RegExp(vault.name) }).click()
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await page.getByLabel('E-mail').fill(EMAIL)
  await code.fill('AAAAA-BBBBB-CCCCC-DDDDD')
  await page.getByLabel('Nova senha', { exact: true }).fill('minha senha nova')
  await page.getByLabel('Confirmar nova senha').fill('minha senha nova')
  await submit.click()
  await expect(submit).toHaveText(/Muitas tentativas/)
  await expect(page.getByRole('status').filter({ hasText: /Muitas tentativas\. Tente de novo em \d+ s\./ })).toHaveCount(1)
  await expect(code).toBeFocused()
})

test('arquivo do cofre sumiu com ele aberto: o aviso diz isso, e não que nada se perdeu', async ({ page }) => {
  const { vault } = await createVault(page)
  await page.goto('/#/banks')
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  // O arquivo sai da pasta (apagado ou movido): o Lume encerra a sessão e o cofre some da lista.
  await page.request.delete('/api/session', { headers: H })
  await page.route('**/api/vaults', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const real = (await (await route.fetch()).json()) as { id: string }[]
    await route.fulfill({ json: real.filter((v) => v.id !== vault.id) })
  })
  await page.getByRole('button', { name: 'Novo banco' }).click()
  await page.getByRole('dialog').getByLabel('Nome').fill('Cofrinho')
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText(/O cofre que estava aberto não está mais na pasta do Lume/)).toBeVisible()
  await expect(page.getByText(/nada do que você fez se perdeu/)).toHaveCount(0)
})

test('idioma escolhido na tela trancada vale só para a tela de entrada, como ao entrar normalmente', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/banks')
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  await page.request.delete('/api/session', { headers: H })
  await page.getByRole('button', { name: 'Novo banco' }).click()
  await page.getByRole('dialog').getByLabel('Nome').fill('Cofrinho')
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText(/Sua sessão expirou/)).toBeVisible()

  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByLabel('Email', { exact: true }).fill(EMAIL)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  // O cofre continua em português (antes, a escolha da tela trancada ia para o cofre, e para as
  // outras abas dele); o banco feito antes de trancar é gravado.
  await expect(page.getByRole('listitem').filter({ hasText: 'Cofrinho' })).toBeVisible(SLOW_CRYPTO)
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  const session = (await (await page.request.get('/api/session')).json()) as { settings: { language: string } }
  expect(session.settings.language).toBe('pt')
})

test('endereço de outro cofre: entrando em outro pela tela trancada ou depois do Voltar, abre no Início', async ({ page, context }) => {
  const stamp = Date.now() % 100_000
  const first = await createVault(page, { name: `Endereço um ${stamp}` })
  const third = await createVault(page, { name: `Endereço três ${stamp}` })
  const login = (vaultId: string, p: Page = page) => p.request.post(`/api/vaults/${vaultId}/session`, { headers: H, data: { email: EMAIL, password: PASSWORD } })
  expect((await login(first.vault.id)).status()).toBe(200)
  await page.goto('/#/transactions?q=padaria')
  await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible()
  // Outra aba entra em outro cofre: esta tranca.
  const other = await context.newPage()
  await mockApi(other)
  const second = await createVault(other, { name: `Endereço dois ${stamp}` })
  await other.goto('/')
  await other.evaluate((vaultId) => new BroadcastChannel('lume.session').postMessage({ type: 'opened', vaultId }), second.vault.id)
  await expect(page.getByText('Outra janela abriu um cofre diferente.')).toBeVisible()
  await page.getByRole('button', { name: 'Todos os cofres' }).click()
  await page.getByRole('button').filter({ hasText: third.vault.name }).click()
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  // Antes: o terceiro cofre abria em Lançamentos com a busca "padaria" do primeiro.
  await expect(page.locator('#main h1')).toContainText('Maria', SLOW_CRYPTO)
  expect(new URL(page.url()).hash).toBe('#/')

  // Sair e voltar com o Voltar do navegador para a tela filtrada: o próximo cofre abre no Início.
  await page.goto('/#/transactions?q=farm%C3%A1cia')
  await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible()
  // Outra tela depois da busca: a busca fica numa entrada anterior do histórico.
  await page.evaluate(() => (location.hash = '#/banks'))
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  await page.getByRole('button', { name: 'Conta e cofre' }).click()
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
  await page.goBack()
  await expect.poll(() => new URL(page.url()).hash).toContain('transactions')
  await page.getByRole('button').filter({ hasText: first.vault.name }).click()
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.locator('#main h1')).toContainText('Maria', SLOW_CRYPTO)
  expect(new URL(page.url()).hash).toBe('#/')

  // Voltar e recarregar a página antes de entrar em outro cofre: também abre no Início.
  await page.goto('/#/transactions?q=farm%C3%A1cia')
  await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible()
  await page.evaluate(() => (location.hash = '#/banks'))
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  await page.getByRole('button', { name: 'Conta e cofre' }).click()
  await page.getByRole('menuitem', { name: 'Sair' }).click()
  await expect(page.getByRole('heading', { name: 'Escolha um cofre' })).toBeVisible()
  await page.goBack()
  await expect.poll(() => new URL(page.url()).hash).toContain('transactions')
  await page.reload()
  await page.getByRole('button').filter({ hasText: third.vault.name }).click()
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.locator('#main h1')).toContainText('Maria', SLOW_CRYPTO)
  expect(new URL(page.url()).hash).toBe('#/')
})

test('código na tela e outra aba entra em outro cofre: entrar leva à senha deste, sem mexer no outro', async ({ page, context }) => {
  await vaultAtGate(page)
  await page.goto('/')
  await page.getByRole('button', { name: /Criar novo cofre/ }).click()
  const name = `Código e aba ${Date.now() % 100000}`
  await page.getByLabel('Nome do cofre').fill(name)
  await page.getByLabel('Nome', { exact: true }).fill('Ana')
  await page.getByLabel('E-mail').fill('ana@example.com')
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirmar senha').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByRole('button', { name: 'Criar cofre' }).click()
  await expect(page.getByRole('heading', { name: 'Guarde seu código de recuperação' })).toBeVisible(SLOW_CRYPTO)

  // Outra aba (mesmo navegador, mesmo cookie) entra em outro cofre, com o código dele ainda não guardado.
  const other = await context.newPage()
  await mockApi(other)
  const second = await createVault(other, { keepRecoveryReminder: true })
  await other.goto('/')
  await other.evaluate((vaultId) => new BroadcastChannel('lume.session').postMessage({ type: 'opened', vaultId }), second.vault.id)

  await page.getByLabel('Guardei o código em lugar seguro').check()
  await page.getByRole('button', { name: 'Entrar no cofre' }).click()
  // Antes: "Não deu para entrar. Tente de novo." para sempre. Agora, a senha deste cofre.
  await expect(page.getByText('Outra janela abriu um cofre diferente.')).toBeVisible()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await expect(page.getByLabel('Senha', { exact: true })).toBeVisible()
  await expect(page.getByText('Não deu para entrar')).toHaveCount(0)
  // E o "Guardei" daqui não marcou o código do outro cofre como guardado.
  const account = (await (await other.request.get('/api/account')).json()) as { recovery: { confirmed: boolean } }
  expect(account.recovery.confirmed).toBe(false)
})

/** Tela trancada com um banco ainda não gravado (a sessão venceu ao salvar). */
async function lockedWithPendingBank(page: Page) {
  const created = await createVault(page)
  await page.goto('/#/banks')
  await expect(page.getByRole('heading', { name: 'Bancos' })).toBeVisible()
  await page.request.delete('/api/session', { headers: H })
  await page.getByRole('button', { name: 'Novo banco' }).click()
  await page.getByRole('dialog').getByLabel('Nome').fill('Cofrinho')
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText(/Sua sessão expirou/)).toBeVisible()
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await page.getByLabel('E-mail').fill(EMAIL)
  await page.getByLabel('Código de recuperação').fill(created.recoveryCode)
  await page.getByLabel('Nova senha', { exact: true }).fill('minha senha nova')
  await page.getByLabel('Confirmar nova senha').fill('minha senha nova')
  await page.getByRole('button', { name: 'Trocar a senha e entrar' }).click()
  await expect(page.getByRole('heading', { name: 'Guarde seu código de recuperação' })).toBeVisible(SLOW_CRYPTO)
  await page.getByLabel('Guardei o código em lugar seguro').check()
  return created
}

test('esqueci a senha na tela trancada: o que a sessão vencida não gravou entra no cofre', async ({ page }) => {
  await lockedWithPendingBank(page)
  await page.getByRole('button', { name: 'Entrar no cofre' }).click()
  // Antes, o cofre abria do zero e o banco se perdia (entrando com a senha, ele ficava).
  await expect(page.getByRole('listitem').filter({ hasText: 'Cofrinho' })).toBeVisible()
  await expect(page.getByText('Salvo no cofre')).toBeVisible()
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: { banks: { name: string }[] } }
  expect(saved.data.banks.map((b) => b.name)).toContain('Cofrinho')
})

test('esqueci a senha na tela trancada e outra aba entra em outro cofre: entrar leva à senha, com o aviso', async ({ page, context }) => {
  const { vault } = await lockedWithPendingBank(page)
  const other = await context.newPage()
  await mockApi(other)
  const second = await createVault(other)
  await other.goto('/')
  await other.evaluate((vaultId) => new BroadcastChannel('lume.session').postMessage({ type: 'opened', vaultId }), second.vault.id)
  await page.getByRole('button', { name: 'Entrar no cofre' }).click()
  // Antes, "Entrar no cofre" não fazia nada (o cartão ficava, sem aviso).
  await expect(page.getByText('Outra janela abriu um cofre diferente.')).toBeVisible()
  await expect(page.getByRole('heading', { name: vault.name })).toBeVisible()
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill('minha senha nova')
  await page.getByRole('button', { name: 'Entrar' }).click()
  // E o banco que faltava gravar ainda vai para o cofre.
  await expect(page.getByRole('listitem').filter({ hasText: 'Cofrinho' })).toBeVisible(SLOW_CRYPTO)
  await expect(page.getByText('Salvo no cofre')).toBeVisible()
})
