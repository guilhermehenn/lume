import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createBackup, readBackup } from '../../src/data/backup'
import { cleanText, createSeedData, DataError, LIMITS, saveInvestment, saveTransaction, setPrimaryBank } from '../../src/data/model'
import { formatEditableNumber, formatNumber, parseDecimal } from '../../src/lib/money'
import { computedTotal, defaultInvestmentBank, initialInvestment, TOTAL_FIELDS, toInvestmentInput } from '../../src/screens/entry/investmentForm'

describe('formulário de investimento', () => {
  test('total calculado: aplicação soma taxas, resgate desconta, sem quantidade ou preço é zero', () => {
    const base = { quantity: 10, unitPrice: 2550, fees: 490 }
    assert.equal(computedTotal({ ...base, operation: 'contribution' }), 10 * 2550 + 490)
    assert.equal(computedTotal({ ...base, operation: 'redemption' }), 10 * 2550 - 490)
    assert.equal(computedTotal({ ...base, operation: 'redemption', fees: 999_999 }), 0)
    assert.equal(computedTotal({ ...base, operation: 'contribution', quantity: undefined }), 0)
    assert.equal(computedTotal({ ...base, operation: 'contribution', unitPrice: 0 }), 0)
    // Fração de cota arredonda para centavos.
    assert.equal(computedTotal({ operation: 'contribution', quantity: 0.333, unitPrice: 1000, fees: 0 }), 333)
    // O tipo também muda a conta: há tipos sem quantidade e preço.
    assert.deepEqual([...TOTAL_FIELDS].sort(), ['fees', 'operation', 'quantity', 'type', 'unitPrice'])
  })

  test('total calculado só com os campos à vista: nada no rendimento nem em tipo sem quantidade e preço', () => {
    const base = { quantity: 10, unitPrice: 10000, fees: 0 }
    assert.equal(computedTotal({ ...base, operation: 'contribution', type: 'stock' }), 100000)
    assert.equal(computedTotal({ ...base, operation: 'redemption', type: 'gold' }), 100000)
    // Rendimento: quantidade e preço ficam escondidos (e não são gravados).
    assert.equal(computedTotal({ ...base, operation: 'earning', type: 'stock' }), 0)
    assert.equal(computedTotal({ ...base, operation: 'earning' }), 0)
    // CDB não tem quantidade nem preço; fundo tem cotas, mas não preço.
    assert.equal(computedTotal({ ...base, operation: 'contribution', type: 'cdb' }), 0)
    assert.equal(computedTotal({ ...base, operation: 'contribution', type: 'fund' }), 0)
    // Tesouro e ouro não têm taxas: as que ficaram das ações não entram.
    const withFees = { ...base, fees: 500 }
    assert.equal(computedTotal({ ...withFees, operation: 'contribution', type: 'stock' }), 100500)
    assert.equal(computedTotal({ ...withFees, operation: 'contribution', type: 'treasury' }), 100000)
    assert.equal(computedTotal({ ...withFees, operation: 'redemption', type: 'gold' }), 100000)
  })

  test('o que ficou num campo escondido pelo tipo ou pela operação não barra a gravação nem é gravado', () => {
    const s = createSeedData('2026-01-01T00:00:00.000Z')
    const bankId = s.banks[0].id
    // Taxas de ações (maiores que o valor) depois de trocar para CDB, que não tem taxas.
    const [, cdb] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 1000, date: '2026-01-02', bankId, asset: '', issuer: 'Banco X', quantity: 1, unitPrice: 100, fees: 5000 })
    assert.equal(cdb.fees, undefined)
    assert.equal(cdb.quantity, undefined)
    // CNPJ inválido de um FII depois de trocar para ações, que não têm CNPJ.
    const [, stock] = saveInvestment(s, { operation: 'contribution', type: 'stock', amount: 1000, date: '2026-01-02', bankId, asset: 'PETR4', quantity: 1, unitPrice: 1000, issuerCnpj: '11.111.111/1111-11' })
    assert.equal(stock.issuerCnpj, undefined)
    // Quantidade fora da faixa num rendimento (que não tem quantidade).
    const [, earning] = saveInvestment(s, { operation: 'earning', type: 'stock', amount: 1000, date: '2026-01-02', bankId, asset: 'PETR4', quantity: 1e20, taxWithheld: 100 })
    assert.equal(earning.quantity, undefined)
    assert.equal(earning.taxWithheld, 100)
    // Os campos à vista continuam conferidos.
    assert.throws(() => saveInvestment(s, { operation: 'contribution', type: 'fii', amount: 1000, date: '2026-01-02', bankId, asset: 'HGLG11', quantity: 1, issuerCnpj: '11.111.111/1111-11' }), /issuerCnpj/)
    assert.throws(() => saveInvestment(s, { operation: 'contribution', type: 'stock', amount: 1000, date: '2026-01-02', bankId, asset: 'PETR4', quantity: 1, fees: 5000 }), /fees/)
  })

  test('quantidade para editar: sem separador de milhar, volta igual ao ser lida', () => {
    for (const locale of ['pt-BR', 'en-US', 'es-ES']) {
      for (const value of [1500, 1234, 1_234_567.12345678, 0.00098, 1e-8, 98_765_432.1, 999_999_999_999_999]) {
        const text = formatEditableNumber(value, locale)
        assert.equal(parseDecimal(text), value, `${locale}: ${value} → "${text}"`)
        // Com um dígito a mais no fim, o número cresce (antes, "1.500" + "0" virava 1,5).
        if (Number.isInteger(value) && value < 1e14) assert.equal(parseDecimal(`${text}0`), value * 10, `${locale}: "${text}0"`)
      }
    }
    // Fora do campo, continua com o separador de milhar.
    assert.equal(formatNumber(1500, 'pt-BR', 8), '1.500')
    assert.equal(formatEditableNumber(1500, 'pt-BR'), '1500')
    assert.equal(formatEditableNumber(1500.5, 'pt-BR'), '1500,5')
    assert.equal(formatEditableNumber(1500.5, 'en-US'), '1500.5')
  })

  test('quantidade fora da faixa do servidor é recusada antes de gravar, também no backup', () => {
    const s = createSeedData('2026-01-01T00:00:00.000Z')
    const bankId = s.banks[0].id
    const save = (quantity: number) => saveInvestment(s, { operation: 'contribution', type: 'fund', amount: 1000, date: '2026-01-02', bankId, asset: 'Fundo X', quantity })
    const code = (fn: () => unknown) => {
      try {
        fn()
        return 'ok'
      } catch (err) {
        return err instanceof DataError ? `${err.code}:${err.field}` : String(err)
      }
    }
    assert.equal(code(() => save(LIMITS.maxQuantity)), 'invalid:quantity')
    assert.equal(code(() => save(9_999_999_999_999_999)), 'invalid:quantity')
    assert.equal(code(() => save(5e-9)), 'invalid:quantity')
    assert.equal(code(() => save(999_999_999_999_999)), 'ok')
    assert.equal(code(() => save(LIMITS.minQuantity)), 'ok')

    const [ok] = save(999_999_999_999_999)
    const file = createBackup(ok, { language: 'pt', currency: 'BRL', theme: 'dark', hideValues: false, onboardingDone: true, emailCopies: false })
    assert.equal(readBackup(file).data.investments[0].quantity, 999_999_999_999_999)
    const tooBig = file.replace('"quantity":999999999999999', '"quantity":1000000000000000')
    assert.notEqual(tooBig, file)
    assert.throws(() => readBackup(tooBig))
  })

  test('instituição padrão: a do último investimento; senão corretora; senão banco principal', () => {
    let s = createSeedData('2026-01-01T00:00:00.000Z')
    const broker = s.banks.find((b) => b.kind === 'broker')!.id
    assert.equal(defaultInvestmentBank(s), broker)

    const nubank = s.banks.find((b) => b.name === 'Nubank')!.id
    const itau = s.banks.find((b) => b.name === 'Itaú')!.id
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 100, date: '2026-01-02', bankId: nubank, asset: '' }, '2026-01-02T00:00:00.000Z')
    ;[s] = saveInvestment(s, { operation: 'contribution', type: 'cdb', amount: 100, date: '2026-01-01', bankId: itau, asset: '' }, '2026-01-03T00:00:00.000Z')
    // O lançado por último, não o de data mais recente.
    assert.equal(defaultInvestmentBank(s), itau)

    const noBrokers = { ...createSeedData('2026-01-01T00:00:00.000Z') }
    noBrokers.banks = noBrokers.banks.filter((b) => b.kind !== 'broker')
    const withPrimary = setPrimaryBank(noBrokers, noBrokers.banks[3].id)
    assert.equal(defaultInvestmentBank(withPrimary), noBrokers.banks[3].id)
    assert.equal(defaultInvestmentBank({ ...noBrokers, banks: [] }), '')
  })

  test('conversão para gravar: vazios viram ausentes e a gravação aceita o resultado', () => {
    const s = createSeedData('2026-01-01T00:00:00.000Z')
    const form = initialInvestment(s, undefined, { type: 'stock', operation: 'contribution' })
    const input = toInvestmentInput({ ...form, asset: 'petr4', quantity: 100, unitPrice: 3850 }, { amount: 385_000, date: '2026-05-02', note: '' })
    assert.equal(input.fees, undefined)
    assert.equal(input.issuer, undefined)
    assert.equal(input.rate, undefined)
    assert.equal(input.maturity, undefined)
    const [, saved] = saveInvestment(s, input)
    assert.equal(saved.asset, 'PETR4')
    assert.equal(saved.quantity, 100)
  })

  test('edição e preset de resgate preenchem o formulário', () => {
    const s = createSeedData('2026-01-01T00:00:00.000Z')
    const bankId = s.banks[0].id
    const [, saved] = saveInvestment(s, { operation: 'contribution', type: 'stock', amount: 1000, date: '2026-01-02', bankId, asset: 'ITSA4', quantity: 10, unitPrice: 100 })
    const editing = initialInvestment(s, saved)
    assert.equal(editing.asset, 'ITSA4')
    assert.equal(editing.bankId, bankId)
    assert.equal(editing.fees, 0)
    const preset = initialInvestment(s, undefined, { operation: 'redemption', type: 'stock', asset: 'ITSA4', bankId, quantity: 10 })
    assert.equal(preset.operation, 'redemption')
    assert.equal(preset.quantity, 10)
  })
})

describe('formulário de lançamento', () => {
  test('espaços que o servidor apara (U+0085, U+001C a U+001F) também saem aqui', () => {
    assert.equal(cleanText('\u0085 Padaria\u001f ', 120), 'Padaria')
    assert.equal(cleanText('\u001c\u001d\u001e\u001f\u0085', 120), '')
    const s = createSeedData('2026-01-01T00:00:00.000Z')
    const categoryId = s.categories.find((c) => c.kind === 'expense')!.id
    const base = { kind: 'expense' as const, amount: 100, date: '2026-01-02', bankId: s.banks[0].id, categoryId }
    assert.throws(() => saveTransaction(s, { ...base, counterparty: '\u0085' }), /counterparty/)
    const [, saved] = saveTransaction(s, { ...base, counterparty: '\u0085Padaria\u0085' })
    assert.equal(saved.counterparty, 'Padaria')
  })
})
