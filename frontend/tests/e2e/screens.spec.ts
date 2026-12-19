import { readFileSync } from 'node:fs'
import type { Locator } from '@playwright/test'
import { brl, contrastRatio, CURRENT_MONTH_LABEL, DATA_YEAR, expect, loadSample, mockApi, PREVIOUS_MONTH, skipOnboarding, test } from './fixtures'

test.beforeEach(async ({ page }) => {
  await mockApi(page)
  await skipOnboarding(page)
})

test('bancos: criar, tornar principal e excluir movendo lançamentos', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/banks')
  await page.getByRole('button', { name: 'Novo banco' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Nome').fill('Cofrinho')
  await sheet.locator('#bank-kind').click()
  await page.getByRole('option', { name: 'Dinheiro em espécie' }).click()
  await sheet.locator('#bank-initial').click()
  await page.keyboard.type('25000')
  await page.keyboard.press('-')
  await expect(sheet.locator('#bank-initial')).toHaveValue(brl('−R$ 250,00'))
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText('Banco salvo')).toBeVisible()
  const carteira = page.getByRole('listitem').filter({ hasText: 'Cofrinho' })
  await expect(carteira).toContainText('−R$ 250,00')

  await carteira.getByRole('button', { name: 'Mais opções' }).click()
  await page.getByRole('menuitem', { name: 'Tornar principal' }).click()
  await expect(page.getByText('Cofrinho agora é o principal')).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Principal' })).toHaveCount(1)

  const nubank = page.getByRole('listitem').filter({ hasText: 'Nubank' })
  await nubank.getByRole('button', { name: 'Mais opções' }).click()
  await page.getByRole('menuitem', { name: 'Excluir' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('lançamentos usam este banco')
  // O destino sugerido é o principal; dá para trocar antes de confirmar.
  await expect(dialog.getByRole('button', { name: 'Mover lançamentos para' })).toContainText('Cofrinho')
  await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
  await page.getByRole('option', { name: 'Itaú' }).click()
  await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
  await expect(page.getByText(/^Nubank excluído\. \d+ lançamentos foram para Itaú\.$/)).toBeVisible()
  await expect(nubank).toHaveCount(0)
  // O aviso dos dados de exemplo (com o seu "Desfazer") pode ainda estar na tela.
  await page.locator('[data-toaster] > div', { hasText: 'Nubank excluído' }).getByRole('button', { name: 'Desfazer' }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Nubank' })).toHaveCount(1)
})

test('categorias: criar com ícone, renomear e excluir com transferência', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/categories')
  await page.getByRole('button', { name: 'Nova categoria' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Nome').fill('Academia')
  await sheet.getByRole('radio', { name: 'Haltere' }).click()
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText('Categoria salva')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Academia/ })).toBeVisible()

  await page.getByRole('button', { name: /^Lazer/ }).click()
  await sheet.getByLabel('Nome').fill('Lazer e hobbies')
  await sheet.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Lazer e hobbies/ })).toBeVisible()

  await page.getByRole('button', { name: /^Mercado/ }).click()
  await sheet.getByRole('button', { name: 'Excluir' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('usam esta categoria')
  await dialog.getByRole('button', { name: 'Mover lançamentos para' }).click()
  await page.getByRole('option', { name: 'Academia' }).click()
  await dialog.getByRole('button', { name: 'Mover e excluir' }).click()
  await expect(page.getByText('Categoria Mercado excluída')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Mercado/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Academia/ })).toContainText('lançamentos')

  // Receitas
  await page.getByRole('radio', { name: 'Receitas' }).click()
  await expect(page.getByRole('button', { name: /^Salário/ })).toBeVisible()
})

