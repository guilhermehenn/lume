// Configurações: cópia do cofre antes de trocar tudo, o "Desfazer" de cada troca de tudo (também
// da restauração), backup antigo com relatório apontando para o que não existe e os textos.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createBackup, readBackup } from '../../src/data/backup'
import { createSeedData, saveReport, saveTransaction } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import { actions, getData, getSettings, updateSettings } from '../../src/data/store'
import { diff, emptyPending, merge, toPayload } from '../../src/data/sync'
import { createI18n, translate } from '../../src/i18n'
import { formatDateTime } from '../../src/lib/dates'
import type { DataState, Settings } from '../../src/data/types'

const NOW = '2026-11-20T12:00:00.000Z'

describe('Configurações: cópia do cofre antes de trocar tudo', () => {
  test('o motivo vai no lote; juntar mudanças guarda o primeiro', () => {
    const s = createSeedData(NOW)
    const sample = createSampleData('2026-11-20')
    const change = diff(s, sample)
    assert.equal(change.checkpoint, null)
    assert.equal(toPayload(change, 3).checkpoint, undefined)
    change.checkpoint = 'before-sample'
    assert.equal(toPayload(change, 3).checkpoint, 'before-sample')
    const later = emptyPending()
    later.checkpoint = 'before-reset'
    // A cópia do primeiro pedido tem o estado de antes de tudo o que veio junto.
    assert.equal(merge(change, later).checkpoint, 'before-sample')
    const fresh = emptyPending()
    assert.equal(merge(fresh, later).checkpoint, 'before-reset')
  })
})

describe('Configurações: desfazer a restauração', () => {
  test('volta os dados e também idioma, tema e moeda de antes', () => {
    actions.resetAll()
    updateSettings({ language: 'pt', theme: 'dark', currency: 'BRL', hideValues: false })
    const before = getData()
    const sample = createSampleData('2026-11-20')
    const file = createBackup(sample, { language: 'en', currency: 'USD', theme: 'light', hideValues: true, onboardingDone: true, emailCopies: false })
    const swap = actions.importBackup(readBackup(file))
    assert.equal(getSettings().language, 'en')
    assert.equal(getSettings().currency, 'USD')
    assert.equal(getData().transactions.length, sample.transactions.length)
    actions.undoSwap(swap)
    assert.equal(getData(), before)
    const s = getSettings()
    assert.deepEqual([s.language, s.currency, s.theme, s.hideValues], ['pt', 'BRL', 'dark', false])
    // Desfazer de novo não muda nada.
    actions.undoSwap(swap)
    assert.equal(getData(), before)
  })

  test('cada "Desfazer" volta à sua troca, mesmo com outra alteração depois', () => {
    updateSettings({ language: 'pt' })
    const before = getData()
    const file = createBackup(createSampleData('2026-11-20'), { language: 'es', currency: 'EUR', theme: 'system', hideValues: false, onboardingDone: true, emailCopies: false })
    const restore = actions.importBackup(file)
    const restored = getData()
    const sample = actions.loadSample()
    // O "Desfazer" do exemplo volta ao backup restaurado, sem mexer no idioma.
    actions.undoSwap(sample)
    assert.equal(getData(), restored)
    assert.equal(getSettings().language, 'es')
    // O da restauração, mesmo depois do exemplo, volta ao de antes, com o idioma.
    actions.undoSwap(restore)
    assert.equal(getData(), before)
    assert.equal(getSettings().language, 'pt')
  })
})

describe('Configurações: textos', () => {
  test('data e hora no fuso deste computador; texto que não é data fica vazio', () => {
    const iso = '2026-11-21T02:30:00.000Z'
    const local = new Date(iso)
    const text = formatDateTime(iso, 'pt-BR')
    assert.match(text, new RegExp(`${local.getDate()} de nov\\. de 2026`))
    assert.match(text, new RegExp(`${String(local.getHours()).padStart(2, '0')}:30`))
    assert.equal(formatDateTime('ontem', 'pt-BR'), '')
    assert.equal(createI18n('en', 'BRL').dateTime('2026-11-20T15:05:00'), 'Nov 20, 2026, 3:05 PM')
  })

  test('contagens no singular e no plural, nos três idiomas', () => {
    assert.equal(translate('pt', 'settings.countBanks', { count: 1 }), '1 banco')
    assert.equal(translate('pt', 'settings.countCategories', { count: 24 }), '24 categorias')
    assert.equal(translate('pt', 'settings.countReports', { count: 0 }), 'nenhum relatório salvo')
    assert.equal(translate('en', 'settings.countReports', { count: 1 }), '1 saved report')
    assert.equal(translate('es', 'settings.countCategories', { count: 1 }), '1 categoría')
    assert.equal(translate('pt', 'export.countTransactions', { count: 1234 }), '1.234 lançamentos')
    assert.equal(translate('pt', 'settings.lastCopy', { when: 'hoje', count: 1 }), 'Última cópia do cofre: hoje. 1 cópia guardada neste computador.')
  })
})

const SETTINGS: Settings = { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false }

