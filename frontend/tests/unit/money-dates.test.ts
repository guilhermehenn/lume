import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { toCsv, csvDecimal } from '../../src/lib/csv'
import {
  addDays,
  addMonths,
  addMonthsClamped,
  clampDate,
  currentMonth,
  DATE_ORDER,
  daysBetween,
  FIRST_DAY,
  formatDate,
  formatMonth,
  formatTypedDate,
  fromISODate,
  inRange,
  isEntryDate,
  isISODate,
  lastMonths,
  maskTypedDate,
  MAX_DATE,
  MIN_DATE,
  monthGrid,
  monthRange,
  parseTypedDate,
  stepTypedDate,
  toISODate,
  weekdayIndex,
  weekdayNames,
  yearPageStart,
  yearRange,
} from '../../src/lib/dates'
import { LANGUAGES, LOCALES, translate } from '../../src/i18n'
import { digitsToCents, formatMoney, formatPercent, parseDecimal, parseMoneyText, totalFromQuantity } from '../../src/lib/money'

const nbsp = (s: string) => s.replace(/\u00a0|\u202f/g, ' ')

describe('dinheiro', () => {
  test('formata em reais, dólar e euro com sinal de menos tipográfico', () => {
    assert.equal(nbsp(formatMoney(123456, 'pt-BR', 'BRL')), 'R$ 1.234,56')
    assert.equal(nbsp(formatMoney(-500, 'pt-BR', 'BRL')), '−R$ 5,00')
    assert.equal(formatMoney(123456, 'en-US', 'USD'), '$1,234.56')
    assert.equal(nbsp(formatMoney(100, 'pt-BR', 'BRL', { sign: 'always' })), '+R$ 1,00')
    assert.equal(nbsp(formatMoney(0, 'pt-BR', 'BRL', { sign: 'always' })), 'R$ 0,00')
    assert.match(nbsp(formatMoney(99, 'es-ES', 'EUR')), /0,99 €/)
  })

  test('digitação: só dígitos viram centavos, com limite de 13 dígitos', () => {
    assert.equal(digitsToCents('R$ 0,001'), 1)
    assert.equal(digitsToCents('R$ 12,345'), 12345)
    assert.equal(digitsToCents(''), 0)
    assert.equal(digitsToCents('abc'), 0)
    assert.equal(digitsToCents('99999999999999999'), 9999999999999)
  })

  test('colar valores em vários formatos', () => {
    assert.equal(parseMoneyText('1.234,56'), 123456)
    assert.equal(parseMoneyText('R$ 10'), 1000)
    assert.equal(parseMoneyText('1,234.56'), 123456)
    assert.equal(parseMoneyText('12.5'), 1250)
    assert.equal(parseMoneyText('-3,2'), -320)
    // Copiado do próprio Lume, com o sinal de menos tipográfico.
    assert.equal(parseMoneyText('\u2212R$ 50,00'), -5000)
    assert.equal(parseMoneyText('R$ \u22121.234,56'), -123456)
    assert.equal(parseMoneyText('1.000'), 100000)
    assert.equal(parseMoneyText('texto'), null)
  })

  test('quantidades com vírgula ou ponto', () => {
    assert.equal(parseDecimal('0,5'), 0.5)
    assert.equal(parseDecimal('1.234,5678'), 1234.5678)
    assert.equal(parseDecimal('0.00098'), 0.00098)
    assert.equal(parseDecimal('1.000.000'), 1000000)
    assert.equal(parseDecimal('10'), 10)
    assert.equal(parseDecimal(''), null)
    assert.equal(parseDecimal('1,2,3x'), null)
  })

  test('quantidade escrita como o Lume mostra no idioma: o separador de milhar é de milhar', () => {
    // Português e espanhol: ponto de milhar, vírgula decimal.
    for (const locale of ['pt-BR', 'es-ES']) {
      assert.equal(parseDecimal('1.500', locale), 1500, locale)
      assert.equal(parseDecimal('12.345.678', locale), 12_345_678, locale)
      assert.equal(parseDecimal('1.500,25', locale), 1500.25, locale)
      // Não é milhar: começa por zero, ou não tem grupos de 3 dígitos.
      assert.equal(parseDecimal('0.001', locale), 0.001, locale)
      assert.equal(parseDecimal('0.00098', locale), 0.00098, locale)
      assert.equal(parseDecimal('1.5', locale), 1.5, locale)
      assert.equal(parseDecimal('1.2345', locale), 1.2345, locale)
      assert.equal(parseDecimal('1500,5', locale), 1500.5, locale)
    }
    // Inglês: vírgula de milhar, ponto decimal.
    assert.equal(parseDecimal('1,500', 'en-US'), 1500)
    assert.equal(parseDecimal('1,500.5', 'en-US'), 1500.5)
    assert.equal(parseDecimal('1.500', 'en-US'), 1.5)
    assert.equal(parseDecimal('0,5', 'en-US'), 0.5)
    // Sem idioma, como antes: um separador só é decimal.
    assert.equal(parseDecimal('1.500'), 1.5)
  })

  test('total de compra por quantidade', () => {
    assert.equal(totalFromQuantity(3, 16500, 500), 50000)
    assert.equal(totalFromQuantity(0.0937, 320171), 30000)
    assert.equal(totalFromQuantity(0, 100), 0)
    assert.equal(totalFromQuantity(2, 0), 0)
  })

  test('percentual', () => {
    assert.equal(nbsp(formatPercent(10.5, 'pt-BR')), '10,50%')
    assert.equal(nbsp(formatPercent(-2, 'pt-BR', { sign: true, digits: 1 })), '−2,0%')
    assert.equal(formatPercent(1.25, 'en-US', { sign: true }), '+1.25%')
  })
})

