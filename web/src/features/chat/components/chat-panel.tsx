import { ArrowDown, ChevronDown, ChevronUp, Clock, ExternalLink, FileDiff, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, KeyRound, Maximize2, Mic, Minimize2, Paperclip, Plus, Send, Server, Square, Undo2, Volume2, VolumeX, X, ListChecks } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import type { Agent, Project, SessionMessage } from '@/domain/models'
import { displayName } from '@/domain/services'
import { AgentAvatar } from '@/features/shared/status'
import { useProjectOptions } from '@/features/shared/use-project-options'
import { cn } from '@/lib/utils'
import { Button } from '@/ui/atoms'
import { timeAgo } from '@/ui/format'
import { Markdown } from '@/ui/markdown'
import { Combobox, LoadingSkeleton } from '@/ui/molecules'
import { Dialog, DialogFooter } from '@/ui/organisms'
import { useConfirm } from '@/ui/organisms/confirm'
import { errorMessage } from '@/ui/error-message'
import { useChatViewModel } from '../use-chat-view-model'
import { useMe } from '@/features/auth/use-auth'
import { AgentMessageCard, CopyButton, QuestionCard, TodosCard, ToolStep } from './rich-messages'
import { useReadAloud } from '../voice/use-read-aloud'
import { useAttachments } from '../use-attachments'
import { AttachmentList, PendingFiles } from './attachments'
import { attachmentsOf } from '../attachments-of'
import { useVoice } from '../voice/use-voice'

/** Who a message belongs to, so a run of messages from one side gets one name line. */
type Side = 'me' | 'agent' | 'other'
const sideOf = (m: SessionMessage): Side => (m.role === 'user' ? 'me' : m.role === 'agent' || m.role === 'meta' ? 'other' : 'agent')

/** How big the chat window is: as its page lays it out, folded down to its top bar, or over the whole screen. */
type ChatSize = 'normal' | 'min' | 'max'

const STATUS_DOT: Record<string, string> = { starting: 'bg-warn', running: 'bg-ok scraptron-live', idle: 'bg-ok', stopped: 'bg-muted', failed: 'bg-danger' }

