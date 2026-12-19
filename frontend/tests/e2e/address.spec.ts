// O endereço do Lume no navegador: http://lume.localhost:PORTA, uma origem só dele. O cookie da
// sessão, os dados do navegador e os ícones guardados não se misturam com os de outro app local
// que use 127.0.0.1 (o endereço numérico continua abrindo, para quem tem um favorito antigo).
//
// Só o navegador vai a lume.localhost (ele resolve *.localhost sozinho); as chamadas diretas à
// API (page.request) saem do Node pelo endereço numérico.

import { createVault, EMAIL, expect, mockApi, PASSWORD, test } from './fixtures'

const H = { 'X-App-Request': '1' }

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('lume.localhost abre o Lume, com sessão e dados do navegador separados do 127.0.0.1', async ({ page, baseURL }) => {
  const port = new URL(baseURL!).port
  const named = `http://lume.localhost:${port}`
  const name = `Endereço ${Date.now()}`
  await createVault(page, { name })
  await page.request.delete('/api/session', { headers: H })

  // Um dado deixado no endereço numérico (por outro app que usou a mesma porta, por exemplo)...
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('outro-app.preferencias', 'tema-vermelho'))

  await page.goto(`${named}/`)
  await expect(page).toHaveTitle('Lume')
  // ...não aparece no endereço do Lume.
  expect(await page.evaluate(() => localStorage.getItem('outro-app.preferencias'))).toBeNull()
  const icon = await page.locator('link[rel~="icon"][type="image/svg+xml"]').getAttribute('href')
  expect(icon).toBe('/favicon.svg?lume')

  // A tela de entrada já pode vir no cofre aberto por último, ou na lista de cofres.
  const heading = page.getByRole('heading', { name, level: 1 })
  const card = page.getByRole('button', { name: new RegExp(name) })
  await expect(heading.or(card)).toBeVisible()
  if (!(await heading.isVisible())) await card.click()
  await expect(heading).toBeVisible()
  await page.getByLabel('E-mail').fill(EMAIL)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('button', { name: 'Conta e cofre' })).toBeVisible()

  // O cookie da sessão é só de lume.localhost: um app em 127.0.0.1 (qualquer porta) não o recebe.
  const sessions = (await page.context().cookies()).filter((c) => c.name === 'lume_session')
  expect(sessions.map((c) => c.domain)).toEqual(['lume.localhost'])
})