function vault(): DataState {
  let s = createSeedData('2026-11-01T00:00:00.000Z')
  const bank = s.banks[0].id
  const cat = s.categories.find((c) => c.nameKey === 'groceries')!.id
  ;[s] = saveTransaction(s, { kind: 'expense', amount: 1200, date: '2026-11-10', bankId: bank, categoryId: cat, counterparty: 'Zaffari' })
  ;[s] = saveReport(s, { name: 'Mercado', filters: { kinds: ['expense'], categoryIds: [cat], bankIds: [bank] }, groupBy: 'month' })
  return s
}

describe('"Desfazer" de cada troca de tudo', () => {
  test('cada troca devolve o que saiu; desfazer volta exatamente a ele, em qualquer ordem', () => {
    actions.importBackup(createBackup(vault(), SETTINGS))
    const original = getData()
    const reset = actions.resetAll()
    assert.equal(reset.before, original)
    const afterReset = getData()
    const sample = actions.loadSample()
    assert.equal(sample.before, afterReset)
    // O da primeira troca, com a segunda no meio: volta ao de antes de apagar.
    actions.undoSwap(reset)
    assert.equal(getData(), original)
    // O da segunda: volta ao vazio de depois de apagar.
    actions.undoSwap(sample)
    assert.equal(getData(), afterReset)
  })

  test('restaurar e desfazer volta as configurações uma vez só; outra troca não leva as do backup', () => {
    updateSettings(SETTINGS)
    const swap = actions.importBackup(createBackup(createSampleData('2026-11-20'), { ...SETTINGS, language: 'en', currency: 'USD' }))
    assert.equal(getSettings().language, 'en')
    actions.undoSwap(swap)
    assert.equal(getSettings().language, 'pt')
    // Mudou o idioma depois; desfazer de novo não volta o "pt" por cima.
    updateSettings({ language: 'es' })
    actions.undoSwap(swap)
    assert.equal(getSettings().language, 'es')
    const sample = actions.loadSample()
    assert.equal(sample.settings, undefined)
  })
})

describe('backup antigo', () => {
  test('relatório filtrando banco ou categoria que não está no arquivo: o que não existe sai do filtro', () => {
    const s = vault()
    const [r] = s.reports
    const stale = { ...s, reports: [{ ...r, filters: { ...r.filters, categoryIds: [...r.filters.categoryIds, 'sumiu'], bankIds: ['outro-sumiu', ...r.filters.bankIds] } }] }
    const read = readBackup(createBackup(stale, SETTINGS))
    assert.deepEqual(read.data.reports[0].filters.categoryIds, r.filters.categoryIds)
    assert.deepEqual(read.data.reports[0].filters.bankIds, r.filters.bankIds)
    // Sem nada a tirar, o relatório sai como veio.
    assert.deepEqual(readBackup(createBackup(s, SETTINGS)).data.reports, s.reports)
  })
})

test('textos do desfazer nos três idiomas', () => {
  assert.equal(translate('pt', 'settings.swapUndone'), 'Tudo voltou ao que era antes.')
  assert.equal(translate('en', 'settings.swapUndone'), 'Everything is back to how it was.')
  assert.equal(translate('es', 'settings.swapUndone'), 'Todo volvió a como estaba.')
})

describe('dados de exemplo no idioma do cofre', () => {
  test('a carteira do exemplo tem o nome do idioma escolhido, como nas boas-vindas', () => {
    for (const [language, wallet] of [['pt', 'Carteira'], ['en', 'Wallet'], ['es', 'Billetera']] as const) {
      actions.resetAll()
      updateSettings({ language })
      actions.loadSample()
      const cash = getData().banks.filter((b) => b.kind === 'cash')
      assert.deepEqual(cash.map((b) => b.name), [wallet], language)
      // O exemplo pronto, fora do cofre, também.
      assert.equal(createSampleData('2026-11-20', language).banks.find((b) => b.kind === 'cash')!.name, wallet)
    }
    updateSettings({ language: 'pt' })
  })
})

describe('backup com uma configuração que esta versão não conhece', () => {
  test('só ela fica de fora; as outras do arquivo valem', () => {
    const file = JSON.parse(createBackup(createSeedData(NOW), { ...SETTINGS, language: 'en', theme: 'light', hideValues: true }))
    // Moeda e tema que esta versão não tem (um arquivo de outra versão ou editado à mão).
    file.settings.currency = 'GBP'
    file.settings.theme = 'auto'
    const read = readBackup(JSON.stringify(file))
    // Antes, uma só inválida levava todas: idioma e "Ocultar valores" também ficavam de fora.
    assert.deepEqual(read.settings, { language: 'en', hideValues: true, onboardingDone: true, emailCopies: false })
    // O nome do dono nunca vem do arquivo.
    file.settings.name = 'Outra pessoa'
    assert.equal('name' in (readBackup(JSON.stringify(file)).settings ?? {}), false)
    // Configurações que não são um objeto: nenhuma.
    for (const settings of [null, 'pt', [1, 2]]) assert.equal(readBackup(JSON.stringify({ ...file, settings })).settings, undefined)
  })
})
