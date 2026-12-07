'use client'

import { useRef, useState, type KeyboardEvent } from 'react'
import {
  SHOWCASE_CHAT,
  SHOWCASE_MACHINES,
  SHOWCASE_NAV,
  SHOWCASE_PLAN,
  SHOWCASE_REVIEW,
  SHOWCASE_TABS,
  SHOWCASE_TREE,
  type ShowcaseTab,
} from '@/lib/showcase'

/**
 * A still of the app in a window, with tabs for the four things people do in it. Built from markup rather
 * than screenshots so it stays sharp, follows the theme and never shows anyone's real data.
 */
export function AppFrame({ initial = 'run' }: { initial?: ShowcaseTab['id'] }) {
  const [tab, setTab] = useState<ShowcaseTab['id']>(initial)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const current = SHOWCASE_TABS.find((t) => t.id === tab) ?? SHOWCASE_TABS[0]!

  function onKey(e: KeyboardEvent, i: number) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (i + step + SHOWCASE_TABS.length) % SHOWCASE_TABS.length
    setTab(SHOWCASE_TABS[next]!.id)
    tabs.current[next]?.focus()
  }

  return (
    <div className="showcase">
      <div className="showcase-tabs" role="tablist" aria-label="What you do in Scraptron">
        {SHOWCASE_TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabs.current[i] = el }}
            type="button"
            role="tab"
            id={`show-tab-${t.id}`}
            aria-selected={t.id === tab}
            aria-controls="show-panel"
            tabIndex={t.id === tab ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <figure className="frame" id="show-panel" role="tabpanel" aria-labelledby={`show-tab-${tab}`}>
        <div className="frame-bar" aria-hidden="true">
          <span /><span /><span />
          <b>localhost:4780</b>
        </div>
        <div className="frame-body">
          <aside className="frame-side" aria-hidden="true">
            <p className="frame-brand">Scraptron</p>
            {SHOWCASE_NAV.map((n) => <p key={n} className={n === current.nav ? 'on' : undefined}>{n}</p>)}
            <p className="frame-label">Running now</p>
            {SHOWCASE_TREE.map((m) => (
              <div key={m.machine} className="frame-tree">
                <p className="frame-machine">{m.machine}</p>
                {m.projects.map((p) => (
                  <div key={p.name}>
                    <p className="frame-project">{p.name}</p>
                    {p.chats.map((c) => (
                      <p key={c.title} className="frame-chat"><i data-s={c.status} />{c.title}<small>{c.meta}</small></p>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </aside>
          <div className="frame-main">
            {tab === 'run' && <RunScreen />}
            {tab === 'plan' && <PlanScreen />}
            {tab === 'review' && <ReviewScreen />}
            {tab === 'machines' && <MachinesScreen />}
          </div>
        </div>
        <figcaption>{current.caption}</figcaption>
      </figure>
    </div>
  )
}

function Head({ title, meta, badge }: { title: string; meta: string; badge?: string }) {
  return (
    <div className="screen-head">
      <div><h3>{title}</h3><p>{meta}</p></div>
      {badge && <span className="screen-badge"><i />{badge}</span>}
    </div>
  )
}

function RunScreen() {
  return (
    <>
      <Head title="Ada · Sign in with GitHub" meta="Shop · scraptron/ada/3 · Claude Code" badge="Working" />
      <ol className="screen-chat">
        {SHOWCASE_CHAT.map((m, i) => <li key={i} data-who={m.who}>{m.text}</li>)}
      </ol>
      <div className="screen-input">Message Ada…</div>
    </>
  )
}

function PlanScreen() {
  return (
    <>
      <Head title="CEO Manager" meta="Plan for: Shop" badge="Waiting for you" />
      <div className="screen-card">
        <p className="screen-kicker">Goal</p>
        <p className="screen-goal">{SHOWCASE_PLAN.goal}</p>
        <ul className="screen-rows">
          {SHOWCASE_PLAN.tasks.map((t, i) => (
            <li key={t.title}><span className="n">{i + 1}</span>{t.title}<small>{t.agent} · {t.tool}</small></li>
          ))}
        </ul>
        <div className="screen-actions"><span className="b primary">Approve plan</span><span className="b">Send back</span></div>
      </div>
    </>
  )
}

function ReviewScreen() {
  const r = SHOWCASE_REVIEW
  return (
    <>
      <Head title={r.title} meta={`Shop · ${r.branch} · ready for review`} badge="In review" />
      <div className="screen-card">
        <ul className="screen-rows files">
          {r.files.map((f) => (
            <li key={f.path}><code>{f.path}</code><small><ins>+{f.add}</ins> <del>−{f.del}</del></small></li>
          ))}
        </ul>
        <ul className="screen-checks">{r.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        <div className="screen-actions"><span className="b primary">Merge</span><span className="b">Send back</span></div>
      </div>
    </>
  )
}

function MachinesScreen() {
  return (
    <>
      <Head title="Workers" meta="3 machines · all online" />
      <ul className="screen-machines">
        {SHOWCASE_MACHINES.map((m) => (
          <li key={m.name}>
            <div><b><i />{m.name}</b><small>{m.os} · {m.tools}</small></div>
            <div className="load"><span style={{ width: `${(m.busy / m.slots) * 100}%` }} /></div>
            <small className="count">{m.busy} of {m.slots}</small>
          </li>
        ))}
      </ul>
    </>
  )
}
