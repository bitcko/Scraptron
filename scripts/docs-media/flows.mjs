// Runs one of the docs' flows on a seeded throwaway server, with real agents, and saves the
// screenshots it takes on the way (states that agents make and that don't last: a plan waiting for
// approval, stories, a running sprint, a review verdict, a chat's changes).
//
//   node scripts/docs-media/flows.mjs <throwaway name> <port> <flow> [--width 1440 --height 900]
//
// The flow is flows/<flow>.mjs: `export default async ({ tab, rec, api, seed, shot }) => …`. It drives
// the page like a person (cdp.mjs) and calls `shot(name)` to save landing/public/docs/shots/<name>.webp.
// The docs once had videos of these flows; `rec` and `tab.caption` are kept as no-ops so the flows
// read the same.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { openTab, sleep } from './cdp.mjs'

const args = process.argv.slice(2)
const [name, port, flow] = args
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d)
if (!name || !port || !flow) {
  console.error('usage: node scripts/docs-media/flows.mjs <throwaway name> <port> <flow>')
  process.exit(2)
}
const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '../..')
const dir = path.join(process.env.SCRAPTRON_TEST_DIR ?? '/tmp/scraptron-test', name)
const seedFile = path.join(dir, 'seed.json')
const seed = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, 'utf8')) : {}
const base = `http://127.0.0.1:${port}`
const cookieFile = path.join(dir, 'cookie')
const width = Math.round(Number(opt('width', 1440)) / 2) * 2
const height = Math.round(Number(opt('height', 900)) / 2) * 2
const shotDir = path.join(root, 'landing/public/docs/shots')

/** The throwaway server's API, as its owner. */
export async function api(method, p, body) {
  const cookie = fs.readFileSync(cookieFile, 'utf8').trim()
  const r = await fetch(`${base}/api${p}`, {
    method,
    headers: { cookie: `scraptron_session=${cookie}`, 'content-type': 'application/json', origin: base },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${p} answered ${r.status}: ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

/** Waits for `test()` to give something truthy, checking every 3 s, up to `minutes`. */
export async function until(test, minutes = 10, what = 'a condition') {
  const end = Date.now() + minutes * 60_000
  while (Date.now() < end) {
    const v = await test().catch(() => null)
    if (v) return v
    await sleep(3000)
  }
  throw new Error(`gave up waiting for ${what} after ${minutes} min`)
}

const tab = await openTab({ base, cookieFile: fs.existsSync(cookieFile) ? cookieFile : undefined, width, height, theme: opt('theme', 'dark') })

/** What the flows call to cut waits out of a video: nothing to do without one. */
const rec = { async start() {}, pause() {}, resume() {}, time: 0 }
// No captions on screen: they were for the videos.
tab.caption = async () => {}

/** Saves a docs screenshot now (without the drawn pointer and caption). */
async function shot(shotName, opts = {}) {
  const png = path.join(dir, `${shotName}.png`)
  await tab.eval('document.querySelectorAll("[data-docs-cursor=caption]").forEach((e) => (e.style.visibility = "hidden"))')
  await tab.screenshot(png, opts)
  await tab.eval('document.querySelectorAll("[data-docs-cursor=caption]").forEach((e) => (e.style.visibility = ""))')
  fs.mkdirSync(shotDir, { recursive: true })
  execFileSync('cwebp', ['-quiet', '-q', '82', '-m', '6', png, '-o', path.join(shotDir, `${shotName}.webp`)])
  console.log('shot', shotName)
}

const script = (await import(path.join(here, 'flows', `${flow}.mjs`))).default
const started = Date.now()
const log = (...a) => console.log(`[${flow} ${Math.round((Date.now() - started) / 1000)}s]`, ...a)
try {
  /** Saves the page's sign-in cookie for api(), after a script signs in through the page. */
  const keepCookie = async () => {
    const { cookies } = await tab.send('Network.getCookies', { urls: [base] })
    const c = cookies.find((x) => x.name === 'scraptron_session')
    if (c) fs.writeFileSync(cookieFile, c.value, { mode: 0o600 })
  }
  await script({ tab, rec, api, until, seed, shot, log, sleep, base, dir, here, keepCookie })
} finally {
  // Chrome may have dropped the connection during a long wait: don't let that hide the error.
  await Promise.race([tab.close().catch(() => {}), sleep(5000)])
}
console.log(`flow ${flow}: done in ${Math.round((Date.now() - started) / 1000)} s`)
