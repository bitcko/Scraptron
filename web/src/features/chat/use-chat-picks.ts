import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useRepositories } from '@/composition/repositories'
import type { Agent, ChatOptions, ChatPicks } from '@/domain/models'
import { unwrap } from '@/domain/result'

type Option = ChatOptions['workers'][number]
const NO_MODELS: string[] = []
const union = (workers: readonly Option[]) => [...new Set(workers.flatMap((w) => w.models))]

/**
 * The machine and the model picked for a new chat, and what the server says can be picked. They belong to one
 * agent: another agent starts from "any worker" and its own model. `on: false`: this chat has no pickers.
 */
export function useChatPicks(agent: Agent | undefined, projectId: string | undefined, manager: boolean, on = true) {
  const { sessions } = useRepositories()
  const [picked, setPicked] = useState({ agent: agent?.id, worker: '', model: '' })
  if (picked.agent !== agent?.id) setPicked({ agent: agent?.id, worker: '', model: '' })
  const project = manager ? undefined : projectId
  const place = `${agent?.id}|${project ?? ''}`
  const q = useQuery({
    queryKey: ['chat-options', place, picked.model],
    queryFn: async () => unwrap(await sessions.options(agent!.id, project, picked.model || undefined)),
    enabled: on && !!agent && (manager || !!project),
    retry: false,
    // Another model: keep the lists while the server says who has it.
    placeholderData: (before, query) => (query?.queryKey[1] === place ? before : undefined),
  })
  const o = q.data
  const fixed = o?.fixed ?? null
  // A machine this project can't use at all is no choice any more; one that can't run now stays, with its reason.
  const worker = fixed || (o && !o.workers.some((w) => w.id === picked.worker)) ? '' : picked.worker
  const at = o?.workers.find((w) => w.id === (fixed?.worker_id ?? worker))
  const models = !o ? NO_MODELS : at ? at.models : union(o.workers.filter((w) => w.ok))
  const can = !o ? null : (at ?? o.any)
  const picks: ChatPicks = { ...(worker ? { worker_id: worker } : {}), ...(picked.model ? { model: picked.model } : {}) }
  return {
    on,
    options: o,
    fixed,
    worker,
    setWorker: (id: string) => setPicked({ ...picked, worker: id }),
    model: picked.model,
    setModel: (m: string) => setPicked({ ...picked, model: m }),
    models,
    /** Why a chat can't start like this; empty when it can (or isn't known yet). */
    why: on && can && !can.ok ? can.why : '',
    /** No machine of yours is on: the way out is the Workers page. */
    offline: on && !!o && !o.workers.some((w) => w.online),
    picks,
    clear: () => setPicked({ agent: agent?.id, worker: '', model: '' }),
  } as const
}
export type ChatPicksState = ReturnType<typeof useChatPicks>
