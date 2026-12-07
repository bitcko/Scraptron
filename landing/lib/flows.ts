/**
 * The main flows of Scraptron as data, for the "How it works" page: who does each step, what happens there,
 * and where it goes next. The page draws them as diagrams the reader can click through or play.
 */

/** Who acts at a step. */
export type Actor = 'you' | 'assistant' | 'scraptron' | 'machine' | 'agent'

export const ACTOR_LABEL: Record<Actor, string> = {
  you: 'You',
  assistant: 'Assistant agent',
  scraptron: 'Scraptron',
  machine: 'Your machines',
  agent: 'Agent',
}

export interface FlowNode {
  id: string
  label: string
  actor: Actor
  /** The node's middle in the diagram's coordinates. */
  x: number
  y: number
  /** What happens at this step, in one or two sentences. */
  detail: string
  /** Short facts shown under the detail. */
  facts: readonly string[]
}

export interface FlowEdge {
  from: string
  to: string
  /** A word on the arrow, for edges that aren't plain "then". */
  label?: string
  /** An edge that goes back to an earlier step, drawn as a curve under the row. */
  back?: boolean
}

export interface Flow {
  id: string
  title: string
  summary: string
  nodes: readonly FlowNode[]
  edges: readonly FlowEdge[]
}

/** The diagram's size; nodes sit on two rows, the second read right to left. */
export const VIEW = { width: 960, height: 380, nodeWidth: 196, nodeHeight: 64 } as const

const COLS = [110, 350, 590, 830] as const
const ROW1 = 92
const ROW2 = 262
/** Step `i` of eight on the snake: four along the top, then four back along the bottom. */
const at = (i: number) => (i < 4 ? { x: COLS[i]!, y: ROW1 } : { x: COLS[7 - i]!, y: ROW2 })

const chain = (ids: readonly string[]): FlowEdge[] => ids.slice(1).map((to, i) => ({ from: ids[i]!, to }))

const DELIVERY_NODES: FlowNode[] = [
  {
    id: 'goal', label: 'Your goal', actor: 'you', ...at(0),
    detail: 'You tell the CEO Manager what you want, in its chat: "Add sign in with GitHub to the shop."',
    facts: ['Type it or say it', 'Any project: code, a folder of designs or documents, or no files at all'],
  },
  {
    id: 'plan', label: 'Manager plans', actor: 'assistant', ...at(1),
    detail: 'The manager reads your projects, teams and backlog, and proposes a plan: tasks, each with an agent, and which task waits for which.',
    facts: ['Runs on the tool you pick: Claude Code, Codex or Gemini CLI', 'Scraptron tools only: no files, no shell', 'Keeps notes about your preferences'],
  },
  {
    id: 'approve', label: 'You approve', actor: 'you', ...at(2),
    detail: 'The plan waits for you. Untick tasks, change who does them, then approve and start, or reject the plan.',
    facts: ['Nothing starts before you approve', 'Approving needs the manager role on the project'],
  },
  {
    id: 'queue', label: 'Queue', actor: 'scraptron', ...at(3),
    detail: 'Approved tasks start at once when a machine has room. The rest wait as queued and start on their own as room frees up.',
    facts: ['The top card of a column starts next', 'A task that waits for others starts when they finish', 'Column limits keep Running small'],
  },
  {
    id: 'worker', label: 'A worker runs it', actor: 'machine', ...at(4),
    detail: 'Scraptron picks a machine that is online, has the agent’s tool and has room: the project’s preferred one first, then the least busy.',
    facts: ['Mac, Linux or Windows', 'Machines shared with you count, within the owner’s limits', 'Idle agents sleep and wake on the next message'],
  },
  {
    id: 'session', label: 'Agent works', actor: 'agent', ...at(5),
    detail: 'A real Claude Code, Codex or Gemini CLI session starts in its own git worktree, on a branch of its own. You can chat with it while it works.',
    facts: ['Branch scraptron/<agent>/<n>', 'Asks teammates for help, keeps notes', 'Your MCP servers and skills go with your chats'],
  },
  {
    id: 'review', label: 'Review', actor: 'you', ...at(6),
    detail: 'The finished task waits in Review with its diff. A reviewer agent can look first. Accept it, or write what should change and send it back to the same chat.',
    facts: ['The reviewer never reviews its own work', 'After three send-backs, it’s your call', 'Warns about changes that aren’t committed'],
  },
  {
    id: 'merge', label: 'Merge', actor: 'machine', ...at(7),
    detail: 'Accepting can merge the branch into main on the machine that did the work, or the agent opens a pull request. A task from a GitHub issue comments on it and closes it.',
    facts: ['A fast-forward when it can, else a merge commit', 'A conflict changes nothing and lists the files', 'Unused, merged worktrees are cleaned up'],
  },
]

