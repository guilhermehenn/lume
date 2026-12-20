// O "hoje" dos testes sai do fuso do processo do Node; o do app, do fuso do navegador
// (playwright.config.ts põe os dois em FUSO_DOS_TESTES). Fusos diferentes só quebram os testes de
// datas em algumas horas do dia (no CI em UTC, das 21h à meia-noite de Brasília): esta conferência
// falha a qualquer hora.
import { expect, test } from './fixtures'

test('os testes e o navegador estão no mesmo fuso', async ({ page }) => {
  const doNavegador = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  expect(doNavegador).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
})
