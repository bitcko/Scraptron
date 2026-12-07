import { ChevronRight, FolderGit2, HardDrive } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { shortAgo } from '@/ui/format'
import { useLiveTree, type TreeChat } from './use-live-tree'

const DOT: Record<TreeChat['status'], string> = {
  running: 'scraptron-live bg-ok',
  starting: 'bg-ok/60',
  idle: 'border border-muted/70 bg-transparent',
  failed: 'bg-danger',
  stopped: 'bg-muted/40',
}

/** Disclosure row: a chevron that turns, an icon, a name and a number at the end. */
function Branch({ open, onToggle, icon, label, count, countLabel, depth }: {
  open: boolean
  onToggle: () => void
  icon: React.ReactNode
  label: string
  count?: number
  countLabel?: string
  depth: number
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="group flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-fg/90 hover:bg-fg/[0.05]"
      style={{ paddingLeft: 6 + depth * 12 }}
    >
      <ChevronRight size={12} aria-hidden className={cn('shrink-0 text-muted transition-transform duration-150', open && 'rotate-90')} />
      <span aria-hidden className="shrink-0 text-muted">{icon}</span>
      <span className={cn('min-w-0 flex-1 truncate', depth === 0 ? 'font-semibold' : 'font-medium')}>{label}</span>
      {!!count && <span className="meta shrink-0" aria-label={countLabel}>{count}</span>}
    </button>
  )
}

/**
 * The sidebar's live tree, after orca.dev: every machine, its projects, and the chats on them, with what each is doing.
 * Working chats pulse; one waiting for you has a hollow dot; a failed one is red. A chat opens on its agent's page.
 */
export function LiveTree() {
  const t = useTranslations('Nav.tree')
  const { machines, now, isOpen, toggle } = useLiveTree()
  const location = useLocation()
  const openChat = new URLSearchParams(location.search).get('chat')
  const total = machines.reduce((n, m) => n + m.working, 0)
  const all = isOpen('all')
  return (
    <section aria-labelledby="live-tree-title" className="flex flex-col">
      <button
        type="button"
        aria-expanded={all}
        onClick={() => toggle('all')}
        className="flex h-6 cursor-pointer items-center gap-1 px-3 text-left text-[10.5px] font-semibold tracking-[0.06em] text-muted uppercase hover:text-fg"
      >
        <span id="live-tree-title" className="flex-1">{t('title')}</span>
        {total > 0 && <span className="meta normal-case" aria-label={t('working', { n: total })}>{total}</span>}
        <ChevronRight size={12} aria-hidden className={cn('transition-transform duration-150', all && 'rotate-90')} />
      </button>
      {all &&
        (machines.length === 0 ? (
          <p className="px-3 py-1.5 text-[12px] text-muted">{t('empty')}</p>
        ) : (
          <ul className="mt-0.5 flex flex-col gap-px">
            {machines.map((m) => {
              const mKey = `m:${m.key}`
              const name = m.name ?? t('noMachine')
              return (
                <li key={m.key}>
                  <Branch open={isOpen(mKey)} onToggle={() => toggle(mKey)} icon={<HardDrive size={13} />} label={name} count={m.working} countLabel={t('working', { n: m.working })} depth={0} />
                  {isOpen(mKey) && (
                    <ul className="flex flex-col gap-px">
                      {m.projects.map((p) => {
                        const pKey = `p:${m.key}:${p.id}`
                        return (
                          <li key={p.id}>
                            <Branch open={isOpen(pKey)} onToggle={() => toggle(pKey)} icon={<FolderGit2 size={13} />} label={p.name} depth={1} />
                            {isOpen(pKey) && (
                              <ul className="flex flex-col gap-px">
                                {p.chats.map((c) => (
                                  <li key={c.id}>
                                    <Link
                                      to={routes.agentChat(c.agentId, c.projectId, c.id)}
                                      aria-current={openChat === c.id ? 'page' : undefined}
                                      title={`${c.title} · ${c.agent}`}
                                      className={cn(
                                        'flex flex-col gap-0.5 rounded-md py-1.5 pr-2 hover:bg-fg/[0.05]',
                                        openChat === c.id && 'bg-fg/[0.07]',
                                      )}
                                      style={{ paddingLeft: 32 }}
                                    >
                                      <span className="flex items-center gap-1.5">
                                        <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[c.status])} />
                                        <span className="min-w-0 flex-1 truncate text-[12.5px] leading-4">{c.title}</span>
                                        <span className="sr-only">{t(`status.${c.status}`)}</span>
                                      </span>
                                      <span className="flex items-center gap-1.5 pl-3">
                                        <span className="meta min-w-0 flex-1 truncate">{c.branch || c.agent}</span>
                                        <span className="meta shrink-0">{c.provider}</span>
                                        <span className="meta shrink-0">{shortAgo(c.updatedAt, now)}</span>
                                      </span>
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        ))}
    </section>
  )
}
