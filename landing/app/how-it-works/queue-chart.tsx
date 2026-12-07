'use client'

import { useId, useState } from 'react'
import { LIMITS, STATES, STATE_LABEL, simulateQueue, stepsToDone, type QueueState, type QueueTick } from '@/lib/queue'

/** One colour per state, checked for colour-blind separation and contrast on the chart's dark surface. */
const COLOR: Record<QueueState, string> = {
  queued: '#6f79c4',
  running: '#20ad86',
  review: '#c98a2e',
  done: '#9a86ff',
}
/** Bottom to top: finished work piles up from the floor, waiting work sits on top. */
const STACK: readonly QueueState[] = ['done', 'review', 'running', 'queued']

const W = 960
const H = 260
const PAD = { left: 30, right: 8, top: 10, bottom: 26 }

/**
 * How the queue drains: pick how many machines, how many sessions each runs at once and how many tasks were
 * approved, and see each step's tasks by state. Point at (or focus) a bar to read its numbers.
 */
export function QueueChart() {
  const [machines, setMachines] = useState(2)
  const [perMachine, setPerMachine] = useState(2)
  const [tasks, setTasks] = useState(8)
  const [focus, setFocus] = useState<number | null>(null)
  const ids = useId()

  const ticks = simulateQueue({ machines, perMachine, tasks })
  const steps = stepsToDone(ticks)
  const withMore = machines < LIMITS.machines[1] ? stepsToDone(simulateQueue({ machines: machines + 1, perMachine, tasks })) : null
  const peak = Math.max(...ticks.map((t) => t.running))

  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const slot = innerW / ticks.length
  const barW = Math.max(2, Math.min(40, slot - 4))
  const y = (v: number) => PAD.top + innerH - (v / tasks) * innerH
  const shown: QueueTick | undefined = focus === null ? undefined : ticks[focus]
  const gridValues = [0, Math.round(tasks / 2), tasks].filter((v, i, a) => a.indexOf(v) === i)
  const everyNth = Math.max(1, Math.ceil(ticks.length / 12))

  const slider = (label: string, value: number, set: (v: number) => void, [min, max]: readonly [number, number], unit: (v: number) => string) => (
    <label className="q-slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => { set(Number(e.target.value)); setFocus(null) }} />
      <output>{unit(value)}</output>
    </label>
  )

  return (
    <div className="q-chart">
      <div className="q-controls">
        {slider('Machines', machines, setMachines, LIMITS.machines, (v) => `${v}`)}
        {slider('Sessions at once on each', perMachine, setPerMachine, LIMITS.perMachine, (v) => `${v}`)}
        {slider('Approved tasks', tasks, setTasks, LIMITS.tasks, (v) => `${v}`)}
      </div>

      <p className="q-headline" aria-live="polite">
        <b>{steps} steps</b> until all {tasks} {tasks === 1 ? 'task is' : 'tasks are'} done, with at most {peak} running at once.
        {withMore !== null && withMore < steps && <> One more machine: <b>{withMore} steps</b>.</>}
        {withMore !== null && withMore >= steps && <> One more machine wouldn&apos;t make it faster: there&apos;s already room for every task.</>}
      </p>

      <ul className="q-legend" aria-label="Legend">
        {[...STACK].reverse().map((s) => (
          <li key={s}><i style={{ background: COLOR[s] }} aria-hidden="true"></i>{STATE_LABEL[s]}</li>
        ))}
      </ul>

      <div className="q-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${ids}-title`} onPointerLeave={() => setFocus(null)}>
          <title id={`${ids}-title`}>{`Tasks by state at each step, ${machines} machines with ${perMachine} sessions each, ${tasks} tasks. The table below has the numbers.`}</title>
          {gridValues.map((v) => (
            <g key={v} className="q-grid">
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} />
              <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {ticks.map((t, i) => {
            const x = PAD.left + i * slot + (slot - barW) / 2
            let base = 0
            return (
              <g key={t.step} className={`q-bar${focus === i ? ' on' : ''}`}>
                {STACK.map((s) => {
                  const v = t[s]
                  if (!v) return null
                  const top = y(base + v)
                  const h = y(base) - top
                  base += v
                  return <rect key={s} x={x} y={top + 1} width={barW} height={Math.max(0, h - 2)} rx="2" fill={COLOR[s]} />
                })}
                {i % everyNth === 0 && <text className="q-tick" x={x + barW / 2} y={H - 8} textAnchor="middle">{t.step}</text>}
                <rect
                  className="q-hit"
                  x={PAD.left + i * slot}
                  y={PAD.top}
                  width={slot}
                  height={innerH}
                  onPointerEnter={() => setFocus(i)}
                  onClick={() => setFocus(i)}
                />
              </g>
            )
          })}
        </svg>
        <p className="q-readout" role="status">
          {shown
            ? <>Step {shown.step}: {STATES.map((s) => `${shown[s]} ${STATE_LABEL[s].toLowerCase()}`).join(', ')}.</>
            : <>Point at a bar to read its step. Step 0 is the moment you approve the plan.</>}
        </p>
        <label className="q-step">
          <span className="sr">Read a step</span>
          <input
            type="range"
            min={0}
            max={ticks.length - 1}
            value={focus ?? 0}
            onChange={(e) => setFocus(Number(e.target.value))}
            aria-label="Read a step"
          />
        </label>
      </div>

      <details className="q-table">
        <summary>Show the numbers as a table</summary>
        <div className="q-table-wrap">
          <table>
            <thead>
              <tr><th scope="col">Step</th>{STATES.map((s) => <th key={s} scope="col">{STATE_LABEL[s]}</th>)}</tr>
            </thead>
            <tbody>
              {ticks.map((t) => (
                <tr key={t.step}><th scope="row">{t.step}</th>{STATES.map((s) => <td key={s}>{t[s]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
