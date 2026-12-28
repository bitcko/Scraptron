import type { Agent, ManagerChange, Plan } from '@/domain/models'
import { useDecisions } from '../use-plans'
import { ChangeSummary, PendingChange, PendingPlan, PlanSummary } from './plan-cards'

/** A plan inside its chat: to decide while it waits, then folded to how it went. */
export function PlanInChat({ plan, agents }: { plan: Plan; agents: readonly Agent[] }) {
  const { decide } = useDecisions()
  return plan.status === 'pending' ? <PendingPlan plan={plan} agents={agents} busy={decide.isRunning} defaultOpen searching={false} onDecide={(d) => decide.execute(plan.id, d)} /> : <PlanSummary plan={plan} searching={false} />
}

/** A change to the company inside the chat it was asked in. */
export function ChangeInChat({ change }: { change: ManagerChange }) {
  const { decideChange } = useDecisions()
  return change.status === 'pending' ? <PendingChange change={change} busy={decideChange.isRunning} onDecide={(yes) => decideChange.execute(change.id, yes)} /> : <ChangeSummary change={change} />
}