test('lançamentos: filtros, busca, meses e atalho /', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/transactions')
  await expect(page.getByRole('heading', { name: 'Lançamentos' })).toBeVisible()
  await page.getByRole('button', { name: 'Mês anterior' }).click()
  await expect(page).toHaveURL(new RegExp(`month=${PREVIOUS_MONTH}`))
  await page.getByRole('radio', { name: 'Investimentos' }).click()
  await expect(page).toHaveURL(/kind=investment/)
  await expect(page.getByRole('button', { name: /HGLG11/ }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Netflix/ })).toHaveCount(0)
  await page.getByRole('radio', { name: 'Tudo' }).click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('/')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.keyboard.type('netflix')
  // A busca vale para todos os meses (Netflix é cobrado todo mês nos dados de exemplo)
  await expect.poll(() => page.getByRole('button', { name: /Netflix/ }).count()).toBeGreaterThanOrEqual(5)
  await page.getByRole('searchbox').fill('zzzz')
  await expect(page.getByText('Nada encontrado com esses filtros.')).toBeVisible()
})

test('relatórios: todas as abas e relatório personalizado salvo', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/reports')
  await page.getByRole('button', { name: 'Período' }).click()
  await page.getByRole('option', { name: 'Últimos 3 meses' }).click()
  await expect(page.getByText('Taxa de poupança')).toBeVisible()
  await expect(page.getByText('Onde o dinheiro foi')).toBeVisible()
  await page.getByRole('radio', { name: 'Por categoria' }).click()
  await expect(page.getByRole('heading', { name: 'Onde o dinheiro foi' })).toBeVisible()
  await expect(page.getByRole('img', { name: /^Moradia \d/ })).toBeVisible()
  await page.getByRole('radio', { name: 'Evolução' }).click()
  await expect(page.getByRole('rowheader', { name: CURRENT_MONTH_LABEL })).toBeVisible()
  await page.getByRole('radio', { name: 'Investimentos' }).click()
  await page.getByRole('button', { name: 'Ano' }).click()
  await page.getByRole('option', { name: String(DATA_YEAR) }).click()
  await expect(page.getByText(`Posição em 31/12/${DATA_YEAR}`)).toBeVisible()
  await expect(page.getByRole('cell', { name: /HGLG11/ })).toBeVisible()
  await page.getByRole('radio', { name: 'Personalizado' }).click()
  await page.getByRole('button', { name: 'Agrupar por' }).click()
  await page.getByRole('option', { name: 'Pago a / Recebido de' }).click()
  await page.getByPlaceholder('Contém o texto').fill('uber')
  await expect(page.getByRole('rowheader', { name: 'Uber' })).toBeVisible()
  await page.getByLabel('Nome do relatório').fill('Corridas')
  await page.getByRole('button', { name: 'Salvar relatório' }).click()
  await expect(page.getByText('Relatório salvo')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Corridas', exact: true })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar CSV' }).click()
  const csv = readFileSync(await (await download).path(), 'utf8')
  expect(csv).toContain('Uber')
})

test('exportar: planilha do contador, CSVs, backup e relatório para imprimir', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/export')
  await page.getByRole('button', { name: /^Ano-calendário/ }).click()
  await page.getByRole('option', { name: String(DATA_YEAR) }).click()
  let download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Baixar planilha (.xlsx)' }).click()
  let file = await download
  expect(file.suggestedFilename()).toBe(`lume-ir-${DATA_YEAR}.xlsx`)
  await file.saveAs('test-results/lume-ir.xlsx')

  download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Receitas e despesas' }).click()
  file = await download
  expect(file.suggestedFilename()).toBe(`lume-lancamentos-${DATA_YEAR}.csv`)
  const csv = readFileSync(await file.path(), 'utf8')
  expect(csv.charCodeAt(0)).toBe(0xfeff)
  expect(csv).toContain('Data;Tipo;Categoria')

  download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Baixar backup (.json)' }).click()
  file = await download
  const backup = JSON.parse(readFileSync(await file.path(), 'utf8'))
  expect(backup.app).toBe('lume')
  expect(backup.data.transactions.length).toBeGreaterThan(50)
  await file.saveAs('test-results/backup.json')

  await page.getByRole('button', { name: 'Abrir relatório' }).click()
  await expect(page).toHaveURL(new RegExp(`#/print\\?year=${DATA_YEAR}`))
  await expect(page.getByRole('heading', { name: `Relatório anual ${DATA_YEAR}` })).toBeVisible()
  await expect(page.getByRole('cell', { name: /HGLG11/ })).toBeVisible()
})

