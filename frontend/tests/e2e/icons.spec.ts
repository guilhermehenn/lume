// Ícones do app: o .ico para o Safari e para quem não lê SVG, o SVG para
// os outros navegadores e o ícone de atalho da Apple. Sem manifesto: o app local não é para instalar.

import { expect, test } from './fixtures'

/** Largura e altura de um PNG, lidas do cabeçalho (IHDR). */
function pngSize(body: Buffer): [number, number] {
  expect(body.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return [body.readUInt32BE(16), body.readUInt32BE(20)]
}

test('a página aponta para os três ícones, e cada um é servido no formato certo', async ({ page }) => {
  await page.goto('/')
  const links = await page.locator('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]').evaluateAll((els) =>
    els.map((el) => [el.getAttribute('rel'), el.getAttribute('href'), el.getAttribute('type') ?? ''].join(' ')),
  )
  // O .ico serve ao Safari (aba e favoritos), que não usa o SVG. O "?lume" deixa o endereço dos
  // ícones só do Lume (um ícone guardado de outro app local na mesma porta não vale aqui).
  expect(links).toEqual(['icon /favicon.ico?lume ', 'icon /favicon.svg?lume image/svg+xml', 'apple-touch-icon /apple-touch-icon.png?lume '])

  const ico = await page.request.get('/favicon.ico?lume')
  expect(ico.status()).toBe(200)
  // Sempre conferido com o servidor: o navegador não fica com um ícone velho guardado.
  expect(ico.headers()['cache-control']).toBe('no-cache')
  const body = await ico.body()
  expect(body.readUInt16LE(0)).toBe(0)
  expect(body.readUInt16LE(2)).toBe(1) // tipo: ícone
  const count = body.readUInt16LE(4)
  const sizes = Array.from({ length: count }, (_, i) => body[6 + 16 * i] || 256)
  expect(sizes).toEqual([16, 32, 48])
  // Até 48 px, bitmap de 32 bits (o formato que todo programa do Windows lê), não PNG.
  for (let i = 0; i < count; i++) {
    const offset = body.readUInt32LE(6 + 16 * i + 12)
    expect(body.readUInt32LE(offset)).toBe(40)
    expect(body.readUInt16LE(offset + 14)).toBe(32)
  }

  const svg = await page.request.get('/favicon.svg')
  expect(svg.headers()['content-type']).toContain('image/svg+xml')
  const text = await svg.text()
  // Ids com prefixo: o antigo usava id="g", que podia colidir com outro SVG na mesma página.
  expect(text).not.toMatch(/id="g"/)
  expect([...text.matchAll(/id="([^"]+)"/g)].every(([, id]) => id.startsWith('lume-'))).toBe(true)

  const touch = await page.request.get('/apple-touch-icon.png')
  expect(touch.status()).toBe(200)
  expect(touch.headers()['content-type']).toBe('image/png')
  const png = await touch.body()
  expect(pngSize(png)).toEqual([180, 180])
  // Sem transparência (o iOS preencheria os cantos de preto): PNG em RGB, tipo de cor 2.
  expect(png[25]).toBe(2)
})

test('o navegador carrega o ícone da aba sem erro', async ({ page }) => {
  const failed: string[] = []
  page.on('response', (r) => {
    if (/favicon|apple-touch/.test(r.url()) && r.status() >= 400) failed.push(`${r.status()} ${r.url()}`)
  })
  await page.goto('/')
  const loaded = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"][type="image/svg+xml"]')!
    const img = new Image()
    img.src = link.href
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  })
  expect(loaded).toEqual([64, 64])
  expect(failed).toEqual([])
})
