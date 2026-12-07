/**
 * A small model of how Scraptron's queue drains, for the chart on the "How it works" page: approved tasks
 * start while machines have room, the rest wait; a finished task spends a step in review, then it is done.
 * It is a picture of the rules, not a measurement: every task's length comes from a fixed list.
 */

export interface QueueInput {
  /** Machines connected. */
  machines: number
  /** Sessions at once on each machine. */
  perMachine: number
  /** Tasks approved at the start. */
  tasks: number
}

/** How many tasks are in each state at one step. */
export interface QueueTick {
  step: number
  queued: number
  running: number
  review: number
  done: number
}

export const STATES = ['queued', 'running', 'review', 'done'] as const
export type QueueState = (typeof STATES)[number]

export const STATE_LABEL: Record<QueueState, string> = {
  queued: 'Queued',
  running: 'Running',
  review: 'In review',
  done: 'Done',
}

/** How long each task runs, in steps, in the order they were approved. */
const LENGTHS = [3, 2, 4, 3, 2, 5, 3, 2, 4, 3, 2, 3, 4, 2, 3, 5]
/** Steps a finished task waits in review before it is accepted. */
const REVIEW_STEPS = 1

export const LIMITS = { machines: [1, 4], perMachine: [1, 4], tasks: [1, 16] } as const

const clampInt = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : lo)))

/** Steps from the plan's approval until every task is done, one tick per step (step 0 is the start). */
export function simulateQueue(input: QueueInput): QueueTick[] {
  const machines = clampInt(input.machines, LIMITS.machines)
  const perMachine = clampInt(input.perMachine, LIMITS.perMachine)
  const total = clampInt(input.tasks, LIMITS.tasks)
  const room = machines * perMachine

  // Steps left for each task in its state; `left[i]` counts down while it runs, then while it is reviewed.
  const state: QueueState[] = Array.from({ length: total }, () => 'queued')
  const left = Array.from({ length: total }, (_, i) => LENGTHS[i % LENGTHS.length]!)

  const startQueued = () => {
    let running = state.filter((s) => s === 'running').length
    for (let i = 0; i < total && running < room; i++) {
      if (state[i] === 'queued') {
        state[i] = 'running'
        running++
      }
    }
  }
  const snapshot = (step: number): QueueTick => ({
    step,
    queued: state.filter((s) => s === 'queued').length,
    running: state.filter((s) => s === 'running').length,
    review: state.filter((s) => s === 'review').length,
    done: state.filter((s) => s === 'done').length,
  })

  startQueued()
  const ticks = [snapshot(0)]
  for (let step = 1; ticks[ticks.length - 1]!.done < total && step < 200; step++) {
    for (let i = 0; i < total; i++) {
      if (state[i] === 'running' && --left[i]! <= 0) {
        state[i] = 'review'
        left[i] = REVIEW_STEPS
      } else if (state[i] === 'review' && --left[i]! <= 0) {
        state[i] = 'done'
      }
    }
    startQueued()
    ticks.push(snapshot(step))
  }
  return ticks
}

/** Steps until every task is done. */
export const stepsToDone = (ticks: readonly QueueTick[]) => ticks[ticks.length - 1]?.step ?? 0
