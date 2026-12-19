import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { describe, test } from 'node:test'
import { ApiError } from '../../src/api/client'
import { createI18n } from '../../src/i18n'
import { cleanEmail, isRecoveryCode, isValidEmail, passwordLength, passwordProblem, passwordStrength } from '../../src/lib/password'
import { slugify } from '../../src/lib/text'
import { foldName } from '../../src/screens/gate/CreateWizard'
import { gateError, passwordServerError } from '../../src/screens/gate/errors'

const { t } = createI18n('pt', 'BRL')

// As mesmas listas valem no servidor: test_gate.py lê estas daqui e confere validate_email e
// _fold com elas. Antes, "ana@gmail..com" e "ana@gmail.com." passavam nos dois lados, e "STRASSE"
// com "Straße" na lista só era recusado no fim do assistente (o servidor já os achava iguais).
const EMAILS_ACEITOS = ['ana@exemplo.com', 'ana.souza@exemplo.com.br', 'ANA+lume@Exemplo.com', 'o.brien@x.co', '  ana@exemplo.com  ']
const EMAILS_RECUSADOS = ['.ana@exemplo.com', 'ana.@exemplo.com', 'an..a@exemplo.com', 'ana@.exemplo.com', 'ana@exemplo..com', 'ana@exemplo.com.', 'ana@exemplo', 'ana@exemplo.c', 'ana exemplo@x.com', 'ana@@x.com', '@exemplo.com', 'ana@exemplo.\u{1F600}']
// Como fica gravado: sem os invisíveis (também os que não são de formato) e em NFC.
const EMAILS_LIMPOS = [
  ['ma\u200bria@exemplo.com\u2060', 'maria@exemplo.com'],
  ['ana\u3164@exemplo.com', 'ana@exemplo.com'],
  ['\u2800ana@exemplo.com', 'ana@exemplo.com'],
  ['an\u034fa@exemplo.com', 'ana@exemplo.com'],
  ['ana\uFE0F@exemplo.com', 'ana@exemplo.com'],
  ['ana@exemplo.com\u115f', 'ana@exemplo.com'],
  ['ane\u0301@exemplo.com', 'an\u00e9@exemplo.com'],
]
// Código de recuperação: o mesmo que o servidor aceita (minúsculas, espaços e traços; O é 0, I e L são 1).
const CODIGOS_VALIDOS = ['7K2QF-9XBRT-M4WDA-H8C3N', '7k2qf 9xbrt m4wda h8c3n', '7K2QF9XBRTM4WDAH8C3N', 'OOOOO-IIIII-LLLLL-00000']
const CODIGOS_INVALIDOS = ['7K2QF-9XBRT-M4WDA-H8C3U', '7K2QF-9XBRT-M4WDA-H8C3', '7K2QF-9XBRT-M4WDA-H8C3NN', '7K2QF-9XBRT-M4WDA-H8C3É', '']
const NOMES_IGUAIS = [
  ['STRASSE', 'Straße'],
  ['  Família   Gonçalves ', 'familia goncalves'],
  ['CASA', 'casa'],
  ['ﬁnanças', 'financas'],
  ['ᾳ', 'αι'],
  ['Casa\uFEFFNova', 'CasaNova'],
  ['Ca\u200bsa', 'Casa'],
]
// Marcas de classe 0 ("ा", "ั", U+FE0F) contam; U+FEFF não é espaço; "ı" sem ponto não é "i".
const NOMES_DIFERENTES = [
  ['Casa 1', 'Casa 2'],
  ['Casa', 'Casas'],
  ['क', 'का'],
  ['ก', 'กั'],
  ['Cofre ❤\uFE0F', 'Cofre ❤'],
  ['Casa\uFEFFNova', 'Casa Nova'],
  ['ımã', 'imã'],
]

