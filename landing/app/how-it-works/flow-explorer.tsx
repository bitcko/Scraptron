'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ACTOR_LABEL, FLOWS, VIEW, edgePath, flowById, nextStep, prevStep, type Actor, type Flow } from '@/lib/flows'

/** How long each step shows while the flow plays. */
const STEP_MS = 2600

/** Who is in the loop, in three groups the diagram colours: you, the agents, and the machinery. */
const GROUP: Record<Actor, 'you' | 'agents' | 'machinery'> = {
  you: 'you',
  assistant: 'agents',
  agent: 'agents',
  scraptron: 'machinery',
  machine: 'machinery',
}
const GROUPS = [
  { id: 'you', label: 'You decide' },
  { id: 'agents', label: 'Agents work' },
  { id: 'machinery', label: 'Scraptron and your machines' },
] as const

const useReducedMotion = () => {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduce(q.matches)
    on()
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])
  return reduce
}

/**
 * The main flows as diagrams: pick a flow, click (or focus) a step to read what happens there, or play it
 * step by step while a token travels along the arrows.
 */
export function FlowExplorer() {
  const [flowId, setFlowId] = useState(FLOWS[0]!.id)
  const [step, setStep] = useState(0)
  const [playing, setPlaying] = useState(false)
  const reduce = useReducedMotion()
  const flow = flowById(flowId)
  const node = flow.nodes[step]!
  const last = flow.nodes.length - 1
  const ids = useId()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (!playing) return
    const t = window.setTimeout(() => (step >= last ? setPlaying(false) : setStep((s) => nextStep(s, flow.nodes.length))), STEP_MS)
    return () => clearTimeout(t)
  }, [playing, step, last, flow.nodes.length])

  const pickFlow = (f: Flow) => {
    setFlowId(f.id)
    setStep(0)
    setPlaying(false)
  }
  const go = (i: number) => {
    setStep(Math.min(last, Math.max(0, i)))
    setPlaying(false)
  }
  const onTabKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    const j = (i + d + FLOWS.length) % FLOWS.length
    pickFlow(FLOWS[j]!)
    tabs.current[j]?.focus()
  }
  const play = () => {
    if (playing) return setPlaying(false)
    if (step >= last) setStep(0)
    setPlaying(true)
  }

  const byId = new Map(flow.nodes.map((n) => [n.id, n]))
  const hw = VIEW.nodeWidth / 2
  const hh = VIEW.nodeHeight / 2

  return (
    <div className="flow">
      <div className="flow-head">
        <div className="segmented" role="tablist" aria-label="Flow">
          {FLOWS.map((f, i) => (
            <button
              key={f.id}
              ref={(el) => { tabs.current[i] = el }}
              type="button"
              role="tab"
              id={`${ids}-tab-${f.id}`}
              aria-selected={f.id === flowId}
              aria-controls={`${ids}-panel`}
              tabIndex={f.id === flowId ? 0 : -1}
              onClick={() => pickFlow(f)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              {f.title}
            </button>
          ))}
        </div>
        <ul className="flow-key" aria-label="Who does each step">
          {GROUPS.map((g) => <li key={g.id} data-group={g.id}>{g.label}</li>)}
        </ul>
      </div>

      <div className="flow-body" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${flowId}`}>
        <div className="flow-canvas">
          <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} role="group" aria-label={`${flow.title}: ${flow.nodes.length} steps`}>
            <defs>
              <marker id={`${ids}-arrow`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 10 5 0 10Z" className="flow-arrowhead" />
              </marker>
              <marker id={`${ids}-arrow-on`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 10 5 0 10Z" className="flow-arrowhead on" />
              </marker>
            </defs>

            {flow.edges.map((e) => {
              const a = byId.get(e.from)!
              const b = byId.get(e.to)!
              const on = !e.back && flow.nodes.indexOf(b) <= step
              return (
                <g key={`${e.from}-${e.to}`} className={`flow-edge${on ? ' on' : ''}${e.back ? ' back' : ''}`}>
                  <path d={edgePath(a, b, e.back)} markerEnd={`url(#${ids}-arrow${on ? '-on' : ''})`} />
                  {e.label && <text x={(a.x + b.x) / 2} y={Math.max(a.y, b.y) + hh + 52} textAnchor="middle">{e.label}</text>}
                </g>
              )
            })}

            {flow.nodes.map((n, i) => (
              <g
                key={n.id}
                className={`flow-node ${i === step ? 'active' : i < step ? 'done' : 'todo'}`}
                data-group={GROUP[n.actor]}
                transform={`translate(${n.x - hw} ${n.y - hh})`}
                role="button"
                tabIndex={0}
                aria-pressed={i === step}
                aria-label={`Step ${i + 1}: ${n.label}, ${ACTOR_LABEL[n.actor]}`}
                onClick={() => go(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    go(i)
                  }
                }}
              >
                <rect width={VIEW.nodeWidth} height={VIEW.nodeHeight} rx="10" />
                <rect className="flow-band" width="5" height={VIEW.nodeHeight - 20} x="12" y="10" rx="2.5" />
                <text className="flow-label" x="30" y="29">{n.label}</text>
                <text className="flow-actor" x="30" y="48">{ACTOR_LABEL[n.actor]}</text>
              </g>
            ))}

            <circle
              className="flow-token"
              r="6"
              style={{
                transform: `translate(${node.x + hw - 16}px, ${node.y - hh + 16}px)`,
                transition: reduce ? 'none' : undefined,
              }}
            />
          </svg>
        </div>

        {/* On a phone the diagram is too wide: the same steps as a list, read top to bottom. */}
        <ol className="flow-list">
          {flow.nodes.map((n, i) => (
            <li key={n.id}>
              <button type="button" aria-pressed={i === step} data-state={i === step ? 'active' : i < step ? 'done' : 'todo'} data-group={GROUP[n.actor]} onClick={() => go(i)}>
                <b>{n.label}</b>
                <small>{ACTOR_LABEL[n.actor]}</small>
              </button>
            </li>
          ))}
        </ol>

        <div className="flow-foot">
          <div className="flow-detail" aria-live="polite">
            <h3>{node.label}</h3>
            <p>{node.detail}</p>
            <ul className="plain-list">
              {node.facts.map((f) => <li key={f}>{f}</li>)}
            </ul>
          </div>
          <div className="flow-controls">
            <p className="flow-count">Step {step + 1} of {flow.nodes.length}</p>
            <div className="flow-buttons">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => go(prevStep(step))} disabled={step === 0}>Back</button>
              <button type="button" className="btn btn-primary btn-small" onClick={play} aria-pressed={playing}>
                {playing ? 'Pause' : step >= last ? 'Play again' : 'Play'}
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => go(step + 1)} disabled={step >= last}>Next</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
