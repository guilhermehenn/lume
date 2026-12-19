// Escolhas com a cara do Lume, não a do navegador: o "×" e o Esc da busca, a caixa de seleção do
// código de recuperação e das listas (com contraste nos dois temas) e os painéis de lista e de menu
// que abrem para cima (crescem do lado certo e não rolam a tela de trás).

import type { Locator } from '@playwright/test'
import { contrastRatio, createVault, expect, mockApi, PASSWORD, test } from './fixtures'

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

/** Contraste da borda (anel) de um elemento sobre o que está atrás dele. */
async function ringContrast(locator: Locator): Promise<number> {
  const ring = await locator.evaluate((el) => {
    // O anel do Tailwind é uma das sombras (a que tem espalhamento): "cor 0px 0px 0px 1.5px".
    const shadows = getComputedStyle(el).boxShadow.split(/,(?![^(]*\))/)
    for (const shadow of shadows) {
      const color = shadow.match(/(rgba?|oklab|oklch|color)\([^)]*\)/)?.[0]
      const lengths = shadow.replace(color ?? '', '').match(/-?[\d.]+px/g) ?? []
      if (color && lengths.length >= 4 && parseFloat(lengths[3]) > 0) return color
    }
    return ''
  })
  expect(ring, 'a caixa tem um anel').not.toBe('')
  // O anel vira a cor do texto da caixa vazia (sem fundo próprio, e sem a transição de cor): o
  // contraste é medido contra o que está atrás.
  await locator.evaluate((el, color) => Object.assign((el as HTMLElement).style, { transition: 'none', color }), ring)
  return contrastRatio(locator)
}

/** Y da origem da animação em relação à altura do painel: 0 = cresce de cima, 1 = cresce de baixo. */
async function originY(panel: Locator): Promise<number> {
  return panel.evaluate((el) => {
    // Altura sem a escala da animação (a origem é medida no tamanho final).
    const [, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat)
    return y / (el as HTMLElement).offsetHeight
  })
}

test('busca: o "×" é o do Lume, limpa e devolve o foco; Esc com texto limpa e para no campo', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  const search = page.getByPlaceholder('Buscar por nome, categoria, banco, observação ou valor')
  const clear = page.locator('label').filter({ has: search }).getByRole('button', { name: 'Limpar busca' })
  // O "×" do navegador fica escondido (regra do Lume); o do Lume só aparece com texto.
  const hidden = await page.evaluate(() => {
    const rules = (list: CSSRuleList): CSSRule[] => [...list].flatMap((r) => ('cssRules' in r ? [r, ...rules((r as CSSGroupingRule).cssRules)] : [r]))
    return [...document.styleSheets].flatMap((sheet) => rules(sheet.cssRules)).some(
      (r) => r instanceof CSSStyleRule && r.selectorText.includes('::-webkit-search-cancel-button') && r.style.display === 'none',
    )
  })
  expect(hidden).toBe(true)
  await expect(clear).toHaveCount(0)
  await search.fill('mercado')
  await expect(clear).toBeVisible()
  await clear.click()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(clear).toHaveCount(0)
  await page.keyboard.type('feira')
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
})

