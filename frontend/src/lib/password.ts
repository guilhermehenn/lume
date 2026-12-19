// Regras da senha do cofre (as mesmas do back-end) e um medidor simples de força.

export type PasswordProblem = 'short' | 'long' | 'spaces'

/** Caracteres como o servidor conta (pontos de código): um emoji é 1, não 2. */
export function passwordLength(password: string): number {
  return [...password].length
}

export function passwordProblem(password: string): PasswordProblem | null {
  const length = passwordLength(password)
  if (length < 8) return 'short'
  if (length > 200) return 'long'
  if (password !== password.trim()) return 'spaces'
  return null
}

/** 0 fraca · 1 razoável · 2 boa · 3 forte. Comprimento pesa mais que variedade. */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 {
  if (passwordProblem(password)) return 0
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length
  const unique = new Set(password.toLowerCase()).size
  if (unique < 4) return 0
  const length = passwordLength(password)
  let score = length >= 16 ? 2 : length >= 12 ? 1 : 0
  if (kinds >= 3) score += 1
  if (password.includes(' ') && length >= 14) score += 1
  return Math.max(1, Math.min(3, score)) as 1 | 2 | 3
}

/**
 * Invisíveis que saem do e-mail: os de controle e de formato (U+200B, U+202E…) e outros que não
 * aparecem na tela (preenchimentos do hangul, U+034F, seletores de variação, o braille vazio). Com
 * eles, o cofre era criado com um e-mail que ninguém consegue digitar. A mesma lista de
 * `registry._INVISIBLE` no servidor (um teste confere).
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu

/** O e-mail como o servidor grava (`registry._visible`): sem invisíveis, sem espaço nas pontas e em NFC. */
export function cleanEmail(email: string): string {
  return email.replace(INVISIBLE, '').trim().normalize('NFC')
}

/**
 * Mesma regra do servidor (`registry.validate_email`): sem ponto no começo, no fim ou dois seguidos.
 * Os limites contam caracteres, como o Python (com a flag `u`; sem ela, um emoji contava dois).
 */
export function isValidEmail(email: string): boolean {
  const clean = cleanEmail(email)
  return /^(?!\.)[^\s@]{1,64}(?<!\.)@(?!\.)[^\s@]+\.[^\s@.]{2,}$/u.test(clean) && !clean.includes('..') && Array.from(clean).length <= 254
}

/** Base32 de Crockford, como `crypto._CROCKFORD` no servidor: sem I, L, O e U. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * O código de recuperação como o servidor confere (`crypto.is_recovery_code`): letras e números,
 * sem diferenciar maiúsculas, com O lido como 0 e I/L como 1, 20 do alfabeto. Antes, a tela deixava
 * passar letras que o servidor nunca aceita (como U), e a tentativa contava na espera.
 */
export function isRecoveryCode(code: string): boolean {
  const clean = Array.from(code.toUpperCase())
    .filter((ch) => /[\p{L}\p{N}]/u.test(ch))
    .join('')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  return Array.from(clean).length === 20 && Array.from(clean).every((ch) => CROCKFORD.includes(ch))
}

const COMMON_DOMAINS = [
  'gmail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.com.br',
  'icloud.com',
  'me.com',
  'uol.com.br',
  'bol.com.br',
  'terra.com.br',
  'proton.me',
  'protonmail.com',
]

/** Distância de edição com troca de letras vizinhas (gmial → gmail = 1). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

/** "ana@gmial.com" → "ana@gmail.com". Só para domínios muito usados e erros pequenos. */
export function suggestEmail(email: string): string | null {
  const clean = email.trim()
  const at = clean.lastIndexOf('@')
  if (at < 1) return null
  const domain = clean.slice(at + 1).toLowerCase()
  if (domain.length < 4 || COMMON_DOMAINS.includes(domain)) return null
  let best: string | null = null
  let bestScore = 3
  for (const known of COMMON_DOMAINS) {
    const score = distance(domain, known)
    if (score < bestScore) {
      best = known
      bestScore = score
    }
  }
  return best ? `${clean.slice(0, at)}@${best}` : null
}
