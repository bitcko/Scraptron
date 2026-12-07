// Takes the docs' screenshots from a seeded throwaway server and saves them as WebP where the
// docs pages look for them (landing/public/docs/shots/<name>.webp).
//
//   scripts/throwaway-server.sh start docs 4797 && python3 -I scripts/demo-seed.py docs 4797
//   node scripts/docs-media/shots.mjs docs 4797 [name …]     (or: make docs-shots)
//
// The list is shots.json: { name, url, width?, height?, theme?, wait?, steps?, element?, pad? }.
// `{tip}`-style placeholders in `url` and steps come from the seed's seed.json. Steps are
// { click }, { type }, { key }, { scroll }, { wait } or { eval } (see cdp.mjs for how a target is
// found). `element` crops the shot to one part of the page.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { openTab, sleep } from './cdp.mjs'

const [name, port, ...only] = process.argv.slice(2)
if (!name || !port) {
  console.error('usage: node scripts/docs-media/shots.mjs <throwaway name> <port> [shot …]')
  process.exit(2)
}
const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '../..')
const dir = path.join(process.env.SCRAPTRON_TEST_DIR ?? '/tmp/scraptron-test', name)
const seed = JSON.parse(fs.readFileSync(path.join(dir, 'seed.json'), 'utf8'))
const fill = (s) => s.replace(/\{(\w+)\}/g, (m, k) => seed[k] ?? m)
const list = JSON.parse(fs.readFileSync(path.join(here, 'shots.json'), 'utf8')).filter((s) => !only.length || only.includes(s.name))
const out = path.join(root, 'landing/public/docs/shots')
fs.mkdirSync(out, { recursive: true })

export async function runSteps(tab, steps = []) {
  for (const st of steps) {
    if (st.click) await tab.click(fill(st.click))
    else if (st.type) await tab.type(fill(st.type), { perKey: 5 })
    else if (st.key) await tab.key(st.key)
    else if (st.scroll) await tab.scrollTo(fill(st.scroll), st.block ?? 'start')
    else if (st.waitFor) await tab.waitFor(fill(st.waitFor), st.ms ?? 30000)
    else if (st.wait) await sleep(st.wait)
    else if (st.eval) await tab.eval(fill(st.eval))
  }
}

let failed = 0
for (const s of list) {
  const tab = await openTab({ base: `http://127.0.0.1:${port}`, cookieFile: path.join(dir, s.cookie ?? 'cookie'), width: s.width ?? 1440, height: s.height ?? 880, theme: s.theme ?? 'dark' })
  try {
    await tab.goto(fill(s.url), s.wait ?? 3000)
    await tab.eval('document.querySelectorAll("[data-docs-cursor]").forEach((e) => e.remove()); window.__cursor = null; window.__ripple = null')
    await runSteps(tab, s.steps)
    await sleep(s.settle ?? 800)
    const png = path.join(dir, `${s.name}.png`)
    await tab.screenshot(png, { element: s.element ? fill(s.element) : undefined, pad: s.pad ?? 0 })
    const webp = path.join(out, `${s.name}.webp`)
    execFileSync('cwebp', ['-quiet', '-q', String(s.quality ?? 82), '-m', '6', png, '-o', webp])
    console.log('shot', s.name, `${Math.round(fs.statSync(webp).size / 1024)} KB`)
  } catch (e) {
    failed++
    console.error('FAILED', s.name, e.message)
  } finally {
    await tab.close()
  }
}
process.exit(failed ? 1 : 0)