describe('datas', () => {
  test('ISO sem fuso', () => {
    assert.equal(isISODate('2026-02-29'), false)
    assert.equal(isISODate('2028-02-29'), true)
    assert.equal(isISODate('2026-13-01'), false)
    assert.equal(isISODate('20-01-01'), false)
    assert.equal(toISODate(fromISODate('2026-01-01')), '2026-01-01')
  })

  test('meses e intervalos', () => {
    assert.equal(addMonths('2026-01', -1), '2025-12')
    assert.equal(addMonths('2026-11', 3), '2027-02')
    assert.deepEqual(monthRange('2026-02'), { from: '2026-02-01', to: '2026-02-28' })
    assert.deepEqual(yearRange(2026), { from: '2026-01-01', to: '2026-12-31' })
    assert.deepEqual(lastMonths(3, '2026-01'), ['2025-11', '2025-12', '2026-01'])
    assert.equal(currentMonth(new Date(2026, 10, 20)), '2026-11')
    assert.equal(inRange('2026-05-10', '2026-05-01', '2026-05-31'), true)
    assert.equal(inRange('2026-06-01', '2026-05-01', '2026-05-31'), false)
    assert.equal(inRange('2026-06-01'), true)
    assert.equal(daysBetween('2026-01-01', '2026-03-01'), 59)
    assert.equal(formatMonth('2026-11', 'pt-BR'), 'Novembro de 2026')
  })
})

describe('CSV', () => {
  test('BOM, CRLF, aspas e proteção contra fórmulas', () => {
    const csv = toCsv([
      ['a;b', 'he said "hi"', '=SOMA(A1)', '-12,50', '+55 51', '@x'],
      [1, null, undefined, 'linha\nquebrada', '-', 'ok'],
    ])
    assert.ok(csv.startsWith('\uFEFF'))
    const [l1, l2] = csv.slice(1).split('\r\n')
    assert.equal(l1, `"a;b";"he said ""hi""";'=SOMA(A1);-12,50;'+55 51;'@x`)
    assert.equal(l2, `1;;;"linha\nquebrada";'-;ok`)
    assert.equal(csvDecimal(-123456), '-1234,56')
    assert.equal(csvDecimal(5, ','), '0.05')
  })
})

