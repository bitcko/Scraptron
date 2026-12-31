import { Cpu } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Agent } from '@/domain/models'
import { ownsAgent, toolModels } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { ModelPicker } from '@/features/chat/components/model-picker'
import { Badge } from '@/ui/atoms'
import { useAgentFormWorkers } from './use-agent-form'
import { useSetAgentModel } from '../use-agents-view-model'

/**
 * The model an agent works on, by name also when it is its tool's default. Its owner changes it right here; for
 * others, and for a model on the worker (chosen in Edit, with its model server), it only shows.
 */
export function AgentModel({ agent: a }: { agent: Agent }) {
  const t = useTranslations('Agents')
  const mine = ownsAgent(a, useMe()) && !a.local
  const workers = useAgentFormWorkers(mine)
  const set = useSetAgentModel()
  const usual = a.default_model ? t('defaultModelNamed', { model: a.default_model }) : t('defaultModel')
  if (!mine) return <span title={t('modelOf', { name: a.display_name || a.name })}><Badge><Cpu size={11} aria-hidden /> {a.model || usual}</Badge></span>
  return (
    <ModelPicker
      className="w-64 max-w-full"
      label={t('modelOf', { name: a.display_name || a.name })}
      value={a.model}
      onChange={(m) => { if (m !== a.model) void set.execute(a.id, m) }}
      models={toolModels(workers ?? [], a.provider)}
      own=""
      ownLabel={usual}
      disabled={set.isRunning}
    />
  )
}
