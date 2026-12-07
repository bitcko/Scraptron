// Screenshot a Scraptron page in headless Chrome, signed in with a throwaway server's cookie.
//
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
//     --remote-debugging-port=9333 --user-data-dir=/tmp/scraptron-test/chrome &
//   SCRAPTRON_COOKIE_FILE=/tmp/scraptron-test/<name>/cookie node scripts/shot.mjs http://127.0.0.1:4796/ceo out.png [waitMs] [js]
//
// LIGHT=1 for the light theme, WIDTH/HEIGHT for the window size. `js` runs after the wait
// (e.g. a click), then the shot is taken 3.5 s later.
import fs from 'node:fs'

const [url, out, wait = '6000', js = ''] = process.argv.slice(2)
if (!url || !out) {
  console.error('usage: SCRAPTRON_COOKIE_FILE=… node scripts/shot.mjs <url> <out.png> [waitMs] [js]')
  process.exit(2)
}
const cookie = fs.readFileSync(process.env.SCRAPTRON_COOKIE_FILE ?? '', 'utf8').trim()
const devtools = process.env.CDP ?? 'http://127.0.0.1:9333'
const tgt = await (await fetch(`${devtools}/json/new?about:blank`, { method: 'PUT' })).json()
const ws = new WebSocket(tgt.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let n = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
})
const send = (method, params = {}) => new Promise((r) => { const id = ++n; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
await send('Network.enable')
await send('Network.setCookie', { name: 'scraptron_session', value: cookie, domain: new URL(url).hostname, path: '/', httpOnly: true })
await send('Emulation.setDeviceMetricsOverride', { width: Number(process.env.WIDTH ?? 1440), height: Number(process.env.HEIGHT ?? 880), deviceScaleFactor: 1, mobile: false })
if (process.env.LIGHT) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
await send('Page.enable')
await send('Page.navigate', { url })
await new Promise((r) => setTimeout(r, Number(wait)))
if (js) {
  await send('Runtime.evaluate', { expression: js, awaitPromise: true })
  await new Promise((r) => setTimeout(r, 3500))
}
const shot = await send('Page.captureScreenshot', { format: 'png' })
fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
await fetch(`${devtools}/json/close/${tgt.id}`)
ws.close()
console.log('saved', out)