describe('Tela de entrada: regras iguais às do servidor', () => {
  test('e-mail: até 64 caracteres antes do @ e 254 no total (como validate_email)', () => {
    assert.ok(isValidEmail(`${'a'.repeat(64)}@example.com`))
    assert.ok(!isValidEmail(`${'a'.repeat(65)}@example.com`))
    assert.ok(isValidEmail(`a@${'b'.repeat(240)}.com`)) // 246 no total
    assert.ok(!isValidEmail(`a@${'b'.repeat(250)}.com`)) // 256 no total
    assert.ok(!isValidEmail(''))
    assert.ok(!isValidEmail('   '))
    assert.ok(!isValidEmail('ana@exemplo')) // sem ponto no domínio
    assert.ok(!isValidEmail('ana@exemplo.c')) // final com 1 letra
    assert.ok(isValidEmail('  ANA@Exemplo.com.br  '))
  })

  test('e-mail: sem ponto no começo, no fim ou dois seguidos, como o servidor', () => {
    for (const email of EMAILS_ACEITOS) assert.ok(isValidEmail(email), email)
    for (const email of EMAILS_RECUSADOS) assert.ok(!isValidEmail(email), email)
  })

  test('e-mail: caracteres invisíveis colados saem (senão, ninguém entrava digitando o que via)', () => {
    for (const [raw, clean] of EMAILS_LIMPOS) assert.equal(cleanEmail(raw), clean, raw)
    assert.equal(cleanEmail(' \ufeffana@exemplo.com\u202e '), 'ana@exemplo.com')
    assert.ok(isValidEmail('ma\u200bria@exemplo.com'))
    assert.ok(!isValidEmail('\u200b\u200c'))
  })

  test('e-mail: os limites contam caracteres, como o servidor (um emoji é um, "e" com acento também)', () => {
    assert.ok(isValidEmail(`${'\u{1F600}'.repeat(33)}@exemplo.com`))
    assert.ok(isValidEmail(`${'a'.repeat(63)}e\u0301@exemplo.com`))
    assert.ok(!isValidEmail(`${'a'.repeat(64)}e\u0301@exemplo.com`))
  })

  test('senha: emojis e acentos contam como um caractere, igual ao servidor (len do Python)', () => {
    assert.equal(passwordLength('😀😀😀😀'), 4)
    assert.equal(passwordProblem('😀😀😀😀'), 'short') // 8 unidades UTF-16, mas 4 caracteres
    assert.equal(passwordProblem('😀'.repeat(8)), null)
    assert.equal(passwordProblem('ação'.repeat(2)), null)
    assert.equal(passwordProblem('😀'.repeat(201)), 'long')
    assert.equal(passwordProblem('😀'.repeat(200)), null)
    assert.equal(passwordProblem('senha boa com espaço '), 'spaces')
    assert.equal(passwordStrength('😀'.repeat(8)), 0) // poucos caracteres diferentes
  })

  test('código de recuperação: o formato que o servidor aceita (sem U, que nunca é válido)', () => {
    for (const code of CODIGOS_VALIDOS) assert.ok(isRecoveryCode(code), code)
    for (const code of CODIGOS_INVALIDOS) assert.ok(!isRecoveryCode(code), code)
  })

  test('nome do cofre: comparação sem acento, maiúsculas e espaços extras', () => {
    assert.equal(foldName('  Família   Gonçalves '), 'familia goncalves')
    for (const [a, b] of NOMES_IGUAIS) assert.equal(foldName(a), foldName(b), `${a} = ${b}`)
    for (const [a, b] of NOMES_DIFERENTES) assert.notEqual(foldName(a), foldName(b), `${a} ≠ ${b}`)
  })

  test('nome do cofre: invisíveis não contam, menos o que junta emojis (U+200D), como o servidor', () => {
    assert.equal(foldName('\u202eCasa'), foldName('Casa'))
    assert.notEqual(foldName('\u{1F468}\u200d\u{1F469}'), foldName('\u{1F468}\u{1F469}'))
  })
})

describe('Tela de entrada: mensagens de erro', () => {
  test('cada código do servidor vira a mensagem certa', () => {
    assert.equal(gateError(new ApiError(401, 'x', 'bad-credentials'), t), 'E-mail ou senha incorretos.')
    assert.equal(gateError(new ApiError(401, 'x', 'bad-recovery'), t), 'E-mail ou código incorretos.')
    assert.equal(gateError(new ApiError(429, 'x', 'throttled', 45), t), 'Muitas tentativas. Tente de novo em 45 s.')
    assert.equal(gateError(new ApiError(409, 'x', 'corrupted'), t), gateError(new ApiError(409, 'x', 'unreadable'), t))
    assert.equal(gateError(new ApiError(0, 'network'), t), 'O Lume não está respondendo')
    assert.equal(gateError(new ApiError(500, 'x'), t), 'Não deu para entrar. Tente de novo.')
    assert.equal(gateError(new Error('qualquer'), t), 'Não deu para entrar. Tente de novo.')
  })

  test('senha recusada pelo servidor mostra o motivo, e não "curta" para tudo', () => {
    assert.equal(passwordServerError(new ApiError(422, 'x', 'weak-password-short'), t), 'Use pelo menos 8 caracteres.')
    assert.equal(passwordServerError(new ApiError(422, 'x', 'weak-password-long'), t), 'Senha longa demais (máximo de 200 caracteres).')
    assert.equal(passwordServerError(new ApiError(422, 'x', 'weak-password-spaces'), t), 'A senha não pode começar nem terminar com espaço.')
    assert.equal(passwordServerError(new ApiError(401, 'x', 'bad-recovery'), t), null)
    assert.equal(passwordServerError(new Error('x'), t), null)
  })
})

describe('Arquivo do código de recuperação', () => {
  test('nome do arquivo sem acento, sem traço sobrando e nunca vazio', () => {
    assert.equal(slugify('Família Gonçalves'), 'familia-goncalves')
    assert.equal(slugify('  Casa / Praia!  '), 'casa-praia')
    assert.equal(slugify('Empresa 2026'), 'empresa-2026')
    assert.equal(slugify('💰💰'), 'cofre')
    assert.equal(slugify('---'), 'cofre')
    assert.equal(slugify('日本'), 'cofre')
    const long = slugify('a'.repeat(30) + ' ' + 'b'.repeat(30))
    assert.ok(long.length <= 48 && !long.endsWith('-'))
  })
})

describe('Lume fora do ar', () => {
  test('o aviso cita os três atalhos de iniciar, que existem na pasta do Lume (o de Linux faltava)', () => {
    for (const lang of ['pt', 'en', 'es'] as const) {
      const text = createI18n(lang, 'BRL').t('gate.offlineBody')
      for (const script of ['iniciar-windows.bat', 'iniciar-macos.command', 'iniciar-linux.sh']) {
        assert.ok(text.includes(script), `${lang}: ${script}`)
        assert.ok(existsSync(`../${script}`), script)
      }
    }
  })
})