test('código de recuperação: a caixa de seleção é a do Lume, marca pelo mouse e pelo teclado', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/account')
  await page.getByRole('button', { name: 'Gerar novo código' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Senha atual').fill(PASSWORD)
  await sheet.getByRole('button', { name: 'Gerar', exact: true }).click()
  const box = sheet.getByRole('checkbox', { name: 'Guardei o código em lugar seguro' })
  await expect(box).not.toBeChecked()
  // A do navegador fica invisível (continua sendo a de verdade); a que aparece é a do Lume.
  expect(await box.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
  const drawn = box.locator('xpath=following-sibling::span[1]/span')
  await expect(drawn).toBeVisible()
  expect(await ringContrast(drawn)).toBeGreaterThanOrEqual(3)
  // O clique em qualquer ponto do cartão (no texto, por exemplo) marca.
  const card = page.locator('label').filter({ has: page.getByRole('checkbox', { name: 'Guardei o código em lugar seguro' }) })
  await card.click({ position: { x: 120, y: 20 } })
  await expect(box).toBeChecked()
  await expect(drawn.locator('svg')).toBeVisible()
  await expect.poll(() => contrastRatio(drawn.locator('svg'))).toBeGreaterThanOrEqual(4.5)
  // Pelo teclado: Espaço desmarca e o cartão mostra o foco.
  await box.focus()
  await page.keyboard.press('Space')
  await expect(box).not.toBeChecked()
  await expect(drawn.locator('svg')).toHaveCount(0)
  expect(await card.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/2px/)
  await expect(sheet.getByRole('button', { name: 'Pronto' })).toBeDisabled()
})

test('código de recuperação no alto contraste do Windows: a caixa vazia e o foco continuam à vista', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await createVault(page)
  await page.goto('/#/account')
  await page.getByRole('button', { name: 'Gerar novo código' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Senha atual').fill(PASSWORD)
  await sheet.getByRole('button', { name: 'Gerar', exact: true }).click()
  const box = sheet.getByRole('checkbox', { name: 'Guardei o código em lugar seguro' })
  await expect(box).not.toBeChecked()
  // As cores forçadas apagam sombras (o anel): a caixa precisa de uma borda de verdade.
  const drawn = box.locator('xpath=following-sibling::span[1]/span')
  const border = await drawn.evaluate((el) => {
    const css = getComputedStyle(el)
    return { style: css.borderTopStyle, width: parseFloat(css.borderTopWidth) }
  })
  expect(border.style).toBe('solid')
  expect(border.width).toBeGreaterThanOrEqual(1)
  // O foco no cartão também: um contorno, não só a sombra.
  await box.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Space')
  const card = page.locator('label').filter({ has: page.getByRole('checkbox', { name: 'Guardei o código em lugar seguro' }) })
  const outline = await card.evaluate((el) => {
    const css = getComputedStyle(el)
    return { style: css.outlineStyle, width: parseFloat(css.outlineWidth) }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThanOrEqual(2)
})

for (const theme of ['dark', 'light'] as const) {
  test(`listas de várias escolhas (${theme === 'dark' ? 'escuro' : 'claro'}): a caixa tem borda visível e o ✓ legível`, async ({ page }) => {
    await createVault(page, { settings: { theme } })
    await page.goto('/#/reports?tab=custom')
    await page.getByRole('button', { name: 'Categorias' }).click()
    const option = page.getByRole('option', { name: /^Mercado/ })
    const drawn = option.locator('span[aria-hidden]').first()
    expect(await ringContrast(drawn)).toBeGreaterThanOrEqual(3)
    await option.click()
    await expect(option).toHaveAttribute('aria-selected', 'true')
    // A cor muda com transição: mede quando ela termina.
    await expect.poll(() => contrastRatio(drawn.locator('svg'))).toBeGreaterThanOrEqual(4.5)
  })
}

test('listas e menus que abrem para cima crescem de baixo, e rolar a lista não rola a folha', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 640 })
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog', { name: 'Nova despesa' })
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  // A categoria fica embaixo na folha: a lista abre para cima. A folha termina de abrir antes (com a
  // folha ainda subindo, a posição da lista é calculada com a categoria mais para cima).
  await expect(page.locator('[data-enter]')).toHaveCount(0)
  await sheet.locator('#entry-category').click()
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  await expect(list).toHaveAttribute('data-anchor', /^top/)
  expect(await originY(list)).toBeCloseTo(1, 1)
  expect(await list.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe('contain')
  // A lista termina de abrir antes do Esc (fechada no meio da entrada, ela podia ficar na tela)
  await expect(page.locator('[data-enter]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // O menu da conta, no pé da barra lateral, abre para cima.
  await page.getByRole('button', { name: 'Conta e cofre' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-anchor', /^top/)
  expect(await originY(menu)).toBeCloseTo(1, 1)
})

test('painel de lista que abre para baixo continua crescendo de cima', async ({ page }) => {
  await createVault(page)
  await page.goto('/#/transactions')
  await page.keyboard.press('n')
  const sheet = page.getByRole('dialog', { name: 'Nova despesa' })
  await expect(sheet.locator('#entry-amount')).toBeFocused()
  await sheet.locator('#entry-category').click()
  const list = page.getByRole('listbox')
  await expect(list).toHaveAttribute('data-anchor', /^bottom/)
  expect(await originY(list)).toBeCloseTo(0, 1)
})
