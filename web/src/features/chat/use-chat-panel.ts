import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslations } from 'use-intl'
import type { Agent, Project } from '@/domain/models'
import { displayName } from '@/domain/services'
import { useMe } from '@/features/auth/use-auth'
import { useConfirm } from '@/ui/organisms/confirm'
import type { ChatPicksState } from './use-chat-picks'
import type { OpenChat } from './use-open-chat'
import { useReadAloud } from './voice/use-read-aloud'
import { useAttachments } from './use-attachments'
import { useVoice } from './voice/use-voice'
import { sideOf, type ChatSize } from './chat-panel-helpers'

/** The chat's data and commands: an open chat, or one about to start (`sessionId: null`, with its pickers). */
export type ChatViewModel = OpenChat & {
  sessionId: string | null
  /** The project a new chat works in. */
  projectId?: string
  newChat: () => void
  send: { execute: (prompt: string, uploads?: string[]) => Promise<unknown>; isRunning: boolean }
  /** Missing: the machine and model aren't this chat's to pick. */
  picks?: ChatPicksState
}

/**
 * What the chat window keeps besides its data: the message being typed, its files and voice, the window's
 * size, following the newest message, the Changes dialog, and the merge and undo steps that ask first.
 */
export function useChatPanel(agent: Agent, projects: readonly Project[], manager: boolean, vm: ChatViewModel) {
  const t = useTranslations()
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

  const lastSide = s?.messages.length ? sideOf(s.messages[s.messages.length - 1]!) : null
  const agentHeaderForLive = (s?.live || vm.working) && lastSide !== 'agent'

  return {
    vm,
    name,
    author,
    text,
    setText,
    box,
    scroller,
    atBottom,
    setAtBottom,
    toBottom,
    focusBox,
    size,
    resize,
    diffOpen,
    setDiffOpen,
    voice,
    aloud,
    files,
    base,
    git,
    mayUndo,
    mayBringHome,
    undo,
    merge,
    canAnswer,
    answer,
    lastTodos,
    lastId,
    lastUser,
    submit,
    agentHeaderForLive,
  }
}

/** Everything `useChatPanel` gives the chat window's parts. */
export type ChatPanelState = ReturnType<typeof useChatPanel>
