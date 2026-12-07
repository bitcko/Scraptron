import { describe, expect, it } from 'vitest'
import css from '@/ui/tokens.css?raw'

function tokens(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(`${selector} {`)).split('}')[0]!
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toUpperCase()]))
}
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

describe.each([
  [':root', { bg: '#F1F2FA', fg: '#171A2B', accent: '#5038D7', ok: '#067C68' }],
  ['.dark', { bg: '#171A2B', fg: '#F1F2FA', accent: '#A89AFF', ok: '#5CE7C0' }],
])('Theme %s', (selector, brand) => {
  const t = tokens(selector)
  it('uses the brand palette (design/scraptron/README.md)', () => expect(t).toMatchObject(brand))
  it.each(['bg', 'surface', 'surface-2'])('text is readable on %s', (on) => {
    for (const text of ['fg', 'muted', 'accent', 'ok', 'warn', 'danger', 'info']) expect(contrast(t[text]!, t[on]!), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5)
  })
  it('text is readable on filled buttons and chosen items', () => {
    expect(contrast(t['accent-fg']!, t.accent!)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t['danger-fg']!, t.danger!)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.accent!, t['accent-soft']!)).toBeGreaterThanOrEqual(4.5)
  })
})
