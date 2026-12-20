import { defineConfig, devices } from '@playwright/test'

// Testes de ponta a ponta no build (frontend/dist) servido pelo back-end de verdade, com uma pasta
// de dados temporária (scripts/e2e-server.mjs). Cotações e notícias são simuladas (page.route).
// Navegador: Edge no Windows, Chrome nos demais. Para outro: LUME_BROWSER=chrome|msedge
// ou LUME_CHROME_PATH=/caminho/do/navegador.

// Um fuso só para o navegador e para o processo dos testes. O "hoje" dos testes (TODAY em
// fixtures.ts, as funções de src/lib/dates, new Date()) sai do fuso do processo; o do app, do fuso
// do navegador. Com o processo em UTC (o CI do GitHub), das 21h à meia-noite de Brasília os testes
// já estavam no dia seguinte e esperavam "Em 3 dias" onde o app mostrava, certo, "Em 4 dias".
// Definido aqui, vale também para os workers e o servidor, que herdam o ambiente.
export const FUSO_DOS_TESTES = 'America/Sao_Paulo'
process.env.TZ = FUSO_DOS_TESTES

const executablePath = process.env.LUME_CHROME_PATH
const channel = executablePath ? undefined : (process.env.LUME_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome'))

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  // No CI, um teste que falha por tempo roda de novo (até 2 vezes); fora dele, não.
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    // Numérico: as chamadas diretas à API (page.request) saem do Node, que pergunta ao sistema, e
    // nem todo sistema resolve lume.localhost. O endereço do navegador é testado em address.spec.ts.
    baseURL: 'http://127.0.0.1:4173',
    locale: 'pt-BR',
    timezoneId: FUSO_DOS_TESTES,
    colorScheme: 'dark',
    acceptDownloads: true,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 }, launchOptions: executablePath ? { executablePath } : {} },
    },
  ],
  webServer: {
    command: 'node scripts/e2e-server.mjs 4173',
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: false,
    timeout: 90_000,
  },
})
