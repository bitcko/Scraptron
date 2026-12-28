// A small Chrome DevTools Protocol driver for the docs' screenshots: no browser
// automation package, only the headless Chrome the live checks already use.
//
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
//     --remote-debugging-port=9333 --user-data-dir=/tmp/scraptron-test/chrome &
//
// Pages are found by what people see (a button's text, a label), the way a person would, so the
// scripts survive class name changes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * What must not show in public pictures: this computer's name, its network addresses and the home
 * folder's user name, each with a stand-in. Pages get them replaced as they render (redactScript).
 */
export function privateStrings() {
  const pairs = []
  const host = os.hostname()
  if (host) {
    pairs.push([host, 'this-mac.local'])
    if (host.endsWith('.local')) pairs.push([host.slice(0, -6), 'this-mac'])
  }
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (!a.internal && a.family === 'IPv4') pairs.push([a.address, '192.168.1.20'])
  }
  // The throwaway server's repositories, as a person's own folder.
  const test = process.env.SCRAPTRON_TEST_DIR ?? '/tmp/scraptron-test'
  for (const n of process.argv.slice(2, 3)) pairs.push([path.join(test, n, 'repos'), '/Users/you/projects'])
  const user = os.userInfo().username
  if (user) pairs.push([`/Users/${user}`, '/Users/you'], [`/home/${user}`, '/home/you'])
  return pairs
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Opens a tab signed in with a throwaway server's cookie, at the given size and theme. */
export async function openTab({ base, cookieFile, width = 1440, height = 900, theme = 'dark', devtools = process.env.CDP ?? 'http://127.0.0.1:9333' }) {
  const tgt = await (await fetch(`${devtools}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(tgt.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let n = 0
  const pending = new Map()
  const listeners = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    } else if (m.method && listeners.has(m.method)) {
      for (const f of listeners.get(m.method)) f(m.params)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++n
      pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
      ws.send(JSON.stringify({ id, method, params }))
    })
  const on = (method, f) => listeners.set(method, [...(listeners.get(method) ?? []), f])

  await send('Network.enable')
  await send('Page.enable')
  // A background tab gets fewer, smaller screencast frames: keep this one in front.
  await send('Page.bringToFront')
  await send('Runtime.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${redactScript.toString()})(${JSON.stringify(privateStrings())})` })
  if (cookieFile) {
    const value = fs.readFileSync(cookieFile, 'utf8').trim()
    await send('Network.setCookie', { name: 'scraptron_session', value, domain: new URL(base).hostname, path: '/', httpOnly: true })
  }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] })

  const tab = {
    send,
    on,
    width,
    height,
    base,
    async close() {
      await fetch(`${devtools}/json/close/${tgt.id}`)
      ws.close()
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
      return r.result.value
    },
    async goto(path, wait = 2500) {
      await send('Page.navigate', { url: /^[a-z]+:/.test(path) ? path : base + path })
      await sleep(wait)
      await tab.cursorInit()
      if (tab.lastCaption) await tab.caption(tab.lastCaption)
    },
    /** Waits until the page shows `text` (or `selector` matches), up to `ms`. */
    async waitFor(textOrSel, ms = 30000) {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (await tab.eval(`(${find.toString()})(${JSON.stringify(textOrSel)}) !== null`)) return
        await sleep(300)
      }
      throw new Error(`timed out waiting for ${textOrSel}`)
    },
    /** The centre of the element a person would mean by `textOrSel`. */
    async point(textOrSel) {
      const q = JSON.stringify(textOrSel)
      // Scroll only when it is off screen, covered, or past the edge of a panel that scrolls (scrolling closes open menus and popovers), then
      // wait for the page's smooth scrolling to finish before measuring.
      const scrolled = await tab.eval(`(() => { const el = (${find.toString()})(${q}); if (!el) return null;
        const a = el.getBoundingClientRect(); const top = document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2);
        if (top && (el === top || el.contains(top) || top === el.parentElement)) return false;
        let p = el.parentElement; while (p && !(/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)) p = p.parentElement;
        if (p && p !== document.scrollingElement) { const pr = p.getBoundingClientRect(); p.scrollTop += a.top + a.height / 2 - (pr.top + pr.height / 2) }
        else el.scrollIntoView({ block: 'center', inline: 'nearest' });
        return true })()`)
      if (scrolled === null) throw new Error(`nothing on the page matches ${textOrSel}`)
      if (scrolled) await sleep(700)
      const r = await tab.eval(`(() => { const el = (${find.toString()})(${q}); if (!el) return null; const b = el.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
      if (!r) throw new Error(`nothing on the page matches ${textOrSel}`)
      return r
    },
    async cursorInit() {
      await tab.eval(`(${cursorScript.toString()})()`)
    },
    async moveTo(p, ms = 450) {
      await tab.eval(`window.__cursor && window.__cursor(${p.x}, ${p.y}, ${ms})`)
      await sleep(ms + 60)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y })
    },
    async click(textOrSel, { pause = 500 } = {}) {
      await tab.waitFor(textOrSel)
      const p = await tab.point(textOrSel)
      await sleep(150)
      await tab.moveTo(p)
      await tab.eval('window.__ripple && window.__ripple()')
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 })
      await sleep(pause)
    },
    /** Types like a person, one key at a time (`perKey` ms apart). */
    async type(text, { perKey = 45 } = {}) {
      for (const ch of text) {
        if (ch === '\n') await tab.key('Enter')
        else await send('Input.insertText', { text: ch })
        await sleep(perKey)
      }
    },
    async key(key) {
      const codes = { Enter: 13, Escape: 27, Tab: 9 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: codes[key], text: key === 'Enter' ? '\r' : undefined })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: codes[key] })
    },
    /** Drags from one element to another with small mouse steps, so drag-and-drop libraries see it. */
    async drag(fromSel, toSel, { steps = 24 } = {}) {
      // Measuring one end can scroll the page and move the other (a long column on a short screen):
      // measure again until neither moves, so the drag starts on the card and ends on the column.
      let a = await tab.point(fromSel)
      let b = await tab.point(toSel)
      for (let i = 0; i < 3; i++) {
        const a2 = await tab.point(fromSel)
        const b2 = await tab.point(toSel)
        const same = Math.abs(a2.x - a.x) + Math.abs(a2.y - a.y) + Math.abs(b2.x - b.x) + Math.abs(b2.y - b.y) < 2
        a = a2
        b = b2
        if (same) break
      }
      await tab.moveTo(a)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', clickCount: 1 })
      for (let i = 1; i <= steps; i++) {
        const x = a.x + ((b.x - a.x) * i) / steps
        const y = a.y + ((b.y - a.y) * i) / steps
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 })
        await tab.eval(`window.__cursor && window.__cursor(${x}, ${y}, 0)`)
        await sleep(28)
      }
      await sleep(200)
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 })
      await sleep(600)
    },
    async scrollTo(textOrSel, block = 'start') {
      // Parts of a page load after it does: give the target a moment to appear.
      await tab.waitFor(textOrSel, 15000).catch(() => console.error(`scrollTo: no ${textOrSel}`))
      await tab.eval(`(() => { const el = (${find.toString()})(${JSON.stringify(textOrSel)}); el && el.scrollIntoView({ block: ${JSON.stringify(block)}, behavior: 'smooth' }) })()`)
      await sleep(900)
    },
    /** A caption at the bottom of the frame (burned into the video), or none with an empty string. */
    async caption(text) {
      tab.lastCaption = text
      await tab.eval(`(${captionScript.toString()})(${JSON.stringify(text)})`)
    },
    /** A PNG of the page, or of one element (with `pad` pixels around it). */
    async screenshot(out, { element, pad = 0 } = {}) {
      let clip
      if (element) {
        const b = await tab.eval(`(() => { const el = (${find.toString()})(${JSON.stringify(element)}); if (!el) return null;
          const r = el.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height } })()`)
        if (!b) throw new Error(`nothing on the page matches ${element}`)
        clip = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + 2 * pad, height: b.height + 2 * pad, scale: 1 }
      }
      await tab.eval('document.querySelectorAll("[data-docs-cursor]").forEach((e) => (e.style.display = "none"))')
      const shot = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) })
      fs.writeFileSync(out, Buffer.from(shot.data, 'base64'))
      await tab.eval('document.querySelectorAll("[data-docs-cursor]").forEach((e) => (e.style.display = ""))')
    },
  }
  return tab
}

/**
 * Runs in the page: the element a person means. `css:…` is a CSS selector; `label:…` an
 * aria-label; `card:…` the board card whose title starts with that text; anything else the innermost visible button, link, tab, option or heading whose
 * text is exactly that (then the innermost element containing it).
 */
function find(q) {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    // More than a pixel or two: screen-reader-only twins of controls are 1 px.
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'
  }
  if (q.startsWith('css:')) return [...document.querySelectorAll(q.slice(4))].find(visible) ?? null
  if (q.startsWith('card:')) return [...document.querySelectorAll('section[aria-label] article button')].filter(visible).find((b) => (b.innerText ?? '').trim().startsWith(q.slice(5))) ?? null
  if (q.startsWith('label:')) return [...document.querySelectorAll(`[aria-label="${q.slice(6)}"]`)].find(visible) ?? null
  const norm = (s) => s.replace(/\s+/g, ' ').trim()
  const dialog = [...document.querySelectorAll('[role=dialog]')].filter(visible).pop()
  const scope = dialog ?? document
  const actionable = 'button, a, [role=tab], [role=option], [role=menuitem], label, h1, h2, h3, summary, [role=button]'
  for (const sc of dialog ? [scope, document] : [scope]) {
    const exact = [...sc.querySelectorAll(actionable)].filter((el) => visible(el) && (norm(el.innerText ?? '') === q || el.getAttribute('aria-label') === q))
    if (exact.length) return exact[exact.length - 1]
  }
  const all = [...scope.querySelectorAll('body *, [role=dialog] *')].filter((el) => visible(el) && norm(el.innerText ?? '').includes(q))
  return all.length ? all[all.length - 1] : null
}

/** Runs in the page: a drawn mouse pointer and click ripple, since screencasts don't show the real one. */
function cursorScript() {
  if (document.querySelector('[data-docs-cursor=pointer]')) return
  const c = document.createElement('div')
  c.dataset.docsCursor = 'pointer'
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9.5 21z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>'
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none', transform: `translate(${innerWidth * 0.6}px, ${innerHeight * 0.55}px)`, filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.5))' })
  document.documentElement.appendChild(c)
  let x = innerWidth * 0.6
  let y = innerHeight * 0.55
  window.__cursor = (nx, ny, ms) => {
    c.style.transition = ms ? `transform ${ms}ms cubic-bezier(.3,.7,.3,1)` : 'none'
    c.style.transform = `translate(${nx - 3}px, ${ny - 2}px)`
    x = nx
    y = ny
  }
  window.__ripple = () => {
    const r = document.createElement('div')
    r.dataset.docsCursor = 'ripple'
    Object.assign(r.style, { position: 'fixed', left: `${x - 18}px`, top: `${y - 18}px`, width: '36px', height: '36px', borderRadius: '50%', border: '2px solid rgba(124,92,255,.9)', zIndex: 2147483646, pointerEvents: 'none', transition: 'transform .45s ease-out, opacity .45s ease-out', transform: 'scale(.3)', opacity: '1' })
    document.documentElement.appendChild(r)
    requestAnimationFrame(() => {
      r.style.transform = 'scale(1.4)'
      r.style.opacity = '0'
    })
    setTimeout(() => r.remove(), 600)
  }
}

/** Runs in the page: replaces private strings in text and form fields, now and as the page changes. */
function redactScript(pairs) {
  if (!pairs.length) return
  const fix = (t) => pairs.reduce((acc, [a, b]) => acc.split(a).join(b), t)
  const has = (t) => t && pairs.some(([a]) => t.includes(a))
  const walk = (root) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) if (has(n.nodeValue)) n.nodeValue = fix(n.nodeValue)
    if (root.querySelectorAll) for (const el of root.querySelectorAll('input, textarea')) if (has(el.value)) el.value = fix(el.value)
  }
  const start = () => {
    walk(document.body)
    new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') { if (has(m.target.nodeValue)) m.target.nodeValue = fix(m.target.nodeValue) } else for (const n of m.addedNodes) n.nodeType === 3 ? has(n.nodeValue) && (n.nodeValue = fix(n.nodeValue)) : n.nodeType === 1 && walk(n) } })
      .observe(document.body, { subtree: true, childList: true, characterData: true })
  }
  document.body ? start() : addEventListener('DOMContentLoaded', start)
}

/** Runs in the page: the caption strip for videos. */
function captionScript(text) {
  let el = document.querySelector('[data-docs-cursor=caption]')
  if (!el) {
    el = document.createElement('div')
    el.dataset.docsCursor = 'caption'
    Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', maxWidth: '78%', padding: '10px 18px', borderRadius: '10px', background: 'rgba(10,10,14,.82)', color: '#fff', font: '500 21px/1.35 system-ui, -apple-system, sans-serif', textAlign: 'center', zIndex: 2147483645, pointerEvents: 'none', transition: 'opacity .25s', boxShadow: '0 6px 24px rgba(0,0,0,.35)' })
    document.documentElement.appendChild(el)
    // While a dialog is open the caption moves to the top, off its buttons.
    setInterval(() => {
      const open = [...document.querySelectorAll('[role=dialog]')].some((d) => d.getBoundingClientRect().height > 2)
      el.style.top = open ? '18px' : ''
      el.style.bottom = open ? '' : '28px'
    }, 200)
  }
  el.textContent = text
  el.style.opacity = text ? '1' : '0'
}

export { sleep }