/** Chat with one agent: messages stream in live; each new chat is a Claude Code session in its own worktree. */
export function ChatPanel({ agent, projects, fixedProjectId, className, manager = false, open }: { agent: Agent; projects: readonly Project[]; fixedProjectId?: string; className?: string; manager?: boolean; open?: { projectId?: string; sessionId?: string } }) {
  const projectOptions = useProjectOptions()
  const t = useTranslations()
  const vm = useChatViewModel(agent, projects, fixedProjectId, manager, open)
  const [text, setText] = useState('')
  const [diffOpen, setDiffOpen] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const [size, setSize] = useState<ChatSize>('normal')
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const s = vm.session
  const me = useMe()
  // People's messages in a chat are its person's: "You" for your own, their name in someone else's.
  const author = s?.user_id && me && s.user_id !== me.id ? (s.user_name || t('Chat.someone')) : t('Chat.you')
  const name = displayName(agent)
  const confirm = useConfirm()
  // Voice: what you say lands in the box (to edit, then send); replies can be read aloud.
  const voice = useVoice(vm.sessionId ?? undefined, (said) => {
    setText((now) => (now.trim() ? `${now.trimEnd()} ${said}` : said))
    requestAnimationFrame(() => box.current?.focus())
  })
  const aloud = useReadAloud(s?.id, s?.messages)
  // Files for the next message. Agents read them in their folder; the CEO Manager, the Product Owner and the
  // Scrum Master read their text through Scraptron (read_attachment) to plan from them.
  const files = useAttachments(vm.sessionId ?? undefined)
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  // Merging and pull requests: a project chat between turns, for those who may change the project.
  const project = s?.project_id ? projects.find((p) => p.id === s.project_id) : undefined
  const base = project?.default_branch || 'main'
  const git = (project?.workspace_kind ?? 'git') === 'git'
  const mayChange = !!s && !manager && !vm.working && (project?.my_role ?? 'manager') !== 'viewer'
  const mayBringHome = mayChange && git && !!s?.branch
  // A project without git: the folder can go back to how it was before the last turn.
  const mayUndo = mayChange && !git && !!s?.base_commit
  const undo = async () => {
    const yes = await confirm({ title: t('Chat.undoTitle'), body: t('Chat.undoBody'), confirm: t('Chat.undo'), cancel: t('Common.cancel'), danger: true })
    if (yes && (await vm.undo.execute()) !== undefined) setDiffOpen(false)
  }
  const merge = async () => {
    const yes = await confirm({ title: t('Chat.mergeTitle', { branch: s!.branch, base }), body: t('Chat.mergeBody', { base }), confirm: t('Chat.merge', { base }), cancel: t('Common.cancel') })
    if (yes && (await vm.merge.execute()) !== undefined) setDiffOpen(false)
  }

  // After choosing a chat (or a new one), you type next: put the cursor in the box. The dropdown
  // gives focus back to itself when it closes, so this waits a frame.
  const focusBox = () => requestAnimationFrame(() => box.current?.focus())
  const toBottom = (smooth = false) => scroller.current?.scrollTo?.({ top: scroller.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  // Follow new messages while you are at the bottom; leave you alone while you read further up.
  useEffect(() => {
    if (atBottom) toBottom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.messages.length, s?.live, vm.working])
  // Full screen: the page behind it doesn't scroll.
  useEffect(() => {
    if (size !== 'max') return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = before }
  }, [size])
  // Folding the chat away or making it bigger keeps you at the newest message.
  const resize = (next: ChatSize) => {
    setSize(next)
    if (next !== 'min') requestAnimationFrame(() => { setAtBottom(true); toBottom(); focusBox() })
  }
  // The message box grows with what you type, up to a limit.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  // Answers from question cards and checklists go back as your next message.
  const canAnswer = !!s && !vm.working
  const answer = (reply: string) => {
    if (canAnswer) void vm.send.execute(reply)
  }
  const lastTodos = s?.messages.reduce((id, m) => (m.role === 'todos' ? m.id : id), -1) ?? -1
  const lastId = s?.messages[s.messages.length - 1]?.id
  // A question card before your latest message has been answered.
  const lastUser = s?.messages.reduce((id, m) => (m.role === 'user' ? m.id : id), -1) ?? -1

  const submit = async () => {
    const prompt = text.trim()
    if ((!prompt && !files.ids.length) || vm.send.isRunning) return
    if (files.uploading) {
      toast.message(t('Attach.waitUpload'))
      return
    }
    const kept = files.items
    const ids = files.ids
    setText('')
    files.clear()
    setAtBottom(true)
    box.current?.focus() // a clicked Send turns disabled; keep typing in the box
    if ((await vm.send.execute(prompt, ids)) === undefined) {
      setText(prompt)
      files.restore(kept)
    }
    requestAnimationFrame(() => toBottom())
  }

  if (!manager && !vm.projects.length) return <p className={cn('p-4 text-[13px] text-muted', className)}>{t('Chat.noRepoProjects')}</p>

  const header = (side: Side, at: string): ReactNode =>
    side === 'agent' ? (
      <div className="mt-3 flex items-center gap-2 first:mt-0">
        <AgentAvatar agent={agent} size={24} />
        <span className="text-[13px] font-semibold">{name}</span>
        <time dateTime={at} title={new Date(at).toLocaleString()} className="meta">{timeAgo(at)}</time>
      </div>
    ) : side === 'me' ? (
      <div className="mt-3 flex items-center justify-end gap-2 first:mt-0">
        <time dateTime={at} title={new Date(at).toLocaleString()} className="meta">{timeAgo(at)}</time>
        <span className="text-[13px] font-semibold">{author}</span>
      </div>
    ) : null

  const body = (m: SessionMessage): ReactNode =>
    m.role === 'user' ? (
      <>
        <div className="max-w-[85%] self-end rounded-2xl rounded-tr-md bg-accent px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap text-accent-fg shadow-sm">{m.text}</div>
        {attachmentsOf(m.data).length > 0 && <AttachmentList files={attachmentsOf(m.data)} url={files.fileUrl} />}
      </>
    ) : m.role === 'assistant' ? (
      <div className="group flex max-w-full flex-col items-start self-start">
        <div className="max-w-full rounded-2xl rounded-tl-md bg-surface-2 px-3.5 py-2.5 text-[14px] leading-relaxed"><Markdown text={m.text} onAnswer={m.id === lastId && canAnswer ? answer : undefined} /></div>
        {m.text.trim() && <CopyButton text={m.text} />}
      </div>
    ) : m.role === 'tool' ? (
      <ToolStep text={m.text} data={m.data} />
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

  const lastSide = s?.messages.length ? sideOf(s.messages[s.messages.length - 1]!) : null
  const agentHeaderForLive = (s?.live || vm.working) && lastSide !== 'agent'

  return (
    <div
      data-chat-size={size}
      role={size === 'max' ? 'dialog' : undefined}
      aria-modal={size === 'max' ? true : undefined}
      aria-label={size === 'max' ? t('Chat.log', { name }) : undefined}
      onKeyDown={(e) => {
        // Escape leaves full screen, unless it closed a list or a dialog opened from the chat (those sit elsewhere in the page).
        if (e.key === 'Escape' && size === 'max' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
          e.preventDefault()
          resize('normal')
        }
      }}
      className={cn(
        'flex min-h-0 flex-col',
        className,
        size === 'min' && 'h-auto! max-h-none! min-h-0! flex-none!',
        size === 'max' && 'fixed! inset-0 z-40 h-dvh! max-h-none! min-h-0! w-auto! border-0! bg-surface shadow-2xl',
      )}
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        {size === 'max' && (
          <span className="flex min-w-0 shrink items-center gap-2 pr-1">
            <AgentAvatar agent={agent} size={26} />
            <span className="truncate text-[14px] font-semibold max-sm:hidden">{name}</span>
          </span>
        )}
        {vm.setProjectId && (
          <Combobox aria-label={t('Chat.project')} size="sm" className="w-36 shrink-0" value={vm.projectId ?? ''} onChange={(v) => vm.setProjectId!(v)} options={projectOptions(vm.projects)} />
        )}
        <Combobox
          aria-label={t('Chat.history')}
          size="sm"
          className="min-w-0 flex-1"
          value={vm.sessionId ?? ''}
          onChange={(v) => { vm.selectSession(v || null); focusBox() }}
          searchable={vm.sessions.length > 5}
          options={[{ value: '', label: t('Chat.newChat') }, ...vm.sessions.map((x) => ({ value: x.id, label: x.title || t('Chat.untitled'), hint: timeAgo(x.updated_at) }))]}
        />
        <Button size="icon" variant="ghost" onClick={() => { vm.newChat(); if (size === 'min') resize('normal'); else focusBox() }} title={t('Chat.newChat')} aria-label={t('Chat.newChat')}><Plus size={16} /></Button>
        <span className="flex shrink-0 items-center" role="group" aria-label={t('Chat.window')}>
          {size === 'min' ? (
            <Button size="icon" variant="ghost" onClick={() => resize('normal')} title={t('Chat.restore')} aria-label={t('Chat.restore')}><ChevronDown size={16} /></Button>
          ) : (
            <Button size="icon" variant="ghost" onClick={() => resize('min')} title={t('Chat.minimize')} aria-label={t('Chat.minimize')}><ChevronUp size={16} /></Button>
          )}
          {size === 'max' ? (
            <Button size="icon" variant="ghost" onClick={() => resize('normal')} title={t('Chat.exitFullScreen')} aria-label={t('Chat.exitFullScreen')}><Minimize2 size={15} /></Button>
          ) : (
            <Button size="icon" variant="ghost" onClick={() => resize('max')} title={t('Chat.fullScreen')} aria-label={t('Chat.fullScreen')}><Maximize2 size={15} /></Button>
          )}
        </span>
      </div>

      {size === 'min' ? (
        <button type="button" onClick={() => resize('normal')} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-left text-[12.5px] text-muted hover:bg-surface-2 hover:text-fg">
          {s && <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted')} />}
          <span className="min-w-0 flex-1 truncate">{vm.working ? t('Chat.minimizedWorking', { name }) : s?.title ? t('Chat.minimizedChat', { title: s.title }) : t('Chat.minimizedHint')}</span>
        </button>
      ) : (
      <>

      {s && (
        <div className="flex min-w-0 items-center gap-x-3 overflow-hidden border-b border-line bg-surface-2/50 px-3 py-1 text-[12px] text-muted">
          {s.asleep && s.status === 'idle' ? (
            <span className="flex shrink-0 items-center gap-1.5 font-medium text-fg" title={t('Chat.asleepHint')}>
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-muted" />
              {t('Chat.status.asleep')}
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-1.5 font-medium text-fg">
              <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[s.status] ?? 'bg-muted')} />
              {t(`Chat.status.${s.status}`)}
            </span>
          )}
          {s.task_title && <span className="flex min-w-0 shrink items-center gap-1" title={`${t('Chat.task')} ${s.task_title}`}><ListChecks size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.task_title}</span></span>}
          {s.worker_name && <span className="meta flex min-w-0 shrink items-center gap-1" title={`${t('Chat.worker')} ${s.worker_name}`}><Server size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.worker_name}</span></span>}
          {s.account_label && <span className="meta flex max-w-[9rem] shrink-0 items-center gap-1" title={t('Chat.account', { label: s.account_label })}><KeyRound size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.account_label}</span></span>}
          {s.branch && <span className="meta flex min-w-[4.5rem] shrink items-center gap-1" title={s.branch}><GitBranch size={12} aria-hidden className="shrink-0" /> <span className="truncate">{s.branch}</span></span>}
          {s.cost_usd > 0 && <span className="meta shrink-0">${s.cost_usd.toFixed(2)}</span>}
          {s.merged_at && <span className="flex shrink-0 items-center gap-1 text-ok"><GitMerge size={12} aria-hidden /> {t('Chat.merged', { base })}</span>}
          {s.pr_url && (
            <a href={s.pr_url} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 text-accent hover:underline">
              <GitPullRequest size={12} aria-hidden /> {t('Chat.pullRequest')} <ExternalLink size={11} aria-hidden />
            </a>
          )}
          {aloud.supported && (
            <button
              type="button"
              aria-pressed={aloud.on}
              aria-label={t('Voice.readAloud')}
              title={aloud.on ? t('Voice.readAloudOff') : t('Voice.readAloud')}
              onClick={aloud.toggle}
              className={cn('ml-auto flex h-6 shrink-0 cursor-pointer items-center rounded px-1.5 hover:bg-surface hover:text-fg', aloud.on ? 'text-accent' : 'text-muted')}
            >
              {aloud.on ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />}
            </button>
          )}
          {s.worktree && !manager && (
            <Button size="sm" variant="ghost" className={cn('h-6 shrink-0 px-2 text-[12px]', !aloud.supported && 'ml-auto')} title={t('Chat.changes')} onClick={() => { setDiffOpen(true); vm.diff.refetch() }}>
              <FileDiff size={13} /> {t('Chat.changes')}
            </Button>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80)
          }}
          className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-4 py-4"
          aria-live="polite"
          role="log"
          aria-label={t('Chat.log', { name })}
        >
          {!s && !vm.loading && (
            <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center text-[13px] text-muted">
              <AgentAvatar agent={agent} size={48} />
              <p className="text-[15px] font-semibold text-fg">{t('Chat.hello', { name })}</p>
              <p>{manager ? t('Manager.helloBody') : t('Chat.helloBody', { tool: t(`Status.${agent.provider}`), kind: projects.find((p) => p.id === (fixedProjectId ?? vm.projectId))?.workspace_kind ?? 'git' })}</p>
            </div>
          )}
          {vm.loading && <LoadingSkeleton variant="chat" label={t('Common.loading')} />}
          {s?.messages.map((m, i) => {
            const side = sideOf(m)
            const before = i > 0 ? sideOf(s.messages[i - 1]!) : null
            const head = side !== 'other' && side !== before ? header(side, m.created_at) : null
            return (
              <Fragment key={m.id}>
                {head}
                {side === 'agent' ? <div className="flex flex-col pl-8">{body(m)}</div> : body(m)}
              </Fragment>
            )
          })}
          {agentHeaderForLive && s && header('agent', s.updated_at)}
          {s?.live && (
            <div className="flex flex-col pl-8">
              <div className="max-w-full self-start rounded-2xl rounded-tl-md bg-surface-2 px-3.5 py-2.5 text-[14px] leading-relaxed">
                <Markdown text={s.live} />
                <span aria-hidden className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />
              </div>
            </div>
          )}
          {vm.working && !s?.live && (
            <div className="flex items-center gap-2 pl-8 text-[13px] text-muted">
              <span aria-hidden className="flex gap-1">
                {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted motion-reduce:animate-none" style={{ animationDelay: `${d}ms` }} />)}
              </span>
              <span role="status">{s?.status === 'starting' ? t('Chat.starting', { name }) : t('Chat.working', { name })}</span>
            </div>
          )}
        </div>
        {!atBottom && s && (
          <button
            type="button"
            onClick={() => { setAtBottom(true); toBottom(true) }}
            className="absolute bottom-3 left-1/2 flex -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-medium shadow-md hover:bg-surface-2"
          >
            <ArrowDown size={13} /> {t('Chat.latest')}
          </button>
        )}
      </div>

      {vm.queued.length > 0 && (
        <div className="border-t border-line px-3 pt-2" aria-label={t('Chat.queuedTitle')} role="region">
          <div className="mb-1.5 flex items-center gap-2 text-[12px] text-muted">
            <Clock size={13} aria-hidden />
            <span className="flex-1">{vm.working ? t('Chat.queuedWhile', { name, n: vm.queued.length }) : t('Chat.queuedStopped', { n: vm.queued.length })}</span>
            {!vm.working && (
              <Button size="sm" variant="primary" className="h-7 px-2.5 text-[12px]" onClick={async () => { await vm.sendQueued.execute(); focusBox() }} loading={vm.sendQueued.isRunning}>
                <Send size={12} /> {t('Chat.sendQueued')}
              </Button>
            )}
          </div>
          <ul className="flex max-h-32 flex-col gap-1 overflow-y-auto">
            {vm.queued.map((q) => (
              <li key={q.id} className="flex items-start gap-2 rounded-lg border border-dashed border-line bg-surface-2 px-2.5 py-1.5 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-3 whitespace-pre-wrap">{q.text}</span>
                  {q.attachments.length > 0 && (
                    <span className="mt-0.5 flex items-center gap-1 text-[12px] text-muted"><Paperclip size={11} aria-hidden /> <span className="truncate">{q.attachments.map((a) => a.name).join(', ')}</span></span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={t('Chat.removeQueued')}
                  title={t('Chat.removeQueued')}
                  onClick={() => vm.removeQueued.execute(q.id)}
                  className="shrink-0 cursor-pointer rounded p-0.5 text-muted hover:bg-surface hover:text-danger"
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {vm.readOnly ? (
        <div role="status" className="m-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[13px] text-muted">
          <p className="min-w-0 flex-1">{t('Chat.notYours', { who: author, name })}</p>
          <Button size="sm" variant="primary" onClick={() => vm.newChat()}>
            <Plus size={13} /> {t('Chat.newChat')}
          </Button>
        </div>
      ) : (
      <form className="p-3" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <div
          className={cn('relative rounded-xl border border-line bg-surface shadow-sm transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/25', dragging && 'border-accent ring-3 ring-accent/25')}
          onDragOver={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            setDragging(false)
            void files.add(Array.from(e.dataTransfer.files))
          }}
        >
          {dragging && (
            <div aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-accent-soft/90 text-[13px] font-medium text-fg">{t('Attach.drop')}</div>
          )}
          <PendingFiles items={files.items} onRemove={files.remove} />
          <textarea
            ref={box}
            rows={1}
            aria-label={t('Chat.message')}
            placeholder={vm.working ? t('Chat.placeholderBusy', { name }) : t('Chat.placeholder', { name })}
            className="block max-h-[200px] min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[14px] leading-relaxed placeholder:text-muted focus:outline-none"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const pasted = Array.from(e.clipboardData?.files ?? [])
              if (!pasted.length) return
              e.preventDefault()
              void files.add(pasted)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit()
              }
            }}
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label={t('Attach.attach')}
              onChange={(e) => {
                const chosen = Array.from(e.target.files ?? [])
                e.target.value = ''
                void files.add(chosen)
              }}
            />
            <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0" onClick={() => picker.current?.click()} aria-label={t('Attach.attach')} title={t('Attach.attachHint')}>
              <Paperclip size={15} />
            </Button>
            {voice.state === 'recording' ? (
              <Button size="sm" variant="danger" className="h-8 w-8 shrink-0 p-0" onClick={() => void voice.stop()} aria-label={t('Voice.stopRecording')} title={t('Voice.stopRecording')}>
                <Square size={12} fill="currentColor" />
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="h-8 w-8 shrink-0 p-0"
                onClick={() => void voice.start()}
                disabled={voice.mode.kind === 'none' || voice.state === 'working'}
                loading={voice.state === 'working'}
                aria-label={t('Voice.speak')}
                title={voice.mode.kind === 'none' ? t('Voice.noVoice') : `${t('Voice.speak')}. ${voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}`}
              >
                <Mic size={15} />
              </Button>
            )}
            {voice.state === 'idle' ? (
              <p className="hidden min-w-0 flex-1 truncate pl-1.5 text-[12px] text-muted sm:block">
                {t.rich('Chat.keys', { k: (c) => <kbd className="rounded border border-line bg-surface-2 px-1 font-sans text-[11px]">{c}</kbd> })}
              </p>
            ) : (
              <p role="status" className="min-w-0 flex-1 truncate pl-1 text-[12px] text-muted" title={voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}>
                {voice.state === 'recording' ? (
                  <>
                    <span aria-hidden className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-danger align-middle motion-reduce:animate-none" />
                    <span className="font-medium text-fg">{t('Voice.recording', { time: clock(voice.seconds) })}</span>{' '}
                    {voice.mode.kind === 'worker' ? t('Voice.toWorker', { name: voice.mode.name }) : t('Voice.toBrowser')}
                  </>
                ) : (
                  t('Voice.working')
                )}
              </p>
            )}
            <div className="ml-auto flex items-center gap-2">
              {vm.working && (
                <Button size="sm" variant="danger" onClick={async () => { await vm.stop.execute(); focusBox() }} disabled={vm.stop.isRunning} aria-label={t('Chat.stop')} title={t('Chat.stop')}>
                  <Square size={12} fill="currentColor" /> {!text.trim() && !files.items.length && t('Chat.stop')}
                </Button>
              )}
              {(!vm.working || text.trim() || files.items.length > 0) && (
                <Button size="sm" type="submit" variant="primary" disabled={!text.trim() && !files.ids.length} loading={vm.send.isRunning}>
                  <Send size={13} /> {vm.working ? t('Chat.queue') : t('Chat.send')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </form>
      )}
      </>
      )}

      <Dialog open={diffOpen} onOpenChange={setDiffOpen} title={t('Chat.changesTitle', { name })} description={git ? s?.branch : t('Chat.sinceLastTurn')} closeLabel={t('Common.close')} wide>
        {vm.diff.isFetching ? (
          <LoadingSkeleton variant="lines" label={t('Common.loading')} />
        ) : vm.diff.error ? (
          <p className="text-danger">{errorMessage(vm.diff.error, t)}</p>
        ) : vm.diff.data && !vm.diff.data.ok ? (
          <p className="text-danger">{vm.diff.data.error}</p>
        ) : vm.diff.data && !vm.diff.data.patch ? (
          <p className="text-muted">{t('Chat.noChanges')}</p>
        ) : (
          <>
            <pre className="mb-3 overflow-x-auto font-mono text-[12px] text-muted">{vm.diff.data?.stat}</pre>
            <pre className="max-h-[60vh] overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-[12px] leading-relaxed">
              {vm.diff.data?.patch.split('\n').map((l, i) => (
                <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'text-ok' : l.startsWith('-') && !l.startsWith('---') ? 'text-danger' : l.startsWith('@@') ? 'text-accent' : ''}>{l || ' '}</div>
              ))}
            </pre>
          </>
        )}
        {mayUndo && (
          <DialogFooter>
            <Button variant="danger" onClick={undo} loading={vm.undo.isRunning}>
              <Undo2 size={14} /> {t('Chat.undo')}
            </Button>
          </DialogFooter>
        )}
        {mayBringHome && vm.diff.data?.work?.dirty && (
          <p className="mt-3 text-[13px] text-warn">{t('Chat.uncommitted', { base })}</p>
        )}
        {mayBringHome && (
          <DialogFooter>
            {vm.diff.data?.work?.dirty && (
              <Button onClick={() => vm.commit.execute()} loading={vm.commit.isRunning} disabled={vm.merge.isRunning || vm.pullRequest.isRunning}>
                <GitCommitHorizontal size={14} /> {t('Review.commit')}
              </Button>
            )}
            <Button onClick={() => vm.pullRequest.execute()} loading={vm.pullRequest.isRunning} disabled={vm.merge.isRunning}>
              <GitPullRequest size={14} /> {s?.pr_url ? t('Chat.pullRequestAgain') : t('Chat.openPullRequest')}
            </Button>
            <Button variant="primary" onClick={merge} loading={vm.merge.isRunning} disabled={vm.pullRequest.isRunning}>
              <GitMerge size={14} /> {t('Chat.merge', { base })}
            </Button>
          </DialogFooter>
        )}
      </Dialog>
    </div>
  )
}
