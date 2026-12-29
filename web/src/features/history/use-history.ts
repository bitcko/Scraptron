import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslations } from 'use-intl'
import { useRepositories } from '@/composition/repositories'
import type { HistoryChat, HistoryFilter } from '@/domain/models'
import { unwrap } from '@/domain/result'
import { nameWithRole } from '@/domain/services'
import { useAction, useCatalog } from '@/features/shared/use-action'
import { GROUPINGS, groupChats, type Grouping } from './group-chats'

/** Chats you started, by hand or by giving out a task: not what agents and Scraptron start among themselves. */
const MINE: HistoryFilter = { mine: true, origin: 'person,task' }

/** The chats a filter finds, a page at a time, kept fresh by the live events. */
export function useHistory(filter: HistoryFilter, enabled = true) {
  const { sessions } = useRepositories()
  const q = useInfiniteQuery({
    queryKey: ['history', filter],
    queryFn: async ({ pageParam }) => unwrap(await sessions.history({ ...filter, before: pageParam })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  })
  // A chat that moved up while you paged can come twice: once is enough.
  const seen = new Set<string>()
  const items = (q.data?.pages ?? []).flatMap((p) => p.items).filter((c) => !seen.has(c.id) && !!seen.add(c.id))
  return { items, loading: q.isPending && enabled, error: q.error, retry: () => void q.refetch(), more: q.hasNextPage, loadingMore: q.isFetchingNextPage, loadMore: () => void q.fetchNextPage() }
}

/** What you typed, once you stop typing: a search asks the server. */
export function useSettled(value: string, ms = 250) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

/** Renaming, pinning and archiving a chat. */
export function useChatActions() {
  const { sessions } = useRepositories()
  const rename = useAction(async (id: string, title: string) => unwrap(await sessions.update(id, { title })))
  const mark = useAction(async (id: string, change: { pinned?: boolean; archived?: boolean }) => unwrap(await sessions.mark(id, change)))
  return { rename, mark }
}

/** An agent's handle as a name, for one that isn't in your list (a teammate's agent, or an assistant, whose handle ends in its person's id). */
const readable = (handle: string) => handle.replace(/-[0-9a-f]{32}$/, '').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** Agents' names and roles by chat, as you know them. */
export function useAgentNames() {
  const { agents } = useCatalog()
  return (c: Pick<HistoryChat, 'agent_id' | 'agent_name'>) => {
    const a = agents.find((x) => x.id === c.agent_id)
    return a ? nameWithRole(a) : readable(c.agent_name)
  }
}

const BY_KEY = 'scraptron.history.by'
const CLOSED_KEY = 'scraptron.history.closed'
const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode: it just isn't remembered */
  }
}
const readClosed = (): string[] => {
  try {
    const v: unknown = JSON.parse(read(CLOSED_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The sidebar's history: your chats by project or by agent, the pinned ones on top, and a search. */
export function useSidebarHistory() {
  const t = useTranslations('Nav')
  const agentName = useAgentNames()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [by, setBy] = useState<Grouping>(() => GROUPINGS.find((g) => g === read(BY_KEY)) ?? 'project')
  const [closed, setClosed] = useState(readClosed)
  const q = useSettled(query).trim()
  const all = useHistory({ ...MINE, archived, ...(q ? { q } : {}) })
  const plain = !q && !archived
  const pinned = useHistory({ ...MINE, archived: false, pinned: true }, plain)
  return {
    query,
    setQuery,
    archived,
    setArchived,
    by,
    setBy: (g: Grouping) => {
      setBy(g)
      write(BY_KEY, g)
    },
    pinned: plain ? pinned.items : [],
    groups: groupChats(plain ? all.items.filter((c) => !c.pinned) : all.items, by, { ceo: t('ceo'), agent: agentName }),
    agentName,
    empty: !all.loading && !all.items.length && !(plain && pinned.items.length),
    searching: !!q,
    loading: all.loading,
    error: all.error,
    retry: all.retry,
    more: all.more,
    loadingMore: all.loadingMore,
    loadMore: all.loadMore,
    // A search shows what it found, folded groups or not.
    isOpen: (key: string) => !!q || !closed.includes(key),
    toggle: (key: string) => {
      const next = closed.includes(key) ? closed.filter((k) => k !== key) : [...closed, key]
      setClosed(next)
      write(CLOSED_KEY, JSON.stringify(next))
    },
  } as const
}
