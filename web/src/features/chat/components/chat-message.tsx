import type { Agent, SessionMessage } from '@/domain/models'
import { AgentAvatar } from '@/features/shared/status'
import { timeAgo } from '@/ui/format'
import { Markdown } from '@/ui/markdown'
import { AgentName } from '@/features/shared/agent-name'
import { attachmentsOf } from '../attachments-of'
import type { Side } from '../chat-panel-helpers'
import { AttachmentList } from './attachments'
import { AgentMessageCard, CopyButton, QuestionCard, TodosCard, ToolStep } from './rich-messages'

/** The name line over a run of messages from one side: the agent's on the left, yours on the right. */
export function MessageHeader({ side, at, agent, author }: { side: Side; at: string; agent: Agent; author: string }) {
  return side === 'agent' ? (
    <div className="mt-3 flex items-center gap-2 first:mt-0">
      <AgentAvatar agent={agent} size={24} />
      <AgentName agent={agent} className="text-[13px] font-semibold" />
      <time dateTime={at} title={new Date(at).toLocaleString()} className="meta">{timeAgo(at)}</time>
    </div>
  ) : side === 'me' ? (
    <div className="mt-3 flex items-center justify-end gap-2 first:mt-0">
      <time dateTime={at} title={new Date(at).toLocaleString()} className="meta">{timeAgo(at)}</time>
      <span className="text-[13px] font-semibold">{author}</span>
    </div>
  ) : null
}

/** One message, drawn by its kind: yours, the agent's reply, a tool step, a checklist, a question, an error or a note. */
export function MessageBody({ m, fileUrl, pictureUrl, lastId, lastTodos, lastUser, canAnswer, answer }: { m: SessionMessage; fileUrl: (id: string) => string; pictureUrl: (id: string) => string; lastId: number | undefined; lastTodos: number; lastUser: number; canAnswer: boolean; answer: (reply: string) => void }) {
  return m.role === 'user' ? (
    <>
      <div className="max-w-[85%] self-end rounded-2xl rounded-tr-md bg-accent px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap text-accent-fg shadow-sm">{m.text}</div>
      {attachmentsOf(m.data).length > 0 && <AttachmentList files={attachmentsOf(m.data)} url={fileUrl} />}
    </>
  ) : m.role === 'assistant' ? (
    <div className="group flex max-w-full flex-col items-start self-start">
      <div className="max-w-full rounded-2xl rounded-tl-md bg-surface-2 px-3.5 py-2.5 text-[14px] leading-relaxed"><Markdown text={m.text} onAnswer={m.id === lastId && canAnswer ? answer : undefined} /></div>
      {m.text.trim() && <CopyButton text={m.text} />}
    </div>
  ) : m.role === 'tool' ? (
    <ToolStep text={m.text} data={m.data} pictureUrl={pictureUrl} />
  ) : m.role === 'todos' ? (
    <TodosCard data={m.data} latest={m.id === lastTodos} />
  ) : m.role === 'agent' ? (
    <AgentMessageCard text={m.text} data={m.data} />
  ) : m.role === 'question' ? (
    <QuestionCard data={m.data} disabled={!canAnswer} onAnswer={answer} answered={m.id < lastUser} />
  ) : m.role === 'error' ? (
    <div role="alert" className="self-stretch rounded-lg border border-danger/40 bg-danger/8 px-3 py-2 text-[13px] text-danger">{m.text}</div>
  ) : (
    <div className="my-1 self-center rounded-full bg-surface-2 px-3 py-0.5 text-[12px] text-muted">{m.text}</div>
  )
}
