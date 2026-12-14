import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DOC_SLUGS } from '@/lib/docs/pages'
import Home from '../page'
import Contact from '../contact/page'
import Docs from '../docs/page'
import Doc from '../docs/[...slug]/page'
import Enterprise from '../enterprise/page'
import HowItWorks from '../how-it-works/page'
import Install from '../install/page'
import NotFound from '../not-found'
import Security from '../security/page'
import SelfHosted from '../self-hosted/page'
import { MobileMenu } from '../mobile-menu'

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

interface El { tag: string; attrs: string; children: El[]; text: string }

/** React's static markup is well formed, so a small tag stack is enough to rebuild the tree. */
function parse(html: string): El {
  const root: El = { tag: '#root', attrs: '', children: [], text: '' }
  const stack = [root]
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const top = stack[stack.length - 1]!
    if (m[4] !== undefined) { for (const e of stack) e.text += m[4]; continue }
    if (!m[2]) continue
    const tag = m[2].toLowerCase()
    if (m[1]) { while (stack.length > 1 && stack.pop()!.tag !== tag); continue }
    const el: El = { tag, attrs: m[3] ?? '', children: [], text: '' }
    top.children.push(el)
    if (!VOID.has(tag) && !el.attrs.trimEnd().endsWith('/') && tag !== 'script' && tag !== 'style') stack.push(el)
    else if (tag === 'script' || tag === 'style') {
      const end = html.indexOf(`</${tag}>`, re.lastIndex)
      re.lastIndex = end < 0 ? html.length : end + tag.length + 3
    }
  }
  return root
}

const attr = (e: El, name: string) => e.attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const all = (e: El): El[] => [e, ...e.children.flatMap(all)]
const nameOf = (e: El) =>
  (attr(e, 'aria-label') ?? attr(e, 'aria-labelledby') ?? attr(e, 'title') ?? '') +
  e.text +
  all(e).map((x) => (x.tag === 'img' ? attr(x, 'alt') ?? '' : '')).join('')

/** Buttons and links with no name, and lists holding anything but list items (Lighthouse's button-name, link-name, list and listitem). */
function problems(html: string) {
  const els = all(parse(html))
  const unnamed = els.filter((e) => (e.tag === 'button' || (e.tag === 'a' && attr(e, 'href') !== undefined)) && !nameOf(e).trim()).map((e) => `<${e.tag}${e.attrs}>`)
  const badLists = els
    .filter((e) => e.tag === 'ul' || e.tag === 'ol')
    .flatMap((l) => l.children.filter((c) => !['li', 'script', 'template'].includes(c.tag)).map((c) => `<${l.tag}${l.attrs}> holds <${c.tag}${c.attrs}>`))
  const strayItems = els.flatMap((p) => (['ul', 'ol', 'menu'].includes(p.tag) ? [] : p.children.filter((c) => c.tag === 'li').map(() => `<${p.tag}${p.attrs}> holds <li>`)))
  return { unnamed, badLists, strayItems }
}

const NONE = { unnamed: [], badLists: [], strayItems: [] }

describe('every button and link has a name, and lists hold only list items', () => {
  it.each([
    ['/', Home], ['/how-it-works', HowItWorks], ['/security', Security], ['/install', Install], ['/self-hosted', SelfHosted],
    ['/enterprise', Enterprise], ['/docs', Docs], ['/contact', Contact], ['404', NotFound],
  ] as const)('%s', (_, Page) => {
    expect(problems(renderToStaticMarkup(<Page />))).toEqual(NONE)
  })

  it('the menu on narrow screens', () => {
    expect(problems(renderToStaticMarkup(<MobileMenu current="/" />))).toEqual(NONE)
  })

  it.each(DOC_SLUGS)('docs: %s', async (slug) => {
    const page = await Doc({ params: Promise.resolve({ slug: slug.split('/') }) })
    expect(problems(renderToStaticMarkup(page))).toEqual(NONE)
  })

  it('catches what it is for', () => {
    expect(problems('<ul><a href="/x">x</a></ul><div><li>y</li></div><button><svg></svg></button><a href="/"></a>')).toEqual({
      unnamed: ['<button>', '<a href="/">'],
      badLists: ['<ul> holds <a href="/x">'],
      strayItems: ['<div> holds <li>'],
    })
    expect(problems('<button aria-label="Close"><svg></svg></button><a href="/"><img alt="Home"/></a>')).toEqual(NONE)
  })
})