const BACKLOG_NODES: FlowNode[] = [
  {
    id: 'input', label: 'Issues or an idea', actor: 'you', ...at(0),
    detail: 'Import GitHub issues (filtered by state, label, milestone or assignee), or describe a feature to the Product Owner.',
    facts: ['Issues are read with your own gh sign-in', 'Import them as they are, or have them refined'],
  },
  {
    id: 'po', label: 'Product Owner', actor: 'assistant', ...at(1),
    detail: 'The Product Owner reads the project, its agents and its backlog, asks up to three questions, and proposes user stories.',
    facts: ['Each story says what "done" means', 'Points, and subtasks with a suggested agent', 'Runs on the tool you pick'],
  },
  {
    id: 'stories', label: 'You pick stories', actor: 'you', ...at(2),
    detail: 'Untick the stories or steps you don’t want, then add the rest to the backlog. Nothing starts yet.',
    facts: ['A project manager’s call', 'Leaving out a story leaves out its steps'],
  },
  {
    id: 'backlog', label: 'Backlog', actor: 'scraptron', ...at(3),
    detail: 'Epics, stories, tasks and subtasks wait in the Backlog column, with points and "done when" criteria.',
    facts: ['A story is done once everything under it is', 'Filter, group in rows, or switch to a list'],
  },
  {
    id: 'sm', label: 'Scrum Master', actor: 'assistant', ...at(4),
    detail: 'The Scrum Master reads the board and how much room your machines have, and proposes a sprint: a name, a goal, its days and the items it takes.',
    facts: ['One sprint runs at a time', 'Can send you a daily stand-up summary'],
  },
  {
    id: 'sprint', label: 'Sprint starts', actor: 'you', ...at(5),
    detail: 'Start the sprint and its items move to To do. The board shows points done against the total.',
    facts: ['Show only what’s in the sprint, or what isn’t', 'Schedules can queue a task each day or week'],
  },
  {
    id: 'board', label: 'Agents work', actor: 'agent', ...at(6),
    detail: 'Drag a card onto Running to start it, or let the queue start it. Each task goes through the delivery flow: a worker, a branch, review and merge.',
    facts: ['Work-in-progress limits on Running and Review', 'Drag with a mouse, a finger or the keyboard'],
  },
  {
    id: 'retro', label: 'Retrospective', actor: 'assistant', ...at(7),
    detail: 'When the sprint closes, the Scrum Master asks each agent who worked on it what went well and what to change, and writes the report.',
    facts: ['New work comes back as stories to approve', 'It proposes the next sprint, with unfinished work carried over'],
  },
]

export const FLOWS: readonly Flow[] = [
  {
    id: 'delivery',
    title: 'From a goal to merged work',
    summary: 'You set the goal and approve the plan. Agents do the work on your machines, each on its own branch, and nothing lands until you accept it.',
    nodes: DELIVERY_NODES,
    edges: [...chain(DELIVERY_NODES.map((n) => n.id)), { from: 'review', to: 'session', label: 'Send back', back: true }],
  },
  {
    id: 'backlog',
    title: 'From a backlog to sprints',
    summary: 'The Product Owner turns issues and ideas into stories, the Scrum Master plans sprints from them, and every sprint ends with a retrospective.',
    nodes: BACKLOG_NODES,
    edges: [...chain(BACKLOG_NODES.map((n) => n.id)), { from: 'retro', to: 'sm', label: 'Next sprint', back: true }],
  },
]

/** A flow by its id; the first one when the id is unknown. */
export const flowById = (id: string): Flow => FLOWS.find((f) => f.id === id) ?? FLOWS[0]!

/** The step after `i` in a flow of `count` steps, back to the first after the last. */
export const nextStep = (i: number, count: number) => (count ? (i + 1) % count : 0)
/** The step before `i`, staying on the first. */
export const prevStep = (i: number) => Math.max(0, i - 1)

/**
 * The SVG path of an edge between two nodes. A forward edge on one row joins the nodes' sides; the turn
 * between rows goes straight down; an edge going back curves under the second row.
 */
export function edgePath(a: FlowNode, b: FlowNode, back = false): string {
  const hw = VIEW.nodeWidth / 2
  const hh = VIEW.nodeHeight / 2
  if (back) {
    const y = Math.max(a.y, b.y) + hh
    const dip = y + 46
    return `M ${a.x} ${y} C ${a.x} ${dip}, ${b.x} ${dip}, ${b.x} ${y + 6}`
  }
  if (a.y !== b.y) return `M ${a.x} ${a.y + hh} L ${b.x} ${b.y - hh - 6}`
  const dir = b.x > a.x ? 1 : -1
  return `M ${a.x + dir * hw} ${a.y} L ${b.x - dir * (hw + 6)} ${b.y}`
}
