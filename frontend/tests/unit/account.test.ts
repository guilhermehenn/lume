// Minha conta: sair e trocar de cofre, o resumo do cofre numa linha, mensagens de erro do
// servidor (a espera depois de várias senhas erradas, a senha nova recusada) e o e-mail para envio
// com cada erro no seu campo.

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { vaultStats } from '../../src/app/vaultStats'
import { emptyState } from '../../src/data/model'
import { createSampleData } from '../../src/data/sample'
import { getSession, signOut } from '../../src/data/session'
import { actions, clearVault, getData, hasUnsaved, saveNow } from '../../src/data/store'
import { createI18n, translate } from '../../src/i18n'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError } from '../../src/api/client'
import { accountError, isHost, isPasswordError, mailFieldErrors, type MailForm } from '../../src/app/accountRules'

// Servidor de e-mail: as mesmas listas valem no servidor (test_account.py lê estas duas daqui).
// Com ":", só um IPv6 de verdade: ":" sozinho e "1.2.3:" passavam e só falhavam no envio.
const HOSTS_ACEITOS = ['localhost', '127.0.0.1', '::1', 'smtp.gmail.com', 'smtp-mail.outlook.com', 'SMTP.Exemplo.com.br', 'fe80::1', '2001:db8::25', '::ffff:192.0.2.1', '1:2:3:4:5:6:7:8', 'FE80::A']
const HOSTS_RECUSADOS = ['', 'x..com', 'smtp.x.com.', '[::1]', 'smtp_x.com', ':', ':::', '.:.', '1.2.3:', '1::2::3', '1:2:3:4:5:6:7:8:9', '::12345', 'fe80::1%eth0', '::ffff:01.2.3.4', 'smtp.x.com:587', 'ſmtp.example.com', 'ımap.example.com', 'smtp.\u212Aemp.com']

describe('Sair e trocar de cofre', () => {
  test('com tudo salvo, gravar agora termina na hora', async () => {
    clearVault()
    assert.equal(hasUnsaved(), false)
    assert.equal(await saveNow(50), true)
  })

  test('com algo por gravar e sem cofre para receber, não sai: devolve "unsaved" e não perde nada', async () => {
    clearVault()
    actions.loadSample()
    assert.equal(hasUnsaved(), true)
    assert.equal(await saveNow(50), false)
    const before = getSession()
    assert.equal(await signOut('logout'), 'unsaved')
    assert.equal(getSession(), before) // nada mudou: a tela pergunta
    assert.ok(getData().transactions.length > 0)
    // "Sair e descartar": sai mesmo assim e limpa a memória.
    assert.equal(await signOut('switch', { force: true }), 'done')
    assert.deepEqual(getSession(), { status: 'locked', reason: 'switch' })
    assert.equal(hasUnsaved(), false)
    assert.equal(getData().transactions.length, 0)
  })
})

describe('O que há no cofre, numa linha', () => {
  const pt = createI18n('pt', 'BRL').t
  test('zero, um e vários, sem "0 banco" (no português, 0 usa a forma do singular)', () => {
    assert.equal(vaultStats(emptyState(), pt), 'nenhum banco · nenhuma categoria · nenhum lançamento · nenhuma transferência · nenhuma operação de investimento · nenhum relatório salvo · nenhum lembrete · nenhum cartão')
    const s = createSampleData('2026-11-20')
    const one = { ...s, banks: s.banks.slice(0, 1), categories: s.categories.slice(0, 1), transactions: s.transactions.slice(0, 1), transfers: s.transfers.slice(0, 1), investments: s.investments.slice(0, 1), reports: [], reminders: s.reminders.slice(0, 1), cards: s.cards.slice(0, 1) }
    assert.equal(vaultStats(one, pt), '1 banco · 1 categoria · 1 lançamento · 1 transferência · 1 operação de investimento · nenhum relatório salvo · 1 lembrete · 1 cartão')
    assert.match(vaultStats(s, createI18n('en', 'BRL').t), /^19 banks · 24 categories · \d+ transactions · \d+ transfers · \d+ investment operations · no saved reports · 6 reminders · 1 card$/)
  })
})

const t = (key: string, params?: Record<string, string | number>) => translate('pt', key, params)

describe('mensagens de erro de Minha conta', () => {
  test('espera depois de várias senhas erradas diz quanto tempo, e vai para o campo da senha', () => {
    const err = new ApiError(429, 'Muitas tentativas.', 'throttled', 42)
    // Diz quanto falta, e não um erro genérico.
    assert.equal(accountError(err, t), 'Muitas tentativas. Tente de novo em 42 s.')
    assert.equal(isPasswordError(err), true)
    assert.equal(isPasswordError(new ApiError(403, '', 'bad-password')), true)
    assert.equal(isPasswordError(new ApiError(422, '', 'invalid-email')), false)
  })

  test('senha nova recusada pelo servidor: a mensagem certa para cada motivo', () => {
    // Cada recusa tem sua mensagem (curta, longa, com espaço nas pontas).
    assert.equal(accountError(new ApiError(422, '', 'weak-password-long'), t), t('create.errors.passwordLong'))
    assert.equal(accountError(new ApiError(422, '', 'weak-password-spaces'), t), t('create.errors.passwordSpaces'))
    assert.equal(accountError(new ApiError(422, '', 'weak-password-short'), t), t('create.errors.passwordShort'))
  })

  test('sem conexão e erro desconhecido', () => {
    assert.equal(accountError(new ApiError(0, ''), t), t('sync.offline'))
    assert.equal(accountError(new Error('x'), t), t('errors.generic'))
  })
})

