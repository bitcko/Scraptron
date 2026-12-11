// Records one of the docs' demo videos from a seeded throwaway server, with real agents.
//
//   node scripts/docs-media/record.mjs <throwaway name> <port> <video> [--width 1440 --height 900]
//
// The video's script is videos/<video>.mjs: `export default async ({ tab, rec, api, seed, shot }) => …`.
// It drives the page like a person (cdp.mjs), sets captions with `tab.caption(…)`, and wraps long
// waits for agents in `rec.pause()` / `rec.resume()` so the video cuts them out. `shot(name)` saves
// a docs screenshot at that moment (for states that don't last, like a plan waiting for approval).
//
// Frames come from Chrome's screencast; ffmpeg turns them into landing/public/docs/video/<video>.mp4
// (H.264), with <video>.vtt captions and a <video>.webp poster. Frames and the run's log stay in the
// throwaway server's folder.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { openTab, sleep } from './cdp.mjs'

const args = process.argv.slice(2)
const [name, port, video] = args
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d)
if (!name || !port || !video) {
  console.error('usage: node scripts/docs-media/record.mjs <throwaway name> <port> <video>')
  process.exit(2)
}
const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '../..')
const dir = path.join(process.env.SCRAPTRON_TEST_DIR ?? '/tmp/scraptron-test', name)
const seedFile = path.join(dir, 'seed.json')
const seed = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, 'utf8')) : {}
const base = `http://127.0.0.1:${port}`
const cookieFile = path.join(dir, 'cookie')
// Even sizes: H.264 in yuv420p needs them.
const width = Math.round(Number(opt('width', 1440)) / 2) * 2
const height = Math.round(Number(opt('height', 900)) / 2) * 2
const outDir = path.join(root, 'landing/public/docs/video')
const shotDir = path.join(root, 'landing/public/docs/shots')
const frameDir = path.join(dir, 'frames', video)
fs.rmSync(frameDir, { recursive: true, force: true })
fs.mkdirSync(frameDir, { recursive: true })
fs.mkdirSync(outDir, { recursive: true })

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

// --- Recording: screencast frames, with paused stretches cut out ----------------------------
const frames = [] // { file, t } with t in video seconds
const captions = [] // { t, text }
let paused = true
let cut = 0 // seconds of real time cut so far
let pausedAt = null
let first = null
let n = 0
let lastFrame = null
const now = () => Date.now() / 1000
const videoTime = () => now() - first - cut

tab.on('Page.screencastFrame', async (p) => {
  tab.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {})
  lastFrame = p.data
  if (paused || first === null) return
  const file = path.join(frameDir, `${String(++n).padStart(6, '0')}.jpg`)
  fs.writeFileSync(file, Buffer.from(p.data, 'base64'))
  frames.push({ file, t: videoTime() })
})
/** Keeps the picture going while nothing moves (the screencast only sends changes). */
function holdFrame() {
  if (paused || !lastFrame || first === null) return
  const file = path.join(frameDir, `${String(++n).padStart(6, '0')}.jpg`)
  fs.writeFileSync(file, Buffer.from(lastFrame, 'base64'))
  frames.push({ file, t: videoTime() })
}

const rec = {
  async start() {
    await tab.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: width, maxHeight: height, everyNthFrame: 1 })
    await sleep(400)
    first = now()
    paused = false
    holdFrame()
  },
  pause() {
    holdFrame()
    paused = true
    pausedAt = now()
  },
  resume() {
    if (pausedAt !== null) cut += now() - pausedAt
    pausedAt = null
    paused = false
    // A caption set during the pause starts its cue here.
    if (tab.lastCaption && captions.at(-1)?.text !== tab.lastCaption) captions.push({ t: videoTime(), text: tab.lastCaption })
    holdFrame()
  },
  get time() {
    return videoTime()
  },
}
const origCaption = tab.caption
tab.caption = async (text) => {
  await origCaption(text)
  // A page load puts the last caption back on screen: that is not a new cue (and while paused,
  // the clock would put it in the wrong place).
  if (first !== null && !paused && captions.at(-1)?.text !== text) captions.push({ t: videoTime(), text })
}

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

const ticker = setInterval(holdFrame, 1000)
const script = (await import(path.join(here, 'videos', `${video}.mjs`))).default
const log = (...a) => console.log(`[${video} ${Math.round(first === null ? 0 : videoTime())}s]`, ...a)
try {
  /** Saves the page's sign-in cookie for api(), after a script signs in through the page. */
  const keepCookie = async () => {
    const { cookies } = await tab.send('Network.getCookies', { urls: [base] })
    const c = cookies.find((x) => x.name === 'scraptron_session')
    if (c) fs.writeFileSync(cookieFile, c.value, { mode: 0o600 })
  }
  await script({ tab, rec, api, until, seed, shot, log, sleep, base, dir, here, keepCookie })
  holdFrame()
} finally {
  clearInterval(ticker)
  // Chrome may have dropped the connection during a long wait: don't let that hide the error.
  const brief = (p) => Promise.race([p.catch(() => {}), sleep(5000)])
  await brief(tab.send('Page.stopScreencast'))
  await brief(tab.close())
}

// --- Encoding --------------------------------------------------------------------------------
if (frames.length < 2) throw new Error('no frames recorded')
const end = videoTime() + 0.5
const list = frames
  .map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.t ?? end) - f.t).toFixed(3)}`)
  .join('\n')
const listFile = path.join(frameDir, 'list.txt')
fs.writeFileSync(listFile, `${list}\nfile '${frames.at(-1).file}'\n`)
const mp4 = path.join(outDir, `${video}.mp4`)
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
  '-vf', `scale=${width}:${height}:flags=lanczos,fps=30,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', opt('crf', '27'),
  '-tune', 'stillimage', '-movflags', '+faststart', '-an', mp4])

const stamp = (t) => {
  const s = Math.max(0, t)
  const h = String(Math.floor(s / 3600)).padStart(2, '0')
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  return `${h}:${m}:${(s % 60).toFixed(3).padStart(6, '0')}`
}
const cues = captions
  .map((c, i) => ({ ...c, end: captions[i + 1]?.t ?? end }))
  .filter((c) => c.text && c.end - c.t > 0.2)
  .map((c) => `${stamp(c.t)} --> ${stamp(c.end)}\n${c.text}`)
fs.writeFileSync(path.join(outDir, `${video}.vtt`), `WEBVTT\n\n${cues.join('\n\n')}\n`)

// The poster: the frame a third of the way in, unless the script chose one (rec.posterAt).
const posterT = rec.posterAt ?? end / 3
const posterFrame = [...frames].reverse().find((f) => f.t <= posterT) ?? frames[0]
execFileSync('cwebp', ['-quiet', '-q', '80', posterFrame.file, '-o', path.join(outDir, `${video}.webp`)])
const mb = (fs.statSync(mp4).size / 1048576).toFixed(1)
console.log(`video ${video}: ${end.toFixed(0)} s, ${mb} MB, ${cues.length} captions, cut ${cut.toFixed(0)} s of waiting`)