describe('datas do lançamento', () => {
  test('addDays atravessa mês, ano e fevereiro bissexto', () => {
    assert.equal(addDays('2026-03-01', -1), '2026-02-28')
    assert.equal(addDays('2024-03-01', -1), '2024-02-29')
    assert.equal(addDays('2026-01-01', -1), '2025-12-31')
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    // Horário de verão antigo do Brasil (outubro): o meio-dia evita pular ou repetir dia.
    assert.equal(addDays('2018-11-04', -1), '2018-11-03')
  })

  test('isEntryDate aceita só datas reais entre 1900 e 2199', () => {
    for (const ok of ['1900-01-01', '2199-12-31', '2024-02-29']) assert.ok(isEntryDate(ok), ok)
    for (const bad of ['1899-12-31', '2200-01-01', '2026-02-29', '2026-13-01', '0001-01-01', '20260101', '', null, 20260101]) {
      assert.equal(isEntryDate(bad), false, String(bad))
    }
  })
})

describe('campo de data e calendário', () => {
  const today = '2026-12-08'

  test('formato de digitação pelo idioma do Lume: o mesmo da data curta do app', () => {
    assert.deepEqual(DATE_ORDER, { pt: 'dmy', es: 'dmy', en: 'mdy' })
    for (const lang of LANGUAGES) {
      for (const date of ['2026-12-05', '1900-01-01', '2199-12-31']) {
        assert.equal(formatTypedDate(date, DATE_ORDER[lang]), formatDate(date, LOCALES[lang], 'short'), `${lang} ${date}`)
      }
    }
    assert.equal(formatTypedDate('2026-12-05', 'dmy'), '05/12/2026')
    assert.equal(formatTypedDate('2026-12-05', 'mdy'), '12/05/2026')
  })

  test('lê o que foi digitado (português, hoje = 08/12/2026)', () => {
    const cases: [string, string | null][] = [
      ['08/12/2026', '2026-12-08'],
      ['8/12/2026', '2026-12-08'],
      ['8-12-2026', '2026-12-08'],
      ['8.12.2026', '2026-12-08'],
      [' 8 12 2026 ', '2026-12-08'],
      ['08122026', '2026-12-08'],
      ['8/12/26', '2026-12-08'],
      ['8/12', '2026-12-08'],
      ['1/1', '2026-01-01'],
      ['2026-12-08', '2026-12-08'],
      ['2026-9-5', '2026-09-05'],
      ['29/02/2028', '2028-02-29'],
      ['01/01/2300', '2300-01-01'],
      ['31/02/2026', null],
      ['29/02/2026', null],
      ['8/13/2026', null],
      ['8/12/202', null],
      ['8/12/20261', null],
      ['0/12/2026', null],
      ['123/1/2026', null],
      ['8', null],
      ['15/0', null],
      // A barra que entra sozinha depois do mês não pede o ano
      ['8/12/', '2026-12-08'],
      ['07/12/', '2026-12-07'],
      ['8/', null],
      ['/8/12', null],
      ['abc', null],
      ['', null],
      ['0812202', null],
      ['00/00/0000', null],
    ]
    for (const [text, expected] of cases) assert.equal(parseTypedDate(text, 'dmy', today), expected, text)
  })

  test('em inglês, mês antes do dia', () => {
    assert.equal(parseTypedDate('12/05/2026', 'mdy', today), '2026-12-05')
    assert.equal(parseTypedDate('12/5', 'mdy', today), '2026-12-05')
    assert.equal(parseTypedDate('12/07/', 'mdy', today), '2026-12-07')
    assert.equal(parseTypedDate('12052026', 'mdy', today), '2026-12-05')
    assert.equal(parseTypedDate('2026-12-05', 'mdy', today), '2026-12-05')
    assert.equal(parseTypedDate('31/12/2026', 'mdy', today), null)
    // A mesma digitação em português é outra data.
    assert.equal(parseTypedDate('12/05/2026', 'dmy', today), '2026-05-12')
  })

  test('máscara: barras entram sozinhas, separadores viram barra, o resto sai', () => {
    const type = (keys: string, start = '') => [...keys].reduce((text, key) => maskTypedDate(text, text + key), start)
    assert.equal(type('0'), '0')
    assert.equal(type('08'), '08/')
    assert.equal(type('081'), '08/1')
    assert.equal(type('0812'), '08/12/')
    assert.equal(type('08122026'), '08/12/2026')
    // Barras digitadas junto com as automáticas não se repetem.
    assert.equal(type('08/12/2026'), '08/12/2026')
    assert.equal(type('8/'), '8/')
    assert.equal(type('8/1/'), '8/1/')
    assert.equal(type('8-1.26'), '8/1/26')
    assert.equal(type('8 12 2026'), '8/12/2026')
    assert.equal(type('/'), '')
    assert.equal(type('8//'), '8/')
    assert.equal(type('8a/x1'), '8/1')
    assert.equal(type('8/1/202677'), '8/1/2026')
    // 3º dígito num grupo de dia ou mês (a barra automática foi apagada): a barra entra antes.
    assert.equal(maskTypedDate('08', '081'), '08/1')
    assert.equal(maskTypedDate('08/12', '08/123'), '08/12/3')
    // Colar, apagar e digitar no meio passam como estão.
    assert.equal(maskTypedDate('', '2026-12-08'), '2026-12-08')
    assert.equal(maskTypedDate('08/12/', '08/12'), '08/12')
    assert.equal(maskTypedDate('08/12/2026', '018/12/2026'), '018/12/2026')
    // Texto fora do molde (uma data AAAA-MM-DD apagada pela metade) não ganha barras.
    assert.equal(maskTypedDate('2026-12-0', '2026-12-09'), '2026-12-09')
    assert.equal(maskTypedDate('0812202', '08122026'), '08122026')
  })

  test('↑/↓ mudam a parte onde está o cursor, como o campo do navegador', () => {
    const step = (text: string, caret: number, delta: number, order: 'dmy' | 'mdy' = 'dmy') => stepTypedDate(text, caret, delta, order, today)
    assert.deepEqual(step('08/12/2026', 0, 1), { text: '09/12/2026', date: '2026-12-09', selection: [0, 2] })
    assert.deepEqual(step('08/12/2026', 4, 1), { text: '08/01/2026', date: '2026-01-08', selection: [3, 5] })
    assert.deepEqual(step('08/12/2026', 10, -1), { text: '08/12/2025', date: '2025-12-08', selection: [6, 10] })
    // O dia dá a volta no mês, sem mudar o mês; o mês dá a volta no ano, sem mudar o ano.
    assert.equal(step('31/12/2026', 1, 1)?.date, '2026-12-01')
    assert.equal(step('01/03/2026', 1, -1)?.date, '2026-03-31')
    assert.equal(step('01/02/2026', 1, -1)?.date, '2026-02-28')
    assert.equal(step('15/01/2026', 3, -1)?.date, '2026-12-15')
    // O dia se ajusta ao mês e ao ano.
    assert.equal(step('31/01/2026', 3, 1)?.date, '2026-02-28')
    assert.equal(step('29/02/2028', 8, 1)?.date, '2029-02-28')
    // O ano fica entre 1900 e 2199.
    assert.equal(step('01/01/2199', 8, 1)?.date, '2199-01-01')
    assert.equal(step('01/01/1900', 8, -1)?.date, '1900-01-01')
    assert.equal(step('01/01/2300', 8, -1)?.date, '2199-01-01')
    // Texto curto vira a data completa; inglês e AAAA-MM-DD acham a parte certa.
    assert.deepEqual(step('8/12', 0, 1), { text: '09/12/2026', date: '2026-12-09', selection: [0, 2] })
    assert.deepEqual(step('12/05/2026', 0, 1, 'mdy'), { text: '01/05/2026', date: '2026-01-05', selection: [0, 2] })
    assert.deepEqual(step('12/05/2026', 4, 1, 'mdy'), { text: '12/06/2026', date: '2026-12-06', selection: [3, 5] })
    assert.deepEqual(step('2026-12-08', 1, 1), { text: '08/12/2027', date: '2027-12-08', selection: [6, 10] })
    // Texto que não forma data: nada.
    assert.equal(step('15/0', 1, 1), null)
    assert.equal(step('', 0, 1), null)
  })

  test('grade do mês: sempre 6 semanas, começando no primeiro dia da semana do idioma', () => {
    assert.deepEqual(FIRST_DAY, { pt: 0, en: 0, es: 1 })
    // O mesmo que o Intl dá (quando o motor tem weekInfo: 7 = domingo, 1 = segunda).
    for (const lang of LANGUAGES) {
      const info = (new Intl.Locale(LOCALES[lang]) as Intl.Locale & { weekInfo?: { firstDay: number } }).weekInfo
      if (info) assert.equal(info.firstDay % 7, FIRST_DAY[lang], lang)
    }
    const pt = monthGrid('2026-12', 0)
    assert.equal(pt.length, 42)
    assert.equal(pt[0], '2026-11-29')
    assert.equal(pt[2], '2026-12-01')
    assert.equal(pt[41], '2027-01-09')
    const es = monthGrid('2026-12', 1)
    assert.equal(es[0], '2026-11-30')
    assert.equal(es[1], '2026-12-01')
    // Mês que começa no primeiro dia da semana: a primeira linha já é dele.
    assert.equal(monthGrid('2026-02', 0)[0], '2026-02-01')
    assert.equal(monthGrid('2026-06', 1)[0], '2026-06-01')
    // Nas pontas dos anos aceitos.
    assert.equal(monthGrid('1900-01', 0)[0], '1899-12-31')
    assert.equal(monthGrid('2199-12', 0).at(-1), '2200-01-11')
    assert.equal(weekdayIndex('2026-12-08', 0), 2)
    assert.equal(weekdayIndex('2026-12-08', 1), 1)
    assert.equal(weekdayIndex('2026-12-06', 1), 6)
  })

  test('meses com o dia ajustado, limites e páginas de anos', () => {
    assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28')
    assert.equal(addMonthsClamped('2028-01-31', 1), '2028-02-29')
    assert.equal(addMonthsClamped('2026-03-31', -1), '2026-02-28')
    assert.equal(addMonthsClamped('2028-02-29', 12), '2029-02-28')
    assert.equal(addMonthsClamped('2026-12-08', 1), '2027-01-08')
    assert.equal(addMonthsClamped('2026-12-08', -144), '2014-12-08')
    assert.equal(clampDate('1899-12-31', MIN_DATE, MAX_DATE), '1900-01-01')
    assert.equal(clampDate('2200-01-01', MIN_DATE, MAX_DATE), '2199-12-31')
    assert.equal(clampDate('2026-12-08', '2026-12-10', MAX_DATE), '2026-12-10')
    assert.equal(clampDate('2026-12-08', MIN_DATE, MAX_DATE), '2026-12-08')
    assert.equal(yearPageStart(2026), 2020)
    assert.equal(yearPageStart(2020), 2020)
    assert.equal(yearPageStart(2019), 2008)
    assert.equal(yearPageStart(1900), 1900)
    assert.equal(yearPageStart(2199), 2188)
    // 25 páginas exatas de 12 anos, de 1900 a 2199.
    assert.equal((yearPageStart(2199) - yearPageStart(1900)) / 12 + 1, 25)
  })

  test('nomes de dias para o calendário e para leitores de tela', () => {
    const short = (locale: string, first: 0 | 1) => weekdayNames(locale, first).map((w) => w.short).join(' ')
    assert.equal(short('pt-BR', 0), 'DOM SEG TER QUA QUI SEX SÁB')
    assert.equal(short('es-ES', 1), 'LUN MAR MIÉ JUE VIE SÁB DOM')
    assert.equal(short('en-US', 0), 'SUN MON TUE WED THU FRI SAT')
    assert.equal(weekdayNames('pt-BR', 0)[0].long, 'domingo')
    assert.equal(formatDate('2026-12-08', 'pt-BR', 'full'), 'terça-feira, 8 de dezembro de 2026')
    assert.equal(formatDate('2026-12-08', 'en-US', 'full'), 'Tuesday, December 8, 2026')
    assert.equal(formatDate('2026-12-08', 'es-ES', 'full'), 'martes, 8 de diciembre de 2026')
  })

  test('textos do calendário: anos sem separador de milhar', () => {
    assert.equal(translate('pt', 'datePicker.years', { from: String(2020), to: String(2031) }), '2020 a 2031')
    assert.equal(translate('en', 'datePicker.chooseYear', { year: 2026 }), '2026. Choose year')
    assert.equal(translate('es', 'datePicker.change', { label: 'Fecha', date: 'martes, 8 de diciembre de 2026' }), 'Fecha: cambiar fecha, martes, 8 de diciembre de 2026')
    assert.equal(translate('pt', 'datePicker.placeholder'), 'dd/mm/aaaa')
    assert.equal(translate('en', 'datePicker.placeholder'), 'mm/dd/yyyy')
  })
})
