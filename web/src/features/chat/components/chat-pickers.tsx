import { useQuery } from '@tanstack/react-query'
import { Lock, Server } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import { TOOL_INFO, type Agent, type SessionDetail } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { routes } from '@/lib/routes'
import { Combobox } from '@/ui/molecules'
import type { ChatViewModel } from '../use-chat-panel'
import type { ChatPicksState } from '../use-chat-picks'
import { ModelPicker } from './model-picker'

/** Two in a row on a phone. */
const PICK = 'w-44 max-w-full max-sm:w-[calc(50%-0.25rem)]'

/** Under the message box: where the chat runs and on which model. A new chat picks both; later only the model changes. */
export function ChatPickers({ agent, vm }: { agent: Agent; vm: ChatViewModel }) {
  if (vm.session) return vm.readOnly ? null : <OpenChatPickers agent={agent} session={vm.session} working={vm.working} setModel={vm.setModel.execute} busy={vm.setModel.isRunning} />
  return vm.picks?.on && !vm.sessionId ? <NewChatPickers picks={vm.picks} /> : null
}

/** A machine that isn't yours to change here, with a lock. */
function Machine({ name, title }: { name: string; title: string }) {
  return (
    <span title={title} className="flex h-8 min-w-0 max-w-52 max-sm:h-11 max-sm:max-w-[calc(50%-0.25rem)] items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 text-[12.5px] text-muted">
      <Server size={13} aria-hidden className="shrink-0" />
      <span className="truncate">{name}</span>
      <Lock size={11} aria-hidden className="shrink-0" />
      <span className="sr-only">{title}</span>
    </span>
  )
}

/** The machine and model of a chat about to start; `before`: more pickers in the same row (who, which project). */
export function NewChatPickers({ picks, before }: { picks: ChatPicksState; before?: ReactNode }) {
  const t = useTranslations('Chat')
  const o = picks.options
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('pickers')}>
        {before}
        {picks.fixed ? (
          <Machine name={picks.fixed.worker_name} title={picks.fixed.why} />
        ) : (
          <Combobox
            sheet
            aria-label={t('workerPick')}
            size="sm"
            className={PICK}
            value={picks.worker}
            onChange={picks.setWorker}
            options={[{ value: '', label: t('anyWorker'), detail: t('anyWorkerHint') }, ...(o?.workers ?? []).map((w) => ({ value: w.id, label: w.name, detail: w.why || undefined, disabled: !w.ok }))]}
          />
        )}
        <ModelPicker className={PICK} value={picks.model} onChange={picks.setModel} models={picks.models} own={o?.default_model ?? ''} />
      </div>
      {picks.fixed?.why && <p className="px-1 text-[12px] text-muted">{picks.fixed.why}</p>}
      {picks.why && (
        <p role="status" className="px-1 text-[12.5px] text-warn">
          {picks.why} {picks.offline && <Link to={routes.workers} className="font-medium text-accent hover:underline">{t('openWorkers')}</Link>}
        </p>
      )}
    </div>
  )
}

/** The machine an open chat stays on, and the model it goes on with. */
function OpenChatPickers({ agent, session: s, working, setModel, busy }: { agent: Agent; session: SessionDetail; working: boolean; setModel: (m: string | null) => Promise<unknown>; busy: boolean }) {
  const t = useTranslations('Chat')
  const { workers } = useRepositories()
  const list = useQuery({ queryKey: ['workers'], queryFn: async () => unwrap(await workers.list()) })
  const tools = list.data?.find((w) => w.id === s.worker_id)?.tools
  const tool = s.provider in TOOL_INFO ? (s.provider as keyof typeof TOOL_INFO) : null
  const server = s.local_server ?? (agent.provider === s.provider ? agent.local : '')
  const models = server ? (tools?.local ?? []).filter((m) => m.provider === server).map((m) => m.name) : tool ? (tools?.models?.[tool]?.length ? tools.models[tool] : TOOL_INFO[tool].models) : []
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={t('pickers')}>
      {s.worker_name && <Machine name={s.worker_name} title={t('workerFixed', { name: s.worker_name })} />}
      {s.model_lock ? (
        <p className="text-[12px] text-muted">{s.model_lock}</p>
      ) : (
        <>
          <ModelPicker className={PICK} disabled={busy} value={s.model ?? ''} onChange={(m) => void setModel(m || null)} models={models} own={agent.provider === s.provider ? agent.model || agent.default_model : ''} />
          {working && <p className="text-[12px] text-muted">{t('modelNext')}</p>}
        </>
      )}
    </div>
  )
}