describe('e-mail para envio: cada erro no seu campo', () => {
  const base: MailForm = { provider: 'custom', host: 'smtp.exemplo.com', port: '587', security: 'starttls', username: 'ana@exemplo.com', password: 'abcd', ready: false }

  test('servidor próprio completo passa; o usuário pode não ser um e-mail', () => {
    assert.deepEqual(mailFieldErrors(base, t), {})
    // "apikey" vale: o servidor aceita, e o remetente vira o e-mail do cofre.
    assert.deepEqual(mailFieldErrors({ ...base, username: 'apikey' }, t), {})
    assert.deepEqual(mailFieldErrors({ ...base, password: '', ready: true }, t), {})
  })

  test('servidor, porta, segurança, usuário e senha', () => {
    assert.deepEqual(mailFieldErrors({ ...base, host: '  ' }, t), { host: t('mail.errors.host') })
    for (const host of ['smtp://smtp.exemplo.com', 'smtp.exemplo.com:587', 'smtp exemplo.com', 'smtp.x.com/', '-x.com'])
      assert.deepEqual(mailFieldErrors({ ...base, host }, t), { host: t('mail.errors.hostFormat') }, host)
    for (const port of ['', '0', '65536'])
      assert.deepEqual(mailFieldErrors({ ...base, port }, t), { port: t('mail.errors.port') }, port)
    assert.deepEqual(mailFieldErrors({ ...base, security: 'none' }, t), { security: t('mail.errors.noneRemote') })
    assert.deepEqual(mailFieldErrors({ ...base, security: 'none', host: 'localhost' }, t), {})
    assert.deepEqual(mailFieldErrors({ ...base, username: ' ' }, t), { username: t('mail.errors.username') })
    assert.deepEqual(mailFieldErrors({ ...base, password: '' }, t), { password: t('mail.errors.password') })
    // O SMTP não manda senha com acento: a tela avisa antes, no campo.
    assert.deepEqual(mailFieldErrors({ ...base, password: 'senhação' }, t), { password: t('mail.errors.passwordAscii') })
    assert.deepEqual(mailFieldErrors({ ...base, password: 'abcd efgh ijkl mnop' }, t), {})
  })

  test('serviços prontos pedem um e-mail na conta que envia', () => {
    assert.deepEqual(mailFieldErrors({ ...base, provider: 'gmail', host: '', port: '' }, t), {})
    assert.deepEqual(mailFieldErrors({ ...base, provider: 'gmail', username: 'apikey' }, t), { username: t('create.errors.email') })
  })

  test('nome do servidor como o servidor confere', () => {
    for (const host of HOSTS_ACEITOS) assert.equal(isHost(host), true, host)
    for (const host of [...HOSTS_RECUSADOS, 'a'.repeat(64) + '.com']) assert.equal(isHost(host), false, host)
  })
})

test('nenhuma expressão regular no código vira classe de CSS quebrada', () => {
  // O Tailwind lê os arquivos de src/ à procura de classes. Uma expressão regular com "(?:" e
  // colchetes (a primeira versão da conferência do servidor SMTP) virou uma regra de CSS inválida, e
  // o app perdeu o estilo inteiro.
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(tsx?|css)$/.test(entry.name)) files.push(path)
    }
  }
  walk(join(process.cwd(), 'src')) // os testes rodam da pasta frontend
  // Regra simples: nada de "(?:" no código (um grupo comum, "( )", faz o mesmo numa expressão).
  const risky = files.filter((file) => readFileSync(file, 'utf8').includes('(?' + ':'))
  assert.deepEqual(risky, [])
})

test('textos da tela nos três idiomas', () => {
  const keys = ['account.recoveryLeaveTitle', 'account.recoveryLeaveStay', 'account.recoveryLeaveClose', 'mail.saveBeforeTest', 'mail.errors.hostFormat', 'mail.usernameHintCustom', 'mail.appPasswordSavedShort']
  for (const language of ['pt', 'en', 'es'] as const) {
    for (const key of keys) {
      const text = translate(language, key, { email: 'a@b.c' })
      assert.notEqual(text, key, `${language} ${key}`)
      if (language === 'en') assert.notEqual(text, translate('pt', key, { email: 'a@b.c' }), `${language} ${key} igual ao português`)
    }
  }
  assert.equal(translate('pt', 'account.recoveryLeaveTitle'), 'Fechar sem guardar o código?')
})