test('configurações: idioma, tema, ocultar valores e restaurar backup', async ({ page }) => {
  await loadSample(page)
  await page.goto('/#/settings')
  await page.locator('#set-language').click()
  await page.getByRole('option', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Transactions' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await page.locator('#set-language').click()
  await page.getByRole('option', { name: 'Español' }).click()
  await expect(page.getByRole('heading', { name: 'Ajustes' })).toBeVisible()
  await page.locator('#set-language').click()
  await page.getByRole('option', { name: 'Português (Brasil)' }).click()

  await page.getByRole('radio', { name: 'Claro' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('radio', { name: 'Escuro' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)

  await page.getByRole('switch', { name: 'Ocultar valores' }).click()
  await page.goto('/#/')
  await expect(page.getByLabel('Valor oculto').first()).toBeVisible()
  await expect(page.getByText(/R\$ \d/)).toHaveCount(0)
  await page.keyboard.press('h')
  await expect(page.getByLabel('Valor oculto')).toHaveCount(0)

  // Moeda muda só a exibição
  await page.goto('/#/settings')
  await page.locator('#set-currency').click()
  await page.getByRole('option', { name: /Dólar americano/ }).click()
  await page.goto('/#/banks')
  await expect(page.getByText(/US\$/).first()).toBeVisible()
})

test('backup: restaurar arquivo, recusar arquivo inválido e apagar tudo', async ({ page }) => {
  await loadSample(page)
  const saved = (await (await page.request.get('/api/vault/data')).json()) as { data: unknown }
  const file = JSON.stringify({ app: 'lume', format: 1, exportedAt: '2026-11-20T10:00:00.000Z', data: saved.data })

  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
  await expect(page.getByText('Dados apagados')).toBeVisible()
  await expect(page.getByText('19 bancos · 24 categorias · nenhum lançamento · nenhuma transferência · nenhuma operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão')).toBeVisible()

  await page.locator('input[type=file]').setInputFiles({ name: 'ruim.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"outro"}') })
  await expect(page.getByText('Esse arquivo não é um backup do Lume.')).toBeVisible()

  await page.locator('input[type=file]').setInputFiles({ name: 'lume.json', mimeType: 'application/json', buffer: Buffer.from(file) })
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('20 de nov. de 2026')
  await dialog.getByRole('button', { name: 'Restaurar backup' }).click()
  await expect(page.getByText('Backup restaurado')).toBeVisible()
  await expect(page.getByText(/19 bancos · 24 categorias · \d{2,} lançamentos · \d+ transferências/)).toBeVisible()
  // Gravado no cofre: recarregando, continua lá. Espera a gravação terminar antes de recarregar
  // (com a máquina carregada, a cópia de segurança antes de trocar tudo leva alguns segundos, e
  // recarregar no meio descarta o que falta, como fechar a aba confirmando a saída).
  await expect.poll(async () => ((await (await page.request.get('/api/vault/data')).json()) as { data: { transactions: unknown[] } }).data.transactions.length).toBeGreaterThan(9)
  await page.reload()
  await expect(page.getByText(/19 bancos · 24 categorias · \d{2,} lançamentos · \d+ transferências/)).toBeVisible()
})

test('dados salvos sobrevivem a recarregar e outra aba', async ({ page, context }) => {
  await loadSample(page)
  const other = await context.newPage()
  await mockApi(other)
  await other.goto(`/#/transactions?month=${PREVIOUS_MONTH}`)
  await expect(other.getByRole('button', { name: /Netflix/ }).first()).toBeVisible()
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Apagar tudo' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar tudo' }).click()
  await expect(other.getByText('Nenhum lançamento neste mês.')).toBeVisible()
})

test('tela estreita: menu em gaveta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('link', { name: 'Relatórios' }).click()
  await expect(page.getByRole('heading', { name: 'Relatórios' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Relatórios' })).toBeHidden()
})

test.describe('Menu lateral', () => {
  // Os grupos e as telas de cada um, na ordem da barra (o Início fica sozinho, sem título).
  const GROUPS = {
    pt: { menu: 'Menu', groups: [['Dia a dia', ['Lançamentos', 'Cartões', 'Lembretes']], ['Patrimônio', ['Investimentos', 'Bancos']], ['Análise', ['Relatórios', 'Exportar']], ['Ajustes', ['Categorias', 'Configurações']]], home: 'Início' },
    en: { menu: 'Menu', groups: [['Day to day', ['Transactions', 'Cards', 'Reminders']], ['Assets', ['Investments', 'Banks']], ['Insights', ['Reports', 'Export']], ['Setup', ['Categories', 'Settings']]], home: 'Home' },
    es: { menu: 'Menú', groups: [['Día a día', ['Movimientos', 'Tarjetas', 'Recordatorios']], ['Patrimonio', ['Inversiones', 'Bancos']], ['Análisis', ['Informes', 'Exportar']], ['Organización', ['Categorías', 'Ajustes']]], home: 'Inicio' },
  } as const

  test('em grupos com título, na barra e na gaveta do celular, nos três idiomas; cada grupo é uma lista com nome', async ({ page }) => {
    for (const language of ['pt', 'en', 'es'] as const) {
      const expected = GROUPS[language]
      await skipOnboarding(page, { language })
      for (const [width, height] of [[1440, 900], [390, 844]] as const) {
        await page.setViewportSize({ width, height })
        await page.goto('/')
        await page.reload()
        if (width < 1024) await page.getByRole('button', { name: expected.menu, exact: true }).click()
        const nav = (width < 1024 ? page.getByRole('dialog') : page.locator('aside')).getByRole('navigation', { name: expected.menu })
        await expect(nav).toBeVisible()
        // Antes, os dez itens numa coluna só, sem grupos.
        await expect(nav.getByRole('list').first().getByRole('link')).toHaveText([expected.home])
        for (const [title, links] of expected.groups) {
          await expect(nav.getByRole('list', { name: title, exact: true }).getByRole('link'), `${language} ${width} ${title}`).toHaveText([...links])
        }
        await expect(nav.getByRole('link')).toHaveCount(10)
        // A barra (escondida) e a gaveta ficam montadas juntas: nenhum id repetido.
        expect(await page.evaluate(() => {
          const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
          return ids.filter((id, i) => ids.indexOf(id) !== i)
        })).toEqual([])
        if (width < 1024) await page.keyboard.press('Escape')
      }
    }
  })

  test('janela baixa: o alto e o pé sempre à vista, só o menu rola (com o esmaecido) e a tela aberta fica à vista', async ({ page }) => {
    const sidebar = page.locator('aside')
    const scroller = sidebar.locator('[data-nav-scroll]')
    for (const [width, height] of [[1093, 614], [1024, 600]] as const) {
      await page.setViewportSize({ width, height })
      for (const path of ['/', '/transactions', '/reports', '/categories', '/settings']) {
        await page.goto(`/#${path}`)
        await expect(sidebar.getByRole('link', { name: 'Início' })).toBeAttached()
        // Antes, a barra inteira rolava: a conta ficava fora da tela e "Salvo no cofre", na dobra.
        await expect(sidebar.getByRole('button', { name: 'Novo', exact: true }), `${width}×${height} ${path}`).toBeInViewport({ ratio: 1 })
        await expect(sidebar.getByRole('button', { name: 'Conta e cofre' }), `${width}×${height} ${path}`).toBeInViewport({ ratio: 1 })
        await expect(sidebar.getByRole('status')).toBeInViewport({ ratio: 1 })
        // A tela aberta fica inteira dentro da parte que rola.
        const current = sidebar.locator('[aria-current="page"]')
        await expect.poll(async () => {
          const [box, area] = await Promise.all([current.boundingBox(), scroller.boundingBox()])
          return box!.y >= area!.y - 0.5 && box!.y + box!.height <= area!.y + area!.height + 0.5
        }, `${width}×${height} ${path}`).toBe(true)
      }
      // Rolada até o alto, ela diz que há mais embaixo; no fim, que há mais em cima.
      await scroller.evaluate((el) => el.scrollTo(0, 0))
      await expect(scroller).toHaveAttribute('data-more-below', 'true')
      await expect(scroller).not.toHaveAttribute('data-more-above', /.*/)
      await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(scroller).toHaveAttribute('data-more-above', 'true')
      await expect(scroller).not.toHaveAttribute('data-more-below', /.*/)
    }
    // Com altura, nada rola e nada esmaece.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(scroller).not.toHaveAttribute('data-more-below', /.*/)
    await expect(scroller).not.toHaveAttribute('data-more-above', /.*/)
  })

  test('gaveta num celular baixo: o pé à vista, o menu rola, o Tab leva cada item para a vista e o link fecha a gaveta', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 560 })
    await page.goto('/')
    // O botão diz se a gaveta está aberta (antes, não dizia). Com ela aberta, o resto da página fica
    // fora da árvore de acessibilidade: daí o seletor CSS.
    const menu = page.locator('header button[aria-label="Menu"]')
    await expect(menu).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect(menu).toHaveAttribute('aria-expanded', 'true')
    const drawer = page.getByRole('dialog')
    await expect(drawer.getByRole('button', { name: 'Conta e cofre' })).toBeInViewport({ ratio: 1 })
    const links = drawer.getByRole('navigation').getByRole('link')
    await links.first().focus()
    for (let i = 1; i < 10; i++) {
      await page.keyboard.press('Tab')
      await expect(links.nth(i)).toBeFocused()
      await expect(links.nth(i), `item ${i}`).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Configurações', level: 1 })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(menu).toHaveAttribute('aria-expanded', 'false')
  })

  test('trocar de tela não leva o Tab para o menu: o primeiro Tab vai ao começo da página', async ({ page }) => {
    // Antes, a tela aberta era rolada para a vista com scrollIntoView, que no Chrome também move o
    // ponto de partida do Tab: abrindo em Configurações, o primeiro Tab caía em Ocultar valores.
    for (const [width, height] of [[1440, 900], [1093, 614]] as const) {
      await page.setViewportSize({ width, height })
      for (const path of ['/', '/settings', '/reports']) {
        await page.goto(`/#${path}`)
        await page.reload()
        await expect(page.locator('aside [aria-current="page"]')).toBeAttached()
        await page.keyboard.press('Tab')
        await expect(page.getByRole('link', { name: 'Pular para o conteúdo' }), `${width}×${height} ${path}`).toBeFocused()
      }
      // Trocando de tela por um link da página, o Tab segue da página, não do menu.
      await page.goto('/')
      await page.locator('main').getByRole('link', { name: 'Relatórios' }).first().press('Enter')
      await expect(page.getByRole('heading', { level: 1, name: 'Relatórios' })).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(page.locator('aside').getByRole('navigation')).not.toContainText(await page.evaluate(() => document.activeElement?.textContent ?? '\u0000'))
    }
  })

  test('leitor de tela: o título de cada grupo é lido uma vez (como nome da lista) e a gaveta se chama Menu', async ({ page }) => {
    await page.goto('/')
    // Antes, o título aparecia como parágrafo e de novo como nome da lista.
    const tree = await page.locator('aside').getByRole('navigation').ariaSnapshot()
    for (const title of ['Dia a dia', 'Patrimônio', 'Análise', 'Ajustes']) expect(tree.split(title).length - 1, `${title}\n${tree}`).toBe(1)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    // Antes, a gaveta era uma caixa de diálogo sem nome.
    await expect(page.getByRole('dialog', { name: 'Menu' }).getByRole('navigation')).toBeVisible()
  })

  test('janela de 768 px de altura: a lista inteira cabe, sem rolar e sem esmaecer', async ({ page }) => {
    for (const width of [1366, 1024]) {
      await page.setViewportSize({ width, height: 768 })
      await page.goto('/#/settings')
      const scroller = page.locator('aside [data-nav-scroll]')
      await expect(scroller).toBeAttached()
      // Antes, faltavam 5 px: a lista rolava e "Configurações" ficava esmaecido.
      expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(4)
      await expect(scroller).not.toHaveAttribute('data-more-below', /.*/)
      await expect(page.locator('aside').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    }
  })

  test('janela que encolhe (ou zoom) com a página aberta: a tela aberta volta para a vista', async ({ page }) => {
    // Sem animações, a passagem para menos de 480 px de altura mostrava o defeito sempre.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/#/settings')
    await expect(page.locator('aside [aria-current="page"]')).toHaveText('Configurações')
    // Antes, a lista ficava parada no alto e "Configurações" sumia embaixo até trocar de tela.
    for (const [width, height] of [[1093, 614], [1024, 500]] as const) {
      await page.setViewportSize({ width, height })
      await expect(page.locator('aside').getByRole('link', { name: 'Configurações' }), `${width}×${height}`).toBeInViewport({ ratio: 1 })
    }
    // Abaixo de 480 px de altura quem rola é a barra inteira: a passagem para lá também traz a tela
    // (antes, ela ficava em 558–590 px numa janela de 450).
    const bottomInWindow = (link: Locator) => link.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight + 0.5)
    await page.setViewportSize({ width: 1093, height: 614 })
    await page.reload()
    await expect(page.locator('aside').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 1093, height: 450 })
    await expect.poll(() => bottomInWindow(page.locator('aside').getByRole('link', { name: 'Configurações' }))).toBe(true)
    // Aberta no celular (a barra fica escondida) e depois alargada até a barra aparecer.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
    await page.setViewportSize({ width: 1093, height: 614 })
    await expect(page.locator('aside').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    // Celular girado com a gaveta aberta.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.getByRole('dialog').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    await expect.poll(() => bottomInWindow(page.getByRole('dialog').getByRole('link', { name: 'Configurações' }))).toBe(true)
  })

  test('janela baixa: o item focado com Tab ou Shift+Tab fica inteiro fora da borda esmaecida', async ({ page }) => {
    for (const [width, height] of [[1093, 614], [1024, 540], [1280, 600], [390, 560], [412, 520]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/')
      if (width < 1024) await page.getByRole('button', { name: 'Menu', exact: true }).click()
      const root = width < 1024 ? page.getByRole('dialog') : page.locator('aside')
      const scroller = root.locator('[data-nav-scroll]')
      const links = root.getByRole('navigation').getByRole('link')
      // Antes, a folga era menor que a borda esmaecida: em 1024×540, o item focado ficava 4 px sob ela.
      const clear = (i: number) =>
        links.nth(i).evaluate((el) => {
          const list = el.closest<HTMLElement>('[data-nav-scroll]')!
          const box = list.getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          const fade = 28 - 0.5
          return (!list.dataset.moreAbove || rect.top >= box.top + fade) && (!list.dataset.moreBelow || rect.bottom <= box.bottom - fade)
        })
      await expect(scroller).toHaveAttribute('data-more-below', 'true')
      await links.first().focus()
      for (let i = 1; i < 10; i++) {
        await page.keyboard.press('Tab')
        await expect(links.nth(i)).toBeFocused()
        await expect.poll(() => clear(i), `${width}×${height} Tab ${i}`).toBe(true)
      }
      for (let i = 8; i >= 0; i--) {
        await page.keyboard.press('Shift+Tab')
        await expect(links.nth(i)).toBeFocused()
        await expect.poll(() => clear(i), `${width}×${height} Shift+Tab ${i}`).toBe(true)
      }
    }
  })

  test('janela muito baixa (celular deitado): a gaveta inteira rola, como antes, e a tela aberta aparece', async ({ page }) => {
    for (const [width, height] of [[568, 320], [667, 375], [844, 390]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/#/settings')
      await page.getByRole('button', { name: 'Menu', exact: true }).click()
      const drawer = page.getByRole('dialog')
      // Antes, com o alto e o pé fixos, sobravam 21 px para a lista em 568×320, sem item inteiro.
      await expect(drawer.getByRole('link', { name: 'Configurações' }), `${width}×${height}`).toBeInViewport({ ratio: 1 })
      // O × rola junto com a gaveta (antes, ficava preso no canto, por cima dos itens que passavam).
      const close = drawer.getByRole('button', { name: 'Fechar', exact: true })
      const links = await drawer.getByRole('navigation').getByRole('link').all()
      // Descendo e depois subindo: é subindo que o item para no alto da gaveta.
      for (const link of [...links, ...[...links].reverse()]) {
        await link.focus()
        await expect(link, `${width}×${height} ${await link.innerText()}`).toBeInViewport({ ratio: 1 })
        const [a, b] = [(await link.boundingBox())!, (await close.boundingBox())!]
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
        expect(overlap, `${width}×${height} ${await link.innerText()} sob o ×`).toBe(false)
      }
      await drawer.getByRole('button', { name: 'Conta e cofre' }).focus()
      await expect(drawer.getByRole('button', { name: 'Conta e cofre' })).toBeInViewport({ ratio: 1 })
      await drawer.getByRole('navigation').getByRole('link').first().focus()
      await close.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    // Com 480 px ou mais, o alto e o pé voltam a ficar fixos e só a lista rola.
    await page.setViewportSize({ width: 390, height: 600 })
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Conta e cofre' })).toBeInViewport({ ratio: 1 })
  })

  test('nome e cofre compridos no pé: passando o mouse, aparecem inteiros', async ({ page }) => {
    await page.goto('/')
    const button = page.locator('aside').getByRole('button', { name: 'Conta e cofre' })
    const [name, vault] = await button.locator('.truncate').allInnerTexts()
    // Antes, o "…" escondia o resto sem dica nenhuma.
    await expect(button).toHaveAttribute('title', `${name} · ${vault}`)
    await button.click()
    const lines = page.getByRole('menu').locator('p.truncate')
    await expect(lines).toHaveCount(3)
    for (const line of await lines.all()) await expect(line).toHaveAttribute('title', /\S/)
  })

  test('janela baixa: a borda esmaece sem apagar o item seguinte, e cortar só o respiro da lista não esmaece', async ({ page }) => {
    await page.setViewportSize({ width: 1093, height: 614 })
    await page.goto('/')
    const scroller = page.locator('aside [data-nav-scroll]')
    await expect(scroller).toHaveAttribute('data-more-below', 'true')
    // Antes, a borda ia até 0%: o pedaço do item seguinte sumia e a lista parecia acabar num vão.
    // Agora ela para em 45%.
    const edgeAlpha = () =>
      scroller.evaluate((el) => {
        const stops = [...getComputedStyle(el).maskImage.matchAll(/rgba?\(([^)]*)\)/g)].map((m) => m[1].split(/[\s,/]+/).filter(Boolean))
        return Math.min(...stops.map((c) => (c.length > 3 ? Number(c[3]) : 1)))
      })
    expect(await edgeAlpha()).toBeGreaterThanOrEqual(0.4)
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight / 3))
    await expect(scroller).toHaveAttribute('data-more-above', 'true')
    expect(await edgeAlpha()).toBeGreaterThanOrEqual(0.4)
    // Com a janela só 3 px mais baixa que a lista inteira, nenhum item fica de fora: nada esmaece
    // (antes, o último item esmaecia pela metade).
    const missing = await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)
    await page.setViewportSize({ width: 1093, height: 614 + missing - 3 })
    await expect(page.locator('aside').getByRole('link', { name: 'Configurações' })).toBeInViewport({ ratio: 1 })
    await expect(scroller).not.toHaveAttribute('data-more-below', /.*/)
    await expect(scroller).not.toHaveAttribute('data-more-above', /.*/)
    await expect.poll(() => scroller.evaluate((el) => getComputedStyle(el).maskImage)).toBe('none')
  })

  for (const scheme of ['dark', 'light'] as const) {
    test(`alto contraste do Windows (${scheme === 'dark' ? 'fundo escuro' : 'fundo claro'}): a tela aberta fica marcada, os ícones seguem o texto e nada esmaece`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active', colorScheme: scheme })
      await page.setViewportSize({ width: 1093, height: 614 })
      await page.goto('/#/transactions')
      const nav = page.locator('aside').getByRole('navigation')
      const active = nav.locator('[aria-current="page"]')
      await expect(active).toHaveText('Lançamentos')
      // Antes, o fundo da tela aberta sumia (o sistema troca as cores do tema) e só o ícone, que
      // não é recolorido, a diferenciava.
      const marker = await active.evaluate((el) => {
        const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
        const rgba = (c: string) => {
          cv.clearRect(0, 0, 1, 1)
          cv.fillStyle = '#000'
          cv.fillStyle = c
          cv.fillRect(0, 0, 1, 1)
          const [r, g, b, a] = cv.getImageData(0, 0, 1, 1).data
          return [r, g, b, a / 255]
        }
        const lum = ([r, g, b]: number[]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
        const under = rgba(getComputedStyle(el.closest('aside')!).backgroundColor)
        const top = rgba(getComputedStyle(el).backgroundColor)
        const mixed = [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
        const [hi, lo] = [lum(mixed), lum(under)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      })
      expect(marker).toBeGreaterThanOrEqual(3)
      await expect.poll(() => contrastRatio(active)).toBeGreaterThanOrEqual(4.5)
      for (const link of await nav.getByRole('link').all()) {
        const [text, icon] = await link.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.querySelector('svg')!).color])
        expect(icon, await link.innerText()).toBe(text)
      }
      // A lista rola, mas a borda não esmaece: no alto contraste, o texto fica pleno.
      const scroller = page.locator('aside [data-nav-scroll]')
      await scroller.evaluate((el) => el.scrollTo(0, 0))
      await expect(scroller).toHaveAttribute('data-more-below', 'true')
      expect(await scroller.evaluate((el) => getComputedStyle(el).maskImage)).toBe('none')
    })
  }

  test('com "mais contraste" no sistema, títulos e itens ficam com o texto pleno e nada esmaece', async ({ page }) => {
    await skipOnboarding(page, { theme: 'light' })
    await page.emulateMedia({ contrast: 'more' })
    await page.setViewportSize({ width: 1093, height: 614 })
    await page.goto('/')
    const nav = page.locator('aside').getByRole('navigation')
    // Antes, 5,2:1 no tema claro; com "mais contraste", 7:1 ou mais.
    for (const title of ['Dia a dia', 'Patrimônio']) await expect.poll(() => contrastRatio(nav.getByText(title, { exact: true })), title).toBeGreaterThanOrEqual(7)
    for (const name of ['Lançamentos', 'Cartões', 'Investimentos']) await expect.poll(() => contrastRatio(nav.getByRole('link', { name })), name).toBeGreaterThanOrEqual(7)
    const scroller = page.locator('aside [data-nav-scroll]')
    await expect(scroller).toHaveAttribute('data-more-below', 'true')
    expect(await scroller.evaluate((el) => getComputedStyle(el).maskImage)).toBe('none')
    // Na gaveta, também o × de fechar.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect.poll(() => contrastRatio(page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }))).toBeGreaterThanOrEqual(7)
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`títulos dos grupos legíveis no tema ${theme === 'dark' ? 'escuro' : 'claro'} (4,5:1 ou mais)`, async ({ page }) => {
      await skipOnboarding(page, { theme })
      await page.goto('/')
      const nav = page.locator('aside').getByRole('navigation')
      for (const title of ['Dia a dia', 'Patrimônio', 'Análise', 'Ajustes']) {
        await expect.poll(() => contrastRatio(nav.getByText(title, { exact: true })), title).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
