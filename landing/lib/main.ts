import { CREW, LandingScene, MANAGER_ID } from './scene'
import { PLANS, planFor, workFor, type Task } from './demo'
import { CHAPTERS, chapterAt, progressAt, storyAt } from './timeline'
import { COLUMNS, START, importIssues, move, storiesFromIssues, type Card, type Col } from './board'
import { connectApp, connectCommand } from './tools'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const byId = new Map(CREW.map((m) => [m.id, m]))

/**
 * Brings the server-rendered page to life: the 3D scene, the scroll story and the hands-on demos. Returns a
 * function that undoes all of it (React mounts twice in development, and the page may unmount).
 */
export function start(): () => void {
  const ac = new AbortController()
  const signal = ac.signal
  const timers = new Set<number>()
  const later = (fn: () => void, ms?: number) => {
    const t = window.setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }

  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  document.documentElement.classList.add('js')
  requestAnimationFrame(() => document.documentElement.classList.add('entered'))

  // The 3D scene, or the illustration when WebGL can't start.
  const stage = $('stage')
  const tip = $('tip')
  let scene: LandingScene | null = null
  try {
    scene = new LandingScene(stage, (h) => {
      if (!h) return void (tip.hidden = true)
      tip.innerHTML = tipFor(h.id)
      tip.hidden = false
      const x = Math.min(innerWidth - tip.offsetWidth - 12, h.x + 16)
      tip.style.transform = `translate(${x}px, ${Math.max(8, h.y - tip.offsetHeight - 12)}px)`
    })
    document.documentElement.classList.add('gl')
  } catch {
    document.documentElement.classList.add('no-gl')
  }

  function tipFor(id: string) {
    if (id === MANAGER_ID) return '<b>CEO Manager</b><span>Plans the work. Click to wave.</span>'
    const m = byId.get(id)!
    return `<b>${esc(m.name)}</b><span>${esc(m.role)} · ${esc(m.tool)}</span>`
  }

  // ---- Scroll: progress through the chapters drives the scene, the bar and the chapter list. ----
  const sections = CHAPTERS.map((id) => $(id))
  const links = [...$('chapters').querySelectorAll('a')]
  const bar = $('progress')
  let centers: number[] = []
  const measure = () => {
    centers = sections.map((s) => s.offsetTop + s.offsetHeight / 2)
    layoutScene()
  }
  let last = -1
  function onScroll() {
    // The robot under the pointer moved away with the scene.
    tip.hidden = true
    const y = scrollY + innerHeight / 2
    const p = progressAt(centers, y)
    scene?.setProgress(p)
    bar.style.transform = `scaleX(${Math.min(1, scrollY / Math.max(1, document.body.scrollHeight - innerHeight))})`
    const ch = CHAPTERS.indexOf(chapterAt(p))
    if (ch !== last) {
      last = ch
      links.forEach((a, i) => (i === ch ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')))
    }
    updateMachines(p)
    updateSessions(p)
  }
  /** The subject sits beside the text: to the right on wide screens, above the panel on narrow ones. */
  function layoutScene() {
    const wide = innerWidth >= 960
    scene?.setOffset(wide ? Math.min(320, innerWidth * 0.2) : 0, wide ? 0 : innerHeight * 0.2)
  }
  addEventListener('scroll', onScroll, { passive: true, signal })
  addEventListener('resize', () => {
    measure()
    onScroll()
  }, { signal })
  const ro = new ResizeObserver(() => {
    measure()
    onScroll()
  })
  ro.observe(document.body)

  // ---- Machines: their session counts follow the work. ----
  const counts = [...document.querySelectorAll<HTMLElement>('.machines .count')]
  function updateMachines(p: number) {
    const w = storyAt(p).work
    const busy = [Math.round(w * 3), Math.round(w * 2), Math.round(w * 1)]
    counts.forEach((c, i) => (c.textContent = `${busy[i]} of ${c.dataset.sessions} running`))
  }

  // ---- Crew: point at an agent to light its robot, click to make it wave. ----
  const roster = $('roster')
  for (const b of roster.querySelectorAll<HTMLButtonElement>('.agent')) {
    const id = b.dataset.id!
    b.addEventListener('pointerenter', () => scene?.setHighlight(id), { signal })
    b.addEventListener('pointerleave', () => scene?.setHighlight(null), { signal })
    b.addEventListener('focus', () => scene?.setHighlight(id), { signal })
    b.addEventListener('blur', () => scene?.setHighlight(null), { signal })
    b.addEventListener('click', () => scene?.wave(id), { signal })
  }

  // ---- Manager: a goal in, a plan out, approve it. ----
  const messages = $('messages')
  const goal = $<HTMLInputElement>('goal')
  let thinking = 0
  function say(html: string, who: 'you' | 'manager') {
    const el = document.createElement('div')
    el.className = `msg ${who}`
    el.innerHTML = html
    messages.append(el)
    messages.scrollTop = messages.scrollHeight
    return el
  }
  function ask(text: string) {
    const g = text.trim()
    if (!g) return goal.focus()
    messages.textContent = ''
    say(esc(g), 'you')
    const run = ++thinking
    const wait = say('<span class="typing" aria-label="The manager is reading your company"><i></i><i></i><i></i></span>', 'manager')
    later(() => {
      if (run !== thinking) return
      wait.remove()
      const plan = planFor(g)
      scene?.setPlan(plan, false)
      const el = say(`<p>I read Shop's backlog and the team. Here's a plan of ${plan.length} tasks:</p>
        <ul class="plan">${plan.map((t, i) => `<li><label><input type="checkbox" checked data-i="${i}" /> <span>${esc(t.title)}</span></label><em>${esc(t.agent)}</em></li>`).join('')}</ul>
        <div class="row"><button type="button" class="btn btn-ghost btn-small" data-act="reject">Reject plan</button><button type="button" class="btn btn-primary btn-small" data-act="approve">Approve and start</button></div>`, 'manager')
      el.querySelector('[data-act=approve]')!.addEventListener('click', () => {
        const chosen = plan.filter((_, i) => el.querySelector<HTMLInputElement>(`input[data-i="${i}"]`)!.checked)
        if (!chosen.length) return say('Tick at least one task to start.', 'manager')
        scene?.setPlan(chosen, true)
        setTasks(chosen)
        el.querySelector('.row')!.remove()
        say(`Approved. ${chosen.length === 1 ? 'One task starts' : `${chosen.length} tasks start`} now, each in its own worktree.`, 'manager')
        later(() => $('work').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth' }), 700)
      }, { signal })
      el.querySelector('[data-act=reject]')!.addEventListener('click', () => {
        el.querySelector('.row')!.remove()
        scene?.setPlan([], false)
        say('Plan rejected. Tell me what to change and I will propose another.', 'manager')
        goal.focus()
      }, { signal })
    }, reduce.matches ? 0 : 1100)
  }
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault()
    ask(goal.value)
  }, { signal })
  for (const c of document.querySelectorAll<HTMLButtonElement>('.chip')) {
    c.addEventListener('click', () => {
      goal.value = c.dataset.goal!
      ask(goal.value)
    }, { signal })
  }
  ask(goal.value)

  // ---- Work: sessions start as the cards land; click one to read its chat. ----
  const sessionsEl = $('sessions')
  const logEl = $('log')
  const runningCount = $('running-count')
  let tasks: Task[] = PLANS.github
  /** What the reader decided in Review, per task: accepted (done) or sent back (running again). */
  let decided: ('accepted' | 'sent' | undefined)[] = []
  const agentId = (t: Task) => CREW.find((m) => m.name === t.agent)?.id ?? 'ada'
  const branchOf = (i: number) => `scraptron/${agentId(tasks[i]!)}/${12 + i}`
  function setTasks(list: Task[]) {
    tasks = list
    decided = []
    sessionsEl.innerHTML = list.map((t, i) => `<li><button type="button" data-i="${i}" style="--c:${byId.get(agentId(t))?.color ?? '#5ce7c0'}"><span class="who">${esc(t.agent)}</span><span class="what">${esc(t.title)}</span><code>${branchOf(i)}</code><span class="pill" data-state="queued">Queued</span></button></li>`).join('')
    for (const b of sessionsEl.querySelectorAll<HTMLButtonElement>('button')) b.addEventListener('click', () => showLog(Number(b.dataset.i)), { signal })
    showLog(0)
    lastStates = ''
    current = 0
    showDiff()
    onScroll()
  }
  function showLog(i: number) {
    sessionsEl.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)))
    const t = tasks[i]
    if (!t) return void (logEl.textContent = '')
    logEl.innerHTML = workFor(t).log.map((l) => `<span>${esc(t.agent.toLowerCase())} ›</span> ${esc(l)}`).join('\n')
  }
  let lastStates = ''
  const WORDS = { queued: 'Queued', running: 'Running', review: 'In review', done: 'Done' } as const
  function updateSessions(p: number) {
    const s = storyAt(p)
    const states = tasks.map((_, i): keyof typeof WORDS => {
      const at = s.branches > 0.2 + i * 0.12 ? 'review' : s.work > i * 0.09 + 0.45 ? 'running' : 'queued'
      if (at !== 'review') return at
      return decided[i] === 'accepted' ? 'done' : decided[i] === 'sent' ? 'running' : 'review'
    })
    const key = states.join()
    if (key === lastStates) return
    lastStates = key
    sessionsEl.querySelectorAll<HTMLElement>('.pill').forEach((el, i) => {
      el.dataset.state = states[i]!
      el.textContent = WORDS[states[i]!]
    })
    const count = (x: string) => states.filter((y) => y === x).length
    runningCount.textContent = `${count('running')} running · ${count('queued')} queued`
  }

  // ---- Review: the approved tasks one by one; accept and merge, or send back with a note. ----
  let current = 0
  const diff = $('diff'), outcome = $('outcome'), note = $<HTMLFormElement>('note'), actions = $('review-actions')
  const noteText = $<HTMLTextAreaElement>('note-text')
  function showDiff() {
    const t = tasks[current]!, w = workFor(t)
    $('review-title').textContent = t.title
    $('review-branch').textContent = branchOf(current)
    diff.innerHTML = `<div class="file">${esc(w.file)}</div>` + w.lines.map(([k, l]) => `<div class="ln ${k === '+' ? 'add' : k === '-' ? 'del' : ''}"><span>${k === ' ' ? '' : k}</span>${esc(l) || '&nbsp;'}</div>`).join('')
    noteText.value = w.note
    outcome.hidden = true
    note.hidden = true
    actions.hidden = false
  }
  function done(text: string) {
    actions.hidden = true
    note.hidden = true
    outcome.hidden = false
    lastStates = ''
    onScroll()
    const left = tasks.findIndex((_, i) => !decided[i])
    outcome.innerHTML = `${esc(text)} ` + (left < 0
      ? `All ${tasks.length} reviewed. <a class="link" href="#manager">Give the manager the next goal</a>`
      : '<button type="button" class="link" id="next-review">Review the next one</button>')
    document.getElementById('next-review')?.addEventListener('click', () => {
      current = tasks.findIndex((_, i) => i > current && !decided[i])
      if (current < 0) current = left
      showDiff()
    }, { signal })
  }
  $('accept').addEventListener('click', () => {
    const merge = $<HTMLInputElement>('also-merge').checked
    if (merge) scene?.merge()
    decided[current] = 'accepted'
    done(merge ? 'Accepted. Merged into main.' : 'Accepted. The branch stays as it is.')
  }, { signal })
  $('send-back').addEventListener('click', () => {
    actions.hidden = true
    note.hidden = false
    noteText.focus()
  }, { signal })
  $('note-cancel').addEventListener('click', showDiff, { signal })
  note.addEventListener('submit', (e) => {
    e.preventDefault()
    decided[current] = 'sent'
    done(`Sent back to ${tasks[current]!.agent}. The task is running again in the same chat.`)
  }, { signal })
  setTasks(tasks)

  // ---- Board: drag cards (mouse or finger), or pick one and press a column's name (keyboard). ----
  const kanban = $('kanban')
  const boardNote = $('board-note')
  const boardCount = $('board-count')
  const makeStories = $<HTMLButtonElement>('make-stories')
  let cards: Card[] = [...START]
  let picked: string | null = null
  function drawBoard() {
    kanban.innerHTML = COLUMNS.map((c) => {
      const here = cards.filter((x) => x.col === c.id)
      const full = c.limit !== undefined && here.length >= c.limit
      const count = c.limit !== undefined ? `${here.length}/${c.limit}` : `${here.length}`
      return `<section class="col" data-col="${c.id}" aria-label="${c.name}">
        <button type="button" class="col-head" data-to="${c.id}">${c.name}<em class="${full ? 'full' : ''}">${count}</em></button>
        ${here.map((x) => `<button type="button" class="card" data-id="${x.id}" aria-pressed="${picked === x.id}">
          ${x.kind !== 'task' ? `<span class="tag" data-kind="${x.kind}">${x.kind === 'issue' ? `issue ${esc(x.ref ?? '')}` : `story ${esc(x.ref ?? '')}`}</span>` : ''}
          <span>${esc(x.title)}</span>
          ${x.agent ? `<small>${esc(x.agent)}</small>` : ''}
          ${x.acceptance ? `<ul>${x.acceptance.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
        </button>`).join('')}
      </section>`
    }).join('')
    const open = cards.filter((x) => x.col !== 'done').length
    boardCount.textContent = `${open} open · ${cards.length - open} done`
    makeStories.disabled = !cards.some((x) => x.kind === 'issue')
  }
  function tryMove(id: string, to: Col) {
    const r = move(cards, id, to)
    if (r.note) boardNote.textContent = r.note
    if (r.ok) {
      cards = r.cards
      if (to === 'running') scene?.wave(CREW.find((m) => m.name === cards.find((x) => x.id === id)?.agent)?.id ?? MANAGER_ID)
    }
    picked = null
    drawBoard()
  }
  kanban.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    const to = el.closest<HTMLElement>('[data-to]')?.dataset.to as Col | undefined
    if (to && picked) return tryMove(picked, to)
    const id = el.closest<HTMLElement>('.card')?.dataset.id
    if (id && !dragged) {
      picked = picked === id ? null : id
      boardNote.textContent = picked ? 'Now press the name of the column it goes to.' : 'Drag a card, or pick it and press a column\'s name.'
      drawBoard()
      if (picked) kanban.querySelector<HTMLElement>(`[data-to]`)?.focus()
    }
  }, { signal })
  // Pointer drag: a copy of the card follows the pointer; the column under it lights up.
  let drag: { id: string; ghost: HTMLElement; x: number; y: number } | null = null
  let dragged = false
  kanban.addEventListener('pointerdown', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.card')
    if (!card || e.button !== 0) return
    dragged = false
    drag = { id: card.dataset.id!, ghost: card, x: e.clientX, y: e.clientY }
  }, { signal })
  addEventListener('pointermove', (e) => {
    if (!drag) return
    if (!dragged && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return
    if (!dragged) {
      dragged = true
      const src = drag.ghost
      const ghost = src.cloneNode(true) as HTMLElement
      ghost.classList.add('ghost')
      document.body.append(ghost)
      src.classList.add('dragging')
      drag.ghost = ghost
    }
    drag.ghost.style.left = `${e.clientX - 60}px`
    drag.ghost.style.top = `${e.clientY - 20}px`
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.col')
    for (const c of kanban.querySelectorAll('.col')) c.classList.toggle('over', c === over)
  }, { signal })
  addEventListener('pointerup', (e) => {
    if (!drag) return
    const d = drag
    drag = null
    if (!dragged) return
    d.ghost.remove()
    const to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.col')?.dataset.col as Col | undefined
    if (to) tryMove(d.id, to)
    else drawBoard()
    later(() => (dragged = false), 0)
  }, { signal })
  $('import-issues').addEventListener('click', () => {
    const r = importIssues(cards)
    cards = r.cards
    boardNote.textContent = r.added ? `Imported ${r.added} open issues into the Backlog, each once.` : 'Nothing new: every open issue is already on the board.'
    drawBoard()
  }, { signal })
  makeStories.addEventListener('click', () => {
    const r = storiesFromIssues(cards)
    cards = r.cards
    boardNote.textContent = `The Product Owner wrote ${r.made} user ${r.made === 1 ? 'story' : 'stories'}, each with what "done" means. Approve them and drag one to To do.`
    drawBoard()
  }, { signal })
  drawBoard()

  // ---- Local-first: where the model runs, what a project holds, a notification. ----
  const MODEL_OUT: Record<string, string> = {
    claude: 'Your own Claude Code login on the worker. Prompts go to Anthropic; files stay on the machine.',
    codex: 'Your own Codex login on the worker. Prompts go to OpenAI; files stay on the machine.',
    gemini: 'Your own Gemini CLI sign-in on the worker. Prompts go to Google; files stay on the machine.',
    ollama: 'A model on the worker itself, in Ollama or LM Studio (qwen3:8b, gpt-oss). Nothing leaves the machine; no API bill.',
  }
  const KIND_OUT: Record<string, string> = {
    git: 'Each task gets its own branch and worktree; you review the diff and merge.',
    folder: 'Agents work in your folder, one turn at a time. Every turn is snapshotted, so you can see and undo it.',
    scratch: 'A place to think: research, plans and documents, with nothing on disk.',
  }
  const pickOut = (name: string, out: string, texts: Record<string, string>) => {
    const show = () => ($(out).textContent = texts[document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)!.value]!)
    for (const r of document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) r.addEventListener('change', show, { signal })
    show()
  }
  pickOut('model', 'model-out', MODEL_OUT)
  pickOut('kind', 'kind-out', KIND_OUT)
  const toast = $('toast')
  let toastTimer = 0
  $('notify-try').addEventListener('click', () => {
    toast.hidden = false
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => (toast.hidden = true), 5000)
  }, { signal })

  // ---- Your tools: pick an app to see what `scraptron connect` does to it. ----
  const appChips = [...document.querySelectorAll<HTMLButtonElement>('.connect-apps [data-app]')]
  for (const b of appChips) {
    b.addEventListener('click', () => {
      const a = connectApp(b.dataset.app!)
      for (const c of appChips) c.setAttribute('aria-pressed', String(c === b))
      $('connect-cmd').innerHTML = `<span class="c">$</span> ${esc(connectCommand(a.id))}`
      $('connect-out').textContent = a.how
    }, { signal })
  }

  // ---- Install: one tab per system. ----
  const osTabs = [...document.querySelectorAll<HTMLButtonElement>('.os-tabs [role=tab]')]
  const selectTab = (tab: HTMLButtonElement) => {
    for (const t of osTabs) {
      const on = t === tab
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      $(t.getAttribute('aria-controls')!).hidden = !on
    }
  }
  for (const t of osTabs) {
    t.addEventListener('click', () => selectTab(t), { signal })
    t.addEventListener('keydown', (e) => {
      const i = osTabs.indexOf(t)
      const j = e.key === 'ArrowRight' ? (i + 1) % osTabs.length : e.key === 'ArrowLeft' ? (i - 1 + osTabs.length) % osTabs.length : -1
      if (j >= 0) {
        selectTab(osTabs[j]!)
        osTabs[j]!.focus()
      }
    }, { signal })
  }
  if (/Win/.test(navigator.platform)) selectTab(osTabs[1]!)

  // ---- Copy buttons. ----
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    b.addEventListener('click', async () => {
      const text = $(b.dataset.copy!).innerText.replace(/^[$>] /gm, '')
      const was = b.textContent
      try {
        await navigator.clipboard.writeText(text)
        b.textContent = 'Copied'
      } catch {
        b.textContent = 'Select and copy'
      }
      later(() => (b.textContent = was), 1600)
    }, { signal })
  }

  measure()
  onScroll()

  return () => {
    ac.abort()
    ro.disconnect()
    for (const t of timers) clearTimeout(t)
    clearTimeout(toastTimer)
    scene?.dispose()
    document.documentElement.classList.remove('gl', 'no-gl')
  }
}
