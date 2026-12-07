import { describe, expect, it } from 'vitest'
import manifestText from '../../../../public/manifest.webmanifest?raw'
import indexHtml from '../../../../index.html?raw'
import icon192 from '../../../../public/icon-192.png?inline'
import icon512 from '../../../../public/icon-512.png?inline'
import maskable512 from '../../../../public/icon-maskable-512.png?inline'

type Icon = { src: string; sizes: string; type: string; purpose: string }
const manifest = JSON.parse(manifestText) as { name: string; start_url: string; display: string; icons: Icon[] }
const files: Record<string, string> = { '/icon-192.png': icon192, '/icon-512.png': icon512, '/icon-maskable-512.png': maskable512 }

/** Width and height read from a PNG's header. */
function pngSize(dataUrl: string) {
  const png = Uint8Array.from(atob(dataUrl.split(',')[1]!), (c) => c.charCodeAt(0))
  const view = new DataView(png.buffer)
  expect(String.fromCharCode(...png.subarray(1, 4))).toBe('PNG')
  return `${view.getUint32(16)}x${view.getUint32(20)}`
}

describe('web app manifest', () => {
  it('lets browsers install Scraptron as its own app, so notifications carry its logo', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(manifest.name).toBe('Scraptron')
    expect(manifest.start_url).toBe('/')
    expect(manifest.display).toBe('standalone')
    const sizes = manifest.icons.filter((i) => i.purpose === 'any').map((i) => i.sizes)
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']))
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true)
  })

  it('names icons that exist at the size it says', () => {
    for (const i of manifest.icons) {
      expect(i.type).toBe('image/png')
      expect(files[i.src], i.src).toBeDefined()
      expect(pngSize(files[i.src]!)).toBe(i.sizes)
    }
  })
})
